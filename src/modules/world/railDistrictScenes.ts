import type { Point2, TerrainArea } from "../terrain/types.js";
import type { WorldLayout, WorldSpec } from "./plan.js";
import { valueNoise } from "../terrain/geometry.js";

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
  return selected;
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
  return ensembles[scene.kind].map((actors, index) => {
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
