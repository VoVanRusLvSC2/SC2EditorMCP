import sharp from "sharp";
import { objectCategory } from "./architectureGrid.js";
import { architectureBackdrop } from "./missionArchitectureViews.js";
import { spatialStyles } from "./missionTriggerSheet.js";
import { readCellAttribute } from "../terrain/surface/format/formats/cell-attribute.js";
import type { PlacedObjectRecord } from "../../core/formats/placementDocument.js";
import type { Survey } from "./tacticalScheme.js";

type XY = readonly [number, number];
type FieldSurvey = Pick<Survey, "name" | "width" | "height" | "playable" | "heightRows" | "cliffLevels" |
  "waterCells" | "cliffTiles" | "placements" | "ramps" | "roads" | "roadWidths" | "directions">;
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
const densityOpacity = [.22, .39, .60];
const densityColor = "#b39ce8";

function visibleDecor(p: FieldSurvey["placements"][number]) {
  return p.kind === "Doodad" && !/PathingBlocker|LOSBlocker|NoFlyZone/i.test(p.id);
}
export function decorDensityCells(survey: Pick<FieldSurvey, "width" | "height" | "placements">) {
  const columns = Math.ceil(survey.width / 5);
  const counts = new Map<number, number>();
  for (const p of survey.placements) {
    if (!visibleDecor(p) || !(p.x >= 0 && p.x < survey.width && p.y >= 0 && p.y < survey.height)) continue;
    const index = Math.floor(p.y / 5) * columns + Math.floor(p.x / 5);
    counts.set(index, (counts.get(index) ?? 0) + 1);
  }
  return Array.from(counts, ([index, count]) => {
    const x = (index % columns) * 5, y = Math.floor(index / columns) * 5;
    return { x, y, width: Math.min(5, survey.width - x), height: Math.min(5, survey.height - y), count };
  });
}
// Draw placements at their saved positions. The six-cell margin belongs to the drawing only.
function surfaceContext(survey: FieldSurvey) {
  const surfaces = survey.placements.filter(p => p.kind === "TerrainObject");
  const props = survey.placements.filter(visibleDecor);
  return surfaces.map(surface => {
    const [l,b,r,t] = surface.extent ?? [surface.x,surface.y,surface.x,surface.y];
    return { surface, bounds: [l-6,b-6,r+6,t+6] as const, props: props.filter(p =>
      p.x >= l-6 && p.x <= r+6 && p.y >= b-6 && p.y <= t+6) };
  });
}
function decorSymbol(x: number,y: number,category: string,scale = 1) {
  const mark = category === "Освещение" ? '<path d="M-3 0H3M0 -3V3" stroke="#ffe7a4" stroke-width="1.7"/>' :
    category === "Оборудование" || category === "Ограждения" ? '<rect x="-2.7" y="-1.8" width="5.4" height="3.6" fill="#a5c4d2" stroke="#293d42"/>' :
    '<path d="M0 -2.6L3 1.8L-2.6 2Z" fill="#cfaa8a" stroke="#483b32" stroke-width=".6"/>';
  return `<g transform="translate(${x} ${y}) scale(${scale})">${mark}</g>`;
}
const fieldColors = { ore: "#65c7ff", loot: "#f1c475", structure: "#f7e9c9", troops: "#d8a69e",
  embedded: "#a7e6bd", blocker: "#f37e9e", noFly: "#78d7df", camera: spatialStyles.camera.color, attack: "#ffa36d" };
const directionColors = ["#73dbea", "#ffcb81", "#e7a9d2", "#b9e490"];
const traceStyles = {
  measured: { color:"#f4c572", dash:"none", label:"Расчётный путь" },
  traced: { color:"#f4c572", dash:"8 5", label:"Ось из плана" },
  alternative: { color:"#8ccfc4", dash:"2 5", label:"Обходной путь" },
  scripted: { color:"#ece5d9", dash:"11 4 2 4", label:"Маршрут по точкам сценария" },
} as const;

export async function renderMissionFieldSheet(input: FieldSheetInput) {
  const { survey, evidence, traces, annotations, cards } = input;
  const { width, height, playable } = survey;
  const image = await architectureBackdrop(survey);
  const directions = survey.directions ?? [];
  const sx = 760 / Math.max(width, height * .78);
  const left = 44, top = 159;
  const x = (n: number) => left + n * sx;
  const y = (n: number) => top + (height - n) * sx;
  const mapW = width * sx, mapH = height * sx;
  const contexts = surfaceContext(survey);
  const nearby = new Set(contexts.flatMap(c => c.props));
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
    <marker id="head" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto" markerUnits="userSpaceOnUse"><path d="M0 0L7 3L0 6Z" fill="${fieldColors.camera}"/></marker>
    <marker id="ramp-head" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto" markerUnits="userSpaceOnUse"><path d="M0 0L7 3L0 6Z" fill="#c7eff0"/></marker>
    <marker id="direction-head" markerWidth="12" markerHeight="12" refX="10" refY="5" orient="auto" markerUnits="userSpaceOnUse"><path d="M0 0L11 5L0 10Z" fill="#f3ead4"/></marker>
    <pattern id="restrictions" width="7" height="7" patternUnits="userSpaceOnUse"><path d="M-1 1L1 -1M0 7L7 0M6 8L8 6" stroke="#dc7b99" stroke-width="1"/></pattern></defs>
    <rect width="100%" height="100%" fill="${background}"/>
    <path d="M44 130H1395" stroke="#3b5653"/>
    <image href="data:image/png;base64,${image.toString("base64")}" x="${left}" y="${top}" width="${mapW}" height="${mapH}" preserveAspectRatio="none"/>
    <g clip-path="url(#grid)">`);
  for (const cell of decorDensityCells(survey)) {
    const opacity = densityOpacity[cell.count >= 6 ? 2 : cell.count >= 3 ? 1 : 0] * (directions.length ? .62 : 1);
    svg.push(`<rect x="${x(cell.x)}" y="${y(cell.y + cell.height)}" width="${cell.width * sx}" height="${cell.height * sx}" fill="${densityColor}" opacity="${opacity}"/>`);
  }
  if (playable) svg.push(`<rect x="${x(playable.left)}" y="${y(playable.top)}" width="${(playable.right - playable.left) * sx}"
    height="${(playable.top - playable.bottom) * sx}" stroke="#b3d6c6" stroke-dasharray="6 4" fill="none" opacity=".8"/>`);
  for (let tx = 0; tx <= width; tx += 10) line([[tx, 0], [tx, height]], "#aeccbb", .45, 'opacity=".34"');
  for (let ty = 0; ty <= height; ty += 10) line([[0, ty], [width, ty]], "#aeccbb", .45, 'opacity=".34"');
  for (const tile of survey.cliffTiles ?? []) if ((tile.flags & 1) && !(tile.flags & 2))
    svg.push(`<rect x="${x(tile.x)}" y="${y(tile.y + 2)}" width="${2 * sx}" height="${2 * sx}" fill="#b09b80" opacity=".19"/>`);
  evidence.painted?.forEach((runs, row) => runs.forEach(([a, b]) =>
    svg.push(`<rect x="${x(a)}" y="${y(row + 1)}" width="${(b - a) * sx}" height="${sx}" fill="url(#restrictions)" opacity=".6"/>`)));
  for (const [id, road] of Object.entries(survey.roads)) {
    const width = survey.roadWidths?.[id];
    if (width) line(road, "#a5ceb9", width * sx, 'opacity=".15"');
    line(road, "#c2cfbf", directions.length ? 1 : 1.4, 'opacity=".47"');
  }
  for (const p of nearby) svg.push(decorSymbol(x(p.x),y(p.y),objectCategory(p)));
  for (const trace of traces) {
    if (directions.length && trace.kind === "traced") continue;
    const measured = trace.kind === "measured";
    line(trace.points, background, measured ? 7 : 4.5, 'opacity=".9"');
    const style = traceStyles[trace.kind];
    line(trace.points, style.color, measured ? 3.2 : 2.4, `stroke-dasharray="${style.dash}"`);
  }
  for (const [i, direction] of directions.entries()) {
    const dashed = direction.kind === "interpretation" ? 'stroke-dasharray="14 8"' : "";
    line(direction.points, background, 10, 'opacity=".94"');
    line(direction.points, directionColors[i], 4.8, dashed + ' marker-end="url(#direction-head)"');
    const [px, py] = direction.points[Math.floor(direction.points.length / 2)];
    circle([px, py], 13, background, 'stroke="' + directionColors[i] + '" stroke-width="2"');
    text(String(i + 1), x(px) - 5, y(py) + 6, 18, "#fcf4e3", true);
  }
  for (const ramp of survey.ramps ?? []) line(ramp, "#c7eff0", 3.2, 'marker-end="url(#ramp-head)"');
  for (const p of survey.placements) {
    if (nearby.has(p)) continue;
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
      "none", `stroke="${fieldColors.noFly}" stroke-width="1.4" stroke-dasharray="3 2"`);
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
  for (const [i, direction] of directions.entries()) {
    text((i + 1) + "  " + direction.title, textX, row + 14, 21, directionColors[i], true);
    row += 39;
    const state = { surveyed: "Контрольные точки", design: "По плану", interpretation: "По рельефу и точкам, приблизительно" }[direction.kind];
    text(state, textX, row, 16, "#c4d9ce");
    row += 24;
    for (const piece of wrap(direction.reason, 61)) {
      text(piece, textX, row, 17);
      row += 21;
    }
    row += 16;
  }
  const focus = [...contexts].sort((a,b) => b.props.length-a.props.length)[0];
  if (focus) {
    const { surface, bounds:[l,b,r,t], props } = focus;
    text("Декор у объектов поверхности", textX,row+15,23,"#e9efd9",true);
    text(`${contexts.length} объектов · ${nearby.size} размещений декора в пределах 6 кл.`,textX,row+45,17);
    const factor = Math.min(290/(r-l),156/(t-b));
    const fx = (v:number) => textX+(v-l)*factor, fy = (v:number) => row+64+(t-v)*factor;
    svg.push(`<rect x="${fx(l)}" y="${fy(t)}" width="${(r-l)*factor}" height="${(t-b)*factor}" fill="#192b26" stroke="#536f60"/>`);
    if (surface.extent) {
      const [x0,y0,x1,y1] = surface.extent;
      svg.push(`<rect x="${fx(x0)}" y="${fy(y1)}" width="${(x1-x0)*factor}" height="${(y1-y0)*factor}" fill="#304e43" stroke="${fieldColors.embedded}"/>`);
    }
    for (const p of props) svg.push(decorSymbol(fx(p.x),fy(p.y),objectCategory(p),1.25));
    svg.push(`<path d="M${fx(surface.x)} ${fy(surface.y)-5}l5 5-5 5-5-5Z" fill="${fieldColors.embedded}"/>`);
    svg.push(`<path d="M${textX+320} ${row+140}h${5*factor}" stroke="#c5dacd" stroke-width="3"/>`);
    text("5 клеток",textX+320,row+164,16);
    circle([surface.x,surface.y],10,"none",'stroke="#daf9e6" stroke-dasharray="3 2"');
    text(surface.id,textX,row+245,17,"#d4ecdd",true);
    text(`X ${surface.x} · Y ${surface.y} · ${props.length} размещений`,textX,row+268,17);
    row += 305;
  }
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
    ...[...new Set(traces.filter(trace => !directions.length || trace.kind !== "traced").map(trace=>trace.kind))].map(kind=>{
      const {color,label,dash}=traceStyles[kind];return [color,label,dash];
    }),
    [fieldColors.ore, "Добыча"], [fieldColors.loot, "Лом и награды"],
    [fieldColors.structure, "Здания"], [fieldColors.troops, "Отряды"],
    [fieldColors.embedded, "Объект поверхности"], [fieldColors.blocker, "Наземный блокер"],
    [fieldColors.noFly, "Запрет полёта"], [fieldColors.camera, "Камера / обзор"],
    ...(evidence.points.some(p => /^Attack Point/i.test(p.label)) ? [[fieldColors.attack, "Точка волны"]] : []),
    ...(playable ? [["#b3d6c6", "Игровая граница","6 4"]] : []),
  ];
  for (const [i, [color, label,dash]] of legend.entries()) {
    const lx = 46 + (i % 4) * 339, ly = legendTop + 29 + Math.floor(i / 4) * 28;
    if (dash) svg.push(`<path d="M${lx-2} ${ly-5}h19" stroke="${color}" stroke-width="3" stroke-linecap="round" stroke-dasharray="${dash}"/>`);
    else if (color===fieldColors.noFly) svg.push(`<circle cx="${lx+6}" cy="${ly-5}" r="7" stroke="${color}" fill="none" stroke-dasharray="3 2"/>`);
    else if (color===fieldColors.embedded) svg.push(`<path d="M${lx+5} ${ly-13}l7 7-7 7-7-7Z" fill="${color}"/>`);
    else if ([fieldColors.ore,fieldColors.loot,fieldColors.troops].includes(color)) svg.push(`<circle cx="${lx+6}" cy="${ly-5}" r="5" fill="${color}"/>`);
    else svg.push(`<rect x="${lx}" y="${ly - 11}" width="12" height="12" fill="${color}"/>`);
    text(label, lx + 21, ly, 17, "#b8d0c4");
  }
  const decorY = legendTop + 42 + Math.ceil(legend.length / 4) * 28;
  for (const [i, name] of ["Освещение","Оборудование","Прочий декор"].entries()) {
    const px = 55 + i * 338;
    svg.push(decorSymbol(px,decorY-5,name,2));
    text(i===1 ? "Оборудование и ограждения" : name,px+20,decorY,17);
  }
  text("Декор в ячейке 5×5", 44, decorY + 35, 18, "#e9efd9", true);
  for (const [i, label] of ["1–2 объекта", "3–5 объектов", "6 и больше"].entries()) {
    const px = 280 + i * 225;
    svg.push(`<rect x="${px}" y="${decorY+20}" width="22" height="17" fill="${densityColor}" opacity="${densityOpacity[i]}"/>`);
    text(label, px + 31, decorY + 35);
  }
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${decorY+59}"
    font-family="Segoe UI, DejaVu Sans, sans-serif">${svg.join("")}</svg>`)).png().toBuffer();
}
