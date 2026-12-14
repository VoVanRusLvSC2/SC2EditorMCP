import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { Workspace } from "../core/workspace.js";
import { CascWorkspace } from "../modules/casc/workspace.js";
import { CutscenePreviewWorkspace } from "../modules/cutscenePreview/workspace.js";
import { locateTexture, summarizeMaterials } from "../modules/cutscenePreview/modelInspection.js";
import type { SurfaceMaterial } from "../modules/cutscenePreview/types.js";
async function fixture(t: TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "model-check-"));
  t.after(() => fs.rm(root, { force: true, recursive: true }));
  const w = new Workspace(root),
    c = new CascWorkspace(root, { install: path.join(root, "missing") });
  return { root, w, c, p: new CutscenePreviewWorkspace(w, c) };
}
const layers = ["mods/core.sc2mod", "mods/liberty.sc2mod"];
test("Material summary preserves composite and render-target slots without vertex arrays", () => {
  const data = {
    name: "sample",
    standard: { layers: { diffuse: { texturePath: "a.dds", uvSource: 1 } } },
    composite: {
      passes: [{ material: { layers: { other: { texturePath: null, rttChannel: 3 } } } }],
    },
  } as unknown as SurfaceMaterial;
  const [r] = summarizeMaterials([data]);
  assert.equal(r.layers[0].texture, "a.dds");
  assert.equal(r.layers[1].rtt, 3);
  assert.equal(r.layers[1].pass, 1);
});
test("Asset resolver distinguishes missing layers from uninstalled game", async (t) => {
  const { w, c } = await fixture(t);
  assert.equal((await locateTexture(w, c, "a.dds", layers)).status, "unknown");
  c.inspect = async () => {
    throw Error("CASC_PATH_NOT_FOUND");
  };
  assert.equal((await locateTexture(w, c, "a.dds", layers)).status, "missing-in-search-scope");
});
test("Local texture override precedes game data", async (t) => {
  const { root, w, c } = await fixture(t);
  await fs.writeFile(path.join(root, "a.dds"), "test");
  assert.equal((await locateTexture(w, c, "a.dds", layers)).status, "workspace");
});
test("Unsafe dependency paths remain diagnostic only", async (t) => {
  const { w, c } = await fixture(t);
  assert.equal((await locateTexture(w, c, "../a.dds", layers)).status, "unsafe");
});
test("CASC build changes cannot be reported as a missing texture", async (t) => {
  const { w, c } = await fixture(t);
  c.inspect = async () => {
    throw Error("CASC_BUILD_CHANGED");
  };
  await assert.rejects(locateTexture(w, c, "a.dds", layers), /BUILD_CHANGED/);
});
test("Malformed local M3 is rejected before material expansion", async (t) => {
  const { root, p } = await fixture(t);
  await fs.writeFile(path.join(root, "empty.m3"), "bad");
  await assert.rejects(p.modelSection("materials", { file: "empty.m3" }), /BYTE_BUDGET/);
});
test("Model section validates package scope", async (t) => {
  const { p } = await fixture(t);
  await assert.rejects(
    p.modelSection("attachments", { file: "example.m3", packages: ["../escape"] }),
    /PACKAGES/,
  );
});
test("Animated preview refuses non-model sources", async (t) => {
  const { p } = await fixture(t);
  await assert.rejects(p.previewModel("test.dds"), /REQUIRES_M3/);
});
