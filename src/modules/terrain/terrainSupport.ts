import { type TerrainState } from "./operations.js";
import { TERRAIN_STYLES } from "./recipes.js";
import { modkitTerrainAvailable } from "../../integrations/modkit/runtime.js";
import {
  supportsPaintedCreep,
  supportsPaintedPathing,
  supportsPaintedVision,
} from "./paintedCellMasks.js";
import { supportsFoliageBrush, supportsFoliageGeneration } from "./foliage.js";
import { supportsWaterCopy } from "./waterCopy.js";
import { supportsGeometryCopy } from "./geometryCopy.js";
import { supportsTerrainTextures } from "./textureCopy.js";
export function terrainSupport(state: TerrainState) {
  const textureEditing = supportsTerrainTextures(state);
  return {
    read: true,
    heightBrush:
      !!state.sync &&
      state.descriptor.scale.every((v) => v === 1) &&
      [114, 115].includes(state.descriptor.version),
    textureBrush: textureEditing,
    textureRegionCopy: textureEditing,
    paletteUpdate:
      !!state.syncTextures && ([114, 115].includes(state.descriptor.version) || textureEditing),
    hideTerrain:
      !!state.visibility &&
      state.descriptor.scale.every((v) => v === 1) &&
      [114, 115].includes(state.descriptor.version),
    showTerrain:
      !!state.visibility &&
      state.descriptor.scale.every((v) => v === 1) &&
      [114, 115].includes(state.descriptor.version),
    paintedVisionEditing: supportsPaintedVision(state),
    paintedCreepEditing: supportsPaintedCreep(state),
    foliagePermissionEditing: supportsFoliageBrush(state),
    foliageGeneration: supportsFoliageGeneration(state),
    waterTableRead: state.water?.simple ?? false,
    waterEntries: state.water?.coverageKnown ?? false,
    waterBodyEditing: false,
    flatWaterRectangleEditing: state.water?.coverageKnown ?? false,
    waterRegionCopy: supportsWaterCopy(state),
    waterMaterialEditing: true,
    lightingPresetAssignment: true,
    lightingAmbientHDRDirectionalEditing: true,
    lightingCycleEditing: true,
    engineLightingPreview: false,
    waterCoverageKnown: state.water?.coverageKnown ?? false,
    proceduralStyles: Object.keys(TERRAIN_STYLES),
    wholeMapStamp: true,
    structuralCliffEditing: state.descriptor.version === 115 && !!state.sync && !!state.visibility,
    geometryRegionCopy: supportsGeometryCopy(state),
    nativeGeometryProfile:
      "v115 identity; rectangular two-cell lattice; adjacent cliff levels 0..15, including measured level 0/1 non-saddle edges and corners; saddles at positive levels; cardinal width-4 ramps from 1/2 through 14/15",
    nativeRampEditing: state.descriptor.version === 115 && !!state.sync && !!state.visibility,
    nativeSyncLevelLabels:
      "SMAP low-byte levels follow HMAP; saddle height correction is independent; upper SMAP bits are preserved",
    pathingPainting: supportsPaintedPathing(state),
    modkitTerrainToolsAvailable: modkitTerrainAvailable(),
    pathingPaintingTool:
      "terrain.pathing.brush/fill_region/copy_region; native CellAttribute masks. terrain.pathing.paint/fill remain raw ModKit tools.",
    nativeScalarColorEditingTool:
      "terrain.modkit.plan vertexColor.set; existing stroke bytes, not arbitrary RGBA",
    arbitraryWaterLevel: true,
    vertexColorPainting: false,
    syncStrategy: "preserve native residuals + quantized delta; dominant texture rule",
    editorOracle: "not run",
    runtimePathingProof: "unavailable",
  };
}
