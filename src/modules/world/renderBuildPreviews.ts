import { promises as fs } from "node:fs";
import path from "node:path";
import { TerrainWorkspace } from "../terrain/workspace.js";
import { worldTerrainMinimap } from "./minimap.js";
import { digest } from "./buildSupport.js";
import type {BuildInputs} from "./planSession.js";
import type { buildFoundation } from "./buildFoundation.js";

export async function renderBuildPreviews({
  copy,
  browse,
  attempt,
  finishStage,
  signal,
  dir,
  nativeMinimap,
  state,
  structures,
  spec,
  minimapMode,
  key,
}: BuildInputs &
  Pick<Awaited<ReturnType<typeof buildFoundation>>, "copy" | "browse" | "dir" | "state">) {
  const renderBuildPreviews = async () => {
    const previews: Record<string, string> = {};
    const previewTerrain = new TerrainWorkspace(copy, browse);
    for (const mode of ["height", "texture"] as const) {
      const image = await previewTerrain.preview(undefined, "", mode, 256);
      const target = path.join(attempt, mode + ".png");
      await fs.writeFile(target, Buffer.from(image.imageBase64, "base64"));
      previews[mode] = key(target);
    }
    finishStage("preview");
    signal?.throwIfAborted();
    const minimapSize = 256;
    const minimapFile = path.join(dir, "Minimap.tga");
    const frame = await nativeMinimap?.renderFinishedWithReview(key(dir), minimapSize, signal);
    const minimapBytes =
      frame?.bytes ??
      worldTerrainMinimap(state, structures, spec.zones[0].tileSet === "Redstone", minimapSize);
    await fs.writeFile(minimapFile, minimapBytes);
    const minimap = {
      backend: minimapMode,
      width: minimapSize,
      height: minimapSize,
      sha256: digest(await fs.readFile(minimapFile)),
    };
    finishStage("minimap");
    signal?.throwIfAborted();
    return { minimap, frame, previews };
  };
  const { minimap, frame, previews } = await renderBuildPreviews();
  return { minimap, frame, previews };
}
