import type { Workspace } from "../../core/workspace.js";
import { HeightMap, TerrainDescriptor } from "../terrain/document.js";
import { followsMap, sha, type CutscenePreviewRequest } from "./previewResources.js";
import type { PreviewScene, PreviewTerrain, PreviewMesh } from "./types.js";

async function snapshot(workspace: Workspace) {
  const sources = await Promise.all(
    ["t3Terrain.xml", "t3HeightMap"].map(async (file) => {
      const { exists, staged, bytes } = await workspace.binary.read(file);
      return { file, exists, staged, bytes, sha256: sha(bytes) };
    }),
  );
  const files = sources.map(({ file, exists, staged, sha256 }) => ({
    file,
    exists,
    staged,
    sha256,
  }));
  return { sources, files, sha256: sha(JSON.stringify(files)) };
}

function displayMesh(grid: PreviewTerrain): PreviewMesh {
  // Thin only the context mesh. The pose sampler keeps the original grid.
  const { width: w, height: h, values: z, scale, offset } = grid;
  const cols = Math.min(257, w),
    rows = Math.min(257, h);
  const positions: number[] = [],
    indices: number[] = [],
    normals: number[] = [];
  const point = (x: number, y: number) => z[y * w + x];
  let low = Infinity,
    high = -Infinity;
  for (let row = 0; row < rows; row++) {
    const y = Math.round((row * (h - 1)) / (rows - 1));
    for (let col = 0; col < cols; col++) {
      const x = Math.round((col * (w - 1)) / (cols - 1)),
        value = point(x, y);
      const left = Math.max(0, x - 1),
        right = Math.min(w - 1, x + 1),
        up = Math.min(h - 1, y + 1),
        down = Math.max(0, y - 1);
      const nx = (point(left, y) - point(right, y)) / ((right - left) * scale[0]);
      const ny = (point(x, down) - point(x, up)) / ((up - down) * scale[1]);
      const len = Math.hypot(nx, ny, 1);
      normals.push(nx / len, ny / len, 1 / len);
      positions.push(offset[0] + x * scale[0], offset[1] + y * scale[1], value);
      low = Math.min(low, value);
      high = Math.max(high, value);
      if (col < cols - 1 && row < rows - 1) {
        const i = row * cols + col;
        indices.push(i, i + 1, i + cols, i + cols, i + 1, i + cols + 1);
      }
    }
  }
  const corner = [offset[0] + (w - 1) * scale[0], offset[1] + (h - 1) * scale[1]];
  return {
    positions,
    normals,
    indices,
    weights: [],
    joints: [],
    bones: [],
    inverseBind: [],
    clips: [],
    sha256: grid.sha256,
    source: "t3HeightMap",
    pose: "native-bind-geometry",
    issues: [],
    bounds: {
      min: [Math.min(offset[0], corner[0]), Math.min(offset[1], corner[1]), low],
      max: [Math.max(offset[0], corner[0]), Math.max(offset[1], corner[1]), high],
    },
    batches: [{ start: 0, count: indices.length, material: 0 }],
    materials: [
      {
        name: "Terrain reference",
        standard: {
          layers: {
            diffuse: {
              slot: "diffuse",
              texturePath: null,
              constantColor: { value: [0.23, 0.31, 0.35, 1] },
              channels: 1,
              op: 2,
              teamColorMode: 0,
              uvSource: 0,
              invert: false,
              clampResult: false,
              wrapX: false,
              wrapY: false,
            },
          },
          doubleLambert: false,
          clampOutput: false,
          blendMode: 0,
          priority: 0,
          specularity: 24,
          specMode: 0,
          specMult: 0,
          emisMult: 0,
          alphaTestThreshold: 0,
          twoSided: true,
          unshaded: false,
          usesVertexColor: false,
          usesVertexAlpha: false,
        },
      },
    ],
  };
}

function decode(source: Awaited<ReturnType<typeof snapshot>>, surface: boolean): PreviewTerrain {
  const { sources, files, sha256 } = source;
  if (sources.some((r) => !r.exists && !r.staged)) throw Error("TERRAIN_COMPONENTS_MISSING");
  const descriptor = new TerrainDescriptor(sources[0].bytes.toString("utf8"));
  const map = new HeightMap(sources[1].bytes, descriptor);
  const { width, height } = map;
  if (width * height > 1025 ** 2) throw Error("TERRAIN_PREVIEW_GRID_LIMIT");
  const values: number[] = [];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const h = map.z(x, y);
      if (!Number.isFinite(h)) throw Error("INVALID_TERRAIN_HEIGHT");
      values.push(h);
    }
  return {
    width,
    height,
    sha256,
    files,
    scale: descriptor.scale,
    offset: descriptor.offset,
    values,
    surface,
  };
}

export async function prepareTerrain(
  scene: PreviewScene,
  workspace: Workspace,
  mode: CutscenePreviewRequest["terrain"] = "auto",
) {
  const enabled = followsMap(scene);
  if (mode === "off" || (mode === "auto" && !enabled)) {
    if (enabled)
      scene.issues.push({ code: "TERRAIN_FOLLOW_DISABLED", detail: "Using authored Z." });
    return;
  }
  const source = await snapshot(workspace);
  try {
    const grid = decode(source, mode === "surface");
    if (grid.surface) {
      let id = "preview:terrain";
      while (scene.actors.some((a) => a.id === id) || Object.hasOwn(scene.models, id)) id += "-";
      scene.models[id] = displayMesh(grid);
      scene.actors.push({
        id,
        name: "Height reference",
        model: id,
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
        color: [1, 1, 1],
        visible: true,
        windows: [],
        clips: [],
        curves: [],
      });
    }
    scene.terrain = grid;
    scene.references.push(
      ...source.sources.map(({ file, sha256, bytes }) => ({ file, sha256, size: bytes.length })),
    );
  } catch (err) {
    if (mode !== "auto") throw err;
    scene.issues.push({ code: "TERRAIN_HEIGHT_UNAVAILABLE", detail: String(err) });
  }
  // Compare absence and draft state as well as both digests. A missing file
  // appearing mid-render invalidates the fallback view.
  return verify(workspace, source.sha256);
}
function verify(workspace: Workspace, expected: string) {
  return async () => {
    if ((await snapshot(workspace)).sha256 !== expected)
      throw Error("TERRAIN_CHANGED_DURING_PREVIEW");
  };
}
