import { areaDistance } from "../../core/geometry.js";
import type { TerrainState } from "../terrain/operations.js";
import type { Point2, TerrainArea, TerrainOperation } from "../terrain/types.js";
import { TERRAIN_CLIFF_HOLE_BIT, TERRAIN_HIDDEN_BIT } from "../../core/formats/terrainVisibility.js";
import { poolOverlaps } from "./campaignPools.js";
import { routeEdgeDistance, smoothstep, type WorldLayout, type WorldSpec } from "./plan.js";
import type { Structures } from "./structures.js";

type Route = WorldLayout["routes"][number];
type Polygon = Extract<TerrainArea, { type: "polygon" }>;
type StoneProp = Point2 & { actor: string; scale: number; rotation: number; role: string };

function sample(route: Route, t: number) {
  let remaining = route.length * t;
  for (let i = 1; i < route.points.length; i++) {
    const a = route.points[i - 1], b = route.points[i];
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length <= .001) continue;
    if (remaining <= length || i === route.points.length - 1) {
      const axis = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
      return { origin: { x: a.x + remaining * axis.x, y: a.y + remaining * axis.y }, axis };
    }
    remaining -= length;
  }
}

function local(origin: Point2, axis: Point2, along: number, side: number): Point2 {
  return { x: origin.x + along * axis.x - side * axis.y, y: origin.y + along * axis.y + side * axis.x };
}

function court(origin: Point2, axis: Point2, length: number, width: number): Polygon {
  return { type: "polygon", points: [
    [-length, -width * .63], [-length * .66, -width], [length * .54, -width],
    [length, -width * .52], [length, width * .7], [length * .58, width],
    [-length * .55, width], [-length, width * .49],
  ].map(([along, side]) => local(origin, axis, along, side)) };
}

export function planJungleStonework(spec: WorldSpec, layout: WorldLayout, state: TerrainState, structures: Structures,
  siteClearance: (point: Point2) => number,
) {
  const routes = layout.routes.filter(route => route.stoneRoad);
  const paint: TerrainOperation[] = [];
  const props: StoneProp[] = [];
  const pads: { kind: "junction" | "wall court"; center: Point2; outline: Point2[] }[] = [];
  const dry = (p: Point2) =>
    p.x > 2 && p.y > 2 && p.x < spec.width - 2 && p.y < spec.height - 2 &&
    !structures.pools.some(pool => poolOverlaps(pool, p, 1.25)) &&
    ((state.visibility?.raw(Math.floor(p.x), Math.floor(p.y)) ?? 0) & (TERRAIN_CLIFF_HOLE_BIT | TERRAIN_HIDDEN_BIT)) === 0;
  const fits = (area: Polygon, center: Point2) => {
    const elevation = state.heights.sample(center).height;
    return [center, ...area.points].every(p => dry(p) && siteClearance(p) > .8 &&
      (state.heights.sample(p).mask & 255) === 1 && Math.abs(state.heights.sample(p).height - elevation) < .63);
  };
  const addPaint = (area: TerrainArea, texture: string, strength: number, edgeBlend: number) => {
    paint.push({ op: "texture.blend", area, texture, strength, edgeBlend });
  };
  for (const route of routes) {
    const width = Math.max(5.6, route.width + .7);
    addPaint({ type: "corridor", width: width + 2.65, points: route.points },
      "BelShirBricksSmall", .71, 1.5);
    addPaint({ type: "corridor", width, points: route.points }, "BelShirSmallTiles", .86, 1.05);
    for (const [i, t] of [.2, .49, .77].entries()) {
      const section = sample(route, t);
      if (!section) continue;
      const { origin, axis } = section;
      const heading = Math.atan2(axis.y, axis.x);
      for (const side of (i % 2 ? [-1, 1] : [1, -1])) {
        const center = local(origin, axis, 0, side * (width / 2 + 4.15));
        const area = court(center, axis, 3.9, 1.85);
        if (!fits(area, center) || area.points.some(p => layout.routes.some(road => routeEdgeDistance(p, road) < .9)) ||
            pads.some(pad => Math.hypot(pad.center.x - center.x, pad.center.y - center.y) < 7)) continue;
        pads.push({ kind: "wall court", center, outline: area.points });
        addPaint(area, "BelShirBricksLarge", .84, .82);
        props.push({ ...local(center, axis, -1.6, .5 * side), actor: "TempleWall90",
          scale: .82, rotation: heading, role: "jungle-stonework" },
          { ...local(center, axis, 2.05, .3 * side), actor: i === 1 ? "TempleStatue" : "TempleColumn",
            scale: i === 1 ? .85 : .93, rotation: heading + side * Math.PI / 2, role: "jungle-stonework" });
        break;
      }
    }
  }
  for (const zone of layout.zones) {
    const legs = routes.filter(route => route.from === zone.id || route.to === zone.id);
    if (legs.length < 2) continue;
    const direction = sample(legs[0], legs[0].from === zone.id ? .04 : .96);
    if (!direction) continue;
    for (const size of [6.2, 4.8]) {
      const area = court(zone.center, direction.axis, size, size * .87);
      if (!fits(area, zone.center)) continue;
      pads.push({ kind: "junction", center: zone.center, outline: area.points });
      addPaint(area, "BelShirBricksLarge", .75, 1.15);
      for (const route of legs) {
        const points = route.from === zone.id ? route.points : [...route.points].reverse();
        const next = points[1];
        const length = Math.hypot(next.x - zone.center.x, next.y - zone.center.y);
        const end = { x: zone.center.x + (next.x - zone.center.x) * Math.min(1, size / length),
          y: zone.center.y + (next.y - zone.center.y) * Math.min(1, size / length) };
        addPaint({ type: "corridor", width: 3.15, points: [zone.center, end] }, "BelShirSmallTiles", .73, .68);
      }
      break;
    }
  }
  return { paint, props, pads, roads: routes.map(({ from, to, length }) => ({ from, to, length })) };
}

export function stoneworkClearance(stonework: ReturnType<typeof planJungleStonework> | undefined, point: Point2) {
  return Math.min(Infinity, ...(stonework?.pads.map(pad =>
    -areaDistance({ type: "polygon", points: pad.outline }, point)) ?? []));
}

export function gradeJungleStonework(state: TerrainState, stonework: ReturnType<typeof planJungleStonework>) {
  for (const { center, outline } of stonework.pads) {
    const form: Polygon = { type: "polygon", points: outline };
    const height = state.heights.sample(center).height;
    const minX = Math.max(1, Math.floor(Math.min(...outline.map(p => p.x))));
    const maxX = Math.min(state.heights.width - 2, Math.ceil(Math.max(...outline.map(p => p.x))));
    const minY = Math.max(1, Math.floor(Math.min(...outline.map(p => p.y))));
    const maxY = Math.min(state.heights.height - 2, Math.ceil(Math.max(...outline.map(p => p.y))));
    for (let y = minY; y <= maxY; y++)
      for (let x = minX; x <= maxX; x++) {
        if ((state.heights.mask(x, y) & 255) !== 1 ||
            ((state.visibility?.raw(x, y) ?? 0) & (TERRAIN_CLIFF_HOLE_BIT | TERRAIN_HIDDEN_BIT))) continue;
        const weight = smoothstep(areaDistance(form, { x, y }) / 2);
        if (weight === 0) continue;
        const old = state.heights.z(x, y);
        state.sync!.delta(x, y, state.heights.setZ(x, y, old + weight * (height - old)) - old);
      }
  }
}
