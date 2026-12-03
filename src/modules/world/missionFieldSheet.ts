import sharp from "sharp";
import { objectCategory } from "./architectureGrid.js";
import { architectureBackdrop } from "./missionArchitectureViews.js";
import { readCellAttribute } from "../terrain/surface/format/formats/cell-attribute.js";
import type { PlacedObjectRecord } from "../placement/document.js";
import type { Survey } from "./tacticalScheme.js";

type XY = readonly [number, number];
type FieldSurvey = Pick<Survey, "name" | "width" | "height" | "playable" | "heightRows" | "cliffLevels" |
  "waterCells" | "cliffTiles" | "placements" | "ramps" | "roads">;
type Marker = { at: XY; id?: number; type: string; label: string; radius?: number; rotation?: number; softRadius?: number };

export function fieldArchiveEvidence(objects: PlacedObjectRecord[], width: number, height: number, pathing?: Buffer) {
  const points: Marker[] = [], cameras: Marker[] = [];
  for (const object of objects) {
    if (object.kind !== "ObjectPoint" && object.kind !== "ObjectCamera") continue;
    const { attributes } = object;
    const raw = object.kind === "ObjectCamera" ? attributes.CameraTarget ?? object.position : object.position;
    const [x, y] = (raw ?? "").split(",").map(Number);
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x > width || y > height) continue;
    const marker: Marker = { at: [x, y], id: object.id, label: attributes.Name ?? "",
      type: attributes.Type ?? object.kind };
    const radius = Number(attributes.PathingRadiusHard), softRadius = Number(attributes.PathingRadiusSoft);
    if (radius > 0) marker.radius = radius;
    if (softRadius > 0) marker.softRadius = softRadius;
    if (object.rotation !== undefined) marker.rotation = Number(object.rotation);
    (object.kind === "ObjectCamera" ? cameras : points).push(marker);
  }
  const bytes = pathing?.length === 4 + width * height
    ? readCellAttribute(pathing, { sizeX: width, sizeY: height }).cells : undefined;
  const painted = bytes && Array.from({ length: height }, (_, y) => {
    const runs: [number, number][] = [];
    let x = 0;
    while (x < width) {
      if (bytes[y * width + x] !== 255) { x++; continue; }
      const left = x++;
      while (x < width && bytes[y * width + x] === 255) x++;
      runs.push([left, x]);
    }
    return runs;
  });
  return { points, cameras, painted, paintedCount: painted?.reduce((sum, runs) =>
    sum + runs.reduce((n, [from, to]) => n + to - from, 0), 0) ?? null };
}

export type FieldEvidence = ReturnType<typeof fieldArchiveEvidence>;

export interface FieldCard { title: string; body: string }
export interface FieldAnnotation { id: string; title: string; at: XY; arrow?: XY; radius?: number }
export interface FieldTrace { title: string; points: XY[]; kind: "traced" | "measured" | "alternative" | "scripted" }
export interface FieldSheetInput {
  survey: FieldSurvey;
  evidence: FieldEvidence;
  subtitle: string;
  annotations: FieldAnnotation[];
  traces: FieldTrace[];
  cards: FieldCard[];
}

const escape = (text: string) => text.replace(/[<>&"]/g, c =>
  ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]!);
const wrap = (value: string, width: number): string[] => value.trim().split(/\s+/).reduce<string[]>((lines, word) => {
  const end = lines.at(-1);
  if (!end || end.length + word.length + 1 > width) lines.push(word);
  else lines[lines.length - 1] = end + " " + word;
  return lines;
}, []);
const background = "#101c1b";
const fieldColors = { ore: "#65c7ff", loot: "#f1c475", structure: "#f7e9c9", troops: "#d8a69e",
  embedded: "#a7e6bd", blocker: "#f37e9e", noFly: "#bca4eb", camera: "#96e6ec", attack: "#ffa36d" };

export async function renderMissionFieldSheet(input: FieldSheetInput) {
  const { survey, evidence, traces, annotations, cards } = input;
  const { width, height, playable } = survey;
  const image = await architectureBackdrop(survey);
  const sx = 760 / Math.max(width, height * .78);
  const left = 44, top = 159;
  const x = (n: number) => left + n * sx;
  const y = (n: number) => top + (height - n) * sx;
  const mapW = width * sx, mapH = height * sx;
  const W = 1440, textX = 840;
  const svg: string[] = [];
  const text = (value: string, atX: number, atY: number, size = 17, color = "#caddd3", bold = false) => svg.push(
    `<text x="${atX}" y="${atY}" fill="${color}" font-size="${size}" font-weight="${bold ? 700 : 400}">${escape(value)}</text>`);
  const circle = (at: XY, radius: number, fill: string, extra = "") => svg.push(
    `<circle cx="${x(at[0])}" cy="${y(at[1])}" r="${radius}" fill="${fill}" ${extra}/>`);
  const rect = (at: XY, size: number, fill: string, extra = "") => svg.push(
    `<rect x="${x(at[0]) - size / 2}" y="${y(at[1]) - size / 2}" width="${size}" height="${size}" fill="${fill}" ${extra}/>`);
  const line = (points: XY[], color: string, thickness: number, extra = "") => {
    if (points.length < 2) return;
    svg.push(`<polyline points="${points.map(([tx, ty]) => x(tx) + "," + y(ty)).join(" ")}" fill="none" stroke="${color}"
      stroke-linecap="round" stroke-linejoin="round" stroke-width="${thickness}" ${extra}/>`);
  };
  svg.push(`<defs><clipPath id="grid"><rect x="${left}" y="${top}" width="${mapW}" height="${mapH}"/></clipPath>
    <marker id="head" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto" markerUnits="userSpaceOnUse"><path d="M0 0L7 3L0 6Z" fill="#96e6ec"/></marker>
    <pattern id="restrictions" width="7" height="7" patternUnits="userSpaceOnUse"><path d="M-1 1L1 -1M0 7L7 0M6 8L8 6" stroke="#dc7b99" stroke-width="1"/></pattern></defs>
    <rect width="100%" height="100%" fill="${background}"/>
    <path d="M44 130H1395" stroke="#3b5653"/>
    <image href="data:image/png;base64,${image.toString("base64")}" x="${left}" y="${top}" width="${mapW}" height="${mapH}" preserveAspectRatio="none"/>
    <g clip-path="url(#grid)">`);
  if (playable) svg.push(`<rect x="${x(playable.left)}" y="${y(playable.top)}" width="${(playable.right - playable.left) * sx}"
    height="${(playable.top - playable.bottom) * sx}" stroke="#b3d6c6" stroke-dasharray="6 4" fill="none" opacity=".8"/>`);
  for (let tx = 0; tx <= width; tx += 10) line([[tx, 0], [tx, height]], "#aeccbb", .45, 'opacity=".34"');
  for (let ty = 0; ty <= height; ty += 10) line([[0, ty], [width, ty]], "#aeccbb", .45, 'opacity=".34"');
  for (const tile of survey.cliffTiles ?? []) if ((tile.flags & 1) && !(tile.flags & 2))
    svg.push(`<rect x="${x(tile.x)}" y="${y(tile.y + 2)}" width="${2 * sx}" height="${2 * sx}" fill="#b09b80" opacity=".19"/>`);
  evidence.painted?.forEach((runs, row) => runs.forEach(([a, b]) =>
    svg.push(`<rect x="${x(a)}" y="${y(row + 1)}" width="${(b - a) * sx}" height="${sx}" fill="url(#restrictions)" opacity=".6"/>`)));
  for (const road of Object.values(survey.roads)) line(road, "#c2cfbf", 1.4, 'opacity=".47"');
  for (const trace of traces) {
    const measured = trace.kind === "measured";
    line(trace.points, background, measured ? 7 : 4.5, 'opacity=".9"');
    line(trace.points, trace.kind === "scripted" ? "#bca4eb" : trace.kind === "alternative" ? "#8ccfc4" : "#f4c572", measured ? 3.2 : 2.4,
      measured ? "" : 'stroke-dasharray="7 5"');
  }
  for (const ramp of survey.ramps ?? []) line(ramp, "#c7eff0", 3.2, 'marker-end="url(#head)"');
  for (const p of survey.placements) {
    const at = [p.x, p.y] as const;
    const category = objectCategory(p);
    if (p.kind === "TerrainObject") {
      if (p.extent) {
        const [l, b, r, t] = p.extent;
        svg.push(`<rect x="${x(l)}" y="${y(t)}" width="${(r - l) * sx}" height="${(t - b) * sx}" fill="#79bd9d" fill-opacity=".08" stroke="#a7e6bd" stroke-width="1.2"/>`);
      }
      rect(at, 5, fieldColors.embedded, 'transform="rotate(45 ' + x(p.x) + " " + y(p.y) + ')"');
    } else if (p.kind === "Unit" && category !== "Служебные") {
      if (category === "Постройки") rect(at, /CommandCenter|Fortress|Nexus|Hatchery/.test(p.id) ? 8 : 4.5, fieldColors.structure, 'stroke="#182521" stroke-width="1"');
      else if (category === "Ресурсы") circle(at, 1.8, /MineralField|Geyser/.test(p.id) ? fieldColors.ore : fieldColors.loot);
      else circle(at, /ProtossRelic/.test(p.id) ? 4 : 1.55, /ProtossRelic/.test(p.id) ? "#f8b370" : fieldColors.troops,
        /ProtossRelic/.test(p.id) ? 'stroke="#fff0b3" stroke-width="1.6"' : 'opacity=".78"');
    } else if (/PathingBlocker/i.test(p.id)) rect(at, 4, fieldColors.blocker, 'opacity=".78"');
    else if (category === "Оборудование" || category === "Освещение") circle(at, 1.15,
      category === "Освещение" ? "#b9dbe5" : "#a8b8b2", 'opacity=".49"');
  }
  for (const marker of evidence.points) {
    if (marker.type === "BlockPathing") rect(marker.at, 6, "none", 'stroke="#f37e9e" stroke-width="1.7"');
    else if (marker.type === "NoFlyZone") circle(marker.at, (marker.radius ?? 1) * sx,
      "none", 'stroke="#bca4eb" stroke-width="1.4" stroke-dasharray="3 2"');
    else if (/^Attack Point/i.test(marker.label)) {
      circle(marker.at, 5.4, fieldColors.attack, 'stroke="#2a211c" stroke-width="1.5"');
    } else if (/Salvage Guard/i.test(marker.label)) circle(marker.at, 6.3, "none", 'stroke="#f1c475" stroke-width="1.5"');
  }
  for (const camera of evidence.cameras) rect(camera.at, 5, fieldColors.camera, 'stroke="#203c40" stroke-width="1"');
  for (const mark of annotations) {
    if (mark.radius) circle(mark.at, mark.radius * sx, "#75ba9b", 'fill-opacity=".13" stroke="#a5dabb" stroke-width="1.2" stroke-dasharray="4 3"');
    if (mark.arrow) line([mark.at, mark.arrow], fieldColors.camera, 1.9, 'stroke-dasharray="4 3" marker-end="url(#head)"');
  }
  const occupied: XY[] = [];
  for (const mark of annotations) {
    const [mx, my] = mark.at;
    const labelPt = [[mx + 4, my + 4], [mx - 4, my + 4], [mx + 4, my - 4], [mx - 4, my - 4],
      [mx + 7, my + 7], [mx - 7, my - 7]].find(([px, py]) => px > 3 && py > 3 && px < width - 3 &&
      py < height - 3 && occupied.every(([ox, oy]) => Math.hypot(px - ox, py - oy) > 5.6));
    const at = ([labelPt?.[0] ?? mx, labelPt?.[1] ?? my] as const);
    occupied.push(at);
    line([mark.at, at], "#e5f3df", 1, 'opacity=".8"');
    circle(mark.at, 1.8, "#e5f3df");
    circle(at, 10.1, "#102524", 'stroke="#e0edd7" stroke-width="1.4"');
    text(mark.id, x(at[0]) - (mark.id.length === 1 ? 4 : 8), y(at[1]) + 4.7, 13, "#f5f4e3", true);
  }
  svg.push("</g>");
  text(survey.name, 44, 58, 42, "#ebf5ed", true);
  text(input.subtitle, 45, 99, 22, "#aac7bd");
  for (let tx = 0; tx <= width; tx += 20) text(String(tx), x(tx) - 5, top + mapH + 21, 14, "#96b0a5");
  for (let ty = 0; ty <= height; ty += 20) text(String(ty), left - 30, y(ty) + 4, 13, "#96b0a5");

  let row = top + 5;
  for (const card of cards) {
    text(card.title, textX, row + 15, 23, "#e9efd9", true);
    row += 43;
    for (const piece of wrap(card.body, 55)) {
      text(piece, textX, row, 19, "#c4d9ce");
      row += 25;
    }
    row += 22;
  }
  const legendTop = Math.max(row, top + mapH + 52);
  svg.push(`<path d="M44 ${legendTop}H1395" stroke="#3b5653"/>`);
  const legend = [
    ["#f4c572", "Главный маршрут"], ["#8ccfc4", "Альтернатива / подход"],
    [fieldColors.ore, "Добыча"], [fieldColors.loot, "Лом и награды"],
    [fieldColors.structure, "Здания"], [fieldColors.troops, "Отряды"],
    [fieldColors.embedded, "Объект поверхности"], [fieldColors.blocker, "Наземный блокер"],
    [fieldColors.noFly, "Запрет полёта"], [fieldColors.camera, "Камера / обзор"],
    ...(evidence.points.some(p => /^Attack Point/i.test(p.label)) ? [[fieldColors.attack, "Точка волны"]] : []),
    ["#b3d6c6", "Игровая граница"],
    ...(traces.some(trace => trace.kind === "scripted") ? [["#bca4eb", "Маршрут по точкам сценария"]] : []),
  ];
  for (const [i, [color, label]] of legend.entries()) {
    const lx = 46 + (i % 4) * 339, ly = legendTop + 29 + Math.floor(i / 4) * 28;
    svg.push(`<rect x="${lx}" y="${ly - 11}" width="12" height="12" fill="${color}"/>`);
    text(label, lx + 21, ly, 17, "#b8d0c4");
  }
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${legendTop + 134}"
    font-family="Segoe UI, DejaVu Sans, sans-serif">${svg.join("")}</svg>`)).png().toBuffer();
}
