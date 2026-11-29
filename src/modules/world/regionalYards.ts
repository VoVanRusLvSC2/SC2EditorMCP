import type { DecorPalette } from "../placement/decorPalette.js";
import type { PlacementObject } from "../placement/types.js";
import { areaBounds, areaDistance, segmentDistance, valueNoise } from "../terrain/geometry.js";
import type { TerrainState } from "../terrain/operations.js";
import type { Point2, TerrainArea } from "../terrain/types.js";
import type { planDefenseLayout } from "./defenseLayout.js";
import { dominantMaterial } from "./linkedDecor.js";
import { farmClearance } from "./agriaPlanting.js";
import { routeEdgeDistance, seedFor, smoothstep, type WorldLayout, type WorldSpec } from "./plan.js";
import type { placeRegionalBaseScenes } from "./regionalBaseScenes.js";
import { riverDepth, type Structures } from "./structures.js";

type Base = ReturnType<typeof planDefenseLayout>["bases"][number];
type Scene = Awaited<ReturnType<typeof placeRegionalBaseScenes>>["scenes"][number];
type RouteLandmark = NonNullable<Awaited<ReturnType<typeof placeRegionalBaseScenes>>["routeLandmark"]>;
type Polygon = Extract<TerrainArea, { type: "polygon" }>;
type PaintBanks = { bank: number; layers: { slot: number; id: string; maskWeight: number }[] }[];
type Reservation = Point2 & { radius: number };

function convexApron(samples: Point2[]): Polygon {
  const ordered = [...samples].sort((a, b) => a.x - b.x || a.y - b.y);
  const chain = (points: Point2[]) => {
    const edge: Point2[] = [];
    for (const point of points) {
      while (edge.length >= 2) {
        const a = edge[edge.length - 2], b = edge[edge.length - 1];
        if ((b.x - a.x) * (point.y - a.y) > (b.y - a.y) * (point.x - a.x)) break;
        edge.pop();
      }
      edge.push(point);
    }
    return edge.slice(0, -1);
  };
  return { type: "polygon", points: [...chain(ordered), ...chain(ordered.reverse())] };
}

function padPoints(origin: Point2, radius: number, angle: number) {
  return Array.from({ length: 8 }, (_, i) => {
    const direction = angle + (i + .5) * Math.PI / 4;
    return { x: origin.x + Math.cos(direction) * radius, y: origin.y + Math.sin(direction) * radius };
  });
}

function baseApron(site: Base, agria: boolean) {
  const barracks = site.support.find(unit => unit.id === "Barracks")?.position;
  const engineering = site.support.find(unit => unit.id === "EngineeringBay")?.position;
  const axis = barracks && engineering
    ? Math.atan2(engineering.y - barracks.y, engineering.x - barracks.x)
    : Math.atan2(site.gates[0].top.y - site.center.y, site.gates[0].top.x - site.center.x);
  const sizes = { Barracks: agria ? 3.6 : 4.5, EngineeringBay: 3.6, SupplyDepot: 3.15, Bunker: agria ? 0 : 2.55 };
  return convexApron([
    ...padPoints(site.center, agria ? 6 : 6.5, axis),
    ...site.support.flatMap(({ id, position }) => {
      const radius = sizes[id as keyof typeof sizes] ?? 0;
      return radius ? padPoints(position, radius, axis) : [];
    }),
  ]);
}

function scenePatch(scene: Scene, industrial: boolean): TerrainArea[] {
  const polygon = convexApron(scene.footprint);
  if (!industrial || scene.role === "ramp_checkpoint") return [polygon];
  const center = polygon.points.reduce((sum, point) => ({
    x: sum.x + point.x / polygon.points.length, y: sum.y + point.y / polygon.points.length,
  }), { x: 0, y: 0 });
  return [polygon, { type: "corridor", points: [scene.anchor, center], width: 3.4 }];
}

function cover(site: Base, aprons: TerrainArea[], patches: TerrainArea[], spec: WorldSpec,
  layout: WorldLayout, surface: TerrainState, structures: Structures,
) {
  const otherRoads = layout.routes.filter(road => road.from !== site.id && road.to !== site.id);
  const { left, bottom, right, top } = spec.playableBounds ??
    { left: 0, bottom: 0, right: spec.width, top: spec.height };
  const level = surface.heights.sample(site.center);
  return (p: Point2) => {
    if (p.x <= left || p.x >= right || p.y <= bottom || p.y >= top) return;
    const distance = Math.max(...aprons.map(area => areaDistance(area, p)));
    const patch = Math.max(...patches.map(area => areaDistance(area, p)));
    if (Math.max(distance, patch) < -2.2) return;
    const flags = surface.visibility?.raw(Math.floor(p.x), Math.floor(p.y)) ?? 0;
    const cell = surface.heights.sample(p);
    if (flags & 5 || cell.mask !== level.mask || cell.slope >= .4 ||
        Math.abs(cell.height - level.height) >= .8 || riverDepth(p.x, p.y, structures) > .08) return;
    const gateClear = Math.min(...site.gates.map(gate => segmentDistance(p, gate.top, gate.landing)));
    const roadClear = Math.min(...otherRoads.map(road => routeEdgeDistance(p, road)));
    const safe = smoothstep((Math.min(roadClear, gateClear - 1.45) + .1) / .9) *
      smoothstep((.4 - cell.slope) / .19) * smoothstep((.8 - Math.abs(cell.height - level.height)) / .55);
    if (safe <= 0) return;
    const mining = Math.min(...site.minerals.map(mineral => segmentDistance(p, site.center, mineral)));
    return { distance, patch, safe, mining };
  };
}

function refreshCellDominants(state: TerrainState, cells: Set<number>) {
  const { masks, syncTextures: sync } = state;
  if (!masks || !sync) return;
  for (const cell of cells) {
    const x = cell % sync.width, y = Math.floor(cell / sync.width);
    const weights = Array(8).fill(0) as number[];
    for (let dy = 0; dy < 8; dy++) for (let dx = 0; dx < 8; dx++)
      for (let slot = 0; slot < 8; slot++)
        weights[slot] += masks.get(x * 8 + dx, y * 8 + dy, slot);
    sync.set(x, y, sync.bankAt(x, y) * 8 + weights.indexOf(Math.max(...weights)));
  }
}

export function paintRegionalBaseYards(
  bases: Base[], scenes: readonly Scene[], spec: WorldSpec, layout: WorldLayout, surface: TerrainState,
  structures: Structures, banks: PaintBanks,
) {
  const { masks, syncTextures: sync } = surface;
  if (!masks || !sync) return [];
  const results = [];
  const cells = new Set<number>();
  for (const site of bases) {
    const zone = layout.zones.find(({ id }) => id === site.id);
    if (zone?.biome !== "natural" || (zone.tileSet !== "Agria" && zone.tileSet !== "Redstone")) continue;
    const local = scenes.filter(scene => scene.base === site.id);
    const agria = zone.tileSet === "Agria", industrial = site.faction === "terran";
    const apron = industrial ? baseApron(site, agria) : undefined;
    const reclaim = local.filter(s => s.role === "overtaken_machinery");
    const prime = industrial ? local.filter(s => s.role !== "ramp_checkpoint").flatMap(s => scenePatch(s, true)) :
      reclaim.flatMap(s => scenePatch(s, false));
    if (apron) prime.unshift(apron);
    const patches = local.flatMap(s => scenePatch(s, false));
    const areas = [...prime, ...patches];
    if (!areas.length) continue;
    const main = agria ? "AgriaConcrete" : "RedstonePanels";
    const weather = agria ? "AgriaDirtRough" : "RedstoneRough";
    const wash = agria ? "AgriaFoliage" : "RedstoneRockyDirt";
    const slots = [weather, main, wash].map(id => sync.names.indexOf(id, zone.bank * 8) - zone.bank * 8);
    if (slots.some(slot => slot < 0 || slot >= 8)) continue;
    const box = areas.map(areaBounds);
    const minX = Math.max(0, Math.floor((Math.min(...box.map(a => a.minX)) - 2.2) * 8));
    const minY = Math.max(0, Math.floor((Math.min(...box.map(a => a.minY)) - 2.2) * 8));
    const maxX = Math.min(masks.width, Math.ceil((Math.max(...box.map(a => a.maxX)) + 2.2) * 8));
    const maxY = Math.min(masks.height, Math.ceil((Math.max(...box.map(a => a.maxY)) + 2.2) * 8));
    const sample = cover(site, prime, patches, spec, layout, surface, structures);
    const seed = seedFor(spec.seed, site.id + "/yard-wear");
    const report = { base: site.id, tileSet: zone.tileSet, apron, weather, finish: industrial ? main : wash,
      attachedScenes: local.map(s => s.role), texels: 0, panelIncrease: 0, shoulderIncrease: 0 };
    const [weatherSlot, mainSlot, washSlot] = slots;
    const bank = banks[zone.bank];
    for (let y = minY; y < maxY; y++) for (let x = minX; x < maxX; x++) {
      const cx = Math.floor(x / 8), cy = Math.floor(y / 8);
      if (sync.bankAt(cx, cy) !== zone.bank) continue;
      const p = { x: (x + .5) / 8, y: (y + .5) / 8 };
      const ink = sample(p);
      if (!ink) continue;
      const grain = valueNoise(p.x / 2.7, p.y / 2.7, seed);
      const shoulder = smoothstep((Math.max(ink.distance, ink.patch) + 2.15 + .35 * grain) / 1.9);
      const slabs = smoothstep((ink.distance + .19 + .17 * grain) / (agria ? .95 : .74));
      const commandSlab = industrial ? smoothstep((4.5 - Math.hypot(p.x - site.center.x, p.y - site.center.y)) / 1.3) : 0;
      const mineralClear = Math.max(commandSlab, smoothstep((ink.mining - .68) / 1.2));
      const coat = shoulder * ink.safe * (industrial ? (agria ? .78 : .71) : .56);
      const finish = slabs * mineralClear * ink.safe * (industrial ? (agria ? .86 : .94) : .54);
      const greenery = industrial ? 0 : shoulder * ink.safe * (.3 + grain * .14);
      const baseOpacity = Math.max(coat, finish, greenery);
      if (baseOpacity < .055) continue;
      const initial = masks.weights(x, y);
      const next = initial.map(weight => weight * (1 - baseOpacity));
      next[weatherSlot] += (baseOpacity - finish) * (1 - greenery) * 15;
      next[mainSlot] += finish * 15;
      next[washSlot] += (baseOpacity - finish) * greenery * 15;
      masks.setWeights(x, y, next);
      const changed = masks.weights(x, y);
      if (changed.every((weight, slot) => weight === initial[slot])) continue;
      report.texels++;
      report.panelIncrease += changed[mainSlot] - initial[mainSlot];
      report.shoulderIncrease += changed[weatherSlot] - initial[weatherSlot];
      cells.add(cy * sync.width + cx);
      for (const layer of bank.layers)
        layer.maskWeight += changed[layer.slot] - initial[layer.slot];
    }
    if (report.texels) results.push(report);
  }
  refreshCellDominants(surface, cells);
  return results;
}

export function paintRegionalRouteYard(
  scene: RouteLandmark, spec: WorldSpec, layout: WorldLayout, surface: TerrainState,
  structures: Structures, banks: PaintBanks,
) {
  const { masks, syncTextures: sync } = surface;
  if (!masks || !sync) return;
  const zone = layout.zones.find(({ id }) => id === scene.zone);
  if (!zone) return;
  const agria = zone.tileSet === "Agria";
  const millCourt = scene.role === "waterside_mill_court";
  const transferWorks = scene.role === "basalt_transfer_works";
  const finish = agria ? "AgriaConcrete" : "RedstonePanels";
  const shoulder = agria ? "AgriaDirtRough" : transferWorks ? "RedstoneRockyDirt" : "RedstoneRough";
  const [finishSlot, shoulderSlot] = [finish, shoulder].map(id => sync.names.indexOf(id, zone.bank * 8) - zone.bank * 8);
  if ([finishSlot, shoulderSlot].some(slot => slot < 0 || slot >= 8)) return;
  const apron = convexApron(scene.footprint);
  const foundations = (millCourt || transferWorks) ? scene.members.flatMap(({ catalogId }, index) => {
    if (/fence|barrier|lights|crate/i.test(catalogId)) return [];
    return [convexApron(scene.footprint.slice(index * 4, (index + 1) * 4))];
  }) : [];
  const { minX, minY, maxX, maxY } = areaBounds({ type: "polygon",
    points: [...apron.points, scene.join, scene.entrance] });
  const { left, right, bottom, top } = spec.playableBounds ??
    { left: 0, bottom: 0, right: spec.width, top: spec.height };
  const startX = Math.max(left * 8, Math.floor((minX - 2) * 8));
  const startY = Math.max(bottom * 8, Math.floor((minY - 2) * 8));
  const endX = Math.min(masks.width, right * 8, Math.ceil((maxX + 2) * 8));
  const endY = Math.min(masks.height, top * 8, Math.ceil((maxY + 2) * 8));
  const grade = surface.heights.sample(scene.anchor);
  const seed = seedFor(spec.seed, scene.zone + "/route-yard-wear");
  const cells = new Set<number>();
  const report = { zone: scene.zone, apron, finish, shoulder, texels: 0, approachTexels: 0,
    finishIncrease: 0, shoulderIncrease: 0 };
  for (let y = startY; y < endY; y++) for (let x = startX; x < endX; x++) {
    const cx = Math.floor(x / 8), cy = Math.floor(y / 8);
    if (sync.bankAt(cx, cy) !== zone.bank || (surface.visibility?.raw(cx, cy) ?? 0) & 5) continue;
    const p = { x: (x + .5) / 8, y: (y + .5) / 8 };
    const distance = areaDistance(apron, p);
    const approachEdge = segmentDistance(p, scene.join, scene.entrance);
    if ((distance < -2 && approachEdge > 1.65) || riverDepth(p.x, p.y, structures) > .08) continue;
    const cell = surface.heights.sample(p);
    if (cell.mask !== grade.mask || cell.slope >= .39 || Math.abs(cell.height - grade.height) >= .82) continue;
    const roadClear = Math.min(...layout.routes.map(road => routeEdgeDistance(p, road)));
    const farmClear = Math.min(...(layout.farmPlots ?? []).map(plot => farmClearance(plot, p)));
    const safe = smoothstep((roadClear - .4) / 1.35) * smoothstep(farmClear / 1.3) *
      smoothstep((.39 - cell.slope) / .17) * smoothstep((.82 - Math.abs(cell.height - grade.height)) / .5);
    if (safe <= 0) continue;
    const grain = valueNoise(p.x / 2.4, p.y / 2.4, seed);
    const foundation = foundations.length ? Math.max(...foundations.map(area => areaDistance(area, p))) : distance;
    const finishEdge = foundations.length ? .12 : .22;
    const core = safe * smoothstep((foundation + finishEdge + .24 * grain) / (foundations.length ? .92 : .9)) *
      (millCourt ? .57 : agria ? .75 : .88);
    const approach = smoothstep((1.5 + .15 * grain - approachEdge) / .92);
    const apronWear = millCourt
      ? (.32 + .29 * smoothstep((foundation + 2.15 + .32 * grain) / 1.8)) *
        smoothstep((distance + 1.1 + .36 * grain) / 1.55)
      : (transferWorks ? .78 : .66) * smoothstep((distance + 1.8 + .24 * grain) / 1.7);
    const worn = safe * Math.max(approach * (transferWorks ? .83 : .66), apronWear);
    const coat = Math.max(core, worn);
    if (coat < .055) continue;
    const initial = masks.weights(x, y);
    const next = initial.map(weight => weight * (1 - coat));
    next[finishSlot] += core * 15;
    next[shoulderSlot] += (coat - core) * 15;
    masks.setWeights(x, y, next);
    const changed = masks.weights(x, y);
    if (changed.every((weight, slot) => weight === initial[slot])) continue;
    report.texels++;
    if (approach > 0 && distance < 0) report.approachTexels++;
    report.finishIncrease += changed[finishSlot] - initial[finishSlot];
    report.shoulderIncrease += changed[shoulderSlot] - initial[shoulderSlot];
    cells.add(cy * sync.width + cx);
    for (const layer of banks[zone.bank].layers)
      layer.maskWeight += changed[layer.slot] - initial[layer.slot];
  }
  refreshCellDominants(surface, cells);
  if (report.texels) return report;
}

type Yard = ReturnType<typeof paintRegionalBaseYards>[number];

export async function placeRegionalYardMarkings(
  yards: readonly Yard[], surface: TerrainState, palette: Pick<DecorPalette, "resolveAsset">, reserved: Reservation[],
) {
  const marks: { base: string; object: PlacementObject }[] = [];
  const scale = .88, spacing = 1.37;
  let actor: string | undefined;
  for (const { base, apron, tileSet } of yards) {
    if (!apron || tileSet !== "Redstone") continue;
    const points = apron.points;
    const sides = points.map((from, index) => {
      const to = points[(index + 1) % points.length];
      return { from, dx: to.x - from.x, dy: to.y - from.y, length: Math.hypot(to.x - from.x, to.y - from.y) };
    }).filter(side => side.length >= 3.8).sort((a, b) => b.length - a.length);
    const used = [...reserved];
    for (const { from, dx, dy, length } of sides) {
      if (marks.filter(mark => mark.base === base).length >= 6) break;
      const forward = { x: dx / length, y: dy / length };
      const fits = (p: Point2) => {
        const flags = surface.visibility?.raw(Math.floor(p.x), Math.floor(p.y)) ?? 0;
        const floor = surface.heights.sample(p);
        return !(flags & 5) && floor.slope < .2 &&
          !used.some(o => Math.hypot(p.x - o.x, p.y - o.y) < o.radius + .54) &&
          [-.46, 0, .46].every(offset => dominantMaterial(surface, p.x + offset * forward.x,
            p.y + offset * forward.y) === "RedstonePanels");
      };
      const count = 1 + Math.floor((length - 1.8) / spacing);
      const options = [1.35, 1.8].flatMap(inset => {
        const row = Array.from({ length: count }, (_, i) => {
          const along = length / 2 + (i - (count - 1) / 2) * spacing;
          return { x: from.x + along * forward.x - forward.y * inset,
            y: from.y + along * forward.y + forward.x * inset };
        });
        return [...row.map((_, i) => row.slice(i, i + 3)), ...row.map((_, i) => row.slice(i, i + 2))];
      });
      const run = options.find(group => group.length >= 2 && group.every(fits));
      if (!run) continue;
      if (!actor) {
        try {
          actor = (await palette.resolveAsset("Decal", 1)).actor.id;
        } catch (error) {
          if (error instanceof Error && error.message.startsWith("DECOR_")) return marks;
          throw error;
        }
      }
      for (const p of run) {
        used.push({ ...p, radius: .55 });
        marks.push({ base, object: { kind: "Doodad", catalogId: actor, variation: 1,
          position: { ...p, z: surface.heights.sample(p).height + .015 }, flags: { HeightAbsolute: "1" },
          rotation: Math.atan2(forward.y, forward.x), scale: { x: scale, y: scale, z: scale } } });
      }
    }
  }
  return marks;
}
