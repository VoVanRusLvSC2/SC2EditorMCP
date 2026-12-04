import type { Point2 } from "../terrain/types.js";

type Deposit = { catalogId: string; count: number; radius: number };
type Slot = Point2 & { catalogId: string; radius: number };

export function fitResourceLine(center: Point2, hall: Point2, members: Deposit[],
  fits: (slot: Slot, front: Point2) => boolean, tierAt: (point: Point2) => number) {
  const minerals = members.filter(member => /^MineralField|^RichMineralField/.test(member.catalogId))
    .flatMap(member => Array.from({ length: member.count }, () => member));
  const gas = members.filter(member => /Geyser/.test(member.catalogId))
    .flatMap(member => Array.from({ length: member.count }, () => member));
  if (!minerals.length) return undefined;
  const baseTier = tierAt(hall);
  const bearing = Math.atan2(hall.y - center.y, hall.x - center.x);
  const shifts = Array.from({ length: 11 }, (_, i) => (i % 2 ? -1 : 1) * Math.ceil(i / 2));
  const centers = shifts.flatMap(dx => shifts.map(dy => ({ x: center.x + dx, y: center.y + dy, error: dx * dx + dy * dy })))
    .sort((a, b) => a.error - b.error);
  for (const preferBaseTier of [true, false]) for (const origin of centers) for (const angle of [0, -.16, .16, -.32, .32, -.54, .54, -.78, .78, -1.02, 1.02, -1.25, 1.25]) {
    const dx = Math.cos(bearing + angle), dy = Math.sin(bearing + angle);
    for (const spacing of [2.18, 2.38, 2.02, 1.9]) {
      const slot = (member: Deposit, along: number, depth: number): Slot => ({ catalogId: member.catalogId,
        radius: member.radius, x: Math.round(4 * (origin.x - dy * along + dx * depth)) / 4,
        y: Math.round(4 * (origin.y + dx * along + dy * depth)) / 4 });
      const ore = minerals.map((member, i) => {
        const along = (i - (minerals.length - 1) / 2) * spacing;
        return slot(member, along, along * along * .035);
      });
      const tier = preferBaseTier ? baseTier : tierAt(ore[0]);
      const fitsSlot = (at: Slot) => tierAt(at) === tier && fits(at, {
        x: at.x + dx * (at.radius + .8), y: at.y + dy * (at.radius + .8),
      });
      if (ore.some(at => !fitsSlot(at))) continue;
      const end = (minerals.length - 1) * spacing / 2 + 2.5;
      const output = [...ore];
      for (const [i, member] of gas.entries()) {
        const sign = i % 2 ? -1 : 1;
        const options = [sign, -sign].flatMap(side => [0, -1, 1, -2, 2, -3, 3, -4].flatMap(offset =>
          [-.25, -1.5, 1.5, 2.7, -2.7, 4, -4, 5].map(depth => slot(member, side * (end + offset), depth))));
        const at = options.find(point => tierAt(point) === tier && fits(point, point) && output.every(other =>
          Math.hypot(point.x - other.x, point.y - other.y) > point.radius + other.radius + .24));
        if (at) output.push(at);
      }
      if (output.length === minerals.length + gas.length) return output;
    }
  }
  return undefined;
}
