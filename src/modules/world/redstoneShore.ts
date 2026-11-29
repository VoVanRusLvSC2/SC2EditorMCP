import { cliffRowsFromCells, connectedCliffCells, valueNoise } from "../terrain/geometry.js";
import { editNativeGeometry } from "../terrain/nativeGeometry.js";
import type { TerrainState } from "../terrain/operations.js";
import type { Point2 } from "../terrain/types.js";
import { basinWaterHeight } from "./campaignPools.js";
import { seedFor, smoothstep, type WorldSpec } from "./plan.js";

const islandProfiles = {
  spine: { radii: [[4.65, 2.3], [3.55, 1.95], [2.9, 1.7]], rise: 2.45, taper: .64, envelope: 1.10 },
  shelf: { radii: [[3.6, 3.2], [2.95, 2.55], [2.25, 2.05]], rise: 1.55, taper: .43, envelope: 1.18 },
  spur: { radii: [[4.05, 2.9], [3.3, 2.5], [2.55, 2.05]], rise: 1.94, taper: .56, envelope: 1.19 },
} as const;
type IslandShape = keyof typeof islandProfiles;
const islandShapes: IslandShape[] = ["spine", "shelf", "spur"];
type Island = { center: Point2; shape: IslandShape; radii: readonly [number, number]; angle: number; area: number; peak: number };
type Candidate = { island: Island; score: number };
const distance = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y);
const plane = basinWaterHeight;
const ringAngles = Array.from({ length: 16 }, (_, i) => i * Math.PI / 8);

function islandOutline(island: Island, p: Point2) {
  const x = p.x - island.center.x, y = p.y - island.center.y;
  const c = Math.cos(island.angle), s = Math.sin(island.angle);
  const u = (x * c + y * s) / island.radii[0];
  const v = (y * c - x * s) / island.radii[1];
  const theta = Math.atan2(v, u);
  if (island.shape === "shelf")
    return (Math.abs(u) ** 3 + Math.abs(v) ** 3) ** (1 / 3) / (.93 + .07 * Math.cos(3 * theta + .5));
  if (island.shape === "spine")
    return Math.hypot(u, v - .12 * Math.sin(3.2 * u)) / (.94 + .11 * Math.cos(3 * theta) + .08 * Math.cos(6 * theta + .4));
  const bend = .43 * u * u - .11 * u;
  const notch = .18 * Math.max(0, Math.sin(theta)) ** 4;
  return Math.hypot(u, v - bend) / (.96 + .12 * Math.cos(3 * theta + .7) - notch);
}

export function shapeRedstoneShore(state: TerrainState, spec: WorldSpec, pool: Point2,
  hasLiquid: (x: number, y: number) => boolean, clearance: (p: Point2) => number,
) {
  const { width, height } = spec;
  const stride = width + 1;
  const key = (x: number, y: number) => y * stride + x;
  const seed = seedFor(spec.seed, "lava shoreline");
  const edits = new Float32Array(stride * (height + 1));
  const stone = new Float32Array(edits.length);
  const changed = new Uint8Array(edits.length);
  const grade = (x: number, y: number) => state.heights.z(x, y) + edits[key(x, y)];
  const wet = (x: number, y: number, margin = 0) => {
    if (!hasLiquid(x, y)) return false;
    const ix = Math.floor(x), iy = Math.floor(y);
    const u = x - ix, v = y - iy;
    const low = (1 - u) * grade(ix, iy) + u * grade(ix + 1, iy);
    const high = (1 - u) * grade(ix, iy + 1) + u * grade(ix + 1, iy + 1);
    return (1 - v) * low + v * high < plane - margin;
  };
  for (let y = 2; y < height - 2; y++) for (let x = 2; x < width - 2; x++) {
    const p = { x, y };
    const margin = clearance(p);
    const old = state.heights.z(x, y);
    if (margin <= .35 || (state.heights.mask(x, y) & 255) !== 1 ||
        !hasLiquid(x + .05, y + .05) || Math.abs(old - plane) > 1.1) continue;
    const bank = 1 - smoothstep(Math.abs(old - plane) / 1.16);
    const coarse = valueNoise((x + .44 * y) / 3.6, y / 4.45, seed);
    const sharp = valueNoise(x / 1.95, (y - .25 * x) / 2.05, seed + 1);
    const cut = (.94 * coarse + .53 * sharp) * bank * smoothstep((margin - .35) / 2.25);
    const i = key(x, y);
    edits[i] = cut;
    changed[i] = 1;
    stone[i] = smoothstep((cut + .12) / .69) * bank * .65;
  }
  const bankVertices = changed.reduce((n, flag, i) => n + Number(flag !== 0 && Math.abs(edits[i]) > .18), 0);

  const candidates: Candidate[] = [];
  const reach = Math.min(30, Math.floor(Math.min(width, height) * .29));
  for (let y = Math.max(5, Math.ceil(pool.y - reach)); y < Math.min(height - 5, pool.y + reach); y++) {
    for (let x = Math.max(5, Math.ceil(pool.x - reach)); x < Math.min(width - 5, pool.x + reach); x++) {
      const center = { x, y };
      if (clearance(center) < 1.55 || !wet(x, y, .29)) continue;
      const grain = valueNoise(x / 5, y / 5, seed + 4);
      for (const shape of islandShapes) {
        const profile = islandProfiles[shape];
        const angle = Math.PI * grain + (shape === "spine" ? .65 : 0);
        for (const radii of profile.radii) {
          const island: Island = { center, shape, radii, peak: plane + profile.rise + .26 * grain, angle, area: 0 };
          const radius = radii[0] * profile.envelope + 1.5;
          if (!ringAngles.every(theta => {
            const u = (radii[0] * profile.envelope + 1.25) * Math.cos(theta);
            const v = (radii[1] * profile.envelope + 1.25) * Math.sin(theta);
            const px = x + u * Math.cos(angle) - v * Math.sin(angle);
            const py = y + u * Math.sin(angle) + v * Math.cos(angle);
            return px >= 2 && py >= 2 && px < width - 2 && py < height - 2 && wet(px, py, .14);
          })) continue;
          let dryCells = 0;
          let valid = true;
          for (let py = Math.floor(y - radius); py <= y + radius && valid; py++)
            for (let px = Math.floor(x - radius); px <= x + radius; px++) {
              const p = { x: px, y: py };
              const edge = islandOutline(island, p);
              if (edge > 1.05) continue;
              const level = state.heights.mask(px, py) & 255;
              if (!wet(px, py, .13) || level !== 1 || clearance(p) < .8 ||
                  ((state.visibility?.raw(px, py) ?? 0) & 5)) {
                valid = false;
                break;
              }
              if (edge <= 1.05 - profile.taper * .57) dryCells++;
            }
          if (!valid || dryCells < 8) continue;
          island.area = dryCells;
          candidates.push({ island, score: .73 * dryCells + .48 * grain - .084 * distance(center, pool) });
          break;
        }
      }
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  const extent = (island: Island, angle: number) => islandProfiles[island.shape].envelope *
    Math.hypot(island.radii[0] * Math.cos(angle - island.angle), island.radii[1] * Math.sin(angle - island.angle));
  const hasMoat = (a: Island, b: Island) => {
    const angle = Math.atan2(b.center.y - a.center.y, b.center.x - a.center.x);
    return distance(a.center, b.center) >= extent(a, angle) + extent(b, angle) + 2.1;
  };
  // Reserve two silhouettes before choosing the last island by remaining space.
  const shortlist = islandShapes.flatMap(shape => candidates.filter(({ island }) => island.shape === shape).slice(0, 24));
  let varied: { pair: [Island, Island]; score: number } | undefined;
  for (const [i, a] of shortlist.entries()) for (const b of shortlist.slice(i + 1)) {
    if (a.island.shape === b.island.shape || !hasMoat(a.island, b.island)) continue;
    const score = a.score + b.score;
    if (!varied || score > varied.score) varied = { pair: [a.island, b.island], score };
  }
  const islands: Island[] = varied?.pair ?? [];
  while (islands.length < 3) {
    const next = candidates.find(({ island }) => islands.every(other => other.shape !== island.shape && hasMoat(other, island))) ??
      candidates.find(({ island }) => islands.every(other => hasMoat(other, island)));
    if (!next) break;
    islands.push(next.island);
  }
  for (const island of islands) {
    const { x, y } = island.center;
    const profile = islandProfiles[island.shape];
    const reach = Math.ceil(island.radii[0] * profile.envelope + .4);
    for (let py = y - reach; py <= y + reach; py++) for (let px = x - reach; px <= x + reach; px++) {
      const edge = islandOutline(island, { x: px, y: py });
      if (edge >= 1.05) continue;
      const i = key(px, py);
      const old = state.heights.z(px, py);
      const rise = smoothstep((1.05 - edge) / profile.taper);
      edits[i] = Math.max(edits[i], (island.peak - old) * rise);
      changed[i] = 1;
      stone[i] = Math.max(stone[i], smoothstep((1.05 - edge) / .53));
    }
  }
  for (let y = 1; y < height; y++) for (let x = 1; x < width; x++) {
    const i = key(x, y);
    const old = state.heights.z(x, y);
    if (changed[i]) state.sync?.delta(x, y, state.heights.setZ(x, y, old + edits[i]) - old);
  }
  return {
    islands, bankVertices,
    stone: (x: number, y: number) => stone[key(x, y)],
    altered: (x: number, y: number) => changed[key(Math.round(x), Math.round(y))] !== 0,
    dryIsland: (x: number, y: number) => islands.some(island => islandOutline(island, { x, y }) < .79) &&
      state.heights.sample({ x, y }).height >= plane + .12,
  };
}

export function fitSharpLavaBanks(state: TerrainState, spec: WorldSpec, lake: Point2, cliffSet: number,
  hasLiquid: (x: number, y: number) => boolean, clearance: (p: Point2) => number, islands: Island[],
) {
  const { width, height } = spec;
  const level = (x: number, y: number) => state.heights.mask(x, y) & 255;
  const submerged = (p: Point2) => hasLiquid(p.x, p.y) && state.heights.sample(p).height < plane - .1;
  const seed = seedFor(spec.seed, "faceted lava banks");
  const rimCells: { p: Point2; face: Point2; reach: number }[] = [];
  for (let y = 7; y < height - 6; y += 2) for (let x = 7; x < width - 6; x += 2) {
    const p = { x, y };
    if (distance(p, lake) > 35 || clearance(p) < 1.55 ||
        islands.some(island => distance(p, island.center) < island.radii[0] * 1.2 + 4.2)) continue;
    const verge = [-1, 1].flatMap(dy => [-1, 1].map(dx => ({ x: x + dx, y: y + dy })));
    if (verge.some(q => submerged(q) || level(q.x, q.y) !== 1 || clearance(q) < .66)) continue;
    if ([-3, -1, 1, 3].some(dx => [-3, -1, 1, 3].some(dy => level(x + dx, y + dy) === 0))) continue;
    let shore: { face: Point2; reach: number } | undefined;
    for (const r of [2.4, 3.25, 4.2, 5.3]) {
      const theta = ringAngles.find(a => submerged({ x: x + r * Math.cos(a), y: y + r * Math.sin(a) }));
      if (theta === undefined) continue;
      shore = { face: { x: Math.cos(theta), y: Math.sin(theta) }, reach: r };
      break;
    }
    if (shore) rimCells.push({ p, ...shore });
  }
  const options = rimCells.flatMap(({ p, face, reach }) => {
    const twist = valueNoise(p.x / 3.8, p.y / 3.8, seed);
    return [3.7, 5.6, 6.6].flatMap(length => {
      const nearby = rimCells.map(cell => cell.p).filter(q => {
        const dx = q.x - p.x, dy = q.y - p.y;
        const along = (dx * face.y - dy * face.x) / length;
        const across = (dx * face.x + dy * face.y + .8 * along * twist) / 3.45;
        // The cap has a tapered point and an inset behind it.
        return Math.abs(along) + .71 * Math.abs(across) + .16 * Math.abs(along - across) <
          1.1 + .13 * valueNoise(q.x / 2.7, q.y / 2.7, seed + 3);
      });
      const branch = connectedCliffCells(nearby).find(group => group.includes(p));
      if (!branch || branch.length < 3 || !branch.some(q => q.x !== p.x) || !branch.some(q => q.y !== p.y)) return [];
      const score = Math.min(branch.length, 9) * 1.65 - .7 * reach + twist - .11 * distance(p, lake);
      return [{ center: p, area: branch.length * 4, rows: cliffRowsFromCells(branch), score }];
    });
  });
  const banks: { center: Point2; area: number; rows: ReturnType<typeof cliffRowsFromCells> }[] = [];
  for (const { center, area, rows } of options.sort((a, b) => b.score - a.score)) {
    if (banks.length >= 3) break;
    if (banks.some(bank => distance(bank.center, center) < 10.3)) continue;
    for (const row of rows) editNativeGeometry(state, { op: "cliff.paint", area: row, parameters: { cliffSet, level: 2 } });
    banks.push({ center, area, rows });
  }
  return banks;
}

export function redstoneIslandProps(islands: Island[]) {
  return islands.flatMap(({ center, angle, area, shape }) => [
    { ...center, actor: shape === "shelf" ? "Rock" : "RedstoneRockSpiresNoBase",
      scale: area >= 16 ? .78 : .59, rotation: angle, role: "redstone-lava-island" },
    { ...center, actor: shape === "shelf" ? "RockSmall" : "Rock",
      scale: area >= 16 ? .72 : .55, rotation: angle + .85, role: "redstone-lava-island" },
    ...[-1, 1].map(side => ({
      x: center.x + 1.24 * side * Math.cos(angle), y: center.y + 1.24 * side * Math.sin(angle),
      actor: "RockSmall", scale: .52, rotation: angle + side, role: "redstone-lava-island",
    })),
  ]);
}
