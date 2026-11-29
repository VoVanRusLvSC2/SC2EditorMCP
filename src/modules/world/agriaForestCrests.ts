import { areaDistance, cliffRowsFromCells, connectedCliffCells, segmentDistance, valueNoise } from "../terrain/geometry.js";
import type { Point2 } from "../terrain/types.js";
import { poolOverlaps } from "./campaignPools.js";
import { farmClearance } from "./agriaPlanting.js";
import { shapeCliffFootprint } from "./cliffFootprint.js";
import { routeEdgeDistance, seedFor, type WorldLayout, type WorldSpec } from "./plan.js";
import type { regionalObjectivePad } from "./regionalObjective.js";
import type { Structures } from "./structures.js";

const key = (x: number, y: number) => x + "/" + y;
const gridRing = [-2, 0, 2];

function supportedCrown({ x, y }: Point2, foothills: ReadonlySet<string>) {
  return gridRing.every(dx => gridRing.every(dy => foothills.has(key(x + dx, y + dy))));
}

function fitForestShelves(foothills: readonly Point2[], crowns: Point2[][]) {
  const support = new Set(foothills.map(p => key(p.x, p.y)));
  const fitted: Point2[] = [];
  for (const crown of crowns) {
    const supported = crown.filter(p => supportedCrown(p, support));
    if (supported.length < Math.max(13, Math.ceil(crown.length * .87)) ||
        connectedCliffCells(supported).length !== 1) return;
    fitted.push(...supported);
  }
  return fitted;
}

function forestHeadlands(bounds: NonNullable<WorldSpec["playableBounds"]>, seed: number) {
  const { left, right, bottom, top } = bounds;
  const edges = [
    { origin: { x: left, y: bottom }, length: top - bottom, alongY: true, inward: 1 },
    { origin: { x: right, y: bottom }, length: top - bottom, alongY: true, inward: -1 },
    { origin: { x: left, y: bottom }, length: right - left, alongY: false, inward: 1 },
    { origin: { x: left, y: top }, length: right - left, alongY: false, inward: -1 },
  ];
  return edges.flatMap(({ origin, length, alongY, inward }, edge) => {
    const main = .48 + .17 * valueNoise(edge * 2.3, .5, seed);
    const spur = main > .5 ? main - .22 : main + .22;
    const ridge = (fraction: number, depth: number, reach: number, breadth: number) => ({
      origin, alongY, at: length * fraction, across: inward * depth, reach: reach * length, breadth,
      shear: .23 * valueNoise(edge * 1.8, depth, seed + 3),
    });
    return [
      ridge(main, 9 + 5 * valueNoise(edge * 1.2, 4, seed), .28 + .065 * valueNoise(edge * 1.3, 7, seed), 16),
      ridge(spur, 5 + 3 * valueNoise(edge * 1.8, 6, seed), .18, 11),
    ];
  });
}

export function planAgriaForestCrests(spec: WorldSpec, layout: WorldLayout, structures: Structures,
  levelAt: (x: number, y: number) => number, objective?: ReturnType<typeof regionalObjectivePad>,
) {
  const { width, height } = spec;
  const seed = seedFor(spec.seed, "Agria forest headlands");
  const bounds = spec.playableBounds ?? { left: 5, right: width - 5, bottom: 5, top: height - 5 };
  const headlands = forestHeadlands(bounds, seed);
  const bases = layout.defense?.bases ?? [];
  const gates = bases.flatMap(base => base.gates);
  const available: Point2[] = [];
  const fitShoulder = new Set<string>();
  for (let y = 3; y < height - 2; y += 2) for (let x = 3; x < width - 2; x += 2) {
    const p = { x, y };
    if (layout.routes.some(road => routeEdgeDistance(p, road) < 4.1) ||
        bases.some(base => areaDistance(base.bounds, p) > -4.4) ||
        gates.some(gate => segmentDistance(p, gate.top, gate.landing) < 6.2) ||
        structures.pools.some(pool => poolOverlaps(pool, p, 3.7)) ||
        (layout.farmPlots ?? []).some(plot => farmClearance(plot, p) < 3) ||
        layout.zones.some(zone => !zone.terrainOnly && Math.hypot(zone.center.x - x, zone.center.y - y) < 7.75) ||
        (objective && Math.hypot(objective.center.x - x, objective.center.y - y) < objective.radius + 3.2)) continue;
    if ([-3, -1, 1, 3].some(dx => [-3, -1, 1, 3].some(dy => {
      const level = levelAt(x + dx, y + dy);
      return level !== 1 && level !== 2;
    }))) continue;
    fitShoulder.add(key(x, y));
    if (x < 5 || y < 5 || x >= width - 4 || y >= height - 4) continue;
    const edge = 1 + .31 * valueNoise(x / 9.5, y / 9.5, seed + 1) + .17 * valueNoise(x / 3.9, y / 3.9, seed + 2);
    if (headlands.some(({ origin, alongY, at, across, reach, breadth, shear }) => {
      const along = (alongY ? y - origin.y : x - origin.x) - at;
      const cross = (alongY ? x - origin.x : y - origin.y) - across - along * shear;
      return Math.hypot(along / reach, cross / breadth) < edge;
    })) available.push(p);
  }
  const fronts = connectedCliffCells(available).filter(points => points.length >= 32)
    .sort((a, b) => b.length - a.length);
  const crests = [];
  for (const raw of fronts.slice(0, 4)) {
    const foothills = new Set(raw.map(p => key(p.x, p.y)));
    const crown = raw.filter(p => supportedCrown(p, foothills));
    const shelves = connectedCliffCells(crown).filter(points => points.length >= 13)
      .sort((a, b) => b.length - a.length);
    if (!shelves.length) continue;
    const crowns = shelves.slice(0, 3).map(shelf => shapeCliffFootprint(shelf, seed + 13));
    // Set the upper lip back as needed when the lower face recedes. Each
    // surviving shelf retains a connected crown and a complete native collar.
    const front = shapeCliffFootprint(raw, seed + 8, {
      allowsRecess: points => fitForestShelves(points, crowns) !== undefined,
      canGrow: p => fitShoulder.has(key(p.x, p.y)),
      maxStraightRun: 10,
    });
    const support = new Set(front.map(p => key(p.x, p.y)));
    const canopy = fitForestShelves(front, crowns)!;
    const shapedCanopy = connectedCliffCells(canopy).flatMap(shelf =>
      shapeCliffFootprint(shelf, seed + 31, { maxStraightRun: 10, canGrow: p => supportedCrown(p, support) }));
    crests.push({ cells: front.length, canopyCells: shapedCanopy.length,
      rows: cliffRowsFromCells(front), crown: cliffRowsFromCells(shapedCanopy) });
  }
  return crests;
}

type ForestCrest = ReturnType<typeof planAgriaForestCrests>[number];

export function agriaCrestProps(crests: ForestCrest[], seed: number) {
  return crests.flatMap(crest => crest.crown.flatMap(row =>
    Array.from({ length: (row.maxX - row.minX) / 2 }, (_, index) => {
      const x = row.minX + 2 * index + 1, y = row.minY + 1;
      const spacing = valueNoise(x / 6.7, y / 6.7, seed);
      return { x: x + .36 * spacing, y: y + .36 * valueNoise(x, y, seed + 5),
        actor: spacing < -.34 ? "AgriaUnderbrush" : "AgriaTree",
        scale: 1.02 + .26 * (1 + valueNoise(x, y, seed + 8)),
        rotation: Math.PI * (spacing + 1), role: "agria-crest-grove" };
    }))).sort((a, b) => valueNoise(b.x / 2.7, b.y / 2.7, seed) - valueNoise(a.x / 2.7, a.y / 2.7, seed));
}
