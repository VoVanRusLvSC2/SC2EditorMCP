import { checkGroupClearance } from "../../core/groupClearance.js";
import type { ExclusionZone } from "../placement/types.js";
import type { Point2 } from "../terrain/types.js";
import { facilityFace, facilitySides, partitionSpans, type FacilityLayout } from "./facility.js";

import type { RoomPassport } from "./workstations.js";


type Space = FacilityLayout["spaces"][number];
type Terrace = FacilityLayout["terraces"][number];
type Footprint = ReturnType<typeof checkGroupClearance>;

type Side = RoomPassport["side"];
type Aisle = NonNullable<Space["aisles"]>[number];
type Sample = { side: Side; points: Point2[] };

const sideOrder = ["north", "east", "south", "west"] as const;
const opposite = { north: "south", south: "north", east: "west", west: "east" } as const;
export const rect = (minX: number, minY: number, maxX: number, maxY: number) =>
  ({ type: "rectangle", minX, minY, maxX, maxY }) as const;
export const boundsOf = (space: Space) =>
  rect(
    space.center.x - space.width / 2 + 0.65,
    space.center.y - space.height / 2 + 0.65,
    space.center.x + space.width / 2 - 0.65,
    space.center.y + space.height / 2 - 0.65,
  );
export const overlap = (a: Footprint, b: Footprint) =>
  Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX) > -0.18 &&
  Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY) > -0.18;
export const clearGap = (a: Footprint, b: Footprint) =>
  Math.hypot(
    Math.max(0, a.minX - b.maxX, b.minX - a.maxX),
    Math.max(0, a.minY - b.maxY, b.minY - a.maxY),
  );

export function partitionBounds(space: Space): ExclusionZone[] {
  return space.partitions.flatMap((part) =>
    partitionSpans(part).map(([from, to]) =>
      part.from.x === part.to.x
        ? rect(part.from.x - 0.78, from, part.from.x + 0.78, to)
        : rect(from, part.from.y - 0.78, to, part.from.y + 0.78),
    ),
  );
}

export function pattern(
  space: Space,
  passport: RoomPassport,
  side: RoomPassport["side"],
  island: boolean,
) {
  const normal = facilitySides[side];
  const halfSpan = (normal.x ? space.height : space.width) / 2;
  const halfDepth = (normal.x ? space.width : space.height) / 2;
  const direction = passport.seed % 2 ? 1 : -1;
  const offsets = [0, 0.29, -0.29, 0.56, -0.56, 0.76, -0.76];
  const depths = island
    ? [halfDepth, halfDepth - 2.3, halfDepth + 2.3, 3.3]
    : passport.activity === "circulation"
      ? [1.35, 1.8, 2.35, 3.3]
      : [2.6, 3.8, 5, 6.4];
  return depths.flatMap((depth) =>
    offsets.map((offset) => {
      const wall = facilityFace(space, side, direction * offset * halfSpan);
      return { x: wall.x - normal.x * depth, y: wall.y - normal.y * depth };
    }),
  );
}

export function containmentBays(space: Space, stair: Terrace["stairs"][number], order: Side[]): Sample[] {
  const rear = facilitySides[stair.direction];
  const lateral: Side[] = rear.x ? ["south", "north"] : ["west", "east"];
  const entrance = space.openings.find(({ side }) => lateral.includes(side))?.side;
  const sides = [
    ...new Set([
      ...(entrance ? [entrance] : []),
      ...order.filter((side) => lateral.includes(side)),
    ]),
  ];
  const half = (rear.x ? space.width : space.height) / 2;
  return sides.map((side) => {
    const outward = facilitySides[side];
    const points = [3.6, 4.2, 3.2, 4.8].flatMap((inset) =>
      [0.66, 0.56, 0.73, 0.44, 0.31].map((offset) => {
        const p = facilityFace(space, side, half * offset * (rear.x || rear.y));
        return { x: p.x - outward.x * inset, y: p.y - outward.y * inset };
      }),
    );
    return { side, points };
  });
}

export function upperPoints(area: Terrace["area"]) {
  const cx = (area.minX + area.maxX) / 2,
    cy = (area.minY + area.maxY) / 2;
  const w = area.maxX - area.minX,
    h = area.maxY - area.minY;
  return [0, -0.24, 0.24, -0.32, 0.32].flatMap((x) =>
    [0, 0.18, -0.18].map((y) => ({ x: cx + w * x, y: cy + h * y })),
  );
}

export function stationRow(
  station: { position: Point2; side: Side },
  index: number,
  cargo: boolean,
): Sample[] {
  const { position, side } = station;
  const normal = facilitySides[side];
  const direction = index % 2 ? -1 : 1;
  const offsets = cargo ? [0, 1.5, -1.5, 3, -3, 4.5, -4.5] : [0, 2.4, -2.4, 4, -4, 6, -6];
  const depths = cargo ? [0, 1.8, -1.8] : [0, -2.4, 2.4, -4.8, 4.8, -6.8, 6.8];
  return [
    {
      side,
      points: depths.flatMap((depth) =>
        offsets.map((offset) => ({
          x: position.x + normal.x * depth - normal.y * offset * direction,
          y: position.y + normal.y * depth + normal.x * offset * direction,
        })),
      ),
    },
  ];
}

export function lightAisles(aisles: Aisle[]): Aisle[] {
  const merged: Aisle[] = [];
  for (const { from, to, width } of aisles) {
    const dx = to.x - from.x,
      dy = to.y - from.y;
    const length = Math.hypot(dx, dy);
    if (!length) continue;
    const ux = dx / length,
      uy = dy / length;
    const aside = (p: Point2) => (p.x - from.x) * uy - (p.y - from.y) * ux;
    const along = (p: Point2) => (p.x - from.x) * ux + (p.y - from.y) * uy;
    let first = 0,
      last = length;
    for (let i = 0; i < merged.length;) {
      const old = merged[i];
      const a = along(old.from),
        b = along(old.to);
      if (
        old.width === width &&
        Math.abs(aside(old.from)) < 1e-6 &&
        Math.abs(aside(old.to)) < 1e-6 &&
        Math.min(a, b) <= last + 1e-6 &&
        Math.max(a, b) >= first - 1e-6
      ) {
        first = Math.min(first, a, b);
        last = Math.max(last, a, b);
        merged.splice(i, 1);
        i = 0;
      } else i++;
    }
    merged.push({
      from: { x: from.x + ux * first, y: from.y + uy * first },
      to: { x: from.x + ux * last, y: from.y + uy * last },
      width,
    });
  }
  return merged;
}

export function workApproaches(area: Footprint, wall: RoomPassport["side"], operator: boolean) {
  const cx = (area.minX + area.maxX) / 2;
  const cy = (area.minY + area.maxY) / 2;
  const length = 1.65;
  const half = 0.9;
  const aprons = {
    south: rect(cx - half, area.minY - length, cx + half, area.minY),
    north: rect(cx - half, area.maxY, cx + half, area.maxY + length),
    west: rect(area.minX - length, cy - half, area.minX, cy + half),
    east: rect(area.maxX, cy - half, area.maxX + length, cy + half),
  };
  return (
    operator
      ? [opposite[wall]]
      : [
          opposite[wall],
          ...sideOrder.filter((side) => side !== wall && side !== opposite[wall]),
          wall,
        ]
  ).map((side) => aprons[side]);
}
