import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { ModkitIntegration } from "../../integrations/modkit/runtime.js";

const components = new Set([
  "t3heightmap",
  "t3terrain.xml",
  "t3syncclifflevel",
  "objects",
  "mapinfo",
  "cellattribute_pnp",
  "cellattribute_pnb",
  "cellattribute_pcl",
]);

export async function terrainOverview(
  modkit: ModkitIntegration,
  snapshot: Awaited<ReturnType<ModkitIntegration["snapshot"]>>,
  request: { width: number; height: number; output: "png" | "html" | "both" },
  started: number,
) {
  const backend = await modkit.port("terrain");
  const inputs = new Map<string, Uint8Array>();
  const resolve = (relative: string) => modkit.workspace.resolveUserPath(relative);
  for (const name of await fs.readdir(snapshot.target)) {
    if (!components.has(name.toLowerCase())) continue;
    const source = resolve(path.join(snapshot.target, name));
    if ((await fs.stat(source)).size > 64 * 1024 * 1024)
      throw Error("MODKIT_TERRAIN_COMPONENT_BYTE_LIMIT");
    inputs.set(
      name.toLowerCase() === "t3heightmap" ? "t3HeightMap" : name,
      await fs.readFile(source),
    );
  }
  const { width, height, output } = request;
  const raw = await backend.terrain("overview", inputs, { width, height });
  const { default: sharp } = await import("sharp");
  const png = await sharp(raw, { limitInputPixels: 4194304 })
    .resize(width, height, { fit: "contain", background: "#101923" })
    .png()
    .toBuffer();
  const key = createHash("sha256").update(png).digest("hex").slice(0, 24);
  const directory = resolve(path.join(".sc2mcp-output", "map-preview", "overview-" + key));
  await fs.mkdir(directory, { recursive: true });
  const files: { html?: string; png?: string } = {};
  if (output !== "html") {
    files.png = resolve(path.join(directory, "Map.png"));
    await fs.writeFile(files.png, png);
  }
  if (output !== "png") {
    files.html = resolve(path.join(directory, "Map.html"));
    await fs.writeFile(
      files.html,
      `<!doctype html><html lang="en"><meta charset="utf-8"><title>ModKit terrain overview</title><style>body{background:#101923;color:#eee;font:16px system-ui;text-align:center}img{max-width:100%;height:auto}</style><h1>Terrain overview</h1><img alt="Top-down terrain overview" src="data:image/png;base64,${png.toString("base64")}"><p>Static terrain and markers. No game rendering or model textures.</p></html>`,
    );
  }
  const limitations = [
    "Static ModKit Terrain overview without catalog, textured models or interactive world rendering.",
  ];
  return {
    backend: "ModKit Terrain",
    renderer: "mapOverviewToPng",
    source: snapshot.source,
    inputRevision: snapshot.revision,
    files,
    cacheHit: false,
    artifactHits: {},
    png: files.png ? { width, height, mode: "topdown", limitations, diagnostics: [] } : undefined,
    limitations,
    elapsedMilliseconds: Math.round(performance.now() - started),
    editorUsed: false,
    engineValidated: false,
  };
}
