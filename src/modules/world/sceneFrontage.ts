import { propFrame } from "./gameSilhouette.js";
import { rampStudies } from "./rampStudies.js";
import { jointPlacement } from "./jointPlacement.js";
import { measuredFacing } from "./facings.js";
import type { WorldLayout } from "./plan.js";
import { placeLinkedDecor } from "./linkedDecor.js";
import { areaDistance } from "../../core/geometry.js";
type Args = Parameters<typeof placeLinkedDecor>;
type XY = { x: number; y: number };
type Group = WorldLayout["decorGroups"][number];
const motifs: Record<string, { purpose: string; runs: string[][] }[]> = {
  city: [
    {
      purpose: "street frontage",
      runs: [
        ["ColonistHutDoodad", "PortZionStorage"],
        ["PortZionStorage", "PortZionBarrel"],
        ["ColonistHutDoodad", "PortZionTires"],
        ["PortZionStorage"],
        ["ColonistHutDoodad"],
        ["Garage"],
      ],
    },
    {
      purpose: "market delivery bay",
      runs: [
        ["WreckedMule", "PortZionBarrel", "PortZionBarrel"],
        ["PortZionBarrel", "PortZionBarrel", "PortZionTires"],
        ["BraxisAlphaBarrels", "SignsWarning"],
      ],
    },
    {
      purpose: "lit checkpoint",
      runs: [
        ["Floodlight", "SpacePlatformBarrier"],
        ["SignsWarning", "PortZionTires"],
        ["Floodlight"],
      ],
    },
  ],
  laboratory: [
    {
      purpose: "paired tanks",
      runs: [
        ["WaterTankTall", "WaterTankTall"],
        ["SupplyTanks", "WaterTank"],
        ["WaterTankTall", "PipesCorner"],
        ["WaterTankTall"],
        ["WaterTank"],
      ],
    },
    {
      purpose: "heat exchange",
      runs: [
        ["FanVent", "FanVent", "PipesShort"],
        ["FanVent", "PipesShort"],
        ["PipesStack", "PipesCorner"],
        ["FanVent"],
        ["PipesSmallLong", "PipesSmallCorner", "PipesSmallLong"],
        ["PipesSmallCorner", "PipesSmallLong"],
      ],
    },
    {
      purpose: "power controls",
      runs: [
        ["ValhallaCabinet", "CableLight", "ValhallaCabinet"],
        ["ValhallaCabinet", "CableLight"],
        ["PowerLine", "CableLight"],
        ["ValhallaCabinet"],
      ],
    },
  ],
  loading: [
    {
      purpose: "freight staging",
      runs: [
        ["PipesStack", "PipesStack", "BraxisAlphaBarrels"],
        ["PipesStack", "PipesStack"],
        ["PipesStack", "PipesCorner"],
        ["BraxisAlphaBarrels", "PortZionBarrel"],
        ["PortZionBarrel", "PortZionBarrel"],
      ],
    },
    {
      purpose: "landing guide",
      runs: [
        ["LandingLights", "LandingLights", "LandingLights"],
        ["LandingLights", "LandingLights"],
      ],
    },
    {
      purpose: "haulage",
      runs: [["WreckedMule", "PipesStack"], ["WreckedMule", "PortZionTires"], ["WreckedMule"]],
    },
  ],
  base: [
    {
      purpose: "fuel reserve",
      runs: [
        ["SupplyTanks", "PipesShort"],
        ["WaterTank", "PipesShort"],
        ["SupplyTanks"],
        ["BraxisAlphaBarrels", "SignsWarning"],
        ["PortZionBarrel", "PortZionBarrel"],
      ],
    },
    {
      purpose: "maintenance",
      runs: [
        ["PipesStack", "PipesCorner"],
        ["PipesStack"],
        ["PipesSmallLong", "PipesSmallCorner"],
        ["ValhallaCabinet", "CableLight"],
        ["PipesShort"],
      ],
    },
  ],
};
// Choose a functional layout before solving. Never report a gate as a vehicle
// or an apron as a tank reserve. Authored groups are independent of this pass.
export function frontageProgram(role: string, palette: readonly string[], landmark?: string) {
  if (!Object.hasOwn(motifs, role)) return [];
  const has = (id: string) => palette.includes(id);
  if (
    role === "loading" &&
    !has("LandingLights") && !has("WreckedMule") &&
    has("AlarmLight") && has("SignsWarning") && has("SpacePlatformBarrier")
  ) {
    return [
      motifs.loading[0],
      { purpose: "gate signal", runs: [["AlarmLight", "SignsWarning"]] },
      {
        purpose: "access control",
        runs: [["SpacePlatformBarrier", "ValhallaCamera"], ["SpacePlatformBarrier"]],
      },
    ];
  }
  if (role === "base" && landmark === "AircraftAssembly" && has("LandingLights"))
    return [{ purpose: "apron guidance", runs: motifs.loading[1].runs }, motifs.base[1]];
  return motifs[role];
}
// Keep original preference ranks when a dependency removes a larger alternative.
export function frontageRuns(role: string, part: number, palette: readonly string[], landmark?: string) {
  return (frontageProgram(role, palette, landmark)[part]?.runs ?? [])
    .map((run, priority) => ({ run: run.slice(), priority }))
    .filter(({ run }) => run.every((actor) => palette.includes(actor)));
}

export function frontageAxes(from: XY, center: XY) {
  const dx = from.x - center.x,
    dy = from.y - center.y,
    length = Math.hypot(dx, dy);
  if (length < 1) return;
  const x = dx / length,
    y = dy / length;
  return {
    heading: (Math.atan2(y, x) * 180) / Math.PI,
    offset: (along: number, side: number) => ({ x: x * along - y * side, y: y * along + x * side }),
  };
}
export function flankPreference(source: string, sha: string | undefined, width: number) {
  if (!sha) return;
  const study = rampStudies.find((r) => r.id === source && r.objectsSha === sha);
  if (!study || study.sides < 4) throw Error("WORLD_RAMP_STUDY_MISMATCH: " + source);
  return {
    source,
    objectsSha: sha,
    terrainSha: study.terrainSha,
    observations: study.sides,
    median: study.lateral,
    target: Math.max(width / 2 + 1.5, study.lateral),
    basis: "pivots beside a ramp axis, applied to the court approach",
  };
}
// Soft framing envelope for the ordinary 16:9 overview in world.verify.
// The eye is west of the target. Elevation and forward distance both move
// a roof towards the top edge. A fresh capture is still required.
export function gameFrameCost(
  center: XY,
  footprint: XY & { radius: number },
  roof: number,
  groundDelta: number,
) {
  const dx = footprint.x - center.x,
    dy = footprint.y - center.y,
    r = footprint.radius;
  const sin = Math.sin((55 * Math.PI) / 180),
    cos = Math.cos((55 * Math.PI) / 180);
  let outside = 0;
  for (const x of [dx - r, dx + r])
    for (const z of [groundDelta, groundDelta + Math.max(0, roof)]) {
      const depth = 28 + x * cos - z * sin;
      if (depth <= 0) return 5;
      const apparent = 28 / depth;
      const top = Math.abs(x * sin + z * cos) * apparent;
      const side = (Math.abs(dy) + r) * apparent;
      outside = Math.max(outside, top - 5.8, (side - 10.3) * 0.65);
    }
  return Math.min(5, outside);
}

// Prefer a complete run in the calibrated camera to a larger clipped one.
// Keep partial candidates for the joint solver if clearance rules exclude all others.
export function frontagePenalty(f: { cost: number; rim: number; outside: number }) {
  return f.cost * 1.6 + (f.rim + f.outside > 0 ? 40 : 0) + f.rim * 4 + f.outside * 7;
}

type Decision = {
  framing?: { policy: "east28"; cost: number; rim: number; outside: number };
  flank?: NonNullable<ReturnType<typeof flankPreference>> & { origin: XY; normal: XY };
  site: string;
  id: string;
  purpose: string;
  attempts: number;
  status: "placed" | "unresolved";
  reason?: string;
  actors?: string[];
  positions?: XY[];
  rotations?: number[];
  orientation?: string[];
  feasible?: number;
  nodes?: number;
};
export async function sceneFrontage(args: Args, types: Set<string>, limit: number) {
  const [spec, plan, structures, surface, model, used, fit] = args;
  const decisions: Decision[] = [];
  const objects: Awaited<ReturnType<typeof placeLinkedDecor>>["objects"] = [];
  const groups: Awaited<ReturnType<typeof placeLinkedDecor>>["groups"] = [];
  const reserved = new Set(plan.decorGroups.map((g) => g.id));
  const cost = new Set(types);
  for (const [index, zone] of plan.zones.entries()) {
    const site = spec.architecture?.sites[zone.id];
    if (!site?.composition?.frontage) continue;
    const entry = resolveFrontageEntry(args,index,zone,site.composition.role,decisions);
    if (!entry) continue;
    const {role,program,floor,approach,axes,id}=entry;
    // From the entry, keep the approach open and stage the largest group
    // across the aisle from the authored landmark. Subsequent runs alternate.
    const flank = flankPreference(
      site.composition.source,
      site.composition.rampStudy,
      approach.width,
    );
    const lm = zone.landmark?.offset;
    const left = axes.offset(0, 1);
    const first = lm && lm.x * left.x + lm.y * left.y > 0 ? -1 : 1;
    type Option = {
      result: Awaited<ReturnType<typeof placeLinkedDecor>>;
      run: string[];
      footprints: Args[5];
      rank: number;
      framing?: Decision["framing"];
      orientation: string[];
    };
    const domains: Option[][] = [];
    const requested: Decision[] = [];
    const scratch = used.slice();
    for (const [part, motif] of program.entries()) {
      const d: Decision = {
        site: zone.id,
        id: id + "Run" + part,
        ...(flank && { flank: { ...flank, origin: zone.center, normal: left } }),
        purpose: motif.purpose,
        status: "unresolved",
        attempts: 0,
      };
      decisions.push(d);
      requested.push(d);
      const options: Option[] = [];
      domains.push(options);
      if (reserved.has(d.id)) {
        d.reason = "Author group ID reserved";
        continue;
      }
      const side = part === 1 ? -first : first;
      for (const refine of [false, true]) {
        if (
          refine &&
          (site.composition.gameFrame !== "east28" ||
            options.some((o) => o.framing && !o.framing.rim && !o.framing.outside))
        )
          break;
        for (const { priority, run } of frontageRuns(role, part, zone.actors, zone.landmark?.actor)) {
          if (new Set([...cost, ...run]).size > limit) {
            d.reason = "Palette budget";
            continue;
          }
          variants: for (const s of [side, -side])
            for (const beyond of new Set(
              refine
                ? [2, 2.4, 3, 3.8, 4.4, 5.1, 5.7]
                : [2.4, 3.8, 5.1, 6.4, 7.8, ...(flank ? [flank.target - approach.width / 2] : [])],
            ))
              for (const a of refine ? [-4, -2, -1, 1, 3, 5, 7] : [-3, 0, -5, 2, 4, -7, 6, 8, -9]) {
                const offset = axes.offset(a, s * (approach.width / 2 + beyond));
                const group: Group = {
                  id: d.id,
                  zone: zone.id,
                  formation: "run",
                  gap: run.every((actor) => actor === "LandingLights") ? 1.7 : 0.35,
                  tolerance: 0,
                  placement: { kind: "anchor", offset, heading: axes.heading },
                  members: run.map((actor) => {
                    const measured = measuredFacing(actor, 0, spec.missionPack?.facings);
                    const angle = measured ? -s * 90 - measured.frontDegrees : 0;
                    return {
                      actor,
                      variation: 0,
                      count: 1,
                      rotationOffset: ((angle + 540) % 360) - 180,
                    };
                  }),
                };
                d.attempts++;
                try {
                  const result = await placeLinkedDecor(
                    spec,
                    { ...plan, decorGroups: [group] },
                    structures,
                    surface,
                    model,
                    scratch,
                    (footprints) => {
                      for (const p of footprints) {
                        if (areaDistance(floor.area, p) < p.radius * 0.6) return false;
                        if (
                          site.actionArea &&
                          Math.hypot(p.x - site.actionArea.x, p.y - site.actionArea.y) <
                            site.actionArea.radius + p.radius + 0.4
                        )
                          return false;
                        if (
                          site.scene?.actorCaps &&
                          run.some((actor) => Object.hasOwn(site.scene!.actorCaps!, actor))
                        )
                          return false;
                      }
                      return true;
                    },
                  );
                  const footprints = scratch.splice(used.length);
                  let framing: Decision["framing"];
                  if (site.composition.gameFrame === "east28") {
                    const ground = surface.heights.sample(zone.center).height;
                    let cost = 0,
                      rim = 0,
                      outside = 0;
                    for (const [i, p] of footprints.entries()) {
                      const asset = await model(run[i], 0);
                      if (!asset) throw Error("WORLD_FRONTAGE_MODEL_CHANGED");
                      const roof = asset.measured.measurement.bounds.max[2];
                      const { position, rotation } = result.objects[i];
                      const view = propFrame(
                        [zone.center.x, zone.center.y, ground],
                        {
                          at: [position.x, position.y, position.z ?? ground],
                          rotation: rotation ?? 0,
                          scale: [1, 1, 1],
                        },
                        asset.measured.measurement.bounds,
                      );
                      if (view === "rim") rim++;
                      if (view === "outside") outside++;
                      cost = Math.max(
                        cost,
                        gameFrameCost(
                          zone.center,
                          p,
                          roof,
                          surface.heights.sample(p).height - ground,
                        ),
                      );
                    }
                    framing = { policy: "east28", cost, rim, outside };
                  }
                  const rank =
                    priority * 5 +
                    (s === side ? 0 : 1) +
                    Math.abs(a - (part === 2 ? 3 : -2)) * 0.08 +
                    Math.abs(beyond - (flank ? flank.target - approach.width / 2 : 3.8)) * 0.25 +
                    (framing
                      ? frontagePenalty(framing)
                      : Math.max(0, Math.abs(offset.y) - 4) * 0.7);
                  options.push({
                    run,
                    result,
                    footprints,
                    rank,
                    framing,
                    orientation: run.map(
                      (actor) =>
                        measuredFacing(actor, 0, spec.missionPack?.facings)?.source ?? "unknown",
                    ),
                  });
                } catch (e) {
                  if (!(e instanceof Error)) throw e;
                  if (e.message.startsWith("WORLD_DECOR_GROUP_ASSET_UNAVAILABLE")) {
                    d.reason = e.message;
                    break variants;
                  }
                  if (!e.message.startsWith("WORLD_DECOR_GROUP_NO_CLEARANCE")) throw e;
                  d.reason = "No clearance for this run on the court";
                }
              }
        }
      }
      d.feasible = options.length;
      options.sort((a, b) => a.rank - b.rank);
      if (!options.length) d.reason ??= "No matching actors in local palette";
    }
    // Try all requested functions together before dropping a secondary one.
    // The final clearance callback updates the court only for a complete fit.
    const masks = Array.from({ length: (1 << domains.length) - 1 }, (_, i) => i + 1).sort(
      (a, b) =>
        b.toString(2).replaceAll("0", "").length - a.toString(2).replaceAll("0", "").length ||
        a - b,
    );
    let remaining = 2400;
    for (const mask of masks) {
      const ids = domains.map((_, i) => i).filter((i) => mask & (1 << i));
      if (ids.some((i) => !domains[i].length)) continue;
      const selection = jointPlacement(
        ids.map((i) => domains[i]),
        (a, b) =>
          a.footprints.every((p) =>
            b.footprints.every(
              (q) => Math.hypot(p.x - q.x, p.y - q.y) >= p.radius + q.radius + 0.15,
            ),
          ),
        remaining,
        (chosen) => {
          const all = [...chosen.values()];
          if (new Set([...cost, ...all.flatMap((v) => v.run)]).size > limit) return false;
          return fit?.(all.flatMap((v) => v.footprints)) ?? true;
        },
      );
      remaining -= selection.nodes;
      if (selection.status === "budget_exhausted") break;
      if (selection.status !== "solved") continue;
      for (const [k, v] of selection.selected) {
        const d = requested[ids[k]];
        objects.push(...v.result.objects);
        groups.push(...v.result.groups);
        used.push(...v.footprints);
        v.run.forEach((actor) => cost.add(actor));
        d.actors = v.run;
        if (v.framing) d.framing = v.framing;
        d.rotations = v.result.objects.map((o) => o.rotation ?? 0);
        d.orientation = v.orientation;
        d.positions = v.result.objects.map((o) => ({ x: o.position.x, y: o.position.y }));
        d.status = "placed";
        delete d.reason;
      }
      break;
    }
    for (const d of requested) {
      d.nodes = 2400 - remaining;
      if (d.status === "unresolved" && d.feasible)
        d.reason = remaining <= 0 ? "budget_exhausted" : "No joint fit with higher priority groups";
    }
  }
  return { objects, groups, decisions };
}

// Match the entire request set before accepting a successful partial result.
// Each saved object may witness only one member of a single run.
export function readFrontage(
  spec: Args[0],
  decisions: Decision[],
  objects: Pick<
    import("../placement/document.js").PlacedObjectRecord,
    "kind" | "catalogId" | "id" | "position" | "rotation" | "variation"
  >[],
) {
  const expected = new Map<string, string>();
  for (const [index, zone] of spec.zones.entries()) {
    const scene = spec.architecture?.sites[zone.id]?.composition;
    if (!scene?.frontage) continue;
    const rules = Object.hasOwn(motifs, scene.role) ? motifs[scene.role] : [];
    const prefix = "Frontage" + index;
    const court = spec.architecture?.courts?.find((c) => c.site === zone.id);
    if (
      !rules.length ||
      !court ||
      !court.approaches[0] ||
      !spec.siteContours?.some((c) => c.id === court.footprint)
    )
      expected.set(prefix, zone.id);
    else rules.forEach((_, i) => expected.set(prefix + "Run" + i, zone.id));
  }
  const claimed = new Set<number>();
  const results = decisions.map((d) => {
    if (expected.get(d.id) !== d.site) throw Error("WORLD_FRONTAGE_UNEXPECTED: " + d.id);
    expected.delete(d.id);
    if (d.status === "unresolved" && d.reason) return { ...d, objectIds: [] };
    if (
      d.status !== "placed" ||
      !d.actors?.length ||
      d.positions?.length !== d.actors.length ||
      d.rotations?.length !== d.actors.length
    )
      throw Error("WORLD_FRONTAGE_EVIDENCE: " + d.id);
    const observed: number[] = [];
    const objectIds = d.actors.map((actor, i) => {
      const p = d.positions![i],
        angle = d.rotations![i];
      const matches = objects.filter((o) => {
        if (o.kind !== "ObjectDoodad" || o.catalogId !== actor || Number(o.variation ?? 0) !== 0)
          return false;
        const [x, y] = (o.position ?? "").split(",").map(Number);
        const delta = Number(o.rotation ?? 0) - angle;
        return (
          Math.hypot(p.x - x, p.y - y) < 0.001 &&
          Math.abs(Math.atan2(Math.sin(delta), Math.cos(delta))) < 0.001
        );
      });
      const id = matches[0]?.id;
      if (matches.length !== 1 || id === undefined || claimed.has(id))
        throw Error("WORLD_FRONTAGE_READBACK: " + d.id + "/" + actor);
      if (d.flank) {
        const { origin, normal } = d.flank;
        const [x, y] = matches[0].position!.split(",").map(Number);
        observed.push(Math.abs((x - origin.x) * normal.x + (y - origin.y) * normal.y));
      }
      claimed.add(id);
      return id;
    });
    return {
      ...d,
      objectIds,
      ...(d.flank && {
        observedLateral: observed,
        pivotDeviation: Math.abs(observed[0] - d.flank.target),
      }),
    };
  });
  if (expected.size) throw Error("WORLD_FRONTAGE_MISSING: " + [...expected.keys()].join(","));
  return results;
}

function resolveFrontageEntry(
  [spec,,structures]: Args, index:number, zone:Args[1]["zones"][number],
  role:Parameters<typeof frontageProgram>[0], decisions:Decision[],
) {

    const program = frontageProgram(role, zone.actors, zone.landmark?.actor);
    const court = spec.architecture?.courts?.find((c) => c.site === zone.id);
    const floor = structures.contours.find((c) => c.id === court?.footprint);
    const approach = court?.approaches[0];
    const from = approach?.points.at(-2);
    const axes = from && frontageAxes(from, zone.center);
    const id = "Frontage" + index;
    if (!axes && floor && approach && Object.hasOwn(motifs, role)) {
      program.forEach(({ purpose }, i) =>
        decisions.push({
          site: zone.id,
          id: id + "Run" + i,
          purpose,
          status: "unresolved",
          reason: "No stable entry axis",
          attempts: 0,
        }),
      );
      return;
    }
    if (!axes || !floor || !approach || !Object.hasOwn(motifs, role)) {
      decisions.push({
        site: zone.id,
        id,
        purpose: role,
        status: "unresolved",
        reason: "No supported court and approach",
        attempts: 0,
      });
      return;
    }
  return {role,program,floor,approach,axes,id};
}
