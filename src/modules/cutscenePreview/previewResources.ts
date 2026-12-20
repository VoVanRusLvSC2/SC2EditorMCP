import { createHash } from "node:crypto";
import type { Workspace } from "../../core/workspace.js";
import type { PreviewScene } from "./types.js";
export interface CutscenePreviewRequest {
  resourceMode?: "shared" | "embedded";
  file: string;
  postprocess?: boolean;
  displayGain?: number;
  terrain?: "auto" | "off" | "required" | "surface";
  reflectionStrength?: number;
  locale?: "enUS" | "ruRU";
  lightQuality?: number;
  lightPreset?: string;
  snapshots?: boolean;
  times?: number[];
  width?: number;
  height?: number;
  camera?: string;
  ticksPerSecond?: number;
  scaleMode?: "percent" | "factor";
  mode?: "solid" | "wireframe" | "skeleton";
  packages?: string[];
  assetOverrides?: Record<string, string>;
  textureMaxSize?: 512 | 1024 | 2048;
  filters?: string[];
  showGuides?: boolean;
}

export interface PreviewResources {
  workspace: Workspace;
  scene: PreviewScene;
  packages: string[];
  readGame: (file: string) => Promise<Buffer>;
  locateAsset: (logical: string, area?: string) => Promise<string | undefined>;
  localRefs: PreviewRef[];
}
export type PreviewRef = { file: string; sha256: string };
export type MediaReader = (
  logical: string,
) => Promise<{ bytes: Buffer; source: string } | undefined>;
export const sha = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");

export function followsMap(scene: PreviewScene) {
  return scene.actors.some(
    (actor) =>
      (actor.blendToTerrain ?? 0) > 0 || actor.curves.some((c) => c.property === "blendToTerrain"),
  );
}
