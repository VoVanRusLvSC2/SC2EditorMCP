import type { PlacedObjectRecord } from "../placement/document.js";
import { jointPlacement } from "./jointPlacement.js";
import * as z from "zod/v4";
import { segmentDistance, valueNoise } from "../../core/geometry.js";
import { RAMP_INSERTION_RADIUS, rampFrameOverlaps } from "../terrain/rampProfile.js";
import type { Point2 } from "../terrain/types.js";
import type { TerrainOperation } from "../terrain/types.js";
import { selectCentralRoad, shapeCentralRoad, reclaimCentralRoad, roundRoadTurns } from "./centralRoad.js";
import { poolOverlaps, type CampaignPool } from "./campaignPools.js";
import { accessComposition, fortifiedAccessSchema, routeViaCrossing } from "./fortifiedAccess.js";
import { marsaraRoadPaint } from "./marsaraArt.js";
import type { WorldSpec } from "./plan.js";
import { baseGateCount, regionalDeckRows, regionalGarrisonTargets, regionalSupportTargets, zergBaseProfiles, type ZergBaseRole } from "./regionalBases.js";

export const zergBaseRole = z.enum(["stronghold", "brood", "satellite", "relay"]);

const point = z.object({ x: z.number().finite(), y: z.number().finite() }).strict();
export const barracksAddon = z.object({
  offset: point,
  radius: z.number().positive().max(4),
}).strict().refine(({offset,radius}) =>
  Math.abs(offset.x) <= 6 && Math.abs(offset.y) <= 6 &&
  Math.max(Math.abs(offset.x), Math.abs(offset.y)) >= 2.5 &&
  radius <= Math.hypot(offset.x,offset.y),
  "Expected an adjacent pad outside the production building");

// The brief specifies the envelope, including any desired safety margin.
// Round only the final center. The slot and readback checks use the same grid.
export function addonPad(anchor: Point2, request: z.output<typeof barracksAddon>) {
  return {x:Math.round(anchor.x+request.offset.x), y:Math.round(anchor.y+request.offset.y), radius:request.radius};
}
type ReservedPad = ReturnType<typeof addonPad>;
export function assertAddonClear(site:string, pad:ReservedPad, neighbours:readonly ReservedPad[]) {
  if (neighbours.some(q => !(Math.hypot(q.x-pad.x,q.y-pad.y) >= pad.radius+q.radius+.25)))
    throw Error("WORLD_DEFENSE_ADDON_COLLISION: "+site);
}

export function assertSavedAddon(
  site: string,
  pad: ReservedPad,
  request: z.output<typeof barracksAddon>,
  parent: number,
  radii: ReadonlyMap<number, number>,
  objects: readonly Pick<PlacedObjectRecord, "kind" | "id" | "catalogId" | "position">[],
) {
  const units = objects.filter(o => o.kind === "ObjectUnit");
  const building = units.find(o => o.id === parent && o.catalogId === "Barracks");
  const [x,y] = building?.position?.split(",").map(Number) ?? [];
  const at = addonPad({x,y}, request);
  if (at.x !== pad.x || at.y !== pad.y ||
    [...radii.keys()].some(id => !units.some(u => u.id === id)))
    throw Error("WORLD_DEFENSE_ADDON_READBACK: " + site);
  const neighbours = objects.flatMap(o => {
    if (o === building || (o.kind !== "ObjectUnit" && o.kind !== "ObjectDoodad")) return [];
    const [x,y] = o.position?.split(",").map(Number) ?? [];
    const radius = o.kind === "ObjectUnit" && o.id !== undefined ? radii.get(o.id) ?? 0 : 0;
    return [{x,y,radius}];
  });
  assertAddonClear(site,pad,neighbours);
}
const base = z
  .object({
    id: z.string().min(1).max(64),
    center: point,
    faction: z.enum(["terran", "zerg"]),
    zergBase: zergBaseRole.optional(),
    productionYard: z.literal(true).optional(),
    barracksAddon: barracksAddon.optional(),
    supportLayout: z.enum(["vary","complete"]).optional(),
    zergGarrison: z.literal(true).optional(),
    zergEconomy: z.literal(true).optional(),
    // Approach points lie outside the base and may come from an authored road.
    approaches: z.array(point).max(8).default([]),
    halfWidth: z.number().int().min(8).max(22).default(12),
    halfHeight: z.number().int().min(8).max(22).default(10),
    minerals: z.number().int().min(4).max(10).default(8),
  })
  .strict();
export const defenseBrief = z
  .object({
    width: z.number().int().min(32).max(256),
    height: z.number().int().min(32).max(256),
    playable: z
      .object({ left: z.number(), right: z.number(), bottom: z.number(), top: z.number() })
      .strict()
      .optional(),
    seed: z.number().int().nonnegative().max(0x7fffffff),
    tileSet: z.enum(["MarSara", "Agria", "Redstone", "Tarsonis"]).default("MarSara"),
    bases: z.array(base).min(1).max(8),
    access: fortifiedAccessSchema.optional(),
    roads: z
      .array(
        z
          .object({ points: z.array(point).min(2).max(100), width: z.number().min(2).max(16), central:z.literal(true).optional(), kind:z.enum(["road","passage","door","bridge"]).optional() })
          .strict(),
      )
      .max(48),
    obstacles: z
      .array(
        point
          .extend({
            radius: z.number().positive().max(12),
            type: z.string().max(64).optional(),
            objectId: z.number().int().positive().optional(),
            relocatable: z.literal(true).optional(),
          })
          .refine((o) => !o.relocatable || o.objectId !== undefined),
      )
      .max(512)
      .default([]),
  })
  .strict();
type Brief = z.output<typeof defenseBrief>;
const normals = {
  east: { x: 1, y: 0 },
  west: { x: -1, y: 0 },
  north: { x: 0, y: 1 },
  south: { x: 0, y: -1 },
};
const opposite = { east: "west", west: "east", north: "south", south: "north" } as const;
const sides = Object.keys(normals) as (keyof typeof normals)[];
const even = (n: number) => 2 * Math.round(n / 2);
const odd = (n: number) => 2 * Math.round((n - 1) / 2) + 1;
const dist = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y);
const rect = (minX: number, minY: number, maxX: number, maxY: number) => ({
  type: "rectangle" as const,
  minX,
  minY,
  maxX,
  maxY,
});
const stroke = (area: ReturnType<typeof rect>, level: number) => ({
  op: "cliff.paint" as const,
  area,
  parameters: { level, cliffSet: 0 },
});
type Stroke = ReturnType<typeof stroke>;
const inside = (p: Point2, a: ReturnType<typeof rect>, margin = 0) =>
  p.x >= a.minX - margin &&
  p.x <= a.maxX + margin &&
  p.y >= a.minY - margin &&
  p.y <= a.maxY + margin;

type RampFrame = { center: Point2; direction: keyof typeof normals };
function rampInsertionOverlaps(prior: RampFrame, { x, y }: Point2) {
  const { x: px, y: py } = prior.center;
  const heading = normals[prior.direction];
  const radius = RAMP_INSERTION_RADIUS;
  return rampFrameOverlaps([px, py], [heading.x, heading.y], [heading.y, -heading.x],
    x - radius, y - radius, x + radius, y + radius);
}

function baseLayout(site: Brief["bases"][number], brief: Brief, reservedRamps: RampFrame[]) {
  const { center: c } = site;
  const playable = brief.playable ?? {
    left: 8,
    bottom: 8,
    right: brief.width - 8,
    top: brief.height - 8,
  };
  const usable = (p: Point2, margin: number) =>
    p.x >= playable.left + margin &&
    p.x < playable.right - margin &&
    p.y >= playable.bottom + margin &&
    p.y < playable.top - margin;
  if (!usable(c, 2.5)) throw Error("WORLD_DEFENSE_TOWNHALL_OUTSIDE_PLAYABLE: " + site.id);
  const bounds = rect(
    Math.max(2, even(c.x - site.halfWidth)),
    Math.max(2, even(c.y - site.halfHeight)),
    Math.min(brief.width - 2, even(c.x + site.halfWidth)),
    Math.min(brief.height - 2, even(c.y + site.halfHeight)),
  );
  if (!inside(c, bounds, -5)) throw Error("WORLD_DEFENSE_BASE_MARGIN: " + site.id);
  const strokes: Stroke[] = [];
  const normalOf = (p: Point2) => {
    const dx = (p.x - c.x) / site.halfWidth,
      dy = (p.y - c.y) / site.halfHeight;
    return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "east" : "west") : dy > 0 ? "north" : "south";
  };
  const approaches = site.approaches.length
    ? site.approaches
    : brief.roads.flatMap((road) => {
        const pts =
          dist(road.points[0], c) < dist(road.points.at(-1)!, c)
            ? road.points
            : [...road.points].reverse();
        if (!inside(pts[0], bounds, 2)) return [];
        const exit = pts.find((p) => !inside(p, bounds, 2));
        return exit ? [exit] : [];
      });
  const preferred = [...new Set(approaches.map(normalOf))];
  const ordered = [
    ...new Set([
      ...preferred,
      ...sides.slice().sort((a, b) => {
        const focus = approaches[0] ?? { x: brief.width / 2, y: brief.height / 2 };
        return (
          (normals[b].x - normals[a].x) * (focus.x - c.x) +
          (normals[b].y - normals[a].y) * (focus.y - c.y)
        );
      }),
    ]),
  ];
  const gates = ordered
    .flatMap((side) => {
      const n = normals[side],
        horizontal = n.y !== 0;
      const face =
        side === "east"
          ? bounds.maxX
          : side === "west"
            ? bounds.minX
            : side === "north"
              ? bounds.maxY
              : bounds.minY;
      const entry = approaches.find((p) => normalOf(p) === side) ?? c;
      const low = horizontal ? bounds.minX : bounds.minY,
        high = horizontal ? bounds.maxX : bounds.maxY;
      const across = odd(Math.min(high - 5, Math.max(low + 5, horizontal ? entry.x : entry.y)));
      const rampCenter = (along: number) =>
        horizontal ? { x: along, y: face + 2 * n.y } : { x: face + 2 * n.x, y: along };
      let at = rampCenter(across);
      if (brief.tileSet !== "MarSara" && Math.max(brief.width, brief.height) <= 104 &&
          reservedRamps.some(prior => rampInsertionOverlaps(prior, at))) {
        // Keep the same deck face and move along it on the native lattice.
        // This lets opposite ramps share a narrow valley at separate points.
        const center = horizontal ? brief.width / 2 : brief.height / 2;
        const offsets = Array.from({ length: Math.max(0, (high - low - 8) / 2) },
          (_, i) => low + 5 + i * 2).sort((a, b) =>
          Math.abs(a - across) - Math.abs(b - across) || Math.abs(a - center) - Math.abs(b - center));
        const clear = offsets.map(rampCenter).find(candidate =>
          !reservedRamps.some(prior => rampInsertionOverlaps(prior, candidate)) &&
          usable({ x: candidate.x + n.x * 4, y: candidate.y + n.y * 4 }, 1));
        if (clear) at = clear;
      }
      const landing = { x: at.x + n.x * 4, y: at.y + n.y * 4 };
      const top = { x: at.x - n.x * 4, y: at.y - n.y * 4 };
      if (
        !usable(landing, 1) ||
        landing.x < 4 ||
        landing.y < 4 ||
        landing.x > brief.width - 4 ||
        landing.y > brief.height - 4
      )
        return [];
      return [{ center: at, direction: opposite[side], landing, top }];
    })
    .slice(0, baseGateCount(site.faction, site.zergBase));
  if (gates.length !== baseGateCount(site.faction, site.zergBase))
    throw Error("WORLD_DEFENSE_GATE_CLEARANCE: " + site.id);
  for (const g of gates) {
    const p = g.landing;
    strokes.push(stroke(rect(even(p.x - 4), even(p.y - 4), even(p.x + 4), even(p.y + 4)), 1));
  }
  const naturalDeck = site.faction === "zerg" && brief.tileSet !== "MarSara";
  const halfX = (bounds.maxX - bounds.minX) / 2;
  const halfY = (bounds.maxY - bounds.minY) / 2;
  for (let y = bounds.minY; y < bounds.maxY; y += 2) {
    const edge = Math.min(y - bounds.minY, bounds.maxY - y - 2);
    let left = bounds.minX + (edge === 0 ? 4 : edge === 2 ? 2 : 0);
    let right = bounds.maxX - (edge < 2 ? 4 : 0);
    if (naturalDeck) {
      const t = (y + 1 - bounds.minY - halfY) / halfY;
      const inset = halfX * (1 - Math.sqrt(1 - t * t));
      const profile = (side: number) => Math.max(0, Math.min(2 * Math.floor((halfX - 4) / 2), even(
        inset + 1 + 3 * valueNoise(c.x / 11 + side * 9, (y + 1) / 6, brief.seed),
      )));
      left = bounds.minX + profile(-1);
      right = bounds.maxX - profile(1);
    }
    if (brief.tileSet !== "MarSara") {
      // Keep a straight cliff shoulder past each side cap before beveling the deck.
      for (const gate of gates) {
        if (gate.direction === "east" && Math.abs(gate.center.y - y - 1) <= 4) left = bounds.minX;
        if (gate.direction === "west" && Math.abs(gate.center.y - y - 1) <= 4) right = bounds.maxX;
        if (gate.top.x === gate.landing.x && Math.abs(gate.top.y - y - 1) <= 6) {
          left = Math.max(bounds.minX, Math.min(left, even(gate.center.x - 5)));
          right = Math.min(bounds.maxX, Math.max(right, even(gate.center.x + 5)));
        }
      }
    }
    const area = rect(left, y, right, y + 2);
    const prev = strokes.at(-1);
    if (
      prev?.parameters.level === 2 &&
      prev.area.minX === area.minX &&
      prev.area.maxX === area.maxX
    )
      prev.area.maxY = y + 2;
    else strokes.push(stroke(area, 2));
  }
  const deck = strokes.filter(s => s.parameters.level === 2);
  const onDeck = (p: Point2, radius: number) =>
    [p.y - radius, p.y, p.y + radius].every(y =>
      deck.some(({ area }) => y >= area.minY && y <= area.maxY &&
        p.x - radius >= area.minX && p.x + radius <= area.maxX),
    );
  // A fan at the back of the town hall, fitted as one economic unit.
  let best: Point2[] = [],
    score = -Infinity;
  const conflicts = (p: Point2, q: Brief["obstacles"][number]) =>
    dist(q, p) < q.radius + 0.9 || segmentDistance(q, c, p) < q.radius + 0.4;
  const needsMinerals = !site.zergGarrison || site.zergEconomy;
  const fanSpans = site.zergEconomy ? [2.72, 2.42, 2.18, 1.87, 1.65, 1.46] : [2.42, 2.18, 1.87, 1.65, 1.46];
  const fanRadii = site.zergEconomy ? [7, 7.6, 6.6, 6, 5.65] : [7, 7.6, 6.6, 8.2];
  const mineralCounts = site.zergEconomy && site.minerals > 4 ? [site.minerals, 4] : [site.minerals];
  for (const count of needsMinerals ? mineralCounts : []) {
    if (best.length) break;
    for (const span of fanSpans)
      for (const radius of fanRadii)
        for (let turn = 0; turn < 144; turn++) {
          const angle = (turn * Math.PI) / 72;
          const field = Array.from({ length: count }, (_, i) => {
            const theta = angle + (i / (count - 1) - 0.5) * span;
            const r = radius + (i % 2 ? 0.85 : -0.45);
            return {
              x: Math.round(c.x + r * Math.cos(theta)),
              y: Math.floor(c.y + r * Math.sin(theta)) + 0.5,
            };
          });
          if (
            field.some(
              (p, i) =>
                !usable(p, 0.5) ||
                !inside(p, bounds, site.zergEconomy ? -1.75 : -2) ||
                (naturalDeck && !onDeck(p, 1.25)) ||
                gates.some((g) => segmentDistance(p, g.top, c) < 2.6) ||
                field.slice(0, i).some((q) => Math.abs(q.x - p.x) < 2 && Math.abs(q.y - p.y) < 1) ||
                brief.obstacles.some((q) => !q.relocatable && conflicts(p, q)),
            )
          )
            continue;
          // Quantization can turn a mathematically curved fan into one straight row.
          // Measure visible depth against the chord in the snapped native positions.
          const middle = field.slice(Math.floor(field.length / 3), Math.ceil((2 * field.length) / 3));
          const depth =
            middle.reduce((n, p) => n + segmentDistance(p, field[0], field.at(-1)!), 0) /
            middle.length;
          if (depth < (site.faction === "terran" ? 1.8 : count < site.minerals ? .85 : 1.25)) continue;
          const back = gates.reduce(
            (s, g) =>
              s +
              (Math.cos(angle) * (c.x - g.center.x) + Math.sin(angle) * (c.y - g.center.y)) /
                dist(c, g.center),
            0,
          );
          const moves = brief.obstacles.filter(
            (q) => q.relocatable && field.some((p) => conflicts(p, q)),
          ).length;
          const clearance =
            Math.min(...gates.flatMap((g) => field.map((p) => dist(p, g.top)))) +
            back * 4 +
            span * 4 +
            Math.min(3, depth) * 3 -
            moves * 0.8 -
            Math.abs(radius - 7) * 0.5;
          if (clearance > score) {
            best = field;
            score = clearance;
          }
        }
  }
  if (needsMinerals && !best.length) throw Error("WORLD_DEFENSE_NO_MINERAL_SECTOR: " + site.id);
  const moving = brief.obstacles.filter((q) => q.relocatable && best.some((p) => conflicts(p, q)));
  const fixed = brief.obstacles.filter((q) => !moving.includes(q));
  const taken = [...fixed, { ...c, radius: 3 }];
  const relocations: { objectId: number; position: Point2 }[] = [];
  const support: { id: string; position: Point2; neutral: boolean }[] = [];
  function* slots(radius: number, target?: Point2) {
    let nearest = Infinity;
    for (let y = bounds.minY + 3.5; y <= bounds.maxY - 3.5; y++)
      for (let x = bounds.minX + 3.5; x <= bounds.maxX - 3.5; x++) {
        const p = { x, y };
        const distance = target ? dist(p, target) : 0;
        if (target && distance >= nearest) continue;
        if (
          !usable(p, radius) ||
          taken.some((q) => dist(q, p) < q.radius + radius + 0.25) ||
          best.some((q) => dist(q, p) < radius + 1.2 || segmentDistance(p, q, c) < radius + 0.7) ||
          gates.some((g) => segmentDistance(p, g.center, c) < radius + 1.8) ||
          !(naturalDeck ? onDeck(p, radius + .5) : deck.some((s) => inside(p, s.area)))
        )
          continue;
        nearest = distance;
        yield p;
      }
  }
  function slot(radius: number, target: Point2) {
    let found: Point2 | undefined;
    for (const p of slots(radius, target)) found = p;
    if (found) taken.push({ ...found, radius });
    return found;
  }
  for (const q of moving) {
    const g = gates.reduce((a, b) => (dist(a.top, q) < dist(b.top, q) ? a : b));
    const position = slot(q.radius, g.top);
    if (!position) throw Error("WORLD_DEFENSE_RELOCATION_CLEARANCE: " + site.id + "/" + q.objectId);
    relocations.push({ objectId: q.objectId!, position });
  }
  const regional = brief.tileSet !== "MarSara";
  const targetsFor = regional ? regionalSupportTargets(c, gates, best, site.zergBase) : undefined;
  const brood = site.zergBase === "brood";
  const baseTemplates = brood
    ? ([["SpineCrawler", 1.15], ["RoachWarren", 1.55], ["SporeCrawler", 1.15], ["Roach", .65]] as const)
    : site.faction === "terran"
      ? ([
          ...(site.productionYard ? [["Factory", 2.4]] as const : []),
          ["Barracks", 2.4],
          ["Bunker", 1.6],
          ["VespeneGeyser", 1.5],
          ...(regional ? [["SupplyDepot", 1.3]] as const : []),
          ...(regional && !site.productionYard ? [["EngineeringBay", 2.1]] as const : []),
        ] as const)
      : site.zergBase === "satellite" || site.zergBase === "relay"
        ? ([["SpineCrawler", 1.15]] as const)
        : ([
            ["SpawningPool", 1.7],
            ["SpineCrawler", 1.15],
            ["VespeneGeyser", 1.5],
            ...(site.zergBase === "stronghold" ? [["EvolutionChamber", 1.7]] as const : []),
          ] as const);
  const combatTemplates = site.zergGarrison ? [
    ...baseTemplates.filter(([id]) => id !== "VespeneGeyser" && id !== "Roach"),
    ...(!brood ? [["SporeCrawler", 1.15]] as const : []),
    ...(site.zergBase === "stronghold" ? [["HydraliskDen", 1.7]] as const : []),
  ] : baseTemplates;
  const templates = site.zergEconomy && !combatTemplates.some(([id]) => id === "VespeneGeyser")
    ? [...combatTemplates, ["VespeneGeyser", 1.5] as const] : combatTemplates;
  const requests = templates.flatMap(([id, radius]) => {
    const existing = brief.obstacles.filter((o) => o.type === id && inside(o, bounds)).length;
    const legacy = id === "Bunker" || id === "SpineCrawler" ? gates.map(g => g.top) : [c];
    const preferred = targetsFor?.(id === "Factory" ? "EngineeringBay" : id) ?? legacy;
    return legacy.flatMap((target, i) => i < existing ? [] : [{ id, radius, target, preferred: preferred[i] }]);
  });
  const annex = site.barracksAddon;
  if (annex && (site.faction!=="terran" || !requests.some(r=>r.id==="Barracks")))
    throw Error("WORLD_DEFENSE_ADDON_REQUIRES_GENERATED_BARRACKS: "+site.id);
  const fixedSlots = taken.length;
  const indices = requests.map((_, i) => i);
  function fitSupport(order: number[], oriented: boolean) {
    taken.length = fixedSlots;
    const positions = new Map<number, Point2>();
    for (const i of order) {
      const { preferred, target, radius } = requests[i];
      const position = slot(radius, oriented ? preferred : target);
      if (position) positions.set(i, position);
    }
    return { positions, footprints: taken.slice(fixedSlots) };
  }
  let fit = fitSupport(indices, regional);
  if (regional && fit.positions.size < requests.length) {
    const largeFirst = indices.slice().sort((a, b) => requests[b].radius - requests[a].radius);
    const rebalanced = fitSupport(largeFirst, true);
    if (rebalanced.positions.size >= fit.positions.size) fit = rebalanced;
    if (fit.positions.size < requests.length) {
      const prior = fitSupport(indices, false);
      if (prior.positions.size >= fit.positions.size) fit = prior;
    }
  }
  let search: {status:string; nodes:number; domains:number[]}|undefined;
  const secondDepot = regional && site.faction === "terran" && !brief.obstacles.some(o=>o.type==="SupplyDepot" && inside(o,bounds)) && requests.find(r=>r.id==="SupplyDepot");
  if (annex || site.supportLayout || fit.positions.size < requests.length) {
    taken.length = fixedSlots;
    const tasks = secondDepot ? [...requests,secondDepot] : requests;
    // Rotate service wings around the headquarters while retaining the defended gate for bunkers.
    const sector = brief.seed % 8;
    function padFits(anchor:Point2){
      const p=addonPad(anchor,annex!);
      const r=p.radius;
      return usable(p,r) && onDeck(p,r) &&
        Math.max(Math.abs(p.x-anchor.x),Math.abs(p.y-anchor.y)) >= 2.5 &&
        !taken.some(q=>dist(p,q)<r+q.radius+.25) &&
        !best.some(q=>dist(p,q)<r+1.2 || segmentDistance(p,q,c)<r+.7) &&
        !gates.some(g=>segmentDistance(p,g.center,c)<r+1.8);
    }
    const domains = tasks.map(({id,radius,target,preferred},i) => {
      const angle = Math.PI * (sector + (id==="SupplyDepot" ? (i===requests.length ? 6 : 2) :
        id==="EngineeringBay" ? 1 : id==="VespeneGeyser" ? 4 : 0)) / 4;
      const goal = site.supportLayout && id!=="Bunker" && id!=="SpineCrawler"
        ? {x:c.x+7*Math.cos(angle),y:c.y+7*Math.sin(angle)} : preferred;
      return [...slots(radius)].filter(p=>!annex || id!=="Barracks" || padFits(p))
        .filter(p=>id!=="Bunker" || dist(p,target)<=6)
        .sort((a,b)=>dist(a,goal)-dist(b,goal));
    });
    const compatible = (p:Point2,q:Point2,i:number,j:number) =>
      dist(p,q)>=tasks[i].radius+tasks[j].radius+.25 &&
      (!annex || tasks[i].id!=="Barracks" || dist(addonPad(p,annex),q)>=annex.radius+tasks[j].radius+.25) &&
      (!annex || tasks[j].id!=="Barracks" || dist(addonPad(q,annex),p)>=annex.radius+tasks[i].radius+.25);
    let result=jointPlacement(domains,compatible);
    let nodes=result.nodes;
    if ((annex || site.supportLayout==="complete") && result.status!=="solved")
      throw Error("WORLD_DEFENSE_SUPPORT_"+result.status+": "+JSON.stringify({
        site:site.id,nodes,reconsider:"support targets or court boundary",
        domains:tasks.map((t,i)=>({role:t.id,slots:domains[i].length}))}));
    if (secondDepot && result.status!=="solved") {
      result=jointPlacement(domains.slice(0,-1),compatible);
      nodes+=result.nodes;
    }
    search={status:result.status,nodes,domains:domains.map(d=>d.length)};
    if(result.status==="solved"){
      if(secondDepot && result.selected.size>requests.length)requests.push(secondDepot);
      fit={positions:result.selected,footprints:requests.map(({radius},i)=>({...result.selected.get(i)!,radius}))};
    }
  }
  taken.splice(fixedSlots, taken.length - fixedSlots, ...fit.footprints);
  for (const [i, { id }] of requests.entries()) {
    const position = fit.positions.get(i);
    if (position) support.push({ id, position, neutral: id === "VespeneGeyser" });
    else if (site.productionYard && id === "Factory") throw Error("WORLD_DISTRICT_FACTORY_CLEARANCE: " + site.id);
    else if (brood) throw Error("WORLD_BROOD_SUPPORT_CLEARANCE: " + site.id + "/" + id);
    else if (site.zergEconomy && id === "VespeneGeyser")
      throw Error("WORLD_DEFENSE_SUPPORT_CLEARANCE: " + site.id + "/" + id);
  }
  if (regional && site.faction === "terran" && support.filter(building => building.id === "SupplyDepot").length === 1) {
    const existing = brief.obstacles.some(o => o.type === "SupplyDepot" && inside(o, bounds));
    const position = existing ? undefined : slot(1.3, targetsFor?.("SupplyDepot")?.[0] ?? c);
    if (position) support.push({ id: "SupplyDepot", position, neutral: false });
  }
  const garrison = site.zergGarrison ? regionalGarrisonTargets(c, gates, site.zergBase)
    .flatMap(({ id, radius, target }) => {
      const position = slot(radius, target);
      return position ? [{ id, position, radius }] : [];
    }) : [];
  if (site.zergGarrison && !garrison.length) throw Error("WORLD_ZERG_GARRISON_CLEARANCE: " + site.id);
  const workers = best
    .filter((_, i) => i % 2 === 0)
    .map((p) => {
      const d = dist(p, c);
      return { x: c.x + ((p.x - c.x) * 4) / d, y: c.y + ((p.y - c.y) * 4) / d };
    });
  if (regional && site.zergBase) {
    const production = support.find(unit => unit.id === "RoachWarren" || unit.id === "SpawningPool")?.position;
    const rows = regionalDeckRows(site.zergBase, bounds, c, gates, best, taken, production, brief.seed);
    strokes.splice(strokes.length - deck.length, deck.length, ...rows.map(area => stroke(area, 2)));
  }
  return {
    id: site.id,
    faction: site.faction,
    zergBase: site.zergBase,
    ...(site.zergGarrison ? { zergGarrison: true as const, garrison } : {}),
    townHall: site.faction === "terran" ? "CommandCenter" : site.zergBase ? zergBaseProfiles[site.zergBase].townHall : "Hatchery",
    center: c,
    bounds,
    gates,
    minerals: best,
    workers,
    support,
    ...(annex && {addon:addonPad(support.find(s=>s.id==="Barracks")!.position,annex),
      supportRadii:support.map(s=>templates.find(([id])=>id===s.id)![1])}),
    ...(search && { search: {...search, missing:requests.flatMap(({id},i)=>fit.positions.has(i)?[]:[id])} }),
    relocations,
    strokes,
  };
}

export function planDefenseSkeleton(brief: Brief, pools: CampaignPool[] = []) {
  const valid = (p: Point2) => p.x >= 0 && p.y >= 0 && p.x <= brief.width && p.y <= brief.height;
  if (
    new Set(brief.bases.map((b) => b.id)).size !== brief.bases.length ||
    brief.roads.some((r) => r.points.some((p) => !valid(p))) ||
    brief.bases.some((b) => !valid(b.center) || b.approaches.some((p) => !valid(p)) ||
      ((b.zergBase || b.zergGarrison) && (b.faction !== "zerg" || brief.tileSet === "MarSara")) ||
      (b.zergEconomy && !b.zergBase))
  )
    throw Error("WORLD_DEFENSE_INVALID_SKELETON");
  const bases: ReturnType<typeof baseLayout>[] = [];
  const reservedRamps: RampFrame[] = [];
  for (const site of brief.bases) {
    const base = baseLayout(site, brief, reservedRamps);
    bases.push(base);
    reservedRamps.push(...base.gates);
  }
  for (const [i, b] of bases.entries())
    for (const other of bases.slice(0, i)) {
      const a = b.bounds,
        c = other.bounds;
      if (
        Math.min(a.maxX, c.maxX) + 4 >= Math.max(a.minX, c.minX) &&
        Math.min(a.maxY, c.maxY) + 4 >= Math.max(a.minY, c.minY)
      )
        throw Error("WORLD_DEFENSE_BASE_OVERLAP: " + b.id + "/" + other.id);
    }
  const gates = bases.flatMap(base => base.gates.map(gate => ({ gate, base: base.id })));
  for (const [i, { gate, base }] of gates.entries()) {
    for (const prior of gates.slice(0, i)) {
      if (rampInsertionOverlaps(prior.gate, gate.center))
        throw Error("WORLD_DEFENSE_RAMP_OVERLAP: " + prior.base + "/" + base);
    }
  }
  if (brief.tileSet !== "MarSara" && Math.max(brief.width, brief.height) <= 104) {
    for (const { gate, base } of gates) {
      const x = 2 * Math.floor(gate.landing.x / 2), y = 2 * Math.floor(gate.landing.y / 2);
      const corners = [{ x, y }, { x: x + 2, y }, { x, y: y + 2 }, { x: x + 2, y: y + 2 }];
      for (const other of bases) {
        if (other.id !== base && other.strokes.some(stroke => stroke.parameters.level === 2 &&
            corners.some(corner => inside(corner, stroke.area))))
          throw Error("WORLD_DEFENSE_LANDING_OVERLAP: " + base + "/" + other.id);
      }
    }
  }
  const central = selectCentralRoad(brief.roads, brief.width, brief.height);
  const access = brief.access;
  let accessPlan;
  if (access) {
    const site = bases.find(b => b.faction === "terran" && (!access.terranBase || b.id === access.terranBase));
    const south = site?.gates.find(g => g.direction === "north");
    const east = site?.gates.find(g => g.direction === "west");
    if (central < 0 || !site || !south || !east) throw Error("WORLD_ACCESS_REQUIRES_CENTRAL_ROAD_AND_SOUTH_EAST_GATES");
    if ([access.rock, access.crossing.from, access.crossing.to, access.rescue].some(p =>
      p.x < 5 || p.y < 5 || p.x > brief.width-5 || p.y > brief.height-5) ||
      bases.some(b => inside(access.rescue, b.bounds, 4) || inside(access.crossing.from, b.bounds, 4) ||
        inside(access.crossing.to, b.bounds, 4))) throw Error("WORLD_ACCESS_REQUIRES_ROOM_OUTSIDE_BASES");
    accessPlan = accessComposition(access, south, east);
  }
  const roads = brief.roads.map((road,index) => {
    let points = [...road.points];
    for (const reverse of [false, true]) {
      if (reverse) points.reverse();
      const b = bases.find((site) => inside(points[0], site.bounds, 1));
      if (b) {
        const exit = points.findIndex((p) => !inside(p, b.bounds, 5));
        if (exit >= 1) {
          const outside = points[exit];
          const gate = b.gates.reduce((a, g) =>
            dist(g.landing, outside) < dist(a.landing, outside) ? g : a,
          );
          // Turn outside the foot of the ramp before crossing the face perpendicular to the cliff.
          const via =
            gate.landing.x === gate.top.x
              ? { x: outside.x, y: gate.landing.y }
              : { x: gate.landing.x, y: outside.y };
          const endpoint =
            b.faction === "zerg" && dist(points[0], b.center) > 2 ? gate.top : points[0];
          points = [endpoint, gate.top, gate.center, gate.landing, via, ...points.slice(exit)];
        }
      }
      if (reverse) points.reverse();
    }
    if (access && index === central) points = routeViaCrossing(points, access, road.width);
    points = points.filter((p, i) => !i || dist(p, points[i - 1]) > .05);
    if (points.length < 2) throw Error("WORLD_DEFENSE_ROAD_REQUIRES_LENGTH");
    // Native terrain corridors allow 100 vertices, including the inserted gate axes.
    if (points.length > 100) {
      const anchors = bases.flatMap(b => b.gates.flatMap(g => [g.top, g.center, g.landing]));
      if (access && index === central) anchors.push(access.crossing.from, access.crossing.to);
      const fixed = new Set(anchors);
      while (points.length > 100) {
        let least = Infinity, remove = -1;
        for (let i = 1; i < points.length - 1; i++) {
          if (fixed.has(points[i])) continue;
          const error = segmentDistance(points[i], points[i-1], points[i+1]);
          if (error < least) { least = error; remove = i; }
        }
        if (remove < 0) throw Error("WORLD_DEFENSE_ROAD_GATE_LIMIT");
        points.splice(remove, 1);
      }
    }
    const routed = { ...road, points };
    const obstacles = access ? [...brief.obstacles, { ...access.rock, radius: access.rock.radius + 2 }] : brief.obstacles;
    const shaped = index === central
      ? shapeCentralRoad(routed,bases,brief.width,brief.height,obstacles,brief.seed,access?.crossing)
      : { ...routed, paintWidth: brief.tileSet === "MarSara" ? routed.width : routed.width * .8 };
    if (brief.tileSet !== "Redstone") return shaped;
    const fixed = new Set(bases.flatMap(b => b.gates.flatMap(g => [g.top, g.center, g.landing])));
    const margin = road.width / 2;
    const playable = brief.playable ?? {left: 2, right: brief.width - 2, bottom: 2, top: brief.height - 2};
    const clear = (p: Point2) =>
      p.x >= playable.left + 1 && p.x <= playable.right - 1 &&
      p.y >= playable.bottom + 1 && p.y <= playable.top - 1 &&
      !bases.some(b => inside(p, b.bounds, Math.max(.5, margin - .25))) &&
      !obstacles.some(o => dist(p, o) < o.radius + margin) &&
      !pools.some(pool => poolOverlaps(pool, p, margin + .8));
    return { ...shaped, points: roundRoadTurns(shaped.points, fixed, clear) };
  });
  for (const base of bases.filter(site => site.zergBase === "relay" || site.zergBase === "brood")) {
    const unused = base.gates.filter(gate => !roads.some(road => road.points.includes(gate.center)));
    if (unused.length)
      throw Error((base.zergBase === "relay" ? "WORLD_ZERG_RELAY_REQUIRES_ROADS_ON_BOTH_GATES: "
        : "WORLD_ZERG_BROOD_REQUIRES_ROADS_ON_BOTH_GATES: ") + base.id + " " + unused.map(gate =>
        gate.direction + " @" + gate.center.x + "," + gate.center.y,
      ).join(", "));
  }
  return { bases, roads, central, access: accessPlan };
}

export function planDefenseLayout(
  brief: Brief,
  levelAt: (x: number, y: number) => number,
  skeleton = planDefenseSkeleton(brief),
  protectedGround?: (point: Point2) => boolean,
) {
  const { bases, roads, access } = skeleton;
  const candidates: {
    center: Point2;
    area: ReturnType<typeof rect>;
    level: number;
    rank: number;
  }[] = [];
  for (let y = 8; y <= brief.height - 8; y += 2)
    for (let x = 8; x <= brief.width - 8; x += 2) {
      const level = levelAt(x, y);
      if (level < 1 || level > 3) continue;
      for (const [i, n] of Object.values(normals).entries()) {
        const depth = valueNoise(x, y, brief.seed + i) > 0.1 ? 4 : 2;
        if (
          levelAt(x - 2 * n.x, y - 2 * n.y) !== level ||
          levelAt(x + 2 * n.x, y + 2 * n.y) !== level - 1 ||
          levelAt(x + (depth + 2) * n.x, y + (depth + 2) * n.y) !== level - 1
        )
          continue;
        const tip = { x: x + depth * n.x, y: y + depth * n.y };
        const area = rect(
          Math.min(x, tip.x) - 2 * Math.abs(n.y),
          Math.min(y, tip.y) - 2 * Math.abs(n.x),
          Math.max(x, tip.x) + 2 * Math.abs(n.y),
          Math.max(y, tip.y) + 2 * Math.abs(n.x),
        );
        if (
          bases.some((b) => inside(tip, b.bounds, 9)) ||
          brief.obstacles.some((p) => dist(tip, p) < p.radius + 5) ||
          roads.some((r) =>
            r.points
              .slice(1)
              .some((p, j) => segmentDistance(tip, r.points[j], p) < r.width / 2 + 4),
          )
        )
          continue;
        if (protectedGround) {
          let overlap = false;
          for (let yy = area.minY - 1; yy <= area.maxY + 1 && !overlap; yy += 2)
            for (let xx = area.minX - 1; xx <= area.maxX + 1 && !overlap; xx += 2)
              overlap = protectedGround({ x: xx, y: yy });
          if (overlap) continue;
        }
        candidates.push({
          center: tip,
          area,
          level,
          rank: valueNoise(x / 3, y / 3, brief.seed + 71 + i),
        });
      }
    }
  const spurs: typeof candidates = [];
  for (const c of candidates.sort((a, b) => b.rank - a.rank)) {
    if (spurs.every((s) => dist(s.center, c.center) >= 9)) spurs.push(c);
    if (spurs.length >= Math.ceil((brief.width * brief.height) / 390)) break;
  }
  // Repair only the low approach footprint. The deck and its native crossings are painted afterwards.
  const approaches: Stroke[] = [];
  const accessGround: Stroke[] = [];
  const road = roads[skeleton.central];
  const accessCorridor = (p: Point2) => access && (
    road.points.slice(1).some((q, i) => segmentDistance(p, q, road.points[i]) <= road.width / 2 + 1.3) ||
    access.rescueApproach.slice(1).some((q, i) => segmentDistance(p, q, access.rescueApproach[i]) <= 2.95)
  );
  for (let y = 2; y <= brief.height - 4; y += 2) {
    for (let x = 2; x <= brief.width - 4; x += 2) {
      const p = { x: x + 1, y: y + 1 };
      if (
        bases.some((b) => inside(p, b.bounds, -1)) ||
        !accessCorridor(p) && !roads.some((r) =>
          r.points.slice(1).some((q, i) => segmentDistance(p, q, r.points[i]) <= r.width / 2 + 1.3),
        )
      )
        continue;
      if (
        [levelAt(x, y), levelAt(x + 2, y), levelAt(x, y + 2), levelAt(x + 2, y + 2)].every(
          (level) => level === 1,
        )
      )
        continue;
      if (accessCorridor(p)) {
        const last = accessGround.at(-1);
        if (last?.area.minY === y && last.area.maxX === x) last.area.maxX += 2;
        else accessGround.push(stroke(rect(x, y, x + 2, y + 2), 1));
      }
      const last = approaches.at(-1);
      if (last?.area.minY === y && last.area.maxX === x) last.area.maxX += 2;
      else approaches.push(stroke(rect(x, y, x + 2, y + 2), 1));
    }
  }
  const rockStrokes: Stroke[] = [];
  if (access && levelAt(Math.round(access.rock.x), Math.round(access.rock.y)) < 2) {
    const { rock } = access;
    for (let y = Math.max(2, even(rock.y - rock.radius)); y <= Math.min(brief.height - 4, rock.y + rock.radius); y += 2)
      for (let x = Math.max(2, even(rock.x - rock.radius)); x <= Math.min(brief.width - 4, rock.x + rock.radius); x += 2) {
        const p = { x: x + 1, y: y + 1 };
        if (dist(p, rock) <= rock.radius + .65 * valueNoise(x, y, brief.seed) && !accessCorridor(p)
          && !bases.some(b => inside(p, b.bounds, 3)))
          rockStrokes.push(stroke(rect(x, y, x+2, y+2), 2));
      }
  }
  const cliffs = [
    ...approaches,
    ...rockStrokes,
    ...spurs.map((s) => stroke(s.area, s.level)),
    // Grade all landings first so an approach cannot carve a notch into a neighboring deck.
    ...bases.flatMap((b) => b.strokes).sort((a, b) => a.parameters.level - b.parameters.level),
  ];
  const ramps = bases.flatMap((b) =>
    b.gates.map((g) => ({
      op: "ramp.create" as const,
      parameters: {
        center: g.center,
        direction: g.direction,
        lowerLevel: 1,
        cliffSet: 0,
        width: 4,
      },
    })),
  );
  const rock = brief.tileSet === "Agria" ? "AgriaRock" :
    brief.tileSet === "Redstone" ? "RedstoneRock" : brief.tileSet === "Tarsonis" ? "TarsonisRubble" : "MarSaraRocky";
  const accent = brief.tileSet === "Agria" ? "AgriaDirtRough" :
    brief.tileSet === "Redstone" ? "RedstoneFossils" : brief.tileSet === "Tarsonis" ? "TarsonisCracks" : "MarSaraDirtCracked";
  const materials: TerrainOperation[] = spurs.flatMap((s) => [
    {
      op: "texture.blend",
      area: { type: "circle", center: s.center, radius: 3.1 },
      texture: rock,
      strength: 0.63,
      edgeBlend: 1.5,
    },
    {
      op: "texture.blend",
      area: { type: "circle", center: s.center, radius: 2.1 },
      texture: accent,
      strength: 0.36,
      edgeBlend: 1,
    },
  ]);
  for (const b of bases)
    if (b.faction === "zerg")
      materials.push({
        op: "texture.blend",
        area: {
          type: "circle",
          center: b.center,
          radius: Math.min(9, (b.bounds.maxY - b.bounds.minY) / 2),
        },
        texture: brief.tileSet === "MarSara" ? "MarSaraBlackenedRock" : accent,
        strength: 0.77,
        edgeBlend: 3,
      });
  if (brief.tileSet === "MarSara") materials.push(...marsaraRoadPaint(roads, brief.seed));
  else for (const b of bases.filter(b => b.faction === "terran")) {
    const pad = brief.tileSet === "Agria" ? "AgriaConcrete" : brief.tileSet === "Tarsonis" ? "TarsonisConcrete" : "RedstonePanels";
    materials.push({
      op: "texture.blend", texture: pad, strength: .80, edgeBlend: 2.3,
      area: { type: "circle", center: b.center, radius: 6.4 },
    });
    for (const gate of b.gates) {
      materials.push({
        op: "texture.blend", texture: accent, strength: .68, edgeBlend: 1.2,
        area: { type: "corridor", points: [gate.landing, gate.top], width: 4.25 },
      });
    }
    const yard = b.support.filter(s => s.id === "EngineeringBay" || s.id === "Barracks" || s.id === "SupplyDepot");
    if (yard.length >= 2)
      materials.push({
        op: "texture.blend", texture: pad, strength: .84, edgeBlend: 2.1,
        area: { type: "corridor", points: yard.slice().sort((a, b) =>
          ["SupplyDepot", "Barracks", "EngineeringBay"].indexOf(a.id) -
          ["SupplyDepot", "Barracks", "EngineeringBay"].indexOf(b.id)).map(s => s.position), width: 5.7 },
      });
    for (const support of yard) {
      materials.push({
        op: "texture.blend", texture: pad, strength: .74, edgeBlend: 1.3,
        area: { type: "circle", center: support.position, radius: 2.9 },
      });
    }
  }
  materials.push(...(access?.materials ?? []));
  return { bases, roads, spurs, cliffs, ramps, materials, access: access && { ...access, ground: [...accessGround, ...rockStrokes] },
    reclaimMaterials:brief.tileSet === "MarSara" && skeleton.central>=0 ? reclaimCentralRoad(brief.roads[skeleton.central],bases,brief.seed) : [] };
}

export function worldDefenseBrief(
  spec: WorldSpec,
  layout: { zones: { id: string; center: Point2; artRole?: string; zergBase?: ZergBaseRole; zergGarrison?: true; zergEconomy?: true }[]; routes: Brief["roads"] },
) {
  if (!spec.fortifiedBases) return;
  return defenseBrief.parse({
    width: spec.width,
    height: spec.height,
    seed: spec.seed,
    playable: spec.playableBounds,
    tileSet: spec.zones[0].tileSet,
    access: spec.fortifiedAccess,
    roads: layout.routes.map((r) => ({ points: r.points, width: r.width, central:r.central, kind:r.kind })),
    bases: layout.zones.flatMap(({ id, center, artRole, zergBase, zergGarrison, zergEconomy }) => {
      if (artRole !== "terran" && artRole !== "zerg") return [];
      const zone = spec.zones.find(z=>z.id===id);
      const footprint = zergBase && zergBaseProfiles[zergBase];
      const compactBrood = spec.landscape === "campaign" && zergBase === "brood" &&
        Math.max(spec.width, spec.height) <= 88;
      return [{
        id, center, faction: artRole, zergBase,
        ...(zone?.supportLayout && {supportLayout:zone.supportLayout}),
        ...(zone?.barracksAddon && {barracksAddon:zone.barracksAddon}),
        ...(spec.districtDrainage && spec.starts.includes(id) ? {productionYard:true} : {}),
        ...(zergGarrison ? { zergGarrison } : {}),
        ...(zergEconomy ? { zergEconomy } : {}),
        ...(footprint && { halfWidth: footprint.halfWidth,
          halfHeight: footprint.halfHeight - (compactBrood ? 2 : 0), minerals: footprint.minerals }),
      }];
    }),
  });
}
