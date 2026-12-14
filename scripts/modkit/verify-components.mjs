import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { URL } from "node:url";

export const registry = JSON.parse(
  await fs.readFile(new URL("./pins.json", import.meta.url), "utf8"),
);
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
export async function fullInventory(root) {
  const files = [];
  async function visit(name) {
    const file = path.join(root, name),
      stat = await fs.lstat(file);
    if (stat.isDirectory()) {
      for (const entry of (await fs.readdir(file)).sort()) await visit(name + "/" + entry);
    } else {
      if (!stat.isFile() || stat.size > 256 * 1024 * 1024)
        throw Error("MODKIT_UNEXPECTED_COMPONENT");
      files.push({ file: name, sha256: sha(await fs.readFile(file)) });
    }
  }
  for (const name of ["images", "models"]) {
    const prefix = ".modkit-core-extensions/" + name;
    await visit(prefix);
    if (!files.some((e) => e.file.startsWith(prefix + "/src/")))
      throw Error("MODKIT_EXTENSION_MISSING:" + name);
  }
  await visit("sc2-mcp-world-viewer.js");
  return files;
}
export async function verifyComponents(root, receipt, terrainOnly) {
  const expected = terrainOnly ? { blizzard: registry.pins.blizzard } : registry.pins;
  if (
    !isDeepStrictEqual(receipt.pins, expected) ||
    receipt.scope !== (terrainOnly ? "terrain" : "full")
  )
    throw Error("MODKIT_PIN_MISMATCH");
  for (const field of ["vendor", "hostPatches", "nativeRampPatch", "compatibilityPatchSha256"])
    if (!isDeepStrictEqual(receipt[field], registry[field]))
      throw Error("MODKIT_MANIFEST_MISMATCH:" + field);
  const patch = await fs.readFile(new URL("./compatibility.patch", import.meta.url), "utf8");
  if (sha(patch.replaceAll("\r\n", "\n")) !== registry.compatibilityPatchSha256)
    throw Error("MODKIT_COMPATIBILITY_PATCH_CHANGED");
  const ramp = registry.nativeRampPatch;
  const items = [
    ...registry.vendor.map((e) => ({ ...e, file: "vendor/" + e.file })),
    ...registry.hostPatches,
    ...registry.terrainEntries,
    { file: ramp.source, sha256: ramp.sourceSha256 },
    { file: ramp.output, sha256: ramp.sha256 },
  ];
  for (const item of items) {
    const file = path.join(root, item.file);
    let valid = false;
    try {
      const stat = await fs.stat(file);
      valid =
        stat.isFile() &&
        stat.size <= 256 * 1024 * 1024 &&
        sha(await fs.readFile(file)) === item.sha256;
    } catch {
      /* a missing or unreadable component cannot be used */
    }
    if (!valid) throw Error("MODKIT_COMPONENT_CHANGED:" + item.file);
  }
  if (!terrainOnly && !isDeepStrictEqual(receipt.extensions, await fullInventory(root)))
    throw Error("MODKIT_EXTENSION_CHANGED");
}
