import { areaDistance } from "../terrain/geometry.js";
import type { ArchitectureBrief, Survey } from "./tacticalScheme.js";

type Point = [number, number];
type Bounds = [number, number, number, number];
const step = 5;

function crosses([ax, ay]: Point, [bx, by]: Point, [left, bottom, right, top]: Bounds) {
  let low = 0, high = 1;
  for (const [from, to, min, max] of [[ax, bx, left, right], [ay, by, bottom, top]]) {
    if (from === to) {
      if (from < min || from > max) return false;
      continue;
    }
    const a = (min - from) / (to - from), b = (max - from) / (to - from);
    low = Math.max(low, Math.min(a, b));
    high = Math.min(high, Math.max(a, b));
    if (low > high) return false;
  }
  return true;
}

export function architectureGrid(survey: Survey) {
  const { width, height, heightRows, cliffLevels, cliffMeshCells, playable } = survey;
  const columns = Math.ceil(width / step), rows = Math.ceil(height / step);
  const traces = {
    roads: Object.entries(survey.roads).map(([id, points]) => ({ id, points, pad: (survey.roadWidths?.[id] ?? 0) / 2 })),
    walls: (survey.walls ?? []).map((points, i) => ({ id: i + 1, points, pad: 0 })),
    ramps: (survey.ramps ?? []).map((points, i) => ({ id: i + 1, points, pad: 0 })),
  };
  const zones = (survey.zones ?? []).map(zone => ({
    ...zone,
    area: zone.outline ? { type: "polygon" as const, points: zone.outline.map(([x, y]) => ({ x, y })) } : undefined,
  }));
  const zoneAt = (x: number, y: number) => {
    let best = Infinity, result: typeof zones[number] | undefined;
    for (const zone of zones) {
      const dist = (zone.area && areaDistance(zone.area, { x, y }) >= 0 ? -1000 : 0) + Math.hypot(x - zone.xy[0], y - zone.xy[1]);
      if (dist < best) { best = dist; result = zone; }
    }
    return result?.id;
  };
  const cells = Array.from({ length: columns * rows }, (_, i) => {
    const column = i % columns, row = Math.floor(i / columns), x = column * step, y = row * step;
    const endX = Math.min(x + step, width), endY = Math.min(y + step, height);
    const bounds: Bounds = [x, y, endX, endY];
    const territories = new Map<string, number>();
    const materials = new Map<string, number>();
    const levels = new Set<number>();
    let cliffCells = 0, playableCells = 0, minZ = Infinity, maxZ = -Infinity;
    for (let sy = y; sy <= endY; sy++) for (let sx = x; sx <= endX; sx++) {
      minZ = Math.min(minZ, heightRows[sy][sx]);
      maxZ = Math.max(maxZ, heightRows[sy][sx]);
      if (sx === endX || sy === endY) continue;
      levels.add(cliffLevels[sy][sx]);
      cliffCells += cliffMeshCells[sy][sx] ? 1 : 0;
      if (!playable || sx + .5 >= playable.left && sy + .5 >= playable.bottom &&
          sx + .5 <= playable.right && sy + .5 <= playable.top) playableCells++;
      const zone = zoneAt(sx + .5, sy + .5);
      if (zone) territories.set(zone, (territories.get(zone) ?? 0) + 1);
      const material = survey.materialCells?.[sy][sx];
      if (material) materials.set(material, (materials.get(material) ?? 0) + 1);
    }
    const hits = <T>(lines: Array<{ id: T; points: Point[]; pad: number }>) =>
      lines.filter(({ points, pad }) => points.some((p, index) => index > 0 &&
        crosses(points[index - 1], p, [x - pad, y - pad, endX + pad, endY + pad]))).map(line => line.id);
    const ordered = (values: Map<string, number>) =>
      Object.fromEntries([...values].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])));
    return {
      column, row, bounds, playableCells, cliffCells,
      terrainCells: (endX - x) * (endY - y), elevation: [Number(minZ.toFixed(2)), Number(maxZ.toFixed(2))],
      levels: [...levels].sort((a, b) => a - b), zones: ordered(territories), materials: ordered(materials),
      roads: hits(traces.roads), walls: hits(traces.walls), ramps: hits(traces.ramps),
    };
  });
  return { version: 1, name: survey.name, width, height, step, columns, rows, gridOrigin: survey.source.gridOrigin,
    ...(survey.brief ? { brief: survey.brief } : {}), zones: survey.zones ?? [], cells };
}

const escape = (value: string) => value.replace(/[&<>"']/g, ch =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

export function architectureGridHtml(grid: ReturnType<typeof architectureGrid>, png: Buffer,
  frame: { left: number; top: number; w: number; h: number; canvasWidth: number; canvasHeight: number }) {
  const { left, top, w, h, canvasWidth, canvasHeight } = frame;
  const missionGoal = (brief?: ArchitectureBrief) => brief?.goal ? `<p>${escape(brief.goal)}</p>` : "";
  const buttons = grid.cells.map((cell, index) => {
    const [x0, y0, x1, y1] = cell.bounds;
    const name = `${x0}–${x1} / ${y0}–${y1}`;
    return `<button data-index="${index}" aria-label="Блок ${name}" title="${name}"
      style="left:${(left + x0 / grid.width * w) / canvasWidth * 100}%;top:${(top + (1 - y1 / grid.height) * h) / canvasHeight * 100}%;
      width:${(x1 - x0) / grid.width * w / canvasWidth * 100}%;height:${(y1 - y0) / grid.height * h / canvasHeight * 100}%"></button>`;
  }).join("");
  return `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escape(grid.name)} · План 5×5</title><style>
    :root{color-scheme:dark;font:16px "Segoe UI",sans-serif;background:#091411;color:#def2e5}
    body{margin:0 auto;padding:24px;max-width:1700px} h1{font-size:28px;margin:0 0 8px} p{margin:0 0 16px;color:#accbb9}
    main{display:grid;grid-template-columns:minmax(0,1fr) minmax(260px,325px);gap:20px;align-items:start}
    .map{position:relative} img{width:100%;display:block} button{position:absolute;background:transparent;border:0;padding:0;cursor:crosshair}
    button:hover,button:focus-visible,button[aria-pressed=true]{background:#98eed237;outline:1px solid #acead0;z-index:1}
    aside{border:1px solid #315144;background:#102019;padding:17px;border-radius:8px;min-height:180px}
    h2{margin:0 0 10px;font-size:19px} dl{margin:0} dt{color:#8ab7a2;font-size:13px;margin-top:12px}
    dd{margin:3px 0 0;overflow-wrap:anywhere} @media(max-width:850px){main{grid-template-columns:1fr}}
  </style><h1>${escape(grid.name)} · План 5×5</h1>
  ${missionGoal(grid.brief)}<p>Выберите блок на карте, чтобы посмотреть его рельеф, материалы и проходы.</p>
  <main><div class="map"><img alt="Архитектурная схема карты" src="data:image/png;base64,${png.toString("base64")}">${buttons}</div>
  <aside aria-live="polite"><h2 id="heading">Блок карты</h2><dl id="details"></dl></aside></main>
  <script type="application/json" id="data">${JSON.stringify(grid).replace(/</g,"\\u003c")}</script>
  <script>
    const data=JSON.parse(document.querySelector("#data").textContent), details=document.querySelector("#details");
    const zones=new Map(data.zones.map(z=>[z.id,z])), names=values=>values.length?values.join(", "):"—";
    let active;
    function choose(button){
      if(active)active.removeAttribute("aria-pressed");
      button.setAttribute("aria-pressed","true"); active=button;
      const c=data.cells[Number(button.dataset.index)], [x,y,a,b]=c.bounds;
      const owned=Object.entries(c.zones), primary=zones.get(owned[0]?.[0]);
      document.querySelector("#heading").textContent="X "+x+"–"+a+" · Y "+y+"–"+b;
      const rows=[
        ["Зоны",names(owned.map(([id,n])=>(zones.get(id)?.title??id)+" ("+n+")"))],
        ["Назначение",data.brief?.zones?.[primary?.id]??"—"],
        ["В границах игровой зоны",c.playableCells+" / "+c.terrainCells],
        ["Высоты и ярусы",c.elevation.join("–")+" / "+names(c.levels)],
        ["Клетки кромки клифа",String(c.cliffCells)],
        ["Текстуры",names(Object.entries(c.materials).map(([id,n])=>id+" ("+n+")"))],
        ["Проезды",names(c.roads)],["Сегменты стен / рампы",names(c.walls)+" / "+names(c.ramps)],
      ];
      details.replaceChildren(...rows.flatMap(([label,value])=>{
        const key=document.createElement("dt"), item=document.createElement("dd");
        key.textContent=label; item.textContent=value; return [key,item];
      }));
    }
    document.querySelector(".map").addEventListener("click",event=>{if(event.target.matches("button"))choose(event.target);});
  </script></html>`;
}
