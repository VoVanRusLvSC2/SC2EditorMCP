import { areaDistance } from "../../core/geometry.js";
import type { PlacementObject } from "../placement/types.js";
import type { Point2, TerrainArea } from "../terrain/types.js";
import { routeEdgeDistance } from "./worldGeometry.js";
import type {MeasuredWorldRoute} from "./worldGeometry.js";
import type {WorldSpec} from "./layoutContracts.js";

import type { planDefenseSkeleton } from "./defenseLayout.js";
import { railDistance, type RailRoute } from "./railways.js";

type Deck = Extract<TerrainArea, { type: "rectangle" }>;
type Ground = { routes: MeasuredWorldRoute[]; defense?: ReturnType<typeof planDefenseSkeleton> };
export const interchangeActor = "TrainDockingDoor";
export interface RailInterchange {
  route: string;
  entry: boolean;
  center: Point2;
  heading: number;
  decks: Deck[];
}

const edgeDepth = (p: Point2, spec: WorldSpec) =>
  Math.min(p.x, p.y, spec.width - p.x, spec.height - p.y);

export function planRailInterchanges(spec: WorldSpec, rails: RailRoute[], ground: Ground): RailInterchange[] {
  const segments = rails.flatMap(rail => rail.segments);
  const placed: RailInterchange[] = [];
  for (const rail of rails) for (const entry of [true, false]) {
    const ordered = entry ? rail.knots : [...rail.knots].reverse();
    if (edgeDepth(ordered[0], spec) > 14) continue;
    const origin = ordered[0];
    const center = ordered.find(point => Math.hypot(point.x - origin.x, point.y - origin.y) >= 8.5);
    if (!center) throw Error("WORLD_RAIL_INTERCHANGE_ROUTE_TOO_SHORT: " + rail.id);
    // M3 local +Y faces out of the playable approach. Its crossbar spans local X.
    const outward = entry ? -1 : 1;
    const heading = Math.atan2(outward * center.tangent.y, outward * center.tangent.x);
    const decks: Deck[] = [];
    for (const side of [-1, 1]) {
      const along = -7;
      const x = 2 * Math.round((center.x + along * Math.cos(heading) - 15.8 * side * Math.sin(heading)) / 2);
      const y = 2 * Math.round((center.y + along * Math.sin(heading) + 15.8 * side * Math.cos(heading)) / 2);
      const deck = { type: "rectangle" as const, minX: x - 4, minY: y - 4, maxX: x + 4, maxY: y + 4 };
      if (deck.minX < 4 || deck.minY < 4 || deck.maxX > spec.width - 4 || deck.maxY > spec.height - 4)
        continue;
      const groundIsFree = (p: Point2) =>
        railDistance(p, segments) >= 6.5 &&
        ground.routes.every(route => routeEdgeDistance(p, route) >= 3) &&
        !ground.defense?.bases.some(base => areaDistance(base.bounds, p) >= -5) &&
        !placed.some(junction => junction.decks.some(area => areaDistance(area, p) >= -3));
      const samples = [];
      for (let sy = deck.minY - 2; sy <= deck.maxY + 2; sy += 2)
        for (let sx = deck.minX - 2; sx <= deck.maxX + 2; sx += 2) samples.push({ x: sx, y: sy });
      if (samples.every(groundIsFree)) decks.push(deck);
    }
    placed.push({ route: rail.id, entry, center: { x: center.x, y: center.y }, heading, decks });
  }
  return placed;
}

export function railInterchangeScene(junction: RailInterchange, onGround: (point: Point2) => PlacementObject["position"]) {
  const { center, heading } = junction;
  const scale = junction.entry ? .86 : .81;
  const rotation = (heading + 1.5 * Math.PI) % (2 * Math.PI);
  const object: PlacementObject = {
    kind: "Doodad", catalogId: interchangeActor, position: onGround(center), rotation,
    scale: { x: scale, y: scale, z: scale }, variation: 0, flags: { HeightAbsolute: "1" },
  };
  const reserved = [-1, 1].flatMap(side => [-3, 5, 11].map(along => ({
    x: center.x + along * Math.cos(heading) - 10.7 * side * Math.sin(heading),
    y: center.y + along * Math.sin(heading) + 10.7 * side * Math.cos(heading),
    radius: 8.6,
  })));
  return { object, reserved };
}
