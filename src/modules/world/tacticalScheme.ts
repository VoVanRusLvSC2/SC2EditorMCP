import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import * as z from "zod/v4";
import type { Workspace } from "../../core/workspace.js";
import { architectureGrid, architectureGridHtml } from "./architectureGrid.js";

export const tacticalStyle = z.enum(["tactical", "architecture"]);
export type TacticalStyle = z.infer<typeof tacticalStyle>;
export const architectureBrief = z.object({
  goal: z.string().trim().min(1).max(400),
  stages: z.array(z.string().trim().min(1).max(240)).min(1).max(10),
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
    planId: z.string().regex(/^[a-f0-9]{64}$/).optional(), gridOrigin: z.literal("southwest") }),
  width: z.number().int().min(8).max(256),
  height: z.number().int().min(8).max(256),
  heightRows: z.array(z.array(z.number().min(-256).max(256)).max(257)).max(257),
  cliffLevels: z.array(z.array(z.number().int().min(0).max(15)).max(257)).max(257),
  cliffMeshCells: z.array(z.array(z.union([z.boolean(), z.literal(0), z.literal(1)])).max(256)).max(256),
  roads: z.record(z.string(), trace).default({}),
  roadWidths: z.record(z.string(), z.number().positive().max(64)).optional(),
  walls: z.array(trace).max(512).optional(),
  ramps: z.array(z.tuple([point, point])).max(96).optional(),
  platforms: z.array(z.array(point).min(3).max(64)).max(192).optional(),
  playable: z.object({ left: z.number(), bottom: z.number(), right: z.number(), top: z.number() }).optional(),
  zones: z.array(z.object({ id: z.string().min(1).max(64), title: z.string().min(1).max(64), xy: point,
    outline: z.array(point).min(3).max(256).optional(),
  }).strict()).max(64).optional(),
  brief: architectureBrief.optional(),
  materialCells: z.array(z.array(z.string().max(128)).max(256)).max(256).optional(),
  cropPlots: z.array(z.object({ center: point, radius: z.number().positive().max(24),
    outline: z.array(point).min(3).max(32).optional(),
  }).strict()).max(384).optional(),
  features: z.array(feature).max(12).default([]),
  placements: z.array(z.object({
    kind: z.enum(["Unit", "Doodad"]), id: z.string().max(128), x: z.number(), y: z.number(),
    rotation: z.number().optional(), scale: z.number().positive().optional(),
  })).max(20000).default([]),
});
export type Survey = z.infer<typeof surveySchema>;
type Point = z.infer<typeof point>;
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const escape = (value: string) => value.replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[ch]!);
const figureWidth = 1512;
const figureHeight = 1196;
const frame = { x: 48, y: 113, size: 1000 };

function validateGeometry(survey: Survey) {
  const { width, height, heightRows, cliffLevels, cliffMeshCells, roads, roadWidths, features, placements, cropPlots,
    walls, ramps, platforms, playable, zones, brief, materialCells } = survey;
  if ([heightRows, cliffLevels].some(grid => grid.length !== height + 1 || grid.some(row => row.length !== width + 1)) ||
      cliffMeshCells.length !== height || cliffMeshCells.some(row => row.length !== width) ||
      materialCells && (materialCells.length !== height || materialCells.some(row => row.length !== width)))
    throw Error("WORLD_TACTICAL_GRID_DIMENSIONS");
  const within = ([x, y]: Point) => x >= 0 && x <= width && y >= 0 && y <= height;
  if (Object.keys(roads).length > 96 || Object.values(roads).some(road => !road.every(within)) ||
      (roadWidths && Object.keys(roadWidths).some(id => !Object.hasOwn(roads, id))) ||
      walls?.some(wall => !wall.every(within)) ||
      platforms?.some(outline => !outline.every(within)) ||
      zones?.some(zone => !within(zone.xy) || zone.outline && !zone.outline.every(within)) ||
      zones && new Set(zones.map(zone => zone.id)).size !== zones.length ||
      brief && Object.keys(brief.zones).some(id => !zones?.some(zone => zone.id === id)) ||
      ramps?.some(([a, b]) => !within(a) || !within(b) || a[0] === b[0] && a[1] === b[1]) ||
      (playable && (!within([playable.left, playable.bottom]) || !within([playable.right, playable.top]) ||
        playable.left >= playable.right || playable.bottom >= playable.top)) ||
      features.some(({ xy, outline }) => (xy && !within(xy)) || (outline && !outline.every(within))) ||
      cropPlots?.some(({ center, outline }) => !within(center) || outline && !outline.every(within)) ||
      placements.some(({ x, y }) => !within([x, y]))) throw Error("WORLD_TACTICAL_INVALID_GEOMETRY");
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

function tacticalSvg(survey: Survey, base: Buffer, style: TacticalStyle) {
  const { width, height, cliffLevels, heightRows, cliffMeshCells, features, roads, placements, cropPlots } = survey;
  const architecture = style === "architecture";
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
  const contours = contourPath(heightRows, Array.from({ length: count }, (_, i) => (start + i) * contourStep), project, cliffMeshCells);
  const gridStep = architecture ? 5 : Math.max(width, height) > 144 ? 16 : 8;
  const grid: string[] = [], ticks: string[] = [];
  for (let x = 0; x <= width; x += gridStep) {
    grid.push(`M${px(x)} ${top}v${h}`);
    if (!architecture || x % 20 === 0)
      ticks.push(`<text x="${px(x)}" y="${top + h + 22}" text-anchor="middle">${x}</text>`);
  }
  for (let y = 0; y <= height; y += gridStep) {
    grid.push(`M${left} ${py(y)}h${w}`);
    if (!architecture || y % 20 === 0)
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
  for (const row of placements) {
    const { id, kind, x, y } = row;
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
  const architectureLayers = architecture ? [
    survey.playable ? (() => {
      const { left: a, bottom: b, right: c, top: d } = survey.playable;
      const edge = poly([[a, b], [c, b], [c, d], [a, d]]) + "Z";
      return `<path d="M${left} ${top}h${w}v${h}h-${w}Z${edge}" fill="#071510" fill-opacity=".62" fill-rule="evenodd"/>` +
        line(edge, "#94c9b0", 1.2, .8, "6 5");
    })() : "",
    ...Object.entries(roads).map(([id, points]) => line(poly(points), "#61c5a5",
      (survey.roadWidths?.[id] ?? 2.5) * unit, .17)),
    ...(survey.platforms ?? []).map(outline =>
      `<path d="${poly(outline)}Z" fill="url(#hatch)" stroke="#bedecf" stroke-opacity=".63" stroke-width="1"/>`),
    ...(survey.walls ?? []).flatMap(points => [line(poly(points), "#101b15", 7), line(poly(points), "#dbc08d", 3, .92)]),
    ...(survey.ramps ?? []).map(points => `<path d="${poly(points)}" fill="none" stroke="#b2e8ff" stroke-width="2.6" marker-end="url(#rise)"/>`),
  ].join("") : "";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${figureWidth}" height="${figureHeight}" viewBox="0 0 ${figureWidth} ${figureHeight}" font-family="Segoe UI, DejaVu Sans, sans-serif">
    <defs><clipPath id="map"><rect x="${left}" y="${top}" width="${w}" height="${h}"/></clipPath>
    <pattern id="hatch" width="8" height="8" patternTransform="rotate(32)" patternUnits="userSpaceOnUse"><path d="M0 0v8" stroke="#7fae95" stroke-width="1" opacity=".28"/></pattern>
    <marker id="rise" orient="auto" markerWidth="6" markerHeight="6" refX="5" refY="3"><path d="M0 0L6 3L0 6Z" fill="#b2e8ff"/></marker></defs>
    <rect width="100%" height="100%" fill="#091411"/>
    <rect x="${frame.x}" y="${frame.y}" width="${frame.size}" height="${frame.size}" fill="#0b1b16"/>
    <text x="48" y="34" fill="#87b79f" font-size="13" letter-spacing="3">${architecture ? "АРХИТЕКТУРА ОПЕРАЦИИ" : "ТАКТИЧЕСКАЯ КАРТА"}</text>
    <text x="46" y="83" fill="#e0f3e6" font-size="43" font-weight="700">${escape(survey.name)}</text>
    ${line("M48 96H1450", "#324f40", 1)}
    <g clip-path="url(#map)">
      <image x="${left}" y="${top}" width="${w}" height="${h}" href="data:image/png;base64,${base.toString("base64")}"/>
      ${line(grid.join(""), "#799d8a", .65, .24)}
      ${line(contours, "#9ab8a0", .67, .34)}
      ${line(cliff, "#151f1a", 5, .74)}
      ${line(cliff, "#a2c4a4", architecture ? 1.5 : 1.1, architecture ? .84 : .61)}
      ${landscape.join("")}
      ${(cropPlots ?? []).map(({ center: [x, y], radius, outline }) => {
        const shape = outline ? `path d="${poly(outline)}Z"` : `circle cx="${px(x)}" cy="${py(y)}" r="${radius * unit}"`;
        return `<${shape} fill="#d1b57d" fill-opacity=".1" stroke="#d1b57d" stroke-opacity=".75" stroke-dasharray="4 3" />`;
      }).join("")}
      ${routeLines.map(d => line(d, "#0b1e16", 12, .84)).join("")}
      ${routeLines.map(d => line(d, "#759b87", 7, .52)).join("")}
      ${routeLines.map(d => line(d, architecture ? "#88e4c4" : "#b2d0bc", 1.15, architecture ? .76 : .63, "6 7")).join("")}
      ${outlines.map(({ trace: d, tint: color }) => architecture ?
        `<path d="${d}" fill="${color}" fill-opacity=".045" stroke="${color}" stroke-opacity=".57" stroke-dasharray="4 5" stroke-width="1.4"/>` :
        `<path d="${d}" fill="url(#hatch)" stroke="#a3c9b4" stroke-width="1.5" opacity=".83"/>`).join("")}
      ${architectureLayers}
      ${equipment.join("")}${pins.join("")}
    </g>
    <rect x="${left}" y="${top}" width="${w}" height="${h}" fill="none" stroke="#668f7a" stroke-width="1"/>
    <g fill="#83a496" font-size="10">${ticks.join("")}</g>
    <text x="${sideX}" y="${sideY}" fill="#8fbaa4" font-size="13" letter-spacing="2">ОБЗОР УЧАСТКА</text>
    <text x="${sideX}" y="${sideY + 40}" fill="#d4ebdd" font-size="30" font-weight="650">${width} × ${height}</text>
    <text x="1450" y="${sideY + 38}" fill="#8aa799" font-size="12" text-anchor="end">клеток SC2</text>
    ${featureRows.join("")}
    <text x="${sideX}" y="${legendY}" fill="#8fbaa4" font-size="13" letter-spacing="2">ОБОЗНАЧЕНИЯ</text>
    ${legend.map(([color, title], i) => {
      const y = legendY + 32 + i * 25;
      return `${line(`M${sideX} ${y - 4}h29`, color, i === 2 ? 4 : 1.5)}<text x="${sideX + 44}" y="${y}" fill="#bdcfbf" font-size="13">${title}</text>`;
    }).join("")}
    <g transform="translate(${sideX} 1065)" fill="#afcabe">
      <path d="M17 -38l10 25 -10 -5 -10 5Z" fill="#9bd2b3"/><text x="17" y="1" font-size="12" text-anchor="middle">С</text>
      <path d="M58 -18h${bar * unit}" stroke="#9bc6aa" stroke-width="3"/>
      <text x="58" y="0" font-size="11">0</text><text x="${58 + bar * unit}" y="0" font-size="11" text-anchor="end">${bar}</text>
    </g>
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

export async function renderTacticalSurvey(workspace: Workspace, source: Buffer, preserveSurvey = false,
  style: TacticalStyle = "tactical") {
  const survey = surveySchema.parse(JSON.parse(source.toString("utf8").replace(/^\uFEFF/, "")));
  validateGeometry(survey);
  const { svg, symbolCount, frame } = tacticalSvg(survey, await terrainImage(survey), style);
  const png = await sharp(Buffer.from(svg)).png().toBuffer();
  const home = workspace.resolveUserPath(".sc2mcp-output/tactical-schemes");
  await fs.mkdir(home, { recursive: true });
  const dir = await fs.mkdtemp(path.join(home, "tactical-"));
  const grid = style === "architecture" ? architectureGrid(survey) : undefined;
  const result = {
    version: 1, kind: "tactical-scheme", name: survey.name,
    width: survey.width, height: survey.height,
    routeCount: Object.keys(survey.roads).length, featureCount: survey.features.length,
    placementCount: survey.placements.length, symbolCount,
    ...(style === "architecture" ? { style, wallCount: survey.walls?.length ?? 0, rampCount: survey.ramps?.length ?? 0,
      platformCount: survey.platforms?.length ?? 0, gridCells: grid?.cells.length } : {}),
    surveySha256: sha(source), declaredArchiveSha256: survey.source.sha256,
    ...(survey.source.planId ? { sourcePlanId: survey.source.planId } : {}), previewSha256: sha(png),
  };
  const rel = (name: string) => path.relative(workspace.root, path.join(dir, name)).replaceAll("\\", "/");
  await Promise.all([
    fs.writeFile(path.join(dir, "Tactical.png"), png),
    fs.writeFile(path.join(dir, "Tactical.json"), JSON.stringify(result, null, 2) + "\n"),
    ...(preserveSurvey ? [fs.writeFile(path.join(dir, "Survey.json"), source)] : []),
    ...(grid ? [
      fs.writeFile(path.join(dir, "Grid-5x5.json"), JSON.stringify(grid, null, 2) + "\n"),
      fs.writeFile(path.join(dir, "Grid-5x5.html"), architectureGridHtml(grid, png, frame)),
    ] : []),
    ...(survey.brief && grid ? [fs.writeFile(path.join(dir, "Concept.json"), JSON.stringify({
      name: survey.name, ...survey.brief, locations: survey.zones, roads: survey.roads,
    }, null, 2) + "\n")] : []),
  ]);
  return { ...result, preview: rel("Tactical.png"), scheme: rel("Tactical.json"),
    ...(grid ? { grid: rel("Grid-5x5.json"), gridPreview: rel("Grid-5x5.html") } : {}),
    ...(survey.brief && grid ? { concept: rel("Concept.json") } : {}),
    ...(preserveSurvey ? { survey: rel("Survey.json") } : {}) };
}
