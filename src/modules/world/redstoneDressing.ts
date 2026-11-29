import { areaDistance, valueNoise } from "../terrain/geometry.js";
import type { TerrainState } from "../terrain/operations.js";
import type { Point2, TerrainOperation } from "../terrain/types.js";
import { nearPoolShore, poolOverlaps, type CampaignPool } from "./campaignPools.js";
import { routeEdgeDistance, type WorldSpec, type WorldLayout } from "./plan.js";
import type { RedstoneRidge } from "./redstoneRidges.js";

function* cliffFeet(width: number, height: number, levelAt: (x: number, y: number) => number,
) {
  const level = (x: number, y: number) => [
    levelAt(x - 1, y - 1), levelAt(x + 1, y - 1),
    levelAt(x - 1, y + 1), levelAt(x + 1, y + 1),
  ];
  for (let y = 5; y < height - 5; y += 2) for (let x = 5; x < width - 5; x += 2) {
    const corners = level(x, y);
    const low = Math.min(...corners);
    if (corners.filter(entry => entry === low + 1).length < 2 ||
        corners.some(entry => entry > low + 1)) continue;
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      if (level(x + 2 * dx, y + 2 * dy).every(entry => entry === low)) yield { x, y, dx, dy, low };
    }
  }
}

export function redstoneCliffDressing(width: number, height: number,
  levelAt: (x: number, y: number) => number, seed: number,
) {
  const sites = [];
  for (const { x, y, dx, dy } of cliffFeet(width, height, levelAt)) {
    const seam = valueNoise(x / 7, y / 7, seed);
    const detail = valueNoise(x / 3, y / 3, seed + 5);
    const lateral = detail * .45;
    for (const offset of [0, 1.2]) {
      const setback = 2.25 + .4 * (1 + seam) + offset;
      sites.push({ rank: seam + .4 * detail - .36 * offset, prop: {
        x: x + dx * setback - dy * lateral,
        y: y + dy * setback + dx * lateral,
        actor: "BrokenGroundEdging", scale: .65 + .17 * (1 + detail),
        rotation: Math.atan2(dy, dx) + Math.PI / 2 + .22 * detail,
        role: "redstone-cliff-edge",
      } });
    }
  }
  return sites.sort((a, b) => b.rank - a.rank).map(site => site.prop);
}

type TalusPatch = { center: Point2; direction: Point2; cliff: Point2; scale: number };
const offsetTalus = ({ center, direction }: TalusPatch, down: number, across: number): Point2 =>
  ({ x: center.x + direction.x * down - direction.y * across,
    y: center.y + direction.y * down + direction.x * across });
const talusOutline = (patch: TalusPatch) => [[-2.25, -1.7], [.4, -2.55], [2.65, -2.0],
  [3.05, .65], [1.1, 2.4], [-2.1, 1.35]]
  .map(([down, across]) => offsetTalus(patch, down * patch.scale, across * patch.scale));

export function planRedstoneTalus(state: TerrainState, spec: WorldSpec, layout: WorldLayout,
  pools: CampaignPool[], objective?: { center: Point2; radius: number },
) {
  const { width, height, seed } = spec;
  const { left, right, bottom, top } = spec.playableBounds ?? { left: 2, right: width - 2, bottom: 2, top: height - 2 };
  const levelAt = (x: number, y: number) => state.heights.mask(x, y) & 255;
  const roadEdge = (point: Point2) => Math.min(...layout.routes.map(route => routeEdgeDistance(point, route)));
  const candidates: { patch: TalusPatch; rank: number }[] = [];
  for (const { x, y, dx, dy, low } of cliffFeet(width, height, levelAt)) {
    for (const distance of [3.45, 4.4, 5.2, 6.15]) {
      const center = { x: x + dx * distance, y: y + dy * distance };
      const edge = roadEdge(center);
      if (edge < 3.7 || edge > 23 || center.x < left + 7 || center.x > right - 7 ||
          center.y < bottom + 7 || center.y > top - 7 ||
          pools.some(pool => poolOverlaps(pool, center, 6)) ||
          layout.defense?.bases.some(base => areaDistance(base.bounds, center) > -6) ||
          layout.zones.some(zone => Math.hypot(zone.center.x - center.x, zone.center.y - center.y) < 9) ||
          objective && Math.hypot(objective.center.x - center.x, objective.center.y - center.y) < objective.radius + 6)
        continue;
      if (levelAt(Math.round(center.x), Math.round(center.y)) !== low || state.heights.sample(center).slope > .36) continue;
      const grain = valueNoise(x / 11, y / 11, seed);
      const patch = { center, cliff: { x, y }, direction: { x: dx, y: dy }, scale: .83 + .14 * (1 + grain) };
      const outline = talusOutline(patch);
      if (outline.some((point, i) => {
        const next = outline[(i + 1) % outline.length];
        return roadEdge(point) < 2.3 || roadEdge({ x: (point.x + next.x) / 2, y: (point.y + next.y) / 2 }) < 2.3;
      })) continue;
      const stable = redstoneTalusProps([patch], true).filter(prop => {
        const { slope, height } = state.heights.sample(prop);
        return slope <= .33 && [[-.7, 0], [.7, 0], [0, -.7], [0, .7]].every(([x, y]) =>
          Math.abs(state.heights.sample({ x: prop.x + x, y: prop.y + y }).height - height) < .55);
      }).length;
      if (stable < 3) continue;
      candidates.push({ patch, rank: grain + .16 * stable - .055 * Math.abs(edge - 8.5) - .1 * (distance - 3.45) });
      break;
    }
  }
  const patches: TalusPatch[] = [];
  const budget = Math.min(12, Math.ceil((spec.decorTarget ?? 0) / 53));
  for (const { patch } of candidates.sort((a, b) => b.rank - a.rank)) {
    if (patches.length >= budget) break;
    if (patches.some(({ center }) => Math.hypot(center.x - patch.center.x, center.y - patch.center.y) < 10.5)) continue;
    patches.push(patch);
  }
  return patches;
}

export function redstoneTalusPaint(patches: TalusPatch[]): TerrainOperation[] {
  return patches.map(patch => ({
    op: "texture.blend", texture: "RedstoneRough", strength: .68, edgeBlend: 1.45,
    area: { type: "polygon", points: talusOutline(patch) },
  }));
}

export function redstoneTalusProps(patches: TalusPatch[], extended = false) {
  const stones = [
    { actor: "Rock", scale: .76, down: 0, across: 0 },
    { actor: "RockSmall", scale: .82, down: .1, across: -1.8 },
    { actor: "RockSmall", scale: .6, down: 1.65, across: 1.6 },
    { actor: "RedstonePlant", scale: .70, down: 2.5, across: -.8 },
    { actor: "BrokenGroundEdging", scale: .67, down: .6, across: 2.35 },
    { actor: "Rock", scale: .46, down: 2.85, across: 1.7 },
  ];
  return patches.flatMap(patch => (extended ? stones : stones.slice(0, 4)).map(({ actor, scale, down, across }, i) => ({
    ...offsetTalus(patch, down * patch.scale, across * patch.scale),
    actor, scale: scale * patch.scale, role: "redstone-cliff-talus",
    rotation: Math.atan2(patch.direction.y, patch.direction.x) + .59 * i,
  })));
}

export function redstoneRidgeDressing(ridge: RedstoneRidge, seed: number) {
  const sites = (ridge.role === "summit" ? ridge.crown?.rows ?? [] : ridge.rows).flatMap(row => {
    const sites = [];
    const y = row.minY + .9;
    for (let x = row.minX + .9; x < row.maxX; x += 2.1) {
      const detail = valueNoise(x, y, seed);
      const pocket = valueNoise(x / 5, y / 5, seed);
      const position = { x: x + .54 * detail, y: y + .62 * pocket };
      const actor = detail > .36 ? "RedstoneRockSpiresNoBase" :
        pocket > .31 ? "BrokenGroundEdging" : "RockSmall";
      sites.push({ rank: detail + .44 * pocket, prop: {
        ...position, actor, scale: .72 + .24 * (detail + 1),
        rotation: Math.PI * (pocket + 1), role: "redstone-ridge",
      } });
    }
    return sites;
  });
  return sites.sort((a, b) => b.rank - a.rank).map(site => site.prop);
}

export function redstoneDressing(spec: WorldSpec, layout: WorldLayout, pools: CampaignPool[], seed: number) {
  const sites = [];
  for (let y = 4; y < spec.height - 4; y += 1.85)
    for (let x = 4; x < spec.width - 4; x += 1.85) {
      const rock = valueNoise(x / 9, y / 9, seed);
      const jitter = valueNoise(x, y, seed + 11);
      const basinBand = pools.some(pool => nearPoolShore(pool, x, y));
      if (!basinBand && rock < -.41) continue;
      const columns = spec.width / 8;
      const owner = layout.blocks[Math.floor(y / 8) * columns + Math.floor(x / 8)];
      const district = valueNoise(x / 16, y / 16, seed + owner + 17);
      const palette = basinBand
        ? ["RedstoneRockSpiresNoBase", "BrokenGroundEdging", "RockSmall", "RedstoneRockSpiresNoBase", "Rock"]
        : district > .06
          ? ["RockLarge", "Rock", "BrokenGroundEdging", "RockSmall", "RedstonePlant"]
          : ["RedstoneTree", "RedstonePlant", "RedstonePlant", "Rock", "RockSmall"];
      const actor = palette[Math.min(palette.length - 1, Math.floor((jitter + 1) * .5 * palette.length))];
      const scale = .62 + .30 * (jitter + 1);
      sites.push({
        owner,
        rank: .60 * rock + .37 * jitter + (basinBand ? .55 : 0),
        prop: { x: x + .76 * jitter, y: y + .76 * rock,
          actor, scale, rotation: Math.PI * (rock + 1), role: basinBand ? "redstone-shore" : "redstone-talus" },
      });
    }
  const ordered = sites.sort((a, b) => b.rank - a.rank);
  const groups = layout.zones.map((_, index) => ordered.filter(site => site.owner === index));
  const props: typeof ordered[number]["prop"][] = [];
  for (let offset = 0; groups.some(group => offset < group.length); offset += 4)
    for (const group of groups) props.push(...group.slice(offset, offset + 4).map(site => site.prop));
  return props;
}
