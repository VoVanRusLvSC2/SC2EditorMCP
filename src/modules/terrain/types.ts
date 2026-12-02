export interface Point2 {
  x: number;
  y: number;
}
export type TerrainArea =
  | {
      type: "rectangle";
      minX: number;
      minY: number;
      maxX: number;
      maxY: number;
    }
  | { type: "circle"; center: Point2; radius: number }
  | { type: "polygon"; points: Point2[] }
  | { type: "corridor"; points: Point2[]; width: number };
export interface Brush {
  strength?: number;
  edgeBlend?: number;
  protectedAreas?: TerrainArea[];
  protectedEdgeBlend?: number;
}
export interface TexturePattern {
  seed:number;
  wavelength:number;
  threshold:number;
  transition:number;
}
export interface TerrainMaterialPatch {
  texture:string;
  wavelength:number;
  seed?:number;
  threshold:number;
  transition:number;
  strength:number;
  minHeight?:number;
  maxHeight?:number;
  minSlope?:number;
  maxSlope?:number;
}
export type TerrainStyle =
  | "forest"
  | "desert"
  | "city"
  | "snow"
  | "jungle"
  | "swamp"
  | "volcanic"
  | "badlands"
  | "coastal"
  | "space_platform";
export interface TerrainVisibilityRequest {
  directory?: string;
  /** World-space shape; membership is sampled at each cell center. */
  area?: TerrainArea;
  /** Explicit integer native cell coordinates. Exactly one of area/cells is required. */
  cells?: Point2[];
}
export type PaintedVisionLayer = "blocked" | "shrub" | "unrevealable";
export type PaintedCreepMode = "add" | "remove" | "allow" | "disallow";
export type PaintedPathingLayer = keyof typeof import("./paintedCellMasks.js").pathingFiles;
export type PaintedFillBoundary = PaintedVisionLayer | PaintedPathingLayer | "placed" | "disallowed" | "cliff_level";
export interface TerrainRegionTransfer {
  donorDirectory?: string;
  source: Point2;
  destination: Point2;
  width: number;
  height: number;
}
export type WaterCopyTransform = "translate" | "flip_x" | "flip_y";
export type TerrainOperation =
  | ({ op: "surface.hide" | "surface.show" } & Omit<TerrainVisibilityRequest, "directory">)
  | ({ op: "vision.paint"; mode: PaintedVisionLayer | "clear" } & Omit<TerrainVisibilityRequest, "directory">)
  | { op: "vision.fill"; mode: PaintedVisionLayer | "clear"; seed: Point2; within?: PaintedFillBoundary; area?: TerrainArea }
  | ({ op: "creep.paint"; mode: PaintedCreepMode } & Omit<TerrainVisibilityRequest, "directory">)
  | { op: "creep.fill"; mode: "add" | "disallow"; seed: Point2; within?: PaintedFillBoundary; area?: TerrainArea }
  | { op: "pathing.brush"; layer: PaintedPathingLayer; mode: "add" | "remove"; area?: TerrainArea; cells?: Array<Point2 & { mask?: number }> }
  | { op: "pathing.fill_region"; layer: PaintedPathingLayer; seed: Point2; within?: PaintedFillBoundary; area?: TerrainArea }
  | ({ op: "foliage.paint"; mode: "allow" | "disallow" } & Omit<TerrainVisibilityRequest, "directory">)
  | { op: "foliage.generate"; density: number; seed: number }
  | { op: "lighting.assign"; id: string }
  | { op: "lighting.region_paint"; area: TerrainArea; region: import("./lightingMap.js").LightingRegionIndex; blend: number; strength: number }
  | ({ op: "lighting.preset" } & import("./lighting.js").LightingPatch)
  | ({
      op: "height.raise" | "height.lower";
      area: TerrainArea;
      amount: number;
    } & Brush)
  | ({
      op: "height.set" | "height.flatten";
      area: TerrainArea;
      height: number | "currentMedian";
      heightMode?: "preserveCliffs" | "absolute";
    } & Brush)
  | ({
      op: "height.smooth";
      area: TerrainArea;
      radius?: number;
      iterations?: number;
      method?: "gaussian" | "edge_preserving";
      edgeThreshold?: number;
    } & Brush)
  | ({
      op: "height.noise";
      area: TerrainArea;
      amplitude: number;
      wavelength?: number;
      seed?: number;
    } & Brush)
  | ({
      op: "height.slope";
      area: TerrainArea;
      from: Point2;
      to: Point2;
      fromHeight: number;
      toHeight: number;
    } & Brush)
  | ({
      op: "texture.paint" | "texture.blend";
      area: TerrainArea;
      texture: string;
      pattern?:TexturePattern;
    } & Brush)
  | ({
      op: "texture.replace";
      area: TerrainArea;
      fromTexture: string;
      texture: string;
    } & Brush)
  | ({ op: "texture.smooth"; area: TerrainArea; radius?: number } & Brush)
  | ({ op: "texture.copy_region" | "vision.copy_region" | "creep.copy_region" | "pathing.copy_region" } & TerrainRegionTransfer)
  | ({ op: "geometry.copy_region" } & TerrainRegionTransfer)
  | { op: "cliff_doodad.place"; id: "TRaynor02DigSite"; center: Point2 }
  | ({ op: "water.copy_region"; transform?: WaterCopyTransform } & TerrainRegionTransfer)
  | ({
      op: "texture.paint_rules";
      area: TerrainArea;
      pattern?:TexturePattern;
      rules: Array<{
        texture: string;
        minHeight?: number;
        maxHeight?: number;
        heightFade?: number;
        minSlope?: number;
        maxSlope?: number;
        slopeFade?: number;
      }>;
    } & Brush)
  | {
      op: "palette.update";
      replacements: Array<{ slot: number; texture: string }>;
    }
  | {
      op: "water.create";
      area: Extract<TerrainArea, { type: "rectangle" }>;
      sourceIndex?: number;
      template?: string;
    }
  | {
      op: "water.update";
      index: number;
      template?: string;
      area: Extract<TerrainArea, { type: "rectangle" }>;
    }
  | ({ op: "water.material" } & import("./waterCatalog.js").WaterMaterialPatch)
  | { op: "water.remove"; index: number }
  | { op: "stamp.apply"; donorDirectory: string }
  | { op: "load.repair" }
  | {
      op: "cliff.paint" | "cliff.repair" | "ramp.create" | "ramp.remove" | "ramp.repair" | "pathing.paint";
      area?: TerrainArea;
      parameters: Record<string, unknown>;
    };
export interface TerrainIssue {
  severity: "error" | "warning";
  code: string;
  message: string;
}
export interface TerrainObjectAnchor {
  objectId: number;
  mode: "unit" | "absolute_doodad" | "implicit_absolute_doodad" | "other_doodad";
  beforeZ: number;
  afterZ: number;
  beforeGround?: number;
  afterGround?: number;
}
export interface TerrainPlanRequest {
  directory?: string;
  operations: TerrainOperation[];
  maxSlope?: number;
  objectAnchors?: {objectIds: number[]};
}
export interface HeightSetResult {
  operation: number;
  mode: "preserveCliffs" | "absolute";
  target?: number;
  requested: number;
  changed: number;
  reachedTarget: number;
  skipped: number;
  sampleSkipped: Array<Point2 & { reason: "protected_area" | "native_geometry" }>;
}
export interface TerrainPlanSummary {
  id: string;
  directory: string;
  operations: TerrainOperation[];
  files: Array<{
    file: string;
    beforeSha256: string;
    afterSha256: string;
    changedBytes: number;
    beforeBytes: number;
    afterBytes: number;
  }>;
  issues: TerrainIssue[];
  valid: boolean;
  changedVertices: number;
  heightResults?: HeightSetResult[];
  changedTexturePixels: number;
  objectAnchors?: TerrainObjectAnchor[];
  changedVisibilityCells: number;
  evidence: string[];
  sourceSha256: Record<string, string>;
  diskSha256: Record<string, string>;
  nativeEditorVerified: false;
}
