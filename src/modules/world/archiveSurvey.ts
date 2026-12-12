import { pathingFiles } from "../terrain/paintedCellMasks.js";
import { worldCoverage } from "./worldCoverage.js";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { extractArchive } from "../../archive/archiveAdapter.js";
import type { Workspace } from "../../core/workspace.js";
import { surveyMapInfoBounds } from "../map/mapInfo.js";
import { PlacementDocument } from "../placement/document.js";
import { parseState } from "../terrain/operations.js";
import { archiveArchitectureGeometry, sampleArchitectureSurface, sampleArchitectureWater } from "./architectureSurface.js";
import { parseTacticalSurvey, surveyAnnotations } from "./tacticalScheme.js";

export const archiveSurveyInput = z.object({
  archive: z.string().min(1).max(512),
  title: z.string().trim().min(1).max(64).optional(),
  annotations: surveyAnnotations.optional(),
}).strict();

export async function surveyWorldArchive(workspace: Workspace, input: z.output<typeof archiveSurveyInput>) {
  const archive = workspace.resolveUserPath(input.archive);
  const home = workspace.resolveUserPath(".sc2mcp-output/archive-surveys");
  await fs.mkdir(home, { recursive: true });
  const folder = await fs.mkdtemp(path.join(home, "survey-"));
  const extracted = path.join(folder, "components");
  const archiveSha = async () => createHash("sha256").update(await fs.readFile(archive)).digest("hex");
  try {
    const revision = await archiveSha();
    await extractArchive(archive, extracted);
    const files = new Map<string, Buffer>();
    await Promise.all([...Object.values(pathingFiles), "Objects", "MapInfo", "t3Terrain.xml", "t3HeightMap", "t3CellFlags",
      "t3SyncTextureInfo", "t3TextureMasks", "t3Water", "Base.SC2Data/GameData/WaterData.xml"].map(async name => {
      try { files.set(name, await fs.readFile(path.join(extracted, name))); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    }));
    const state = parseState(files);
    const { descriptor } = state;
    if (descriptor.offset.some(value => value !== 0) || descriptor.scale.some(value => value !== 1))
      throw Error("WORLD_ARCHIVE_SURVEY_UNSUPPORTED_COORDINATES");
    const objects = files.get("Objects");
    const terrain = archiveArchitectureGeometry(state, objects ? new PlacementDocument(objects.toString("utf8")).list() : []);
    const texture = sampleArchitectureSurface(state);
    const water = sampleArchitectureWater(state);
    const mapInfo = files.get("MapInfo");
    const mapInfoVersion = mapInfo && mapInfo.length >= 8 ? mapInfo.readUInt32LE(4) : undefined;
    const playable = mapInfo && surveyMapInfoBounds(mapInfo);
    const evidence = {
      height: "archive", cliffs: "archive", ramps: "archive",
      objects: objects ? "archive" : "missing",
      terrainFlags: state.visibility ? "archive" : "missing",
      textureMasks: texture.materialCells ? "archive" : "missing",
      water: water.waterCells ? "archive" : "missing",
      playable: playable ? "archive" : "missing",
      roads: input.annotations?.roads ? "interpretation" : "missing",
      mission: input.annotations?.firstLook || input.annotations?.brief ? "interpretation" : "missing",
    } as const;
    if (await archiveSha() !== revision) throw Error("WORLD_ARCHIVE_SURVEY_SOURCE_CHANGED");
    const bytes = Buffer.from(JSON.stringify({ version: 1,
      name: input.title ?? (path.parse(archive).name.slice(0, 64) || "SC2 Map"),
      source: { gridOrigin: "southwest", sha256: revision, evidence, mapInfoVersion },
      playable, ...terrain, ...texture, ...water, ...input.annotations,
    }));
    const coverage = worldCoverage(parseTacticalSurvey(bytes));
    const components = Object.fromEntries([...files].map(([key,data])=>[key,createHash("sha256").update(data).digest("hex")]));
    const file = path.join(folder, "Survey.json");
    await fs.writeFile(file, bytes, { flag: "wx" });
    return { survey: path.relative(workspace.root, file).replaceAll("\\", "/"), archiveSha256: revision, evidence, coverage, components,
      mapInfoVersion, width: terrain.width, height: terrain.height };
  } finally {
    await fs.rm(extracted, { recursive: true, force: true });
  }
}
