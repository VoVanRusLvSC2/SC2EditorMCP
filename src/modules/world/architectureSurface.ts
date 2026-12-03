import type { TextureNote } from "../mission/materialStyles.js";
import { StyleCatalog } from "../placement/styleCatalog.js";
import type { TerrainState } from "../terrain/operations.js";
import { parseTerrainXml } from "../terrain/surface/format/terrain-params.js";
import { dominantMaterial } from "./linkedDecor.js";
import { portSurfaceFootprint } from "./portSurfaceWorks.js";

export const architectureStep = 5;
const maskTexels = 8;

/** Read the native 2×2 cliff and ramp records, including the selected CCliff set. */
export function sampleArchitectureCliffs(state: TerrainState) {
  const { descriptor } = state;
  const { cliffCells, cliffSets } = parseTerrainXml(descriptor.source);
  const columns = Math.floor((descriptor.width - 1) / 2), rows = Math.floor((descriptor.height - 1) / 2);
  return { cliffTiles: (cliffCells ?? []).flatMap(({ index, flags, cliffSetIndex, variation }) => {
    if (!(flags & 3) || index >= columns * rows) return [];
    return [{ x: (index % columns) * 2, y: Math.floor(index / columns) * 2, flags,
      set: cliffSets?.[cliffSetIndex] ?? null, variant: variation }];
  }) };
}

/** Sample painted liquid below the local catalog's default water plane. */
export function sampleArchitectureWater(state: TerrainState) {
  const { descriptor, heights, water, waterCatalog } = state;
  if (!water?.coverageKnown) return {};
  const materials = new Map(waterCatalog?.list().map(material => [
    material.id, material.states.find(s => s.index === "0")?.fields.Height,
  ]));
  const width = descriptor.width - 1, height = descriptor.height - 1;
  const cells = Array.from({ length: height }, () => Array<number>(width).fill(0));
  for (const { area, template } of water.list().entries) {
    if (!area) continue;
    const heightValue = materials.get(template);
    const plane = heightValue?.trim() ? Number(heightValue) : NaN;
    const [ox, oy] = descriptor.offset, [sx, sy] = descriptor.scale;
    const left = Math.max(0, Math.ceil((area.minX - ox) / sx - .5));
    const bottom = Math.max(0, Math.ceil((area.minY - oy) / sy - .5));
    const right = Math.min(width, Math.ceil((area.maxX - ox) / sx - .5));
    const top = Math.min(height, Math.ceil((area.maxY - oy) / sy - .5));
    for (let y = bottom; y < top; y++) for (let x = left; x < right; x++) {
      const z = heights.sample({ x: ox + (x + .5) * sx, y: oy + (y + .5) * sy }).height;
      if (Number.isFinite(plane)) {
        if (z < plane) cells[y][x] = 1;
      } else if (cells[y][x] !== 1) cells[y][x] = 2;
    }
  }
  return { waterCells: cells };
}

/** Sample the saved mask, retaining separate measurements for each texture bank. */
export function sampleArchitectureSurface(state: TerrainState) {
  const { masks, syncTextures, descriptor } = state;
  if (!masks || !syncTextures) return {};
  const width = descriptor.width - 1, height = descriptor.height - 1;
  const columns = Math.ceil(width / architectureStep), rows = Math.ceil(height / architectureStep);
  const blocks = Array.from({ length: columns * rows }, () => ({
    layers: new Map<string, number>(), paintedTexels: 0, mixedTexels: 0,
  }));
  const bankBits = new Map<number, number[]>();
  const materialCells = Array.from({ length: height }, (_, y) => Array.from({ length: width }, (_, x) => {
    const bank = descriptor.blockSet(x, y) * 8;
    let bits = bankBits.get(bank);
    if (!bits) {
      const palette = Array.from({ length: 8 }, (_, layer) => syncTextures.names[bank + layer]);
      bits = palette.map(id => 1 << palette.indexOf(id));
      bankBits.set(bank, bits);
    }
    const block = blocks[Math.floor(y / architectureStep) * columns + Math.floor(x / architectureStep)];
    const totals = new Uint32Array(8);
    for (let my = y * maskTexels; my < (y + 1) * maskTexels; my++) {
      for (let mx = x * maskTexels; mx < (x + 1) * maskTexels; mx++) {
        let layers = 0;
        for (let layer = 0; layer < totals.length; layer++) {
          const weight = masks.get(mx, my, layer);
          if (!weight) continue;
          totals[layer] += weight;
          layers |= bits[layer];
        }
        if (layers > 0) block.paintedTexels++;
        if (layers & (layers - 1)) block.mixedTexels++;
      }
    }
    totals.forEach((amount, slot) => {
      if (!amount) return;
      const id = syncTextures.names[bank + slot];
      if (!id) throw Error("WORLD_ARCHITECTURE_UNNAMED_TEXTURE_SLOT");
      block.layers.set(id, (block.layers.get(id) ?? 0) + amount);
    });
    return dominantMaterial(state, x + .5, y + .5) ?? "";
  }));
  return { materialCells, textureBlocks: blocks.map(({ layers, ...block }) => ({
    ...block, weights: Object.fromEntries(layers),
  })) };
}

const catalog = new StyleCatalog();
const roleLabels = {
  ground: "Грунт", trail: "Дорога", rock: "Камень", vegetation: "Растительность",
  floor: "Настил", trim: "Деталь покрытия",
} as const;
const colors = ["#d39655", "#b8a162", "#7595c5", "#9da7a0", "#925e45", "#51a3a0", "#a27c9f", "#d9d3a7"];

export async function architectureMaterialLegend(ids: string[]) {
  if (!ids.length) return {};
  const notes = await catalog.read<Record<string, TextureNote>>("style_rules/texture_descriptions.json");
  return Object.fromEntries(ids.slice().sort().map((id, i) => {
    const note = Object.hasOwn(notes, id) ? notes[id] : undefined;
    return [id, {
      name: note?.labelRu ?? id,
      type: note?.typeRu || note?.roles.map(role => roleLabels[role]).filter(Boolean).join(" / ") || "Тип не размечен",
      description: note?.description, use: note?.use,
      color: colors[i % colors.length],
    }];
  }));
}

/** Read the serialized centers of embedded terrain objects. */
export function architectureTerrainObjects(state: TerrainState) {
  const { descriptor } = state;
  return descriptor.parsed.nodes.flatMap(({ tag, attrs }) => {
    if (tag !== "cliffDoodad" || !attrs.name || !attrs.pos) return [];
    const [x, y] = attrs.pos.trim().split(/\s+/).map(Number);
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 ||
      x > descriptor.width - 1 || y > descriptor.height - 1) return [];
    const extent: [number, number, number, number] | undefined = /^PortZionGridFloor(?:Circle)?TO[123]$/.test(attrs.name)
      ? (() => {
          const box = portSurfaceFootprint({ center: { x, y } });
          return [Math.max(0, box.minX), Math.max(0, box.minY),
            Math.min(descriptor.width - 1, box.maxX), Math.min(descriptor.height - 1, box.maxY)];
        })() : undefined;
    return [{ kind: "TerrainObject" as const, id: attrs.name, x, y, ...(extent ? { extent } : {}) }];
  });
}
