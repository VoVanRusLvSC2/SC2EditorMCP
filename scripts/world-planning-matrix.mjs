#!/usr/bin/env node
// Compare compatibility mode with reference-backed planning, not artistic acceptance.
import { Buffer } from "node:buffer";
import console from "node:console";
import { performance } from "node:perf_hooks";
import process from "node:process";
import path from "node:path";
import sharp from "sharp";
import { areaDistance } from "../dist/modules/terrain/geometry.js";
import { routeEdgeDistance } from "../dist/modules/world/worldGeometry.js";

import { fileURLToPath, URL } from "node:url";
import { promises as fs } from "node:fs";
import { createHash } from "node:crypto";
import { campaignDesign, compileCampaignDesign } from "../dist/modules/world/campaignDesign.js";
import { campaignCandidates } from "../dist/modules/world/campaignSearch.js";
import { resolveWorldSpec, planWorld } from "../dist/modules/world/plan.js";
import { compareLayouts, layoutProfile } from "../dist/modules/world/layoutSimilarity.js";
import assert from "node:assert/strict";
const size = 96;
function blockout({ spec, layout }, id) {
  const zone = layout.zones.find((z) => z.id === id);
  const site = spec.architecture.sites[id];
  const contours = spec.siteContours.map((c) => ({ ...c, type: "polygon" }));
  const pixels = Buffer.alloc(size * size),
    layers = Buffer.alloc(size * size);
  for (let i = 0; i < pixels.length; i++) {
    const dx = ((i % size) + 0.5 - size / 2) / 2,
      dy = (size / 2 - Math.floor(i / size) - 0.5) / 2;
    const p = { x: zone.center.x + dx, y: zone.center.y + dy };
    if (p.x < 0 || p.y < 0 || p.x >= spec.width || p.y >= spec.height) continue;
    const near = (a) => Math.hypot(p.x - a.x, p.y - a.y);
    const area = site.actionArea;
    const mark = zone.landmark?.offset;
    let bits = 1;
    for (const c of contours)
      if (areaDistance(c, p) >= 0) bits |= c.cliffLevel !== undefined ? 2 : 4;
    if (layout.routes.some((r) => routeEdgeDistance(p, r) <= 0)) bits |= 8;
    if (area && near(area) <= area.radius) bits |= 16;
    if (mark && Math.hypot(dx - mark.x, dy - mark.y) <= 1) bits |= 32;
    if (zone.composition?.pockets?.some((c) => near(c.center) <= c.radius)) bits |= 64;
    layers[i] = bits;
    pixels[i] =
      bits & 32
        ? 8
        : area && Math.abs(near(area) - area.radius) < 0.3
          ? 255
          : bits & 8
            ? 208
            : bits & 4
              ? 134
              : bits & 2
                ? 46
                : 84;
    if (
      bits & 64 &&
      !(bits & 32) &&
      pixels[i] !== 255 &&
      ((i % size) + Math.floor(i / size)) % 4 === 0
    )
      pixels[i] = Math.max(20, pixels[i] - 48);
  }
  return { pixels, layers };
}
async function compareBlocks(plans, id, folder) {
  const [a, b] = plans.map((plan) => blockout(plan, id));
  const delta = {};
  for (const [name, mask] of Object.entries({
    bounds: 1,
    cliff: 2,
    pad: 4,
    route: 8,
    action: 16,
    marker: 32,
    pockets: 64,
  })) {
    delta[name] = a.layers.reduce((n, x, i) => n + ((x ^ b.layers[i]) & mask ? 0.25 : 0), 0);
  }
  const raster = Buffer.alloc(size * (size * 2 + 2), 255);
  for (let y = 0; y < size; y++) {
    const offset = y * (size * 2 + 2);
    a.pixels.copy(raster, offset, y * size, (y + 1) * size);
    b.pixels.copy(raster, offset + size + 2, y * size, (y + 1) * size);
  }
  const image = await sharp(raster, { raw: { width: size * 2 + 2, height: size, channels: 1 } })
    .resize({ width: (size * 2 + 2) * 3, kernel: "nearest" })
    .png()
    .toBuffer();
  await fs.writeFile(path.join(folder, "blockout.png"), image);
  const measure = ({ layers }) => {
    const area = (mask) => layers.reduce((v, b) => v + ((b & mask) === mask ? 0.25 : 0), 0);
    const pad = area(4),
      through = area(4 | 8);
    return {
      pockets: area(64),
      pocketsOnRoute: area(64 | 8),
      pad,
      through,
      offRoute: pad - through,
      actionOnRoute: area(16 | 8),
    };
  };
  return {
    delta,
    compat: measure(a),
    search: measure(b),
    sha256: createHash("sha256").update(image).digest("hex"),
  };
}
const out = path.resolve(process.argv[2]);
await fs.mkdir(out);
const design = JSON.parse(
  await fs.readFile(
    fileURLToPath(new URL("../examples/mission-sdk/glass-orchard.campaign.json", import.meta.url)),
    "utf8",
  ),
);
const profiles = [
  ["OldGrove", "west"],
  ["Market", "northeast"],
  ["Glasshouse", "east"],
  ["FieldDepot", "southwest"],
];
const tasks = ["fixed", "sector", "wide", "turn", "convoy"];
const seeds = [49073, 48191, 67213],
  rows = [];
const hash = (x) => createHash("sha256").update(JSON.stringify(x)).digest("hex");
const start = performance.now();
for (const [id, sector] of profiles)
  for (const task of tasks)
    for (const seed of seeds) {
      const base = globalThis.structuredClone(design);
      const option = base.compositionSearch.sites[id];
      const role = option.role;
      delete base.compositionSearch;
      const site = base.sites.find((s) => s.id === id);
      const roads = base.roads.filter((r) => r.to === id || r.from === id);
      if (task !== "fixed") site.at = sector;
      if (task === "wide") for (const road of roads) road.width = 7;
      if (task === "turn") for (const road of roads) delete road.bends;
      if (task === "convoy") base.profiles = ["infantry", "vehicle"];
      const candidate = globalThis.structuredClone(base);
      candidate.compositionSearch = {
        sites: {
          [id]: {
            ...option,
            vary: [
              ...option.vary,
              ...(task === "turn" ? ["approach"] : []),
              ...(site.yard ? ["frontage"] : ["landform"]),
            ],
          },
        },
      };
      const folder = path.join(out, [role, task, seed].join("-"));
      await fs.mkdir(folder);
      const row = { role, id, task, seed };
      rows.push(row);
      const plans = [];
      for (const second of [false, true]) {
        const name = second ? "search" : "compat";
        const request = second ? candidate : base;
        await fs.writeFile(path.join(folder, name + ".json"), JSON.stringify(request));
        try {
          const d = campaignDesign.parse(request);
          const options = second ? await campaignCandidates(d, seed) : null;
          const variants = second ? options.variants : [{ spec: compileCampaignDesign(d, seed) }];
          const failures = [];
          for (const v of variants) {
            try {
              const spec = resolveWorldSpec(v.spec),
                layout = planWorld(spec);
              const profile = layoutProfile(spec, campaignDesign.parse(candidate));
              const position = layout.zones.find((z) => z.id === id).center;
              row[name] = {
                plan: hash(spec),
                position,
                attempts: variants.length,
                discarded: failures,
                decision: v.decisions?.find((s) => s.id === id),
              };
              plans.push({ spec, profile, layout });
              await fs.writeFile(path.join(folder, name + "-spec.json"), JSON.stringify(spec));
              break;
            } catch (error) {
              if (!/^(WORLD_|CAMPAIGN_)/.test(error.message)) throw error;
              failures.push(error.message.slice(0, 200));
            }
          }
          if (!row[name])
            row[name] = { error: "no feasible plan", failures, rejected: options?.rejected };
        } catch (error) {
          if (!/^(WORLD_|CAMPAIGN_)/.test(error.message)) throw error;
          row[name] = { error: error.message.slice(0, 300) };
        }
      }
      if (plans.length === 2) {
        const [a, b] = plans;
        row.blockout = await compareBlocks(plans, id, folder);
        row.delta = compareLayouts(a.profile, b.profile);
        assert.deepEqual(a.spec.starts, b.spec.starts);
        assert.deepEqual(a.spec.objective, b.spec.objective);
        for (const pin of base.sites.filter((s) => Array.isArray(s.at))) {
          const get = (l) => l.zones.find((z) => z.id === pin.id).center;
          assert.deepEqual(get(a.layout), get(b.layout));
          assert.deepEqual(get(b.layout), { x: pin.at[0], y: pin.at[1] });
        }
      }
    }
const report = {
  elapsedMs: performance.now() - start,
  scope: "Plan-only sensitivity on one campaign. No asset, game or artistic verdict.",
  rows,
};
await fs.writeFile(path.join(out, "matrix.json"), JSON.stringify(report, null, 2));
console.log(
  JSON.stringify({
    pairs: rows.length,
    matched: rows.filter((r) => r.delta).length,
    baseline: rows.filter((r) => r.compat.plan).length,
    candidates: rows.filter((r) => r.search.plan).length,
    elapsedMs: report.elapsedMs,
  }),
);
