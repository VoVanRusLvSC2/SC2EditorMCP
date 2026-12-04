import fs from "node:fs/promises";
import path from "node:path";
import { createReadStream } from "node:fs";
import { createHash } from "node:crypto";
import { z } from "zod";
import type { Workspace } from "../../core/workspace.js";
import { inspectArchive, readArchiveEntry } from "../../archive/archiveAdapter.js";
import { PlacementDocument } from "../placement/document.js";
import { MapInfoDocument } from "../map/mapInfo.js";
import { parseState } from "../terrain/operations.js";
import { sampleArchitectureWater } from "./architectureSurface.js";
import { parseTacticalSurvey } from "./tacticalScheme.js";
import { fieldArchiveEvidence, renderMissionFieldSheet } from "./missionFieldSheet.js";
import { eventPresentation, renderTriggerSpatialSheet, spatialTriggerIndex, type SpatialEvent, type TriggerSheetInput } from "./missionTriggerSheet.js";
import { combineSpatialInventoryPanels, renderSpatialInventoryPanels, spatialInventory,
  spatialInventoryHtml } from "./spatialEntityAtlas.js";

const key = z.templateLiteral([z.enum(["point", "region", "camera", "unit"]), ":", z.number().int().nonnegative()]);
const event = z.object({
  id: z.string().regex(/^[A-Za-z0-9]{1,3}$/), role: z.enum(["start", "reward", "spawn", "attack", "nuke", "camera", "vision", "objective"]),
  title: z.string().min(1).max(64), condition: z.string().min(1).max(260), effect: z.string().min(1).max(260),
  refs: z.array(key).max(40).default([]),
  source: z.array(z.string().regex(/^\w+$/)).max(32).default([]),
  status: z.literal("design-only").optional(),
  presentation: z.enum(["once", "cinematic", "gameplay"]).optional(),
  at: z.tuple([z.number().min(0).max(256), z.number().min(0).max(256)]).optional(),
  links: z.array(z.object({ from: key, to: key, note: z.string().max(120).optional() }).strict()).max(24).optional(),
}).strict();
export const triggerSchemeInput = z.object({
  archive: z.string().min(1).max(512), survey: z.string().min(1).max(512).optional(),
  movementAudit: z.string().min(1).max(512).optional(),
  events: z.array(event).min(1).max(12).optional(),
}).strict();
const movementReport = z.object({ archiveSha256: z.string().length(64), journeys: z.array(z.object({
  options: z.array(z.object({ title: z.string().max(300), profiles: z.array(z.object({
    profile: z.string(), passed: z.boolean(), length: z.number().nullable(), minimumWidth: z.number().nullable(),
    path: z.array(z.object({ x:z.number().min(0).max(256), y:z.number().min(0).max(256) })).max(270000),
  })) })),
})) });
const sha = async (archive: string) => {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(archive)) hash.update(chunk);
  return hash.digest("hex");
};

async function terrainFromArchive(name: string, read: (entry: string) => Promise<Buffer | undefined>) {
  const entries = ["t3Terrain.xml", "t3HeightMap", "t3Water", "Base.SC2Data/GameData/WaterData.xml", "MapInfo"];
  const files = new Map((await Promise.all(entries.map(async file => [file, await read(file)] as const)))
    .flatMap(([file, bytes]) => bytes ? [[file, bytes] as const] : []));
  const state = parseState(files);
  const { descriptor, heights } = state;
  const width = descriptor.width - 1, height = descriptor.height - 1;
  if (width < 1 || height < 1 || width > 256 || height > 256)
    throw Error("WORLD_TRIGGER_TERRAIN_SIZE_UNSUPPORTED");
  if (descriptor.offset[0] !== 0 || descriptor.offset[1] !== 0 || descriptor.scale[0] !== 1 || descriptor.scale[1] !== 1)
    throw Error("WORLD_TRIGGER_TERRAIN_GRID_UNSUPPORTED");
  const rows = (sample: (x: number, y: number) => number) => Array.from({ length: height + 1 },
    (_, y) => Array.from({ length: width + 1 }, (_, x) => sample(x, y)));
  const water = sampleArchitectureWater(state).waterCells;
  const mapInfo = files.get("MapInfo");
  const playable = mapInfo && mapInfo.length >= 8 && mapInfo.readUInt32LE(4) === 39
    ? new MapInfoDocument(mapInfo).playableBounds : undefined;
  return { name, width, height, playable, heightRows: rows((x, y) => heights.z(x, y)),
    cliffLevels: rows((x, y) => heights.mask(x, y) & 255),
    ...(water && { waterCells: water.map(row => row.map(wet => wet === 1 ? 1 as const : 0 as const)) }) };
}

export async function renderTriggerScheme(workspace: Workspace, input: z.output<typeof triggerSchemeInput>) {
  const archive = workspace.resolveUserPath(input.archive);
  const [inventory, archiveSha256, verifiedSurvey] = await Promise.all([
    inspectArchive(archive), sha(archive), (async () => {
      if (!input.survey) return;
      const file = workspace.resolveUserPath(input.survey);
      if ((await fs.stat(file)).size > 8 * 1024 * 1024) throw Error("WORLD_TACTICAL_SURVEY_TOO_LARGE");
      return parseTacticalSurvey(await fs.readFile(file));
    })(),
  ]);
  if (verifiedSurvey && verifiedSurvey.source.sha256 !== archiveSha256) throw Error("WORLD_TRIGGER_SURVEY_ARCHIVE_MISMATCH");
  const read = async (name: string) => {
    const found = inventory.entries.find(f => f.name.toLowerCase() === name.toLowerCase() && !f.locale);
    return found ? readArchiveEntry(archive, found.name) : undefined;
  };
  const [objects, regions, galaxy, survey, pathing] = await Promise.all([read("Objects"), read("Regions"), read("MapScript.galaxy"),
    verifiedSurvey ?? terrainFromArchive(path.basename(archive, path.extname(archive)), read), verifiedSurvey && read("CellAttribute_Pnp")]);
  if (await sha(archive) !== archiveSha256) throw Error("WORLD_TRIGGER_ARCHIVE_CHANGED");
  const script = galaxy?.toString("utf8") ?? "";
  const placements = objects ? new PlacementDocument(objects.toString("utf8")).list({ cameraValues: true }) : [];
  const index = spatialTriggerIndex(script, regions?.toString("utf8") ?? "", placements);
  const indexed = new Map(index.functions.map(f => [f.name, f]));
  const known = new Set(index.anchors.map(a => a.key));
  let events: SpatialEvent[];
  if (input.events) {
    events = input.events.map(item => ({ ...item, refs: item.refs as SpatialEvent["refs"], links: item.links as SpatialEvent["links"] }));
    if (new Set(events.map(e => e.id)).size !== events.length) throw Error("WORLD_TRIGGER_DUPLICATE_EVENT_ID");
    for (const e of events) {
      if (input.events.find(item => item.id === e.id)?.status === "design-only" && e.source.length)
        throw Error("WORLD_TRIGGER_DESIGN_WITH_SOURCE: " + e.id);
      if (e.at && (e.at[0] > survey.width || e.at[1] > survey.height)) throw Error("WORLD_TRIGGER_EVENT_OUTSIDE_MAP: " + e.id);
      const direct = new Set(e.source.flatMap(name => {
        const f = indexed.get(name);
        if (!f) throw Error("WORLD_TRIGGER_UNKNOWN_SOURCE: " + name);
        return f.references.map(ref => ref.key);
      }));
      for (const ref of [...e.refs, ...(e.links ?? []).flatMap(l => [l.from, l.to])]) {
        if (!known.has(ref)) throw Error("WORLD_TRIGGER_UNKNOWN_ANCHOR: " + ref);
        if (e.source.length && !direct.has(ref)) throw Error("WORLD_TRIGGER_ANCHOR_UNLINKED: " + e.id + "/" + ref);
      }
    }
  } else {
    events = index.functions.map(f => ({ ...f, refs: [...new Set(f.references.filter(r => r.resolved).map(r => r.key))]
      .filter(id => !id.startsWith("unit:")) }))
      .filter(f => f.refs.length > 0).sort((a, b) => b.refs.length - a.refs.length || a.line - b.line).slice(0, 9)
      .map((f, i) => ({ id: String(i + 1), role: "reference", title: f.name.slice(0, 60),
        condition: f.registrations.join(", ") || "Прямая привязка в Galaxy",
        effect: f.refs.length + " координатных привязок. Функция начинается около строки " + f.line + ".",
    refs: f.refs, source: [f.name] }));
  }
  events = events.map(e => ({ ...e, presentation: eventPresentation(e) }));
  const designOnly = events.length > 0 && events.every(e => !e.source.length);
  const sheet: TriggerSheetInput = { survey, index, subtitle: designOnly ? "Проектные сцены · расположение по брифу" : "Точки · области · камеры · события",
    events, evidenceNote: designOnly ? "Проектные события. В исходнике карты нет подтверждения этих сцен." : events.length ? "Проверены прямые ссылки в архиве. Проектные и динамические связи учитываются отдельно." :
      "В архиве отсутствуют прямые координатные ссылки в MapScript.galaxy." };
  const [image, panels, combined] = await Promise.all([renderTriggerSpatialSheet(sheet), renderSpatialInventoryPanels(sheet),
    renderSpatialInventoryPanels(sheet, "combined")]);
  const dir = workspace.resolveUserPath(".sc2mcp-output/trigger-schemes");
  await fs.mkdir(dir, { recursive: true });
  const run = await fs.mkdtemp(path.join(dir, "trigger-"));
  const paths = { preview: path.join(run, "Trigger-Scheme.png"), data: path.join(run, "Trigger-Scheme.json"),
    inventory: path.join(run, "Spatial-Inventory.png"), anchors: path.join(run, "Spatial-Anchors.png"),
    scenes: path.join(run, "Scene-Catalog.html"), ...(verifiedSurvey ? { field: path.join(run, "Movement.png") } : {}) };
  const evidence = verifiedSurvey && fieldArchiveEvidence(placements, survey.width, survey.height, pathing);
  let audit;
  if(input.movementAudit){
    const auditFile=workspace.resolveUserPath(input.movementAudit);
    if((await fs.stat(auditFile)).size>16*1024*1024) throw Error("WORLD_MOVEMENT_AUDIT_TOO_LARGE");
    audit=movementReport.parse(JSON.parse(await fs.readFile(auditFile,"utf8")));
    if(!verifiedSurvey || audit.archiveSha256!==archiveSha256) throw Error("WORLD_MOVEMENT_AUDIT_ARCHIVE_MISMATCH");
  }
  const options=audit?.journeys.flatMap(j=>j.options) ?? [];
  const auditedTraces=options.flatMap(option=>{
    const p=option.profiles.find(p=>p.passed && p.path.length);
    return p?[{title:option.title,kind:"measured" as const,points:p.path.map(at=>[at.x,at.y] as [number,number])}]:[];
  });
  await Promise.all([
    fs.writeFile(paths.preview, image),
    fs.writeFile(paths.inventory, await combineSpatialInventoryPanels([panels])),
    fs.writeFile(paths.anchors, await combineSpatialInventoryPanels([combined], "Точки, регионы и камеры на карте")),
    fs.writeFile(paths.scenes, spatialInventoryHtml([sheet])),
    ...(paths.field && verifiedSurvey && evidence ? [
      renderMissionFieldSheet({ survey: verifiedSurvey, evidence, subtitle: "Подъёмы, размещение и ограничения движения",
        traces: [...Object.entries(verifiedSurvey.roads).map(([title, points]) => ({ title, points, kind: "traced" as const })), ...auditedTraces],
        annotations: [], cards: [...options.slice(0,6).map(option=>({ title:option.title,body:option.profiles.map(p=>
          p.profile+" · "+(p.passed ? `${p.length} кл., минимум ${p.minimumWidth} кл.` : "проход не найден")).join(" / ")})),{ title: "Проезды и ограничения",
          body: `Осей ${Object.keys(verifiedSurvey.roads).length}. Рамп ${verifiedSurvey.ramps?.length ?? 0}. ` +
            (evidence.paintedCount === null ? "Маска запретов недоступна." : `Закрытых клеток в маске Pnp: ${evidence.paintedCount}.`) +
            " Оси взяты из схемы местности. Проход юнитов в игре требует отдельной проверки." }] })
        .then(bytes => fs.writeFile(paths.field!, bytes)),
    ] : []),
    fs.writeFile(paths.data, JSON.stringify({ archiveSha256, archive: input.archive,
      ...(script ? { scriptSha256: createHash("sha256").update(script).digest("hex") } : {}),
      index, events, inventory: spatialInventory(sheet), ...(evidence ? { movement: evidence } : {}), ...(audit ? {movementAudit:audit} : {}),
      scope: "Literal Galaxy IDs and reviewed annotations. Dynamic references are outside the index." }, null, 2)),
  ]);
  const rel = (file: string) => path.relative(workspace.root, file).replaceAll("\\", "/");
  return { preview: rel(paths.preview), data: rel(paths.data), inventory: rel(paths.inventory), anchors: rel(paths.anchors),
    scenes: rel(paths.scenes), ...(paths.field ? { field: rel(paths.field) } : {}),
    archiveSha256, counts: Object.fromEntries(panels.map(layer => [layer.kind, layer.count])),
    spatialAnchors: index.anchors.length, indexedFunctions: index.functions.length, mappedEvents: events.length };
}
