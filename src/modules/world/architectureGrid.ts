import type { CellViewerData } from "./cellIndex.js";
import { areaDistance } from "../../core/geometry.js";
import { cliffInventory, clipSegment, isTierEdge, type ArchitectureAtlas, type atlasLayers } from "./architectureAtlas.js";
import { architectureStep as step, type architectureMaterialLegend } from "./architectureSurface.js";
import type { ArchitectureBrief, Survey } from "./tacticalScheme.js";

type Point = [number, number];
type Bounds = [number, number, number, number];

export function objectCategory({ kind, id }: Survey["placements"][number]) {
  if (kind === "TerrainObject") return "Объект поверхности";
  if (kind === "Unit") {
    if (/^(MineralField|MineralPickup|MineralCrystal|VespeneGeyser|RichMineralField|SpacePlatformGeyser)|ScrapSalvage/i.test(id))
      return "Ресурсы";
    if (/^(Food\d+|StartLocation)$/i.test(id)) return "Служебные";
    if (/^PalletGas|^ScrapHuge/i.test(id)) return "Ресурсы";
    if (/CommandCenter|Fortress|Barracks|Factory|Starport|(?:Supply)?Depot|Refinery|Bunker|Turret|Hatchery|Nexus|Armory|MercCompound|TechLab|Reactor|EngineeringBay|GhostAcademy/i.test(id))
      return "Постройки";
    return "Юниты";
  }
  if (/Decal|RoadMark/i.test(id)) return "Разметка";
  if (/Light|Lamp/i.test(id)) return "Освещение";
  if (/Fence|Barrier|Barricade|(?:^|[a-z])Wall|Gate/i.test(id)) return "Ограждения";
  if (/Crane|FanVent|Elevator|Pipe|WaterTank|Compactor|Crusher|Conveyor|Turbine|Generator/i.test(id)) return "Оборудование";
  if (/Tree|Shrub|Foliage|Cactus|Bush|Grass/i.test(id)) return "Растительность";
  if (/Rock|Boulder|CliffDebris/i.test(id)) return "Камни";
  return "Декор";
}

export function architectureGrid(survey: Survey, materialLegend: Awaited<ReturnType<typeof architectureMaterialLegend>> = {}) {
  const { width, height, heightRows, cliffLevels, playable } = survey;
  const columns = Math.ceil(width / step), rows = Math.ceil(height / step);
  const cliffBlocks = Array.from({ length: columns * rows }, () => [] as NonNullable<Survey["cliffTiles"]>);
  for (const tile of survey.cliffTiles ?? [])
    cliffBlocks[Math.floor((tile.y + 1) / step) * columns + Math.floor((tile.x + 1) / step)].push(tile);
  const surfaceObjects = survey.placements.flatMap(object => object.kind === "TerrainObject" && object.extent ?
    [{ id: object.id, center: [object.x, object.y], bounds: object.extent }] : []);
  const placements = Array.from({ length: columns * rows }, () => new Map<string, {
    id: string; kind: Survey["placements"][number]["kind"]; category: string; owner?: number;
    count: number; centers: Point[];
  }>());
  for (const object of survey.placements) {
    const column = Math.min(columns - 1, Math.floor(object.x / step));
    const row = Math.min(rows - 1, Math.floor(object.y / step));
    const entries = placements[row * columns + column];
    const key = [object.kind, object.id, object.owner ?? ""].join("/");
    const entry = entries.get(key) ?? { kind: object.kind, id: object.id, category: objectCategory(object),
      ...(object.owner !== undefined ? { owner: object.owner } : {}), count: 0, centers: [] };
    entry.count++;
    entry.centers.push([object.x, object.y]);
    entries.set(key, entry);
  }
  const traces = {
    roads: Object.entries(survey.roads).map(([id, points]) => ({ id, points, pad: (survey.roadWidths?.[id] ?? 0) / 2 })),
    walls: (survey.walls ?? []).map((points, i) => ({ id: i + 1, points, pad: 0 })),
    ramps: (survey.ramps ?? []).map((points, i) => ({ id: i + 1, points, pad: 0 })),
  };
  const zones = (survey.zones ?? []).map(zone => ({
    ...zone,
    area: zone.outline ? { type: "polygon" as const, points: zone.outline.map(([x, y]) => ({ x, y })) } : undefined,
  }));
  const zoneMaterials = new Map(zones.map(zone => [zone.id, new Map<string, number>()]));
  const zoneObjects = new Map(zones.map(zone => [zone.id, new Map<string, number>()]));
  const zoneAt = (x: number, y: number) => {
    let best = Infinity, result: typeof zones[number] | undefined;
    for (const zone of zones) {
      const dist = (zone.area && areaDistance(zone.area, { x, y }) >= 0 ? -1000 : 0) + Math.hypot(x - zone.xy[0], y - zone.xy[1]);
      if (dist < best) { best = dist; result = zone; }
    }
    return result?.id;
  };
  for (const object of survey.placements) {
    const zone = zoneAt(object.x, object.y);
    const counts = zone !== undefined ? zoneObjects.get(zone) : undefined;
    if (counts) counts.set(object.id, (counts.get(object.id) ?? 0) + 1);
  }
  const ordered = (values: Map<string, number>) =>
    Object.fromEntries([...values].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])));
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
      cliffCells += isTierEdge(cliffLevels, sx, sy) ? 1 : 0;
      if (!playable || sx + .5 >= playable.left && sy + .5 >= playable.bottom &&
          sx + .5 <= playable.right && sy + .5 <= playable.top) playableCells++;
      const zone = zoneAt(sx + .5, sy + .5);
      if (zone) territories.set(zone, (territories.get(zone) ?? 0) + 1);
      const material = survey.materialCells?.[sy][sx];
      if (material) {
        materials.set(material, (materials.get(material) ?? 0) + 1);
        const totals = zone !== undefined ? zoneMaterials.get(zone) : undefined;
        if (totals) totals.set(material, (totals.get(material) ?? 0) + 1);
      }
    }
    const hits = <T>(lines: Array<{ id: T; points: Point[]; pad: number }>) =>
      lines.filter(({ points, pad }) => points.some((p, index) => index > 0 &&
        clipSegment(points[index - 1], p, [x - pad, y - pad, endX + pad, endY + pad]))).map(line => line.id);
    const textureBlock = survey.textureBlocks?.[i];
    return {
      column, row, bounds, playableCells, cliffCells,
      terrainCells: (endX - x) * (endY - y), elevation: [Number(minZ.toFixed(2)), Number(maxZ.toFixed(2))],
      ...(survey.cliffTiles ? { cliffTypes: cliffInventory(cliffBlocks[i], heightRows) } : {}),
      levels: [...levels].sort((a, b) => a - b), zones: ordered(territories), materials: ordered(materials),
      ...(survey.materialCells ? { materialTiles: survey.materialCells.slice(y, endY).map(line => line.slice(x, endX)) } : {}),
      ...(textureBlock ? { textureMix: { ...textureBlock, weights: ordered(new Map(Object.entries(textureBlock.weights))) } } : {}),
      objects: [...placements[i].values()].sort((a, b) =>
        a.category.localeCompare(b.category) || b.count - a.count || a.id.localeCompare(b.id)),
      surfaceObjects: surfaceObjects.filter(({ bounds: [left, bottom, right, top] }) =>
        left < endX && right > x && bottom < endY && top > y),
      roads: hits(traces.roads), walls: hits(traces.walls), ramps: hits(traces.ramps),
    };
  });
  const zonesWithBlocks = (survey.zones ?? []).map(zone => ({
    ...zone, blocks: cells.flatMap((cell, index) => Object.hasOwn(cell.zones, zone.id) ? [index] : []),
    materials: ordered(zoneMaterials.get(zone.id)!),
    objects: ordered(zoneObjects.get(zone.id)!),
  }));
  return { version: 1, name: survey.name, width, height, step, columns, rows, gridOrigin: survey.source.gridOrigin,
    source: survey.source, materialLegend,
    blockBounds: "minX, minY, maxX exclusive, maxY exclusive",
    materialTileOrder: "from southwest, east across columns and north across rows",
    objectAssignment: "placement center",
    ...(survey.textureBlocks ? { textureSampling: { texelsPerCell: 64, weights: "sum of native mask weights by texture ID" } } : {}),
    ...(survey.brief ? { brief: survey.brief } : {}), zones: zonesWithBlocks, cells };
}

const escape = (value: string) => value.replace(/[&<>"']/g, ch =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

export function architectureGridHtml(grid: ReturnType<typeof architectureGrid>, png: Buffer,
  frame: { left: number; top: number; w: number; h: number; canvasWidth: number; canvasHeight: number },
  raster?: Buffer, atlas?: { data: ArchitectureAtlas["data"]; layers: ReturnType<typeof atlasLayers> }, native?:CellViewerData) {
  const { left, top, w, h, canvasWidth, canvasHeight } = frame;
  const coverage = raster ? `<img id="coverage" class="coverage-layer" alt="" hidden
      style="left:${left / canvasWidth * 100}%;top:${top / canvasHeight * 100}%;width:${w / canvasWidth * 100}%;height:${h / canvasHeight * 100}%"
      src="data:image/png;base64,${raster.toString("base64")}">` : "";
  const coverageKey = raster ? `<div id="coverage-key" hidden class="coverage-key" aria-label="Легенда покрытия">
    ${Object.values(grid.materialLegend).map(({ color, name, use, code }) =>
        `<span title="${escape(use ?? "")}"><i style="background:${color}"></i>${escape(code+" · "+name)}</span>`).join("")}</div>` : "";
  const layerControls = atlas ? [
    { key: "sectors", name: "Секторы 25×25", on: true }, { key: "units", name: "Юниты", on: true },
    { key: "water", name: "Вода", on: true }, { key: "relief", name: "Склоны и уступы", on: false },
    { key: "cliffTypes", name: "Типы обрывов", on: true },
    { key: "roads", name: "Проезды", on: false },
  ].filter(layer => atlas.layers[layer.key as keyof typeof atlas.layers]) : [];
  const atlasGraphics = atlas ? `<svg class="atlas-layers" aria-hidden="true" viewBox="0 0 ${grid.width} ${grid.height}"
    style="left:${left / canvasWidth * 100}%;top:${top / canvasHeight * 100}%;width:${w / canvasWidth * 100}%;height:${h / canvasHeight * 100}%">
    ${["water", "relief", "cliffTypes", "sectors", "units", "roads"].map(key => {
      const state = layerControls.find(layer => layer.key === key);
      return state ? `<g id="layer-${key}"${state.on ? "" : ' class="atlas-hidden"'}>${atlas.layers[key as keyof typeof atlas.layers]}</g>` : "";
    }).join("")}
    <rect id="sector-highlight" class="atlas-hidden" fill="none" stroke="#fff4cf" stroke-width=".58"/></svg>` : "";
  const atlasControls = atlas ? `<div class="coverage-tools">
    ${layerControls.map(({ key, name, on }) =>
      `<button type="button" class="layer-toggle" data-layer="${key}" aria-controls="layer-${key}" aria-pressed="${on}">${name}</button>`).join("")}
    <label>Масштаб выбора <select id="inspect-by"><option value="sector">Сектор 25×25</option><option value="block">Блок 5×5</option>${native?'<option value="cell">Клетка 1×1</option>':""}</select></label>
    ${native?.events.length?'<label>Задача <select id="event-picker"><option value="">Все задачи</option></select></label><span id="event-cells"></span>':""}
    <label>Перейти <select id="sector-picker"><option value="">Выбрать сектор</option>
      ${atlas.data.sectors.map(({ id }) => `<option value="${id}">${id}</option>`).join("")}</select></label>
    <label>Проезд <select id="route-picker"><option value="">Выбрать</option>
      ${atlas.data.routes.map(({ id, name }) => `<option value="${id}">${id} · ${escape(name)}</option>`).join("")}</select></label>
    <div class="coverage-key" aria-label="Игроки и расстановка">
      ${atlas.data.owners.map(o => `<span><i style="background:${o.color}"></i>Игрок ${o.owner ?? "?"} · ${o.count}</span>`).join("")}
      <span>● Юнит</span><span>■ Здание</span>
      ${(atlas.data.cliffTypes ?? []).map(o =>
        `<span><i style="border:1px solid ${o.color};background:${o.color}60"></i>${escape(o.set ?? "Неизвестный набор")}</span>`).join("")}
    </div></div>` : "";
  const missionGoal = (brief?: ArchitectureBrief) => brief?.goal ? `<p>${escape(brief.goal)}</p>` : "";
  const buttons = grid.cells.map((cell, index) => {
    const [x0, y0, x1, y1] = cell.bounds;
    const name = `${x0}–${x1} / ${y0}–${y1}`;
    return `<button data-index="${index}" aria-label="Блок ${name}" title="${name}"
      style="left:${(left + x0 / grid.width * w) / canvasWidth * 100}%;top:${(top + (1 - y1 / grid.height) * h) / canvasHeight * 100}%;
      width:${(x1 - x0) / grid.width * w / canvasWidth * 100}%;height:${(y1 - y0) / grid.height * h / canvasHeight * 100}%"></button>`;
  }).join("");
  return `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escape(grid.name)} · ${atlas ? "Детальное приближение" : "План 5×5"}</title><link rel="icon" href="data:,"><style>
    :root{color-scheme:dark;font:16px "Segoe UI",sans-serif;background:#091411;color:#def2e5}
    body{margin:0 auto;padding:24px;max-width:1700px} h1{font-size:28px;margin:0 0 8px} p{margin:0 0 16px;color:#accbb9}
    main{display:grid;grid-template-columns:minmax(0,1fr) minmax(300px,400px);gap:20px;align-items:start}
    .map{position:relative} .map img{width:100%;display:block}
    .map button{position:absolute;z-index:3;background:transparent;border:0;padding:0;cursor:crosshair}
    .map button:hover,.map button:focus-visible,.map button[aria-pressed=true]{outline:1px solid #acead0}
    .map button:hover{background:#98eed237}
    .coverage-layer,.selection-tiles,.selection-label,.atlas-layers{position:absolute;pointer-events:none}
    .coverage-layer{z-index:1;opacity:.56}
    .atlas-layers{z-index:2}
    .atlas-hidden{display:none}
    #layer-roads.has-route g[data-route]:not(.active){opacity:.22}
    .selection-tiles{z-index:2;display:grid;outline:2px solid #fff4cf;box-shadow:0 0 0 3px #162c22}
    .selection-tiles span{box-shadow:inset 0 0 0 1px #17231e55;opacity:.9}
    .selection-label{z-index:4;max-width:min(235px,40%);border:1px solid #9db8a5;background:#0d2019;
      color:#e7f2e7;border-radius:6px;padding:7px 10px;font-size:13px;box-shadow:0 2px 6px #0008}
    .selection-label strong,.selection-label small{display:block}
    .selection-label small{margin-top:3px}
    .selection-label[data-side=left]{transform:translateX(-100%)}
    .coverage-tools{margin:0 0 12px}
    .coverage-tools button,.coverage-tools select{border:1px solid #547867;background:#12271e;color:#def2e5;
      cursor:pointer;border-radius:6px;padding:6px 9px;font:inherit;margin:2px 3px 2px 0}
    .coverage-tools label{display:inline-block;margin:2px 7px 2px 4px;color:#accbb9;font-size:14px}
    .coverage-tools select{max-width:min(310px,80vw)}
    .coverage-tools button[aria-pressed=true]{background:#254f3d}
    .coverage-key{display:flex;flex-wrap:wrap;gap:8px 14px;margin:9px 0 0;color:#d4e4d8;font-size:13px}
    .coverage-key span{display:inline-flex;align-items:center;gap:5px}
    .coverage-key i{width:12px;height:12px;border-radius:2px}
    .map [hidden],.coverage-key[hidden]{display:none}
    #cell-picker{display:grid;gap:3px} #cell-picker button{background:#12271e;color:#def2e5;border:1px solid #547867;cursor:pointer}
    #cell-picker button[aria-pressed=true]{background:#356247} #surface table{font-variant-numeric:tabular-nums;font-size:12px;width:100%}
    aside{border:1px solid #315144;background:#102019;padding:17px;border-radius:8px;min-height:180px}
    h2{margin:0 0 10px;font-size:19px} h3{margin:17px 0 8px;font-size:16px}
    dl{margin:0} dt{color:#8ab7a2;font-size:13px;margin-top:12px}
    dd{margin:3px 0 0;overflow-wrap:anywhere} small{color:#acccbd} ul{padding-left:17px;margin:6px 0}
    li{margin:4px 0} .mix-bar{display:flex;height:8px;overflow:hidden;border-radius:4px;background:#23332c;margin:8px 0}
    .material-tiles{display:grid;gap:2px;max-width:145px;margin:8px 0} .material-tiles span{aspect-ratio:1;border-radius:2px}
    details{margin:8px 0;color:#d4e4d8} summary{cursor:pointer;color:#a6d9bf}
    .profile{display:block;width:100%;margin:8px 0;background:#0b1c15;border-radius:5px}
    .route-link{cursor:pointer;color:#a4ecf1;border:0;background:transparent;padding:0;text-align:left;font:inherit}
    @media(min-width:1050px){aside{position:sticky;top:14px;max-height:calc(100vh - 60px);overflow:auto}}
    @media(max-width:850px){main{grid-template-columns:1fr}}
  </style><h1>${escape(grid.name)} · ${atlas ? "Детальное приближение" : "План 5×5"}</h1>
  ${missionGoal(grid.brief)}<p>${native ? "Выберите задачу или блок на карте. В режиме 1×1 нажмите на клетку, чтобы увидеть её назначение и маршруты." : atlas ? "Нажмите на карту, чтобы раскрыть сектор 25×25 или блок 5×5." : "Выберите блок на карте, чтобы посмотреть его рельеф, материалы и проходы."}</p>
  ${atlasControls}
  ${raster ? `<div class="coverage-tools"><button id="coverage-toggle" type="button" aria-controls="coverage coverage-key" aria-pressed="false">Покрытие карты</button>${coverageKey}</div>` : ""}
  <main><div class="map"><img alt="Архитектурная схема карты" src="data:image/png;base64,${png.toString("base64")}">${coverage}${atlasGraphics}
  ${raster ? '<div id="selection-tiles" class="selection-tiles" hidden></div><div id="selection-label" class="selection-label" hidden></div>' : ""}
  ${buttons}</div>
  <aside aria-live="polite"><h2 id="heading">${atlas ? "Сектор карты" : "Блок карты"}</h2><div id="cell-picker"></div>${native?'<a id="open-cell" hidden style="color:#9cebd9" target="_blank" rel="noopener">Открыть клетку отдельно</a>':""}<dl id="details"></dl>
    <section id="surface"></section><section id="objects"></section></aside></main>
  <script type="application/json" id="data">${JSON.stringify(grid).replace(/</g,"\\u003c")}</script>
  ${atlas ? `<script type="application/json" id="atlas-data">${JSON.stringify(atlas.data).replace(/</g,"\\u003c")}</script>` : ""}
  ${native?`<script type="application/json" id="native-cells">${JSON.stringify(native).replace(/</g,"\\u003c")}</script>`:""}
  <script>
    const data=JSON.parse(document.querySelector("#data").textContent), details=document.querySelector("#details");
    const atlasScript=document.querySelector("#atlas-data");
    const atlas=atlasScript?JSON.parse(atlasScript.textContent):null;
    const heading=document.querySelector("#heading"), surface=document.querySelector("#surface"), objects=document.querySelector("#objects");
    const zones=new Map(data.zones.map(z=>[z.id,z])), names=values=>values.length?values.join(", "):"—";
    const label=(tag,value)=>{const el=document.createElement(tag);el.textContent=value;return el;};
    const material=id=>Object.hasOwn(data.materialLegend,id)?data.materialLegend[id]:{name:id,type:"",color:"#455c52"};
    const format=new Intl.NumberFormat("ru",{maximumFractionDigits:1});
    const precise=new Intl.NumberFormat("ru",{maximumFractionDigits:2});
    const coverageToggle=document.querySelector("#coverage-toggle"), coverageLayer=document.querySelector("#coverage");
    const coverageLegend=document.querySelector("#coverage-key");
    const selectionTiles=document.querySelector("#selection-tiles"), selectionLabel=document.querySelector("#selection-label");
    const inspectBy=document.querySelector("#inspect-by"), sectorPicker=document.querySelector("#sector-picker");
    const routePicker=document.querySelector("#route-picker"), sectorHighlight=document.querySelector("#sector-highlight");
    const localRoutes=new Map(atlas?.routes.map(r=>[r.id,r])??[]);
    const sectors=new Map(atlas?.sectors.map(s=>[s.id,s])??[]);
    const layerButtons=new Map();
${sectorNavigatorScript}
${cellInspectorScript}
  </script></html>`;
}


const cellInspectorScript = `    function showSurface(c){
      const tiles=document.createElement("div"); tiles.className="material-tiles";
      paintTiles(c,tiles);
      const mix=c.textureMix, layers=Object.entries(mix?.weights??{});
      const total=layers.reduce((sum,[,weight])=>sum+weight,0);
      const list=document.createElement("ul"), bar=document.createElement("div");bar.className="mix-bar";
      for(const [id,weight] of total?layers:Object.entries(c.materials)){
        const info=material(id), share=total?100*weight/total:0;
        const part=document.createElement("span");part.style.width=share+"%";part.style.background=info.color;
        part.title=info.name;if(total)bar.append(part);
        const item=label("li",info.name+(info.type?" · "+info.type.toLowerCase():"")+
          (total?" · "+(share<.1?"<0,1":format.format(share))+"%": " · "+weight+" кл."));
        item.title=[id,info.use].filter(Boolean).join(" · ");list.append(item);
      }
      const annotation=total?
        "Доли весов всех текстур в маске. Смешанные тексели: "+format.format(100*mix.mixedTexels/mix.paintedTexels)+"%.":
        "Основная текстура по центру клетки.";
      document.querySelector("#surface").replaceChildren(label("h3","Покрытие земли и смесь"),tiles,
        ...(total?[bar]:[]),list,label("small",annotation),
        ...(c.surfaceObjects.length?[label("p","Объекты поверхности над маской: "+names([...new Set(c.surfaceObjects.map(o=>o.id))]))]:[]));
    }
    function showObjects(c){
      const list=document.createElement("ul");
      for(const item of c.objects){
        list.append(label("li",item.category+" · "+item.id+" ×"+item.count+
          (item.owner?" · игрок "+item.owner:"")));
      }
      const positions=c.objects.flatMap(item=>item.centers.map(point=>item.id+
        (item.owner!==undefined?" · игрок "+item.owner:"")+" · "+coords(point)));
      objects.replaceChildren(label("h3",data.source.planId?
        "Размещения в плане":"Размещения на карте"),c.objects.length?list:label("small","—"),
        ...(positions.length?[disclosure("Координаты размещений",listItems(positions))]:[]));
    }
    const nativeData=document.querySelector("#native-cells");
    const cells=nativeData?JSON.parse(nativeData.textContent):null;
    const eventPicker=document.querySelector("#event-picker"),eventCells=document.querySelector("#event-cells");
    const cellLink=document.querySelector("#open-cell");
    function openCell(x,y){
      if(!cells||!Number.isInteger(x)||!Number.isInteger(y)||x<0||x>=data.width||y<0||y>=data.height)return;
      inspectBy.value="cell";
      const k=Math.floor(y/5)*Math.ceil(data.width/5)+Math.floor(x/5);
      choose(document.querySelector('.map button[data-index="'+k+'"]'),[x,y]);
    }
    function matchingEvents(i){
      return cells.contexts[cells.links[i]].events.map(n=>cells.events[n]);
    }
    if(eventPicker){
      for(const event of cells.events){
        const option=label("option",event.title||event.id);option.value=event.id;eventPicker.append(option);
      }
      eventPicker.addEventListener("change",()=>{
        eventCells.replaceChildren();
        const blocks=new Map();
        if(eventPicker.value)cells.index.rows.forEach((_,i)=>{
          if(!matchingEvents(i).some(e=>e.id===eventPicker.value))return;
          const x=i%data.width,y=Math.floor(i/data.width);
          const block=Math.floor(y/5)*Math.ceil(data.width/5)+Math.floor(x/5);
          if(!blocks.has(block))blocks.set(block,[]);
          blocks.get(block).push([x,y]);
        });
        document.querySelectorAll(".map button[data-index]").forEach(b=>b.style.background=blocks.has(+b.dataset.index)?"#e8c35a44":"");
        if(!blocks.size)return;
        const rows=[...blocks.values()].flat();
        const aim=cells.events.find(e=>e.id===eventPicker.value)?.zone;
        const center=cells.sites.find(s=>s.id===aim)?.center;
        const go=label("select","");go.setAttribute("aria-label","Клетки задачи");
        for(const [x,y] of rows){
          const option=label("option",x+" · "+y);
          option.value=String(y*data.width+x);
          option.selected=!!center&&Math.floor(center.x)===x&&Math.floor(center.y)===y;
          go.append(option);
        }
        const open=()=>{if(go.selectedIndex>=0)openCell(...rows[go.selectedIndex]);};
        go.addEventListener("change",open);
        eventCells.append("Клетки ("+rows.length+") ",go);open();
      });
    }
    function inspectNative(x,y){
      const i=y*data.width+x;
      const [zone,use,,site,bank,water,blocked]=cells.index.rows[i];
      cellLink.hidden=false;
      cellLink.href="#cell="+x+","+y;
      const picker=eventCells?.querySelector("select");
      if(picker)picker.value=String(i);
      const z=cells.zones[zone],a=cells.sites[site];
      const local=cells.contexts[cells.links[i]],design=cells.zones.find(d=>d.id===a?.id)??z;
      const passages=local.routes.map((n,j)=>{
        const road=cells.routes[n];
        return road.from+" → "+road.to+" · "+precise.format(cells.widths[i][j])+" / "+road.width;
      });
      const transitions=[];
      for(const [u,v] of [[x-1,y],[x+1,y],[x,y-1],[x,y+1]]){
        if(u<0||u>=data.width||v<0||v>=data.height)continue;
        const [other,,,,b]=cells.index.rows[v*data.width+u];
        if(other!==zone||b!==bank)transitions.push(cells.zones[other].id+" ("+u+", "+v+")");
      }
      heading.textContent="X "+x+" · Y "+y;
      const reasons={passage:"Проход отряда",action:"Рабочая площадка",footprint:"Занято объектом",
        placement:"Размещение",landscape:"Окружение",reserve:"Резерв для действий",verge:"Обочина",
        pocket:"Карман композиции",shore:"Берег",transition:"Стык зон",openGround:"Открытый участок зоны",relief:"Перепад высоты",water:"Вода",barrier:"Преграда",perimeter:"За игровой границей"};
      const v=i+y, h=[v,v+1,v+data.width+2,v+data.width+1];
      showRows([["Место",z.id],["Задача",a?.action??design.action??"—"],
        ["План событий",matchingEvents(i).map(e=>e.title||e.id).join(" · ")||"—"],["Назначение",reasons[cells.index.uses[use]]],["Свободно от объектов / ширина пути",passages.join(" · ")||"—"],
        ["Назначение зоны",design.purpose??"—"],["Ориентир",design.landmark?.actor??design.reveal?.landmark??"—"],
        ["Входы",design.approaches.join(" · ")||"—"],["Выходы",design.exits.join(" · ")||"—"],
        ["Планируемый результат",design.plannedScenes?.map(s=>s.effect).join(" · ")||"—"],
        ["Рабочие площадки",local.actions.join(" · ")||"—"],
        ["Линии обзора",local.sightlines.join(" · ")||"—"],
        ["Стыки с соседями",transitions.join(" · ")||"—"],
        ["Высоты вершин",h.map(j=>precise.format(cells.heights[j])).join(" / ")],
        ["Флаги вершин",h.map(j=>cells.flags[j]).join(" / ")],["Маска запрета",blocked?"Закрыто":"Нет запрета в маске"],
        ["Вода",["Нет","Есть","Уровень неизвестен"][water]]]);
      surface.replaceChildren(label("h3","Текстуры · 8×8"));
      const groups=[...new Set((cells.index.occupied[i]??[]).map(id=>cells.index.footprints[id].group).filter(Boolean))];
      if(groups.length)details.append(label("dt","Группы объектов"),label("dd",groups.join(" · ")));
      const weights=atob(cells.patterns[cells.masks[i]]);
      for(let k=0;k<8;k++){
        const values=Array.from({length:64},(_,n)=>weights.charCodeAt(8*n+k));
        if(!values.some(Boolean))continue;
        const table=document.createElement("table");
        for(let y=7;y>=0;y--){
          const row=table.insertRow();
          for(let x=0;x<8;x++)row.insertCell().textContent=String(values[8*y+x]);
        }
        surface.append(disclosure(cells.names[bank*8+k]+" · "+k,table));
      }
      const placed=(cells.index.byCell[i]??[]).map(id=>cells.objects[id]);
      const bounds=(cells.index.occupied[i]??[]).map(id=>cells.index.footprints[id]);
      objects.replaceChildren(label("h3","Размещения и опоры"),...([...placed,...bounds].map(row=>label("p",JSON.stringify(row)))));
      if(!placed.length&&!bounds.length)objects.append(label("small","Свободно от зарегистрированных опор"));
    }
    function chooseNative(c,point){
      const [x,y,a,b]=c.bounds;
      const selector=document.querySelector("#cell-picker");
      selector.replaceChildren();
      selector.style.gridTemplateColumns="repeat("+(a-x)+",1fr)";
      for(let j=b-1;j>=y;j--)for(let i=x;i<a;i++){
        const item=label("button",i+" · "+j);
        item.type="button";
        item.addEventListener("click",()=>{
          for(const node of selector.children)node.setAttribute("aria-pressed",String(node===item));
          const tiles=document.querySelectorAll("#selection-tiles span");
          for(const [k,tile] of tiles.entries())tile.style.outline=k===(b-j-1)*(a-x)+(i-x)?"2px solid #fff4cf":"";
          inspectNative(i,j);
        });
        selector.append(item);
      }
      const selected=point?(b-point[1]-1)*(a-x)+(point[0]-x):0;
      selector.children[selected].click();
    }
    function choose(button,point){
      if(cellLink)cellLink.hidden=true;
      document.querySelector("#cell-picker").replaceChildren();
      if(active)active.removeAttribute("aria-pressed");
      active=button;
      const c=data.cells[Number(button.dataset.index)], [x,y,a,b]=c.bounds;
      if(atlas && inspectBy.value==="sector"){
        const id=String.fromCharCode(65+Math.floor(x/atlas.sectorStep))+(Math.floor(y/atlas.sectorStep)+1);
        showSector(id);return;
      }
      button.setAttribute("aria-pressed","true");
      sectorHighlight?.classList.add("atlas-hidden");
      if(routePicker){routePicker.value="";highlightRoute("");}
      if(sectorPicker)sectorPicker.value="";
      const owned=Object.entries(c.zones), primary=zones.get(owned[0]?.[0]);
      showOnMap(c,button,primary);
      if(cells&&inspectBy?.value==="cell"){chooseNative(c,point);return;}
      document.querySelector("#heading").textContent="X "+x+"–"+a+" · Y "+y+"–"+b;
      const rows=[
        ["Зоны",names(owned.map(([id,n])=>(zones.get(id)?.title??id)+" ("+n+")"))],
        ["Назначение",data.brief?.zones?.[primary?.id]??"—"],
        ["В границах игровой зоны",c.playableCells+" / "+c.terrainCells],
        ["Высоты и ярусы",c.elevation.join("–")+" / "+names(c.levels)],
        ["Клетки кромки клифа",String(c.cliffCells)],
        ...(c.cliffTypes?.length?[["Типы обрывов и перепады",c.cliffTypes.map(cliffName).join(" / ")]]:[]),
        ["Проезды",names(c.roads)],["Сегменты стен / рампы",names(c.walls)+" / "+names(c.ramps)],
      ];
      showRows(rows);
      showSurface(c);
      showObjects(c);
    }
    document.querySelector(".map").addEventListener("click",event=>{if(event.target.matches("button[data-index]"))choose(event.target);});
    function jump(){
      const match=/^#cell=([0-9]+),([0-9]+)$/.exec(location.hash);
      if(match)openCell(Number(match[1]),Number(match[2]));
    }
    window.addEventListener("hashchange",jump);
    jump();`;

const sectorNavigatorScript = `    function setLayer(key,visible){
      layerButtons.get(key)?.setAttribute("aria-pressed",String(visible));
      document.querySelector("#layer-"+key)?.classList.toggle("atlas-hidden",!visible);
    }
    if(atlas)for(const button of document.querySelectorAll(".layer-toggle")){
      const {layer}=button.dataset;
      layerButtons.set(layer,button);
      button.addEventListener("click",()=>setLayer(layer,button.getAttribute("aria-pressed")!=="true"));
    }
    coverageToggle?.addEventListener("click",()=>{
      const visible=coverageLayer.hidden;
      coverageLayer.hidden=!visible;
      coverageLegend.hidden=!visible;
      coverageToggle.setAttribute("aria-pressed",String(visible));
    });
    let active;
    const coords=([x,y])=>"("+precise.format(x)+", "+precise.format(y)+")";
    const extent=([x,y,a,b])=>"X "+precise.format(x)+"–"+precise.format(a)+" · Y "+precise.format(y)+"–"+precise.format(b);
    const size=([x,y,a,b])=>precise.format(a-x)+" × "+precise.format(b-y)+" кл.";
    const length=value=>precise.format(value)+" кл.";
    const cliffName=({set,walls,rampTiles,heightDelta})=>(set??"Неизвестный набор")+
      " · "+walls+" плиток обрыва · "+rampTiles+" плиток рамп"+
      (heightDelta?" · ΔZ "+heightDelta.map(z=>precise.format(z)).join("–"):"");
    function showRows(rows){
      details.replaceChildren(...rows.flatMap(([key,value])=>[label("dt",key),label("dd",value)]));
    }
    function listItems(rows){
      const list=document.createElement("ul");
      for(const row of rows)list.append(typeof row==="string"?label("li",row):row);
      return list;
    }
    function disclosure(title,body,open=false){
      const group=document.createElement("details");group.open=open;
      group.append(label("summary",title),body);return group;
    }
    function hideBlock(){
      document.querySelector("#cell-picker").replaceChildren();
      active?.removeAttribute("aria-pressed");
      if(selectionTiles)selectionTiles.hidden=true;
      if(selectionLabel)selectionLabel.hidden=true;
    }
    function showSector(id){
      const s=sectors.get(id);
      if(!s)return;
      hideBlock();
      inspectBy.value="sector"; sectorPicker.value=id; routePicker.value="";
      highlightRoute("");
      setLayer("sectors",true);
      const [x,y,a,b]=s.bounds, area=(a-x)*(b-y), ground=s.ground;
      for(const [key,value] of Object.entries({x,y:data.height-b,width:a-x,height:b-y}))sectorHighlight.setAttribute(key,value);
      sectorHighlight.classList.remove("atlas-hidden");
      heading.textContent="Сектор "+s.id+" · "+extent(s.bounds);
      const territory=Object.entries(s.zones);
      const mainZones=territory.slice(0,4).map(([id,count])=>(zones.get(id)?.title??id)+" · "+count+" кл.");
      const countObjects=category=>s.objects.filter(o=>o.category===category).reduce((sum,g)=>sum+g.count,0);
      const coverage=Object.entries(s.materials), weights=coverage.reduce((sum,[,n])=>sum+n,0);
      showRows([
        ["Размер и игровая зона",size(s.bounds)+" · игровая "+s.playable+" из "+area+" кл."],
        ["Отметки",countObjects("Юниты")+" юнитов · "+countObjects("Постройки")+" зданий · "+countObjects("Ресурсы")+" ресурсов"],
        ["Высота",s.elevation.map(value=>format.format(value)).join("–")],
        ["Ярусы",Object.entries(ground.tierCounts).map(([tier,n])=>tier+" ("+n+" кл.)").join(" · ")],
        ["Уступы и рампы",names(ground.landings)+" / "+names(s.ramps)],
        ["Склоны и клифы",ground.slopeCells[1]+" кл. 8–22° · "+ground.slopeCells[2]+" кл. от 22° · "+ground.slopeCells[3]+" кл. кромки"],
        ["Вода",ground.waterCells===undefined?"Нет данных":ground.waterCells+" кл."+
          (ground.unknownWaterCells?" · ещё "+ground.unknownWaterCells+" кл. в маске без уровня":"")],
      ]);
      const notes=territory.flatMap(([id])=>data.brief?.zones?.[id]?
        [(zones.get(id)?.title??id)+". "+data.brief.zones[id]]:[]);
      const roads=s.routes.map(r=>{
        const road=localRoutes.get(r.id), row=document.createElement("li"), link=label("button",r.id+" · "+road.name);
        link.className="route-link";link.type="button";link.addEventListener("click",()=>showRoute(r.id));
        row.append(link,label("small"," — "+length(r.length)+" внутри сектора · "+extent(r.bounds)));return row;
      });
      const cliffs=ground.cliffTypes?.map(cliffName);
      surface.replaceChildren(label("h3","Что находится в секторе"),
        listItems(mainZones.length?mainZones:["Участок вне размеченных зон."]),
        ...(notes.length?[disclosure("Замысел и назначение зон",listItems(notes),true)]:[]),
        ...(cliffs?.length?[disclosure("Типы и перепады обрывов",listItems(cliffs),true)]:[]),
        disclosure("Покрытия и доли",listItems(coverage.map(([id,n])=>material(id).name+" · "+format.format(100*n/weights)+"%"))),
        disclosure("Проезды через сектор ("+roads.length+")",listItems(roads.length?roads:["Оси проездов в сектор не входят."]),true));
      const groups=new Map();
      for(const group of s.objects){
        if(!groups.has(group.category))groups.set(group.category,[]);
        groups.get(group.category).push(group.id+" ×"+group.count+(group.owner!==undefined?" · игрок "+group.owner:""));
      }
      objects.replaceChildren(label("h3","Расстановка по типам"),...([...groups].map(([category,rows])=>
        disclosure(category+" ("+rows.length+" тип.)",listItems(rows),category==="Юниты"||category==="Постройки"))));
      if(!groups.size)objects.append(label("small","Внутри сектора нет центров размещённых объектов."));
    }
    function highlightRoute(id){
      const layer=document.querySelector("#layer-roads");
      if(!layer)return;
      layer.classList.toggle("has-route",Boolean(id));
      for(const route of layer.querySelectorAll("[data-route]"))route.classList.toggle("active",route.dataset.route===id);
    }
    function routeProfile(road){
      const ns="http://www.w3.org/2000/svg", svg=document.createElementNS(ns,"svg");
      svg.setAttribute("viewBox","0 0 320 112");svg.setAttribute("class","profile");
      svg.setAttribute("role","img");svg.setAttribute("aria-label","Профиль высоты вдоль проезда");
      const levels=road.profile.map(p=>p[1]), low=Math.min(...levels), high=Math.max(...levels);
      const span=Math.max(.1,high-low), path=document.createElementNS(ns,"polyline");
      const baseline=document.createElementNS(ns,"path");
      baseline.setAttribute("d","M12 12V88H308");baseline.setAttribute("fill","none");baseline.setAttribute("stroke","#4a6f5f");
      path.setAttribute("points",road.profile.map(([d,z])=>(12+296*d/Math.max(1,road.length)).toFixed(1)+","+
        (82-60*(z-low)/span).toFixed(1)).join(" "));
      path.setAttribute("fill","none");path.setAttribute("stroke","#9ae6df");path.setAttribute("stroke-width","2");
      const caption=document.createElementNS(ns,"text");
      caption.setAttribute("x","14");caption.setAttribute("y","105");caption.setAttribute("fill","#c7ddd5");caption.setAttribute("font-size","11");
      caption.textContent="0 — "+length(road.length)+" · высоты "+format.format(low)+"–"+format.format(high);
      svg.append(baseline,path,caption);return svg;
    }
    function showRoute(id){
      const road=localRoutes.get(id);
      highlightRoute(road?.id??"");
      if(!road)return;
      routePicker.value=id;
      setLayer("roads",true);
      hideBlock();sectorHighlight.classList.add("atlas-hidden"); sectorPicker.value="";
      heading.textContent=road.id+" · "+road.name;
      showRows([
        ["Старт → финиш",coords(road.points[0])+" → "+coords(road.points.at(-1))],
        ["Длина по оси",length(road.length)],
        ["Координаты оси",extent(road.bounds)+" · "+size(road.bounds)],
        ["Ширина",road.width?length(road.width):"Есть трассировка оси. Ширина не измерена."],
        ...(road.extent?[["Границы полосы по плану",extent(road.extent)+" · "+size(road.extent)]]:[]),
      ]);
      surface.replaceChildren(label("h3","Продольный профиль"),routeProfile(road),
        disclosure("Координаты оси ("+road.points.length+")",listItems(road.points.map(coords))));
      const rows=atlas.sectors.flatMap(s=>s.routes.filter(r=>r.id===id).map(r=>
        s.id+" · "+length(r.length)+" · "+extent(r.bounds)));
      objects.replaceChildren(label("h3","Через какие секторы проходит"),listItems(rows));
    }
    sectorPicker?.addEventListener("change",()=>showSector(sectorPicker.value));
    routePicker?.addEventListener("change",()=>showRoute(routePicker.value));
    inspectBy?.addEventListener("change",()=>{if(active)choose(active);});
    if(atlas){
      showRows([
        ["Секторы",atlas.sectors.length+" · сетка "+atlas.sectorStep+"×"+atlas.sectorStep],
        ["Расстановка",atlas.unitMarkers+" отметок юнитов и зданий"],
        ["Подъёмы и уступы",atlas.rampCount+" рамп · "+atlas.sites.length+" площадок выше яруса "+atlas.baseLevel+" от 9 клеток"],
        ["Кромка клифа",atlas.cliffCells+" кл."],
        ["Вода",atlas.waterCells===undefined?"Нет данных":atlas.waterCells+" кл."+
          (atlas.unknownWaterCells?" · ещё "+atlas.unknownWaterCells+" кл. в маске без уровня":"")],
      ]);
    }
    function paintTiles(c,tiles){
      tiles.replaceChildren();
      if(!c.materialTiles?.length)return;
      tiles.style.gridTemplateColumns="repeat("+c.materialTiles[0].length+",1fr)";
      const [left,bottom]=c.bounds;
      for(let y=c.materialTiles.length-1;y>=0;y--)for(const [x,id] of c.materialTiles[y].entries()){
        const item=document.createElement("span");item.style.background=material(id).color;
        item.title=(left+x)+", "+(bottom+y)+" · "+material(id).name+" · "+id; tiles.append(item);
      }
    }
    function showOnMap(c,button,primary){
      if(!selectionTiles||!selectionLabel)return;
      const visible=Boolean(c.materialTiles?.some(row=>row.some(Boolean)));
      selectionTiles.hidden=!visible;
      selectionLabel.hidden=!visible;
      if(!visible)return;
      paintTiles(c,selectionTiles);
      for(const prop of ["left","top","width","height"])selectionTiles.style[prop]=button.style[prop];
      const x=parseFloat(button.style.left), y=parseFloat(button.style.top), west=x>43;
      selectionLabel.dataset.side=west?"left":"right";
      selectionLabel.style.left=(x+(west?-.9:parseFloat(button.style.width)+.9))+"%";
      selectionLabel.style.top=Math.min(90,y)+"%";
      const layers=Object.entries(c.textureMix?.weights??{}), total=layers.reduce((sum,[,weight])=>sum+weight,0);
      const [id,weight]=layers[0]??Object.entries(c.materials)[0]??[];
      const name=id?material(id).name:"Покрытие";
      const share=total?" · "+format.format(100*weight/total)+"%":"";
      const [left,bottom,right,top]=c.bounds;
      selectionLabel.replaceChildren(label("strong",primary?.title??"Выбранный участок"),label("small",name+share),
        label("small","X "+left+"–"+right+" · Y "+bottom+"–"+top));
    }`;
