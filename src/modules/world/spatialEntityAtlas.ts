import sharp from "sharp";
import { architectureBackdrop } from "./missionArchitectureViews.js";
import { eventPresentation, eventStyles, regionContours, spatialStyles, type Anchor, type SpatialEvent, type TriggerSheetInput, type XY } from "./missionTriggerSheet.js";

export type EntityKind = keyof typeof spatialStyles;
const entityKinds = ["point", "region", "camera"] as const satisfies readonly EntityKind[];
const roleLabels = {
  start: "Высадка", reward: "Ресурсы", spawn: "Спавн", attack: "Атака",
  nuke: "Особое событие", camera: "Синематик", vision: "Обзор", objective: "Цель", reference: "Прямая ссылка",
};
const nameGroups: [RegExp, string][] = [
  [/briefing|victory cine|mid.game|starting camera|surrenders/i, "Постановка и камеры"],
  [/attack|gather point|guards|expansion response|retreat/i, "Атака и оборона"],
  [/junker|spawn|despawn|pitstop/i, "Спавн и движение"],
  [/salvage|scrap|crane/i, "Ресурсы и лом"],
  [/reveal|vision|tripwire/i, "Раскрытие карты"],
  [/landing|start loc|base|dropship/i, "Высадка и базы"],
];
const escape = (text: string) => text.replace(/[<>&"]/g, c =>
  ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]!);
const atText = (at?: XY) => at ? at.map(n => Number(n.toFixed(4))).join(", ") : "координаты недоступны";
const short = (anchor: Anchor) => ({ point: "P", region: "R", camera: "C", unit: "U" })[
  anchor.key.split(":")[0] as EntityKind | "unit"] + anchor.key.split(":")[1];
const shapeText = (shape: NonNullable<Anchor["shapes"]>[number]) => (shape.negative ? "Вырез · " : "") + ("radius" in shape
  ? `Окружность · центр (${atText(shape.at)}) · r ${shape.radius}`
  : `${shape.diamond ? "Ромб" : "Прямоугольник"} · границы (${atText(shape.bounds[0])}) — (${atText(shape.bounds[1])})`);

function sceneReferences(event: SpatialEvent, functions: Map<string, TriggerSheetInput["index"]["functions"][number]>) {
  return [...new Set([...event.refs, ...(event.links ?? []).flatMap(link => [link.from, link.to]),
    ...event.source.flatMap(name => functions.get(name)?.references.map(ref => ref.key) ?? [])])];
}

export function spatialInventory(input: Pick<TriggerSheetInput, "index" | "events">) {
  const members = new Map<string, SpatialEvent[]>();
  const functions = new Map(input.index.functions.map(fn => [fn.name, fn]));
  for (const event of input.events) for (const ref of sceneReferences(event, functions))
    members.set(ref, [...(members.get(ref) ?? []), event]);
  const byKind = (kind: EntityKind) => input.index.anchors.filter(anchor => anchor.key.startsWith(kind + ":"))
    .sort((a, b) => Number(a.key.split(":")[1]) - Number(b.key.split(":")[1]))
    .map(anchor => {
      const events = members.get(anchor.key) ?? [];
      const inferred = anchor.nativeType === "BlockPathing" || anchor.nativeType === "NoFlyZone" ? "Ограничения движения"
        : nameGroups.find(([pattern]) => pattern.test(anchor.title))?.[1];
      return { ...anchor, displayId: short(anchor),
        group: inferred ?? (events[0] ? roleLabels[events[0].role] : "Без привязки к сцене"),
        groupBasis: inferred ? anchor.nativeType === "BlockPathing" || anchor.nativeType === "NoFlyZone" ? "native" : "name"
          : events.length ? "scene" : "unclassified",
        scenes: events.map(event => ({ id: event.id, title: event.title })) };
    });
  return { point: byKind("point"), region: byKind("region"), camera: byKind("camera") };
}

export const spatialInventoryKinds = entityKinds;
export type SpatialInventory = ReturnType<typeof spatialInventory>;
export type SpatialInventoryInput = Pick<TriggerSheetInput, "survey" | "index" | "events">;

export async function renderSpatialInventoryPanels(input: SpatialInventoryInput, view: "separate" | "combined" = "separate") {
  const backdrop = await architectureBackdrop(input.survey);
  const inventory = spatialInventory(input);
  const { width, height, name, playable } = input.survey;
  const panelWidth = 860, panelHeight = 950;
  const scale = Math.min(770 / width, 760 / height);
  const mapLeft = (panelWidth - width * scale) / 2, mapTop = 113 + (760 - height * scale) / 2;
  const x = (n: number) => mapLeft + n * scale, y = (n: number) => mapTop + (height - n) * scale;
  const views: readonly (EntityKind | "combined")[] = view === "combined" ? ["combined"] : entityKinds;
  return Promise.all(views.map(async kind => {
    const kinds: readonly EntityKind[] = kind === "combined" ? ["region", "point", "camera"] : [kind];
    const rows = kinds.flatMap(type => inventory[type].map(entity => ({ ...entity, type })));
    const parts: string[] = [];
    const text = (value: string, tx: number, ty: number, size = 17, color = "#c7d6d5", bold = false) => parts.push(
      `<text x="${tx}" y="${ty}" font-size="${size}" fill="${color}" font-weight="${bold ? 700 : 400}">${escape(value)}</text>`);
    const circle = (at: XY, radius: number, attrs: string) =>
      parts.push(`<circle cx="${x(at[0])}" cy="${y(at[1])}" r="${radius}" ${attrs}/>`);
    parts.push(`<defs><clipPath id="geom"><rect x="${mapLeft}" y="${mapTop}" width="${width * scale}" height="${height * scale}"/></clipPath></defs>
      <rect width="100%" height="100%" fill="#101b21"/>
      <image href="data:image/png;base64,${backdrop.toString("base64")}" x="${mapLeft}" y="${mapTop}" width="${width * scale}"
      height="${height * scale}" preserveAspectRatio="none" opacity="${rows.length ? .8 : .22}"/>
      <g clip-path="url(#geom)">`);
    if (playable) parts.push(`<rect x="${x(playable.left)}" y="${y(playable.top)}" width="${(playable.right - playable.left) * scale}"
      height="${(playable.top - playable.bottom) * scale}" fill="none" stroke="#799290" stroke-dasharray="6 5"/>`);
    for (const entity of rows) {
      const style = spatialStyles[entity.type];
      if (entity.type === "region") parts.push(regionContours(entity, x, y, scale, 1.5, .09));
      if (!entity.at) continue;
      if (entity.type === "camera") parts.push(`<rect x="${x(entity.at[0]) - 4.5}" y="${y(entity.at[1]) - 4.5}" width="9" height="9"
        fill="${style.color}" stroke="#111b21" stroke-width="1.3"/>`);
      else circle(entity.at, entity.type === "point" ? 3.3 : 2.4, `fill="${style.color}" stroke="#111b21" stroke-width="1"`);
    }
    parts.push("</g>");
    const labels: { x: number; y: number; w: number }[] = [];
    for (const entity of rows) {
      if (!entity.at || entity.at[0] < 0 || entity.at[0] > width || entity.at[1] < 0 || entity.at[1] > height) continue;
      const ax = x(entity.at[0]), ay = y(entity.at[1]), w = entity.displayId.length * 7.3 + 9;
      const style = spatialStyles[entity.type];
      const distances = kind === "combined" ? [10, 22, 36, 53, 70, 87, 105, 127] : [10, 22, 36, 53, 70];
      const offsets = distances.flatMap(radius => [[radius,-radius],[-radius,-radius],
        [radius,radius],[-radius,radius],[radius,0],[-radius,0],[0,radius],[0,-radius]]);
      const choices = offsets.map(([dx, dy]) => ({ x: ax + dx - (dx < 0 ? w : 0), y: ay + dy - 7, w }));
      const free = choices.find(box => box.x >= 10 && box.x + w <= panelWidth - 10 &&
        box.y >= 108 && box.y + 16 <= 891 && labels.every(used =>
          box.x + w + 2 < used.x || used.x + used.w + 2 < box.x || Math.abs(used.y - box.y) > 17));
      if (!free) continue;
      labels.push(free);
      parts.push(`<line x1="${ax}" y1="${ay}" x2="${free.x + w / 2}" y2="${free.y + 8}" stroke="${style.color}" opacity=".57" stroke-width=".8"/>
        <rect x="${free.x}" y="${free.y}" width="${w}" height="16" rx="3" fill="#141e26" opacity=".96"/>`);
      text(entity.displayId, free.x + 4, free.y + 12, 12.5, style.color, true);
    }
    text(name, 37, 46, 32, "#e5f1ee", true);
    if (kind === "combined") entityKinds.forEach((type, i) => {
      const style = spatialStyles[type];
      text(`${style.prefix} · ${style.label}  ${inventory[type].length}`, 38 + i * 252, 84, 21, style.color, true);
    });
    else text(`${spatialStyles[kind].label}  ·  ${rows.length}`, 38, 84, 23, spatialStyles[kind].color, true);
    const shapes = rows.reduce((count, row) => count + (row.shapes?.length ?? 0), 0);
    if (kind === "region" && rows.length) text(`${shapes} контуров`, 330, 84, 19, "#a9bec0");
    if (!rows.length) {
      parts.push('<rect x="174" y="426" width="510" height="86" rx="8" fill="#14252e" stroke="#38515d"/>');
      text(kind === "combined" ? "В архиве нет точек, регионов и камер" : "В архиве этого типа нет", 192, 478, 23, "#b8cacf", true);
    }
    const detail = !rows.length ? "Нативный архив проверен" :
      `Подписи на карте ${labels.length} из ${rows.length} · все ID и точные координаты в каталоге`;
    if ((kind === "combined" || kind === "region") && inventory.region.length) {
      const parts = inventory.region.flatMap(r => r.shapes ?? []);
      const composite = inventory.region.filter(r => (r.shapes?.length ?? 0) + (r.unresolvedShapes ?? 0) > 1).length;
      const circles = parts.filter(s => "radius" in s).length;
      const diamonds = parts.filter(s => "diamond" in s && s.diamond).length;
      const holes = parts.filter(s => s.negative).length;
      text(`Круги ${circles} · прямоугольники ${parts.length - circles - diamonds} · ромбы ${diamonds} · составные регионы ${composite}` +
        (holes ? ` · вырезы (пунктир) ${holes}` : ""), 36, 901, 15, spatialStyles.region.color);
    }
    text(detail, 36, 924, 16, "#9cb6ba");
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${panelWidth}" height="${panelHeight}" font-family="Segoe UI, DejaVu Sans, sans-serif">${parts.join("")}</svg>`;
    return { kind, width: panelWidth, height: panelHeight, count: rows.length, labels: labels.length,
      png: await sharp(Buffer.from(svg)).png().toBuffer() };
  }));
}

export async function combineSpatialInventoryPanels(panels: Awaited<ReturnType<typeof renderSpatialInventoryPanels>>[],
  caption = "05а   Точки, регионы и камеры") {
  const header = 106, gap = 14, panel = panels[0][0];
  const width = panels.length * panel.width + (panels.length - 1) * gap;
  const rowCount = panels[0].length;
  const height = header + rowCount * panel.height + (rowCount - 1) * gap;
  const title = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${header}" font-family="Segoe UI, DejaVu Sans, sans-serif">
    <rect width="100%" height="100%" fill="#101b21"/><text x="38" y="54" font-size="38" font-weight="700" fill="#e9f1f3">${escape(caption)}</text>
    <text x="39" y="86" font-size="19" fill="#adc4ca">Одинаковый цвет типа на всех картах · север сверху · координаты SC2</text></svg>`);
  return sharp({ create: { width, height, channels: 3, background: "#263943" } }).composite([
    { input: title, left: 0, top: 0 },
    ...panels.flatMap((column, i) => column.map((row, j) => ({ input: row.png,
      left: i * (panel.width + gap), top: header + j * (panel.height + gap) }))),
  ]).png().toBuffer();
}

function rowHtml(anchor: Anchor, title?: string) {
  const positions = anchor.key.startsWith("camera:")
    ? `цель (${atText(anchor.at)}) · позиция (${atText(anchor.position)})${anchor.rotation === undefined ? "" : ` · поворот ${anchor.rotation}`}`
    : `(${atText(anchor.at)})`;
  return `<li><strong>${short(anchor)} · ${escape(title || anchor.title || "Без имени")}</strong><span>${escape(positions)}${anchor.nativeType ? ` · ${escape(anchor.nativeType)}` : ""}</span>
    ${anchor.shapes?.map(shape => `<small>${escape(shapeText(shape))}</small>`).join("") ?? ""}
    ${anchor.cameraValues ? `<small>${Object.entries(anchor.cameraValues).map(([field, value]) => `${escape(field)} ${escape(value)}`).join(" · ")}</small>` : ""}
    ${anchor.unresolvedShapes ? `<small>Контур недоступен для ${anchor.unresolvedShapes} фигур · ${escape((anchor.unresolvedShapeTypes ?? []).join(", "))}</small>` : ""}</li>`;
}

export function spatialInventoryHtml(inputs: SpatialInventoryInput[], heading = "Точки, регионы, камеры и сцены") {
  const maps = inputs.map(input => {
    const inventory = spatialInventory(input), anchors = new Map(input.index.anchors.map(anchor => [anchor.key, anchor]));
    const allRefs = new Map(input.index.functions.map(fn => [fn.name, fn]));
    const catalog = entityKinds.map(kind => {
      const rows = inventory[kind], { color, label } = spatialStyles[kind];
      const groups = new Map<string, typeof rows>();
      for (const row of rows) groups.set(row.group, [...(groups.get(row.group) ?? []),row]);
      return `<details class="section" style="--type:${color}"><summary>${label} <small>${rows.length}</small></summary>${rows.length ?
        [...groups].map(([group, list]) => `<h4>${escape(group)} <small>${list.length}</small></h4><ul>${list.map(entry =>
          rowHtml(entry, entry.title + (entry.scenes.length ? " · сцены " + entry.scenes.map(s => s.id).join(", ") : ""))).join("")}</ul>`).join("")
        : "<p>В архиве этого типа нет.</p>"}</details>`;
    }).join("");
    const scenes = input.events.map(event => {
      const refs = sceneReferences(event, allRefs);
      const links = (event.links ?? []).map(link => {
        const a = anchors.get(link.from), b = anchors.get(link.to);
        return `<li>${escape(a ? short(a) : link.from)} → ${escape(b ? short(b) : link.to)}${link.note ? ` · ${escape(link.note)}` : ""}</li>`;
      });
      const blends = event.source.flatMap(name => allRefs.get(name)?.references ?? [])
        .filter(ref => ref.blendSeconds !== undefined && refs.includes(ref.key));
      const style = eventStyles[eventPresentation(event)];
      return `<details class="scene" open><summary style="color:${style.color}">${escape(event.id)} · ${escape(event.title)} <small>${style.title} · ${roleLabels[event.role]}</small></summary>
        <p><strong>Условие</strong> ${escape(event.condition)}</p><p><strong>Действие</strong> ${escape(event.effect)}</p>
        ${event.at ? `<p>Координата плана (${atText(event.at)}).</p>` : ""}
        <div class="columns">${entityKinds.map((kind, i) => {
          const rows = refs.flatMap(ref => ref.startsWith(kind + ":") && anchors.has(ref) ? [anchors.get(ref)!] : []);
          return `<div style="--type:${spatialStyles[kind].color}"><h4>${i + 1} · ${spatialStyles[kind].label} <small>${rows.length}</small></h4>
            ${rows.length ? `<ul>${rows.map(entry => rowHtml(entry)).join("")}</ul>` : "<p>Прямых привязок нет.</p>"}</div>`;
        }).join("")}</div>
        ${refs.some(ref => ref.startsWith("unit:")) ? `<ul class="units">${refs.filter(ref => ref.startsWith("unit:") &&
          anchors.has(ref)).map(ref => rowHtml(anchors.get(ref)!)).join("")}</ul>` : ""}
        ${links.length ? `<ul class="links">${links.join("")}</ul>` : ""}
        ${refs.some(ref => !anchors.has(ref)) ? `<p>Привязка не найдена в архиве · ${refs.filter(ref => !anchors.has(ref)).map(escape).join(", ")}</p>` : ""}
        ${blends.length ? `<p>Переходы камеры · ${blends.map(ref => {
          const camera = anchors.get(ref.key);
          return `${escape(camera ? short(camera) : ref.key)} · ${ref.blendSeconds} с · L${ref.line}`;
        }).join(" / ")}</p>` : ""}
        ${event.source.length ? `<p class="source">Galaxy · ${event.source.map(fn => `${escape(fn)}${allRefs.has(fn) ? ` L${allRefs.get(fn)!.line}` : ""}`).join(" · ")}</p>` :
          "<p class='source'>Проектная сцена.</p>"}</details>`;
    }).join("");
    return `<article><h2>${escape(input.survey.name)}</h2><h3>Инвентарь архива</h3>${catalog}
      <h3>Технические карточки сцен</h3>${scenes || "<p>События с прямыми привязками отсутствуют.</p>"}</article>`;
  });
  return `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(heading)}</title><style>
:root{color-scheme:dark;font:16px/1.53 'Segoe UI',sans-serif;color:#dce7e8;background:#101b21}
body{margin:0 auto;max-width:1700px;padding:24px}h1{font-size:clamp(28px,4vw,47px);margin:0 0 10px}h2{font-size:26px}
h3{margin:22px 0 9px}h4{margin:6px 0;color:var(--type,#c5d6d9)}p{margin:4px 0 10px;color:#b8cbd0}
main{display:grid;grid-template-columns:repeat(${inputs.length},minmax(0,1fr));gap:22px}
details{border:1px solid #344850;margin:8px 0;border-radius:8px;background:#14232a;padding:11px 13px}
summary{cursor:pointer;font-weight:650;color:var(--type,#e4eded)}small{font-size:12px;color:#a8bfc5}
summary small{margin-left:7px}li{list-style:none;padding:3px 0;overflow-wrap:anywhere}ul{margin:3px 0;padding:0}
li span,li small{display:block;color:#a8bfc5}li strong{font-size:14px}input{font:inherit;width:min(36rem,95%);padding:10px;border:1px solid #506976;border-radius:6px;background:#182a34;color:#edf4f6}
.columns{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}.columns>div{border:1px solid #354952;border-radius:5px;padding:7px}
.source{font:12px/1.5 Consolas,monospace;overflow-wrap:anywhere}.links,.units{padding:5px 7px;background:#112128}.links li{font-size:14px}
@media(max-width:980px){main{grid-template-columns:1fr}}@media(max-width:600px){.columns{grid-template-columns:1fr}}
</style><body><h1>${escape(heading)}</h1><p>Цвет устойчив для каждого типа. Именные группы служат для поиска. Подтверждённые привязки указаны в карточках со строками Galaxy.</p>
<label>Поиск по ID, имени или сцене<br><input type="search" id="search" placeholder="Например R55 или высадка"></label><main>${maps.join("")}</main>
<script>const search=document.querySelector('#search');const sections=[...document.querySelectorAll('details')];search.addEventListener('input',()=>{const q=search.value.trim().toLowerCase();for(const section of sections){section.hidden=!!q&&!section.textContent.toLowerCase().includes(q);if(q&&!section.hidden)section.open=true}})</script></body></html>`;
}
