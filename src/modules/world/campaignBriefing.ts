import sharp from "sharp";
import type { ArchitectureAtlas } from "./architectureAtlas.js";
import type { architectureGrid } from "./architectureGrid.js";
import type { Survey } from "./tacticalSchemeInputs.js";

type Point = [number, number];
type Grid = ReturnType<typeof architectureGrid>;
type Frame = { left: number; top: number; w: number; h: number };
const ink = "#dcefe7",
  muted = "#abc5b9",
  dark = "#0b1915";
const palette = ["#6adbf2", "#ffba72", "#efa6d4", "#f7e889"];
const routeDashes = ["none", "12 5", "2 6", "13 4 2 4"];
const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!,
  );
const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const text = (s: string, x: number, y: number, size = 17, color = muted, bold = false) =>
  `<text x="${x}" y="${y}" font-size="${size}" fill="${color}" font-weight="${bold ? 700 : 400}">${esc(s)}</text>`;
const wrap = (s: string, n: number) =>
  (s.match(new RegExp(".{1," + n + "}(?:\\s+|$)|.{1," + n + "}", "gu")) ?? []).map((l) => l.trim());
const svg = (w: number, h: number, body: string) =>
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" font-family="Segoe UI, DejaVu Sans, sans-serif">${body}</svg>`,
  );
const xy = (p: Point) => p.map((n) => Number(n.toFixed(1))).join(", ");

export function briefingDirections(survey: Survey) {
  if (survey.directions?.length) return survey.directions.map(direction => ({
    id: direction.id, name: direction.title,
    why: direction.reason, points: direction.points, axes: [],
  }));
  const roads = Object.entries(survey.roads).filter(([, p]) =>
    p.some((q) => distance(p[0], q) > 0.01),
  );
  const result: { id: string; name: string; why: string; points: Point[]; axes: string[] }[] = [];
  const exits: Point[] = [];
  const sites = survey.features.flatMap((f) => {
    const poly = f.outline ?? [];
    const at =
      f.xy ??
      (poly.length
        ? ([
            poly.reduce((s, p) => s + p[0], 0) / poly.length,
            poly.reduce((s, p) => s + p[1], 0) / poly.length,
          ] as Point)
        : undefined);
    return at ? [{ ...f, at }] : [];
  });
  const start = sites.find((f) => f.role === "entry"),
    goal = sites.find((f) => f.role === "objective");
  const maxRange = Math.max(4, Math.min(12, Math.max(survey.width, survey.height) * 0.065));
  function endpointNames(id: string, from: Point) {
    const names = id.split(/\s*→\s*/);
    if (names.length !== 2) return [];
    return distance(survey.roads[id][0], from) < 0.02 ? names : names.reverse();
  }
  function select(at: Point, toward: boolean, why: string, range = maxRange) {
    const choice = roads
      .filter(([id]) => !result.some((r) => r.id === id))
      .map(([id, p]) => {
        const first = distance(at, p[0]),
          last = distance(at, p[p.length - 1]);
        return {
          id,
          d: Math.min(first, last),
          points: (toward ? first < last : first > last) ? [...p].reverse() : p,
        };
      })
      .filter((row) => row.d <= range)
      .sort((a, b) => a.d - b.d || a.id.localeCompare(b.id))[0];
    if (!choice) return;
    let points = choice.points;
    const axes = [choice.id];
    let names = endpointNames(choice.id, points[0]);
    if (toward && exits.length && !exits.some((p) => distance(p, points[0]) < 0.02)) {
      // Extend the terminal approach back to a known exit only along a surveyed connecting axis.
      for (const [id, road] of roads) {
        if (id === choice.id || result.some((row) => row.axes.includes(id))) continue;
        const pre = distance(road[road.length - 1], points[0]) < 0.02 ? road : [...road].reverse();
        if (
          distance(pre[pre.length - 1], points[0]) < 0.02 &&
          exits.some((p) => distance(p, pre[0]) < 0.02)
        ) {
          points = [...pre.slice(0, -1), ...points];
          axes.unshift(id);
          const prefix = endpointNames(id, pre[0]);
          if (prefix.length && prefix[1] === names[0]) names = [prefix[0], ...names];
          break;
        }
      }
    }
    if (!toward) exits.push(points[points.length - 1]);
    result.push({
      id: choice.id,
      name: names.length ? names.join(" → ") : choice.id,
      why,
      points,
      axes,
    });
  }
  if (start) {
    select(start.at, false, "Выход со старта · " + start.title);
    const firstExit = result[0]?.points[0];
    if (firstExit) select(firstExit, false, "Второй выход со старта · " + start.title, 1);
  }
  for (const site of sites.filter((f) => f.role === "base")) {
    if (result.length >= (goal ? 3 : 4)) break;
    select(site.at, true, "Подход к базе · " + site.title);
  }
  if (goal) {
    const why = "Подход к цели · " + goal.title;
    const existing = result.find(
      (row) => distance(row.points[row.points.length - 1], goal.at) <= 1,
    );
    if (existing) existing.why += " / " + why;
    else select(goal.at, true, why);
  }
  if (!result.length)
    for (const [id, points] of roads.slice(0, 4))
      result.push({ id, name: id, points, why: "Ось из плана местности", axes: [id] });
  return result;
}

const focusColors = { approach: "#79dbf6", advance: "#ffcb81", service: "#c5a6fa", attack: "#ff8e86" };
const stopColors = { approach: focusColors.approach, base: "#91e1b4", assault: focusColors.advance,
  exit: "#f6e1ab", bonus: focusColors.service };

function renderFocusedConcept(focus: NonNullable<Survey["firstLook"]>, survey: Survey, chart: Buffer, frame: Frame) {
  const x = (n: number) => frame.left + n / survey.width * frame.w;
  const y = (n: number) => frame.top + (1 - n / survey.height) * frame.h;
  const project = ([a, b]: Point) => [x(a), y(b)].join(",");
  const footprints = focus.stops.flatMap(({ kind, outline }) => outline
    ? [`<polygon points="${outline.map(project).join(" ")}" fill="${stopColors[kind]}"
        fill-opacity=".08" stroke="#12201b" stroke-width="5" stroke-linejoin="round"/>
        <polygon points="${outline.map(project).join(" ")}" fill="none" stroke="${stopColors[kind]}"
        stroke-opacity=".85" stroke-width="1.8" stroke-linejoin="round"/>`] : []).join("");
  const paths = [...focus.routes].sort((a,b) => Number(b.kind === "service") - Number(a.kind === "service")).map(route => {
    const color = focusColors[route.kind];
    const coordinates = route.points.map(project).join(" ");
    const dash = route.kind === "service" || route.uncertain ? ' stroke-dasharray="14 8"' : "";
    let arrow = "";
    if (route.kind === "attack") {
      const points = route.points.map(([u, v]) => ({x: x(u), y: y(v)}));
      const leg = points.slice(1).map((end, i) => ({
        start: points[i], end, length: Math.hypot(end.x - points[i].x, end.y - points[i].y),
      })).sort((a, b) => b.length - a.length)[0];
      if (leg && leg.length > 0) {
        const {start, end} = leg;
        const mid = [(start.x + end.x) / 2, (start.y + end.y) / 2];
        arrow = '<path d="M' + start.x + ',' + start.y + 'L' + mid.join(",") + '" fill="none" stroke="' +
          color + '" stroke-width="2" marker-end="url(#counterattack)"/>';
      }
    }
    const width = route.kind === "advance" ? 6 : 4;
    return '<polyline points="' + coordinates + '" fill="none" stroke="#091411" stroke-width="' + (width+5) +
      '" stroke-linecap="round" stroke-linejoin="round"/><polyline points="' + coordinates + '" fill="none" stroke="' +
      color + '" stroke-width="' + width + '" stroke-linecap="round" stroke-linejoin="round"' + dash + '/>' + arrow;
  }).join("");
  const sideX = 1082;
  let row = 247, assault = 0, approach = 0, bonus = 0;
  let list = text("ПОРЯДОК ОПЕРАЦИИ", sideX, 218, 16, "#9cd5bf", true);
  const markers = focus.stops.map(stop => {
    const color = stopColors[stop.kind];
    const id = stop.kind === "assault" ? String(++assault) : stop.kind === "base" ? "Б" :
      stop.kind === "exit" ? "Э" : stop.kind === "bonus" ? "Б" + (++bonus) : "А" + (++approach);
    const at = project(stop.at), square = stop.kind !== "assault";
    const badge = stop.kind === "bonus" ? '<path d="M0 -25L25 0L0 25L-25 0Z"' :
      square ? '<rect x="-18" y="-18" width="36" height="36" rx="5"' : '<circle r="19"';
    const stamp = badge + ' fill="#101e1c" stroke="' + color + '" stroke-width="2.7"/>' +
      '<text y="7" text-anchor="middle" fill="#ffffff" font-size="21" font-weight="700">' + id + '</text>';
    list += '<g transform="translate(' + (sideX+18) + ' ' + row + ')">' + stamp + '</g>';
    const lines = wrap(stop.title, 28);
    list += lines.map((name,i) => text(name, sideX+50, row+5+i*22, 20, ink, true)).join("");
    row += lines.length > 1 ? 55 : 45;
    return '<g transform="translate(' + at.replace(",", " ") + ')">' + stamp + '</g>';
  }).join("");
  const keyRows = [
    ["approach", "Подход к началу операции"],
    ["advance", focus.routes.some(route => route.kind === "advance" && route.uncertain) ? "Маршрут восстановлен по точкам" : "Основной маршрут"],
    ...(focus.routes.some(route => route.kind === "service") ?
      [["service", bonus ? "Путь к дополнительной цели" : "Служебный путь"]] : []),
    ...(focus.routes.some(route => route.kind === "attack") ? [["attack", "Подход вражеского резерва"]] : []),
  ] as const;
  row += 20;
  for (const [kind,label] of keyRows) {
    const color = focusColors[kind as keyof typeof focusColors];
    list += '<path d="M' + sideX + ' ' + (row-5) + 'h26" stroke="' + color + '" stroke-width="4"/>' +
      text(label, sideX+36, row, 17, color);
    row += 32;
  }
  for (const [code, color, label] of [
    [1, "#7da741", "Затопленная местность"],
    [2, "#5b9c9b", "Вода без подтверждённого уровня"],
  ] as const) {
    if (!survey.waterCells?.some(cells => cells.includes(code))) continue;
    list += '<rect x="' + sideX + '" y="' + (row - 13) + '" width="26" height="12" rx="2" fill="' + color + '"/>' +
      text(label, sideX+36, row, 17);
    row += 32;
  }
  if (focus.serviceNote) {
    const noteLines = wrap(focus.serviceNote, 34);
    list += noteLines.map((line,i) => text(line, sideX, row+12+i*24, 17)).join("");
    row += 24 * noteLines.length + 18;
  }
  if (survey.playable) {
    list += '<path d="M' + sideX + ' ' + (row-5) + 'h26" stroke="#94c9b0" stroke-width="2" stroke-dasharray="6 5"/>' +
      text("Граница игровой зоны", sideX+36, row, 17, "#b0d7c3");
  }
  const arrow = '<defs><marker id="counterattack" viewBox="0 0 10 8" refX="8" refY="4" ' +
    'markerUnits="userSpaceOnUse" markerWidth="18" markerHeight="14" orient="auto">' +
    '<path d="M0 0L10 4L0 8L2 4Z" fill="' + focusColors.attack + '" stroke="#0a1613"/></marker></defs>';
  return sharp(chart).composite([{ input: svg(1512, 1196, arrow + footprints + paths + markers + list), top: 0, left: 0 }]).png().toBuffer();
}

export async function renderMissionConcept(survey: Survey, chart: Buffer, frame: Frame) {
  if (survey.firstLook) return renderFocusedConcept(survey.firstLook, survey, chart, frame);
  const lines = briefingDirections(survey);
  const x = (n: number) => frame.left + (n / survey.width) * frame.w;
  const y = (n: number) => frame.top + (1 - n / survey.height) * frame.h;
  let marks = "",
    cards = "",
    cy = 0;
  const chips: { x: number; y: number }[] = [];
  for (const f of survey.features.filter(f => f.role === "entry" || f.role === "objective")) {
    const goal = f.role === "objective";
    const color = goal ? "#ffe61a" : "#7bd9f2";
    if (f.outline?.length) marks += `<polygon points="${f.outline.map(p => x(p[0])+","+y(p[1])).join(" ")}" fill="none" stroke="${color}" stroke-width="2.4" stroke-dasharray="${goal ? "8 3" : "3 4"}"/>`;
    const at = f.xy ?? f.outline?.[0];
    if (!at) continue;
    const px=x(at[0]), py=y(at[1]), w=goal ? 61 : 75;
    const lx=Math.max(frame.left,Math.min(frame.left+frame.w-w,px-w-15));
    const ly=Math.max(frame.top+25,Math.min(frame.top+frame.h-4,py-29));
    marks += `<path d="M${px} ${py}L${lx+w-4} ${ly-8}" stroke="${color}" stroke-width="2"/><rect x="${lx}" y="${ly-22}" width="${w}" height="28" rx="4" fill="${dark}" stroke="${color}"/>` + text(goal ? "ЦЕЛЬ" : "СТАРТ",lx+8,ly-2,16,color,true);
    chips.push({x:lx+w/2,y:ly-8});
  }
  const caches =
    survey.zones?.filter((zone) =>
      /^(?:район лома|salvage (?:site|area)|scrap (?:site|area))\s*\d+$/i.test(zone.title),
    ) ?? [];
  for (const cache of caches) {
    const id = "Л" + cache.title.match(/\d+$/)![0],
      px = x(cache.xy[0]),
      py = y(cache.xy[1]);
    marks +=
      `<rect x="${px + 8}" y="${py - 20}" width="${id.length * 11 + 4}" height="22" rx="4" fill="${dark}" stroke="#8acbaa"/>` +
      text(id, px + 12, py - 4, 14, "#a4e0bb", true);
  }
  for (const [i, row] of lines.entries()) {
    const color = palette[i],
      id = "А" + (i + 1),
      path = row.points.map((p) => x(p[0]) + "," + y(p[1])).join(" ");
    const a = row.points[0],
      b = row.points[row.points.length - 1];
    const labelAt = [
      [19, -18],
      [-23, -18],
      [20, 20],
      [-23, 20],
      [0, -40],
    ]
      .map(([dx, dy]) => ({
        x: Math.max(frame.left + 17, Math.min(frame.left + frame.w - 17, x(b[0]) + dx)),
        y: Math.max(frame.top + 17, Math.min(frame.top + frame.h - 17, y(b[1]) + dy)),
      }))
      .find((pos) => chips.every((p) => Math.hypot(p.x - pos.x, p.y - pos.y) > 29));
    marks += `<defs><marker id="arrow${i}" viewBox="0 0 10 8" refX="9" refY="4" markerUnits="userSpaceOnUse" markerWidth="16" markerHeight="13" orient="auto"><path d="M0 0L10 4L0 8L2 4Z" fill="${color}" stroke="#0a1613"/></marker></defs>
      <polyline points="${path}" fill="none" stroke="#07130e" stroke-width="8" stroke-linejoin="round"/>
      <polyline points="${path}" fill="none" stroke="${color}" stroke-width="3.5" stroke-dasharray="${routeDashes[i]}" stroke-linecap="round" stroke-linejoin="round" marker-end="url(#arrow${i})"/>
      <circle cx="${x(a[0])}" cy="${y(a[1])}" r="5" fill="${color}" stroke="#0b1814" stroke-width="2"/>`;
    if (labelAt) {
      chips.push(labelAt);
      marks +=
        `<path d="M${x(b[0])} ${y(b[1])}L${labelAt.x} ${labelAt.y}" stroke="${color}"/><circle cx="${labelAt.x}" cy="${labelAt.y}" r="13" fill="${dark}" stroke="${color}" stroke-width="2"/>` +
        text(id, labelAt.x - 9, labelAt.y + 5, 13, color, true);
    }
    const col = i % 2 ? 776 : 48,
      top = Math.floor(i / 2) * 138;
    const names = wrap(row.name, 56).slice(0, 2);
    const reasons = wrap(row.why, 70).slice(0, 3);
    cards +=
      text(id, col, top + 22, 21, color, true) +
      `<path d="M${col} ${top+33}h35" stroke="${color}" stroke-width="3.5" stroke-linecap="round" stroke-dasharray="${routeDashes[i]}"/>` +
      names.map((s, k) => text(s, col + 44, top + 22 + k * 21, 18, ink, true)).join("") +
      reasons.map((s, k) => text(s, col + 44, top + 24 + names.length * 21 + k * 19, 16)).join("") +
      text(
        xy(a) + " → " + xy(b),
        col + 44,
        top + 26 + names.length * 21 + reasons.length * 19,
        14,
        "#9fbaad",
      );
    cy = Math.max(cy, top + 46 + names.length * 21 + reasons.length * 19);
  }
  const narrative = [survey.brief?.goal, ...(survey.brief?.stages ?? [])].flatMap((s, i) =>
    s ? wrap((i ? i + ". " : "") + s, 116).map((l) => ({ l, i })) : [],
  );
  const footer = 73 + cy + narrative.length * 28;
  const footerSvg = svg(
    1512,
    footer,
    `<rect width="100%" height="100%" fill="${dark}"/><path d="M48 4H1464" stroke="#365246"/>` +
      text(
        "Направления по осям проездов · координаты SC2" +
          (caches.length ? "     Л — районы лома" : ""),
        48,
        30,
        17,
      ) +
      `<g transform="translate(0 50)">${cards}</g>` +
      narrative
        .map(({ l, i }, j) => text(l, 48, cy + 70 + j * 28, i ? 17 : 21, i ? muted : ink, !i))
        .join(""),
  );
  return sharp({ create: { width: 1512, height: 1196 + footer, channels: 3, background: dark } })
    .composite([
      { input: chart, left: 0, top: 0 },
      { input: svg(1512, 1196, marks), left: 0, top: 0 },
      { input: footerSvg, left: 0, top: 1196 },
    ])
    .png()
    .toBuffer();
}

export function districtData(grid: Grid, atlas: ArchitectureAtlas["data"]) {
  return atlas.sectors.map((s) => {
    const pairs = Object.entries(s.materials).sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
    );
    const total = pairs.reduce((sum, [, n]) => sum + n, 0);
    const materials = pairs.slice(0, 2).map(([id, n]) => ({
      id,
      share: n / total,
      name: grid.materialLegend[id]?.name ?? id,
      code: grid.materialLegend[id]?.code ?? id,
      color: grid.materialLegend[id]?.color ?? "#96b0a7",
    }));
    const owners = new Map<number | undefined, number>();
    let units = 0,
      buildings = 0,
      resources = 0;
    for (const obj of s.objects) {
      if (obj.category === "Ресурсы") resources += obj.count;
      if (obj.category !== "Юниты" && obj.category !== "Постройки") continue;
      if (obj.category === "Юниты") units += obj.count;
      else buildings += obj.count;
      owners.set(obj.owner, (owners.get(obj.owner) ?? 0) + obj.count);
    }
    const forces = [...owners]
      .sort((a, b) => b[1] - a[1] || (a[0] ?? 17) - (b[0] ?? 17))
      .map(([owner, count]) => ({
        owner,
        count,
        color: atlas.owners.find((o) => o.owner === owner)?.color ?? "#d9e8dd",
      }));
    const zone = Object.keys(s.zones)[0];
    return {
      id: s.id,
      bounds: s.bounds,
      playable: s.playable,
      materials,
      forces,
      units,
      buildings,
      resources,
      zone: atlas.zones.find((z) => z.id === zone)?.title ?? zone ?? "",
    };
  });
}
type Districts = ReturnType<typeof districtData>;

export async function renderDistricts(
  survey: Survey,
  atlas: ArchitectureAtlas["data"],
  districts: Districts,
  base: Buffer,
  frame: Frame,
  water: string,
  mode: "materials" | "forces",
) {
  const x = (v: number) => frame.left + (v / survey.width) * frame.w,
    y = (v: number) => frame.top + (1 - v / survey.height) * frame.h;
  const scale = frame.w / survey.width;
  const material = mode === "materials";
  const bg = `<image x="${frame.left}" y="${frame.top}" width="${frame.w}" height="${frame.h}" preserveAspectRatio="none" href="data:image/png;base64,${base.toString("base64")}"/>`;
  let map = bg;
  for (const s of districts) {
    const [l, b, r, t] = s.bounds,
      w = (r - l) * scale,
      h = (t - b) * scale,
      cx = x((l + r) / 2),
      cy = y((t + b) / 2);
    map += `<rect x="${x(l)}" y="${y(t)}" width="${w}" height="${h}" fill="none" stroke="#82978c" stroke-opacity=".4"/>`;
    if (material && s.materials.length) {
      const [first, second] = s.materials;
      map += `<rect x="${x(l) + 1}" y="${y(t) + 1}" width="${Math.max(0, w - 2)}" height="${Math.max(0, h - 2)}" fill="${first.color}" opacity=".57"/>`;
      if (second) {
        const bandTop = y(b) - h * second.share;
        map += `<rect x="${x(l) + 1}" y="${bandTop}" width="${Math.max(0, w - 2)}" height="${h * second.share}" fill="${second.color}" opacity=".82"/>
          <path d="M${x(l)+1} ${bandTop}h${Math.max(0,w-2)}" stroke="${dark}" stroke-width="1.5"/>`;
      }
      if (w >= 45 && h >= 38) {
        const code = first.code + (second ? " / " + second.code : "");
        map += `<text x="${cx}" y="${cy+6}" text-anchor="middle" fill="#ffffff" stroke="${dark}" stroke-width="3.2" stroke-linejoin="round" paint-order="stroke" font-size="14" font-weight="700">${esc(code)}</text>`;
      }
    }
    if (!material && s.forces.length) {
      const radius = Math.min(w * 0.28, h * 0.28, 4 + Math.sqrt(s.units + s.buildings) * 3);
      let offset = 0;
      for (const force of s.forces) {
        const len = 2 * Math.PI * radius,
          share = force.count / (s.units + s.buildings);
        map += `<circle cx="${cx}" cy="${cy}" r="${radius}" fill="none" stroke="${force.color}" stroke-width="6" stroke-dasharray="${share * len} ${len}" stroke-dashoffset="${-offset * len}" transform="rotate(-90 ${cx} ${cy})"/>`;
        offset += share;
      }
      if (radius >= 10)
        map += `<circle cx="${cx}" cy="${cy}" r="${radius - 3}" fill="#101c18"/><text x="${cx}" y="${cy + 5}" text-anchor="middle" fill="${ink}" font-size="15" font-weight="700">${s.units + s.buildings}</text>`;
    }
    map += text(s.id, x(l) + 5, y(t) + 17, 13, ink, true);
  }
  const keyMaterial = [
    ...new Map(districts.flatMap((s) => s.materials.map((m) => [m.id, m] as const))).values(),
  ];
  const tiles = material
    ? keyMaterial.sort((a,b)=>a.code.localeCompare(b.code, "ru", {numeric:true})).map((m) => [m.code+" · "+m.name, m.color])
    : atlas.owners.map((o) => ["Игрок " + (o.owner ?? "?") + " · " + o.count, o.color]);
  const ranks = districts
    .filter((s) => (material ? s.materials.length : s.forces.length))
    .sort((a, b) =>
      material
        ? b.playable - a.playable || (b.materials[1]?.share ?? 0) - (a.materials[1]?.share ?? 0)
        : b.units + b.buildings - a.units - a.buildings,
    )
    .slice(0, 6);
  let dy = 184,
    side = text(material ? "Покрытия секторов" : "Силы по владельцам", 1056, 149, 25, ink, true);
  for (const [name, color] of tiles) {
    side +=
      `<rect x="1057" y="${dy - 13}" width="14" height="14" fill="${color}"/>` +
      text(name, 1084, dy, 17);
    dy += 25;
  }
  dy += 38;
  side += text(
    material ? "Участки со смешанным покрытием" : "Крупные скопления",
    1056,
    dy,
    21,
    ink,
    true,
  );
  dy += 32;
  for (const row of ranks) {
    side += text(row.id + "  " + row.zone.slice(0, 36), 1056, dy, 17, ink, true);
    dy += 23;
    const note = material
      ? row.materials.map((m) => m.name + " " + Math.round(m.share * 100) + "%").join(" · ")
      : `Юниты ${row.units} · постройки ${row.buildings} · ресурсы ${row.resources}`;
    for (const l of wrap(note, 45)) {
      side += text(l, 1056, dy, 15);
      dy += 19;
    }
    dy += 15;
  }
  const note = material
    ? "Заливка — ведущее покрытие сектора. Нижняя полоса показывает долю второго материала."
    : "Размер кольца — число размещённых юнитов и построек. Цветовые доли — владельцы. Волны сценария учитываются отдельно.";
  const title = material ? "Покрытие районов" : "Расстановка сил";
  return sharp(
    svg(
      1512,
      1196,
      `<rect width="100%" height="100%" fill="${dark}"/>` +
        text("ПРИБЛИЖЕНИЕ 2   /   " + title.toUpperCase(), 48, 42, 18, "#90c2ab") +
        text(survey.name, 46, 87, 42, ink, true) +
        map +
        `<g transform="translate(${frame.left} ${frame.top}) scale(${scale})" opacity=".34" pointer-events="none">${material ? "" : water}</g>` +
        side +
        text(note, 48, 1145, 18) +
        text("Сектор 25×25 · север сверху · " + survey.width + " × " + survey.height, 48, 1177, 15),
    ),
  )
    .png()
    .toBuffer();
}
