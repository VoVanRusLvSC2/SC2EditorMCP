import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import * as z from "zod/v4";
import type { Workspace } from "../../core/workspace.js";
import { architectureGrid, architectureGridHtml } from "./architectureGrid.js";
import { architectureAtlas, atlasLayers, type ArchitectureAtlas } from "./architectureAtlas.js";
import { briefingDirections, districtData, renderDistricts, renderMissionConcept } from "./campaignBriefing.js";
import { architectureMaterialLegend, architectureStep } from "./architectureSurface.js";
import { plannedScene } from "./missionArchitecture.js";
import { equipmentPlanHtml, type planEquipment } from "./equipmentPlan.js";

export const tacticalStyle = z.enum(["tactical", "architecture"]);
export type TacticalStyle = z.infer<typeof tacticalStyle>;
export const architectureBrief = z.object({
  goal: z.string().trim().min(1).max(400),
  stages: z.array(z.string().trim().min(1).max(300)).max(12),
  zones: z.record(z.string().min(1).max(64), z.string().trim().min(1).max(450)),
}).strict();
export type ArchitectureBrief = z.infer<typeof architectureBrief>;
export const tacticalSchemeInput = z.object({ survey: z.string().min(1), style: tacticalStyle.optional() }).strict();
export type TacticalSchemeInput = z.infer<typeof tacticalSchemeInput>;

const point = z.tuple([z.number(), z.number()]);
const feature = z.object({
  title: z.string().trim().min(1).max(60),
  outline: z.array(point).min(3).max(256).optional(),
  xy: point.optional(),
  role: z.enum(["entry", "base", "checkpoint", "objective", "terrain"]).optional(),
}).refine(row => row.outline || row.xy);
const trace = z.array(point).min(2).max(512);
const surveySchema = z.object({
  version: z.literal(1),
  name: z.string().trim().min(1).max(64),
  source: z.object({ sha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    planId: z.string().regex(/^[a-f0-9]{64}$/).optional(), gridOrigin: z.literal("southwest"),
    evidence: z.record(z.string(), z.enum(["archive", "interpretation", "missing"])).optional(),
    mapInfoVersion: z.number().int().optional(),
  }),
  width: z.number().int().min(8).max(256),
  height: z.number().int().min(8).max(256),
  heightRows: z.array(z.array(z.number().min(-256).max(256)).max(257)).max(257),
  cliffLevels: z.array(z.array(z.number().int().min(0).max(15)).max(257)).max(257),
  cliffMeshCells: z.array(z.array(z.union([z.boolean(), z.literal(0), z.literal(1)])).max(256)).max(256),
  roads: z.record(z.string(), trace).default({}),
  directions: z.array(z.object({
    id: z.string().max(68), title: z.string().max(80), reason: z.string().max(220),
    kind: z.enum(["surveyed", "design", "interpretation"]),
    points: trace,
  }).strict()).max(4).optional(),
  designedScenes: z.array(plannedScene.omit({ at: true }).extend({ at: point }).strict()).max(15).optional(),
  designedActorRoute: z.object({ title: z.string().max(64), points: trace }).strict().optional(),
  roadWidths: z.record(z.string(), z.number().positive().max(64)).optional(),
  firstLook: z.object({
    routes: z.array(z.object({
      kind: z.enum(["approach", "advance", "service", "attack"]), points: trace,
      uncertain: z.boolean().optional(),
    }).strict()).min(1).max(12),
    serviceNote: z.string().max(130).optional(),
    stops: z.array(z.object({
      at: point, kind: z.enum(["approach", "base", "assault", "exit", "bonus"]),
      title: z.string().max(48),
      outline: z.array(point).min(3).max(32).optional(),
      outlineEvidence: z.enum(["photo", "plan"]).optional(),
    }).strict()).min(2).max(13),
  }).strict().optional(),
  walls: z.array(trace).max(512).optional(),
  ramps: z.array(z.tuple([point, point])).max(96).optional(),
  interiors: z.array(z.object({
    id: z.string().max(64), zone: z.string().max(64), title: z.string().max(56),
    purpose: z.string().max(170), at: point, floor: z.string().max(128),
    size: z.tuple([z.number().positive().max(64), z.number().positive().max(64)]).optional(),
    aisles: z.array(z.object({ from: point, to: point, width: z.number().positive().max(12) }).strict()).max(24),
  }).strict()).max(192).optional(),
  platforms: z.array(z.array(point).min(3).max(64)).max(192).optional(),
  playable: z.object({ left: z.number(), bottom: z.number(), right: z.number(), top: z.number() }).optional(),
  zones: z.array(z.object({ id: z.string().min(1).max(64), title: z.string().min(1).max(64), xy: point,
    outline: z.array(point).min(3).max(256).optional(),
  }).strict()).max(64).optional(),
  brief: architectureBrief.optional(),
  materialCells: z.array(z.array(z.string().max(128)).max(256)).max(256).optional(),
  waterCells: z.array(z.array(z.union([z.literal(0), z.literal(1), z.literal(2)])).max(256)).max(256).optional(),
  cliffTiles: z.array(z.object({ x: z.number().int().nonnegative().multipleOf(2),
    y: z.number().int().nonnegative().multipleOf(2), flags: z.number().int().min(1).max(0xffffffff),
    set: z.string().min(1).max(128).nullable(), variant: z.number().int().min(0).max(65535) })).max(16384).optional(),
  coverageMarkers: z.array(z.object({ at: point, title: z.string().trim().min(1).max(38) }).strict()).max(4).optional(),
  textureBlocks: z.array(z.object({
    paintedTexels: z.number().int().min(0).max(1600),
    mixedTexels: z.number().int().min(0).max(1600),
    weights: z.record(z.string().min(1).max(128), z.number().int().positive().max(192000)),
  }).strict()).max(2704).optional(),
  cropPlots: z.array(z.object({ center: point, radius: z.number().positive().max(24),
    outline: z.array(point).min(3).max(32).optional(),
  }).strict()).max(384).optional(),
  features: z.array(feature).max(12).default([]),
  placements: z.array(z.object({
    kind: z.enum(["Unit", "Doodad", "TerrainObject"]), id: z.string().max(128), x: z.number(), y: z.number(),
    rotation: z.number().optional(), scale: z.number().positive().optional(), owner: z.number().int().min(0).max(16).optional(),
    extent: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(),
  })).max(20000).default([]),
});
export type Survey = z.infer<typeof surveySchema>;
export const surveyAnnotations = surveySchema.pick({ brief: true, directions: true, firstLook: true,
  zones: true, roads: true, features: true, interiors: true }).partial().strict();
type Point = z.infer<typeof point>;
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const escape = (value: string) => value.replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[ch]!);
const figureWidth = 1512;
const figureHeight = 1196;
const frame = { x: 48, y: 113, size: 1000 };

function validateGeometry(survey: Survey) {
  const { width, height, heightRows, cliffLevels, cliffMeshCells, roads, roadWidths, features, placements, cropPlots,
    walls, ramps, platforms, playable, zones, brief, materialCells, textureBlocks, coverageMarkers, waterCells, cliffTiles } = survey;
  if ([heightRows, cliffLevels].some(grid => grid.length !== height + 1 || grid.some(row => row.length !== width + 1)) ||
      cliffMeshCells.length !== height || cliffMeshCells.some(row => row.length !== width) ||
      [materialCells, waterCells].some(grid => grid && (grid.length !== height || grid.some(row => row.length !== width))))
    throw Error("WORLD_TACTICAL_GRID_DIMENSIONS");
  if (textureBlocks) {
    const columns = Math.ceil(width / architectureStep), rows = Math.ceil(height / architectureStep);
    if (textureBlocks.length !== columns * rows || textureBlocks.some(({ paintedTexels, mixedTexels, weights }, i) => {
      const widthInBlock = Math.min(architectureStep, width - i % columns * architectureStep);
      const heightInBlock = Math.min(architectureStep, height - Math.floor(i / columns) * architectureStep);
      const amounts = Object.values(weights);
      const total = amounts.reduce((sum, amount) => sum + amount, 0);
      return paintedTexels > widthInBlock * heightInBlock * 64 || mixedTexels > paintedTexels ||
        amounts.length > 64 || total < paintedTexels || total > paintedTexels * 120;
    })) throw Error("WORLD_TACTICAL_TEXTURE_BLOCKS");
  }
  const within = ([x, y]: Point) => x >= 0 && x <= width && y >= 0 && y <= height;
  if (Object.keys(roads).length > 96 || Object.values(roads).some(road => !road.every(within)) ||
      (roadWidths && Object.keys(roadWidths).some(id => !Object.hasOwn(roads, id))) ||
      survey.directions?.some(direction => !direction.points.every(within)) ||
      survey.firstLook?.stops.some(stop => !within(stop.at) || stop.outline?.some(point => !within(point))) ||
      survey.designedScenes?.some(scene => !within(scene.at)) || survey.designedActorRoute?.points.some(point => !within(point)) ||
      survey.firstLook?.routes.some(route => !route.points.every(within)) ||
      walls?.some(wall => !wall.every(within)) ||
      cliffTiles?.some(({ x, y }) => x + 2 > width || y + 2 > height) ||
      survey.interiors?.some(space => !within(space.at) || space.aisles.some(a => !within(a.from) || !within(a.to))) ||
      platforms?.some(outline => !outline.every(within)) ||
      coverageMarkers?.some(marker => !within(marker.at)) ||
      zones?.some(zone => !within(zone.xy) || zone.outline && !zone.outline.every(within)) ||
      zones && new Set(zones.map(zone => zone.id)).size !== zones.length ||
      brief && Object.keys(brief.zones).some(id => !zones?.some(zone => zone.id === id)) ||
      ramps?.some(([a, b]) => !within(a) || !within(b) || a[0] === b[0] && a[1] === b[1]) ||
      (playable && (!within([playable.left, playable.bottom]) || !within([playable.right, playable.top]) ||
        playable.left >= playable.right || playable.bottom >= playable.top)) ||
      features.some(({ xy, outline }) => (xy && !within(xy)) || (outline && !outline.every(within))) ||
      cropPlots?.some(({ center, outline }) => !within(center) || outline && !outline.every(within)) ||
      placements.some(({ x, y, extent }) => !within([x, y]) || extent &&
        (!within([extent[0], extent[1]]) || !within([extent[2], extent[3]]) ||
          extent[0] >= extent[2] || extent[1] >= extent[3]))) throw Error("WORLD_TACTICAL_INVALID_GEOMETRY");
}

type MaterialLegend = Awaited<ReturnType<typeof architectureMaterialLegend>>;
type CoverageLayer = {
  raster: Buffer;
  legend: MaterialLegend;
  grid: ReturnType<typeof architectureGrid>;
};
type AtlasLayer = {
  data: ArchitectureAtlas["data"];
  layers: ReturnType<typeof atlasLayers>;
  mode: "layout" | "sectors" | "relief";
};

async function materialRaster(survey: Survey, legend: MaterialLegend) {
  if (!survey.materialCells) return undefined;
  const { width, height, materialCells } = survey;
  const pixels = Buffer.alloc(width * height * 4);
  for (const [y, row] of materialCells.entries()) {
    for (const [x, id] of row.entries()) {
      const color = legend[id]?.color;
      if (!color) continue;
      const offset = ((height - 1 - y) * width + x) * 4;
      pixels.writeUInt32BE(Number.parseInt(color.slice(1) + "ff", 16), offset);
    }
  }
  return sharp(pixels, { raw: { width, height, channels: 4 } })
    .resize(width * 4, height * 4, { kernel: "nearest" }).png().toBuffer();
}

function coverageCallouts(survey: Survey, coverage: CoverageLayer, px: (x: number) => number, py: (y: number) => number) {
  const marks = survey.coverageMarkers ?? survey.features.flatMap(feature => feature.xy &&
    (feature.role === "entry" || feature.role === "objective")
    ? [{ at: feature.xy, title: feature.title.slice(0, 38) }] : []).slice(0, 2);
  const used: Array<{ x: number; y: number; w: number; h: number }> = [];
  return marks.map(({ at: [x, y], title }) => {
    const cell = coverage.grid.cells.find(({ bounds: [left, bottom, right, top] }) => x >= left &&
      x < right && y >= bottom && y < top);
    if (!cell) return "";
    const [left, bottom, right, top] = cell.bounds, ax = px((left + right) / 2), ay = py((bottom + top) / 2);
    const weights = Object.entries(cell.textureMix?.weights ?? {});
    const total = weights.reduce((sum, [, weight]) => sum + weight, 0);
    const [id, weight] = weights[0] ?? Object.entries(cell.materials)[0] ?? [];
    if (!id) return "";
    const percent = total ? ` · ${(weight / total * 100).toFixed(1).replace(".", ",")}%` : "";
    const name = coverage.legend[id]?.name ?? id;
    const box = { w: 302, h: 66 };
    const insideX = (v: number) => Math.max(px(0) + 10, Math.min(px(survey.width) - box.w - 10, v));
    const insideY = (v: number) => Math.max(py(survey.height) + 10, Math.min(py(0) - box.h - 10, v));
    const east = x < survey.width * .54;
    const candidates = (east ? [px(right) + 28, px(left) - box.w - 28] : [px(left) - box.w - 28, px(right) + 28])
      .flatMap(xx => [22, -86, 85, -145].map(dy => ({ ...box, x: insideX(xx), y: insideY(ay + dy) })));
    const label = candidates.find(c => used.every(a => c.x >= a.x + a.w + 8 || c.x + c.w + 8 <= a.x ||
      c.y >= a.y + a.h + 8 || c.y + c.h + 8 <= a.y));
    if (!label) return "";
    used.push(label);
    const edgeX = ax < label.x ? label.x : ax > label.x + box.w ? label.x + box.w : ax;
    const tiles = cell.materialTiles?.slice().reverse().flatMap((row, y) => row.map((id, x) =>
      `<rect x="${label.x + box.w - 51 + x * 8}" y="${label.y + 13 + y * 8}" width="7" height="7" rx="1"
        fill="${coverage.legend[id]?.color ?? "#455c52"}"/>`)).join("") ?? "";
    return `<rect x="${px(left)}" y="${py(top)}" width="${px(right) - px(left)}" height="${py(bottom) - py(top)}"
      fill="none" stroke="#fff4cf" stroke-width="2.4"/>
      <path d="M${ax} ${ay}L${edgeX} ${label.y + 23}" stroke="#fff4cf" stroke-width="1.6"/>
      <circle cx="${ax}" cy="${ay}" r="3" fill="#fff4cf"/>
      <rect x="${label.x}" y="${label.y}" width="${box.w}" height="${box.h}" rx="7"
        fill="#101f18" fill-opacity=".98" stroke="#a8c0aa"/>
      <text x="${label.x + 12}" y="${label.y + 19}" font-size="14" font-weight="700" fill="#f3f4dc">${escape(title)}</text>
      <text x="${label.x + 12}" y="${label.y + 38}" font-size="13" fill="#dbe9d8">${escape(name.slice(0, 27) + percent)}</text>
      <text x="${label.x + 12}" y="${label.y + 55}" font-size="11" fill="#a4bdac">X ${left}–${right} · Y ${bottom}–${top}</text>${tiles}`;
  }).join("");
}

async function terrainImage(survey: Survey) {
  const { width, height, heightRows, cliffLevels, cliffMeshCells } = survey;
  const scale = 4;
  const pixels = Buffer.alloc(width * height * scale * scale * 3);
  const stride = width * scale;
  for (let py = 0; py < height * scale; py++) {
    const sy = height - (py + .5) / scale;
    const y = Math.floor(sy);
    const fy = sy - y;
    for (let px = 0; px < stride; px++) {
      const sx = (px + .5) / scale;
      const x = Math.floor(sx);
      const fx = sx - x;
      const a = heightRows[y][x], b = heightRows[y][x + 1];
      const c = heightRows[y + 1][x], d = heightRows[y + 1][x + 1];
      const dx = (b - a) * (1 - fy) + (d - c) * fy;
      const dy = (c - a) * (1 - fx) + (d - b) * fx;
      const light = (-.57 * dx + .65 * dy + .76) / Math.hypot(dx, dy, 1);
      const rock = cliffMeshCells[y][x] || Math.hypot(dx, dy) > .65;
      const tier = cliffLevels[Math.round(sy)][Math.round(sx)];
      const grain = 2 * Math.sin(px * 8.7 + py * 5.1) + Math.sin(sx * 2.1 + sy) * Math.cos(sy * 1.7);
      const altitude = Math.min(tier, 5) * 5;
      const shade = Math.max(-10, Math.min(26, (light - .68) * 52));
      const p = (py * stride + px) * 3;
      pixels[p] = Math.max(4, 10 + altitude * .28 + shade * .47 + grain + (rock ? 4 : 0));
      pixels[p + 1] = Math.max(11, 30 + altitude + shade + grain + (rock ? 6 : 0));
      pixels[p + 2] = Math.max(9, 25 + altitude * .72 + shade * .77 + grain + (rock ? 4 : 0));
    }
  }
  return sharp(pixels, { raw: { width: stride, height: height * scale, channels: 3 } }).png().toBuffer();
}

function contourPath(grid: number[][], levels: number[], project: (x: number, y: number) => string, mask?: Survey["cliffMeshCells"]) {
  const segments: string[] = [];
  for (let y = 0; y < grid.length - 1; y++) {
    for (let x = 0; x < grid[y].length - 1; x++) {
      if (mask?.[y][x]) continue;
      const corners: Point[] = [[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]];
      const values = corners.map(([cx, cy]) => grid[cy][cx]);
      const low = Math.min(...values), high = Math.max(...values);
      for (const level of levels) {
        if (level <= low || level > high) continue;
        const crossings: string[] = [];
        for (let i = 0; i < 4; i++) {
          const j = (i + 1) % 4;
          if ((values[i] >= level) === (values[j] >= level)) continue;
          const t = (level - values[i]) / (values[j] - values[i]);
          const [ax, ay] = corners[i], [bx, by] = corners[j];
          crossings.push(project(ax + (bx - ax) * t, ay + (by - ay) * t));
        }
        if (crossings.length === 2) segments.push(`M${crossings[0]}L${crossings[1]}`);
        if (crossings.length === 4) {
          const centerHigh = values.reduce((sum, value) => sum + value, 0) / 4 >= level;
          const start = centerHigh === (values[0] >= level) ? 0 : 1;
          segments.push(`M${crossings[start]}L${crossings[start + 1]}M${crossings[start + 2]}L${crossings[(start + 3) % 4]}`);
        }
        if (segments.length > 160_000) throw Error("WORLD_TACTICAL_CONTOUR_BUDGET");
      }
    }
  }
  return segments.join("");
}

const zergBuildings = new Set(["Hatchery", "Lair", "SpawningPool", "SpineCrawler",
  "EvolutionChamber", "RoachWarren", "SporeCrawler", "HydraliskDen"]);
const zergDefenders = new Set(["Roach", "Zergling", "Hydralisk"]);
const buildings = new Set(["CommandCenter", "Barracks", "EngineeringBay", "SupplyDepot", "Bunker",
  "MissileTurret", "SiegeTank", "Factory", "Starport", ...zergBuildings]);

const roleColors = { entry: "#8df1c9", base: "#edbd80", checkpoint: "#9bc5ec", objective: "#f4eb9d", terrain: "#86b69f" };

function tacticalSvg(survey: Survey, base: Buffer, style: TacticalStyle, coverage?: CoverageLayer,
  atlas?: AtlasLayer, water = "", overview = false, overviewMaterials?: Buffer) {
  const { width, height, cliffLevels, heightRows, cliffMeshCells, features, roads, placements, cropPlots } = survey;
  const architecture = style === "architecture";
  const layout = atlas?.mode === "layout";
  const unit = frame.size / Math.max(width, height);
  const w = width * unit, h = height * unit;
  const left = frame.x + (frame.size - w) / 2, top = frame.y + (frame.size - h) / 2;
  const px = (x: number) => left + x * unit;
  const py = (y: number) => top + h - y * unit;
  const project = (x: number, y: number) => `${px(x).toFixed(2)} ${py(y).toFixed(2)}`;
  const poly = (points: Point[]) => `M${points.map(([x, y]) => project(x, y)).join("L")}`;
  const tierCount = Math.max(...cliffLevels.map(row => Math.max(...row)));
  const cliff = contourPath(cliffLevels, Array.from({ length: tierCount }, (_, i) => i + .5), project);
  const minimum = Math.min(...heightRows.map(row => Math.min(...row)));
  const maximum = Math.max(...heightRows.map(row => Math.max(...row)));
  const contourStep = maximum - minimum > 40 ? 2 : .5;
  const start = Math.floor(minimum / contourStep);
  const count = Math.ceil(maximum / contourStep) - start + 1;
  const contours = layout || (overview && !survey.playable) ? "" :
    contourPath(heightRows, Array.from({ length: count }, (_, i) => (start + i) * contourStep), project, cliffMeshCells);
  const worldFrame = `M${left} ${top}h${w}v${h}h-${w}Z`;
  const playableEdge = survey.playable ? (() => {
    const { left: a, bottom: b, right: c, top: d } = survey.playable;
    return poly([[a, b], [c, b], [c, d], [a, d]]) + "Z";
  })() : "";
  const gridStep = layout ? 25 : architecture ? 5 : Math.max(width, height) > 144 ? 16 : 8;
  const grid: string[] = [], ticks: string[] = [];
  for (let x = 0; x <= width; x += gridStep) {
    grid.push(`M${px(x)} ${top}v${h}`);
    if (layout || !architecture || x % 20 === 0)
      ticks.push(`<text x="${px(x)}" y="${top + h + 22}" text-anchor="middle">${x}</text>`);
  }
  for (let y = 0; y <= height; y += gridStep) {
    grid.push(`M${left} ${py(y)}h${w}`);
    if (layout || !architecture || y % 20 === 0)
      ticks.push(`<text x="${left - 10}" y="${py(y) + 4}" text-anchor="end">${y}</text>`);
  }
  const routeLines = Object.values(roads).map(poly);
  const tint = (i: number) => architecture ? roleColors[features[i].role ?? "terrain"] : "#8ee0b5";
  const outlines = features.flatMap((row, i) => row.outline ? [{ trace: poly(row.outline) + "Z", tint: tint(i) }] : []);
  const anchors = features.map(row => row.xy ?? [
    row.outline!.reduce((sum, [x]) => sum + x, 0) / row.outline!.length,
    row.outline!.reduce((sum, [, y]) => sum + y, 0) / row.outline!.length,
  ]);
  const pins = anchors.map(([x, y], i) => `<g transform="translate(${px(x)} ${py(y)})">
    <circle r="${architecture ? 13 : 17}" fill="#081611" fill-opacity=".93" stroke="${tint(i)}" stroke-width="${architecture ? 2 : 1.3}"/>
    <text y="4.5" fill="#d0f7de" font-size="13" font-weight="700" text-anchor="middle">${i + 1}</text></g>`);
  const equipment: string[] = [], landscape: string[] = [];
  const exteriorClusters = new Set<number>();
  const bounds = survey.playable;
  for (const row of layout ? [] : placements) {
    const { id, kind, x, y } = row;
    if (overview) {
      if (!bounds || (x >= bounds.left && x < bounds.right && y >= bounds.bottom && y < bounds.top) ||
          kind === "Unit") continue;
      const cluster = Math.floor(y / 2) * Math.ceil(width / 2) + Math.floor(x / 2);
      if (exteriorClusters.has(cluster)) continue;
      exteriorClusters.add(cluster);
      const industrial = kind === "TerrainObject" ||
        /Crate|Barrels|Barrier|Garage|Factory|Tank|Pipes|Floodlight|Ruin|Building|Platform/i.test(id);
      const size = industrial ? 4.5 : 2.8;
      landscape.push(industrial
        ? `<rect x="${px(x)-size}" y="${py(y)-size*.56}" width="${size*2}" height="${size*1.12}" rx="1"
          fill="#a0aa98" stroke="#1a2a21" stroke-width=".7" opacity=".66"/>`
        : `<circle cx="${px(x)}" cy="${py(y)}" r="${size}" fill="#93b395" opacity=".58"/>`);
      continue;
    }
    if (kind === "Unit" && buildings.has(id)) {
      const size = /CommandCenter|Hatchery|Lair/.test(id) ? 25 : 13;
      const tint = zergBuildings.has(id) ? "#c69568" : "#83c3a3";
      const rotation = -(row.rotation ?? 0) % (2 * Math.PI) * 180 / Math.PI;
      equipment.push(`<rect x="${-size / 2}" y="${-size / 2}" width="${size}" height="${size}" rx="2" fill="${tint}" fill-opacity=".2" stroke="${tint}" stroke-width="1.3" transform="translate(${px(x)} ${py(y)}) rotate(${rotation})"/>`);
    } else if (kind === "Unit" && zergDefenders.has(id)) {
      equipment.push(`<circle cx="${px(x)}" cy="${py(y)}" r="3.5" fill="#c69568"/>`);
    } else if (/MineralField|VespeneGeyser|CreepTumor/.test(id)) {
      equipment.push(`<circle cx="${px(x)}" cy="${py(y)}" r="${id === "VespeneGeyser" ? 4 : 2.5}" fill="${id === "CreepTumor" ? "#bd8459" : "#9cc9b6"}" opacity=".72"/>`);
    } else if (kind === "Doodad" && /Rock|Tree|Foliage|Cactus|Crate|Barrels|Barrier|Garage|Tank|Pipes|Floodlight/.test(id)) {
      const built = /Crate|Barrels|Barrier|Garage|Tank|Pipes|Floodlight/.test(id);
      const size = Math.max(1.4, Math.min(6, (row.scale ?? 1) * (/Large|Garage|Tank/.test(id) ? 4.3 : 2.4)));
      landscape.push(`<path d="M${px(x) - size} ${py(y)}l${size} ${-size * .7} ${size} ${size * .7} ${-size} ${size * .7}Z" fill="${built ? "#8cc0a7" : "#629b7a"}" opacity="${built ? ".55" : ".35"}"/>`);
    }
  }
  const line = (d: string, color: string, lw: number, opacity = 1, dash = "none") =>
    `<path d="${d}" fill="none" stroke="${color}" stroke-width="${lw}" opacity="${opacity}" stroke-dasharray="${dash}"/>`;
  const sideX = 1082;
  const sideY = 141;
  const legendY = sideY + 108 + features.length * 41;
  const bar = width >= 32 ? 16 : Math.max(2, Math.floor(width / 3));
  const legend = architecture ? [
    ["#a2c4a4", "Уступ между ярусами"], ["#75d2b2", "Проезд и коридор"],
    ["#dbc08d", "Стена"], ["#b2e8ff", "Подъём"], ["#94c9b0", "Граница игровой зоны"],
  ] : [
    ["#7faf8c", "Кромка клифа"], ["#577b64", `Горизонталь · шаг ${String(contourStep).replace(".", ",")}`],
    ["#8cbda4", "Ось проезда"], ["#83c3a3", "Постройка и оборудование"], ["#c69568", "Зергские постройки и гарнизоны"],
  ];
  if (cropPlots?.length) legend.push(["#d1b57d", "Посевы"]);
  const featureRows = features.map((row, i) => {
    const y = sideY + 82 + i * 41;
    return `<circle cx="${sideX + 11}" cy="${y - 4}" r="10" fill="#143126" stroke="${architecture ? tint(i) : "#6ea48a"}"/>
      <text x="${sideX + 11}" y="${y}" fill="#c0e9d2" text-anchor="middle" font-size="11">${i + 1}</text>
      <text x="${sideX + 32}" y="${y}" fill="#c8dfd1" font-size="14">${escape(row.title)}</text>
      ${line(`M${sideX} ${y + 15}H1450`, "#263e32", 1)}`;
  });
  const focus = overview && survey.firstLook;
  const architectureLayers = architecture ? [
    playableEdge ? `<path d="${worldFrame + playableEdge}" fill="#071510" fill-opacity="${overview ? .16 : .62}" fill-rule="evenodd"/>` +
      line(playableEdge, "#94c9b0", overview ? 1.8 : 1.2, .8, "6 5") : "",
    ...Object.entries(focus ? {} : roads).map(([id, points]) => line(poly(points), "#61c5a5",
      (survey.roadWidths?.[id] ?? 2.5) * unit, .17)),
    ...(focus ? [] : survey.platforms ?? []).map(outline =>
      `<path d="${poly(outline)}Z" fill="url(#hatch)" stroke="#bedecf" stroke-opacity=".63" stroke-width="1"/>`),
    ...(layout ? survey.interiors ?? [] : []).flatMap((space, i) => {
      const x = px(space.at[0]), y = py(space.at[1]);
      return [
        ...space.aisles.map(aisle => line(poly([aisle.from, aisle.to]), "#efc783", aisle.width * unit, .26)),
        '<circle cx="' + (x+10) + '" cy="' + (y-13) + '" r="10" fill="#19221e" stroke="#efc783"/>',
        '<text x="' + (x+10) + '" y="' + (y-9) + '" text-anchor="middle" fill="#fff0d0" font-size="10">' + (i+1) + '</text>',
      ];
    }),
    ...(survey.walls ?? []).flatMap(points => focus && focus.stops.some(stop => stop.outline)
      ? [line(poly(points), "#dbc08d", 1.7, .45)]
      : [line(poly(points), "#101b15", 7), line(poly(points), "#dbc08d", 3, .92)]),
    ...(survey.ramps ?? []).map(points => `<path d="${poly(points)}" fill="none" stroke="#b2e8ff" stroke-width="2.6" marker-end="url(#rise)"/>`),
  ].join("") : "";
  const projectLayer = (svg: string) => `<g transform="translate(${left} ${top}) scale(${unit})">${svg}</g>`;
  const sectionName = layout ? "ПРИБЛИЖЕНИЕ 2 · ПЛАНИРОВКА ЗОН" : atlas?.mode === "relief" ? "РЕЛЬЕФ И ПРОЕЗДЫ" : "СЕКТОРЫ И РАССТАНОВКА";
  const atlasLegend = layout ? [
    ["#d4e5d7", "Сектор 25×25"], ["#75d2b2", "Проезд между зонами"],
    ["#b2e8ff", "Стрелка вверх по рампе"], ["#a2c4a4", "Кромка уступа"],
    ...(survey.walls?.length ? [["#dbc08d", "Стена"]] : []),
    ...(survey.interiors?.length ? [["#efc783", "Золотые номера · части дворов"]] : []),
    ...(survey.waterCells ? [["#7da741", "Вода"]] : []),
    ...(atlas.data.unknownWaterCells ? [["#5b9c9b", "Водная маска с неизвестным уровнем"]] : []),
    ...(survey.playable ? [["#94c9b0", "Граница игровой зоны"]] : []),
  ] : atlas?.mode === "relief" ? [
    ["#7da741", "Вода по уровню и маске t3Water"],
    ...(atlas.data.unknownWaterCells ? [["#5b9c9b", "Маска воды без известного уровня"]] : []),
    ["#80b3a5", "Склон 8–22°"], ["#f0ac5f", "Склон от 22°"], ["#e67361", "Кромка клифа"],
    ["#ffdfbd", "У — отдельная площадка верхнего яруса"], ["#b2e8ff", "Стрелка — подъём по рампе"],
    ["#ffe3a2", "R — ось. Пунктир — ширина неизвестна"],
    ["#98e1e9", "Полоса — ширина по плану"],
  ] : atlas ? [
    ["#d4e5d7", "Сектор 25×25 · буква по X, число по Y"],
    ["#bfbfbf", "Точка — юнит. Квадрат — здание"],
    ...atlas.data.owners.map(o => [o.color, `Игрок ${o.owner ?? "?"} · ${o.count} отметок`]),
  ] : undefined;
  const textureTotals = new Map<string, number>();
  if (coverage) for (const block of survey.textureBlocks ?? [])
    for (const [id, weight] of Object.entries(block.weights)) textureTotals.set(id, (textureTotals.get(id) ?? 0) + weight);
  const paintedWeight = [...textureTotals.values()].reduce((sum, weight) => sum + weight, 0);
  const legendRows = atlasLegend ?? (coverage ? Object.entries(coverage.legend).slice(0, 12).map(([id, note]) => {
    const share = paintedWeight ? " · " + ((textureTotals.get(id) ?? 0) / paintedWeight * 100).toFixed(1).replace(".", ",") + "%" : "";
    return [note.color, note.code + " · " + note.name + share];
  }) : legend);
  const title = overview ? "ПРИБЛИЖЕНИЕ 1 · ЗАМЫСЕЛ МИССИИ" : atlas ? sectionName : coverage ? "КАРТА ПОКРЫТИЯ" : architecture ? "АРХИТЕКТУРА ОПЕРАЦИИ" : "ТАКТИЧЕСКАЯ КАРТА";
  const atlasStats = atlas ? [
    `Секторов ${atlas.data.sectors.length} · Проездов ${atlas.data.routes.length} · Рамп ${atlas.data.rampCount}`,
    ...(layout ? [] : [`Верхних площадок ${atlas.data.sites.length} от 9 клеток · Базовый ярус ${atlas.data.baseLevel}`,
      `Кромка клифа ${atlas.data.cliffCells} кл. · ${atlas.data.waterCells === undefined ?
        "нет данных воды" : "Вода " + atlas.data.waterCells + " кл."}`]),
  ].map((text, i) => `<text x="${sideX}" y="${1135 - (2 - i) * 19}" font-size="12" fill="#b9cec2">${text}</text>`).join("") : "";
  const cliffLegend = atlas?.mode === "sectors" ? (atlas.data.cliffTypes ?? []).slice(0, 3).map((type, i) => {
    const y = 969 + i * 18;
    return `<rect x="${sideX}" y="${y - 11}" width="13" height="13" rx="2" fill="${type.color}" fill-opacity=".4" stroke="${type.color}"/>
      <text x="${sideX + 25}" y="${y}" fill="#bdcfbf" font-size="13">${escape(type.set ?? "Неизвестный набор")} · ${type.walls} плиток обрыва</text>`;
  }).join("") : "";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${figureWidth}" height="${figureHeight}" viewBox="0 0 ${figureWidth} ${figureHeight}" font-family="Segoe UI, DejaVu Sans, sans-serif">
    <defs><clipPath id="map"><rect x="${left}" y="${top}" width="${w}" height="${h}"/></clipPath>
    ${overview && playableEdge ? `<clipPath id="exterior"><path d="${worldFrame + playableEdge}" clip-rule="evenodd"/></clipPath>` : ""}
    <pattern id="hatch" width="8" height="8" patternTransform="rotate(32)" patternUnits="userSpaceOnUse"><path d="M0 0v8" stroke="#7fae95" stroke-width="1" opacity=".28"/></pattern>
    <marker id="rise" orient="auto" markerWidth="6" markerHeight="6" refX="5" refY="3"><path d="M0 0L6 3L0 6Z" fill="#b2e8ff"/></marker></defs>
    <rect width="100%" height="100%" fill="#091411"/>
    <rect x="${frame.x}" y="${frame.y}" width="${frame.size}" height="${frame.size}" fill="#0b1b16"/>
    <text x="48" y="34" fill="#87b79f" font-size="13" letter-spacing="3">${title}</text>
    <text x="46" y="83" fill="#e0f3e6" font-size="43" font-weight="700">${escape(survey.name)}</text>
    ${line("M48 96H1450", "#324f40", 1)}
    <g clip-path="url(#map)">
      <image x="${left}" y="${top}" width="${w}" height="${h}" href="data:image/png;base64,${base.toString("base64")}"/>
      ${overviewMaterials ? `<image x="${left}" y="${top}" width="${w}" height="${h}" opacity=".28"
        href="data:image/png;base64,${overviewMaterials.toString("base64")}"/>` : ""}
      ${coverage ? `<image x="${left}" y="${top}" width="${w}" height="${h}" opacity=".82"
        href="data:image/png;base64,${coverage.raster.toString("base64")}"/>` : ""}
      ${atlas?.mode === "relief" ? projectLayer(atlas.layers.relief) : ""}
      ${water ? projectLayer(water) : ""}
      ${atlas?.mode === "sectors" ? projectLayer(atlas.layers.cliffTypes) : ""}
      ${layout || overview ? "" : line(grid.join(""), "#799d8a", .65, .24)}
      ${overview && playableEdge ? `<g clip-path="url(#exterior)">${line(contours, "#9ab8a0", .8, .45)}</g>`
        : layout || overview ? "" : line(contours, "#9ab8a0", .67, .34)}
      ${line(cliff, "#151f1a", 5, .74)}
      ${line(cliff, "#a2c4a4", architecture ? 1.5 : 1.1, architecture ? .84 : .61)}
      ${landscape.join("")}
      ${(cropPlots ?? []).map(({ center: [x, y], radius, outline }) => {
        const shape = outline ? `path d="${poly(outline)}Z"` : `circle cx="${px(x)}" cy="${py(y)}" r="${radius * unit}"`;
        return `<${shape} fill="#d1b57d" fill-opacity=".1" stroke="#d1b57d" stroke-opacity=".75" stroke-dasharray="4 3" />`;
      }).join("")}
      ${atlas?.mode === "relief" || focus ? "" : [
        ...routeLines.map(d => line(d, "#0b1e16", 12, .84)),
        ...routeLines.map(d => line(d, "#759b87", 7, .52)),
        ...routeLines.map(d => line(d, architecture ? "#88e4c4" : "#b2d0bc", 1.15, architecture ? .76 : .63, "6 7")),
      ].join("")}
      ${(focus ? [] : outlines).map(({ trace: d, tint: color }) => architecture ?
        `<path d="${d}" fill="${color}" fill-opacity=".045" stroke="${color}" stroke-opacity=".57" stroke-dasharray="4 5" stroke-width="1.4"/>` :
        `<path d="${d}" fill="url(#hatch)" stroke="#a3c9b4" stroke-width="1.5" opacity=".83"/>`).join("")}
      ${architectureLayers}
      ${atlas?.mode === "sectors" ? projectLayer(atlas.layers.units) : equipment.join("")}${focus ? "" : pins.join("")}
      ${atlas ? projectLayer(atlas.layers.sectors + (atlas.mode === "relief" ? atlas.layers.roads : "")) : ""}
      ${coverage ? coverageCallouts(survey, coverage, px, py) : ""}
    </g>
    <rect x="${left}" y="${top}" width="${w}" height="${h}" fill="none" stroke="#668f7a" stroke-width="1"/>
    <g fill="#83a496" font-size="10">${ticks.join("")}</g>
    <text x="${sideX}" y="${sideY}" fill="#8fbaa4" font-size="13" letter-spacing="2">ОБЗОР УЧАСТКА</text>
    <text x="${sideX}" y="${sideY + 40}" fill="#d4ebdd" font-size="30" font-weight="650">${width} × ${height}</text>
    <text x="1450" y="${sideY + 38}" fill="#8aa799" font-size="12" text-anchor="end">клеток SC2</text>
    ${focus ? "" : featureRows.join("")}
    ${focus ? "" : `<text x="${sideX}" y="${legendY}" fill="#8fbaa4" font-size="13" letter-spacing="2">${coverage ? "ТЕКСТУРЫ И ДОЛИ МАСОК" : "ОБОЗНАЧЕНИЯ"}</text>`}
    ${(focus ? [] : atlas ? legendRows.slice(0, 12) : legendRows).map(([color, title], i) => {
      const y = legendY + (coverage || atlas ? 26 + i * 17 : 32 + i * 25);
      return `${coverage || atlas ? `<rect x="${sideX}" y="${y - 11}" width="13" height="13" rx="2" fill="${color}"/>` :
        line(`M${sideX} ${y - 4}h29`, color, i === 2 ? 4 : 1.5)}
        <text x="${sideX + (coverage ? 25 : 44)}" y="${y}" fill="#bdcfbf" font-size="13">${escape(title)}</text>`;
    }).join("")}
    ${cliffLegend}
    <g transform="translate(${sideX} 1065)" fill="#afcabe">
      <path d="M17 -38l10 25 -10 -5 -10 5Z" fill="#9bd2b3"/><text x="17" y="1" font-size="12" text-anchor="middle">С</text>
      <path d="M58 -18h${bar * unit}" stroke="#9bc6aa" stroke-width="3"/>
      <text x="58" y="0" font-size="11">0</text><text x="${58 + bar * unit}" y="0" font-size="11" text-anchor="end">${bar}</text>
    </g>
    ${atlasStats}
    ${line("M48 1153H1450", "#324f40", 1)}
    <text x="48" y="1176" fill="#95ac9e" font-size="12">Вид сверху · координаты от юго-западного угла</text>
  </svg>`;
  return { svg, symbolCount: equipment.length + landscape.length,
    frame: { left, top, w, h, canvasWidth: figureWidth, canvasHeight: figureHeight } };
}


export async function renderTacticalScheme(workspace: Workspace, input: TacticalSchemeInput) {
  const sourcePath = workspace.resolveUserPath(input.survey);
  if ((await fs.stat(sourcePath)).size > 8 * 1024 * 1024) throw Error("WORLD_TACTICAL_SURVEY_TOO_LARGE");
  return renderTacticalSurvey(workspace, await fs.readFile(sourcePath), false, input.style);
}

export function parseTacticalSurvey(source: Buffer) {
  const survey = surveySchema.parse(JSON.parse(source.toString("utf8").replace(/^\uFEFF/, "")));
  validateGeometry(survey);
  return survey;
}

export function surveyMaterialIds(survey: Survey) {
  return [...new Set([
    ...(survey.materialCells ?? []).flat().filter(Boolean),
    ...(survey.textureBlocks ?? []).flatMap(block => Object.keys(block.weights)),
  ])];
}

export async function renderTacticalSurvey(workspace: Workspace, source: Buffer, preserveSurvey = false,
  style: TacticalStyle = "tactical", comparisonIds?: string[], equipment?: ReturnType<typeof planEquipment>) {
  const survey = parseTacticalSurvey(source);
  const ids = style === "architecture" ? surveyMaterialIds(survey) : [];
  const [base, legend] = await Promise.all([terrainImage(survey), architectureMaterialLegend(ids,comparisonIds)]);
  const grid = style === "architecture" ? architectureGrid(survey, legend) : undefined;
  const atlas = grid ? architectureAtlas(survey, grid) : undefined;
  const layers = atlas ? atlasLayers(survey, atlas) : undefined;
  const raster = grid && ids.length ? await materialRaster(survey, legend) : undefined;
  const { svg, symbolCount, frame } = tacticalSvg(survey, base, style);
  const png = await sharp(Buffer.from(svg)).png().toBuffer();
  const materials = raster && grid ?
    await sharp(Buffer.from(tacticalSvg(survey, base, style, { raster, legend, grid }, undefined, layers?.water).svg)).png().toBuffer() : undefined;
  const atlasImages = atlas && layers ?
    await Promise.all((["sectors", "relief"] as const).map(async mode => {
      const picture = tacticalSvg(survey, base, style, undefined, { data: atlas.data, layers, mode }, layers.water);
      return sharp(Buffer.from(picture.svg)).png().toBuffer();
    })) : undefined;
  const layoutPreview = atlas && layers ? await sharp(Buffer.from(tacticalSvg(survey, base, style,
    undefined, { data: atlas.data, layers, mode: "layout" }, layers.water).svg)).png().toBuffer() : undefined;
  const overview = layers ? tacticalSvg(survey, base, "architecture", undefined, undefined, layers.water, true, raster) : undefined;
  const conceptPreview = overview ? await renderMissionConcept(survey, await sharp(Buffer.from(overview.svg)).png().toBuffer(), frame) : undefined;
  const districts = grid && atlas ? districtData(grid, atlas.data) : undefined;
  const districtSheets = districts && layers && atlas ? await Promise.all((["materials", "forces"] as const).map(mode =>
    renderDistricts(survey, atlas.data, districts, base, frame, layers.water, mode))) : undefined;
  const home = workspace.resolveUserPath(".sc2mcp-output/tactical-schemes");
  await fs.mkdir(home, { recursive: true });
  const dir = await fs.mkdtemp(path.join(home, "tactical-"));
  const result = {
    version: 1, kind: "tactical-scheme", name: survey.name,
    width: survey.width, height: survey.height,
    routeCount: Object.keys(survey.roads).length, featureCount: survey.features.length,
    placementCount: survey.placements.length, symbolCount,
    ...(style === "architecture" ? { style, wallCount: survey.walls?.length ?? 0, rampCount: survey.ramps?.length ?? 0,
      platformCount: survey.platforms?.length ?? 0, gridCells: grid?.cells.length } : {}),
    surveySha256: sha(source), declaredArchiveSha256: survey.source.sha256,
    ...(survey.source.planId ? { sourcePlanId: survey.source.planId } : {}), previewSha256: sha(png),
    ...(materials ? { materialsPreviewSha256: sha(materials) } : {}),
    ...(layoutPreview ? { planLevels: {
      concept: ["Mission-Concept.png"],
      zoneLayout: ["Zone-Layout.png", "District-Materials.png", "District-Forces.png"],
      technicalAtlas: ["Grid-5x5.html", "Grid-5x5.json", ...(materials ? ["Materials.png"] : []),
        ...(atlasImages ? ["Sectors-25x25.png", "Relief.png", "Atlas.json"] : []),
        ...(equipment?.length ? ["Equipment.html"] : [])],
    } } : {}),
  };
  const rel = (name: string) => path.relative(workspace.root, path.join(dir, name)).replaceAll("\\", "/");
  await Promise.all([
    fs.writeFile(path.join(dir, "Tactical.png"), png),
    ...(equipment?.length ? [fs.writeFile(path.join(dir, "Equipment.html"), equipmentPlanHtml(survey.name, equipment))] : []),
    fs.writeFile(path.join(dir, "Tactical.json"), JSON.stringify(result, null, 2) + "\n"),
    ...(layoutPreview ? [fs.writeFile(path.join(dir, "Zone-Layout.png"), layoutPreview)] : []),
    ...(conceptPreview ? [fs.writeFile(path.join(dir, "Mission-Concept.png"), conceptPreview)] : []),
    ...(districtSheets ? [
      fs.writeFile(path.join(dir, "District-Materials.png"), districtSheets[0]),
      fs.writeFile(path.join(dir, "District-Forces.png"), districtSheets[1]),
      fs.writeFile(path.join(dir, "Briefing.json"), JSON.stringify({ directions: briefingDirections(survey), districts,
        materialSampling: survey.textureBlocks ? "sector mask weights" : "dominant cell centers" }, null, 2)),
    ] : []),
    ...(preserveSurvey ? [fs.writeFile(path.join(dir, "Survey.json"), source)] : []),
    ...(grid ? [
      fs.writeFile(path.join(dir, "Grid-5x5.json"), JSON.stringify(grid, null, 2) + "\n"),
      fs.writeFile(path.join(dir, "Grid-5x5.html"), architectureGridHtml(grid, png, frame, raster,
        atlas && layers ? { data: atlas.data, layers } : undefined)),
    ] : []),
    ...(materials ? [fs.writeFile(path.join(dir, "Materials.png"), materials)] : []),
    ...(atlas && atlasImages ? [
      fs.writeFile(path.join(dir, "Atlas.json"), JSON.stringify(atlas.data, null, 2) + "\n"),
      fs.writeFile(path.join(dir, "Sectors-25x25.png"), atlasImages[0]),
      fs.writeFile(path.join(dir, "Relief.png"), atlasImages[1]),
    ] : []),
    ...(survey.brief && grid ? [fs.writeFile(path.join(dir, "Concept.json"), JSON.stringify({
      name: survey.name, ...survey.brief, locations: survey.zones, roads: survey.roads,
    }, null, 2) + "\n")] : []),
  ]);
  return { ...result, preview: rel("Tactical.png"), scheme: rel("Tactical.json"),
    ...(equipment?.length ? { equipment: rel("Equipment.html") } : {}),
    ...(layoutPreview ? { layoutPreview: rel("Zone-Layout.png") } : {}),
    ...(conceptPreview ? { conceptPreview: rel("Mission-Concept.png") } : {}),
    ...(districtSheets ? { districtMaterials: rel("District-Materials.png"), districtForces: rel("District-Forces.png"),
      briefing: rel("Briefing.json") } : {}),
    ...(grid ? { grid: rel("Grid-5x5.json"), gridPreview: rel("Grid-5x5.html") } : {}),
    ...(materials ? { materialsPreview: rel("Materials.png") } : {}),
    ...(atlasImages ? { atlas: rel("Atlas.json"), sectorPreview: rel("Sectors-25x25.png"), reliefPreview: rel("Relief.png") } : {}),
    ...(survey.brief && grid ? { concept: rel("Concept.json") } : {}),
    ...(preserveSurvey ? { survey: rel("Survey.json") } : {}) };
}
