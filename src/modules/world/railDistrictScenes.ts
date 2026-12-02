import type { Point2, TerrainArea } from "../terrain/types.js";
import type { WorldLayout, WorldSpec } from "./plan.js";
import { areaDistance, valueNoise } from "../terrain/geometry.js";

type Kind = "cut" | "freight" | "workshop";
type Scene = {
  kind: Kind;
  route: string;
  center: Point2;
  heading: number;
  length: number;
  width: number;
  floor: Extract<TerrainArea, { type: "polygon" }>;
  atCrossing: boolean;
  street?: string;
  innerBend?: true;
  neutralStation?: boolean;
};

function local(center: Point2, heading: number, along: number, across: number) {
  const c = Math.cos(heading),
    s = Math.sin(heading);
  return { x: center.x + c * along - s * across, y: center.y + s * along + c * across };
}

export function railDistrictScenes(
  spec: WorldSpec,
  layout: WorldLayout,
  crossings: (Point2 & { route: string })[],
  reserved: (p: Point2) => boolean,
): Scene[] {
  const selected: Scene[] = [];
  if (!spec.districtDrainage) return selected;
  const free = (p: Point2) =>
    p.x > 3 && p.y > 3 && p.x < spec.width - 3 && p.y < spec.height - 3 && !reserved(p);
  function footprint(center: Point2, heading: number, length: number, width: number) {
    if (!free(center)) return;
    const points = [
      [-1, -0.38],
      [-0.64, -0.91],
      [0.24, -1],
      [1, -0.36],
      [0.81, 0.67],
      [0.19, 1],
      [-0.76, 0.72],
    ].map(([along, across]) => local(center, heading, along * length, across * width));
    if (
      points.every(
        (p, i) =>
          free(p) &&
          free({
            x: (p.x + points[(i + 1) % points.length].x) / 2,
            y: (p.y + points[(i + 1) % points.length].y) / 2,
          }),
      )
    )
      return { type: "polygon" as const, points };
  }
  const lines = (layout.railways ?? []).flatMap((rail) => {
    const crossing = crossings.find((p) => p.route === rail.id);
    const kind: Kind =
      rail.interception?.approach === "high-cut"
        ? "cut"
        : rail.interception?.approach === "depot"
          ? "freight"
          : "workshop";
    return crossing ? [{ rail, crossing, kind }] : [];
  });
  // Secure a recognizable foreground for every objective before spending land on distant blocks.
  for (const { rail, crossing, kind } of lines) {
    const knot = rail.knots.reduce((a, b) =>
      Math.hypot(a.x - crossing.x, a.y - crossing.y) <
      Math.hypot(b.x - crossing.x, b.y - crossing.y)
        ? a
        : b,
    );
    const heading = Math.atan2(knot.tangent.y, knot.tangent.x);
    const choices = [];
    for (const radius of [9, 12, 15, 18, 21, 24])
      for (let i = 0; i < 24; i++) {
        const a = (i * Math.PI) / 12;
        const center = local(crossing, heading, radius * Math.cos(a), radius * Math.sin(a));
        for (const orientation of [heading, heading + Math.PI / 2])
          for (const length of [8, 5.5, 3.8, 2.8]) {
            const width = length * 0.55,
              floor = footprint(center, orientation, length, width);
            if (
              !floor ||
              selected.some((s) => Math.hypot(s.center.x - center.x, s.center.y - center.y) < 12)
            )
              continue;
            choices.push({
              center,
              heading: orientation,
              length,
              width,
              floor,
              score: length - 0.25 * radius,
            });
            break;
          }
      }
    const best = choices.sort((a, b) => b.score - a.score)[0];
    if (best) selected.push({ ...best, kind, route: rail.id, atCrossing: true });
  }
  for (const { rail, kind } of lines) {
    const choices = [];
    for (let i = 4; i < rail.knots.length - 4; i += 3) {
      const knot = rail.knots[i],
        before = rail.knots[i - 3].tangent,
        after = rail.knots[i + 3].tangent;
      const bend = before.x * after.y - before.y * after.x,
        heading = Math.atan2(knot.tangent.y, knot.tangent.x);
      for (const side of [-1, 1])
        for (const offset of [12, 18, 24]) {
          const center = local(knot, heading, 0, side * offset);
          const variation = valueNoise(center.x / 12, center.y / 13, spec.seed);
          const length = 8.5 + 2 * variation,
            width = 4.8 + 0.8 * variation,
            floor = footprint(center, heading, length, width);
          if (!floor) continue;
          const interior = Math.min(
            center.x,
            spec.width - center.x,
            center.y,
            spec.height - center.y,
          );
          choices.push({
            center,
            heading,
            length,
            width,
            floor,
            score:
              Math.min(1, interior / 32) +
              1.8 * side * bend +
              0.38 * variation -
              0.025 * Math.abs(offset - 15),
          });
        }
    }
    let count = 0;
    for (const choice of choices.sort((a, b) => b.score - a.score)) {
      if (
        selected.some(
          (s) => Math.hypot(s.center.x - choice.center.x, s.center.y - choice.center.y) < 19,
        )
      )
        continue;
      selected.push({
        ...choice,
        kind: [kind, "cut", "freight"][count % 3] as Kind,
        route: rail.id,
        atCrossing: false,
      });
      if (++count === 7) break;
    }
  }
  // Fill the widest gaps between rail districts with street-facing service yards.
  const yards = [];
  for (const road of layout.routes) {
    for (const seg of road.segments)
      for (let d = 3; d < seg.length; d += 4) {
        const along = d / seg.length,
          heading = Math.atan2(seg.dy, seg.dx);
        const axis = { x: seg.from.x + along * seg.dx, y: seg.from.y + along * seg.dy };
        for (const offset of [-14, 14, -10, 10]) {
          const center = local(axis, heading, 0, offset);
          const floor = footprint(center, heading, 7, 4.2);
          if (
            !floor ||
            Math.min(center.x, center.y, spec.width - center.x, spec.height - center.y) < 12
          )
            continue;
          if (
            (spec.cityRidges ?? []).some(
              (points) => areaDistance({ type: "polygon", points }, center) > -4,
            )
          )
            continue;
          const clearance = Math.min(
            48,
            ...selected.map((s) => Math.hypot(s.center.x - center.x, s.center.y - center.y)),
          );
          if (clearance < 16) continue;
          yards.push({
            center,
            heading,
            floor,
            street: road.from + "/" + road.to,
            score:
              clearance +
              0.2 * Math.min(40, center.x, center.y, spec.width - center.x, spec.height - center.y),
          });
        }
      }
  }
  let added = 0;
  for (const yard of yards.sort((a, b) => b.score - a.score)) {
    if (
      selected.some(
        (s) =>
          s.street === yard.street ||
          Math.hypot(s.center.x - yard.center.x, s.center.y - yard.center.y) < 16,
      )
    )
      continue;
    const nearest = lines.reduce(
      (best, line) => {
        const d = Math.min(
          ...line.rail.knots.map((p) => Math.hypot(p.x - yard.center.x, p.y - yard.center.y)),
        );
        return d < best.d ? { route: line.rail.id, d } : best;
      },
      { route: "", d: Infinity },
    );
    selected.push({
      ...yard,
      kind: added % 2 === 0 ? "workshop" : "freight",
      length: 7,
      width: 4.2,
      route: nearest.route,
      atCrossing: false,
      neutralStation: added === 0,
    });
    if (++added === 3) break;
  }
  if (!added) {
    const fallback =
      selected.find((s) => !s.atCrossing && s.kind === "workshop") ??
      selected.find((s) => !s.atCrossing && s.kind === "freight");
    if (fallback) fallback.neutralStation = true;
  }
  const middleLine = lines.find(({ rail }) => rail.interception?.approach === "depot");
  if (spec.districtDrainage === "dry" && middleLine) {
    const { rail } = middleLine;
    const mapCenter = { x: spec.width / 2, y: spec.height / 2 };
    const nearCenter = rail.knots.filter(p => Math.abs(p.x - mapCenter.x) < spec.width * .16);
    const crest = nearCenter.sort((a, b) => Math.abs(b.y - mapCenter.y) - Math.abs(a.y - mapCenter.y))[0];
    if (crest) {
      // Fit a maintenance yard inside the bend. Its long edge follows the corridor
      // between the bend and the nearby roads. Leave those approaches intact.
      for (const target of [.34, 1.04]) {
        const candidates = [];
        for (const approach of [target, target - .09, target + .09]) {
          for (const offset of [0, -3, 3, -6, 6, -9, 9, -12, 12]) {
            const center = { x: crest.x + offset, y: crest.y + approach * (mapCenter.y - crest.y) };
            if (selected.some(scene => Math.hypot(scene.center.x - center.x, scene.center.y - center.y) < 11))
              continue;
            for (const heading of [Math.PI / 2, 0, -.54, .54]) {
              for (const [length, width] of [[8, 4.4], [6.5, 3.6], [5, 3], [3.8, 2.6]]) {
                const floor = footprint(center, heading, length, width);
                if (!floor) continue;
                candidates.push({ center, heading, floor, length, width,
                  score: length * width - .65 * Math.abs(offset) - 5 * Math.abs(approach - target) });
                break;
              }
            }
          }
        }
        const best = candidates.sort((a, b) => b.score - a.score)[0];
        if (best) selected.push({ ...best, kind: "workshop", route: rail.id, atCrossing: false, innerBend: true });
      }
    }
  }
  return selected;
}

export function fitNeutralRailStation(scene: Scene, clear: (p: Point2, radius: number) => boolean) {
  function candidates(along: number, across: number, radius: number) {
    const target = local(scene.center, scene.heading, along, across);
    const points = [];
    for (let y = Math.floor(scene.center.y - 8); y <= scene.center.y + 8; y++)
      for (let x = Math.floor(scene.center.x - 8); x <= scene.center.x + 8; x++) {
        const point = { x, y };
        if (areaDistance(scene.floor, point) >= radius && clear(point, radius))
          points.push({ point, distance: Math.hypot(x - target.x, y - target.y) });
      }
    return points.sort((a, b) => a.distance - b.distance).map((p) => p.point);
  }
  const workers = candidates(3, -1, 0.7);
  for (const depot of candidates(-1, 0, 1.5)) {
    const crew = workers.filter((p) => Math.hypot(p.x - depot.x, p.y - depot.y) > 3);
    const first = crew[0];
    const second = first && crew.find((p) => Math.hypot(p.x - first.x, p.y - first.y) > 1.8);
    if (second)
      return [
        { id: "SupplyDepot", position: depot, radius: 1.6 },
        ...[first, second].map((position) => ({ id: "SCV", position, radius: 0.8 })),
      ];
  }
}

const ensembles = {
  cut: [
    ["RockLarge", "Rock"],
    ["Rock", "RockSmall"],
    ["TarsonisTree", "Brambles"],
    ["RockSmall", "Rubble"],
  ],
  freight: [
    ["KorhalBuildingWrecked", "RubbleBuilding"],
    ["KorhalStoreFront", "RubbleWall90"],
    ["WreckedCargoTruck", "Crate"],
    ["BraxisAlphaBarrels", "Crate"],
  ],
  workshop: [
    ["GarageLarge", "BarracksWrecked", "Garage"],
    ["SpacePlatformGenerator", "TarsonisCharger"],
    ["WreckedMule", "WreckedVehicles"],
    ["Floodlight", "BraxisAlphaBarrels"],
  ],
};
export function railDistrictEnsemble(scene: Scene) {
  const actorsBySlot = scene.innerBend
    ? [["GarageLarge", "BarracksWrecked", "Garage"], ["WreckedCargoTruck", "WreckedVehicles"],
      ["SpacePlatformGenerator", "TarsonisCharger"], ["Floodlight", "SpacePlatformBarrier"]]
    : ensembles[scene.kind];
  return actorsBySlot.map((actors, index) => {
    const slots = [
      [-2, 0],
      [5.3, 1.4],
      [2.5, -4],
      [-5.5, 3],
    ][index];
    return actors.flatMap((actor) =>
      [1, -1, 0.45].map((side) => ({
        ...local(
          scene.center,
          scene.heading,
          slots[0] * side * Math.min(1, scene.length / 7),
          slots[1] * side * Math.min(1, scene.width / 4),
        ),
        actor,
        rotation: scene.heading,
        scale:
          (index === 0 ? (scene.kind === "cut" ? 1.65 : 1.55) : index === 1 ? 1.12 : 0.84) *
          Math.min(1, scene.length / 6),
        role: "tarsonis-quarter",
      })),
    );
  });
}
