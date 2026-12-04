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
const actorPath = z.object({
  title: z.string().trim().min(1).max(64),
  kind: z.enum(["surveyed", "interpretation", "design"]),
  stops: z.array(z.object({
    event: z.string().regex(/^[A-Za-z0-9]{1,3}$/),
    via: z.array(z.tuple([z.number(), z.number()])).max(24).default([]),
  }).strict()).min(2).max(12),
}).strict();
export const triggerSchemeInput = z.object({
  archive: z.string().min(1).max(512), survey: z.string().min(1).max(512).optional(),
  movementAudit: z.string().min(1).max(512).optional(),
  events: z.array(event).min(1).max(12).optional(),
  actorPath: actorPath.optional(),
}).strict();
export const plannedTriggerSchemeInput = z.object({
  planId: z.string().regex(/^[a-f0-9]{64}$/),
  actorPath: actorPath.refine(path => path.kind === "design").optional(),
  survey: z.string().min(1).max(512),
  events: z.array(event.extend({
    at: event.shape.at.unwrap(),
    refs: z.tuple([]).default([]),
    source: z.tuple([]).default([]),
    links: z.tuple([]).optional(),
  })).min(1).max(12).optional(),
}).strict();
type SchemeInput = z.output<typeof triggerSchemeInput> | z.output<typeof plannedTriggerSchemeInput>;
const movementPoint = z.object({ x: z.number().min(0).max(256), y: z.number().min(0).max(256) });
const slopeTrace = z.object({ profile: z.enum(["infantry", "vehicle", "column"]), passed: z.boolean(),
  minimumWidth: z.number().nullable(), path: z.array(movementPoint).max(270000) });
const movementReport = z.object({ archiveSha256: z.string().length(64), journeys: z.array(z.object({
  options: z.array(z.object({ title: z.string().max(300), profiles: z.array(z.object({
    profile: z.string(), passed: z.boolean(), length: z.number().nullable(), minimumWidth: z.number().nullable(),
    path: z.array(z.object({ x:z.number().min(0).max(256), y:z.number().min(0).max(256) })).max(270000),
  })) })),
})), detours: z.array(z.object({ id: z.string().max(64), purpose: z.string().max(300),
  profiles: z.array(z.object({ profile: z.enum(["infantry", "vehicle", "column"]), passed: z.boolean(), shortcutBlocked: z.boolean(),
    detourLength: z.number().nullable(),
    detourPath: z.array(z.object({ x: z.number().min(0).max(256), y: z.number().min(0).max(256) })).max(270000),
  })).max(3),
})).max(12).default([]), terraceAccess: z.array(z.object({
  id: z.string().max(64), site: z.string().max(64), passed: z.boolean(),
  ramps: z.array(z.object({ side: z.enum(["north", "east", "south", "west"]), native: z.boolean(),
    rise: z.number(), profiles: z.array(slopeTrace).max(3) })).max(6),
  upperConnections: z.array(slopeTrace).max(15),
})).max(128).default([]), operationalCourts: z.array(z.object({
  id: z.string().max(64), purpose: z.string().max(300),
  clearArea: z.number(), areaPassed: z.boolean(),
  approaches: z.array(z.object({ id: z.string().max(64), width: z.number(), profiles: z.array(slopeTrace).max(3) })).max(6),
  stations: z.array(z.object({ id: z.string().max(64), minimum: z.number(), passed: z.boolean(),
    placements: z.array(movementPoint).max(600) })).max(12).nullable(),
})).max(16).default([]) });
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

export async function renderTriggerScheme(workspace: Workspace, input: SchemeInput) {
  const planned = "planId" in input;
  const archive = "archive" in input ? workspace.resolveUserPath(input.archive) : undefined;
  const [inventory, archiveSha256, verifiedSurvey] = await Promise.all([
    archive ? inspectArchive(archive) : undefined, archive ? sha(archive) : undefined, (async () => {
      if (!input.survey) return;
      const file = workspace.resolveUserPath(input.survey);
      if ((await fs.stat(file)).size > 8 * 1024 * 1024) throw Error("WORLD_TACTICAL_SURVEY_TOO_LARGE");
      return parseTacticalSurvey(await fs.readFile(file));
    })(),
  ]);
  if (planned) {
    const planFile = workspace.resolveUserPath(".sc2mcp-output/world/" + input.planId + "/plan.json");
    if (verifiedSurvey?.source.planId !== input.planId || await sha(planFile) !== input.planId)
      throw Error("WORLD_TRIGGER_SURVEY_PLAN_MISMATCH");
  } else if (verifiedSurvey && verifiedSurvey.source.sha256 !== archiveSha256) {
    throw Error("WORLD_TRIGGER_SURVEY_ARCHIVE_MISMATCH");
  }
  const read = async (name: string) => {
    const found = inventory?.entries.find(f => f.name.toLowerCase() === name.toLowerCase() && !f.locale);
    return found && archive ? readArchiveEntry(archive, found.name) : undefined;
  };
  const [objects, regions, galaxy, survey, pathing] = await Promise.all([
    read("Objects"), read("Regions"), read("MapScript.galaxy"), verifiedSurvey ?? (archive && terrainFromArchive(path.basename(archive, path.extname(archive)), read)),
    verifiedSurvey && read("CellAttribute_Pnp"),
  ]);
  if (!survey) throw Error("WORLD_TRIGGER_SURVEY_REQUIRED");
  if (archive && await sha(archive) !== archiveSha256) throw Error("WORLD_TRIGGER_ARCHIVE_CHANGED");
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
  const usesDesignedScenes = !input.events && events.length === 0 && !!verifiedSurvey?.designedScenes?.length;
  if (usesDesignedScenes) events = verifiedSurvey!.designedScenes!.map(scene => ({
    ...scene, refs: [], source: [],
  }));
  events = events.map(e => ({ ...e, presentation: eventPresentation(e) }));
  const designOnly = events.length > 0 && events.every(e => !e.source.length);
  const actorRoute = input.actorPath ? {
    title: input.actorPath.title, kind: input.actorPath.kind,
    points: input.actorPath.stops.flatMap(stop => {
      const event = events.find(event => event.id === stop.event);
      const target = event?.at ?? index.anchors.find(anchor => anchor.at && event?.refs.includes(anchor.key))?.at;
      if (!target || stop.via.some(([x, y]) => x < 0 || y < 0 || x > survey.width || y > survey.height))
        throw Error("WORLD_TRIGGER_ACTOR_PATH_STOP: " + stop.event);
      return [...stop.via, target];
    }),
  } : usesDesignedScenes && verifiedSurvey?.designedActorRoute ? {
    ...verifiedSurvey.designedActorRoute, kind: "design" as const,
  } : undefined;
  const sheet: TriggerSheetInput = { survey, index, subtitle: planned || designOnly ? "Проектные сцены · расположение по брифу" : "Точки · области · камеры · события",
    events, actorRoute, evidenceNote: planned ? "Стадия планировки. Сцены показаны по брифу, архив карты ещё не собран." : designOnly ? "Проектные события. В исходнике карты нет подтверждения этих сцен." : events.length ? "Проверены прямые ссылки в архиве. Проектные и динамические связи учитываются отдельно." :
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
  if("movementAudit" in input && input.movementAudit){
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
  const detours = audit?.detours ?? [];
  const detourTraces = detours.flatMap(detour => {
    const path = detour.profiles.find(profile => profile.passed)?.detourPath;
    return path?.length ? [{ title: detour.id, kind: "alternative" as const,
      points: path.map(({ x, y }) => [x, y] as [number, number]) }] : [];
  });
  const terraces = audit?.terraceAccess ?? [];
  const terraceTraces = terraces.flatMap(terrace => [...terrace.ramps.map(ramp =>
    ramp.profiles.find(profile => profile.passed)), terrace.upperConnections.find(connection => connection.passed)]
    .flatMap(trace => trace ? [{ title: terrace.id, kind: "alternative" as const,
      points: trace.path.map(({ x, y }) => [x, y] as [number, number]) }] : []));
  const sideName = { north: "север", south: "юг", east: "восток", west: "запад" };
  const courts = audit?.operationalCourts ?? [];
  const courtTraces = courts.flatMap(court => court.approaches.flatMap(approach => {
    const trace = approach.profiles.find(profile => profile.passed);
    return trace ? [{ title: approach.id, kind: "measured" as const,
      points: trace.path.map(({ x, y }) => [x, y] as [number, number]) }] : [];
  }));
  const courtCards = courts.map(court => ({ title: court.id, body: [
    court.purpose, `Свободная площадь ${court.clearArea} кл.².`,
    ...court.approaches.map(approach => approach.id + " · " + approach.profiles.map(profile =>
      profile.profile + " " + (profile.passed ? profile.minimumWidth + " кл." : "закрыто")).join(" / ")),
    ...(court.stations ?? []).map(station => station.id + " · " + station.placements.length + " из " + station.minimum),
  ].join("\n") }));
  await Promise.all([
    fs.writeFile(paths.preview, image),
    fs.writeFile(paths.inventory, await combineSpatialInventoryPanels([panels])),
    fs.writeFile(paths.anchors, await combineSpatialInventoryPanels([combined], "Точки, регионы и камеры на карте")),
    fs.writeFile(paths.scenes, spatialInventoryHtml([sheet])),
    ...(paths.field && verifiedSurvey && evidence ? [
      renderMissionFieldSheet({ survey: verifiedSurvey, evidence, subtitle: "Подъёмы, размещение и ограничения движения",
        traces: [...Object.entries(verifiedSurvey.roads).map(([title, points]) => ({ title, points, kind: "traced" as const })),
          ...auditedTraces, ...detourTraces, ...terraceTraces, ...courtTraces],
        annotations: [], cards: [...courtCards, ...options.slice(0,6).map(option=>({ title:option.title,body:option.profiles.map(p=>
          p.profile+" · "+(p.passed ? `${p.length} кл., минимум ${p.minimumWidth} кл.` : "проход не найден")).join(" / ")})),
          ...detours.map(detour => ({ title: "Обход препятствия", body: detour.purpose + " " + detour.profiles.map(p =>
            ({ infantry: "Пехота", vehicle: "Техника", column: "Колонна" }[p.profile]) + " · " +
            (p.passed ? `${p.detourLength} кл. в обход` : p.shortcutBlocked ? "обход не найден" : "зона проходима")).join(" / ") })),
          ...terraces.map(terrace => ({ title: "Доступ к верхней площадке",
            body: terrace.ramps.map(ramp => `${sideName[ramp.side]} · подъём ${ramp.rise} · ${ramp.profiles
              .map(p => p.passed ? `${p.minimumWidth} кл.` : "закрыто").join(" / ")}`).join("\n") })),
          { title: "Проезды и ограничения",
          body: `Осей ${Object.keys(verifiedSurvey.roads).length}. Рамп ${verifiedSurvey.ramps?.length ?? 0}. ` +
            (evidence.paintedCount === null ? "Маска запретов недоступна." : `Закрытых клеток в маске Pnp: ${evidence.paintedCount}.`) +
            " Оси взяты из схемы местности. Проход юнитов в игре требует отдельной проверки." }] })
        .then(bytes => fs.writeFile(paths.field!, bytes)),
    ] : []),
    fs.writeFile(paths.data, JSON.stringify({ ...(planned ? { planId: input.planId } : { archiveSha256, archive: input.archive }),
      ...(script ? { scriptSha256: createHash("sha256").update(script).digest("hex") } : {}),
      index, events, ...(input.actorPath && { actorPath: input.actorPath }), ...(actorRoute && { actorRoute }),
      inventory: spatialInventory(sheet), ...(evidence ? { movement: evidence } : {}), ...(audit ? {movementAudit:audit} : {}),
      scope: planned ? "Design-only events and planned geometry." : "Literal Galaxy IDs and reviewed annotations. Dynamic references are outside the index." }, null, 2)),
  ]);
  const rel = (file: string) => path.relative(workspace.root, file).replaceAll("\\", "/");
  return { preview: rel(paths.preview), data: rel(paths.data), inventory: rel(paths.inventory), anchors: rel(paths.anchors),
    scenes: rel(paths.scenes), ...(paths.field ? { field: rel(paths.field) } : {}),
    archiveSha256, counts: Object.fromEntries(panels.map(layer => [layer.kind, layer.count])),
    spatialAnchors: index.anchors.length, indexedFunctions: index.functions.length, mappedEvents: events.length };
}
