import {editNativeGeometry} from './nativeGeometry.js';
import {MAX_NATIVE_CLIFF_LEVEL} from './cliffProfile.js';
import { TERRAIN_CLIFF_HOLE_BIT, TerrainVisibility } from "./visibility.js";
import {repairLegacyTerrainLoadContract} from './loadContract.js';
import type { Brush, HeightSetResult, Point2, TerrainArea, TerrainIssue, TerrainOperation } from "./types.js";
import { componentListWithGameData, gameDataIndexWithCatalog } from "../data/catalogRegistration.js";
import { LightingCatalog } from "./lighting.js";
import { lightingMapFile, paintLightingMap } from "./lightingMap.js";
import { WaterCatalog } from "./waterCatalog.js";
import { areaBounds, areaDistance, areaWeight, gridAreaRows, valueNoise } from "../../core/geometry.js";
import { materialPatternWeight, selectTerrainMaterial } from "./materialPattern.js";
import { copyTextureRegion } from "./textureCopy.js";
import { generateFoliage, paintFoliage } from "./foliage.js";
import { copyWaterRegion } from "./waterCopy.js";
import { copyGeometryRegion } from "./geometryCopy.js";
import { placeDigSite } from "./cliffDoodad.js";
import {copyCellMasks, editPaintedCreep, editPaintedVision, editPaintedPathing, creepFiles, visionFiles, pathingFiles} from "./paintedCellMasks.js";
import {
  HeightMap,
  SyncHeightMap,
  SyncTextureInfo,
  TerrainDescriptor,
  TextureMasks,
  WaterEntries,
  WATER_CELL_SIZE,
} from "./document.js";

export const TERRAIN_COMPONENTS = [
  "t3Terrain.xml",
  "t3HeightMap",
  "t3TextureMasks",
  "t3SyncHeightMap",
  "t3SyncCliffLevel",
  "t3SyncTextureInfo",
  "t3CellFlags",
  "t3HardTile",
  "t3Water",
  "Base.SC2Data/GameData/WaterData.xml",
  "Base.SC2Data/GameData/LightData.xml",
  lightingMapFile,
  "Base.SC2Data/GameData/TerrainData.xml",
  "Base.SC2Data/GameData.xml",
  "ComponentList.SC2Components",
  "t3VertCol",
  "t3FluffDoodad",
  "PaintedPathingLayer",
  "PaintedCreepLayer",
  ...Object.values(pathingFiles),
  ...Object.values(visionFiles),
  ...Object.values(creepFiles),
  "t3SyncPathingInfo",
  "Terrain",
] as const;
import type { TerrainState,TerrainTouches } from "./terrainState.js";
export type { TerrainState,TerrainTouches } from "./terrainState.js";
export function parseState(sources: Map<string, Buffer>): TerrainState {
  const xml = sources.get("t3Terrain.xml"),
    hmap = sources.get("t3HeightMap");
  if (!xml?.length || !hmap?.length)
    throw new Error(
      "MISSING_TERRAIN_COMPONENTS: extract a map component directory first",
    );
  const descriptor = new TerrainDescriptor(xml.toString("utf8"));
  if (
    descriptor.vert.attrs.name !== "t3HeightMap" ||
    (sources.get("t3Terrain.xml")?.toString().includes('<masks name="') &&
      descriptor.parsed.nodes.find((n) => n.tag === "masks")?.attrs.name !==
        "t3TextureMasks")
  )
    throw new Error("CUSTOM_TERRAIN_COMPONENT_NAMES_UNSUPPORTED");
  const heights = new HeightMap(hmap, descriptor);
  const masks = sources.get("t3TextureMasks")?.length
    ? new TextureMasks(sources.get("t3TextureMasks")!)
    : undefined;
  if (
    masks &&
    (masks.width !== 8 * (heights.width - 1) ||
      masks.height !== 8 * (heights.height - 1))
  )
    throw new Error("UNSUPPORTED_TEXTURE_GRID_RATIO");
  const sync = sources.get("t3SyncHeightMap")?.length
    ? new SyncHeightMap(sources.get("t3SyncHeightMap")!, heights)
    : undefined;
  const syncTextures = sources.get("t3SyncTextureInfo")?.length
    ? new SyncTextureInfo(sources.get("t3SyncTextureInfo")!)
    : undefined;
  if (
    syncTextures &&
    (syncTextures.width !== heights.width - 1 ||
      syncTextures.height !== heights.height - 1)
  )
    throw new Error("SYNC_TEXTURE_DIMENSIONS_MISMATCH");
  const water = sources.get("t3Water")?.length
    ? new WaterEntries(sources.get("t3Water")!)
    : undefined;
  const catalog = sources.get("Base.SC2Data/GameData/WaterData.xml");
  const waterCatalog = catalog?.length ? new WaterCatalog(new TextDecoder("utf-8",{fatal:true}).decode(catalog)) : undefined;
  const flagBytes = sources.get("t3CellFlags");
  const visibility = flagBytes && flagBytes.length >= 32 && flagBytes.toString("ascii", 0, 4) === "LFCT" && flagBytes.readUInt32LE(4) === 102
    && flagBytes.readUInt32LE(24) === heights.width - 1 && flagBytes.readUInt32LE(28) === heights.height - 1
    && flagBytes.length === 32 + (heights.width - 1) * (heights.height - 1)
    ? new TerrainVisibility(flagBytes, heights.width - 1, heights.height - 1) : undefined;
  return { sources, descriptor, heights, masks, sync, syncTextures, water, waterCatalog, visibility };
}
function bounded(area: TerrainArea, state: TerrainState): void {
  const b = areaBounds(area),
    d = state.descriptor;
  const maxX = d.offset[0] + (d.width - 1) * d.scale[0],
    maxY = d.offset[1] + (d.height - 1) * d.scale[1];
  if (
    b.minX < d.offset[0] ||
    b.minY < d.offset[1] ||
    b.maxX > maxX ||
    b.maxY > maxY ||
    b.maxX <= b.minX ||
    b.maxY <= b.minY
  )
    throw new Error("TERRAIN_AREA_OUT_OF_BOUNDS");
}
function registerWaterCatalog(sources: Map<string, Buffer>) {
  const index = "Base.SC2Data/GameData.xml", manifest = "ComponentList.SC2Components";
  sources.set(index, Buffer.from(gameDataIndexWithCatalog(sources.get(index)?.toString("utf8") ?? "", "GameData/WaterData.xml")));
  sources.set(manifest, Buffer.from(componentListWithGameData(sources.get(manifest)?.toString("utf8") ?? "")));
}
interface GridBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}
function brushBounds(
  area: TerrainArea,
  state: TerrainState,
  pixels = false,
): GridBounds {
  const b = areaBounds(area),
    d = state.descriptor,
    density = pixels ? 8 : 1,
    center = pixels ? 0.5 : 0;
  return {
    minX: Math.max(
      0,
      Math.ceil(((b.minX - d.offset[0]) / d.scale[0]) * density - center),
    ),
    minY: Math.max(
      0,
      Math.ceil(((b.minY - d.offset[1]) / d.scale[1]) * density - center),
    ),
    maxX: Math.min(
      pixels ? state.masks!.width - 1 : d.width - 1,
      Math.floor(((b.maxX - d.offset[0]) / d.scale[0]) * density - center),
    ),
    maxY: Math.min(
      pixels ? state.masks!.height - 1 : d.height - 1,
      Math.floor(((b.maxY - d.offset[1]) / d.scale[1]) * density - center),
    ),
  };
}
function unionBounds(
  previous: GridBounds | undefined,
  next: GridBounds,
): GridBounds {
  return previous
    ? {
        minX: Math.min(previous.minX, next.minX),
        minY: Math.min(previous.minY, next.minY),
        maxX: Math.max(previous.maxX, next.maxX),
        maxY: Math.max(previous.maxY, next.maxY),
      }
    : next;
}
function operationWeight(
  op: Brush & { area: TerrainArea },
  p: Point2,
): number {
  const weight = areaWeight(op.area, p, op.edgeBlend ?? 0) * (op.strength ?? 1);
  if (!weight || !op.protectedAreas?.length) return weight;
  const blend = op.protectedEdgeBlend ?? 0;
  let distance = Infinity;
  for (const area of op.protectedAreas) {
    distance = Math.min(distance, -areaDistance(area, p));
    if (distance <= 0) return 0;
  }
  if (distance >= blend) return weight;
  const t = distance / blend;
  return weight * t * t * (3 - 2 * t);
}
function median(values: number[]): number {
  if (!values.length) throw new Error("EMPTY_TERRAIN_AREA");
  values.sort((a, b) => a - b);
  return values[Math.floor(values.length / 2)];
}
export function applyOperations(
  state: TerrainState,
  operations: TerrainOperation[],
  maxSlope?: number,
  touches?:TerrainTouches,
  regionDonors?: ReadonlyMap<string, TerrainState>,
) {
  const edit = terrainEditContext(state,operations,maxSlope,touches,regionDonors);
  const { originalHeights, originalMasks, issues, changes, heightResults, isProtected, flushHeightSync }=edit;
  for (const [operationIndex, op] of operations.entries()) {
    if (editRegion(edit,op)) continue;
    if (editEnvironment(edit,op)) continue;
    if (op.op.startsWith("height.")) paintHeights(edit,op,operationIndex);
    else paintTerrainTextures(edit,op);
  }
  flushHeightSync();
  if (state.sources.get("PaintedCreepLayer")?.length && operations.some(op => op.op.startsWith("creep."))) {
    issues.push({
      severity: "warning",
      code: "LEGACY_PAINTED_CREEP_PRESERVED",
      message: "The archive also contains a legacy PaintedCreepLayer. This plan edits the two current CellAttribute masks. Check the combined result in the Editor.",
    });
  }
  if (state.sources.get("PaintedPathingLayer")?.length && operations.some(op => op.op.startsWith("pathing."))) {
    issues.push({
      severity: "warning",
      code: "LEGACY_PAINTED_PATHING_PRESERVED",
      message: "The archive also contains a legacy PaintedPathingLayer. This plan edits the current CellAttribute masks. Check the combined result in the Editor.",
    });
  }
  let changedVertices = 0,
    changedTexturePixels = 0;
  if (changes.heightTouched || changes.nativeGeometryTouched) {
    const bounds = changes.nativeGeometryTouched
      ? {minX:0,minY:0,maxX:state.heights.width-1,maxY:state.heights.height-1}
      : changes.heightBounds!;
    for (let y = bounds.minY; y <= bounds.maxY; y++)
      for (let x = bounds.minX; x <= bounds.maxX; x++) {
        const delta = state.heights.z(x, y) - originalHeights.z(x, y);
        if (Math.abs(delta) > 1e-12) {
          changedVertices++;
          if (
            maxSlope !== undefined &&
            changes.heightBounds !== undefined &&
            x >= changes.heightBounds.minX && x <= changes.heightBounds.maxX &&
            y >= changes.heightBounds.minY && y <= changes.heightBounds.maxY &&
            x < state.heights.width - 1 &&
            y < state.heights.height - 1 &&
            !isProtected(x, y) &&
            state.heights.sample(state.heights.point(x, y)).slope > maxSlope
          )
            issues.push({
              severity: "error",
              code: "MAXIMUM_SLOPE",
              message: `Slope exceeds ${maxSlope} at ${x},${y}`,
            });
        }
      }
  }
  if (changes.textureTouched && state.masks && state.syncTextures) {
    const masks = state.masks,
      old = new TextureMasks(originalMasks!);
    for (
      let cy = Math.floor(changes.textureBounds!.minY / 8);
      cy <= Math.floor(changes.textureBounds!.maxY / 8);
      cy++
    )
      for (
        let cx = Math.floor(changes.textureBounds!.minX / 8);
        cx <= Math.floor(changes.textureBounds!.maxX / 8);
        cx++
      ) {
        const totals = Array(8).fill(0) as number[];
        let changed = false;
        for (let dy = 0; dy < 8; dy++)
          for (let dx = 0; dx < 8; dx++) {
            const x = cx * 8 + dx,
              y = cy * 8 + dy;
            let pixelChanged = false;
            for (let l = 0; l < 8; l++) {
              const w = masks.get(x, y, l);
              totals[l] += w;
              if (w !== old.get(x, y, l)) pixelChanged = true;
            }
            if (pixelChanged) {
              changedTexturePixels++;
              changed = true;
            }
          }
        if (changed) {
          const layer = totals.indexOf(Math.max(...totals));
          state.syncTextures.set(
            cx,
            cy,
            state.descriptor.blockSet(cx + 0.5, cy + 0.5) * 8 + layer,
          );
        }
      }
  }
  if (changes.protectedCount)
    issues.push({
      severity: "warning",
      code: "PROTECTED_NATIVE_GEOMETRY",
      message: `Skipped ${changes.protectedCount} brush visits near holes, cliff boundaries or ramps.`,
    });
  if (changes.absoluteAcrossGeometry)
    issues.push({
      severity: "warning",
      code: "ABSOLUTE_HEIGHT_NATIVE_GEOMETRY",
      message: `Wrote absolute heights at ${changes.absoluteAcrossGeometry} vertices near cliff boundaries, holes or ramps. Cliff levels, visibility and pathing were retained. Verify the resulting geometry in the Editor and route behavior in the game.`,
    });
  if (changes.heightTouched && operations.some((op) => op.op.startsWith("height.") &&
    (!("heightMode" in op) || op.heightMode !== "absolute")))
    issues.push({
      severity: "warning",
      code: "SYNC_DELTA_REFERENCE_SUPPORTED",
      message:
        "Sync heights retain native residuals and receive the quantized height delta. Editor save/reopen and runtime movement have not been executed.",
    });
  if (changes.textureTouched)
    issues.push({
      severity: "warning",
      code: "SYNC_TEXTURE_DOMINANT_RULE",
      message:
        "Changed sync cells use the dominant layer averaged over 8x8 mask pixels; native Editor equivalence remains unverified.",
    });
  // The caller owns this isolated buffer map. Reparse all supported serialized output.
  parseState(state.sources);
  return { issues, changedVertices, changedTexturePixels, heightResults };
}

function terrainEditContext(
  state: TerrainState,
  operations: TerrainOperation[],
  maxSlope?: number,
  touches?:TerrainTouches,
  regionDonors?: ReadonlyMap<string, TerrainState>,
) {
  const initial = Buffer.from(state.heights.bytes);
  const originalHeights = new HeightMap(initial, state.descriptor);
  let requestedCliffLevel = 3;
  for (const op of operations) {
    const level = op.op === 'cliff.paint' ? op.parameters.level : op.op === 'ramp.create' ? Number(op.parameters.lowerLevel ?? 1) + 1 : undefined;
    if (typeof level === 'number' && Number.isInteger(level) && level <= MAX_NATIVE_CLIFF_LEVEL) {
      requestedCliffLevel = Math.max(requestedCliffLevel, level);
    }
  }
  const originalMasks = state.masks
    ? Buffer.from(state.masks.bytes)
    : undefined;
  const issues: TerrainIssue[] = [];
  const changes = {
    heightTouched:false,textureTouched:false,nativeGeometryTouched:false,
    protectedCount:0,absoluteAcrossGeometry:0,
    heightBounds:undefined as GridBounds|undefined,textureBounds:undefined as GridBounds|undefined,
    pendingHeightBaseline:undefined as HeightMap|undefined,pendingHeightBounds:undefined as GridBounds|undefined,
  };
  const heightResults: HeightSetResult[] = [];
  const protection = new Uint8Array(state.heights.width * state.heights.height);
  const isProtected = (x: number, y: number): boolean => {
    const i = y * state.heights.width + x;
    if (!protection[i]) protection[i] = (state.heights.protected(x, y) || state.visibility?.touchesHiddenVertex(x, y)) ? 2 : 1;
    return protection[i] === 2;
  };
  // A native geometry operation writes its own measured SMAP values. Apply
  // pending ordinary height deltas before it, then start a new baseline for
  // later brushes. A final delta from the original map would count the native
  // cliff/ramp displacement twice and overwrite the donor residual correction.
  const flushHeightSync = () => {
    if (!changes.pendingHeightBaseline || !changes.pendingHeightBounds) return;
    for (let y = changes.pendingHeightBounds.minY; y <= changes.pendingHeightBounds.maxY; y++)
      for (let x = changes.pendingHeightBounds.minX; x <= changes.pendingHeightBounds.maxX; x++) {
        const delta = state.heights.z(x, y) - changes.pendingHeightBaseline.z(x, y);
        if (Math.abs(delta) > 1e-12) state.sync!.delta(x, y, delta);
      }
    changes.pendingHeightBaseline = undefined;
    changes.pendingHeightBounds = undefined;
  };
  return {
    state, operations, maxSlope, touches, regionDonors, initial, originalHeights, requestedCliffLevel,
    originalMasks, issues, changes, heightResults, protection, isProtected, flushHeightSync
  };
}

function editRegion(edit:ReturnType<typeof terrainEditContext>,op:TerrainOperation){
  const { state, operations, touches, regionDonors, requestedCliffLevel, issues, changes, protection, flushHeightSync }=edit;
  if (op.op === "load.repair") {
    if (operations.length !== 1) throw Error("TERRAIN_LOAD_REPAIR_MUST_BE_STANDALONE");
    const repair = repairLegacyTerrainLoadContract(state);
    if (repair.changed.length)
      issues.push({
        severity: "warning",
        code: "TERRAIN_LOAD_REPAIR_NATIVE_CHECK_REQUIRED",
        message:
          "Diagnosed legacy load fields repaired; surface heights/textures/cliff levels preserved. Validate the exact archive in the native engine.",
      });
    return true;
  }
  if ("area" in op && op.area) bounded(op.area, state);
  if (op.op === "vision.paint" || op.op === "vision.fill") {
    editPaintedVision(state, op);
    return true;
  }
  if (op.op === "creep.paint" || op.op === "creep.fill") {
    editPaintedCreep(state, op);
    return true;
  }
  if (op.op === "pathing.brush" || op.op === "pathing.fill_region") {
    editPaintedPathing(state, op);
    return true;
  }
  if (op.op === "foliage.paint") {
    paintFoliage(state, op);
    return true;
  }
  if (op.op === "foliage.generate") {
    generateFoliage(state, op);
    return true;
  }
  if (op.op === "vision.copy_region" || op.op === "creep.copy_region" || op.op === "pathing.copy_region") {
    const donor = op.donorDirectory === undefined ? state : regionDonors?.get(op.donorDirectory);
    const [kind, files] = ({
      "vision.copy_region": ["VISION", visionFiles],
      "creep.copy_region": ["CREEP", creepFiles],
      "pathing.copy_region": ["PATHING", pathingFiles],
    } as const)[op.op];
    if (!donor) throw new Error(`${kind}_COPY_DONOR_REQUIRED`);
    copyCellMasks(state, donor, op, files, kind);
    return true;
  }
  if (op.op === "surface.hide" || op.op === "surface.show") {
    const visibility = state.visibility;
    if (!visibility)
      throw new Error("VISIBILITY_COMPONENT_UNSUPPORTED: requires dimension-matched LFCT v102");
    const hidden = op.op === "surface.hide";
    if (op.cells) {
      for (const cell of op.cells) visibility.setHidden(cell.x, cell.y, hidden);
    } else if (op.area) {
      const bounds = brushBounds(op.area, state);
      // Cell centers, rather than height vertices, define the boolean visibility brush.
      const b = areaBounds(op.area),
        d = state.descriptor;
      const minX = Math.max(0, Math.floor((b.minX - d.offset[0]) / d.scale[0]));
      const minY = Math.max(0, Math.floor((b.minY - d.offset[1]) / d.scale[1]));
      for (let y = minY; y <= Math.min(visibility.height - 1, bounds.maxY); y++)
        for (let x = minX; x <= Math.min(visibility.width - 1, bounds.maxX); x++) {
          const point = {
            x: d.offset[0] + (x + 0.5) * d.scale[0],
            y: d.offset[1] + (y + 0.5) * d.scale[1],
          };
          if (areaWeight(op.area, point) > 0) visibility.setHidden(x, y, hidden);
        }
    }
    protection.fill(0);
    return true;
  }
  if (op.op === "stamp.apply") throw new Error("STAMP_REQUIRES_WORKSPACE_RESOLUTION");
  if (op.op === "cliff_doodad.place") {
    if (operations.length !== 1) throw Error("CLIFF_DOODAD_PLACEMENT_MUST_BE_STANDALONE");
    if (placeDigSite(state, op.center))
      issues.push({severity: "warning", code: "NATIVE_NAVIGATION_NOT_REBUILT",
        message: "The shaft and cutout are saved together. Engine navigation requires separate verification."});
    return true;
  }
  if (
    op.op === "geometry.copy_region" ||
    op.op === "cliff.paint" ||
    op.op === "cliff.repair" ||
    op.op === "ramp.create" ||
    op.op === "ramp.remove" ||
    op.op === "ramp.repair"
  ) {
    flushHeightSync();
    if (op.op === "geometry.copy_region") {
      const donor = op.donorDirectory === undefined ? state : regionDonors?.get(op.donorDirectory);
      if (!donor) throw new Error("GEOMETRY_COPY_DONOR_REQUIRED");
      if (!copyGeometryRegion(state, donor, op)) return true;
    } else editNativeGeometry(state, op, touches?.nativeGeometry?.bind(touches), requestedCliffLevel);
    changes.nativeGeometryTouched = true;
    if (!issues.some((i) => i.code === "NATIVE_NAVIGATION_NOT_REBUILT"))
      issues.push({
        severity: "warning",
        code: "NATIVE_NAVIGATION_NOT_REBUILT",
        message:
          "Native geometry components changed; engine navigation/collision caches were not rebuilt. CellAttribute paint alone does not prove valid placement or traversal. Run exact-archive ground tests before accepting this terrain.",
      });
    protection.fill(0);
    return true;
  }
  if (op.op === "pathing.paint")
    throw new Error(
      "NATIVE_TERRAIN_OPERATION_UNAVAILABLE: use pathing.brush in a terrain plan, or terrain.modkit.plan for raw CellAttribute masks",
    );
  if (op.op === "palette.update") {
    if (!state.syncTextures) throw new Error("SYNC_TEXTURE_COMPONENT_REQUIRED");
    const source = state.descriptor.replaceTextures(op.replacements);
    state.sources.set("t3Terrain.xml", Buffer.from(source));
    state.sources.set("t3SyncTextureInfo", state.syncTextures.rename(op.replacements));
    state.descriptor = new TerrainDescriptor(source);
    state.heights = new HeightMap(state.heights.bytes, state.descriptor);
    state.syncTextures = new SyncTextureInfo(state.sources.get("t3SyncTextureInfo")!);
    return true;
  }
  return false;
}

function editEnvironment(edit:ReturnType<typeof terrainEditContext>,op:TerrainOperation){
  const { state, regionDonors, issues }=edit;
  if (op.op === "lighting.region_paint") {
    const next = paintLightingMap(state.descriptor, state.sources.get(lightingMapFile), op.area, op.region, op.blend, op.strength);
    if (next) state.sources.set(lightingMapFile, next);
    return true;
  }
  if (op.op === "lighting.assign" || op.op === "lighting.preset") {
    const name = op.op === "lighting.assign" ? "TerrainData.xml" : "LightData.xml";
    const file = `Base.SC2Data/GameData/${name}`;
    const catalog = new LightingCatalog(
      new TextDecoder("utf-8", { fatal: true }).decode(
        state.sources.get(file)?.length
          ? state.sources.get(file)!
          : Buffer.from("<Catalog></Catalog>"),
      ),
      op.op === "lighting.assign" ? "CTerrain" : "CLight",
    );
    const tileSet = state.descriptor.heightMap.attrs.tileSet;
    if (op.op === "lighting.assign" && !tileSet) throw new Error("MAP_TILESET_REQUIRED");
    if (
      op.op === "lighting.assign" &&
      state.sources.get("Base.SC2Data/GameData/LightData.xml")?.length
    )
      state.sources.set(
        "Base.SC2Data/GameData.xml",
        Buffer.from(
          gameDataIndexWithCatalog(
            state.sources.get("Base.SC2Data/GameData.xml")?.toString("utf8") ?? "",
            "GameData/LightData.xml",
          ),
        ),
      );
    const next = op.op === "lighting.assign" ? catalog.bind(tileSet, op.id) : catalog.patch(op);
    state.sources.set(file, Buffer.from(next));
    state.sources.set(
      "Base.SC2Data/GameData.xml",
      Buffer.from(
        gameDataIndexWithCatalog(
          state.sources.get("Base.SC2Data/GameData.xml")?.toString("utf8") ?? "",
          `GameData/${name}`,
        ),
      ),
    );
    state.sources.set(
      "ComponentList.SC2Components",
      Buffer.from(
        componentListWithGameData(
          state.sources.get("ComponentList.SC2Components")?.toString("utf8") ?? "",
        ),
      ),
    );
    issues.push({
      severity: "warning",
      code: "LIGHTING_EDITOR_NOT_RUN",
      message:
        "Native catalog lighting binding edited; Editor/game visual acceptance has not been run. Preset edits affect every reference to that id.",
    });
    return true;
  }
  if (op.op === "water.material") {
    const source =
      state.waterCatalog?.source ?? '<?xml version="1.0" encoding="utf-8"?>\n<Catalog></Catalog>\n';
    const next = new WaterCatalog(source).patch(op, true);
    state.waterCatalog = new WaterCatalog(next);
    state.sources.set("Base.SC2Data/GameData/WaterData.xml", Buffer.from(next));
    registerWaterCatalog(state.sources);
    issues.push({
      severity: "warning",
      code: "WATER_MATERIAL_SHARED",
      message: `CWater ${op.id} settings affect all rectangles using this template; use a new id with parent for isolated settings.`,
    });
    return true;
  }
  if (op.op === "water.copy_region") {
    const donor = op.donorDirectory === undefined ? state : regionDonors?.get(op.donorDirectory);
    if (!donor) throw new Error("WATER_COPY_DONOR_REQUIRED");
    if (copyWaterRegion(state, donor, op) && op.donorDirectory !== undefined && state.waterCatalog)
      registerWaterCatalog(state.sources);
    return true;
  }
  if (op.op === "water.create" || op.op === "water.update" || op.op === "water.remove") {
    if (!state.water) {
      if (op.op !== "water.create" || !op.template) throw new Error("WATER_COMPONENT_REQUIRED");
      const empty = Buffer.alloc(32);
      empty.write("WATR");
      empty.writeUInt32LE(110, 4);
      state.water = new WaterEntries(empty);
    }
    let bytes: Buffer;
    if (op.op === "water.remove") bytes = state.water.edit("remove", op.index);
    else if (op.op === "water.update") bytes = state.water.edit("update", op.index, op.area, op.template);
    else if (op.area.type === "rectangle") bytes = state.water.edit("create", op.sourceIndex ?? 0, op.area, op.template);
    else {
      const { offset, scale, width, height } = state.descriptor;
      const bounds = areaBounds(op.area);
      if (scale[0] !== 1 || scale[1] !== 1 || !offset.slice(0, 2).every(v => v % WATER_CELL_SIZE === 0))
        throw new Error("WATER_SHAPE_REQUIRES_ALIGNED_UNIT_GRID");
      if (bounds.minX < offset[0] || bounds.minY < offset[1] ||
          bounds.maxX > offset[0] + width - 1 || bounds.maxY > offset[1] + height - 1)
        throw new Error("WATER_SHAPE_OUT_OF_BOUNDS");
      const rows = gridAreaRows(op.area, WATER_CELL_SIZE);
      if (rows.some(row => row.maxX > offset[0] + width - 1 || row.maxY > offset[1] + height - 1))
        throw new Error("WATER_SHAPE_OUT_OF_BOUNDS");
      bytes = state.water.createGridRows(rows, op.sourceIndex ?? 0, op.template);
    }
    state.sources.set("t3Water", bytes);
    state.water = new WaterEntries(bytes);
    if (op.op !== "water.remove" && state.waterCatalog) registerWaterCatalog(state.sources);
    issues.push({
      severity: "warning",
      code: "WATER_TEMPLATE_LEVEL",
      message:
        "Water inherits all settings and level from its existing template; custom liquid height is not decoded.",
    });
    return true;
  }
  return false;
}

function paintHeights(edit:ReturnType<typeof terrainEditContext>,op:TerrainOperation,operationIndex:number){
  const heightBrushStage = prepareHeightBrush(edit, op, operationIndex);
  const { state, operation, read, bounds, hm, set, report, isProtected, readWidth, readOffset, absolute, changes, target, touches } = heightBrushStage;
    const tolerance = Math.abs(state.descriptor.quantizeScale * state.descriptor.scale[2]) / 2 + 1e-10;
    const iterations = operation.op === "height.smooth" ? (operation.iterations ?? 1) : 1;
    let input = read;
    for (let iteration = 0; iteration < iterations; iteration++) {
      const output = Float64Array.from(input);
      for (let y = bounds.minY; y <= bounds.maxY; y++)
        for (let x = bounds.minX; x <= bounds.maxX; x++) {
          const p = hm.point(x, y);
          const w = operationWeight(operation, p);
          const blockedByArea = !w && !!set?.protectedAreas?.length &&
            operationWeight({ ...set, protectedAreas: undefined }, p) > 0;
          if (!w && !blockedByArea) continue;
          if (report) report.requested++;
          const nativeProtection = isProtected(x, y);
          const i = y * readWidth + x - readOffset;
          const old = input[i];
          if (blockedByArea || (!absolute && nativeProtection)) {
            if (nativeProtection && !blockedByArea) changes.protectedCount++;
            if (report) {
              report.skipped++;
              if (report.sampleSkipped.length < 100)
                report.sampleSkipped.push({ x, y, reason: blockedByArea ? "protected_area" : "native_geometry" });
              if (target !== undefined && Math.abs(old - target) <= tolerance) report.reachedTarget++;
            }
            continue;
          }
          if (absolute) {
            const actual = hm.setZ(x, y, target!, true);
            heightBrushStage.sync.setZ(x, y, actual);
            if (nativeProtection) changes.absoluteAcrossGeometry++;
            if (actual !== old) report!.changed++;
            if (Math.abs(actual - target!) <= tolerance) report!.reachedTarget++;
            touches?.height(x, y);
            continue;
          }
          touches?.height(x, y);
          let next = old;
          if (operation.op === "height.raise" || operation.op === "height.lower")
            next = old + operation.amount * (operation.op === "height.lower" ? -1 : 1);
          else if (operation.op === "height.set" || operation.op === "height.flatten")
            next = target!;
          else if (operation.op === "height.noise")
            next =
              old +
              valueNoise(
                p.x / (operation.wavelength ?? 8),
                p.y / (operation.wavelength ?? 8),
                operation.seed ?? 1,
              ) *
                operation.amplitude;
          else if (operation.op === "height.slope") {
            const dx = operation.to.x - operation.from.x,
              dy = operation.to.y - operation.from.y,
              n = dx * dx + dy * dy;
            if (!n) throw new Error("SLOPE_ENDPOINTS_COINCIDE");
            const t = Math.max(
              0,
              Math.min(1, ((p.x - operation.from.x) * dx + (p.y - operation.from.y) * dy) / n),
            );
            next = operation.fromHeight + (operation.toHeight - operation.fromHeight) * t;
          } else if (operation.op === "height.smooth") {
            const radius = operation.radius ?? 2;
            let sum = 0,
              total = 0;
            for (let dy = -radius; dy <= radius; dy++)
              for (let dx = -radius; dx <= radius; dx++) {
                const nx = x + dx,
                  ny = y + dy;
                if (
                  nx < 0 ||
                  ny < 0 ||
                  nx >= hm.width ||
                  ny >= hm.height ||
                  hm.mask(nx, ny) !== hm.mask(x, y) ||
                  isProtected(nx, ny)
                )
                  continue;
                const value = input[ny * readWidth + nx - readOffset];
                let weight = Math.exp(-(dx * dx + dy * dy) / (2 * Math.max(0.5, radius / 2) ** 2));
                if (operation.method !== "gaussian")
                  weight *= Math.exp(
                    -(((value - old) / (operation.edgeThreshold ?? 0.5)) ** 2) / 2,
                  );
                sum += value * weight;
                total += weight;
              }
            next = total ? sum / total : old;
          }
          output[i] = old + (next - old) * w;
        }
      input = output;
    }
    for (let y = bounds.minY; y <= bounds.maxY; y++)
      for (let x = bounds.minX; x <= bounds.maxX; x++) {
        const i = y * readWidth + x - readOffset;
        if (input[i] !== read[i]) hm.setZ(x, y, input[i]);
        if (report && !absolute && operationWeight(operation, hm.point(x, y)) > 0 && !isProtected(x, y)) {
          const actual = hm.z(x, y);
          if (actual !== read[i]) report.changed++;
          if (target !== undefined && Math.abs(actual - target) <= tolerance) report.reachedTarget++;
        }
      }
}

function paintTerrainTextures(edit:ReturnType<typeof terrainEditContext>,op:TerrainOperation){
  const { state, touches, regionDonors, changes }=edit;
  if (op.op === "texture.copy_region") {
    const donor = op.donorDirectory === undefined ? state : regionDonors?.get(op.donorDirectory);
    if (!donor) throw new Error("TEXTURE_COPY_DONOR_REQUIRED");
    changes.textureBounds = unionBounds(changes.textureBounds, copyTextureRegion(state, donor, op, touches));
    changes.textureTouched = true;
    return;
  }
  if (op.op.startsWith("texture.")) {
    const operation = op as Extract<TerrainOperation, { op: `texture.${string}`; area: TerrainArea }>;
    const masks = state.masks;
    if (!masks || !state.syncTextures) throw new Error("TEXTURE_COMPONENTS_REQUIRED");
    changes.textureTouched = true;
    const bounds = brushBounds(operation.area, state, true);
    changes.textureBounds = unionBounds(changes.textureBounds, bounds);
    const slots = new Map(
      state.descriptor.textures
        .filter((t) => t.id)
        .map((t) => [`${Math.floor(t.slot / 8)}:${t.id}`, t.slot]),
    );
    const previous =
      operation.op === "texture.smooth" ? new TextureMasks(Buffer.from(masks.bytes)) : undefined;
    const flags = state.visibility;
    const cliffGrid = state.sources.get("t3SyncCliffLevel");
    const canPaintLevelZero = !!flags && state.descriptor.version === 115 &&
      cliffGrid?.length === 32 + flags.width * flags.height * 2 &&
      cliffGrid.toString("ascii", 0, 4) === "CLIF" && cliffGrid.readUInt32LE(4) === 100 &&
      cliffGrid.readUInt32LE(8) === flags.width && cliffGrid.readUInt32LE(12) === flags.height;
    for (let y = bounds.minY; y <= bounds.maxY; y++)
      for (let x = bounds.minX; x <= bounds.maxX; x++) {
        const gx = (x + 0.5) / 8,
          gy = (y + 0.5) / 8;
        const p = {
          x: gx * state.descriptor.scale[0] + state.descriptor.offset[0],
          y: gy * state.descriptor.scale[1] + state.descriptor.offset[1],
        };
        let weight = operationWeight(
          operation.op === "texture.blend" && operation.strength === undefined
            ? { ...operation, strength: 0.5 }
            : operation,
          p,
        );
        if ("pattern" in operation && operation.pattern)
          weight *= materialPatternWeight(p, operation.pattern);
        if (!weight) continue;
        const sample = state.heights.sample(p);
        const cellX = Math.floor(gx), cellY = Math.floor(gy);
        if (flags?.hidden(cellX, cellY)) continue;
        if (sample.mask === 0) {
          if (!canPaintLevelZero) continue;
          const cliffHole = !!(flags.raw(cellX, cellY) & TERRAIN_CLIFF_HOLE_BIT);
          if (cliffHole) {
            // The native 2x2 cliff mesh replaces the height-map surface but
            // samples its textures along the lower skirt. Keep the authored
            // color continuous across mixed level-zero tiles.
            const tileX = cellX & ~1, tileY = cellY & ~1;
            if (tileX + 2 >= state.heights.width || tileY + 2 >= state.heights.height) continue;
            const levels = [
              state.heights.mask(tileX, tileY), state.heights.mask(tileX + 2, tileY),
              state.heights.mask(tileX, tileY + 2), state.heights.mask(tileX + 2, tileY + 2),
            ];
            if (!levels.includes(0) || levels.every(level => level === 0)) continue;
          } else if (cliffGrid.readUInt16LE(32 + (cellY * flags.width + cellX) * 2) !== 0) {
            continue;
          }
        }
        touches?.texture(x, y);
        const set = state.descriptor.blockSet(gx, gy);
        if (!Number.isInteger(set) || set < 0 || set >= state.syncTextures.setCount)
          throw new Error("INVALID_BLOCK_TEXTURE_SET");
        if (operation.op === "texture.smooth") {
          const radius = operation.radius ?? 2;
          const smoothed: number[] = [];
          for (let layer = 0; layer < 8; layer++) {
            let sum = 0,
              n = 0;
            for (let dy = -radius; dy <= radius; dy++)
              for (let dx = -radius; dx <= radius; dx++) {
                const nx = x + dx,
                  ny = y + dy;
                if (
                  nx < 0 ||
                  ny < 0 ||
                  nx >= masks.width ||
                  ny >= masks.height ||
                  state.descriptor.blockSet((nx + 0.5) / 8, (ny + 0.5) / 8) !== set
                )
                  continue;
                sum += previous!.get(nx, ny, layer);
                n++;
              }
            smoothed.push(previous!.get(x, y, layer) * (1 - weight) + (sum / n) * weight);
          }
          masks.setWeights(x, y, smoothed);
          continue;
        }
        let texture: string | undefined;
        if (operation.op === "texture.paint_rules") {
          const selected = selectTerrainMaterial(operation.rules, sample.height, sample.slope);
          texture = selected.texture;
          weight *= selected.weight;
        } else texture = operation.texture;
        if (!texture) continue;
        const slot = slots.get(`${set}:${texture}`);
        if (slot === undefined)
          throw new Error(`TEXTURE_NOT_IN_ACTIVE_PALETTE: ${texture} in texture set ${set}`);
        if (operation.op === "texture.replace") {
          const oldSlot = slots.get(`${set}:${operation.fromTexture}`);
          if (oldSlot === undefined) continue;
          masks.replace(x, y, oldSlot % 8, slot % 8, weight);
          continue;
        }
        masks.paint(x, y, slot % 8, weight);
      }
  }
}


function prepareHeightBrush(edit:ReturnType<typeof terrainEditContext>,op:TerrainOperation,operationIndex:number) {
  const { state, touches, changes, heightResults, isProtected, flushHeightSync }=edit;
    const operation = op as Extract<TerrainOperation, { op: `height.${string}` }>,
      hm = state.heights;
    if (!state.sync) throw new Error("SYNC_HEIGHT_COMPONENT_REQUIRED");
    const set = operation.op === "height.set" || operation.op === "height.flatten" ? operation : undefined;
    const absolute = set?.heightMode === "absolute";
    if (absolute) {
      if (typeof set.height !== "number" || (set.strength ?? 1) !== 1 || (set.edgeBlend ?? 0) !== 0)
        throw Error("ABSOLUTE_HEIGHT_REQUIRES_NUMERIC_TARGET_AND_FULL_STRENGTH");
      flushHeightSync();
    } else {
      changes.pendingHeightBaseline ??= new HeightMap(Buffer.from(state.heights.bytes), state.descriptor);
    }
    changes.heightTouched = true;
    const bounds = brushBounds(operation.area, state);
    changes.heightBounds = unionBounds(changes.heightBounds, bounds);
    if (!absolute) changes.pendingHeightBounds = unionBounds(changes.pendingHeightBounds, bounds);
    // Only the brush and its sampling halo are read. Smooth iterations change
    // the brush itself; the surrounding halo stays fixed, so one radius is
    // sufficient even for multiple iterations and protected cells.
    const halo = operation.op === "height.smooth" ? (operation.radius ?? 2) : 0;
    const readMinX = Math.max(0, bounds.minX - halo),
      readMinY = Math.max(0, bounds.minY - halo);
    const readWidth = Math.max(0, Math.min(hm.width - 1, bounds.maxX + halo) - readMinX + 1);
    const readHeight = Math.max(0, Math.min(hm.height - 1, bounds.maxY + halo) - readMinY + 1);
    const readOffset = readMinY * readWidth + readMinX;
    const read = Float64Array.from({ length: readWidth * readHeight }, (_, i) =>
      hm.z(readMinX + (i % readWidth), readMinY + Math.floor(i / readWidth)),
    );
    const values: number[] = [];
    if (
      (operation.op === "height.flatten" || operation.op === "height.set") &&
      operation.height === "currentMedian"
    )
      for (let y = bounds.minY; y <= bounds.maxY; y++)
        for (let x = bounds.minX; x <= bounds.maxX; x++)
          if (operationWeight(operation, hm.point(x, y)) > 0 && !isProtected(x, y))
            values.push(read[y * readWidth + x - readOffset]);
    const target =
      operation.op === "height.flatten" || operation.op === "height.set"
        ? operation.height === "currentMedian"
          ? median(values)
          : operation.height
        : undefined;
    const report: HeightSetResult | undefined = set ? {
      operation: operationIndex,
      mode: set.heightMode ?? "preserveCliffs",
      ...(Number.isFinite(target) ? { target } : {}),
      requested: 0, changed: 0, reachedTarget: 0, skipped: 0, sampleSkipped: [],
    } : undefined;
    if (report) heightResults.push(report);
  return { sync:state.sync, state, operation, read, bounds, hm, set, report, isProtected, readWidth, readOffset, absolute, changes, target, touches };
}
