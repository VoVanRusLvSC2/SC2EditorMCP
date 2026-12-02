import { areaDistance, valueNoise } from "../terrain/geometry.js";
import type { TerrainState } from "../terrain/operations.js";
import type { Point2, TerrainOperation } from "../terrain/types.js";
import { routeEdgeDistance, type WorldLayout, type WorldSpec } from "./plan.js";
import { riverDepth, type Structures } from "./structures.js";

type Site = {
  kind: "dry-shelf" | "work-yard";
  scale: number;
  center: Point2;
  join: Point2;
  direction: Point2;
  accessLength: number;
  route: string;
};
const pointAt = ({center, direction}: Pick<Site, "center" | "direction">, depth: number, side: number) =>
  ({ x: center.x + direction.x * depth - direction.y * side,
    y: center.y + direction.y * depth + direction.x * side });
const distance = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y);

export function planRedstoneWaysides(state: TerrainState, spec: WorldSpec, layout: WorldLayout,
  structures: Structures, objective?: { center: Point2; radius: number }) {
  const { left, right, bottom, top } = spec.playableBounds ??
    { left: 2, right: spec.width - 2, bottom: 2, top: spec.height - 2 };
  const bases = layout.defense?.bases ?? [];
  const candidates: { site: Site; score: number }[] = [];
  for (const road of layout.routes) for (let along = 7; along < road.length - 7; along += 2.8) {
    const s = road.segments.find(s => s.length > 0 && s.offset + s.length >= along);
    if (!s) continue;
    const t = (along - s.offset) / s.length;
    const join = { x: s.from.x + s.dx * t, y: s.from.y + s.dy * t };
    for (const side of [-1, 1]) for (const accessLength of [6.8, 8.6, 10.4, 12.5, 15]) {
      const direction = { x: -side * s.dy / s.length, y: side * s.dx / s.length };
      const center = pointAt({center:join, direction}, accessLength, 0);
      if (center.x < left + 4 || center.x > right - 4 || center.y < bottom + 4 || center.y > top - 4 ||
          layout.zones.some(zone => distance(center, zone.center) < 7.4)) continue;
      const sample = state.heights.sample(center);
      const tier = sample.mask & 255;
      if (!tier) continue;
      const ground = (p: Point2, approach = false) => {
        if (p.x < left || p.x >= right || p.y < bottom || p.y >= top ||
            ((state.visibility?.raw(Math.floor(p.x), Math.floor(p.y)) ?? 0) & 5) ||
            riverDepth(p.x, p.y, structures) > .05 ||
            bases.some(base => areaDistance(base.bounds, p) > -1.25) ||
            (objective && distance(p, objective.center) < objective.radius + 1)) return false;
        const grade = state.heights.sample(p);
        return (grade.mask & 255) === tier && grade.slope < (approach ? .53 : .39) &&
          (approach || Math.abs(grade.height - sample.height) < .82);
      };
      const frame = { center, direction };
      const steps = Math.ceil(accessLength);
      if (Array.from({ length: steps + 1 }, (_, i) => -accessLength * (1 - i / steps))
        .some(a => [-.95, 0, .95].some(b => !ground(pointAt(frame, a, b), true)))) continue;
      const rimWeight = [0, 1, 2, 3, 4, 5, 6, 7].filter(i => {
        const p = { x: center.x + Math.cos(i * Math.PI / 4) * 6, y: center.y + Math.sin(i * Math.PI / 4) * 6 };
        return p.x >= 0 && p.x <= spec.width && p.y >= 0 && p.y <= spec.height &&
          (state.heights.sample(p).mask & 255) !== tier;
      }).length;
      for (const kind of ["dry-shelf", "work-yard"] as const) {
        const footprintScale = kind === "work-yard" ? 1 : .72;
        const scale = [1, .82, .67].find(size =>
          [[0, 0], [-2.7, -2.3], [-1.4, -3.4], [2.3, -3.1], [2.9, -1.5], [2.6, 2.5],
            [.7, 3.3], [-2.5, 2.8]].every(([a, b]) => {
            const p = pointAt(frame, a * size * footprintScale, b * size * footprintScale);
            return ground(p) && layout.routes.every(route => routeEdgeDistance(p, route) >= .27);
          }));
        if (scale === undefined) continue;
        const score = (kind === "dry-shelf" ? .5 * rimWeight : -.2 * rimWeight) + .7 * scale +
          .68 * valueNoise(center.x / 5, center.y / 5, spec.seed);
        candidates.push({ site: { kind, scale, center, join, direction, accessLength, route: road.from + "/" + road.to }, score });
      }
    }
  }
  const selected: Site[] = [];
  candidates.sort((a, b) => b.score - a.score);
  for (const kind of ["work-yard", "dry-shelf", "work-yard", "dry-shelf", "dry-shelf"]) {
    const next = candidates.find(({site}) => site.kind === kind && selected.every(other =>
      distance(other.center, site.center) > 13 && distance(other.join, site.join) > 8));
    if (next) selected.push(next.site);
  }
  return selected;
}

export function redstoneWaysidePaint(sites: Site[]): TerrainOperation[] {
  return sites.flatMap(site => {
    const yard = site.kind === "work-yard", scale = site.scale * (yard ? 1 : .72);
    const points = [[-2.8,-2.5],[-1.6,-3.4],[2.4,-3.2],[2.9,-1.6],[2.7,2.5],[.7,3.4],[-2.5,2.8]]
      .map(([x,y]) => pointAt(site,x*scale,y*scale));
    return [{
      op: "texture.blend", texture: "RedstoneRockyDirt", strength: .76, edgeBlend: .85,
      area: { type: "corridor", width: 2.5, points: [site.join, site.center] },
    }, {
      op: "texture.blend", texture: yard ? "RedstonePanels" : "RedstoneRough",
      strength: yard ? .89 : .83, edgeBlend: yard ? .65 : 1.1, area: { type: "polygon", points },
    }];
  });
}

export function redstoneWaysideProps(site: Site) {
  const props = site.kind === "work-yard" ? [
    {actor:"MiningBot",x:1.8,y:-2.55,scale:.82},{actor:"PipesSmallLong",x:1.3,y:2.8,scale:.82},
    {actor:"Crate",x:-.8,y:-2.7,scale:.85},{actor:"BraxisAlphaBarrels",x:-.6,y:2.7,scale:.8},
    {actor:"SpacePlatformCautionLights",x:-2.45,y:3,scale:.73},
  ] : [
    {actor:"Rock",x:1.45,y:2,scale:.56},{actor:"RedstonePlant",x:.6,y:-2.1,scale:.72},
    {actor:"BrokenGroundEdging",x:1.65,y:-2.1,scale:.61},
  ];
  return props.map(({x,y,...prop}) => ({ ...prop, ...pointAt(site, x * site.scale, y * site.scale),
    rotation: Math.atan2(site.direction.y,site.direction.x) + Math.PI / 2, role: "redstone-" + site.kind }));
}

export function redstoneWaysideAisles(sites: Site[]) {
  return sites.flatMap(site => {
    const steps = Math.ceil(site.accessLength / 1.3);
    return Array.from({length: steps + 2}, (_,i) => ({
      ...pointAt(site,-site.accessLength*(1-i/steps),0),radius:1.15,
    }));
  });
}
