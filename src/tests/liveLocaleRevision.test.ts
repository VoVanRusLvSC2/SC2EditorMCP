import test from "node:test";
import assert from "node:assert/strict";
import { LocaleRevision } from "../modules/editorLive/savedInventory.js";

test("locale hints are isolated, copied and pinned to both archive and revision", async () => {
  const cache = new LocaleRevision();
  let inspections = 0;
  let revision = "a";
  const read = (file: string) =>
    cache.read(
      file,
      revision,
      async () => revision,
      async () => {
        inspections++;
        return { locales: ["enUS"], multiple: false };
      },
    );
  const first = await read("map");
  first!.locales.push("ruRU");
  assert.deepEqual((await read("map"))?.locales, ["enUS"]);
  assert.equal(inspections, 1);
  revision = "b";
  await read("map");
  await read("other");
  await read("map");
  assert.equal(inspections, 4);
});

test("failed inventory and a revision change during inspection never populate the cache", async () => {
  const cache = new LocaleRevision();
  const risk = { locales: ["enUS", "ruRU"], multiple: true };
  assert.equal(
    await cache.read(
      "m",
      "a",
      async () => "a",
      async () => undefined,
    ),
    undefined,
  );
  await assert.rejects(
    cache.read(
      "m",
      "a",
      async () => "b",
      async () => risk,
    ),
    /ARCHIVE_CHANGED/,
  );
  assert.deepEqual(
    await cache.read(
      "m",
      "a",
      async () => "a",
      async () => ({ locales: [], multiple: false }),
    ),
    { locales: [], multiple: false },
  );
});
