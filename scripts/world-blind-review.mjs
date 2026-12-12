#!/usr/bin/env node
// Run from the project after the two full world.verify game jobs.
// Paths in the input are relative to the manifest. No generator code is run.
import { Buffer } from "node:buffer";
import console from "node:console";
import process from "node:process";
import { fileURLToPath } from "node:url";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomBytes, randomInt } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import sharp from "sharp";
import { captureProtocol } from "./world-repair-visibility.mjs";
import { z } from "zod";

const digest = (b) => createHash("sha256").update(b).digest("hex");
const read = async (f) => JSON.parse((await fs.readFile(f, "utf8")).replace(/^\uFEFF/, ""));
const tag = z.string().regex(/^[A-Za-z0-9_-]{1,60}$/);
const input = z
  .array(
    z
      .object({ task: tag, theme: tag, first: z.string().min(1), second: z.string().min(1) })
      .strict(),
  )
  .min(1)
  .max(500);
const axes = ["function", "silhouette", "space", "repetition", "noise", "overall"];
const choice = z.enum(["A", "B", "tie"]);
const ballot = z
  .object({
    bundle: tag,
    votes: z
      .array(
        z
          .object({
            id: tag,
            ...Object.fromEntries(axes.map((k) => [k, choice])),
            note: z.string().trim().min(1).max(2000),
          })
          .strict(),
      )
      .min(1)
      .max(500),
  })
  .strict();
function requireThat(ok, msg) {
  if (!ok) throw Error("WORLD_BLIND_" + msg);
}
const tones = {
  unresolved: 0,
  woodland: 60,
  buffer: 90,
  service: 120,
  settlement: 136,
  pasture: 118,
  background: 34,
  landform: 66,
  water: 16,
  cliff: 48,
  court: 175,
  route: 208,
  action: 234,
  ramp: 188,
};
export async function diagram(a) {
  const { width: w, height: h } = a.coverage,
    p = a.compositionAudit.purpose;
  requireThat(
    [w, h].every((n) => Number.isInteger(n) && n >= 8 && n <= 256) &&
      p.status === "passed" &&
      p.encoding === "southwest row-major uint8",
    "MASK",
  );
  const cells = Buffer.from(p.mask, "base64");
  requireThat(cells.length === w * h, "LENGTH");
  const data = Buffer.alloc(cells.length);
  for (let i = 0; i < cells.length; i++) {
    const color = tones[p.roles[cells[i]]];
    requireThat(Number.isInteger(color) && color > 0, "CELL");
    data[(h - 1 - Math.floor(i / w)) * w + (i % w)] = color;
  }
  const lines = [];
  for (const journey of a.journeys.filter((j) => j.required || j.requiredProfiles?.length)) {
    const route =
      journey.options
        .flatMap((o) => o.profiles)
        .find((p) => p.passed && p.profile === "infantry") ??
      journey.options.flatMap((o) => o.profiles).find((p) => p.passed);
    requireThat(route?.path?.length > 1, "PATH");
    const points = route.path
      .map(({ x, y }) => {
        requireThat(
          Number.isFinite(x) && Number.isFinite(y) && x >= 0 && x <= w && y >= 0 && y <= h,
          "POINT",
        );
        return [4 * x, 4 * (h - y)].join(",");
      })
      .join(" ");
    lines.push(
      '<polyline fill="none" stroke="black" stroke-width="4" points="' +
        points +
        '"/><polyline fill="none" stroke="white" stroke-width="2" points="' +
        points +
        '"/>',
    );
  }
  requireThat(lines.length, "JOURNEY");
  return sharp(data, { raw: { width: w, height: h, channels: 1 } })
    .resize(w * 4, h * 4, { kernel: "nearest" })
    .composite([
      {
        input: Buffer.from(
          '<svg xmlns="http://www.w3.org/2000/svg" width="' +
            w * 4 +
            '" height="' +
            h * 4 +
            '">' +
            lines.join("") +
            "</svg>",
        ),
      },
    ])
    .png()
    .toBuffer();
}
// A camera-only suite has no movement points. Bind every requested view
// to the corresponding centre from the verified archive's scene projection.
export function cameraTargets(a, game) {
  const ids = a.compositionAudit.purpose.regionIds;
  requireThat(ids.length && new Set(ids).size === ids.length, "SITES");
  if (Object.keys(game.points ?? {}).length) {
    const targets = ids.map((id) => game.points[id]);
    requireThat(
      targets.every((t) => t && Number.isFinite(t.x) && Number.isFinite(t.y)),
      "TARGETS",
    );
    return { targets, source: "movement points" };
  }
  const frames = a.compositionAudit.sightlines?.gameFrames;
  requireThat(
    game.points &&
      Array.isArray(frames) &&
      frames.length === ids.length &&
      game.views?.length === ids.length &&
      [
        "startupEvents",
        "pads",
        "routes",
        "pathing",
        "formations",
        "combats",
        "presentations",
        "scenarios",
        "actions",
      ].every((k) => Array.isArray(game[k]) && !game[k].length),
    "CAMERA_ONLY",
  );
  const targets = ids.map((id, i) => {
    const matches = frames.filter((f) => f.site === id);
    const request = game.views.filter((v) => v.id === "zone" + i);
    requireThat(
      matches.length === 1 &&
        request.length === 1 &&
        request[0].required &&
        request[0].includeUI === false,
      "CAMERA_TARGET",
    );
    const [x, y] = matches[0].center ?? [];
    const camera = request[0].camera;
    requireThat(
      Number.isFinite(x) &&
        Number.isFinite(y) &&
        x === camera?.x &&
        y === camera?.y &&
        camera.distance === 28 &&
        camera.pitch === 55 &&
        camera.yaw === 0,
      "CAMERA_TARGET",
    );
    return { x, y };
  });
  return { targets, source: "archive camera centres" };
}
async function side(dir) {
  const [archive, audit, g, receipt] = await Promise.all([
    fs.readFile(path.join(dir, "world.SC2Map")),
    fs.readFile(path.join(dir, "Architecture-Detail.json")),
    read(path.join(dir, "Game.json")),
    read(path.join(dir, "receipt.json")),
  ]);
  const revision = digest(archive);
  requireThat(
    receipt.revision === revision &&
      receipt.archiveReopened &&
      receipt.architecture?.auditSha256 === digest(audit) &&
      (receipt.scope ?? "full") === "full",
    "AUDIT",
  );
  const a = JSON.parse(audit.toString("utf8"));
  requireThat(
    a.archiveComponentsVerified &&
      a.archiveSha256 === revision &&
      a.coverage.status === "passed" &&
      g.sourceSha256 === revision &&
      g.testedArtifact.sha256 === revision &&
      g.state === "completed" &&
      g.outcome === "passed" &&
      g.checks.some((c) => c.id === "source.unchanged" && c.status === "passed") &&
      !g.checks.some((c) => c.status === "failed"),
    "REVISION",
  );
  const { targets, source: targetSource } = cameraTargets(a, g.manifest.game);
  requireThat(
    targets.every((t) => t && Number.isFinite(t.x) && Number.isFinite(t.y)),
    "TARGETS",
  );
  const matched = new Set();
  const frames = [],
    cameras = [];

  const views = g.checks
    .filter((c) => c.id.startsWith("view:"))
    .sort((x, y) => x.id.localeCompare(y.id));
  requireThat(views.length > 0 && new Set(views.map((v) => v.id)).size === views.length, "VIEWS");
  for (const v of views) {
    const e = v.evidence;
    requireThat(
      v.status === "passed" &&
        e.includeUI === false &&
        e.observed?.target &&
        [
          e.observed.target.x,
          e.observed.target.y,
          e.observed.yaw,
          e.observed.pitch,
          e.observed.distance,
        ].every(Number.isFinite),
      "VIEW",
    );
    requireThat(
      path.basename(path.dirname(e.file)) === g.jobId &&
        path.extname(e.file).toLowerCase() === ".png",
      "JOB",
    );
    const at = e.observed.target;
    const ids = targets.flatMap((p, i) => (Math.hypot(p.x - at.x, p.y - at.y) < 0.5 ? [i] : []));
    requireThat(ids.length === 1 && !matched.has(ids[0]), "DUPLICATE_CAMERA");
    matched.add(ids[0]);
    const request = g.manifest.game.views.filter((r) => "view:" + r.id === v.id);
    requireThat(
      request.length === 1 &&
        request[0].required &&
        request[0].includeUI === false &&
        isDeepStrictEqual(request[0].camera, e.requested),
      "REQUEST",
    );
    const bytes = await fs.readFile(e.file);
    requireThat(digest(bytes) === e.sha256, "FRAME_HASH");
    const { width, height, format } = await sharp(bytes).metadata();
    requireThat(format === "png" && width && height, "PNG");
    frames.push({ bytes, sha256: e.sha256 });
    cameras.push({ id: v.id, requested: e.requested, observed: e.observed, width, height });
  }
  requireThat(cameras.length === a.compositionAudit.purpose.regionIds.length, "INCOMPLETE");
  const conditions = {
    seed: a.seed,
    sites: a.compositionAudit.purpose.regionIds,
    journeys: a.journeys
      .filter((j) => j.required || j.requiredProfiles?.length)
      .map((j) => ({ id: j.id, required: j.required, requiredProfiles: j.requiredProfiles })),
    width: a.coverage.width,
    height: a.coverage.height,
    protocol: captureProtocol(g),
    targetSource,
    backend: g.manifest.game.renderBackend,
    gameRuntime: g.gameRuntime,
    cameras,
  };
  requireThat(Number.isInteger(a.seed) && typeof conditions.backend === "string", "CONDITIONS");
  return { revision, job: g.jobId, conditions, frames, diagram: await diagram(a) };
}
export function score(key, raw) {
  const b = ballot.parse(raw);
  requireThat(
    b.bundle === key.bundle &&
      b.votes.length === key.pairs.length &&
      new Set(b.votes.map((v) => v.id)).size === b.votes.length,
    "BALLOT",
  );
  const summary = new Map(),
    results = [];
  for (const p of key.pairs) {
    const v = b.votes.find((v) => v.id === p.id);
    requireThat(v && ["A", "B"].includes(p.candidate), "VOTE");
    const marks = {};
    for (const axis of axes) {
      const outcome = v[axis] === "tie" ? "tie" : v[axis] === p.candidate ? "win" : "loss";
      marks[axis] = outcome;
      for (const [scope, name] of [
        ["all", "all"],
        ["theme", p.theme],
        ["task", p.theme + "/" + p.task],
      ]) {
        const id = [scope, name, axis].join("|");
        const row = summary.get(id) ?? { scope, name, axis, win: 0, tie: 0, loss: 0 };
        row[outcome]++;
        summary.set(id, row);
      }
    }
    results.push({ id: p.id, theme: p.theme, task: p.task, seed: p.seed, marks, note: v.note });
  }
  return {
    bundle: key.bundle,
    unit: "one map pair, irrespective of frame count",
    pairs: results,
    summary: [...summary.values()],
  };
}

const titles = [
  "Где понятнее назначение мест",
  "Где лучше читается силуэт",
  "Где удачнее свободное пространство",
  "Где меньше навязчивых повторов",
  "Где меньше визуального шума",
  "Общая оценка",
];
function page(bundle, items) {
  return `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" href="data:,"><title>Сравнение карт</title>
<style>
*{box-sizing:border-box}body{margin:auto;padding:2vw;max-width:1850px;background:#15191b;color:#e5ebe8;font:17px/1.5 system-ui}
main{max-width:860px;margin:auto}article{display:none}article.current{display:block}
h1,h2{font-weight:550;letter-spacing:-.03em}p{color:#bdc9c4}
.pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
img{display:block;width:100%;height:auto}.heads{position:sticky;top:0;background:#15191b;text-align:center;padding:8px;font-weight:bold}
summary,button,label{cursor:pointer}summary{padding:18px 0;color:#a8ddc6}
fieldset{display:flex;flex-wrap:wrap;gap:12px;border:0;border-bottom:1px solid #48524c;margin:0;padding:14px 0}fieldset span{margin-right:auto}label{white-space:nowrap}input{accent-color:#88d4b0}
textarea,button{font:inherit;border:0;border-radius:4px;padding:10px 16px}
textarea{width:100%;background:#272e30;color:white;margin-top:8px}
button{color:#152821;background:#a8ddc6;margin:16px 8px 0 0}button:disabled{opacity:.35}footer{margin:24px auto;max-width:860px}
</style>
<main><h1>Сравнение карт</h1><p>Сначала сравните планировку и маршрут, обозначенный белой линией. Затем раскройте игровые кадры. Оцените каждую пару карт целиком. Если различий не видно или варианты равноценны, выберите ничью.</p></main>
<form>${items
    .map(
      (
        { id, count },
        i,
      ) => `<article data-id="${id}" class="${i === 0 ? "current" : ""}"><h2>Пара ${i + 1} из ${items.length}</h2><div class="pair heads"><span>A</span><span>B</span></div>
${Array.from({ length: count + 1 }, (_, j) => (j === 1 ? "<details><summary>Игровые кадры</summary>" : "") + '<div class="pair">' + ["A", "B"].map((s) => '<a target="_blank" rel="noopener" href="' + id + "/" + s + j + '.png"><img loading="lazy" src="' + id + "/" + s + j + '.png" alt="' + s + '"></a>').join("") + "</div>").join("")}</details>
<main>${axes.map((k, j) => "<fieldset><span>" + titles[j] + "</span>" + ["A", "tie", "B"].map((c) => '<label><input required type="radio" name="' + id + k + '" value="' + c + '"> ' + (c === "tie" ? "Ничья" : c) + "</label>").join("") + "</fieldset>").join("")}
<p>Какая деталь повлияла на ваш выбор?</p><textarea required maxlength="2000" rows="3" aria-label="Обоснование"></textarea></main></article>`,
    )
    .join("")}</form>
<footer><button id="back">Назад</button><button id="next">Дальше</button><button id="save">Сохранить оценки</button></footer>
<script>
const cards=Array.from(document.querySelectorAll("article")),keys=${JSON.stringify(axes)};
let i=0;
function show(k){cards[i].classList.remove("current");i=k;cards[i].classList.add("current");back.disabled=i===0;next.disabled=i===cards.length-1;window.scrollTo(0,0)}
function ready(k){const c=cards[k],t=c.querySelector("textarea");t.setCustomValidity(t.value.trim()?"":"Опишите выбор");const f=c.querySelector(":invalid");if(!c.querySelector("details").open){show(k);c.querySelector("summary").focus();alert("Раскройте игровые кадры перед оценкой.");return false}if(f){show(k);f.reportValidity();return false}return true}
const back=document.getElementById("back"),next=document.getElementById("next"),save=document.getElementById("save");
back.onclick=()=>show(i-1);next.onclick=()=>{if(ready(i))show(i+1)};
save.onclick=()=>{if(!cards.every((_,j)=>ready(j)))return;const votes=cards.map(c=>({id:c.dataset.id,note:c.querySelector("textarea").value,...Object.fromEntries(keys.map(k=>[k,c.querySelector('input[name="'+c.dataset.id+k+'"]:checked').value]))}));
const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([JSON.stringify({bundle:"${bundle}",votes},null,2)],{type:"application/json"}));a.download="votes-${bundle}.json";a.click()};show(0);
</script></html>`;
}
export async function prepare(manifest, output) {
  const root = path.dirname(path.resolve(manifest)),
    rows = input.parse(await read(manifest));
  for (let i = rows.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [rows[i], rows[j]] = [rows[j], rows[i]];
  }
  const bundle = randomBytes(12).toString("hex"),
    pairs = [],
    items = [],
    seen = new Set(),
    archives = new Set();
  const dest = path.join(output, "review");
  await fs.mkdir(output);
  await fs.mkdir(dest);
  for (const row of rows) {
    const first = await side(path.resolve(root, row.first)),
      second = await side(path.resolve(root, row.second));
    requireThat(isDeepStrictEqual(first.conditions, second.conditions), "CAMERA_OR_RUNTIME");
    const { seed } = first.conditions,
      token = [row.theme, row.task, seed].join("/");
    requireThat(
      !seen.has(token) &&
        first.revision !== second.revision &&
        !archives.has(first.revision) &&
        !archives.has(second.revision),
      "DUPLICATE",
    );
    seen.add(token);
    archives.add(first.revision);
    archives.add(second.revision);
    const id = randomBytes(10).toString("hex"),
      candidate = randomInt(2) ? "A" : "B";
    await fs.mkdir(path.join(dest, id));
    const evidence = [];
    for (const label of ["A", "B"]) {
      const s = label === candidate ? second : first;
      await fs.writeFile(path.join(dest, id, label + "0.png"), s.diagram);
      const frames = [];
      for (const [j, f] of s.frames.entries()) {
        const data = await sharp(f.bytes).png({ compressionLevel: 3 }).toBuffer();
        await fs.writeFile(path.join(dest, id, label + (j + 1) + ".png"), data);
        frames.push({ original: f.sha256, shown: digest(data) });
      }
      evidence.push({
        label,
        revision: s.revision,
        job: s.job,
        diagram: digest(s.diagram),
        frames,
      });
    }
    pairs.push({
      id,
      candidate,
      theme: row.theme,
      task: row.task,
      seed,
      conditions: first.conditions,
      evidence,
    });
    items.push({ id, count: first.frames.length });
  }
  await fs.writeFile(path.join(output, "key.json"), JSON.stringify({ bundle, pairs }, null, 2));
  await fs.writeFile(path.join(dest, "index.html"), page(bundle, items));
}
if (path.resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  const [cmd, arg, other] = process.argv.slice(2);
  if (cmd === "prepare") await prepare(arg, other);
  else if (cmd === "score")
    console.log(JSON.stringify(score(await read(arg), await read(other)), null, 2));
  else throw Error("Use prepare manifest.json NEW_DIRECTORY or score key.json votes.json");
}
