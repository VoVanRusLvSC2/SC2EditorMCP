#!/usr/bin/env node
// Produce a world.skeleton paint request. All actual writes go through the atlas editor.
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import process from "node:process";
import { areaDistance, areaWeight } from "../dist/core/geometry.js";

export function inlay(spec, zone, deck, lane, trim) {
  const site = spec.architecture?.sites?.[zone];
  const court = spec.architecture?.courts?.find((c) => c.site === zone);
  const floor = spec.siteContours?.find((f) => f.zone === zone && f.id === court?.footprint);
  if (
    !site?.actionArea ||
    !floor ||
    floor.grade ||
    floor.cliffLevel !== undefined ||
    !spec.zones.some((z) => z.id === zone && z.biome === "engineered")
  )
    throw Error("WORLD_INLAY_YARD");
  const textures = [deck, lane, trim, floor.material];
  if (new Set(textures).size !== 4 || textures.some((t) => !t))
    throw Error("WORLD_INLAY_MATERIALS");
  const { x, y, radius } = site.actionArea;
  const gate = court.approaches.find(
    (g) =>
      g.width >= 6 &&
      g.points.length >= 2 &&
      Math.hypot(g.points.at(-1).x - x, g.points.at(-1).y - y) <= 0.5,
  );
  if (!gate || radius > 4) throw Error("WORLD_INLAY_APPROACH");
  const a = gate.points.at(-2);
  const dx = a.x - x,
    dy = a.y - y,
    len = Math.hypot(dx, dy);
  if (len < 14) throw Error("WORLD_INLAY_APPROACH");
  const p = (u, v) => ({ x: x + (dy * u + dx * v) / len, y: y + (-dx * u + dy * v) / len });
  const band = (texture, width, uv, strength = 1, edgeBlend = 0.16) => ({
    texture,
    area: { type: "corridor", points: uv.map(([u, v]) => p(u, v)), width },
    strength,
    edgeBlend,
  });
  const rim = [
    [-5, 4],
    [-5, -3],
    [-3, -5],
    [3, -5],
    [5, -3],
    [5, 4],
  ];
  const paint = [
    band(
      deck,
      8,
      [
        [0, -1],
        [0, 9],
      ],
      0.92,
      0.5,
    ),
    band(
      lane,
      5,
      [
        [0, 0],
        [0, 11],
      ],
      0.87,
      0.35,
    ),
    band(
      deck,
      6,
      [
        [-1, -1],
        [1, -1],
      ],
      1,
      0.3,
    ),
    band(trim, 1.3, rim),
    ...[-1, 1].flatMap((s) => [
      band(trim, 1, [
        [3 * s, 4],
        [3 * s, 10],
      ]),
      band(deck, 1.6, [
        [5.9 * s, -1],
        [5.9 * s, 2.4],
      ]),
      ...[-1, 1].map((t) =>
        band(floor.material, 0.72, [
          [1.65 * s, t + 0.6],
          [2.5 * s, t + 1.35],
        ]),
      ),
    ]),
  ];
  const polygon = { type: "polygon", points: floor.points };
  // Check native mask sample centres. The incoming strip can cross the
  // pavement boundary only where it joins this gate's approach.
  const approach = { type: "corridor", width: gate.width, points: [a, { x, y }] };
  for (const { area, edgeBlend } of paint) {
    const xs = area.points.map((p) => p.x),
      ys = area.points.map((p) => p.y);
    const half = area.width / 2;
    for (let i = Math.floor((Math.min(...xs) - half) * 8); i < (Math.max(...xs) + half) * 8; i++) {
      for (
        let j = Math.floor((Math.min(...ys) - half) * 8);
        j < (Math.max(...ys) + half) * 8;
        j++
      ) {
        const point = { x: (i + 0.5) / 8, y: (j + 0.5) / 8 };
        if (
          areaWeight(area, point, edgeBlend) > 0 &&
          areaDistance(polygon, point) < 0 &&
          areaDistance(approach, point) < 0
        )
          throw Error("WORLD_INLAY_OUTSIDE_YARD");
      }
    }
  }
  return paint;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [file, zone, deck, lane, trim] = process.argv.slice(2);
  if (!trim) throw Error("Expected plan.json, site, deck, lane and trim material IDs");
  const bytes = await readFile(file);
  const plan = JSON.parse(bytes.toString("utf8"));
  if (plan.stage?.level !== 3 || !plan.stage.frozen) throw Error("WORLD_ATLAS_REQUIRED");
  const planId = createHash("sha256").update(bytes).digest("hex");
  process.stdout.write(
    JSON.stringify({ planId, paint: inlay(plan.spec, zone, deck, lane, trim) }) + "\n",
  );
}
