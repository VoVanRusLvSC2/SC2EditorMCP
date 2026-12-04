import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { z } from "zod";
import type { Workspace } from "../../core/workspace.js";
import { renderTacticalSurvey, parseTacticalSurvey, surveyMaterialIds } from "./tacticalScheme.js";
import { renderTriggerScheme, triggerSchemeInput } from "./triggerSchemeWorkspace.js";
import { missionFieldChecklist } from "./missionFieldChecklist.js";

const side = triggerSchemeInput.extend({ survey: z.string().min(1).max(512) });
export const comparePlansInput = z.object({ reference: side, candidate: side }).strict();
type Side = z.output<typeof side>;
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
  const file = workspace.resolveUserPath(input.survey);
  if ((await fs.stat(file)).size > 8 * 1024 * 1024) throw Error("WORLD_TACTICAL_SURVEY_TOO_LARGE");
  const source = await fs.readFile(file);
  const survey = parseTacticalSurvey(source);
  return {file,source,survey};
}

async function analyze(workspace: Workspace, input: Side, target: string,
  {file,source,survey}: Awaited<ReturnType<typeof loadSurvey>>, comparisonIds: string[]) {
  const t = await renderTacticalSurvey(workspace, source, false, "architecture", comparisonIds);
  const trigger = await renderTriggerScheme(workspace, input);
  if (survey.source.sha256 !== trigger.archiveSha256 || !(await fs.readFile(file)).equals(source))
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
    "Survey.json": input.survey,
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
  return {
    pics,
    name: survey.name,
    archiveSha256: trigger.archiveSha256,
    goal: survey.brief?.goal,
    metrics: {
      size: survey.width + " × " + survey.height,
      roads: Object.keys(survey.roads).length,
      ramps: atlas.rampCount,
      highSites: atlas.sites.length,
      cliffCells: atlas.cliffCells,
      waterCells: atlas.waterCells ?? null,
      waterShare:
        atlas.waterCells === undefined
          ? null
          : Number(((100 * atlas.waterCells) / (survey.width * survey.height)).toFixed(1)),
      materialCount: new Set([
        ...(survey.materialCells ?? []).flat().filter(Boolean),
        ...(survey.textureBlocks ?? []).flatMap((b) => Object.keys(b.weights)),
      ]).size,
      units: n("Unit"),
      doodads: n("Doodad"),
      terrainObjects: n("TerrainObject"),
      points: trigger.counts.point,
      regions: trigger.counts.region,
      cameras: trigger.counts.camera,
      documented: script.events.filter((e: { source: string[] }) => e.source.length > 0).length,
      planned: script.events.filter((e: { source: string[] }) => !e.source.length).length,
    },
    owners: atlas.owners as { owner?: number; count: number }[],
  };
}

async function pair(
  left: string | undefined,
  right: string | undefined,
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
    waterCells: "Клетки воды",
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
  const rows = Object.entries(metrics)
    .map(
      ([k, label]) =>
        `<tr><th>${label}</th>${sides.map((s) => `<td>${s.metrics[k as keyof typeof metrics] ?? "Нет данных"}</td>`).join("")}</tr>`,
    )
    .join("");
  const names = sides.map((s) => esc(s.name));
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
  const html = `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${names.join(" · ")}</title>
  <style>*{box-sizing:border-box}body{margin:0 auto;padding:32px 4vw 70px;max-width:1800px;background:#0b1713;color:#dcebe1;font:16px/1.5 'Segoe UI',sans-serif}a{color:#a1dbbf}header{border-bottom:1px solid #456454;padding-bottom:18px}h1{font-size:clamp(24px,4vw,48px);margin:0}h2{font-size:28px;margin:36px 0 12px}h3{margin:0}p{margin:4px 0 12px}nav{display:flex;flex-wrap:wrap;gap:22px;margin-top:14px}.gallery{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,520px),1fr));gap:18px}.gallery figure:only-child{grid-column:1/-1}figure{padding:10px;margin:0;background:#11201a}img{width:100%;height:auto;display:block}figcaption{padding:9px 5px}table{border-collapse:collapse;min-width:min(100%,600px)}th,td{text-align:left;padding:4px 14px;border-bottom:1px solid #314739}thead th{color:#95d1ae}.data{display:flex;flex-wrap:wrap;gap:40px}small{color:#a7beb0}</style>
  <header><h1>${names.join(" / ")}</h1><p>Слева оригинал, справа наша карта. Север сверху.</p>${sides.map((s) => (s.goal ? `<p><b>${esc(s.name)}</b> · ${esc(s.goal)}</p>` : "")).join("")}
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
          .join("")}</div></section>`,
    )
    .join("")}
  <h2 id="counts">Показатели карт</h2><table><thead><tr><th>Параметр</th>${names.map((n) => `<th>${n}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table>
  <p><small>¹ В архиве сюда входят здания, ресурсы и служебные объекты. Маршруты взяты из пространственного плана. Скриптовые связи проверены по прямым ссылкам Galaxy. Срабатывание в игре требует отдельной проверки.</small></p>
  <h3>Юниты и здания на листе расстановки</h3><table><thead><tr><th>Владелец</th>${names.map((n) => `<th>${n}</th>`).join("")}</tr></thead><tbody>${ownerRows}</tbody></table>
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
    archiveSha256: s.archiveSha256,
    goal: s.goal,
    metrics: s.metrics,
    owners: s.owners,
  }));
  await Promise.all([
    fs.writeFile(path.join(dir, "Report.html"), html),
    fs.writeFile(
      path.join(dir, "Comparison.json"),
      JSON.stringify({ version: 1, maps, sheets }, null, 2),
    ),
  ]);
  const root = path.relative(workspace.root, dir).replaceAll("\\", "/");
  return {
    kind: "world-plan-comparison",
    directory: root,
    report: root + "/Report.html",
    manifest: root + "/Comparison.json",
    maps,
    sheets,
  };
}
