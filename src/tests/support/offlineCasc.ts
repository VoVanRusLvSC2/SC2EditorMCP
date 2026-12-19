// Loaded only in the two public SDK test children. Replace the storage boundary only.
import { NativeCascBackend, type CascEntry } from "../../modules/casc/backend.js";
import path from "node:path";
import { createHash } from "node:crypto";

if (!path.basename(process.env.SC2_CASC_ROOT ?? "").startsWith("synthetic-casc-"))
  throw new Error("TEST_CASC_FIXTURE_REQUIRED");

const palette = ["Dirt", "Grass", "GrassDark", "Rock", "Crops", "Brush", "DirtDark", "Sand"];
const terrain =
  '<Catalog><CTerrain id="Agria">' +
  palette.map((name) => '<BlendTextures value="Agria' + name + '"/>').join("") +
  '<CliffSets value="AgriaCliff"/></CTerrain></Catalog>';
const files = new Map([
  ["mods/core.sc2mod/base.sc2data/gamedata/terraindata.xml", Buffer.from(terrain)],
  ["mods/liberty.sc2mod/base.sc2data/gamedata/unitdata.xml", Buffer.from("<Catalog/>")],
]);
function bytes(file: string) {
  const data = files.get(file);
  if (!data) throw new Error("UNEXPECTED_CASC_TEST_READ: " + file);
  return data;
}
function entry(file: string): CascEntry {
  return {
    path: file,
    size: bytes(file).length,
    local: true,
    localeFlags: 0,
    nameType: 1,
    contentKey: createHash("md5").update(bytes(file)).digest("hex"),
    encodingKey: "3".repeat(32),
  };
}
const backend = NativeCascBackend.prototype;
backend.list = async (prefix, query, offset, limit) => {
  const names = [...files.keys()].filter(
    (file) => file.startsWith(prefix.toLowerCase()) && file.includes(query.toLowerCase()),
  );
  const items = names.slice(offset, offset + limit).map(entry);
  return {
    items,
    total: names.length,
    nextOffset: offset + items.length < names.length ? offset + items.length : null,
  };
};
backend.inspect = async (file) => entry(file);
backend.read = async (file, offset, length) => ({
  ...entry(file),
  offset,
  base64: bytes(file)
    .subarray(offset, offset + length)
    .toString("base64"),
});
backend.info = async () => ({ source: "synthetic" });
