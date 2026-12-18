// Run from the repository after npm run build and npm run archive:build.
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { performance } from "node:perf_hooks";
import console from "node:console";
import { DeclarationCache } from "../../dist/modules/editorLive/dataSnapshot.js";
import { parseDataCatalog } from "../../dist/modules/editorLive/dataContracts.js";
import { isDataObjectType } from "../../dist/core/formats/catalogDomains.js";
import {
  inspectArchive,
  packArchive,
  readArchiveGroup,
} from "../../dist/archive/archiveAdapter.js";

function stats(times) {
  const values = [...times].sort((a, b) => a - b);
  return {
    samples: values.length,
    medianMs: values[Math.floor(values.length / 2)],
    p95Ms: values[Math.ceil(values.length * 0.95) - 1],
  };
}
function catalog() {
  const source =
    "<Catalog>" +
    Array.from(
      { length: 1200 },
      (_, i) => '<CUnit id="Unit' + i + '"><LifeMax value="180"/></CUnit>',
    ).join("") +
    "</Catalog>";
  const cache = new DeclarationCache(),
    cold = [],
    warm = [];
  const baseline = () => {
    const { parsed, root } = parseDataCatalog(source);
    return root.childIds.map((id) => parsed.nodes[id]).filter((node) => isDataObjectType(node.tag));
  };
  assert.deepEqual(cache.read(source), baseline());
  for (let i = 0; i < 30; i++) {
    const start = performance.now();
    const fresh = baseline();
    const between = performance.now();
    const existing = cache.read(source);
    const end = performance.now();
    assert.equal(existing.length, fresh.length);
    cold.push(between - start);
    warm.push(end - between);
  }
  return { objects: 1200, parse: stats(cold), hit: stats(warm) };
}

async function archive() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sc2-live-bench-"));
  try {
    const file = path.join(dir, "Sample.SC2Map"),
      folder = path.join(dir, "Components");
    const names = [
      "deDE",
      "enUS",
      "esES",
      "frFR",
      "itIT",
      "koKR",
      "plPL",
      "ruRU",
      "zhCN",
      "zhTW",
      "ptBR",
      "esMX",
    ].map((locale) => locale + ".SC2Data/LocalizedData/GameStrings.txt");
    const files = new Map();
    for (const [i, name] of names.entries()) {
      const bytes = Buffer.from(("Unit/Name/Unit" + i + "=Example\r\n").repeat(500));
      files.set(name, bytes);
      await fs.mkdir(path.dirname(path.join(folder, name)), { recursive: true });
      await fs.writeFile(path.join(folder, name), bytes);
    }
    await packArchive(folder, file, { backup: false });
    const manifest = await inspectArchive(file, { readCapabilities: true });
    assert.equal(manifest.readMany, true, "Rebuild the local archive helper");
    const entries = names.map((name) => ({ name, size: files.get(name).length }));
    const single = [],
      group = [];
    for (let i = 0; i < 7; i++) {
      for (const readMany of [!!(i % 2), !(i % 2)]) {
        const start = performance.now();
        let count = 0;
        for await (const { entry, bytes } of readArchiveGroup(file, entries, {
          ...manifest,
          readMany,
        })) {
          assert.equal(entry.name, names[count++]);
          assert.deepEqual(bytes, files.get(entry.name));
        }
        assert.equal(count, files.size);
        (readMany ? group : single).push(performance.now() - start);
      }
    }
    return { tables: names.length, single: stats(single), group: stats(group) };
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

console.log(
  JSON.stringify(
    { editorStarted: false, gameStarted: false, projection: catalog(), archive: await archive() },
    null,
    2,
  ),
);
