import test from "node:test";
import assert from "node:assert/strict";
import { permittedSkip } from "./offline-skips.mjs";

test("public runner recognizes only annotated private terrain tests and keeps strict mode", () => {
  const scoped = { SC2_MCP_PUBLIC_OFFLINE: "1" };
  const entry = {
    file: "D:\\build\\dist\\tests\\modkitTerrain.test.js",
    skip: "requires local pinned ModKit terrain",
    name: "test",
  };
  assert.equal(permittedSkip(entry, scoped), "SC2_MODKIT_HOME");
  assert.equal(
    permittedSkip({ ...entry, file: "dist/tests/terrainRampJoined.test.js" }, scoped),
    "SC2_MODKIT_HOME",
  );
  for (const env of [
    {},
    { ...scoped, SC2_MODKIT_HOME: "configured" },
    { ...scoped, SC2_MCP_REQUIRE_ALL: "1" },
  ])
    assert.equal(permittedSkip(entry, env), undefined);
  for (const change of [{ file: "other.test.js" }, { skip: true }, { todo: true }])
    assert.equal(permittedSkip({ ...entry, ...change }, scoped), undefined);
});
