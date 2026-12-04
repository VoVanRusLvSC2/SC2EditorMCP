import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import type { Survey } from "./tacticalScheme.js";
import type { Point2 } from "../terrain/types.js";
import type { ResolvedArchitecture } from "./missionArchitecture.js";
import type { MissionArchitectureAudit } from "./missionArchitectureAudit.js";

type Sheet = "concept" | "access" | "scenes";
const escape = (text: string) => text.replace(/[<>&"]/g, c =>
  ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]!);
const colors = { main: "#72d3df", bypass: "#a7bd80", return: "#b1a3e1", reward: "#edbd71",
  reinforcement: "#df9a8b", service: "#6d847e" };
const split = (value: string, width: number) => value.split(/\s+/).reduce<string[]>((lines, word) => {
  const end = lines.at(-1);
  if (!end || end.length + word.length + 1 > width) lines.push(word);
  else lines[lines.length - 1] = end + " " + word;
  return lines;
}, []);

export function missionArchitecturePng(name: string, width: number, height: number,
  plan: ResolvedArchitecture, mode: Sheet, audit?: MissionArchitectureAudit, backdrop?: Buffer) {
  const scale = Math.min(780 / width, 976 / height);
  const x = (n: number) => 36 + (780 - width * scale) / 2 + n * scale;
  const y = (n: number) => 113 + (976 - height * scale) / 2 + (height - n) * scale;
  const svg: string[] = [];
  const label = (value: string, tx: number, ty: number, size = 17, color = "#c8ddd3", weight = 400) =>
    svg.push(`<text x="${tx}" y="${ty}" font-size="${size}" fill="${color}" font-weight="${weight}">${escape(value)}</text>`);
  const line = (points: Point2[], color: string, thickness: number, extra = "") => {
    if (points.length < 2) return;
    svg.push(`<polyline points="${points.map(p => x(p.x) + "," + y(p.y)).join(" ")}" fill="none" stroke="${color}"
      stroke-width="${thickness}" stroke-linecap="round" stroke-linejoin="round" ${extra}/>`);
  };
  const circle = (p: Point2, radius: number, fill: string, stroke: string, extra = "") =>
    svg.push(`<circle cx="${x(p.x)}" cy="${y(p.y)}" r="${radius}" fill="${fill}" stroke="${stroke}" ${extra}/>`);
  const mapTop = y(height), mapLeft = x(0);
  svg.push(`<defs><marker id="arrow" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto" markerUnits="userSpaceOnUse">
    <path d="M0 0L7 3L0 6Z" fill="#edbd71"/></marker>
    <clipPath id="map"><rect x="${mapLeft}" y="${mapTop}" width="${width * scale}" height="${height * scale}"/></clipPath></defs>
    <rect width="100%" height="100%" fill="#0b1816"/>
    <rect x="${mapLeft}" y="${mapTop}" width="${width * scale}" height="${height * scale}" fill="#122823" stroke="#516c60"/>`);
  if (backdrop) svg.push(`<image href="data:image/png;base64,${backdrop.toString("base64")}" x="${mapLeft}" y="${mapTop}"
    width="${width * scale}" height="${height * scale}" preserveAspectRatio="none" opacity=".69"/>`);
  const heading = { concept: "Логика миссии", access: "Движение и доступ", scenes: "Сцены и читаемость" }[mode];
  label(name, 37, 49, 37, "#e1f3eb", 700);
  label(`${heading}  ·  ${width} × ${height}  ·  координаты SC2`, 38, 84, 19, "#9ab9aa");
  svg.push('<g clip-path="url(#map)">');
  for (let tx = 0; tx <= width; tx += 10) line([{ x: tx, y: 0 }, { x: tx, y: height }], "#829b87", .6, 'opacity=".36"');
  for (let ty = 0; ty <= height; ty += 10) line([{ x: 0, y: ty }, { x: width, y: ty }], "#829b87", .6, 'opacity=".36"');
  for (const route of plan.routes) line(route.points, colors[route.role], route.role === "service" ? 1.4 : 3.2,
    route.role === "bypass" || route.role === "return" ? 'stroke-dasharray="6 4"' : "");
  for (const area of plan.landforms)
    circle(area, area.radius * scale, area.kind === "water" ? "#3d6836" : "none",
      area.kind === "water" ? "#a4bd67" : "#c2a789", 'fill-opacity=".22" stroke-dasharray="4 4"');
  const focus = plan.sites.filter(site => site.purpose);
  if (mode === "concept") for (const phase of plan.phases) {
    const site = focus.find(row => row.id === phase.front);
    if (!site) continue;
    const heading = plan.routes.find(route => route.to === phase.front && route.role === "main");
    if (heading) line(heading.points.slice(-2), "#edbd71", 2.3, 'marker-end="url(#arrow)"');
  }
  if (mode === "access") for (const journey of audit?.journeys ?? []) {
    const best = journey.options[0]?.profiles.find(profile => profile.passed) ?? journey.options[0]?.profiles[0];
    if (!best) continue;
    line(best.path, "#081714", 8);
    line(best.path, "#f5be66", 3.5);
    if (best.narrowest) circle(best.narrowest, 7, "#ffbd76", "#172b25");
  }
  if (mode === "scenes") for (const site of focus) {
    if (site.actionArea) circle(site.actionArea, site.actionArea.radius * scale, "#427e70", "#a9e3ce", 'fill-opacity=".34"');
    if (site.view) {
      line([site.view.from, site.view.target], "#edbd71", 2, 'stroke-dasharray="4 3" marker-end="url(#arrow)"');
      circle(site.view.from, 4, "#edbd71", "#111f1c");
    }
    if (site.encounter) line([site.encounter.entry, site.encounter.retreat], "#df9a8b", 2, 'stroke-dasharray="3 3"');
    if (site.economy) line([site.economy.from, site.economy.to], "#9ed1ab", 2);
  }
  const siteMarkers = mode === "concept" ? focus : focus.filter(site => site.actionArea || site.view || site.economy);
  siteMarkers.forEach((site, i) => {
    const p = mode === "scenes" ? site.actionArea ?? site.center : site.center;
    circle(p, 11, "#12221e", "#d4e4cd", 'stroke-width="1.5"');
    const n = String(i + 1);
    label(n, x(p.x) - (n.length > 1 ? 8 : 4), y(p.y) + 5, 14, "#f0eee3", 650);
  });
  svg.push("</g>");
  for (let tx = 0; tx <= width; tx += 20) label(String(tx), x(tx) - 7, y(0) + 19, 12, "#89a696");
  for (let ty = 0; ty <= height; ty += 20) label(String(ty), mapLeft - 29, y(ty) + 4, 12, "#89a696");
  let row = 120;
  const panel = (title: string, body: string) => {
    label(title, 860, row, 17, "#e6ede8", 680);
    row += 23;
    for (const piece of split(body, 53)) { label(piece, 860, row, 15, "#abc6b8"); row += 19; }
    row += 13;
  };
  if (mode === "concept") {
    panel("Задача", plan.goal);
    for (const [i, phase] of plan.phases.entries()) panel(`${i + 1}. ${phase.goal}`, phase.changes.join(" "));
    for (const [i, site] of siteMarkers.entries()) panel(`${i + 1} · ${site.title ?? site.id}`, site.purpose!);
    panel("Линии", "Голубая — главный ход. Зелёная пунктирная — обход. Янтарная — путь к награде. Красная — подкрепление.");
  } else if (mode === "access") {
    for (const journey of plan.journeys) {
      panel(journey.title, journey.options[0].via.map(id => plan.sites.find(site => site.id === id)?.title ?? id).join(" → "));
      for (const [i, option] of journey.options.entries()) {
        const measured = audit?.journeys.find(j => j.id === journey.id)?.options[i];
        const clearance = measured?.profiles.map(p =>
          `${{ infantry: "пехота", vehicle: "машина", column: "колонна" }[p.profile]}: ${p.passed
            ? `${p.length} кл., мин. ${p.minimumWidth} кл.` : `нет хода на отрезке ${p.failedLeg! + 1}`}`).join(". ");
        panel(option.title, [option.length == null ? "" : `Ось ${option.length} кл.`, option.risk === null ? "" : `Риск ${option.risk}.`,
          option.rewards.join(", "), clearance].filter(Boolean).join(" "));
      }
    }
    panel("Проверка", audit ? "Янтарная линия — пройденные клетки. Точка — самое узкое место. Ширина оценена по геометрии, сетка ½ клетки." :
      "Показаны оси и назначение проходов. Фактическая ширина и проход техники ещё не измерены.");
  } else {
    for (const [i, site] of siteMarkers.entries()) {
      const measured = audit?.sites.find(s => s.id === site.id);
      panel(`${i + 1} · ${site.title ?? site.id}`, [site.action, site.scene?.focus, site.view?.landmark,
        site.view?.lighting, measured?.clearCells === undefined ? "" : `Свободно ${measured.clearCells} из ${measured.actionCells} проб ½ клетки.`]
        .filter(Boolean).join(" "));
    }
    panel("Проверка обзора", audit ? `Свет ${audit.lighting ?? "по карте"}. Линии показывают точки обзора и цели.` :
      "Линии показывают выбранные точки обзора. Видимость и движение оцениваются отдельно.");
  }
  const canvasHeight = Math.max(1148, row + 36);
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1320" height="${canvasHeight}"
    font-family="Segoe UI, DejaVu Sans, sans-serif">${svg.join("")}</svg>`)).png().toBuffer();
}

export async function architectureViewFiles(dir: string, plan: ResolvedArchitecture, audit: MissionArchitectureAudit,
  archiveSha256: string, conceptPreview: string) {
  const paths = { plan: path.join(dir, "Architecture-Concept.json"), audit: path.join(dir, "Architecture-Detail.json"),
    concept: path.join(dir, "Architecture-Concept.png") };
  await Promise.all([
    fs.writeFile(paths.plan, JSON.stringify(plan, null, 2)),
    fs.writeFile(paths.audit, JSON.stringify({ ...audit, archiveSha256 }, null, 2)),
    fs.copyFile(conceptPreview, paths.concept),
  ]);
  return paths;
}

export function architectureCameraReview(plan: ResolvedArchitecture, heightAt: (at: { x: number; y: number }) => number) {
  const views = plan.sites.flatMap(({ id, title, view }) => view ? [{
    id, title: title ?? id, landmark: view.landmark, lighting: view.lighting,
    lookFor: view.target,
    camera: { ...view.from, z: heightAt(view.from) + .35, pitch: 56, yaw: 180, roll: 0, distance: 47, fov: 33 },
  }] : []);
  return { overview: "map", views, evidence: "planned-camera-requests" };
}
/** Geometry only. Heights are relative to the median dry tile, not a lighting simulation. */
export function architectureBackdrop(survey: Pick<Survey, "width" | "height" | "heightRows" | "cliffLevels" | "waterCells" | "playable">) {
  const { width, height, heightRows, waterCells, cliffLevels, playable } = survey;
  const allHeights = heightRows.flat().sort((a, b) => a - b);
  const mid = allHeights[Math.floor(allHeights.length / 2)];
  const rgb = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const z = heightRows[y][x], raised = z - mid;
    const edge = cliffLevels[y][x] !== cliffLevels[y + 1][x + 1];
    const wet = waterCells?.[y][x];
    const t = Math.max(-15, Math.min(42, raised * 9)) + Math.max(-14, Math.min(14, (z - heightRows[y + 1][x + 1]) * 15));
    const values = wet ? [69, 97, 49] : edge ? [62 + t, 80 + t, 65 + t] : [31 + t, 54 + t, 46 + t];
    const interior = !playable || x >= playable.left && x < playable.right && y >= playable.bottom && y < playable.top;
    const i = ((height - 1 - y) * width + x) * 3;
    values.forEach((value, j) => { rgb[i + j] = Math.round(value * (interior ? 1 : .55)); });
  }
  return sharp(rgb, { raw: { width, height, channels: 3 } }).png().toBuffer();
}
