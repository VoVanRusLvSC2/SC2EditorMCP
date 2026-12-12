import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { z } from "zod";
import type { Workspace } from "../../core/workspace.js";
import { materialStudies } from "./materialStudies.js";
import { campaignIndex, studyRevision } from "./sceneEvidence.js";
import { surveyWorldArchive } from "./archiveSurvey.js";

const file = z.string().min(1).max(512);
const hash = z.string().regex(/^[0-9a-f]{64}$/);
const token = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
export const studiesInput = z
  .array(
    z
      .object({
        mission: token,
        archive: file,
        revision: hash,
        scenes: z
          .array(
            z.object({ id: token, image: file, receipt: file, review: file.optional() }).strict(),
          )
          .max(64)
          .default([]),
        gameReport: file.optional(),
      })
      .strict(),
  )
  .max(64);
const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const receipt = z.object({
  sourceSha256: hash,
  sourceUnchanged: z.literal(true),
  visualQuality: z.object({ frameSha256: hash }),
});
const note = z.object({
  mission: token,
  revision: hash,
  scene: token,
  frameSha256: hash,
  reviewer: z.string().trim().min(1).max(128),
  observation: z.string().trim().min(1).max(3000),
});
export function verifyStudyFrame(
  mission: string,
  revision: string,
  scene: string,
  image: Buffer,
  record: unknown,
  review?: unknown,
) {
  const sha = digest(image);
  const proof = receipt.parse(record);
  if (proof.sourceSha256 !== revision || proof.visualQuality.frameSha256 !== sha)
    throw Error("WORLD_STUDY_CAPTURE_MISMATCH " + scene);
  const claim = review === undefined ? undefined : note.parse(review);
  if (
    claim &&
    (claim.mission !== mission ||
      claim.revision !== revision ||
      claim.scene !== scene ||
      claim.frameSha256 !== sha)
  )
    throw Error("WORLD_STUDY_NOTE_MISMATCH " + scene);
  return {
    scene,
    sha,
    editorCapture: true,
    review: claim ? "attributed" : "absent",
    reviewer: claim?.reviewer,
  };
}
export async function studySources(workspace: Workspace, entries: z.output<typeof studiesInput>) {
  const { sources, rules } = await campaignIndex();
  const main = sources.filter((s) => "revision" in s && !!s.revision);
  async function read(file: string, max: number) {
    const p = workspace.resolveUserPath(file);
    if ((await fs.stat(p)).size > max) throw Error("WORLD_STUDY_FILE_LIMIT");
    return fs.readFile(p);
  }
  const json = (b: Buffer): unknown => JSON.parse(b.toString("utf8").replace(/^\uFEFF/, ""));
  const records = [];
  const frames = new Map<string, string>();
  for (const e of entries) {
    const src = main.find((s) => s.id === e.mission);
    if (!src?.flank) throw Error("WORLD_STUDY_NOT_MAIN " + e.mission);
    const a = await surveyWorldArchive(workspace, { archive: e.archive });
    if (
      a.archiveSha256 !== e.revision ||
      a.components.Objects !== src.flank.objectsSha ||
      a.components["t3Terrain.xml"] !== src.flank.terrainSha
    )
      throw Error("WORLD_STUDY_ARCHIVE_MISMATCH " + e.mission);
    const scenes = [];
    for (const s of e.scenes) {
      const image = await read(s.image, 64 * 1024 * 1024);
      const proof = await read(s.receipt, 4 * 1024 * 1024);
      const review = s.review ? await read(s.review, 65536) : undefined;
      const v = verifyStudyFrame(
        e.mission,
        e.revision,
        s.id,
        image,
        json(proof),
        review && json(review),
      );
      const owner = frames.get(v.sha);
      if (owner && owner !== e.mission) throw Error("WORLD_STUDY_FRAME_REUSED");
      frames.set(v.sha, e.mission);
      const decoder = sharp(image, { limitInputPixels: 64000000 });
      if ((await decoder.metadata()).format !== "png") throw Error("WORLD_STUDY_IMAGE");
      await decoder.resize(16, 16).raw().toBuffer();
      scenes.push({
        ...s,
        ...v,
        receiptSha256: digest(proof),
        reviewSha256: review && digest(review),
      });
    }
    let game;
    if (e.gameReport) {
      const bytes = await read(e.gameReport, 32 * 1024 * 1024);
      const report = z
        .object({
          state: z.literal("completed"),
          sourceSha256: hash,
          jobId: z.string().min(1),
          outcome: z.string(),
          checks: z.array(z.object({ id: z.string(), status: z.string() })),
        })
        .parse(json(bytes));
      if (
        report.sourceSha256 !== e.revision ||
        !report.checks.some((c) => c.id.startsWith("game.") && c.status === "passed")
      )
        throw Error("WORLD_STUDY_GAME_MISMATCH");
      game = {
        report: e.gameReport,
        sha256: digest(bytes),
        job: report.jobId,
        outcome: report.outcome,
      };
    }
    records.push({
      mission: e.mission,
      archive: e.archive,
      revision: e.revision,
      survey: a.survey,
      scenes,
      game,
    });
  }
  const catalog = main.map((s) => ({
    mission: s.id,
    revision: studyRevision(rules, s.id),
    sourceRevision: s.revision,
    objects: s.objects,
    groups: s.groups,
    opening: s.study?.sourceObjectsSha256,
    local: s.local?.revision,
    ramps: s.flank?.ramps,
    surfaceSha256: materialStudies.find((m) => m.id === s.id && m.revision === s.revision)?.sha,
    roles: rules.filter((r) => r.id === s.id).map((r) => r.role),
  }));
  const counts = {
    catalog: sources.length,
    main: catalog.length,
    entries: records.length,
    archives: new Set(records.map((r) => r.revision)).size,
    missions: new Set(records.map((r) => r.mission)).size,
    frames: frames.size,
    attributedMissions: new Set(
      records.filter((r) => r.scenes.some((s) => s.review === "attributed")).map((r) => r.mission),
    ).size,
    gameMissions: new Set(records.filter((r) => r.game).map((r) => r.mission)).size,
  };
  const scope =
    "Archive component match and artifact provenance. Reviewer attribution is not authenticated. Game reports do not prove victory.";
  const home = workspace.resolveUserPath(".sc2mcp-output/campaign-studies");
  await fs.mkdir(home, { recursive: true });
  const folder = await fs.mkdtemp(path.join(home, "sources-"));
  const target = path.join(folder, "Studies.json");
  const data = Buffer.from(
    JSON.stringify({
      version: 1,
      scope,
      counts,
      catalog,
      records,
      sources,
      rules,
      materialStudies: materialStudies.filter((m) =>
        catalog.some((c) => c.mission === m.id && c.surfaceSha256 === m.sha),
      ),
    }),
  );
  await fs.writeFile(target, data, { flag: "wx" });
  return {
    catalog,
    counts,
    scope,
    sha256: digest(data),
    artifact: path.relative(workspace.root, target).replaceAll("\\", "/"),
  };
}
