import sharp from "sharp";
import { readRegions, type RegionShape } from "../terrain/surface/format/formats/regions.js";
import type { PlacedObjectRecord } from "../../core/formats/placementDocument.js";
import { architectureBackdrop } from "./missionArchitectureViews.js";

export type XY = readonly [number, number];
type Role = "start" | "reward" | "spawn" | "attack" | "nuke" | "camera" | "vision" | "objective" | "reference";
type AnchorKind = "point" | "region" | "camera" | "unit";
type Key = `${AnchorKind}:${number}`;
export const spatialStyles = {
  point: { color: "#83dfb0", label: "Точки", prefix: "P" },
  camera: { color: "#cea6ff", label: "Камеры", prefix: "C" },
  // ModKit world WebGL uses RGB (1, .75, .12) for native region outlines.
  region: { color: "#ffbf1f", label: "Регионы", prefix: "R" },
} as const;
const annotationColor = "#e5efee";
const rgb = "#101b21";
const key = (kind: AnchorKind, id: number): Key => `${kind}:${id}`;
type Shape = ({ at: XY; radius: number } | { bounds: [XY, XY]; diamond: boolean }) & { negative?: boolean };
export function regionContours(region: Anchor, x: (n: number) => number, y: (n: number) => number,
  scale: number, strokeWidth: number, opacity: number) {
  const color = spatialStyles.region.color;
  const draw = (s: Shape, attrs: string) => {
    if ("radius" in s) return `<circle cx="${x(s.at[0])}" cy="${y(s.at[1])}" r="${s.radius * scale}" ${attrs}/>`;
    const [[l, b], [r, t]] = s.bounds;
    const corners = s.diamond ? [[(l+r)/2,b],[r,(b+t)/2],[(l+r)/2,t],[l,(b+t)/2]] : [[l,b],[l,t],[r,t],[r,b]];
    return `<polygon points="${corners.map(([px,py]) => x(px) + "," + y(py)).join(" ")}" ${attrs}/>`;
  };
  const shapes = region.shapes ?? [];
  const positive = shapes.filter(s => !s.negative), negative = shapes.filter(s => s.negative);
  const id = "cut-" + region.key.split(":")[1];
  const mask = negative.length ? `<defs><mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="100%" height="100%">
    <rect width="100%" height="100%" fill="white"/>${negative.map(s => draw(s, 'fill="black"')).join("")}</mask></defs>` : "";
  const fill = positive.map(s => draw(s, `fill="${color}"`)).join("");
  return mask + `<g opacity="${opacity}"${negative.length ? ` mask="url(#${id})"` : ""}>${fill}</g>` +
    shapes.map(s => draw(s, `fill="none" stroke="${color}" stroke-width="${strokeWidth}"${s.negative ? ' stroke-dasharray="4 3"' : ""}`)).join("");
}
export interface Anchor {
  key: Key;
  title: string;
  at?: XY;
  shapes?: Shape[];
  unresolvedShapes?: number;
  unresolvedShapeTypes?: string[];
  nativeType?: string;
  position?: XY;
  rotation?: number;
  cameraValues?: Record<string, string>;
}
interface FunctionReference { key: Key; line: number; resolved: boolean; blendSeconds?: number }

function xy(value?: string): XY | undefined {
  const match = value?.split(",").map(Number);
  return match && match.length >= 2 && match.slice(0, 2).every(Number.isFinite) ? [match[0], match[1]] : undefined;
}

function regionGeometry(shape: RegionShape): Shape | undefined {
  const polarity = shape.negative ? { negative: true } : {};
  if (shape.type === "circle" && "center" in shape) {
    const at = xy(shape.center), radius = Number(shape.radius);
    if (at && Number.isFinite(radius) && radius > 0) return { at, radius, ...polarity };
  }
  if ((shape.type !== "rect" && shape.type !== "diamond") || !("extra" in shape)) return;
  const { quad, center, width, height } = shape.extra;
  let min = "min" in shape ? xy(shape.min) : undefined;
  let max = "max" in shape ? xy(shape.max) : undefined;
  if (shape.type === "rect" && quad) {
    const coords = quad.split(",").map(n => n.trim() ? Number(n) : NaN);
    if (coords.length !== 4 || !coords.every(Number.isFinite)) return;
    min = [coords[0], coords[1]];
    max = [coords[2], coords[3]];
  } else if (shape.type === "diamond" && center) {
    const at = xy(center), w = Number(width), h = Number(height);
    if (!at || !Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return;
    min = [at[0] - w / 2, at[1] - h / 2];
    max = [at[0] + w / 2, at[1] + h / 2];
  }
  if (min && max && max[0] > min[0] && max[1] > min[1])
    return { bounds: [min, max], diamond: shape.type === "diamond", ...polarity };
}

export function spatialTriggerIndex(script: string, regionSource: string, objects: PlacedObjectRecord[]) {
  const regions = regionSource ? readRegions(regionSource).regions : [];
  const anchors: Anchor[] = regions.map(region => {
    const unresolvedShapeTypes: string[] = [];
    const shapes = region.shapes.flatMap(shape => {
      const geometry = regionGeometry(shape);
      if (geometry) return [geometry];
      unresolvedShapeTypes.push(shape.type);
      return [];
    });
    const first = shapes.find(shape => !shape.negative) ?? shapes[0];
    const at: XY | undefined = first ? "at" in first ? first.at :
      [(first.bounds[0][0] + first.bounds[1][0]) / 2, (first.bounds[0][1] + first.bounds[1][1]) / 2] : undefined;
    return { key: key("region", region.id), title: region.name, at, shapes, unresolvedShapes: unresolvedShapeTypes.length,
      ...(unresolvedShapeTypes.length ? { unresolvedShapeTypes } : {}) };
  });
  for (const object of objects) {
    const kind = { ObjectPoint: "point", ObjectCamera: "camera", ObjectUnit: "unit" }[object.kind] as "point" | "camera" | "unit" | undefined;
    if (kind === undefined || object.id === undefined) continue;
    const position = xy(object.position);
    const rotation = Number(object.rotation);
    const at = kind === "camera" ? xy(object.attributes.CameraTarget) ?? position : position;
    anchors.push({ key: key(kind, object.id), title: object.attributes.Name ?? object.catalogId ?? "", at,
      ...(kind === "point" && object.attributes.Type ? { nativeType: object.attributes.Type } : {}),
      ...(kind === "camera" ? { position, ...(Number.isFinite(rotation) ? { rotation } : {}),
        ...(object.cameraValues && { cameraValues: object.cameraValues }) } : {}),
    });
  }
  const known = new Set(anchors.map(a => a.key));
  // Mask comments and strings without moving the positions used for source line evidence.
  const source = script.replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|"(?:\\.|[^"\\])*"/g, value => value.replace(/[^\r\n]/g, " "));
  const headers = [...source.matchAll(/^[\t ]*(?:bool|void|int|fixed|point|region|unit)\s+(\w+)\s*\([^;{}]*\)\s*\{/gm)];
  const lookup = { PointFromId: "point", RegionFromId: "region", CameraInfoFromId: "camera", UnitFromId: "unit" } as const;
  let line = 1, cursor = 0;
  const functions = headers.map((header, i) => {
    const start = header.index! + header[0].length;
    const body = source.slice(start, headers[i + 1]?.index ?? source.length);
    line += source.slice(cursor, header.index).split("\n").length - 1;
    cursor = header.index!;
    let at = line + header[0].split("\n").length - 1;
    let last = 0;
    const references = [...body.matchAll(/\b(PointFromId|RegionFromId|CameraInfoFromId|UnitFromId)\s*\(\s*(\d+)\s*\)/g)]
      .map((match): FunctionReference => {
        at += body.slice(last, match.index).split("\n").length - 1;
        last = match.index!;
        const binding = key(lookup[match[1] as keyof typeof lookup], Number(match[2]));
        const prefix = body.slice(body.lastIndexOf("\n", match.index! - 1) + 1, match.index);
        const duration = match[1] === "CameraInfoFromId" && /\bCameraApplyInfo\s*\([^;]*,\s*$/.test(prefix)
          ? /^\s*,\s*(\d+(?:\.\d+)?)\s*,/.exec(body.slice(match.index! + match[0].length)) : null;
        return { key: binding, line: at, resolved: known.has(binding),
          ...(duration ? { blendSeconds: Number(duration[1]) } : {}) };
      });
    const registrations = [...body.matchAll(/\b(TriggerAddEvent\w+)\s*\(/g)].map(event => event[1]);
    return { name: header[1], line, references, registrations };
  });
  return { anchors, functions };
}
export type SpatialTriggerIndex = ReturnType<typeof spatialTriggerIndex>;
export interface SpatialEvent {
  id: string;
  presentation?: "once" | "cinematic" | "gameplay";
  role: Role;
  title: string;
  condition: string;
  effect: string;
  refs: Key[];
  source: string[];
  links?: { from: Key; to: Key; note?: string }[];
  at?: XY;
}
export const eventStyles = {
  once: { color: "#ff827d", title: "Разовое событие" },
  cinematic: { color: "#ffe16d", title: "Синематик" },
  gameplay: { color: "#79bfff", title: "ИИ и геймплей" },
} as const;
export function eventPresentation(event: SpatialEvent) {
  if (event.presentation) return event.presentation;
  if (event.role === "camera" || /cinematic|синематик/i.test(event.title + " " + event.source.join(" "))) return "cinematic";
  if (event.role === "start" || /\bone[- ]shot\b|однократно|один удар|разов[ыо]/i.test(event.effect)) return "once";
  return "gameplay";
}
const eventRoles: Record<Role, { name: string; outline: string }> = {
  start: { name: "Старт", outline: "M-22 16V-6L0-21 22-6V16Z" },
  reward: { name: "Награда", outline: "M-20-15H20L24-7 19 17H-19L-24-7Z" },
  spawn: { name: "Появление", outline: "M0-23L24-3V17H-24V-3Z" },
  attack: { name: "Атака", outline: "M-21-17H21V5L0 22-21 5Z" },
  nuke: { name: "Удар", outline: "M0-24L8-16 21-18 20-6 28 1 18 9 18 20 5 17-3 24-10 15-23 16-20 4-28-3-17-10-17-21-6-16Z" },
  camera: { name: "Камера", outline: "M-23-15H14V-8L24-14V14L14 8V15H-23Z" },
  vision: { name: "Обзор", outline: "M-26 0Q0-34 26 0Q0 34-26 0Z" },
  objective: { name: "Цель", outline: "M0-22L26 0 0 22-26 0Z" },
  reference: { name: "Привязка", outline: "M0-19a19 19 0 1 1 0 38a19 19 0 1 1 0-38Z" },
};
function eventBadge(event: SpatialEvent, x: number, y: number) {
  const color = eventStyles[eventPresentation(event)].color;
  return `<g transform="translate(${x} ${y})"><path d="${eventRoles[event.role].outline}" fill="#101b21" stroke="${color}" stroke-width="3"/>
    <text text-anchor="middle" y="7" fill="#ffffff" font-size="${event.id.length > 2 ? 15 : 21}" font-weight="700">${escape(event.id)}</text></g>`;
}
export interface TriggerSheetInput {
  survey: Parameters<typeof architectureBackdrop>[0] & { name: string };
  index: SpatialTriggerIndex;
  subtitle: string;
  events: SpatialEvent[];
  evidenceNote: string;
  sequence?: string[];
  actorRoute?: { title: string; kind: "surveyed" | "interpretation" | "design"; points: XY[] };
}
const escape = (text: string) => text.replace(/[<>&"]/g, c =>
  ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]!);
function lines(value: string) {
  return value.split(/\s+/).reduce<string[]>((result, word) => {
    const previous = result.at(-1);
    if (!previous || previous.length + word.length + 1 > 64) result.push(word);
    else result[result.length - 1] = previous + " " + word;
    return result;
  }, []);
}
export async function renderTriggerSpatialSheet({ survey, index, subtitle, events, evidenceNote, sequence, actorRoute }: TriggerSheetInput) {
  const { width, height, playable } = survey;
  const image = await architectureBackdrop(survey);
  const W = 1440, scale = 745 / Math.max(width, height * .78);
  const x = (n: number) => 44 + n * scale, y = (n: number) => 144 + (height - n) * scale;
  const mapW = width * scale, mapH = height * scale;
  const anchor = new Map(index.anchors.map(a => [a.key, a]));
  const output: string[] = [];
  const referenced = new Set(events.flatMap(event => [...event.refs, ...(event.links ?? []).flatMap(link => [link.from, link.to])]));
  const label = (n: string, px: number, py: number, size = 17, color = "#c8dae0", bold = false) => output.push(
    `<text x="${px}" y="${py}" fill="${color}" font-size="${size}" font-weight="${bold ? 700 : 400}">${escape(n)}</text>`);
  const circle = ([a, b]: XY, radius: number, fill: string, extra = "") => output.push(
    `<circle cx="${x(a)}" cy="${y(b)}" r="${radius}" fill="${fill}" ${extra}/>`);
  const line = ([ax, ay]: XY, [bx, by]: XY, color: string, extra = "") => output.push(
    `<path d="M${x(ax)} ${y(ay)}L${x(bx)} ${y(by)}" fill="none" stroke="${color}" ${extra}/>`);
  output.push(`<defs><clipPath id="grid"><rect x="44" y="144" width="${mapW}" height="${mapH}"/></clipPath>
    <marker id="arrow" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto" markerUnits="userSpaceOnUse"><path d="M0 0L7 3L0 6Z" fill="#e1eaf0"/></marker>
    </defs><rect width="100%" height="100%" fill="${rgb}"/><path d="M44 120H1396" stroke="#3e5962"/>
    <image href="data:image/png;base64,${image.toString("base64")}" x="44" y="144" width="${mapW}" height="${mapH}" preserveAspectRatio="none" opacity=".8"/>
    <g clip-path="url(#grid)">`);
  if (playable) output.push(`<rect x="${x(playable.left)}" y="${y(playable.top)}" width="${(playable.right - playable.left) * scale}"
    height="${(playable.top - playable.bottom) * scale}" stroke="#8bb4ac" stroke-dasharray="6 4" fill="none" opacity=".74"/>`);
  for (let tx = 0; tx <= width; tx += 10) line([tx, 0], [tx, height], "#89a3a2", 'opacity=".25" stroke-width=".6"');
  for (let ty = 0; ty <= height; ty += 10) line([0, ty], [width, ty], "#89a3a2", 'opacity=".25" stroke-width=".6"');
  for (const region of index.anchors.filter(a => a.shapes && referenced.has(a.key))) {
    output.push(`<g opacity=".42">${regionContours(region, x, y, scale, 1.25, .06)}</g>`);
  }
  for (const event of events) for (const link of event.links ?? []) {
    const from = anchor.get(link.from)?.at, to = anchor.get(link.to)?.at;
    if (!from || !to) continue;
    line(from, to, rgb, 'stroke-width="4.5" opacity=".85"');
    line(from, to, eventStyles[eventPresentation(event)].color, 'stroke-width="2" stroke-dasharray="6 4" marker-end="url(#arrow)"');
  }
  if (actorRoute) {
    const points = actorRoute.points.map(([a, b]) => x(a) + "," + y(b)).join(" ");
    const dash = actorRoute.kind === "interpretation" ? ' stroke-dasharray="14 8"' : "";
    output.push('<polyline points="' + points + '" fill="none" stroke="#101b21" stroke-width="9" stroke-linejoin="round"/>',
      '<polyline points="' + points + '" fill="none" stroke="#79ecd3" stroke-width="4" stroke-linejoin="round" stroke-linecap="round"' + dash + ' marker-end="url(#arrow)"/>');
  }
  const stagePoints = (sequence ?? []).map(id => events.find(event => event.id === id)?.at);
  for (const [i, point] of stagePoints.entries()) {
    const next = stagePoints[i + 1];
    if (point && next) line(point, next, "#8db7bc", 'stroke-width="2.2" stroke-dasharray="3 5" marker-end="url(#arrow)" opacity=".8"');
  }
  for (const { key: id, at } of index.anchors) {
    if (!at || id.startsWith("region:")) continue;
    if (!referenced.has(id)) continue;
    if (id.startsWith("camera:")) output.push(`<rect x="${x(at[0]) - 4.5}" y="${y(at[1]) - 4.5}" width="9" height="9"
      fill="${spatialStyles.camera.color}" stroke="#101b21" stroke-width="1.3"/>`);
    else circle(at, referenced.has(id) ? 4 : 2.8,
      id.startsWith("unit:") ? annotationColor : spatialStyles.point.color, 'stroke="#101b21" stroke-width="1.1"');
  }
  const labels: XY[] = [];
  const badges: string[] = [];
  for (const event of events) {
    const at = event.at ?? event.refs.map(id => anchor.get(id)?.at).find(point => point !== undefined);
    if (!at) continue;
    // Badges are fixed-size on every map. Reserve their clearance in image pixels.
    const pts: XY[] = [];
    for (const radius of [36,60,88,120,155]) for (let i=0;i<8;i++) {
      const angle=(i+.5)*Math.PI/4;
      pts.push([at[0]+radius*Math.cos(angle)/scale,at[1]+radius*Math.sin(angle)/scale]);
    }
    const spot = pts.find(([px,py]) => Math.min(px,py,width-px,height-py)*scale>=29 &&
      labels.every(([a,b]) => Math.hypot(a-px,b-py)*scale>=59)) ?? at;
    labels.push(spot);
    const kind = eventPresentation(event), color = eventStyles[kind].color;
    line(at, spot, color, 'stroke-width="1.8"');
    circle(at, 3.2, color, 'stroke="#101b21" stroke-width="1"');
    badges.push(eventBadge(event, x(spot[0]), y(spot[1])));
  }
  output.push(...badges,"</g>");
  label(survey.name, 44, 58, 42, "#edf5f5", true);
  label(subtitle, 45, 98, 21, "#b0c9d0");
  for (let tx = 0; tx <= width; tx += 20) label(String(tx),x(tx)-6,144+mapH+21,13);
  for (let ty = 0; ty <= height; ty += 20) label(String(ty),15,y(ty)+5,13);
  let row = 153;
  for (const event of events) {
    const kind = eventPresentation(event);
    output.push(eventBadge(event, 838, row + 12));
    label(eventRoles[event.role].name, 875, row + 1, 15, "#a9bec3", true);
    for (const piece of lines(event.title)) {
      label(piece, 875, row + 26, 21, eventStyles[kind].color, true);
      row += 25;
    }
    row += 22;
    for (const [prefix, value] of [["Когда", event.condition], ["Итог", event.effect]]) {
      label(prefix, 815, row, 16, "#9eb8bf", true);
      for (const piece of lines(value)) {
        label(piece, 877, row, 16.5);
        row += 22;
      }
    }
    const names = event.refs.slice(0,10).map(p=>p.replace("region:","R").replace("camera:","C").replace("point:","P").replace("unit:","U"));
    if (names.length) {
      label(names.join(" · ") + (event.refs.length > names.length ? " · …" : ""),815,row,14,"#94afb7");
      row += 21;
    }
    row+=13;
  }
  const summary = Math.max(row,144+mapH+50);
  output.push(`<path d="M44 ${summary}H1396" stroke="#3e5962"/>`);
  label(evidenceNote,44,summary+28,18,"#b7cfd5",true);
  for (const [i, k] of (["once","cinematic","gameplay"] as const).entries()) {
    const px = 622 + i * 244;
    output.push(`<rect x="${px-10}" y="${summary+43}" width="18" height="18" rx="4" fill="${eventStyles[k].color}"/>`);
    label(eventStyles[k].title, px+24, summary+58, 18, eventStyles[k].color,true);
  }
  for (const [i, style] of [spatialStyles.point, spatialStyles.region, spatialStyles.camera].entries())
    label(style.prefix + " · " + style.label,44 + i * 158,summary+57,17,style.color,true);
  if (actorRoute) {
    const status = { surveyed: "по точкам сценария", interpretation: "приблизительная трасса", design: "проектный маршрут" }[actorRoute.kind];
    label(actorRoute.title + " · " + status,44,summary+113,18,"#79ecd3",true);
  }
  label(sequence ? "Пунктир — порядок проектных этапов. Точки показывают места, где нужны реальные привязки." :
    "Стрелка — связь в сценарии. Номера — карточки событий.",44,summary+86,17);
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${summary + (actorRoute ? 137 : 109)}" font-family="Segoe UI, DejaVu Sans, sans-serif">${output.join("")}</svg>`)).png().toBuffer();
}
