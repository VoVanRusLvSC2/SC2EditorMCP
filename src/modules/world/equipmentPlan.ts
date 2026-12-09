import { xmlEscape } from "../../core/layoutDocument.js";
import type { Point2 } from "../terrain/types.js";
import { decorPlacementFrame } from "./linkedDecor.js";
import type { WorldLayout } from "./plan.js";
import type { Structures } from "./structures.js";

export function planEquipment(layout: WorldLayout, structures: Structures) {
  const poses = new Map<string, { center: Point2; angle: number }>();
  const equipment = layout.decorGroups.map((group) => {
    const zone = layout.zones.find((z) => z.id === group.zone)!;
    const frame = decorPlacementFrame(group.placement, zone.center, poses);
    const angle = frame.facing(frame.ideal);
    poses.set(group.id, { center: frame.ideal, angle });
    return {
      ...group,
      anchor: frame.ideal,
      headingDegrees: ((((angle * 180) / Math.PI) % 360) + 360) % 360,
    };
  });
  return layout.zones.flatMap((zone) => {
    const groups = equipment.filter((g) => g.zone === zone.id);
    if (!groups.length) return [];
    const courts = (layout.architecture?.courts ?? []).filter((c) => c.site === zone.id);
    return [
      {
        zone: zone.id,
        title: layout.architecture?.sites.find((s) => s.id === zone.id)?.title ?? zone.id,
        groups,
        outlines: courts.map(
          (c) => structures.contours.find((s) => s.id === c.footprint)!.area.points,
        ),
        approaches: courts.flatMap((c) => c.approaches),
      },
    ];
  });
}

export function equipmentPlanHtml(name: string, districts: ReturnType<typeof planEquipment>) {
  const n = (v: number) => Number(v.toFixed(2));
  const points = (line: Point2[]) => line.map((p) => n(p.x) + "," + n(-p.y)).join(" ");
  const sections = districts.map((d) => {
    const extent = [
      ...d.outlines.flat(),
      ...d.approaches.flatMap((a) => a.points),
      ...d.groups.flatMap(({ anchor: p, tolerance: r }) => [
        { x: p.x - r - 5, y: p.y - r - 5 },
        { x: p.x + r + 5, y: p.y + r + 5 },
      ]),
    ];
    const xs = extent.map((p) => p.x),
      ys = extent.map((p) => p.y);
    const x = Math.min(...xs) - 2,
      y = Math.max(...ys) + 2;
    const w = Math.max(...xs) + 2 - x,
      h = y - Math.min(...ys) + 2;
    const polygons = d.outlines.map(
      (line) =>
        `<polygon points="${points(line)}" fill="#263d43" stroke="#85a6a7" stroke-width=".2"/>`,
    );
    const lanes = d.approaches.map(
      (a) =>
        `<polyline points="${points(a.points)}" fill="none" stroke="#4aa5bf" opacity=".36" stroke-width="${a.width}"/>`,
    );
    const anchors = d.groups.map((g, index) => {
      const p = g.anchor,
        rad = (g.headingDegrees * Math.PI) / 180;
      const target = g.placement.kind === "relative" ? g.placement.target : undefined;
      const q = d.groups.find((other) => other.id === target)?.anchor;
      const link = q
        ? `<line x1="${q.x}" y1="${-q.y}" x2="${p.x}" y2="${-p.y}" stroke="#a9b5b4" stroke-width=".17" stroke-dasharray=".6 .4"/>`
        : "";
      return `${link}<g transform="translate(${p.x} ${-p.y})"><title>${xmlEscape(g.id)}</title>
        <circle r="${g.tolerance}" fill="none" stroke="#efbc64" stroke-width=".13" stroke-dasharray=".4 .3"/>
        <path d="M 0 0 L ${n(4 * Math.cos(rad))} ${n(-4 * Math.sin(rad))}" stroke="#fae286" stroke-width=".48"/>
        <circle r="1" fill="#ffda91"/><text text-anchor="middle" y=".43" font-size="1.25" fill="#14232a">${index + 1}</text></g>`;
    });
    const map = `<svg role="img" aria-label="Двор и точки привязки" viewBox="${x} ${-y} ${w} ${h}">${[...polygons, ...lanes, ...anchors].join("")}</svg>`;
    const formations = { run: "линия по габаритам", row: "ряд", grid: "сетка" };
    const sides = { front: "впереди", back: "сзади", right: "справа", left: "слева" };
    const cards = d.groups.map((g) => {
      const members = g.members.map(
        (m) =>
          `${xmlEscape(m.actor)} × ${m.count}${m.variation ? ` · вариант ${m.variation}` : ""}${m.alignLongAxis ? " вдоль оси" : ""}${m.rotationOffset ? ` (${m.rotationOffset}°)` : ""}`,
      );
      const rule = g.placement;
      const relation =
        rule.kind === "relative"
          ? `<br>${rule.distance} кл. ${sides[rule.side]} от ${xmlEscape(rule.target)}`
          : "";
      const material = g.material ? `<br>Покрытие · ${xmlEscape(g.material)}` : "";
      return `<li><b>${xmlEscape(g.id)}</b> · ${formations[g.formation]}<br>(${n(g.anchor.x)}, ${n(g.anchor.y)}) · ${n(g.headingDegrees)}° · допуск ${g.tolerance} кл. · зазор ${g.gap} кл.<br>${members.join(" → ")}${relation}${material}</li>`;
    });
    return `<section><h2>${xmlEscape(d.title)}</h2><div>${map}<ol>${cards.join("")}</ol></div></section>`;
  });
  const title = xmlEscape(name);
  return `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${title} · Оборудование</title><style>
    body{background:#102026;color:#e3ecea;font:16px/1.5 system-ui;margin:auto;max-width:1180px;padding:24px}h1,h2{line-height:1.15}
    section{border-top:1px solid #536a6e}section div{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr);gap:24px}
    svg{width:100%;max-height:70vh;background:#152b32}li{margin-bottom:16px;overflow-wrap:anywhere}@media(max-width:700px){section div{grid-template-columns:1fr}}</style>
    <h1>${title} · Привязка оборудования</h1><p>Север сверху. Голубая полоса — ширина проезда. Номер указывает проектную привязку, штрих — направление сборки, кольцо — допустимый сдвиг группы. При сборке размеры моделей и свободное место определяют конечные координаты.</p>
    ${sections.join("")}</html>`;
}
