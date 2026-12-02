import type { Point2 } from "../terrain/types.js";
import type { TerrainState } from "../terrain/operations.js";
import { parseTerrainXml } from "../terrain/surface/format/terrain-params.js";
import { baseGateCount, type ZergBaseRole } from "./regionalBases.js";

export interface FortifiedGround {
  access?: { crossing: { from: Point2; to: Point2 }; rescue: { position: Point2 }[] };
  bases: {
    id: string;
    faction: "terran" | "zerg";
    zergBase?: ZergBaseRole;
    center: Point2;
    minerals: Point2[];
    support?: { id: string; position: Point2 }[];
    garrison?: { id: string; position: Point2 }[];
    gates: { center: Point2; top: Point2; landing: Point2 }[];
  }[];
}

/** Check the saved ground and native ramp records. Dynamic units use the game pathfinder. */
export function verifyDefenseGround(layout: FortifiedGround, state: TerrainState) {
  const { heights, visibility } = state;
  if (!visibility) throw Error("WORLD_DEFENSE_VISIBILITY_REQUIRED");
  const width = heights.width - 1,
    height = heights.height - 1;
  const ramps = parseTerrainXml(state.sources.get("t3Terrain.xml")!.toString("utf8")).ramps ?? [];
  const reachable = new Uint8Array(width * height),
    queue = new Int32Array(width * height);
  const cell = (p: Point2) => Math.floor(p.y) * width + Math.floor(p.x);
  const walk = (i: number) =>
    !(visibility.raw(i % width, Math.floor(i / width)) & 5) &&
    (heights.mask(i % width, Math.floor(i / width)) & 255) > 0;
  const first = cell(layout.bases[0].center);
  if (!walk(first)) throw Error("WORLD_DEFENSE_TOWNHALL_BLOCKED");
  queue[0] = first;
  reachable[first] = 1;
  let tail = 1;
  for (let head = 0; head < tail; head++) {
    const i = queue[head],
      x = i % width,
      y = Math.floor(i / width),
      z = heights.z(x, y);
    for (const [dx, dy] of [
      [0, 1],
      [0, -1],
      [1, 0],
      [-1, 0],
    ]) {
      const a = x + dx,
        b = y + dy,
        j = b * width + a;
      if (
        a < 0 ||
        a >= width ||
        b < 0 ||
        b >= height ||
        reachable[j] ||
        !walk(j) ||
        Math.abs(heights.z(a, b) - z) > 1.35
      )
        continue;
      reachable[j] = 1;
      queue[tail++] = j;
    }
  }
  function requirePoint(p: Point2, level: number, label: string) {
    if ((heights.mask(Math.round(p.x), Math.round(p.y)) & 255) !== level || !reachable[cell(p)])
      throw Error("WORLD_DEFENSE_GROUND_UNREACHABLE: " + label + " " + p.x + "," + p.y);
  }
  if (layout.access) {
    const { from, to } = layout.access.crossing;
    const steps = Math.ceil(Math.hypot(to.x - from.x, to.y - from.y));
    for (let i = 0; i <= steps; i++)
      requirePoint({ x: from.x + (to.x - from.x) * i/steps, y: from.y + (to.y - from.y) * i/steps }, 1, "crossing");
    for (const member of layout.access.rescue) requirePoint(member.position, 1, "rescue");
  }
  for (const base of layout.bases) {
    requirePoint(base.center, 2, base.id);
    if (base.gates.length !== baseGateCount(base.faction, base.zergBase))
      throw Error("WORLD_DEFENSE_GATE_COUNT: " + base.id);
    for (const g of base.gates) {
      if (
        !ramps.some(
          (r) =>
            r.hi === 2 &&
            r.lo === 1 &&
            r.frames.mid?.center[0] === g.center.x &&
            r.frames.mid.center[1] === g.center.y,
        )
      )
        throw Error("WORLD_DEFENSE_NATIVE_RAMP_MISSING: " + base.id);
      requirePoint(g.top, 2, base.id + "/top");
      requirePoint(g.landing, 1, base.id + "/landing");
      const dx = Math.sign(g.top.x - g.landing.x),
        dy = Math.sign(g.top.y - g.landing.y);
      for (let t = 0; t <= 8; t++) {
        const p = { x: g.landing.x + t * dx, y: g.landing.y + t * dy };
        if (!reachable[cell(p)]) throw Error("WORLD_DEFENSE_RAMP_AXIS_BLOCKED: " + base.id);
      }
    }
    for (const p of base.minerals) requirePoint(p, 2, base.id + "/mineral");
    for (const unit of base.support ?? [])
      if (unit.id === "VespeneGeyser") requirePoint(unit.position, 2, base.id + "/geyser");
    for (const unit of base.garrison ?? []) requirePoint(unit.position, 2, base.id + "/" + unit.id);
  }
  return {
    bases: layout.bases.length,
    ramps: layout.bases.reduce((n, b) => n + b.gates.length, 0),
    minerals: layout.bases.reduce((n, b) => n + b.minerals.length, 0),
    reachableGroundCells: tail,
  };
}
