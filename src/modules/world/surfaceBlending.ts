import { valueNoise } from "../../core/geometry.js";
import {
  seedFor,
  smoothstep,
  zoneTerrainDistance,
  type WorldSpec,
  type WorldLayout,
} from "./plan.js";
import { type AgriaHabitat } from "./agriaHabitat.js";
import { jungleFringeCover, jungleGroveCover } from "./woodlandPalette.js";

export interface TerrainPaintRoles {
  base?: number;
  slots: number[];
  road: number;
  featheredForest?: boolean;
}

export function sampleGroundField(
  field: Float32Array,
  stride: number,
  x: number,
  y: number,
  dx: number,
  dy: number,
) {
  const vertex = y * stride + x;
  const u = (dx + 0.5) / 8,
    v = (dy + 0.5) / 8;
  return (
    (1 - v) * (field[vertex] * (1 - u) + field[vertex + 1] * u) +
    v * (field[vertex + stride] * (1 - u) + field[vertex + stride + 1] * u)
  );
}

/** Sample continuous regional influence at terrain vertices, independent of the ownership grid. */
export function regionalGroundPainter(
  spec: WorldSpec,
  layout: WorldLayout,
  roles: TerrainPaintRoles[],
  textures: string[],
  habitat?: AgriaHabitat,
) {
  const columns = spec.width + 1;
  const soil = new Float32Array(columns * (spec.height + 1) * 8);
  const road = new Float32Array(soil.length);
  const tileSet = layout.zones[0].tileSet;
  const volcanic = tileSet === "Redstone";
  const jungle = tileSet === "BelShir";
  const seed = seedFor(spec.seed, tileSet + "/ground");
  const dirt = habitat ? textures.indexOf("AgriaDirt") : -1;
  const roughDirt = habitat ? textures.indexOf("AgriaDirtRough") : -1;
  const jungleClay = jungle ? textures.indexOf("BelShirDirtLight") : -1;
  const jungleLitter = jungle ? textures.indexOf("BelShirBrush") : -1;
  const groveFloor = jungle ? textures.indexOf("BelShirGrassDark") : -1;
  const gladeFloor = jungle ? textures.indexOf("BelShirGrassLight") : -1;
  const groveSeed = seedFor(spec.seed, "rainforest masses");
  const distances = new Float64Array(roles.length);
  for (let y = 0; y <= spec.height; y++)
    for (let x = 0; x <= spec.width; x++) {
      let nearest = Infinity;
      for (const [i, zone] of layout.zones.entries()) {
        const distance = zoneTerrainDistance(zone, x, y);
        distances[i] = distance;
        nearest = Math.min(nearest, distance);
      }
      const blendWidth = 11 + 3 * valueNoise(x / 18, y / 18, seed);
      const broad = valueNoise(x / 13, y / 13, seed + 1);
      const detail = valueNoise(x / 3, y / 3, seed + 2);
      const scatter = volcanic
        ? Math.max(0.09, Math.min(0.7, 0.4 + 0.23 * broad + 0.2 * detail))
        : Math.max(0.08, Math.min(0.58, 0.28 + 0.2 * broad + 0.18 * detail));
      const offset = 8 * (y * columns + x);
      let total = 0,
        openGround = 0,
        forest = 0;
      for (const [i, local] of roles.entries()) {
        const share = smoothstep(1 - (distances[i] - nearest) / blendWidth);
        if (!share) continue;
        const accent = (broad + 1) * 0.5 * (local.slots.length - 1);
        const lower = Math.floor(accent),
          upper = Math.min(lower + 1, local.slots.length - 1);
        const fraction = accent - lower;
        soil[offset + local.base!] += share * (1 - scatter);
        soil[offset + local.slots[lower]] += share * scatter * (1 - fraction);
        soil[offset + local.slots[upper]] += share * scatter * fraction;
        road[offset + local.road] += share;
        total += share;
        if (jungle) {
          const density = layout.zones[i].density;
          openGround += share * Math.max(0, 0.47 - density);
          forest += share * smoothstep((density - 0.2) / 0.38);
        }
      }
      if (habitat && dirt >= 0 && roughDirt >= 0) {
        const { clearing, roughness } = habitat(x, y);
        for (let i = offset; i < offset + 8; i++) soil[i] *= 1 - clearing;
        soil[offset + dirt] += total * clearing * (1 - roughness);
        soil[offset + roughDirt] += total * clearing * roughness;
      }
      if (openGround > 0 && jungleClay >= 0 && jungleLitter >= 0) {
        const opening = smoothstep(0.52 + 0.65 * broad + 0.12 * detail);
        const weight = Math.min(0.75, ((1.15 + 1.85 * opening) * openGround) / total);
        for (let i = offset; i < offset + 8; i++) soil[i] *= 1 - weight;
        soil[offset + jungleClay] += total * weight * (0.28 + 0.42 * opening);
        soil[offset + jungleLitter] += total * weight * (0.72 - 0.42 * opening);
      }
      if (forest > 0 && groveFloor >= 0 && gladeFloor >= 0) {
        const grove = jungleGroveCover(x, y, groveSeed);
        const shade = 0.63 * smoothstep((grove - 0.35) / 0.57);
        const glade = 0.45 * (1 - smoothstep(grove / 0.5)) * smoothstep(0.58 + 0.64 * broad);
        const cover = ((shade + glade) * forest) / total;
        for (let i = offset; i < offset + 8; i++) soil[i] *= 1 - cover;
        soil[offset + groveFloor] += forest * shade;
        soil[offset + gladeFloor] += forest * glade;
      }
      if (groveFloor >= 0 && jungleLitter >= 0) {
        const fringe = 0.78 * jungleFringeCover(x, y, spec.playableBounds, groveSeed);
        for (let i = offset; i < offset + 8; i++) soil[i] *= 1 - fringe;
        soil[offset + groveFloor] += total * fringe * 0.78;
        soil[offset + jungleLitter] += total * fringe * 0.22;
      }
      for (let i = offset; i < offset + 8; i++) {
        soil[i] /= total;
        road[i] /= total;
      }
    }
  return (weights: Int16Array, x: number, y: number, edge: number) => {
    const left = Math.floor(x),
      bottom = Math.floor(y);
    const u = x - left,
      v = y - bottom;
    const offset = 8 * (bottom * columns + left);
    const sample = (layer: Float32Array, i: number) => {
      const a = offset + i,
        b = a + 8 * columns;
      return (
        (1 - v) * ((1 - u) * layer[a] + u * layer[a + 8]) +
        v * ((1 - u) * layer[b] + u * layer[b + 8])
      );
    };
    const shoulder =
      edge > -2 && edge < 4 ? (volcanic ? 0.33 : 0.48) * valueNoise(x / 3.8, y / 3.8, seed + 3) : 0;
    const edgeSmudge = jungle ? 0.55 * valueNoise(x / 5, y / 5, seed + 4) : 0;
    const cover =
      (jungle ? 0.61 + 0.15 * valueNoise(x / 8.5, y / 8.5, seed + 5) : 1) *
      (1 -
        smoothstep(
          volcanic ? (edge + 0.78 + shoulder) / 3.15 : (edge + 0.35 + shoulder + edgeSmudge) / 3.1,
        ));
    let emitted = 0,
      cumulative = 0;
    for (let i = 0; i < 8; i++) {
      cumulative += cover * sample(road, i) + (1 - cover) * sample(soil, i);
      const next = Math.round(15 * cumulative);
      weights[i] = next - emitted;
      emitted = next;
    }
  };
}

export function groundScatter(
  roles: TerrainPaintRoles,
  x: number,
  y: number,
  seed: number,
): [number, number, number] {
  if (roles.base !== undefined) {
    const broad = valueNoise(x / 13, y / 13, seed);
    const detail = valueNoise(x / 3, y / 3, seed + 1);
    const field = (broad + 1) * 0.5 * roles.slots.length;
    return [
      roles.base,
      roles.slots[Math.min(roles.slots.length - 1, Math.floor(field))],
      Math.round(15 * Math.min(0.7, Math.max(0, 0.27 + Math.abs(broad) * 0.47 + detail * 0.19))),
    ];
  }
  const field = (valueNoise(x / 6, y / 6, seed) + 1) * 0.5 * (roles.slots.length - 1);
  const layer = Math.floor(field);
  return [
    roles.slots[layer],
    roles.slots[Math.min(layer + 1, roles.slots.length - 1)],
    Math.round((field - layer) * 15),
  ];
}

export function trailShoulder(edge: number, x: number, y: number, seed: number) {
  const noise = valueNoise(x / 2.8, y / 2.8, seed);
  return Math.round(15 * Math.min(0.95, Math.max(0, 1 - edge / 2.25 + 0.18 * noise)));
}

export function fillNaturalWeights(
  weights: Int16Array,
  roles: TerrainPaintRoles,
  x: number,
  y: number,
  edge: number,
  seed: number,
) {
  if (roles.featheredForest && roles.base !== undefined) {
    fillForestWeights(weights, x, y, edge, roles.base, roles.slots, roles.road, seed, -1, 0);
    return;
  }
  weights.fill(0);
  if (edge <= 0) {
    weights[roles.road] = 15;
    return;
  }
  const [base, scatterSlot, scatterWeight] = groundScatter(roles, x, y, seed);
  const [other, mix] =
    roles.base !== undefined && edge < 2.25
      ? [roles.road, trailShoulder(edge, x, y, seed)]
      : [scatterSlot, scatterWeight];
  weights[base] = 15 - mix;
  weights[other] += mix;
}

/** Round the cumulative share so the eight native weights always sum to 15. */
export function blendTerrainWeights(weights: Int16Array, other: Int16Array, share: number) {
  let accumulated = 0,
    emitted = 0;
  for (let l = 0; l < weights.length; l++) {
    accumulated += weights[l] * (1 - share) + other[l] * share;
    const next = Math.round(accumulated);
    weights[l] = next - emitted;
    emitted = next;
  }
}

export function fillForestWeights(
  weights: Int16Array,
  x: number,
  y: number,
  roadEdge: number,
  base: number,
  scatter: number[],
  road: number,
  seed: number,
  shoreSlot: number,
  shoreBlend: number,
) {
  const broad = valueNoise(x / 17, y / 17, seed);
  const detail = valueNoise(x / 6, y / 6, seed + 1);
  const field = (1 + broad * 0.78 + detail * 0.22) * 0.5 * (scatter.length - 1);
  const slot = Math.floor(field);
  const edgeNoise = valueNoise(x / 6, y / 6, seed + 2);
  const t = Math.max(0, Math.min(1, (roadEdge + 1.25 + 0.75 * edgeNoise) / 6));
  const rockWeight = shoreSlot < 0 ? 0 : Math.round(15 * shoreBlend);
  const trailWeight = Math.round((15 - rockWeight) * (1 - t * t * (3 - 2 * t)));
  const grassWeight = 15 - rockWeight - trailWeight;
  const scatterWeight = Math.round(grassWeight * (0.32 + 0.12 * broad + 0.12 * detail));
  const adjacentWeight = Math.round(scatterWeight * (field - slot));
  const a = scatter[slot],
    b = scatter[Math.min(slot + 1, scatter.length - 1)];
  for (let l = 0; l < 8; l++) {
    weights[l] =
      (l === road ? trailWeight : 0) +
      (l === shoreSlot ? rockWeight : 0) +
      (l === base ? grassWeight - scatterWeight : 0) +
      (l === a ? scatterWeight - adjacentWeight : 0) +
      (l === b ? adjacentWeight : 0);
  }
}

// Sample the four nearest block centers in map space. Only the ground paint
// crosses the boundary. Placement, room surfaces and bank ownership stay local.
export function continuousGroundMixer(
  spec: WorldSpec,
  layout: WorldLayout,
  roles: TerrainPaintRoles[],
) {
  if (!spec.architecture?.referenceMode) return;
  const keys = layout.zones.map((zone, i) =>
    zone.materials?.continuousGround && roles[i].base !== undefined
      ? JSON.stringify([zone.tileSet, zone.bank, roles[i].base, roles[i].slots, roles[i].road])
      : undefined,
  );
  if (new Set(keys.filter(Boolean)).size < 2) return;
  const columns = spec.width / 8;
  const rows = spec.height / 8;
  const other = new Int16Array(8);
  const total = new Float64Array(8);
  return (owner: number, x: number, y: number) => {
    if (!keys[owner]) return;
    const left = Math.floor((x - 4) / 8);
    const bottom = Math.floor((y - 4) / 8);
    const zone = layout.zones[owner];
    const corners: { j: number; i: number }[] = [];
    let mixed = false;
    for (let j = 0; j < 4; j++) {
      const col = Math.max(0, Math.min(columns - 1, left + (j & 1)));
      const row = Math.max(0, Math.min(rows - 1, bottom + (j >> 1)));
      const i = layout.blocks[row * columns + col];
      if (
        !keys[i] ||
        layout.zones[i].tileSet !== zone.tileSet ||
        layout.zones[i].bank !== zone.bank
      )
        continue;
      mixed ||= keys[i] !== keys[owner];
      corners.push({ j, i });
    }
    if (!mixed) return;
    return (
      out: Int16Array,
      px: number,
      py: number,
      edge: number,
      seed: number,
      shore: number,
      rock: number,
    ) => {
      const u = smoothstep((px - 4) / 8 - left);
      const v = smoothstep((py - 4) / 8 - bottom);
      let mass = 0;
      total.fill(0);
      for (const { j, i } of corners) {
        const share = (j & 1 ? u : 1 - u) * (j & 2 ? v : 1 - v);
        if (!share) continue;
        const paint = roles[i];
        if (keys[i] !== keys[owner])
          fillForestWeights(
            other,
            px,
            py,
            edge,
            paint.base!,
            paint.slots,
            paint.road,
            seed,
            shore,
            rock,
          );
        const source = keys[i] === keys[owner] ? out : other;
        mass += share;
        for (let k = 0; k < 8; k++) total[k] += share * source[k];
      }
      // Cumulative rounding preserves the native 15 weight units at triple joins.
      let cumulative = 0,
        emitted = 0;
      for (let k = 0; k < 8; k++) {
        cumulative += total[k];
        const next = Math.round(cumulative / mass);
        out[k] = next - emitted;
        emitted = next;
      }
    };
  };
}
