import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pendingImports, pendingRemovalPath } from "../modules/editorLive/resourcePolicy.js";
import { compareInventory } from "../modules/editorLive/savedInventory.js";

test("native import removal binds a single pending receipt to this process, map and revision", async (t) => {
  const w = {
    processId: 999998,
    processStart: "123",
    windowId: "42",
    enabled: true,
    acceptsFiles: true,
    title: "Import",
  };
  const id = randomUUID(),
    archive = id + ".SC2Map",
    sha = "a".repeat(64),
    path = "Assets/Relay/Signal.wav";
  await pendingImports.reserve(w, {
    id,
    archive,
    processId: w.processId,
    processStart: w.processStart,
    archiveSha256: sha,
    removePath: path,
  });
  t.after(() => pendingImports.release(w, archive, id));
  assert.equal(await pendingRemovalPath(w, archive, sha, id), path);
  for (const args of [
    [w, archive, sha, randomUUID()],
    [w, archive, "b".repeat(64), id],
    [w, "Other.SC2Map", sha, id],
    [{ ...w, processStart: "456" }, archive, sha, id],
  ] as const) {
    const [window, file, digest, token] = args;
    await assert.rejects(pendingRemovalPath(window, file, digest, token), /LIVE_IMPORT/);
  }
});

test("import receipts cannot mask a lost locale, a retained asset or an unrelated component", () => {
  const asset = "Assets/Relay/Signal.wav",
    key = "0:" + asset.toLowerCase(),
    locale = "0:ruru.sc2data/localizeddata/gamestrings.txt";
  const row = { emptyIndex: false, digest: "abc" };
  const before = new Map([
      [key, row],
      [locale, row],
    ]),
    after = new Map([[locale, row]]);
  assert.throws(() => compareInventory(before, after), /COMPONENTS_MISSING/);
  assert.equal(compareInventory(before, after, undefined, asset).status, "present");
  assert.throws(() => compareInventory(before, before, undefined, asset), /REMOVAL_UNCONFIRMED/);
  assert.throws(() => compareInventory(before, new Map(), undefined, asset), /COMPONENTS_MISSING/);
  assert.throws(
    () => compareInventory(before, new Map([[key, row]]), undefined, locale.slice(2)),
    /REMOVAL_UNCONFIRMED/,
  );
});
