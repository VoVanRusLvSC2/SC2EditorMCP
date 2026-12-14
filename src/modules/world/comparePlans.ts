import { comparePlansInput } from "./comparePlansInputs.js";
export { comparePlansInput } from "./comparePlansInputs.js";
import fs from "node:fs/promises";
import { compareGeography, geographyOverlays } from "./geographyComparison.js";
import path from "node:path";
import sharp from "sharp";
import { z } from "zod";
import type { Workspace } from "../../core/workspace.js";
import { renderTacticalSurvey, parseTacticalSurvey, surveyMaterialIds, type Survey } from "./tacticalScheme.js";
import { renderTriggerScheme } from "./triggerSchemeWorkspace.js";
import { missionFieldChecklist } from "./missionFieldChecklist.js";
import { architectureMaterialLegend } from "./architectureSurface.js";
import { areaDistance } from "../../core/geometry.js";
import { measureBaseScale } from "./baseScale.js";
import { surveyWorldArchive } from "./archiveSurvey.js";
import { objectCategory } from "./architectureGrid.js";
import { inspectNativeFrame, nativeFramePair } from "./nativeComparison.js";
type Side = z.output<typeof comparePlansInput>["candidate"];
const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );
const specs = [
  [1, "concept", "Замысел миссии", "Цель, ключевые места и направления движения"],
  [2, "layout", "Планировка зон", "Проезды, дворы, вода и рампы"],
  [2, "districtMaterials", "Покрытие районов", "Два ведущих материала в каждом секторе"],
  [2, "districtForces", "Расстановка сил", "Концентрация юнитов и построек по владельцам"],
  [3, "materials", "Текстуры по клеткам", "Основные покрытия и доли масок"],
  [3, "relief", "Рельеф и проезды", "Ярусы, уклоны, контуры и оси движения"],
  [3, "units", "Юниты и здания", "Отдельные размещения и принадлежность"],
  [3, "movement", "Движение и ограничения", "Проезды, ресурсы, блокеры и объекты поверхности"],
  [3, "anchors", "Точки, регионы и камеры", "Геометрия сохранённых объектов и их ID"],
  [3, "events", "Сценарные события", "Условия, связи с объектами и действия"],
] as const;

async function loadSurvey(workspace: Workspace, input: Side) {
  const surveyPath = input.survey ?? ("archive" in input ? (await surveyWorldArchive(workspace, input)).survey : undefined);
  if (!surveyPath) throw Error("WORLD_TACTICAL_SURVEY_REQUIRED");
  const file = workspace.resolveUserPath(surveyPath);
  if ((await fs.stat(file)).size > 8 * 1024 * 1024) throw Error("WORLD_TACTICAL_SURVEY_TOO_LARGE");
  const source = await fs.readFile(file);
  const survey = parseTacticalSurvey(source);
  return {file,source,survey,surveyPath};
}

function materialShares(survey: Awaited<ReturnType<typeof loadSurvey>>["survey"]) {
  const weights = new Map<string, number>();
  for (const block of survey.textureBlocks ?? [])
    for (const [id, weight] of Object.entries(block.weights))
      weights.set(id, (weights.get(id) ?? 0) + weight);
  const total = [...weights.values()].reduce((sum, weight) => sum + weight, 0);
  return total ? new Map([...weights].map(([id, weight]) => [id, 100 * weight / total])) : undefined;
}

type ConcentrationSurvey = Pick<Survey, "placements" | "firstLook" | "materialCells">;

function materialsInYard(outline: [number, number][], cells: NonNullable<Survey["materialCells"]>) {
  const points = outline.map(([x, y]) => ({ x, y }));
  const bounds = { minX: Math.floor(Math.min(...points.map(p => p.x))), maxX: Math.ceil(Math.max(...points.map(p => p.x))),
    minY: Math.floor(Math.min(...points.map(p => p.y))), maxY: Math.ceil(Math.max(...points.map(p => p.y))) };
  const weights = new Map<string, number>();
  const polygon = { type: "polygon" as const, points };
  let samples = 0;
  for (let y = bounds.minY; y < bounds.maxY; y++) for (let x = bounds.minX; x < bounds.maxX; x++) {
    const material = cells[y]?.[x];
    if (!material || areaDistance(polygon, { x: x + .5, y: y + .5 }) < 0) continue;
    weights.set(material, (weights.get(material) ?? 0) + 1);
    samples++;
  }
  return [...weights].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([id, count]) => ({ id, percent: Math.round(1000 * count / samples) / 10 }));
}

export function measureCampaignStops(survey: ConcentrationSurvey) {
  const tenth = (n: number) => Math.round(n * 10) / 10;
  const units = survey.placements.filter(unit => unit.kind === "Unit" && (unit.owner ?? 0) > 0);
  const radii = [6, 10, 15, 20];
  const stops = survey.firstLook?.stops ?? [];
  const bases = stops.filter(stop => stop.kind === "base");
  const assaults = stops.filter(stop => stop.kind === "assault");
  return [bases, assaults].map((group, role) => group.map(({ title, at, outline, outlineEvidence }, index) => {
    const previous = role === 1 ? group[index - 1]?.at : undefined;
    const scale = outline && measureBaseScale(outline.map(([x, y]) => ({ x, y })), { x: at[0], y: at[1] }, units);
    const ownerCounts = new Map<number, number>();
    const inventory = { buildings: 0, workers: 0, mobile: 0, resources: 0, other: 0 };
    for (const item of survey.placements) {
      if (item.kind !== "Unit" || Math.hypot(item.x - at[0], item.y - at[1]) > 20) continue;
      const category = objectCategory(item);
      if (category === "Ресурсы") inventory.resources++;
      else if (!item.owner || category === "Служебные") inventory.other++;
      else {
        ownerCounts.set(item.owner, (ownerCounts.get(item.owner) ?? 0) + 1);
        if (category === "Постройки") inventory.buildings++;
        else if (/^(SCV|Probe|Drone)$/i.test(item.id)) inventory.workers++;
        else inventory.mobile++;
      }
    }
    const owner = [...ownerCounts].sort(([a, x], [b, y]) => y - x || a - b)[0]?.[0];
    const owned = units.filter(unit => unit.owner === owner);
    return {
      title, at, inventory, owner, ownerCounts: Object.fromEntries(ownerCounts),
      garrison: owner && radii.map(radius =>
        owned.filter(unit => Math.hypot(unit.x - at[0], unit.y - at[1]) <= radius).length),
      counts: radii.map(radius => units.filter(unit =>
        Math.hypot(unit.x - at[0], unit.y - at[1]) <= radius).length),
      ...(previous && { fromPreviousAssault: tenth(Math.hypot(at[0] - previous[0], at[1] - previous[1])) }),
      ...(outline && scale && { footprint: { evidence: outlineEvidence,
        width: scale.width, height: scale.height, area: scale.area, unitsInside: scale.unitsInside,
        ...(survey.materialCells && { materials: materialsInYard(outline, survey.materialCells) }),
      } }),
    };
  }));
}

export function encounterConcentrations(left: ConcentrationSurvey, right: ConcentrationSurvey) {
  const [reference, candidate] = [measureCampaignStops(left), measureCampaignStops(right)];
  return reference.flatMap((group, role) => {
    if (group.length !== candidate[role].length) return [];
    return group.map((ref, i) => ({ role: role === 0 ? "base" : "assault", index: i + 1,
      reference: ref, candidate: candidate[role][i] }));
  });
}

async function analyze(workspace: Workspace, input: Side, target: string,
  {file,source,survey,surveyPath}: Awaited<ReturnType<typeof loadSurvey>>, comparisonIds: string[]) {
  const t = await renderTacticalSurvey(workspace, source, false, "architecture", comparisonIds);
  const trigger = await renderTriggerScheme(workspace, { ...input, survey: surveyPath });
  if (("archive" in input && survey.source.sha256 !== trigger.archiveSha256) || !(await fs.readFile(file)).equals(source))
    throw Error("WORLD_COMPARE_INPUT_CHANGED");
  const read = async (name: string) =>
    JSON.parse(await fs.readFile(workspace.resolveUserPath(name), "utf8"));
  const atlas = await read(t.atlas!);
  const script = await read(trigger.data);
  const docs: Record<string, string> = {
    "Cells.html": t.gridPreview!,
    "Cells.json": t.grid!,
    "Atlas.json": t.atlas!,
    "Briefing.json": t.briefing!,
    "Survey.json": surveyPath,
    "Scenes.html": trigger.scenes,
    "Triggers.json": trigger.data,
    "Inventory.png": trigger.inventory,
  };
  await fs.mkdir(target);
  await Promise.all(
    Object.entries(docs).map(([out, src]) =>
      out === "Survey.json"
        ? fs.writeFile(path.join(target, out), source)
        : fs.copyFile(workspace.resolveUserPath(src), path.join(target, out)),
    ),
  );
  const pics = {
    concept: t.conceptPreview,
    layout: t.layoutPreview,
    districtMaterials: t.districtMaterials,
    districtForces: t.districtForces,
    materials: t.materialsPreview,
    relief: t.reliefPreview,
    units: t.sectorPreview,
    movement: trigger.field,
    anchors: trigger.anchors,
    events: trigger.preview,
  };
  const n = (kind: string) => survey.placements.filter((p) => p.kind === kind).length;
  const planned = "planId" in input;
  const playable = survey.playable;
  const exteriorCliffs = playable && survey.cliffTiles?.filter(({ x, y, flags }) =>
    !(flags & 2) && (x + 1 < playable.left || x + 1 >= playable.right ||
      y + 1 < playable.bottom || y + 1 >= playable.top)).length;
  return {
    pics,
    name: survey.name,
    ...(planned ? { planId: input.planId } : { archiveSha256: trigger.archiveSha256 }),
    goal: survey.brief?.goal,
    evidence: survey.source.evidence,
    metrics: {
      size: survey.width + " × " + survey.height,
      roads: Object.keys(survey.roads).length,
      ramps: atlas.rampCount,
      highSites: atlas.sites.length,
      cliffCells: atlas.cliffCells,
      cliffComponents: atlas.cliffComponents.length,
      biggestCliffComponent: atlas.cliffComponents[0] ?? 0,
      exteriorCliffs: exteriorCliffs ?? null,
      waterCells: atlas.waterCells ?? null,
      waterComponents: atlas.waterComponents?.length ?? null,
      unknownWaterCells: atlas.unknownWaterCells ?? null,
      waterShare:
        atlas.waterCells === undefined
          ? null
          : Number(((100 * atlas.waterCells) / (survey.width * survey.height)).toFixed(1)),
      materialCount: surveyMaterialIds(survey).length,
      units: n("Unit"),
      doodads: n("Doodad"),
      terrainObjects: n("TerrainObject"),
      points: planned ? null : trigger.counts.point,
      regions: planned ? null : trigger.counts.region,
      cameras: planned ? null : trigger.counts.camera,
      documented: script.events.filter((e: { source: string[] }) => e.source.length > 0).length,
      planned: script.events.filter((e: { source: string[] }) => !e.source.length).length,
    },
    owners: atlas.owners as { owner?: number; count: number }[],
  };
}

async function pair(
  left: string | Buffer | undefined,
  right: string | Buffer | undefined,
  file: string,
  title: string,
  subtitle: string,
  names: string[],
) {
  const missing = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="600"><rect width="100%" height="100%" fill="#11201a"/><text x="50" y="115" font-family="Segoe UI" font-size="32" fill="#c6d6c9">Нет исходного слоя</text></svg>',
  );
  const images = await Promise.all(
    [left, right].map(async (p) => {
      const src = p ?? missing;
      const { width, height } = await sharp(src).metadata();
      return { input: src, width: width!, height: height! };
    }),
  );
  const gap = 20,
    w = Math.max(...images.map((row) => row.width)),
    h = Math.max(...images.map((row) => row.height)),
    head = 120;
  const header =
    Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w * 2 + gap}" height="${head}" font-family="Segoe UI, sans-serif">
    <text x="38" y="47" fill="#deeee4" font-size="37" font-weight="700">${esc(title)}</text><text x="39" y="76" font-size="19" fill="#adcabd">${esc(subtitle)}</text>
    <text x="39" y="109" fill="#85b29e" font-size="16">ОРИГИНАЛ · ${esc(names[0])}</text><text x="${w + gap + 39}" y="109" fill="#85b29e" font-size="16">НАША КАРТА · ${esc(names[1])}</text></svg>`);
  await sharp({
    create: { width: w * 2 + gap, height: h + head, channels: 3, background: "#0b1915" },
  })
    .composite([
      { input: header, left: 0, top: 0 },
      ...images.map((p, i) => ({
        input: p.input,
        left: i * (w + gap) + Math.floor((w - p.width) / 2),
        top: head,
      })),
    ])
    .png()
    .toFile(file);
}

export async function compareWorldPlans(
  workspace: Workspace,
  input: z.output<typeof comparePlansInput>,
) {
  const home = workspace.resolveUserPath(".sc2mcp-output/plan-comparisons");
  await fs.mkdir(home, { recursive: true });
  const dir = await fs.mkdtemp(path.join(home, "comparison-"));
  const [left,right] = await Promise.all([loadSurvey(workspace,input.reference),loadSurvey(workspace,input.candidate)]);
  const comparisonIds = [...new Set([...surveyMaterialIds(left.survey),...surveyMaterialIds(right.survey)])];
  const reference = await analyze(workspace, input.reference, path.join(dir, "reference"),left,comparisonIds);
  const candidate = await analyze(workspace, input.candidate, path.join(dir, "candidate"),right,comparisonIds);
  const sides = [reference, candidate];
  const geography = compareGeography(left.survey,right.survey);
  const pose = geography.selected;
  const overlays = geographyOverlays(left.survey,right.survey,pose.op)
    .filter(p=>pose.masks[p.layer]!==null);
  for (const {layer,data,size} of overlays)
    await sharp(data,{raw:{width:size,height:size,channels:3}}).png().toFile(path.join(dir,"Mask-"+layer+".png"));
  const areaPercent = (v:number|null) => v===null ? "—" : (100*v).toFixed(2)+"%";
  const spatial = [
    ["Пропорции после приведения масштаба",pose.masks.extent],
    ["Возвышенности",pose.masks.raised],
    ["Впадины",pose.masks.lowered],
    ["Уступы",pose.masks.cliff],
    ["Вода",pose.masks.water],
    ["Суша",pose.masks.land],
  ] as const;
  const nativeFrames=await compareNativeFrames(workspace,input,dir,left,right,sides);
  const encounters = encounterConcentrations(left.survey, right.survey);
  const baseTargets = encounters.flatMap(({ role, index, reference, candidate }) => {
    if (!reference.footprint || !reference.garrison || !candidate.owner || candidate.owner > 15) return [];
    const distance = reference.fromPreviousAssault;
    return [{ role, index, reference: reference.title, candidate: candidate.title,
      evidence: reference.footprint.evidence ?? null,
      scaleTarget: {
        minimumArea: Math.max(1, Math.floor(.9 * reference.footprint.area)),
        minimumWidth: Math.max(1, Math.floor(.9 * reference.footprint.width)),
        minimumHeight: Math.max(1, Math.floor(.9 * reference.footprint.height)),
        ...(distance && { previousAssaultDistance: [Math.max(.1, Math.round(.85 * distance * 10) / 10),
          Math.max(.1, Math.round(1.15 * distance * 10) / 10)] }),
        garrison: { owner: candidate.owner, within6: reference.garrison[0], within10: reference.garrison[1],
          within20: reference.garrison[3] },
      } }];
  });
  const sheets: { level: number; key: string; title: string; subtitle: string; file: string }[] =
    [];
  for (const [level, key, title, subtitle] of specs) {
    const paths = sides
      .map((s) => s.pics[key])
      .map((p) => (p ? workspace.resolveUserPath(p) : undefined));
    if (!paths[0] && !paths[1]) continue;
    const file = level + "-" + key + ".png";
    await pair(
      paths[0],
      paths[1],
      path.join(dir, file),
      title,
      subtitle,
      sides.map((s) => s.name),
    );
    sheets.push({ level, key, title, subtitle, file });
  }
  const metrics = {
    size: "Размер карты",
    roads: "Оси проездов",
    ramps: "Рампы",
    highSites: "Верхние площадки от 9 клеток",
    cliffCells: "Клетки кромки уступа",
    cliffComponents: "Связанные кромки уступов",
    biggestCliffComponent: "Клеток в самой длинной кромке",
    exteriorCliffs: "Секции уступов 2×2 за игровой границей",
    waterCells: "Клетки воды",
    waterComponents: "Связанные участки подтверждённой воды",
    unknownWaterCells: "Клетки с неизвестной поверхностью воды",
    waterShare: "Вода, % всей карты",
    materialCount: "Использованные текстуры",
    units: "Размещения типа Unit¹",
    doodads: "Декор",
    terrainObjects: "Объекты поверхности",
    points: "Точки",
    regions: "Регионы",
    cameras: "Камеры",
    documented: "Сцены со ссылкой на Galaxy",
    planned: "Проектные сцены в отчёте",
  };
  const levelNames = ["Замысел миссии", "Устройство районов", "Технический атлас"];
  const candidateNote = "planId" in input.candidate
    ? "<p>Справа проект MCP. Рельеф и покрытия предварительные. Привязки к архиву появятся после сборки.</p>" : "";
  const rows = Object.entries(metrics)
    .map(
      ([k, label]) =>
        `<tr><th>${label}</th>${sides.map((s) => `<td>${s.metrics[k as keyof typeof metrics] ?? "Нет данных"}</td>`).join("")}</tr>`,
    )
    .join("");
  const names = sides.map((s) => esc(s.name));
  const legend = await architectureMaterialLegend(comparisonIds);
  const shares = [materialShares(left.survey), materialShares(right.survey)];
  const percent = new Intl.NumberFormat("ru", { maximumFractionDigits: 2 });
  const materialRows = Object.entries(legend).map(([id, material]) =>
    `<tr><th>${esc(material.name)}<br><small>${esc(id)}</small></th><td>${esc(material.type)}</td><td>${
      esc(material.use ?? "—")}</td>${shares.map(side =>
      `<td>${side ? percent.format(side.get(id) ?? 0) + " %" : "Нет масок"}</td>`).join("")}</tr>`,
  ).join("");
  const owners = [...new Set(sides.flatMap((s) => s.owners.map((o) => o.owner)))].sort(
    (a, b) => (a ?? 17) - (b ?? 17),
  );
  const ownerRows = owners
    .map(
      (id) =>
        `<tr><th>Игрок ${id ?? "?"}</th>${sides.map((s) => `<td>${s.owners.find((o) => o.owner === id)?.count ?? 0}</td>`).join("")}</tr>`,
    )
    .join("");
  const review = missionFieldChecklist
    .map(
      (g) =>
        `<details><summary>${esc(g.title)}</summary><ul>${g.rows.map((v) => `<li>${esc(v)}</li>`).join("")}</ul></details>`,
    )
    .join("");
  const concentrationRows = encounters.map(e => {
    const label = e.role === "base" ? "База игрока " + e.index : "Штурм " + e.index;
    return '<tr><th>' + label + '</th>' + [e.reference, e.candidate].map(side =>
      '<td>' + esc(side.title) + '</td><td>' + side.counts.join(' / ') + '</td>').join('') + '</tr>';
  }).join('');
  const assaultDistances = encounters.filter(e => e.role === "assault" && e.index > 1).map(e =>
    `<tr><th>${e.index - 1} → ${e.index}</th>${[e.reference, e.candidate].map(side =>
      `<td>${side.fromPreviousAssault === undefined ? "—" : percent.format(side.fromPreviousAssault)}</td>`
    ).join("")}</tr>`).join("");
  const footprintRows = encounters.filter(e => e.reference.footprint || e.candidate.footprint).map(e =>
    `<tr><th>${e.role === "assault" ? "Штурм " + e.index : "База игрока"}</th>${[e.reference, e.candidate].map(({ footprint }) =>
      footprint ? `<td>${percent.format(footprint.width)} × ${percent.format(footprint.height)} кл.<br><small>${
        percent.format(footprint.area)} кл.² · ${footprint.unitsInside} размещений внутри${footprint.evidence === "photo" ? " · контур по кадру" : footprint.evidence === "plan" ? " · контур плана" : ""}</small></td>` : "<td>—</td>"
    ).join("")}</tr>`).join("");
  const yardMaterialRows = encounters.filter(e => e.reference.footprint?.materials?.length || e.candidate.footprint?.materials?.length).map(e =>
    `<tr><th>${e.role === "assault" ? "Штурм " + e.index : "База игрока"}</th>${[e.reference, e.candidate].map(({ footprint }) =>
      `<td>${footprint?.materials?.slice(0, 3).map(({ id, percent: share }) =>
        `${esc(legend[id]?.name ?? id)} · ${percent.format(share)} %`).join("<br>") || "—"}</td>`
    ).join("")}</tr>`).join("");
  const interiors = [left.survey, right.survey].map(survey => {
    const rooms = survey.interiors ?? [];
    if (!rooms.length) return "";
    const names = new Map(survey.zones?.map(zone => [zone.id, zone.title]));
    const lines = rooms.map((room, i) =>
      '<tr><th>' + (i + 1) + '</th><td><strong>' + esc(room.title) + '</strong><br>' +
      esc(names.get(room.zone) ?? room.zone) + ' · X ' + room.at[0] + ' / Y ' + room.at[1] +
      '</td><td>' + esc(room.purpose) + '</td><td>' + (room.size ? room.size.join(' × ') + ' кл.' : '—') +
      '</td><td>' + esc(room.floor || "—") +
      '</td><td>' + (room.aisles.map(aisle => aisle.width + ' кл.').join(' / ') || "—") + '</td></tr>');
    return '<details open><summary>' + esc(survey.name) + '</summary><table><thead><tr><th>№</th><th>Место</th><th>Назначение</th><th>Размер по X и Y</th><th>Покрытие</th><th>Ширина внутренних проходов</th></tr></thead><tbody>' +
      lines.join("") + '</tbody></table></details>';
  }).join("");
  const html = `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${names.join(" · ")}</title>
  <style>*{box-sizing:border-box}body{margin:0 auto;padding:32px 4vw 70px;max-width:1800px;background:#0b1713;color:#dcebe1;font:16px/1.5 'Segoe UI',sans-serif}a{color:#a1dbbf}header{border-bottom:1px solid #456454;padding-bottom:18px}h1{font-size:clamp(24px,4vw,48px);margin:0}h2{font-size:28px;margin:36px 0 12px}h3{margin:0}p{margin:4px 0 12px}nav{display:flex;flex-wrap:wrap;gap:22px;margin-top:14px}.gallery{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,520px),1fr));gap:18px}.gallery figure:only-child{grid-column:1/-1}figure{padding:10px;margin:0;background:#11201a}img{width:100%;height:auto;display:block}figcaption{padding:9px 5px}table{border-collapse:collapse;min-width:min(100%,600px)}th,td{text-align:left;padding:4px 14px;border-bottom:1px solid #314739}thead th{color:#95d1ae}.data{display:flex;flex-wrap:wrap;gap:40px}small{color:#a7beb0}</style>
  <header><h1>${names.join(" / ")}</h1><p>Слева оригинал, справа наша карта. Север сверху.</p>${candidateNote}${sides.map((s) => (s.goal ? `<p><b>${esc(s.name)}</b> · ${esc(s.goal)}</p>` : "")).join("")}
  <nav>${levelNames.map((n, i) => `<a href="#p${i + 1}">${i + 1}. ${n}</a>`).join("")}<a href="#counts">Показатели и исходные данные</a></nav></header>
  ${levelNames
    .map(
      (name, i) =>
        `<section id="p${i + 1}"><h2>${i + 1}. ${name}</h2><div class="gallery">${sheets
          .filter((s) => s.level === i + 1)
          .map(
            (s) =>
              `<figure><a href="${s.file}"><img loading="lazy" src="${s.file}" alt="${s.title}"></a><figcaption><b>${s.title}</b> · ${s.subtitle}</figcaption></figure>`,
          )
          .join("")}</div>${i === 1 && interiors ? "<h3>Части дворов</h3>" + interiors : ""}${
          i === 2 && materialRows ? `<h3>Назначение покрытий</h3><p>Доли рассчитаны по весам масок всей карты.</p>
          <table><thead><tr><th>Текстура</th><th>Тип</th><th>Где применять</th>${names.map(name =>
            `<th>${name}</th>`).join("")}</tr></thead><tbody>${materialRows}</tbody></table>` : ""}</section>`,
    )
    .join("")}
  ${nativeFrames.length ? '<h2>Кадры Galaxy Editor</h2><p><a href="Native-Review.json">Хеши кадров, условия сравнения и замеры контраста</a></p><div class="gallery">' + nativeFrames.map(frame =>
    '<figure><a href="' + frame.file + '"><img loading="lazy" src="' + frame.file + '" alt="' + esc(frame.title) +
    '"></a><figcaption><b>' + esc(frame.title) + '</b> · ' + esc(frame.purpose) + '</figcaption></figure>').join("") + '</div>' : ''}
  <h2>Пространственное сравнение рельефа</h2>
  <p>Карты совмещены по центру и длинной стороне. Из восьми ориентаций выбрано общее положение для всех слоёв.
  ${pose.mirror?"Отражение по X, затем поворот":"Поворот"} на ${pose.turnDegrees}° против часовой стрелки.</p>
  ${overlays.length ? '<p><span style="color:#ffb665;background:#182636;padding:4px 8px">Только исходная</span> <span style="color:#52cfdb;background:#182636;padding:4px 8px">Только сравниваемая</span> <span style="color:#f6f5e9;background:#182636;padding:4px 8px">Совпадение</span></p><div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(230px,100%),1fr));gap:12px">'+overlays.map(({layer})=>{
    const title=({raised:"Возвышенности",lowered:"Впадины",cliff:"Уступы",water:"Вода"} as Record<string,string>)[layer];
    return `<div><a href="Mask-${layer}.png"><img style="width:100%" loading="lazy" src="Mask-${layer}.png" alt="${title}"></a><b>${title}</b> · ${areaPercent(pose.masks[layer])}</div>`;
  }).join("")+'</div>' : ''}
  <table><thead><tr><th>Слой</th><th>Различие по площади</th></tr></thead><tbody>
  ${spatial.map(([label,value])=>`<tr><th>${label}</th><td>${areaPercent(value)}</td></tr>`).join("")}</tbody></table>
  <p>Различие равно доле несовпадающей площади в объединении двух масок. Возвышенности и впадины отсчитываются от медианы высоты каждой карты с порогом в одну единицу.
  Прочерк означает пустой или непроверенный слой. ${geography.liquidKnown?"":"Суша и вода исключены из сравнения из-за неполных данных о воде."}
  <a href="Geography.json">Все восемь ориентаций</a></p>
  <h2 id="counts">Показатели карт</h2><table><thead><tr><th>Параметр</th>${names.map((n) => `<th>${n}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table>
  <p><small>¹ В архиве сюда входят здания, ресурсы и служебные объекты. Маршруты взяты из пространственного плана. Скриптовые связи проверены по прямым ссылкам Galaxy. Срабатывание в игре требует отдельной проверки.</small></p>
  <h3>Юниты и здания на листе расстановки</h3><table><thead><tr><th>Владелец</th>${names.map((n) => `<th>${n}</th>`).join("")}</tr></thead><tbody>${ownerRows}</tbody></table>
  ${concentrationRows ? '<h3>Силы по дистанции от центра двора</h3><p>Размещения юнитов игроков и построек в радиусах 6, 10, 15 и 20 клеток. Каждый столбец включает предыдущие радиусы.</p><table><thead><tr><th>Этап</th><th>Оригинал</th><th>6 / 10 / 15 / 20</th><th>Наша карта</th><th>6 / 10 / 15 / 20</th></tr></thead><tbody>' + concentrationRows + '</tbody></table>' : ''}
  ${assaultDistances ? '<h3>Масштаб цепочки штурмов</h3><p>Расстояния между центрами последовательных штурмов по прямой, в клетках SC2.</p><table><thead><tr><th>Штурмы</th><th>Оригинал</th><th>Наша карта</th></tr></thead><tbody>' + assaultDistances + '</tbody></table>' : ''}
  ${footprintRows ? '<h3>Размеры дворов</h3><p>Габариты вдоль осей X и Y и площадь внутри контура. Подъездные дороги вынесены за контуры.</p><table><thead><tr><th>Двор</th><th>Оригинал</th><th>Наша карта</th></tr></thead><tbody>' + footprintRows + '</tbody></table>' : ''}
  ${yardMaterialRows ? '<h3>Покрытия дворов</h3><p>Три ведущих материала по доле клеток, в которых они преобладают внутри контура.</p><table><thead><tr><th>Двор</th><th>Оригинал</th><th>Наша карта</th></tr></thead><tbody>' + yardMaterialRows + '</tbody></table>' : ''}
  ${encounters.length ? '<h3>Состав в радиусе 20 клеток</h3><p>Постройки / рабочие / мобильные силы / ресурсы.</p><table><thead><tr><th>Этап</th><th>Оригинал</th><th>Наша карта</th></tr></thead><tbody>' +
    encounters.map(e => '<tr><th>' + esc(e.candidate.title) + '</th>' + [e.reference, e.candidate].map(({ inventory }) =>
      '<td>' + [inventory.buildings, inventory.workers, inventory.mobile, inventory.resources].join(' / ') + '</td>').join('') + '</tr>').join('') + '</tbody></table>' : ''}
  ${baseTargets.length ? '<p><a href="Base-Targets.json">Предлагаемые требования к масштабу и силам для планировщика</a></p>' : ''}
  <h2>Работа с координатами и ID</h2><div class="data">${sides
    .map(
      (s, i) =>
        `<div><h3>${names[i]}</h3>${[
          ["Cells.html", "Блоки 5×5"],
          ["Scenes.html", "Сцены и параметры камер"],
          ["Inventory.png", "Инвентарь по типам"],
          ["Briefing.json", "Направления и сектора"],
          ["Triggers.json", "Связи Galaxy и движение"],
          ["Atlas.json", "Измерения"],
          ["Survey.json", "Исходная схема"],
        ]
          .map(([f, t]) => `<a href="${i ? "candidate" : "reference"}/${f}">${t}</a><br>`)
          .join("")}</div>`,
    )
    .join("")}</div>
  <h2>Вопросы для разбора миссии</h2>${review}</html>`;
  const maps = sides.map((s) => ({
    name: s.name,
    ...("planId" in s ? { planId: s.planId } : { archiveSha256: s.archiveSha256 }),
    goal: s.goal,
    evidence: s.evidence,
    metrics: s.metrics,
    owners: s.owners,
  }));
  await Promise.all([
    fs.writeFile(path.join(dir, "Report.html"), html),
    ...(baseTargets.length ? [fs.writeFile(path.join(dir, "Base-Targets.json"),
      JSON.stringify({ version: 1, method: "90% footprint; ±15% center distance; dominant owner's placed forces",
        source: left.survey.source.sha256, targets: baseTargets }, null, 2))] : []),
    ...(nativeFrames.length ? [fs.writeFile(path.join(dir, "Native-Review.json"),
      JSON.stringify({ version: 1, frames: nativeFrames }, null, 2))] : []),
    fs.writeFile(
      path.join(dir, "Comparison.json"),
      JSON.stringify({ version: 1, maps, sheets, geography, geographyOverlays: overlays.map(({layer})=>"Mask-"+layer+".png"), ...(encounters.length ? { encounters } : {}),
        ...(nativeFrames.length && { nativeFrames: nativeFrames.map(({ id, title, kind, file }) => ({ id, title, kind, file })) }) }, null, 2),
    ),
  ]);
  await fs.writeFile(path.join(dir,"Geography.json"),JSON.stringify(geography,null,2));
  const root = path.relative(workspace.root, dir).replaceAll("\\", "/");
  return {
    kind: "world-plan-comparison",
    geography,
    directory: root,
    report: root + "/Report.html",
    manifest: root + "/Comparison.json",
    ...(baseTargets.length && { baseTargets: root + "/Base-Targets.json" }),
    ...(nativeFrames.length && { nativeReview: root + "/Native-Review.json" }),
    maps,
    sheets,
  };
}

async function compareNativeFrames(workspace:Workspace,input:z.output<typeof comparePlansInput>,dir:string,
 left:Awaited<ReturnType<typeof loadSurvey>>,right:Awaited<ReturnType<typeof loadSurvey>>,sides:{name:string}[]){
  const nativeFrames = [];
  if (input.nativeFrames) {
    const originalRevision = left.survey.source.sha256;
    const candidateRevision = right.survey.source.sha256;
    if ("planId" in input.candidate || !originalRevision || !candidateRevision)
      throw Error("WORLD_NATIVE_COMPARISON_REQUIRES_ARCHIVES");
    for (const { id, title, purpose, reference: original, candidate: proposed } of input.nativeFrames) {
      const [a, b] = await Promise.all([
        inspectNativeFrame(workspace, original, originalRevision),
        inspectNativeFrame(workspace, proposed, candidateRevision),
      ]);
      const metrics = nativeFramePair(a, b);
      const file = "Native-" + id + ".png";
      await pair(a.bytes, b.bytes, path.join(dir, file), title, purpose, sides.map(s => s.name));
      nativeFrames.push({ id, title, purpose, file, ...metrics });
    }
  }
  return nativeFrames;
}
