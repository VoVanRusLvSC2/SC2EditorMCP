import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import sharp from "sharp";
import { compactResult } from "../app/toolResults.js";
import { Workspace } from "../core/workspace.js";
import { parseTacticalSurvey, renderTacticalScheme } from "../modules/world/tacticalScheme.js";
import { briefingDirections } from "../modules/world/campaignBriefing.js";
import { architectureMaterialLegend } from "../modules/world/architectureSurface.js";
import { inspectNativeFrame, nativeFramePair } from "../modules/world/nativeComparison.js";
import { createHash } from "node:crypto";

test("comparison sheets share swatches and codes across different native texture banks", async () => {
  const ids = Array.from({length:16}, (_,i) => "Tile"+i);
  const left = await architectureMaterialLegend(ids.slice(0,12), ids);
  const right = await architectureMaterialLegend(ids.slice(4), [...ids].reverse());
  for (const id of ids.slice(4,12)) assert.deepEqual(left[id], right[id]);
  const notes = Object.values({...left,...right});
  assert.equal(new Set(notes.map(note=>note.color)).size,16);
  assert.equal(new Set(notes.map(note=>note.code)).size,16);
  assert.equal(Object.keys(left).length,12);
});

test("native comparisons bind screenshots to the correct archive and camera", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "native-comparison-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const workspace = new Workspace(root);
  const png = await sharp({ create: { width: 48, height: 32, channels: 3, background: "#4b5c61" } }).png().toBuffer();
  const sha256 = createHash("sha256").update(png).digest("hex"), revision = "a".repeat(64);
  const terrainCamera = { actual: { pitch: 56, yaw: 180, roll: 0, distance: 47, fov: 33 } };
  await Promise.all([fs.writeFile(path.join(root, "scene.png"), png), fs.writeFile(path.join(root, "receipt.json"),
    JSON.stringify({ sourceSha256: revision, sourceUnchanged: true,
      result: { status: "TERRAIN_FRAME_CAPTURED", requestedTerrainFrameVerified: true, renderBackend: "legacy",
        artifact: { sha256 }, terrainCamera } }))]);
  const input = { photo: "scene.png", receipt: "receipt.json" };
  const frame = await inspectNativeFrame(workspace, input, revision);
  assert.equal(nativeFramePair(frame, frame).artReview, "pending");
  assert.throws(() => nativeFramePair(frame, { ...frame, camera: { ...terrainCamera.actual, pitch: 60 } }),
    /INCOMPARABLE_CAMERA/);
  await assert.rejects(inspectNativeFrame(workspace, input, "b".repeat(64)), /ARCHIVE_MISMATCH/);
});

test("tactical briefing preserves southwest coordinates and reports its reproducible artifacts", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "tactical-scheme-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const workspace = new Workspace(root);
  const survey = {
    name: "Tactical test", version: 1, width: 12, height: 8, source: { gridOrigin: "southwest" },
    heightRows: Array.from({ length: 9 }, () => Array(13).fill(0)),
    cliffLevels: Array.from({ length: 9 }, () => Array(13).fill(0)),
    cliffMeshCells: Array.from({ length: 8 }, () => Array(12).fill(false)),
    placements: [{ kind: "Unit", id: "Hatchery", x: 3, y: 7 }],
    cropPlots: [{ center: [7, 4], radius: 2, outline: [[6, 3], [8, 3], [8, 5], [6, 5]] }],
  };
  const file = path.join(root, "terrain.json");
  await fs.writeFile(file, JSON.stringify(survey));
  const input = { survey: "terrain.json" };
  const result = await renderTacticalScheme(workspace, input);
  assert.equal(result.previewSha256, (await renderTacticalScheme(workspace, input)).previewSha256);
  assert.equal(result.symbolCount, 1);
  assert.deepEqual((compactResult(result) as Record<string, unknown>).preview, result.preview);
  const png = path.join(root, result.preview);
  const hasAmber = async (top: number) => {
    const sample = await sharp(png).extract({ left: 279, top, width: 38, height: 38 })
      .removeAlpha().raw().toBuffer();
    for (let i = 0; i < sample.length; i += 3) {
      if (sample[i] - sample[i + 1] > 24 && sample[i + 1] > 75) return true;
    }
    return false;
  };
  assert.equal(await hasAmber(344), true);
  assert.equal(await hasAmber(844), false);
  const design = await renderTacticalScheme(workspace, { ...input, style: "architecture" });
  assert.deepEqual(design.planLevels?.concept, ["Mission-Concept.png"]);
  assert.deepEqual(design.planLevels?.zoneLayout, ["Zone-Layout.png", "District-Materials.png", "District-Forces.png"]);
  assert.equal((compactResult(design) as Record<string, unknown>).layoutPreview, design.layoutPreview);
  for (const file of Object.values(design.planLevels!).flat())
    assert.ok((await fs.stat(path.join(root, path.dirname(design.scheme), file))).size > 0);
  const directed = parseTacticalSurvey(Buffer.from(JSON.stringify({ ...survey,
    roads: { "Yard → Bay": [[4, 2], [1, 1]], harbor: [[4, 2], [10, 7]] },
    features: [{ title: "Bay", xy: [1, 1], role: "entry" }, { title: "Harbor", xy: [10, 7], role: "objective" }],
  })));
  const arrows = briefingDirections(directed);
  assert.deepEqual(arrows[0].points, [[1, 1], [4, 2]]);
  assert.equal(arrows[0].name, "Bay → Yard");
  assert.deepEqual(arrows.at(-1)?.points.at(-1), [10, 7]);
  assert.match(arrows.at(-1)!.why, /Подход к цели/);
  assert.deepEqual(directed.roads["Yard → Bay"], [[4, 2], [1, 1]]);
  await fs.writeFile(file, JSON.stringify({ ...survey, cropPlots: [
    { ...survey.cropPlots[0], outline: [[6, 3], [13, 3], [8, 5], [6, 5]] },
  ] }));
  await assert.rejects(renderTacticalScheme(workspace, input), /WORLD_TACTICAL_INVALID_GEOMETRY/);

  await fs.writeFile(file, JSON.stringify({ ...survey, heightRows: survey.heightRows.slice(1) }));
  await assert.rejects(renderTacticalScheme(workspace, input), /WORLD_TACTICAL_GRID_DIMENSIONS/);
});
