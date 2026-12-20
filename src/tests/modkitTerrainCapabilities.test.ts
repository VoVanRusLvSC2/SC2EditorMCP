import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { Workspace } from "../core/workspace.js";
import { ModkitIntegration } from "../integrations/modkit/runtime.js";
import { ModkitTerrainWorkspace } from "../modules/terrain/modkitWorkspace.js";

test("terrain capability reports independent readiness without granting access to Core", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "terrain-capability-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const runtime = new ModkitIntegration(new Workspace(root), path.join(root, "missing"));
  const provenance = await runtime.provenance();
  const terrain = new ModkitTerrainWorkspace(runtime);
  for (const [available, terrainAvailable] of [
    [false, true],
    [false, false],
    [true, true],
  ] as const) {
    runtime.provenance = async () => ({
      ...provenance,
      available,
      terrainAvailable,
      capabilities: {
        ...provenance.capabilities,
        terrain: { ...provenance.capabilities.terrain, available: terrainAvailable },
      },
    });
    const result = await terrain.capabilities();
    assert.equal(result.available, terrainAvailable);
    assert.equal(result.terrain.available, terrainAvailable);
    assert.equal(result.fullRuntimeAvailable, available);
  }
});
