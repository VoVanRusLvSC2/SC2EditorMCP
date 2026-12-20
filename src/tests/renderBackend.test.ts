import test from "node:test";
import assert from "node:assert/strict";
import { graphicsDefault, resolveRenderer } from "../integrations/renderBackend.js";
import { editorRenderer } from "../integrations/native/renderer.js";

test("queued audits use the same renderer policy without adding options to file-only jobs", async () => {
  const renderer = editorRenderer(undefined, { SC2EDITOR_RENDER_BACKEND: "legacy" });
  const input = { map: "owned.SC2Map" };
  await renderer.configureJob("audit_data", input);
  assert.deepEqual(input, { map: "owned.SC2Map", render_backend: "legacy" });
  const explicit = { render_backend: "vulkan" };
  await renderer.configureJob("audit_data", explicit);
  assert.equal(explicit.render_backend, "vulkan");
  const fileOnly = {};
  await renderer.configureJob("list_map_cameras", fileOnly);
  assert.deepEqual(fileOnly, {});
});

test("the Editor applies one policy to captures and supported native arguments", async () => {
  const renderer = editorRenderer(undefined, { SC2EDITOR_RENDER_BACKEND: "legacy" });
  const original = { renderBackend: "auto" as const };
  assert.equal((await renderer.select(original)).renderBackend, "legacy");
  assert.equal(original.renderBackend, "auto");
  const input = {};
  await renderer.configure("sc2_diagnostics", input);
  assert.deepEqual(input, {});
  await renderer.configure("sc2_modify_height_field", input);
  assert.deepEqual(input, { render_backend: "legacy" });
  const explicit = { render_backend: "vulkan" };
  await renderer.configure("sc2_open_document", explicit);
  assert.equal(explicit.render_backend, "vulkan");
});

test("integrated graphics use D3D9 only for recognized Intel-only hosts", () => {
  assert.equal(graphicsDefault(["Intel(R) UHD Graphics"]), "legacy");
  assert.equal(graphicsDefault(["Intel(R) HD Graphics 630"]), "legacy");
  assert.equal(graphicsDefault(["Intel(R) Iris(R) Xe Graphics"]), "legacy");
  assert.equal(graphicsDefault(["Intel(R) UHD Graphics", "NVIDIA GeForce"]), "auto");
  assert.equal(graphicsDefault(["Intel(R) Arc Graphics"]), "auto");
  assert.equal(graphicsDefault([]), "auto");
});

test("renderer overrides take precedence without probing graphics hardware", async () => {
  const unexpected = async (): Promise<never> => assert.fail("unexpected graphics probe");
  assert.equal(await resolveRenderer("legacy", "vulkan", unexpected), "legacy");
  assert.equal(await resolveRenderer("vulkan", "legacy", unexpected), "vulkan");
  assert.equal(await resolveRenderer("auto", "legacy", unexpected), "legacy");
  assert.equal(await resolveRenderer("auto", "vulkan", unexpected), "vulkan");
  assert.equal(await resolveRenderer("auto", undefined, async () => "legacy"), "legacy");
});
