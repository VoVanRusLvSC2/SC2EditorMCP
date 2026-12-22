import assert from "node:assert/strict";
import test from "node:test";
import { componentHashes } from "../archive/componentHashes.js";

test("archive digest lookup preserves missing and ambiguous component identities", () => {
  const keys = componentHashes({ "base.sc2data/objects": "object-digest", "mapscript.galaxy": "script-digest" });
  assert.equal(keys.get("Base.SC2Data\\Objects"), "object-digest");
  assert.equal(keys.get("MapScript.galaxy"), "script-digest");
  assert.equal(keys.get("Triggers"), undefined);
  assert.throws(() => componentHashes({ Objects: "a", objects: "b" }), /AMBIGUOUS_ARCHIVE_COMPONENT/);
});
