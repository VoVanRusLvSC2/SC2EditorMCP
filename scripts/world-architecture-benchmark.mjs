#!/usr/bin/env node
// Run after npm run build. A second compiled audit module is optional.
import console from "node:console";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import process from "node:process";
import { performance } from "node:perf_hooks";
import { planDefenseSkeleton, defenseBrief } from "../dist/modules/world/defenseLayout.js";
import { auditMissionArchitecture as current } from "../dist/modules/world/missionArchitectureAudit.js";
import { parseState } from "../dist/modules/terrain/operations.js";
import { createFlatTerrain } from "../dist/modules/document/codecs/flatTerrainFactory.js";
for (const vary of [false, true]) {
  const p = (x, y) => ({ x, y });
  const center = p(64, 64);
  function make(halfWidth, halfHeight, seed, tileSet = "Agria") {
    return defenseBrief.parse({
      width: 128,
      height: 128,
      seed,
      tileSet,
      roads: [{ points: [p(16, 64), center], width: 4 }],
      bases: [
        {
          id: "Fort",
          center,
          faction: "terran",
          halfWidth,
          halfHeight,
          minerals: 8,
          ...(vary ? { supportLayout: "vary" } : {}),
        },
      ],
    });
  }
  for (const theme of ["Agria", "Redstone"])
    for (const h of [8, 10, 12, 16]) {
      const layouts = new Set(),
        fans = new Set(),
        contours = new Set(),
        errors = {};
      for (let seed = 1; seed <= 32; seed++) {
        try {
          const b = planDefenseSkeleton(make(h, h, seed, theme)).bases[0];
          layouts.add(
            JSON.stringify(b.support.map((o) => [o.id, o.position.x, o.position.y]).sort()),
          );
          fans.add(JSON.stringify(b.minerals));
          contours.add(JSON.stringify(b.strokes));
        } catch (e) {
          errors[e.message] = (errors[e.message] ?? 0) + 1;
        }
      }
      console.log(
        JSON.stringify({
          theme,
          h,
          vary,
          support: layouts.size,
          fans: fans.size,
          contours: contours.size,
          errors,
        }),
      );
    }
}
if (process.argv[2]) {
  const { auditMissionArchitecture: old } = await import(pathToFileURL(resolve(process.argv[2])));
  const terrain = parseState(
    createFlatTerrain(
      256,
      256,
      {
        id: "MarSara",
        cliffs: ["MarSaraCliff0", "MarSaraCliff1"],
        textures: ["MarSaraDirt"],
        sourcePaths: [],
      },
      "MarSaraDirt",
      4,
    ),
  );
  const spec = { width: 256, height: 256, seed: 1 },
    axis = [32, 96, 160, 224];
  const plan = {
    detours: [],
    journeys: [],
    routes: [],
    landforms: [],
    sites: axis.flatMap((x) =>
      axis.map((y) => ({ id: x + "-" + y, actionArea: { x, y, radius: 10 } })),
    ),
  };
  const times = [[], []];
  for (let i = -3; i <= 40; i++) {
    if (i === 40)
      plan.landforms = [0, 1.25, 254, 256].map((x) => ({ x, y: x, id: String(x), radius: 5.25 }));
    const outputs = [];
    for (const k of i % 2 ? [1, 0] : [0, 1]) {
      const t = performance.now();
      outputs[k] = [old, current][k](spec, plan, terrain, [], [], undefined, []);
      if (i >= 0 && i < 40) times[k].push(performance.now() - t);
    }
    assert.deepStrictEqual(outputs[0], outputs[1]);
  }
  console.log(
    JSON.stringify(
      times.map((a) => {
        a.sort((x, y) => x - y);
        return { p50: a[19], p95: a[37], a };
      }),
    ),
  );
}
