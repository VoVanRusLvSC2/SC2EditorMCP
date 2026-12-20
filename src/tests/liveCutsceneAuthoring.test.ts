import { CallToolResultSchema } from "@modelcontextprotocol/core";
import { packArchive, archiveBackendAvailable } from "../archive/archiveAdapter.js";
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { McpServer } from "@modelcontextprotocol/server";
import { createToolServer, projectToolRegistry } from "../app/toolServer.js";
import { resolveModuleSelection } from "../app/moduleSelection.js";
import { Workspace } from "../core/workspace.js";
import { EditorLiveWorkspace } from "../modules/editorLive/workspace.js";
import { LiveCutscenes } from "../modules/editorLive/cutscenes.js";
import { registerComponentTools } from "../modules/editorLive/componentTools.js";
import type { MemoryDesktop } from "../modules/editorLive/memoryDesktop.js";

const row = (text: string, depth = 1, selected = true) => ({ text, depth, selected });
async function fixture(t: test.TestContext, packed = false) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "live-scene-test-")));
  const archive = path.join(root, "Private.SC2Map");
  if (packed) {
    const inputs = path.join(root, "inputs");
    await fs.mkdir(inputs);
    await fs.writeFile(path.join(inputs, "Objects"), "<PlacedObjects/>");
    await packArchive(inputs, archive, { backup: false });
  } else await fs.writeFile(archive, "private archive fixture");
  const expectedSha256 = createHash("sha256")
    .update(await fs.readFile(archive))
    .digest("hex");
  let scene = "Signals";
  const window = { enabled: true, acceptsFiles: true, processId: 812013, processStart: "123" };
  const terrain = {
    ...window,
    windowId: "42",
    title: `Terrain - [${archive}] - StarCraft II Editor`,
  };
  const cut = {
    ...window,
    windowId: "43",
    title: `Cutscenes - [${archive} > ${scene}] - StarCraft II Editor`,
  };
  const state = {
    selected: scene,
    rows: [row(scene, 0, false), row("Ship", 1, false)],
    rev: 100,
    flag: false,
    facing: 0,
    height: 0,
    writes: [] as string[],
    switchAfterWrite: false,
  };
  let ticket = "",
    dir = "";
  const desktop: MemoryDesktop = {
    componentDirectory: async () => root,
    documentState: async () => ({
      documentDirty: false,
      pendingXmlBuffers: 0,
      pendingInput: false,
      dialogs: [],
    }),
    windows: async () => [terrain, cut],
    async command(w, op, a) {
      assert.equal(w.windowId, "43");
      if (op === 51) {
        assert.equal(a?.field, "cutscene.export");
        assert.equal(a?.value, scene);
        assert.equal(a?.expected, String(state.rev));
        ticket = a!.token!;
        dir = path.join(root, a!.unit!);
        assert.equal(path.dirname(dir), root);
        return { status: "pending" };
      }
      if (op === 52) {
        assert.equal(a?.token, ticket);
        return {
          title: "Save Scene As...",
          fingerprint: "47",
          initial: "47",
          manualInput: false,
          controls: [{ type: "Button", id: 1, text: "&Save" }],
        };
      }
      if (op === 53) {
        assert.equal(a?.token, ticket);
        assert.equal(a?.expected, "47");
        await fs.mkdir(dir);
        await fs.writeFile(
          path.join(dir, scene + ".SC2Cutscene"),
          '<CutsceneState name="' + scene + '"/>',
        );
        return { submitted: true };
      }
      assert.equal(op, 50);
      const field = a?.field ?? "";
      if (field === "cutscene_preview_read")
        return {
          scene,
          camera: "Game View",
          playing: false,
          timeMs: 0,
          sceneTree: { total: 1, fingerprint: "27", items: [row(scene, 0)] },
          selectedDocumentScene: state.selected,
          timeline: {
            total: state.rows.length,
            fingerprint: String(state.rev),
            items: structuredClone(state.rows),
          },
        };
      if (field === "cutscene_scene_create") {
        assert.equal(a?.expected, "27");
        scene = a!.unit!;
        state.selected = scene;
        state.rows = [row(scene, 0)];
        state.rev++;
        state.writes.push(field);
        return { submitted: true };
      }
      assert.equal(a?.expected, String(state.rev));
      if (field.endsWith("_filter")) return { filterChanged: false };
      if (field.endsWith("_candidates"))
        return {
          ready: true,
          fingerprint: "123",
          totalMatches: 1,
          choices: [{ ticket: "42:1", path: ["QA", a?.value] }],
        };
      if (field === "cutscene_curve_open") {
        assert.equal(a?.unit, "Ship");
        assert.equal(a?.token, "Property - Position X");
        return { status: "opened", curveWindowId: "98" };
      }
      if (a?.token === "locked:inspect") return { value: state.flag, submitted: false };
      if (a?.token === "inspect")
        return { facingText: state.facing.toFixed(2), heightOffsetText: state.height.toFixed(2) };
      state.writes.push(field);
      state.rev++;
      if (state.switchAfterWrite) state.selected = "Another";
      for (const r of state.rows) r.selected = false;
      const index = state.rows.findIndex((r) => r.text === a?.unit);
      switch (field) {
        case "cutscene_actor_flag":
          assert.equal(a?.token, "locked:false:true");
          state.flag = true;
          return { value: false, submitted: true };
        case "cutscene_node_rotate":
          assert.equal(a?.token, "right:0.00");
          state.facing += 45;
          break;
        case "cutscene_node_height_offset":
          assert.equal(a?.token, "raise:0.00");
          state.height += 0.2;
          break;
        case "cutscene_animation_layer_add":
        case "cutscene_property_layer_add":
          assert.equal(index, 1);
          state.rows.splice(index + 1, 0, row(a!.token!.replace("Object - ", "Property - "), 2));
          return { status: "submitted" };
        case "cutscene_node_add":
          assert.equal(a?.value, "omni_light");
          state.rows.push(row("Omni Light"));
          break;
        case "cutscene_node_rename":
          assert.ok(index > 0);
          state.rows[index].text = a!.value!;
          break;
        case "cutscene_node_remove":
          assert.ok(index > 0);
          state.rows.splice(index, 1);
          break;
        case "cutscene_node_move":
          assert.equal(a?.token, "up");
          assert.ok(index > 1);
          state.rows.splice(index - 1, 0, ...state.rows.splice(index, 1));
          break;
        case "cutscene_model_add":
        case "cutscene_sound_add":
          assert.equal(a?.token, "42:1");
          state.rows.push(row(a!.value!));
          break;
        default:
          throw Error(field);
      }
      return { submitted: true };
    },
  };
  const live = new EditorLiveWorkspace(new Workspace(root), () => undefined);
  const cutscenes = new LiveCutscenes(root, desktop, undefined, async (ms) => {
    assert.ok(ms === 180 || ms === 100);
  });
  const server = createToolServer(
    new McpServer({ name: "qa", version: "1" }),
    root,
    resolveModuleSelection({ SC2_MCP_PROFILE: "editor-live" }),
    false,
  );
  registerComponentTools(
    server,
    Object.assign(Object.create(live) as EditorLiveWorkspace, { cutscenes }),
  );
  t.after(async () => {
    await server.close();
    await cutscenes.close();
    await live.close();
    await fs.rm(root, { recursive: true, force: true });
  });
  async function invoke(name: string, input: Record<string, unknown>) {
    const tool = projectToolRegistry(server).batchTools.get("live.cutscene." + name)!;
    const args = tool.schema.parse({
      archive,
      windowId: "42",
      expectedSha256,
      ...(name === "create"
        ? { expectedSceneTreeFingerprint: "27" }
        : { expectedScene: scene, expectedTimelineFingerprint: String(state.rev) }),
      ...input,
    });
    const response = CallToolResultSchema.parse(
      await tool.invoke(args, { mcpReq: { signal: new AbortController().signal } }),
    );
    const first = response.content[0];
    assert.equal(first.type, "text");
    if (first.type !== "text" || response.isError) throw Error(JSON.stringify(first));
    return JSON.parse(first.text);
  }
  return { invoke, state, archive, expectedSha256 };
}

test("Live timeline rename requires the selected document scene before and after the write", async (t) => {
  const { invoke, state } = await fixture(t);
  const args = { from: "Ship", to: "Scout" };
  state.selected = "Loose File";
  await assert.rejects(invoke("rename", args), /DOCUMENT_SCENE_REQUIRED/);
  assert.equal(state.writes.length, 0);
  state.selected = "Signals";
  state.switchAfterWrite = true;
  const result = await invoke("rename", args);
  assert.equal(result.status, "unknown");
  assert.equal(result.mapMutation, null);
  assert.deepEqual(state.writes, ["cutscene_node_rename"]);
});

test("Live timeline handlers confirm palette, tracks, movement and edits against the same document", async (t) => {
  const { invoke, state, archive, expectedSha256 } = await fixture(t);
  const apply = async (n: string, a: Record<string, unknown>) => {
    const before = state.writes.length;
    const r = await invoke(n, a);
    assert.equal(r.status, "applied", JSON.stringify(r));
    assert.equal(r.mapMutation, true);
    assert.equal(state.writes.length, before + 1);
    return r;
  };
  await apply("node_add", { kind: "omni_light" });
  await apply("rename", { from: "Omni Light", to: "Fill" });
  await apply("model_add", { model: "Relay" });
  await apply("sound_add", { sound: "Radio" });
  await apply("node_move", { node: "Radio", direction: "up", expectedNeighbor: "Relay" });
  assert.deepEqual(
    state.rows.map((r) => r.text),
    ["Signals", "Ship", "Fill", "Radio", "Relay"],
  );
  await apply("node_remove", { node: "Relay" });
  await apply("animation_layer_add", { actor: "Ship", layerName: "Flight" });
  await apply("property_layer_add", { actor: "Ship", property: "Object - Position X" });
  assert.deepEqual(
    state.rows.map((r) => r.text),
    ["Signals", "Ship", "Property - Position X", "Flight", "Fill", "Radio"],
  );
  assert.equal(
    (await invoke("curve_open", { actor: "Ship", layer: "Property - Position X" })).curveWindowId,
    "98",
  );
  assert.equal((await apply("node_rotate", { node: "Ship", direction: "right" })).facing, 45);
  assert.equal(
    (await apply("node_height_offset", { node: "Ship", direction: "raise" })).heightOffset,
    0.2,
  );
  assert.equal(
    (await apply("actor_flag", { node: "Ship", flag: "locked", value: true })).value,
    true,
  );
  assert.equal(
    createHash("sha256")
      .update(await fs.readFile(archive))
      .digest("hex"),
    expectedSha256,
  );
});

test("Live export reads a stable native scene without writing the map", async (t) => {
  const { invoke, state, archive, expectedSha256 } = await fixture(t);
  const exported = await invoke("export", {});
  assert.equal(exported.status, "exported");
  assert.equal(exported.source, '<CutsceneState name="Signals"/>');
  assert.equal(exported.sceneSha256, createHash("sha256").update(exported.source).digest("hex"));
  assert.equal(state.writes.length, 0);
  assert.equal(
    createHash("sha256")
      .update(await fs.readFile(archive))
      .digest("hex"),
    expectedSha256,
  );
});
test("Live scene creation verifies the new document scene and leaves the archive unchanged", async (t) => {
  if (!archiveBackendAvailable()) return t.skip("Requires the archive adapter");
  const { invoke, state, archive, expectedSha256 } = await fixture(t, true);
  const created = await invoke("create", { name: "NextScene" });
  assert.equal(created.status, "created");
  assert.equal(created.scene, "NextScene");
  assert.deepEqual(state.writes, ["cutscene_scene_create"]);
  assert.equal(
    createHash("sha256")
      .update(await fs.readFile(archive))
      .digest("hex"),
    expectedSha256,
  );
});
