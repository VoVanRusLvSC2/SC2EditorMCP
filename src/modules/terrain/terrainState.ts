import type {
  HeightMap,
  SyncHeightMap,
  SyncTextureInfo,
  TerrainDescriptor,
  TextureMasks,
  WaterEntries,
} from "./document.js";
import type { WaterCatalog } from "./waterCatalog.js";
import type { TerrainVisibility } from "./visibility.js";

export interface TerrainState {
  sources: Map<string, Buffer>;
  descriptor: TerrainDescriptor;
  heights: HeightMap;
  masks?: TextureMasks;
  sync?: SyncHeightMap;
  syncTextures?: SyncTextureInfo;
  water?: WaterEntries;
  waterCatalog?: WaterCatalog;
  visibility?: TerrainVisibility;
}
export interface NativeGeometryCoverage {
  vertices: ReadonlySet<number>;
  cells: ReadonlySet<number>;
}
export interface TerrainTouches {
  height(x: number, y: number): void;
  texture(x: number, y: number): void;
  nativeGeometry?(coverage: NativeGeometryCoverage): void;
}

import type { Point2 } from "./types.js";
export function terrainSurface(
  s: TerrainState,
  loaded?: { sourceSha256: Record<string, string>; diskSha256: Record<string, string> },
) {
  const textureIds = new Map(s.descriptor.textures.map((t) => [t.slot, t.id]));
  const protection = new Uint8Array(s.heights.width * s.heights.height);
  const sampleGround = (p: Point2) => {
    const sample = s.heights.sample(p),
      gx = (p.x - s.descriptor.offset[0]) / s.descriptor.scale[0],
      gy = (p.y - s.descriptor.offset[1]) / s.descriptor.scale[1];
    const x = Math.round(gx),
      y = Math.round(gy),
      i = y * s.heights.width + x;
    if (!protection[i])
      protection[i] = s.heights.protected(x, y) || s.visibility?.touchesHiddenVertex(x, y) ? 2 : 1;
    return {
      ...p,
      ...sample,
      hidden: s.visibility?.atGrid(gx, gy) ?? false,
      nativeMeshHole: !!(
        (s.visibility?.raw(
          Math.max(0, Math.min(s.heights.width - 2, Math.floor(gx))),
          Math.max(0, Math.min(s.heights.height - 2, Math.floor(gy))),
        ) ?? 0) & 1
      ),
      protected: protection[i] === 2,
      textures: undefined as Array<{ id: string; weight: number }> | undefined,
      water: s.water?.coverageKnown ? s.water.at(p) : undefined,
      heightEvidence: "reference-supported dequantization; native geometry sampling unverified",
      pathing: "unknown",
    };
  };
  return {
    sourceSha256: loaded?.sourceSha256,
    diskSha256: loaded?.diskSha256,
    bounds: {
      minX: s.descriptor.offset[0],
      minY: s.descriptor.offset[1],
      maxX: s.descriptor.offset[0] + (s.heights.width - 1) * s.descriptor.scale[0],
      maxY: s.descriptor.offset[1] + (s.heights.height - 1) * s.descriptor.scale[1],
    },
    waterCoverageKnown: s.water?.coverageKnown ?? false,
    texturesKnown: !!s.masks,
    sampleGround,
    sample: (p: Point2) => {
      const gx = (p.x - s.descriptor.offset[0]) / s.descriptor.scale[0],
        gy = (p.y - s.descriptor.offset[1]) / s.descriptor.scale[1];
      const point = sampleGround(p),
        px = s.masks ? Math.min(s.masks.width - 1, Math.floor(gx * 8)) : 0,
        py = s.masks ? Math.min(s.masks.height - 1, Math.floor(gy * 8)) : 0,
        set = s.descriptor.blockSet(
          Math.min(s.heights.width - 1 - 1e-9, gx),
          Math.min(s.heights.height - 1 - 1e-9, gy),
        );
      return {
        ...point,
        textures: s.masks
          ?.weights(px, py)
          .map((weight, layer) => ({
            id: textureIds.get(set * 8 + layer) ?? "",
            weight,
          }))
          .filter((t) => t.weight > 0),
      };
    },
  };
}
