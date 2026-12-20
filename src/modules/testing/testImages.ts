import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import type { NativeEditorBridge } from "../../integrations/native/bridge.js";
import type { TestManifest, TestCheck } from "./schemas.js";
const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
interface ImageJob {
  plan: { manifest: TestManifest };
  testedArtifact?: { sha256: string };
  phase: string;
  directory: string;
  checks: TestCheck[];
}
interface CaptureContext {
  checkCancel(): void;
  wait(id: string): Promise<ReturnType<NativeEditorBridge["job"]>>;
  record(name: string, value: unknown): Promise<void>;
}
export async function readTestImage(
  j: ImageJob,
  viewId?: string,
  formation?: { id: string; direction: "forward" | "reverse" },
) {
  if (viewId && formation) throw Error("TEST_IMAGE_SELECTOR_CONFLICT");
  const editorView = viewId && j.plan.manifest.editor?.views?.some((v) => v.id === viewId);
  if (viewId && !editorView && !j.plan.manifest.game?.views.some((v) => v.id === viewId))
    throw Error("TEST_VIEW_UNKNOWN");
  if (formation) {
    const spec = j.plan.manifest.game?.formations.find((v) => v.id === formation.id);
    if (!spec || !spec.viewId || (formation.direction === "reverse" && !spec.bidirectional))
      throw Error("TEST_FORMATION_IMAGE_UNKNOWN");
  }
  const checkId = editorView
    ? "editor.view:" + viewId
    : formation
      ? "formation:" + formation.id + ":" + formation.direction + ":frame"
      : viewId
        ? "view:" + viewId
        : "game.capture";
  const check = j.checks.find((c) => c.id === checkId);
  if (check?.status !== "passed" || typeof check.evidence?.sha256 !== "string")
    throw Error("TEST_IMAGE_UNCONFIRMED");
  const file = path.join(
      j.directory,
      editorView
        ? "editor-view-" + viewId + ".png"
        : formation
          ? "Formation_" + formation.id + "_" + formation.direction + ".png"
          : viewId
            ? "View_" + viewId + ".png"
            : "Game.png",
    ),
    b = await fs.readFile(file);
  if (
    b.length > 6 * 1024 * 1024 ||
    !b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ||
    digest(b) !== check.evidence.sha256
  )
    throw Error("TEST_IMAGE_INVALID");
  return { type: "image" as const, mimeType: "image/png", data: b.toString("base64") };
}

export async function captureEditorViews(
  j: ImageJob,
  editor: Pick<NativeEditorBridge, "readWorkerArtifact"> &
    Partial<Pick<NativeEditorBridge, "capture">>,
  archive: string,
  context: CaptureContext,
) {
  const suite = j.plan.manifest.editor;
  if (!suite?.views?.length) return;
  if (!editor.capture || !j.testedArtifact) throw Error("TEST_EDITOR_CAPTURE_UNAVAILABLE");
  const expectedSha256 = j.testedArtifact.sha256;
  for (const view of suite.views) {
    context.checkCancel();
    const id = "editor.view:" + view.id;
    j.phase = id;
    const started = await editor.capture({
      archive,
      expectedSha256,
      mode: "viewport",
      terrainCamera: view.camera,
      size: 1024,
      deadlineSeconds: 300,
      renderBackend: suite.renderBackend,
    });
    const native = await context.wait(started.id);
    await context.record("editor-view-" + view.id, native);
    context.checkCancel();
    const result = native.result,
      frame = result?.capture,
      artifact = frame?.artifact;
    if (
      native.state !== "completed" ||
      result?.outcome !== "completed" ||
      result.sourceUnchanged !== true ||
      result.sourceSha256 !== expectedSha256 ||
      frame?.requestedTerrainFrameVerified !== true ||
      frame.artifactOwnershipVerified !== true ||
      frame.sourceUnchanged !== true ||
      artifact?.mime !== "image/png" ||
      typeof artifact.path !== "string"
    ) {
      j.checks.push({
        id,
        status: "inconclusive",
        required: suite.required,
        reason: "TEST_EDITOR_VIEW_UNCONFIRMED",
        evidence: { nativeJobId: started.id },
      });
      continue;
    }
    const bytes = await editor.readWorkerArtifact(artifact.path, 6 * 1024 * 1024);
    if (
      bytes.length !== artifact.bytes ||
      digest(bytes) !== artifact.sha256 ||
      bytes.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a"
    )
      throw Error("TEST_EDITOR_VIEW_DIGEST_MISMATCH");
    const file = path.join(j.directory, "editor-view-" + view.id + ".png");
    await fs.writeFile(file, bytes, { flag: "wx" });
    j.checks.push({
      id,
      status: "passed",
      required: suite.required,
      evidence: {
        file,
        sha256: artifact.sha256,
        nativeJobId: started.id,
        requested: view.camera,
        observed: frame.terrainCamera?.actual,
        source: "editor",
        gameplayVerified: false,
      },
    });
  }
}
