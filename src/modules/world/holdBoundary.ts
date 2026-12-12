import type { WorldLayout, WorldSpec } from "./plan.js";
import { areaDistance } from "../terrain/geometry.js";
import type { TerrainOperation } from "../terrain/types.js";
import { studiedEdge } from "./vergeFinish.js";

type Point = { x: number; y: number };
export const weakHold = "indistinct_hold_boundary";

// The timer uses the lead unit's distance to the stage point. The site's
// reservation can instead be the maximum of several overlapping objectives.
export function holdFloor(spec: WorldSpec, id: string, center: Point) {
  const architecture = spec.architecture;
  const site = architecture?.sites[id];
  const c = site?.composition;
  const contract = architecture?.courts?.find((v) => v.site === id);
  const floor = spec.siteContours?.find((v) => v.zone === id && v.id === contract?.footprint);
  const zone = spec.zones.find((v) => v.id === id);
  const palette = zone?.materials;
  const stages = spec.stages?.filter((v) => v.zone === id);
  if (
    !architecture?.referenceMode ||
    !floor ||
    floor.grade ||
    floor.cliffLevel !== undefined ||
    contract?.finishes?.length ||
    !site?.actionArea ||
    c?.evidence !== "measured" ||
    !c.source ||
    !c.revision ||
    !["base", "city", "loading", "laboratory"].includes(c.role) ||
    zone?.biome !== "engineered" ||
    !palette?.continuousGround ||
    !palette.trim ||
    !palette.road ||
    stages?.length !== 1 ||
    stages[0].escortGroup ||
    stages[0].clearGroup ||
    spec.sideObjectives?.some((v) => v.zone === id)
  )
    return;
  const timer = spec.missionPack?.mechanics.find((m) => m.id === stages[0].mechanic);
  if (
    !timer ||
    timer.seconds < 2 ||
    timer.radius < 2.5 ||
    timer.radius > 5 ||
    timer.landform ||
    Math.hypot(center.x - site.actionArea.x, center.y - site.actionArea.y) > 0.01 ||
    Math.abs(timer.radius - site.actionArea.radius) > 0.01
  )
    return;
  const radius = timer.radius;
  // A signed distance to the nearest polygon edge also protects concave yards.
  if (
    areaDistance({ type: "polygon", points: floor.points }, center) < radius + 0.25 ||
    spec.siteContours?.some(
      (other) =>
        other !== floor &&
        areaDistance({ type: "polygon", points: other.points }, center) > -radius - 0.25,
    )
  )
    return;
  const rim = palette.trim,
    core = palette.road;
  if (new Set([floor.material, rim, core]).size !== 3) return;
  const outside = studiedEdge(c.source, c.revision, floor.material, rim);
  const inside = studiedEdge(c.source, c.revision, rim, core);
  if (!outside || !inside) return;
  return {
    center,
    radius,
    stage: stages[0].id,
    seconds: timer.seconds,
    role: c.role,
    rim,
    core,
    reference: {
      mission: outside.mission,
      sha: outside.sha,
      outerContacts: outside.contacts,
      innerContacts: inside.contacts,
    },
  };
}

// Use the existing 8x8 texture mask painter. No new pathing, units or scripts.
export function holdPaint(spec: WorldSpec, layout: WorldLayout): TerrainOperation[] {
  const ops: TerrainOperation[] = [];
  for (const z of spec.zones) {
    if (!z.holdApron) continue;
    const zone = layout.zones.find((t) => t.id === z.id);
    const target = zone && holdFloor(spec, z.id, zone.center);
    if (!target) throw Error("WORLD_HOLD_FLOOR_UNSUPPORTED: " + z.id);
    const { center, radius, rim, core } = target;
    if (z.holdApron === "rim") {
      // A closed stroke leaves every texel beneath the squad untouched.
      // Keep even the outer edge of the brush inside the timer radius.
      const points = Array.from({ length: 32 }, (_, i) => ({
        x: center.x + (radius - 0.45) * Math.cos((i * Math.PI) / 16),
        y: center.y + (radius - 0.45) * Math.sin((i * Math.PI) / 16),
      }));
      points.push(points[0]);
      ops.push({
        op: "texture.blend",
        area: { type: "corridor", points, width: 0.9 },
        texture: rim,
        strength: 1,
        edgeBlend: 0.125,
      });
      continue;
    }
    ops.push(
      {
        op: "texture.blend",
        area: { type: "circle", center, radius },
        texture: rim,
        strength: 1,
        edgeBlend: 0.125,
      },
      {
        op: "texture.blend",
        area: { type: "circle", center, radius: radius - 0.9 },
        texture: core,
        strength: 0.95,
        edgeBlend: 0.125,
      },
    );
  }
  return ops;
}

type Frame = {
  camera: { target: Point; pitch: number; yaw: number; distance: number };
  width: number;
  height: number;
};
// Use the same native 16:9 calibration as gameSilhouette. Sample radial
// strips on level floors only. Omit dark surroundings (including fog of war)
// from the denominator, independently of any new paint inside the radius.
export function measureHold(rgb: Uint8Array, frame: Frame, center: Point, radius: number) {
  const { width: w, height: h, camera: c } = frame;
  if (
    !Number.isSafeInteger(w) ||
    !Number.isSafeInteger(h) ||
    h < 360 ||
    w * h * 3 !== rgb.length ||
    Math.abs(w / h - 16 / 9) > 0.04 ||
    Math.abs(c.distance - 28) > 0.1 ||
    Math.abs(c.pitch - 54.8438) > 0.5 ||
    c.yaw !== 0 ||
    Math.hypot(c.target.x - center.x, c.target.y - center.y) > 0.1 ||
    !(radius >= 2.5 && radius <= 5)
  )
    return;
  const pitch = (c.pitch * Math.PI) / 180,
    focal = (h * 28) / 13.86;
  const median = (s: number[]) => s.sort((a, b) => a - b)[Math.floor(s.length / 2)];
  const patch = (j: number, r: number) => {
    const channels: number[][] = [[], [], []];
    for (let i = 1; i < 12; i++) {
      const angle = ((j + i / 12) * Math.PI) / 24;
      for (let k = -2; k <= 2; k++) {
        const dx = center.x - c.target.x + (r + k * 0.07) * Math.cos(angle);
        const dy = center.y - c.target.y + (r + k * 0.07) * Math.sin(angle);
        const scale = focal / (c.distance + dx * Math.cos(pitch));
        const u = Math.round(w / 2 - dy * scale),
          v = Math.round(h / 2 - dx * Math.sin(pitch) * scale);
        if (!(u >= 0 && u < w && v >= 0 && v < h)) return;
        for (let n = 0; n < 3; n++) channels[n].push(rgb[3 * (v * w + u) + n]);
      }
    }
    return channels.map(median);
  };
  const mean = (q: number[]) => (q[0] + q[1] + q[2]) / 3;
  const distinct = (a: number[], b: number[]) => {
    const delta = a.map((v, i) => v - b[i]);
    return Math.abs(mean(delta)) >= 10 || Math.max(...delta) - Math.min(...delta) >= 5;
  };
  let sampled = 0,
    distinctArcs = 0;
  const quadrants = [0, 0, 0, 0];
  for (let i = 0; i < 48; i++) {
    const outer = patch(i, radius + 0.52),
      rim = patch(i, radius - 0.45),
      core = patch(i, radius - 1.6);
    if (!outer || !rim || !core) return;
    if (mean(outer) < 17) continue;
    sampled++;
    if (distinct(rim, outer) && distinct(rim, core)) {
      distinctArcs++;
      quadrants[Math.floor(i / 12)]++;
    }
  }
  const status =
    sampled < 16
      ? "insufficient"
      : distinctArcs >= 0.6 * sampled && quadrants.filter((n) => n >= 3).length >= 2
        ? "distinct"
        : "weak";
  return { radius, sampled, distinctArcs, quadrants, status };
}
