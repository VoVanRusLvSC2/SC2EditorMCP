import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { nativeComparisonInput, nativeFramePair } from "./nativeComparison.js";

const findingText = z.string().trim().min(12).max(900);
export const keyZoneFindings = z.array(z.object({
  frame: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/),
  reference: findingText,
  candidate: findingText,
  verdict: z.enum(["pass", "rework"]),
  change: findingText.optional(),
}).strict().refine(note => note.verdict === "pass" || note.change, "Rework requires a local change"))
  .max(12).refine(rows => new Set(rows.map(row => row.frame)).size === rows.length);

type Note = z.output<typeof keyZoneFindings>[number];
type Input = z.output<typeof nativeComparisonInput>[number];
type Pair = ReturnType<typeof nativeFramePair>;
export type KeyZoneFrame = Pick<Input, "id" | "title" | "purpose"> & Omit<Pair,"kind"> & {kind:Pair["kind"]|"terrain-overview"};
const escape = (value: string) => value.replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[char]!);

export function validateKeyZoneFindings(frames: Pick<KeyZoneFrame, "id" | "kind">[], notes: Note[]) {
  const views = new Set(frames.filter(frame => frame.kind === "matched-viewport").map(frame => frame.id));
  for (const note of notes) {
    if (!views.has(note.frame)) throw Error("WORLD_CRITIC_KEY_ZONE_NEEDS_VIEWPORT: " + note.frame);
  }
  const noted = new Set(notes.map(note => note.frame));
  return { zoneRepairs: notes.filter(note => note.verdict === "rework"),
    missingZoneFindings: [...views].filter(id => !noted.has(id)) };
}

export async function writeKeyZoneSheet(directory: string, inputs: Input[], frames: KeyZoneFrame[], notes: Note[],
  resolve: (file: string) => string) {
  const zones = frames.filter(frame => frame.kind === "matched-viewport");
  if (!zones.length) return undefined;
  const shots = path.join(directory, "Key-Zone-Views");
  await fs.mkdir(shots);
  const index = new Map(inputs.map(input => [input.id, input]));
  const findings = new Map(notes.map(note => [note.frame, note]));
  const sections: string[] = [];
  for (const zone of zones) {
    const source = index.get(zone.id)!;
    for (const side of ["reference", "candidate"] as const) {
      const bytes = await fs.readFile(resolve(source[side].photo));
      if (createHash("sha256").update(bytes).digest("hex") !== zone[side].sha256)
        throw Error("WORLD_NATIVE_FRAME_IMAGE_CHANGED");
      await fs.writeFile(path.join(shots, `${zone.id}-${side}.png`), bytes, { flag: "wx" });
    }
    const note = findings.get(zone.id);
    const view = zone.reference.camera!;
    const pair = (["reference", "candidate"] as const).map((side, i) => {
      const file = `Key-Zone-Views/${zone.id}-${side}.png`;
      const title = i === 0 ? "Оригинал" : "Карта генератора";
      const target = zone[side].camera?.target;
      const position = target ? ` · X ${target.x.toFixed(1)} · Y ${target.y.toFixed(1)}` : "";
      return `<figure><figcaption>${title}${position}</figcaption><a href="${file}"><img loading="lazy" src="${file}" alt="${title} — ${escape(zone.title)}"></a>` +
        (note ? `<p>${escape(note[side])}</p>` : "") + "</figure>";
    }).join("");
    const verdict = note ? (note.verdict === "pass" ? "Пройдено" : "Доработка") : "Ожидает разбора";
    sections.push(`<section id="${zone.id}"><header><h2>${escape(zone.title)}</h2><span class="${note?.verdict ?? "pending"}">${verdict}</span></header>` +
      `<p>${escape(zone.purpose)}</p><p class="camera">Угол ${view.pitch}° · дистанция ${view.distance} · FOV ${view.fov}°</p>` +
      `<div class="pair">${pair}</div>${note?.change ? `<p class="change"><strong>Правка для следующей сборки</strong><br>${escape(note.change)}</p>` : ""}</section>`);
  }
  const sheet = path.join(directory, "Key-Zones.html");
  await fs.writeFile(sheet, `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Разбор ключевых зон</title><style>
body{margin:0;background:#0d171b;color:#eaf3f0;font:17px/1.5 system-ui,sans-serif}main{max-width:1500px;margin:auto;padding:24px clamp(16px,4vw,60px)}h1,h2,p{margin:0}h1{font-size:clamp(2rem,4vw,3.8rem)}a{color:#8ee4d1}nav{display:flex;flex-wrap:wrap;gap:12px;margin:18px 0 24px}nav a{padding:5px 10px;border:1px solid #34564e;border-radius:4px}section{padding:20px 0 28px;border-top:1px solid #385851}header{display:flex;align-items:baseline;gap:16px;flex-wrap:wrap}.pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;margin-top:12px}figure{margin:0;background:#142326;border:1px solid #34554f}figcaption,figure p{padding:8px 14px}figcaption{font-weight:bold}img{display:block;width:100%;height:auto}.camera{color:#a7c3bd;font-size:.9em}.pass{color:#93e5c4}.rework,.change strong,.pending{color:#ffd394}.change{margin-top:14px;padding:12px 14px;background:#1a2829}
</style><main><h1>Разбор ключевых зон</h1><p>Парные кадры Galaxy Editor с одинаковыми настройками камеры.</p><nav>${zones.map(zone => `<a href="#${zone.id}">${escape(zone.title)}</a>`).join("")}</nav>${sections.join("")}</main></html>`, "utf8");
  return sheet;
}
