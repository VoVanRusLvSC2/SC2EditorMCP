import {areaBounds, areaWeight} from "../../core/geometry.js";
import type {TerrainState} from "./operations.js";
import {readCellAttribute, writeCellAttribute} from "./surface/format/formats/cell-attribute.js";
import {readSyncCliffLevel} from "./surface/format/formats/sync-cliff-level.js";
import type {Point2, TerrainArea, TerrainOperation, TerrainRegionTransfer} from "./types.js";

export const visionFiles = {
  blocked: "CellAttribute_Vbl",
  shrub: "CellAttribute_Vsh",
  unrevealable: "CellAttribute_Vur",
} as const;
export const creepFiles = {
  placed: "CellAttribute_Cpl",
  disallowed: "CellAttribute_Cda",
} as const;
export const pathingFiles = {
  noPathing: "CellAttribute_Pnp",
  ground: "CellAttribute_Pgr",
  noBuilding: "CellAttribute_Pnb",
  noBurrowing: "CellAttribute_Pde",
  cliffBlocking: "CellAttribute_Pcl",
  shallowWater: "CellAttribute_Pws",
  deepWater: "CellAttribute_Pwd",
} as const;
const movementLayers: readonly string[] = [pathingFiles.noPathing, pathingFiles.ground, pathingFiles.cliffBlocking, pathingFiles.shallowWater, pathingFiles.deepWater];
const boundaryFiles = {...visionFiles, ...creepFiles, ...pathingFiles};
type MaskGroup = Readonly<Record<string, string>>;
type MaskKind = "VISION" | "CREEP" | "PATHING";
type VisionEdit = Extract<TerrainOperation, {op: "vision.paint" | "vision.fill"}>;
type CreepEdit = Extract<TerrainOperation, {op: "creep.paint" | "creep.fill"}>;
type PathingEdit = Extract<TerrainOperation, {op: "pathing.brush" | "pathing.fill_region"}>;

function dimensions(state: TerrainState) {
  return {sizeX: state.descriptor.width - 1, sizeY: state.descriptor.height - 1};
}

function supportsMaskFiles(state: TerrainState, names: string[]) {
  const {sizeX, sizeY} = dimensions(state);
  const count = sizeX * sizeY;
  return [114, 115].includes(state.descriptor.version) && sizeX <= 256 && sizeY <= 256 &&
    state.descriptor.scale.every(value => value === 1) &&
    names.every(name => {
      const bytes = state.sources.get(name);
      return !bytes?.length || (bytes.length === count + 4 && bytes.readUInt32LE(0) === count * 8);
    });
}

export const supportsPaintedVision = (state: TerrainState) => supportsMaskFiles(state, Object.values(visionFiles));
export const supportsPaintedCreep = (state: TerrainState) => supportsMaskFiles(state, Object.values(creepFiles));
export const supportsPaintedPathing = (state: TerrainState) => supportsMaskFiles(state, Object.values(pathingFiles));

function grid(state: TerrainState, name: string) {
  const shape = dimensions(state);
  const bytes = state.sources.get(name);
  if (bytes?.length) return readCellAttribute(bytes, shape);
  const cells = new Uint8Array(shape.sizeX * shape.sizeY);
  const header = Buffer.alloc(4);
  header.writeUInt32LE(cells.length * 8);
  return {...shape, cells, _raw: {header, trailing: new Uint8Array()}};
}

function cellIndex(point: Point2, sizeX: number, sizeY: number, kind: MaskKind) {
  const {x, y} = point;
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= sizeX || y >= sizeY)
    throw new Error(`${kind}_CELL_OUT_OF_BOUNDS: ${x},${y}`);
  return y * sizeX + x;
}

function includesCell(state: TerrainState, area: TerrainArea, x: number, y: number) {
  const [ox, oy] = state.descriptor.offset;
  return areaWeight(area, {x: ox + x + 0.5, y: oy + y + 0.5}) > 0;
}

function inspectMasks(state: TerrainState, cells: Point2[], files: MaskGroup, kind: MaskKind) {
  if (!supportsMaskFiles(state, Object.values(files))) throw new Error(`${kind}_GRID_PROFILE_UNSUPPORTED`);
  const {sizeX, sizeY} = dimensions(state);
  const masks = Object.entries(files).map(([layer, component]) => {
    const mask = grid(state, component);
    let nonzeroCells = 0;
    for (const value of mask.cells) if (value) nonzeroCells++;
    return {
      layer, component, nonzeroCells,
      exists: !!state.sources.get(component)?.length, values: mask.cells,
    };
  });
  return {
    cells: [sizeX, sizeY],
    layers: masks.map(({layer, component, nonzeroCells, exists}) => ({layer, component, nonzeroCells, exists})),
    samples: cells.map(cell => {
      const index = cellIndex(cell, sizeX, sizeY, kind);
      return {...cell, masks: Object.fromEntries(masks.map(mask => [mask.layer, mask.values[index]]))};
    }),
  };
}

export const inspectPaintedVision = (state: TerrainState, cells: Point2[]) =>
  inspectMasks(state, cells, visionFiles, "VISION");
export const inspectPaintedCreep = (state: TerrainState, cells: Point2[]) => ({
  ...inspectMasks(state, cells, creepFiles, "CREEP"),
  legacyPaintedLayerPresent: !!state.sources.get("PaintedCreepLayer")?.length,
});
export const inspectPaintedPathing = (state: TerrainState, cells: Point2[]) => ({
  ...inspectMasks(state, cells, pathingFiles, "PATHING"),
  legacyPaintedLayerPresent: !!state.sources.get("PaintedPathingLayer")?.length,
});

function selectedCells(state: TerrainState, op: VisionEdit | CreepEdit | PathingEdit, kind: MaskKind): number[] {
  const {sizeX, sizeY} = dimensions(state);
  if (!("seed" in op)) {
    if (op.cells) return op.cells.map(cell => cellIndex(cell, sizeX, sizeY, kind));
    const area = op.area!;
    const [ox, oy] = state.descriptor.offset;
    const {minX, minY, maxX, maxY} = areaBounds(area);
    const selected: number[] = [];
    for (let y = Math.max(0, Math.ceil(minY - oy - 0.5)); y <= Math.min(sizeY - 1, Math.floor(maxY - oy - 0.5)); y++)
      for (let x = Math.max(0, Math.ceil(minX - ox - 0.5)); x <= Math.min(sizeX - 1, Math.floor(maxX - ox - 0.5)); x++)
        if (includesCell(state, area, x, y)) selected.push(y * sizeX + x);
    return selected;
  }

  const seed = cellIndex(op.seed, sizeX, sizeY, kind);
  const within = op.within ?? "cliff_level";
  if (op.area && !includesCell(state, op.area, op.seed.x, op.seed.y))
    throw new Error(`${kind}_FILL_SEED_OUTSIDE_AREA`);
  let values: ArrayLike<number>;
  if (within === "cliff_level") {
    const cliff = state.sources.get("t3SyncCliffLevel");
    if (!cliff?.length) throw new Error(`${kind}_FILL_CLIFF_GRID_REQUIRED`);
    const levels = readSyncCliffLevel(cliff);
    if (levels.sizeX !== sizeX || levels.sizeY !== sizeY || levels._raw.trailing.length)
      throw new Error(`${kind}_FILL_CLIFF_GRID_MISMATCH`);
    values = levels.heights;
  } else {
    const file = boundaryFiles[within];
    if (!supportsMaskFiles(state, [file])) throw new Error(`${kind}_FILL_BOUNDARY_GRID_UNSUPPORTED: ${file}`);
    values = grid(state, file).cells;
  }

  const queue = [seed];
  const seen = new Uint8Array(sizeX * sizeY);
  seen[seed] = 1;
  const enqueue = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= sizeX || y >= sizeY) return;
    const index = y * sizeX + x;
    if (seen[index]) return;
    seen[index] = 1;
    if (values[index] === values[seed] && (!op.area || includesCell(state, op.area, x, y))) queue.push(index);
  };
  for (let i = 0; i < queue.length; i++) {
    const x = queue[i] % sizeX, y = Math.floor(queue[i] / sizeX);
    enqueue(x - 1, y);
    enqueue(x + 1, y);
    enqueue(x, y - 1);
    enqueue(x, y + 1);
  }
  return queue;
}

function setMaskValue(state: TerrainState, file: string, indices: number[], value: 0 | 255) {
  const mask = grid(state, file);
  let changed = false;
  for (const index of indices) {
    if (mask.cells[index] === value) continue;
    mask.cells[index] = value;
    changed = true;
  }
  if (changed) state.sources.set(file, Buffer.from(writeCellAttribute(mask)));
}

export function editPaintedVision(state: TerrainState, op: VisionEdit) {
  if (!supportsPaintedVision(state)) throw new Error("VISION_GRID_PROFILE_UNSUPPORTED");
  const selected = selectedCells(state, op, "VISION");
  const value = op.mode === "clear" ? 0 : 255;
  const files = op.mode === "clear" ? Object.values(visionFiles) : [visionFiles[op.mode]];
  for (const file of files) setMaskValue(state, file, selected, value);
}

export function editPaintedCreep(state: TerrainState, op: CreepEdit) {
  if (!supportsPaintedCreep(state)) throw new Error("CREEP_GRID_PROFILE_UNSUPPORTED");
  const file = op.mode === "add" || op.mode === "remove" ? creepFiles.placed : creepFiles.disallowed;
  const value = op.mode === "add" || op.mode === "disallow" ? 255 : 0;
  setMaskValue(state, file, selectedCells(state, op, "CREEP"), value);
}

/** Native pathing bytes are eight coverage bits. Other brush families may
 * coexist at the same bits, and a different movement type can occupy the rest
 * of the same cell. Never replace the entire byte for a partial stroke. */
export function editPaintedPathing(state: TerrainState, op: PathingEdit) {
  if (!supportsPaintedPathing(state)) throw new Error("PATHING_GRID_PROFILE_UNSUPPORTED");
  const {sizeX, sizeY} = dimensions(state);
  const selected = op.op === "pathing.brush" && op.cells
    ? op.cells.map(cell => ({index: cellIndex(cell, sizeX, sizeY, "PATHING"), bits: cell.mask ?? 255}))
    : selectedCells(state, op, "PATHING").map(index => ({index, bits: 255}));
  const edited = pathingFiles[op.layer];
  const add = op.op === "pathing.fill_region" || op.mode === "add";
  const files = add && movementLayers.includes(edited) ? movementLayers : [edited];
  for (const file of files) {
    const mask = grid(state, file);
    let changed = false;
    for (const {index, bits} of selected) {
      const before = mask.cells[index];
      const after = add && file === edited ? (before | bits) : (before & ~bits);
      if (after === before) continue;
      mask.cells[index] = after;
      changed = true;
    }
    if (changed) state.sources.set(file, Buffer.from(writeCellAttribute(mask)));
  }
}

export const pathingBrushLayers = Object.keys(pathingFiles) as Array<keyof typeof pathingFiles>;

export function copyCellMasks(state: TerrainState, donor: TerrainState, op: TerrainRegionTransfer, files: MaskGroup, kind: MaskKind) {
  const names = Object.values(files);
  if (!supportsMaskFiles(state, names) || !supportsMaskFiles(donor, names))
    throw new Error(`${kind}_GRID_PROFILE_UNSUPPORTED`);
  const {sizeX, sizeY} = dimensions(state);
  const sourceSize = dimensions(donor);
  const {source, destination, width, height} = op;
  cellIndex({x: source.x + width - 1, y: source.y + height - 1}, sourceSize.sizeX, sourceSize.sizeY, kind);
  cellIndex({x: destination.x + width - 1, y: destination.y + height - 1}, sizeX, sizeY, kind);
  for (const name of names) {
    const from = grid(donor, name);
    const to = grid(state, name);
    let changed = false;
    for (let y = 0; y < height; y++) {
      const input = (source.y + y) * from.sizeX + source.x;
      const output = (destination.y + y) * to.sizeX + destination.x;
      for (let x = 0; x < width; x++) {
        const value = from.cells[input + x];
        if (to.cells[output + x] === value) continue;
        to.cells[output + x] = value;
        changed = true;
      }
    }
    if (changed) state.sources.set(name, Buffer.from(writeCellAttribute(to)));
  }
}
