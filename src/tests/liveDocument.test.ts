import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { LiveDocument } from "../modules/live/document.js";
import { withEditorLease } from "../modules/live/editorLease.js";
import type { EditorWindow } from "../modules/live/desktop.js";
import { compileAuthorScript } from "../app/authoringScript.js";
import type { MemoryDesktop } from "../modules/editorLive/memoryDesktop.js";
import { LiveTerrain } from "../modules/editorLive/terrain.js";
import { loadRefreshRevision } from "../modules/editorLive/refreshHistory.js";
import { savedTriggerLibraryIds, verifySavedTriggerArtifacts } from "../modules/editorLive/savedTriggerArtifacts.js";
import { archiveBackendAvailable, packArchive } from "../archive/archiveAdapter.js";

let processId = 920000;
async function fixture(t: test.TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "sc2-live-document-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const archive = path.join(root, "Current.SC2Map");
  await fs.writeFile(archive, "original");
  const state = {
    calls: 0,
    loseReply: false,
    remainDirty: false,
    blocked: false,
    relatedFrames: [] as EditorWindow[],
    window: {
      windowId: "123",
      processId: ++processId,
      processStart: "88",
      title: `Terrain - [${archive}*] - StarCraft II Editor`,
      enabled: true,
      acceptsFiles: true,
    } as EditorWindow,
  };
  const desktop: MemoryDesktop = {
    windows: async () => [structuredClone(state.window), ...structuredClone(state.relatedFrames)],
    command: async (_w, operation) => {
      assert.equal(operation, 24);
      state.calls++;
      await fs.writeFile(archive, "native saved current unsaved document");
      if (!state.remainDirty) {
        state.window.title = state.window.title.replace("*]", "]");
        for (const frame of state.relatedFrames) frame.title = frame.title.replace("*]", "]");
      }
      if (state.loseReply) throw Error("reply lost after save");
      return { saveRequested: true };
    },
  };
  const document = new LiveDocument(
    root,
    desktop,
    () => state.blocked,
    async () => {},
  );
  t.after(() => document.close());
  const target = { archive, windowId: "123" };
  const status = await document.status(target);
  return {
    document,
    desktop,
    state,
    target,
    input: { ...target, expectedSha256: status.sha256 },
    root,
  };
}

test("Cutscenes status reads its unique Terrain owner and rejects ambiguity", async t => {
  const f = await fixture(t);
  const scene = { ...f.state.window, windowId: "456",
    title: `Cutscenes - [${f.target.archive}* > Scene*] - StarCraft II Editor` };
  f.state.relatedFrames.push(scene);
  const target = { ...f.target, windowId: scene.windowId };
  assert.equal((await f.document.status(target)).windowId, f.target.windowId);
  f.state.relatedFrames.push({ ...f.state.window, windowId: "789" });
  await assert.rejects(f.document.status(target), /LIVE_DOCUMENT_WINDOW_CHANGED/);
  assert.equal(f.state.calls, 0);
});

for (const inline of [false,true]) test("native Save acknowledges the owned Turret XML after its yaw rate is serialized via " + (inline ? "inline" : "file"), {
  skip: !archiveBackendAvailable(),
}, async (t) => {
  const f = await fixture(t);
  const raw = '<Catalog><CTurret id="Arc"><YawRate value="72"/></CTurret></Catalog>';
  const components = path.join(f.root, "components");
  const gameData = path.join(components, "Base.SC2Data", "GameData");
  await fs.mkdir(gameData, { recursive: true });
  await fs.writeFile(path.join(gameData, "TurretData.xml"), raw.replace('value="72"', 'value="71.8945"'));
  const packed = path.join(f.root, "Packed.SC2Map");
  await packArchive(components, packed, { backup: false });
  const transferRoot = path.join(f.root, "SC2EditorToolkit-live-data");
  await fs.mkdir(transferRoot);
  const data = { ...f.state.window, windowId: "124", title: f.state.window.title.replace("Terrain", "Data") };
  f.state.relatedFrames.push(data);
  let saved = false, clean = false, requests = 0;
  const document = new LiveDocument(f.root, {
    ...f.desktop,
    temporaryDirectory: async () => f.root,
    documentState: async () => ({ documentDirty: !saved, pendingXmlBuffers: clean ? 0 : 1,
      pendingInput: false, dialogs: [] }),
    command: async (window, op, args) => {
      if (op === 24) {
        assert.equal(window.windowId, f.state.window.windowId);
        await fs.copyFile(packed, f.target.archive);
        f.state.window.title = f.state.window.title.replace("*]", "]");
        data.title = data.title.replace("*]", "]");
        saved = true;
        requests++;
        return { saveRequested: true };
      }
      assert.equal(op, 40);
      assert.equal(window.windowId, data.windowId);
      if (args?.field === "persisted_status") return { unit: "Arc", domain: "Turret", grouped: true };
      if (args?.field === "persisted_export") {
        assert.equal(args.expected,"inline-xml-v1");
        if(inline) return { snapshotExported:true, fingerprint:"owned-xml",bytes:Buffer.byteLength(raw),
          inlineXml:raw,mapMutation:false,bufferModified:true };
        await fs.writeFile(path.join(transferRoot, args.token + ".xml"), raw);
        return { snapshotExported: true, fingerprint: "owned-xml", bytes: Buffer.byteLength(raw) };
      }
      assert.deepEqual(args, { field: "mark_persisted", unit: "Arc", value: "Turret", expected: "owned-xml" });
      clean = true;
      return { persistedBufferAcknowledged: true };
    },
  }, undefined, async () => {});
  t.after(() => document.close());
  const result = await document.save(f.input);
  assert.ok(result.status === "saved" && "revisionId" in result);
  assert.deepEqual(result.savedDataBuffers, [{ unit: "Arc", status: "saved_buffer_acknowledged" }]);
  assert.equal(requests, 1);
});

test("lighting waits for the original dirty notification without replaying the color edit", async (t) => {
  const f = await fixture(t);
  f.state.window.title = f.state.window.title.replace("*]", "]");
  let submissions = 0;
  let observations = 0;
  const document = new LiveDocument(f.root, {
    ...f.desktop,
    documentState: async () => ({ documentDirty: submissions > 0 && ++observations >= 3,
      pendingXmlBuffers: 0, pendingInput: false, dialogs: [] }),
    command: async (_window, operation, args) => {
      assert.equal(operation, 110);
      if (args?.field === "inspect") return { status: "inspected", fingerprint: "732", rgb: [66, 63, 102] };
      assert.equal(args?.field, "set");
      assert.equal(args?.expected, "732");
      assert.equal(args?.value, "00:00:00|87,128,171");
      submissions++;
      return { status: "applied", rgb: [87, 128, 171] };
    },
  }, undefined, async () => {});
  t.after(() => document.close());
  const edited = await document.lightingAmbient({ ...f.input, preset: "LiveRelayDusk", patch: { rgb: [87, 128, 171] } });
  assert.equal(edited.status, "applied");
  assert.ok("documentDirty" in edited && edited.documentDirty);
  assert.equal(submissions, 1);
  assert.equal(observations, 3);
  assert.equal(await fs.readFile(f.target.archive, "utf8"), "original");
});

test("terrain inspection reads the original brush controls and refuses a changed window", async (t) => {
  const f = await fixture(t);
  const panel = {
    viewport: { width: 900, height: 600 },
    controls: [{ id: 8, type: "SysTabControl32", text: "", selected: 0, tabs: ["Height"] }],
    mapMutation: false,
    worldPickingQualified: false,
    mutationAvailable: false,
    coordinateSource: "Original pointer status",
  };
  let changeWindow = false;
  const terrain = new LiveTerrain(f.root, {
    ...f.desktop,
    command: async (_window, operation) => {
      assert.equal(operation, 63);
      if (changeWindow) f.state.window.title = "Terrain - [Other.SC2Map]";
      return panel;
    },
  });
  t.after(() => terrain.close());
  const receipt = await terrain.inspect(f.target);
  assert.equal(receipt.status, "inspected");
  assert.equal(receipt.sha256, f.input.expectedSha256);
  assert.deepEqual(receipt.controls, panel.controls);
  assert.equal(receipt.mutationAvailable, false);
  changeWindow = true;
  await assert.rejects(terrain.inspect(f.target), /LIVE_TERRAIN_INSPECTION_STALE/);
  assert.equal(await fs.readFile(f.target.archive, "utf8"), "original");
});

test("terrain point returns an original pixel observation and rejects a replaced archive", async (t) => {
  const f = await fixture(t);
  let replaceArchive = false;
  const terrain = new LiveTerrain(f.root, {
    ...f.desktop,
    command: async (_window, operation, args) => {
      assert.equal(operation, 95);
      assert.deepEqual(args, { unit: "356", field: "241" });
      if (replaceArchive) await fs.writeFile(f.target.archive, "changed during pick");
      return { hit: true, world: { x: 25.25, y: 47.5, z: 8 }, width: 900, height: 600 };
    },
  });
  t.after(() => terrain.close());
  const request = { ...f.target, x: 356, y: 241 };
  const receipt = await terrain.point(request);
  assert.equal(receipt.status, "sampled");
  assert.deepEqual(receipt.world, { x: 25.25, y: 47.5, z: 8 });
  assert.deepEqual(receipt.viewport, { width: 900, height: 600 });
  assert.equal(receipt.mutation, false);
  replaceArchive = true;
  await assert.rejects(terrain.point(request), /LIVE_TERRAIN_INSPECTION_STALE/);
});

test("Terrain Cells batches guard every sample and retain unavailable ground readback", async (t) => {
  const f = await fixture(t);
  f.state.window.title = f.state.window.title.replace("*]", "]");
  const points = [{ x: 14, y: 15, z: 8 }, { x: 29, y: 31, z: 9 }];
  let submissions = 0;
  const terrain = new LiveTerrain(f.root, {
    ...f.desktop,
    command: async (_window, operation, args) => {
      assert.equal(operation, 107);
      assert.deepEqual(args, { unit: "@batch", field: "", expected: "14,15,8;29,31,9", token: "hide" });
      submissions++;
      f.state.window.title = f.state.window.title.replace(".SC2Map]", ".SC2Map*]");
      return { status: "visibility_edited", before: points[0], after: points[0], undoAvailable: true,
        points: [{ before: points[0], after: points[0] }, { before: points[1], after: null }] };
    },
  }, undefined, async () => {});
  t.after(() => terrain.close());
  const request = { ...f.input, action: "hide" as const, points,
    editableArea: { minX: 0, minY: 0, maxX: 40, maxY: 40 }, protectedAreas: [] };
  await assert.rejects(terrain.visibilityBatch({ ...request, protectedAreas: [{ minX: 32, minY: 32, maxX: 35, maxY: 35 }] }),
    /LIVE_TERRAIN_VISIBILITY_OUTSIDE_EDITABLE_AREA/);
  assert.equal(submissions, 0);
  const result = await terrain.visibilityBatch(request);
  assert.ok(result.status === "visibility_edited" && "points" in result);
  assert.deepEqual(result.points, [{ before: points[0], after: points[0] }, { before: points[1], after: null }]);
  assert.equal(result.undoAvailable, true);
  assert.equal(submissions, 1);
  assert.equal(await fs.readFile(f.target.archive, "utf8"), "original");
});

test("vision, water and pathing batches dispatch each brush once and retain every receipt", async (t) => {
  const f = await fixture(t);
  const cleanTitle = f.state.window.title.replace("*]", "]");
  const points = [{ x: 14, y: 15, z: 8 }, { x: 29, y: 31, z: 9 }];
  const input = { ...f.input, points, editableArea: { minX: 0, minY: 0, maxX: 40, maxY: 40 }, protectedAreas: [] };
  const sent: number[] = [];
  const terrain = new LiveTerrain(f.root, {
    ...f.desktop,
    command: async (_window, operation, args) => {
      assert.ok(args);
      assert.equal(args.unit, "@batch");
      assert.equal(args.expected, "14,15,8;29,31,9");
      assert.equal(args.token, operation === 102 ? "block" : "add");
      assert.equal(args.value, operation === 104 ? "Water|8.00" : operation === 106 ? "Ground" : undefined);
      sent.push(operation);
      f.state.window.title = cleanTitle.replace(".SC2Map]", ".SC2Map*]");
      return { status: operation === 104 ? "water_edited" : "painted",
        before: points[0], after: points[0], undoAvailable: true,
        points: points.map(point => ({ before: point, after: point })) };
    },
  }, undefined, async () => {});
  t.after(() => terrain.close());
  for (const apply of [
    () => terrain.visionBatch({ ...input, action: "block" }),
    () => terrain.waterBatch({ ...input, action: "add", material: { name: "Water", heightLabel: "8.00" } }),
    () => terrain.pathingBatch({ ...input, action: "add", type: "Ground" }),
  ]) {
    f.state.window.title = cleanTitle;
    const result = await apply();
    assert.ok("points" in result);
    assert.deepEqual(result.points, points.map(point => ({before: point, after: point})));
    assert.equal(result.saved, false);
  }
  assert.deepEqual(sent, [102, 104, 106]);
  assert.equal(await fs.readFile(f.target.archive, "utf8"), "original");
});

test("the native Raise stroke checks ownership bounds and leaves the same document dirty", async (t) => {
  const f = await fixture(t);
  f.state.window.title = f.state.window.title.replace("*]", "]");
  let submitted = 0;
  let stalePoint = false;
  const expectedWorld = { x: 25.25, y: 47.5, z: 8 };
  const terrain = new LiveTerrain(f.root, {
    ...f.desktop,
    command: async (_window, operation, args) => {
      assert.equal(operation, 96);
      assert.deepEqual(args, { unit: "356", field: "241", expected: "25.25,47.5,8" });
      if (stalePoint) throw Error('{"error":"LIVE_TERRAIN_RAISE_STALE_POINT"}');
      ++submitted;
      f.state.window.title = f.state.window.title.replace(".SC2Map]", ".SC2Map*]");
      return { status: "raised", before: expectedWorld, after: { ...expectedWorld, z: 8.17 }, undoAvailable: true };
    },
  });
  t.after(() => terrain.close());
  const request = {
    ...f.input, x: 356, y: 241, expectedWorld,
    editableArea: { minX: 20, minY: 41, maxX: 31, maxY: 53 },
    protectedAreas: [],
  };
  await assert.rejects(terrain.raiseAt({ ...request, expectedSha256: "0".repeat(64) }), /STALE_ARCHIVE/);
  await assert.rejects(terrain.raiseAt({ ...request, protectedAreas: [{ minX: 29, minY: 45, maxX: 30, maxY: 46 }] }), /OUTSIDE_EDITABLE_AREA/);
  stalePoint = true;
  await assert.rejects(terrain.raiseAt(request), /STALE_POINT/);
  stalePoint = false;
  assert.equal(submitted, 0);
  const stroke = await terrain.raiseAt(request);
  assert.equal(stroke.status, "raised");
  assert.equal(stroke.saved, false);
  assert.equal(stroke.reopensMap, false);
  assert.equal(await fs.readFile(f.target.archive, "utf8"), "original");
  await assert.rejects(terrain.raiseAt(request), /REQUIRES_CLEAN_DOCUMENT/);
  assert.equal(submitted, 1);
});

test("the native Add Texture stroke distinguishes palette refusal and an already satisfied stroke", async (t) => {
  const f = await fixture(t);
  f.state.window.title = f.state.window.title.replace("*]", "]");
  const point = { x: 25.25, y: 47.5, z: 8 };
  const texture = { set: "Mar Sara", slot: 6, name: "Mar Sara Concrete" };
  let paletteChanged = true;
  const terrain = new LiveTerrain(f.root, {
    ...f.desktop,
    command: async (_window, operation, args) => {
      assert.equal(operation, 100);
      assert.deepEqual(args, { unit: "356", field: "241", expected: "25.25,47.5,8", value: "Mar Sara|Mar Sara Concrete", token: "6" });
      if (paletteChanged) throw Error('{"error":"LIVE_TERRAIN_PAINT_PALETTE_CHANGED"}');
      return { status: "unchanged", before: point, after: point, undoAvailable: false };
    },
  });
  t.after(() => terrain.close());
  const request = { ...f.input, x: 356, y: 241, expectedWorld: point,
    editableArea: { minX: 20, minY: 41, maxX: 31, maxY: 53 }, protectedAreas: [], texture };
  await assert.rejects(terrain.paintAt(request), /PALETTE_CHANGED/);
  paletteChanged = false;
  const result = await terrain.paintAt(request);
  assert.equal(result.status, "unchanged");
  assert.deepEqual(result.texture, texture);
  assert.equal(result.saved, false);
  assert.equal(await fs.readFile(f.target.archive, "utf8"), "original");
});

test("lowering and grouped painting guard the last sample before applying the native group", async (t) => {
  const f = await fixture(t);
  f.state.window.title = f.state.window.title.replace("*]", "]");
  const points = [{ x: 25, y: 29, z: 8 }, { x: 36, y: 39, z: 7 }];
  const texture = { set: "1 - MarSara", slot: 6, name: "Mar Sara Concrete" };
  const request = { ...f.input, points, editableArea: { minX: 16, minY: 16, maxX: 48, maxY: 48 }, protectedAreas: [] };
  const protectedAreas = [{ minX: 40, minY: 42, maxX: 42, maxY: 44 }];
  let submissions = 0;
  const terrain = new LiveTerrain(f.root, {
    ...f.desktop,
    command: async (_window, op, args) => {
      ++submissions;
      assert.equal(args?.unit, "@batch");
      assert.equal(args.expected, "25,29,8;36,39,7");
      assert.equal(args.field, "");
      assert.equal(op, submissions === 1 ? 96 : 100);
      assert.equal(args.token, op === 96 ? "lower" : "6");
      assert.equal(args.value, op === 96 ? undefined : "1 - MarSara|Mar Sara Concrete");
      const readback = points.map(before => ({ before, after: { ...before, z: before.z - (op === 96 ? 0.125 : 0) } }));
      if (op === 96) f.state.window.title = f.state.window.title.replace(".SC2Map]", ".SC2Map*]");
      return { status: op === 96 ? "lowered" : "unchanged", ...readback[0], undoAvailable: op === 96, points: readback };
    },
  });
  t.after(() => terrain.close());
  await assert.rejects(terrain.lower({ ...request, protectedAreas }), /OUTSIDE_EDITABLE_AREA/);
  await assert.rejects(terrain.paintBatch({ ...request, texture, protectedAreas }), /OUTSIDE_EDITABLE_AREA/);
  await assert.rejects(terrain.lower({ ...request, points: [points[0], points[0]] }), /distinct/);
  assert.equal(submissions, 0);
  const lowered = await terrain.lower(request);
  assert.equal(lowered.status, "lowered");
  assert.deepEqual(lowered.points.map(p => p.after.z), [7.875, 6.875]);
  await assert.rejects(terrain.paintBatch({ ...request, texture }), /REQUIRES_CLEAN_DOCUMENT/);
  f.state.window.title = f.state.window.title.replace("*]", "]");
  const painted = await terrain.paintBatch({ ...request, texture });
  assert.equal(painted.status, "unchanged");
  assert.equal(painted.undoAvailable, false);
  assert.equal(submissions, 2);
});

test("a truncated native paint group stays uncertain and never replays", async (t) => {
  const f = await fixture(t);
  f.state.window.title = f.state.window.title.replace("*]", "]");
  const points = [24, 30, 36].map(x => ({ x, y: 30, z: 8 }));
  let submissions = 0;
  const terrain = new LiveTerrain(f.root, { ...f.desktop, command: async () => {
    ++submissions;
    return { status: "painted", before: points[0], after: points[0], undoAvailable: true,
      points: points.slice(0, 2).map(p => ({ before: p, after: p })) };
  } });
  t.after(() => terrain.close());
  const result = await terrain.paintBatch({ ...f.input, points, editableArea: { minX: 16, minY: 16, maxX: 48, maxY: 48 },
    protectedAreas: [], texture: { set: "1 - BelShir", slot: 6, name: "Bel'Shir Bricks Small" } });
  assert.equal(result.status, "unknown");
  assert.match(result.error, /BATCH_READBACK_UNCERTAIN/);
  assert.equal(result.retryMutation, false);
  assert.equal(submissions, 1);
});

test("seeded relief retains the four-point plan and sends sixteen sampled points without truncation", async (t) => {
  const f = await fixture(t);
  f.state.window.title = f.state.window.title.replace("*]", "]");
  let submissions = 0;
  const terrain = new LiveTerrain(f.root, { ...f.desktop, command: async (_window, operation, args) => {
    if (operation === 95) return { hit: true, world: { x: Number(args?.unit?.slice(1)), y: Number(args?.field), z: 4 } };
    assert.equal(operation, 96);
    assert.equal(args?.unit, "@batch");
    assert.equal(args?.expected, undefined);
    assert.ok(args.payload && args.payload.length >= 128);
    const points = args.payload.split(";").map((source) => {
      const [x, y, z] = source.split(",").map(Number);
      return { before: { x, y, z }, after: { x, y, z: z + 0.125 } };
    });
    assert.equal(points.length, 16);
    submissions++;
    f.state.window.title = f.state.window.title.replace(".SC2Map]", ".SC2Map*]");
    return { status: "raised", before: points[0].before, after: points[0].after, undoAvailable: true, points };
  } }, undefined, async () => {});
  t.after(() => terrain.close());
  const request = { ...f.target, seed: 417, editableArea: { minX: 12, minY: 12, maxX: 96, maxY: 96 },
    protectedAreas: [{minX: 13, minY: 73, maxX: 17, maxY: 77}] };
  const old = await terrain.planSeed(request);
  const explicit = await terrain.planSeed({ ...request, sampleCount: 4 });
  const wide = await terrain.planSeed({ ...request, sampleCount: 16 });
  const repeated = await terrain.planSeed({ ...request, sampleCount: 16 });
  assert.ok(old.status === "planned" && explicit.status === "planned" && wide.status === "planned" && repeated.status === "planned");
  assert.equal(old.intentSha256, explicit.intentSha256);
  assert.deepEqual(old.stroke.points, explicit.stroke.points);
  assert.equal(wide.sampleCount, 16);
  assert.equal(wide.stroke.points.length, 16);
  assert.equal(wide.intentSha256, repeated.intentSha256);
  assert.deepEqual(wide.stroke.points, repeated.stroke.points);
  await assert.rejects(terrain.raiseBatch({ ...wide.stroke, points: [...wide.stroke.points, { x: 90, y: 90, z: 4 }] }));
  assert.equal(submissions, 0);
  const raised = await terrain.raiseBatch(wide.stroke);
  assert.ok(raised.status === "raised" && "points" in raised);
  assert.deepEqual(raised.points.map(point => point.before), wide.stroke.points);
  assert.equal(submissions, 1);
});

test("native history uses one fresh observation for one undo or redo, with no Save", async (t) => {
  const f = await fixture(t);
  const undo = { label: "Undo Terrain Brush", id: 75, enabled: true };
  const redo = { label: "Redo Terrain Brush", id: 76, enabled: true };
  let undone = false;
  let captionChanging = false;
  let busyAfterCommand = false;
  const requests: number[] = [];
  const document = new LiveDocument(f.root, {
    ...f.desktop,
    command: async (_window, operation, args) => {
      if (operation === 97) {
        if (captionChanging) {
          captionChanging = false;
          throw Error("LIVE_HISTORY_WINDOW_CHANGED");
        }
        const blocked = busyAfterCommand;
        busyAfterCommand = false;
        return { undo: undone ? null : undo, redo: undone ? redo : null, blocked,
          documentDirty: !undone, fingerprint: (undone ? "b" : "a").repeat(64) };
      }
      assert.equal(operation, undone ? 99 : 98);
      assert.equal(args?.expected, (undone ? "b" : "a").repeat(64));
      requests.push(operation);
      undone = !undone;
      captionChanging = true;
      busyAfterCommand = true;
      return { submitted: true, responded: true, action: undone ? undo.label : redo.label };
    },
  });
  t.after(() => document.close());
  const start = await document.history(f.target);
  assert.deepEqual(start.undo, undo);
  const request = { ...f.target, historyId: start.historyId };
  assert.equal((await document.stepHistory("undo", request)).status, "undone");
  await assert.rejects(document.stepHistory("undo", request), /INSPECT_REQUIRED/);
  const next = await document.history(f.target);
  assert.equal((await document.stepHistory("redo", { ...f.target, historyId: next.historyId })).status, "redone");
  const stale = await document.history(f.target);
  undone = true;
  await assert.rejects(document.stepHistory("redo", { ...f.target, historyId: stale.historyId }), /HISTORY_STALE/);
  assert.deepEqual(requests, [98, 99]);
  assert.equal(await fs.readFile(f.target.archive, "utf8"), "original");
});

test("native Save retains the before and after revision without opening a working copy", async (t) => {
  const f = await fixture(t);
  const result = await f.document.save(f.input);
  assert.equal(result.status, "saved");
  assert.equal(result.copiesCreated, 0);
  assert.equal(result.reopensMap, false);
  assert.equal(f.state.calls, 1);
  assert.equal(
    await fs.readFile(f.target.archive, "utf8"),
    "native saved current unsaved document",
  );
  const revisionId = "revisionId" in result ? result.revisionId : undefined;
  assert.ok(revisionId);
  const revision = await loadRefreshRevision(f.root, revisionId, f.target.archive);
  assert.equal(revision.beforeSha256, f.input.expectedSha256);
  assert.ok("sha256" in result);
  assert.equal(revision.afterSha256, result.sha256);
  assert.equal(await fs.readFile(revision.before, "utf8"), "original");
  assert.equal(await fs.readFile(revision.after, "utf8"), "native saved current unsaved document");
  assert.deepEqual((await fs.readdir(f.root)).filter((name) => name.endsWith(".SC2Map")), ["Current.SC2Map"]);
});
test("save waits through an in-progress disk read without resubmitting Save", async (t) => {
  const f = await fixture(t);
  const internal = f.document as unknown as { archive: (file: string) => Promise<unknown> };
  const original = internal.archive.bind(f.document);
  let transient = true;
  internal.archive = async (file) => {
    if (f.state.calls && transient) {
      transient = false;
      throw Error("LIVE_FILE_CHANGED_DURING_HASH");
    }
    return original(file);
  };
  const result = await f.document.save(f.input);
  assert.equal(result.status, "saved");
  assert.equal(f.state.calls, 1);
  assert.equal(transient, false);
});
test("save waits through a transient missing file during native replacement", async (t) => {
  const f = await fixture(t);
  const internal = f.document as unknown as { archive: (file: string) => Promise<unknown> };
  const original = internal.archive.bind(f.document);
  let transient = true;
  internal.archive = async (file) => {
    if (f.state.calls && transient) {
      transient = false;
      throw Object.assign(Error("temporarily absent"), { code: "ENOENT" });
    }
    return original(file);
  };
  const result = await f.document.save(f.input);
  assert.equal(result.status, "saved");
  assert.equal(f.state.calls, 1);
  assert.equal(transient, false);
});
test("external archive changes refuse before Save", async (t) => {
  const f = await fixture(t);
  await fs.writeFile(f.target.archive, "external edit");
  await assert.rejects(f.document.save(f.input), /ARCHIVE_CHANGED/);
  assert.equal(f.state.calls, 0);
});
test("native Save refreshes a stale related caption only after writing the archive", async (t) => {
  const f = await fixture(t);
  f.state.remainDirty = true;
  const related = { ...f.state.window, windowId: "124", title: f.state.window.title.replace("Terrain", "Triggers") };
  const foreign = { ...related, windowId: "125", title: related.title.replace("Current.SC2Map", "Other.SC2Map") };
  f.state.relatedFrames.push(related, foreign);
  const save = f.desktop.command;
  f.desktop.command = async (...args) => {
    const result = await save(...args);
    f.state.window.title = f.state.window.title.replace("*]", "]");
    return result;
  };
  const refreshed: string[] = [];
  f.desktop.refreshDocumentModule = async (window) => {
    assert.equal(f.state.calls, 1);
    assert.equal(await fs.readFile(f.target.archive, "utf8"), "native saved current unsaved document");
    assert.equal(window.windowId, related.windowId);
    related.title = related.title.replace("*]", "]");
    refreshed.push(window.windowId);
    return true;
  };
  const receipt = await f.document.save(f.input);
  assert.equal(receipt.status, "saved");
  assert.deepEqual(refreshed, [related.windowId]);
  assert.deepEqual(receipt.refreshedModuleCaptions, refreshed);
  assert.equal(f.state.calls, 1);
  assert.match(foreign.title, /\*\]/);
});
test("status retains bounded native compiler error details without acknowledging a dialog", async (t) => {
  const f = await fixture(t);
  const dialogs = [
    {
      title: "Errors",
      targetOwned: true,
      controls: [
        { id: 13, type: "SysListView32", table: { count: 1, rows: [["Expected a return value"]] } },
      ],
    },
  ];
  f.desktop.documentState = async () => ({
    documentDirty: true,
    pendingXmlBuffers: 0,
    pendingInput: false,
    dialogs,
  });
  const r = await f.document.status(f.target);
  assert.equal(r.dialogPresent, true);
  assert.deepEqual(r.dialogs, dialogs);
  assert.equal(f.state.calls, 0);
});
test("existing dialogs and checkpoint work prevent native saving", async (t) => {
  const f = await fixture(t);
  f.state.window.enabled = false;
  await assert.rejects(f.document.save(f.input), /USER_DIALOG_PRESENT/);
  f.state.window.enabled = true;
  f.state.blocked = true;
  await assert.rejects(f.document.save(f.input), /WORKFLOW_BUSY/);
  assert.equal(f.state.calls, 0);
});
test("lost Save acknowledgement retains recoverable undo and redo archives without replay", async (t) => {
  const f = await fixture(t);
  f.state.loseReply = true;
  const result = await f.document.save(f.input);
  assert.equal(result.status, "unknown");
  assert.equal(result.retryMutation, false);
  assert.ok("pendingRevisionId" in result && result.pendingRevisionId);
  const replacement = new LiveDocument(f.root, f.desktop);
  t.after(() => replacement.close());
  const current = await replacement.historyPending(f.target);
  assert.deepEqual(current.pending, [{ revisionId: result.pendingRevisionId, beforeSha256: f.input.expectedSha256 }]);
  const recovered = await replacement.recoverHistory({
    ...f.target, revisionId: current.pending[0]!.revisionId, expectedSha256: current.sha256,
  });
  assert.equal(recovered.status, "revision_recovered");
  assert.equal(recovered.mutation, false);
  const revision = await loadRefreshRevision(f.root, recovered.revisionId, f.target.archive);
  assert.equal(revision.beforeSha256, f.input.expectedSha256);
  assert.equal(revision.afterSha256, current.sha256);
  assert.deepEqual((await replacement.historyPending(f.target)).pending, []);
  assert.equal(f.state.calls, 1);
});
test("native Save may temporarily release a short-caption archive lock; only observations retry", async (t) => {
  if (process.platform !== "win32") return t.skip("Original short Windows map captions");
  const f = await fixture(t);
  const normalized = f.target.archive.replaceAll("\\", "/");
  const suffix = normalized.split("/").slice(-2).join("/");
  f.state.window.title = `Terrain - [${normalized.slice(0, 3)}.../${suffix}*] - StarCraft II Editor`;
  let transient = 0;
  f.desktop.documentIdentity = async (window, archive) => {
    if (f.state.calls && transient++ < 2) return { verified: false };
    return {
      verified: true,
      archive,
      windowId: window.windowId,
      processId: window.processId,
      processStart: window.processStart,
      title: window.title,
      matchingDocuments: 1,
      lockedByProcess: true,
      scope: "map_archive_owner_and_unique_document",
    };
  };
  const r = await f.document.save(f.input);
  assert.equal(r.status, "saved");
  assert.equal(f.state.calls, 1);
  assert.ok(transient >= 2);
});
test("a remaining dirty marker cannot be reported as saved even when disk changed", async (t) => {
  const f = await fixture(t);
  f.state.remainDirty = true;
  const result = await f.document.save(f.input);
  assert.equal(result.status, "unknown");
  assert.equal(result.saved, false);
  assert.equal(f.state.calls, 1);
});
test("clean documents do not invoke Save and scalar clients share the native lease", async (t) => {
  const f = await fixture(t);
  await withEditorLease(f.state.window, async () => {
    await assert.rejects(f.document.save(f.input), /LEASE_BUSY/);
  });
  f.state.window.title = f.state.window.title.replace("*]", "]");
  assert.equal((await f.document.save(f.input)).status, "already_clean");
  assert.equal(f.state.calls, 0);
});
test("another MCP process can acquire the editor lease after the owner crashes", { timeout: 15000 }, async (t) => {
  const f = await fixture(t);
  f.state.window.processStart = BigInt(`0x${randomUUID().replaceAll("-", "")}`).toString();
  const moduleUrl = new URL("../modules/editorLive/editorLease.js", import.meta.url).href;
  const script = `
    import { withEditorLease } from ${JSON.stringify(moduleUrl)};
    await withEditorLease(${JSON.stringify(f.state.window)}, async () => {
      process.stdout.write("held\\n");
      await new Promise(() => setInterval(() => {}, 1000));
    });
  `;
  const child = spawn(process.execPath, ["--input-type=module", "--eval", script], {
    stdio: ["ignore", "pipe", "inherit"],
    windowsHide: true,
  });
  const closed = once(child, "close");
  t.after(async () => {
    child.kill("SIGKILL");
    await closed;
  });
  const ready = once(child.stdout, "data");
  const first = await Promise.race([
    ready.then(([data]) => String(data)),
    closed.then(([code]) => `exited ${code}`),
  ]);
  assert.equal(first, "held\n");
  await assert.rejects(f.document.save(f.input), /LIVE_MEMORY_EDITOR_LEASE_BUSY/);
  assert.equal(f.state.calls, 0);
  assert.equal(child.kill("SIGKILL"), true);
  await closed;
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  let acquired = 0;
  const contend = () => withEditorLease(f.state.window, async () => {
    acquired++;
    if (acquired === 2) throw Error("Concurrent ownership");
    await held;
  });
  const contenders = [contend(), contend()];
  try {
    await assert.rejects(Promise.race(contenders), /LIVE_MEMORY_EDITOR_LEASE_BUSY/);
    assert.equal(acquired, 1);
  } finally {
    release();
    await Promise.allSettled(contenders);
  }
  assert.equal((await f.document.save(f.input)).status, "saved");
  assert.equal(f.state.calls, 1);
});
test("compact Save is an explicit mutation; plan mode only permits status", () => {
  assert.throws(
    () =>
      compileAuthorScript(
        "live document.save archive=Current.SC2Map windowId=123 expectedSha256=" + "a".repeat(64),
        "plan",
      ),
    /AUTHOR_LIVE_REQUIRES_STAGE/,
  );
  const result = compileAuthorScript(
    "live document.status archive=Current.SC2Map windowId=123",
    "plan",
  );
  assert.equal(result[0].tool, "live.document.status");
});

test("a dirty related module is saved even when the Terrain caption is clean", async (t) => {
  const f = await fixture(t);
  f.state.window.title = f.state.window.title.replace("*]", "]");
  f.state.relatedFrames.push({
    ...f.state.window,
    windowId: "124",
    title: `Triggers - [${f.target.archive}*] - StarCraft II Editor`,
  });
  assert.equal((await f.document.status(f.target)).documentDirty, true);
  const saved = await f.document.save(f.input);
  assert.equal(saved.status, "saved");
  assert.equal(f.state.calls, 1);
  assert.equal((await f.document.status(f.target)).documentDirty, false);
});

test("dirty frames of a different document do not trigger a save of the clean target", async (t) => {
  const f = await fixture(t);
  f.state.window.title = f.state.window.title.replace("*]", "]");
  f.state.relatedFrames.push({
    ...f.state.window,
    windowId: "125",
    title: `Triggers - [${f.root}/Other.SC2Map*] - StarCraft II Editor`,
  });
  assert.equal((await f.document.status(f.target)).documentDirty, false);
  assert.equal((await f.document.save(f.input)).status, "already_clean");
  assert.equal(f.state.calls, 0);
});

test("native dirty or pending buffers cannot be hidden behind a clean Terrain caption", async (t) => {
  const f = await fixture(t);
  f.state.window.title = f.state.window.title.replace("*]", "]");
  f.desktop.documentState = async () => ({
    documentDirty: false,
    pendingXmlBuffers: 1,
    pendingInput: false,
    dialogs: [],
  });
  const status = await f.document.status(f.target);
  assert.equal(status.documentDirty, true);
  assert.equal(status.pendingXmlBuffers, 1);
  const saved = await f.document.save(f.input);
  assert.equal(saved.status, "unknown");
  assert.equal(f.state.calls, 1);
});

test("pending inline input and incomplete native observations refuse before File Save", async (t) => {
  const f = await fixture(t);
  f.desktop.documentState = async () => ({
    documentDirty: true,
    pendingXmlBuffers: 0,
    pendingInput: true,
    dialogs: [],
  });
  await assert.rejects(f.document.save(f.input), /PENDING_INLINE_INPUT/);
  f.desktop.documentState = async () => ({ documentDirty: false, dialogs: [] });
  await assert.rejects(f.document.save(f.input), /pendingXmlBuffers/);
  assert.equal(f.state.calls, 0);
  assert.equal(await fs.readFile(f.target.archive, "utf8"), "original");
});

test("Save observes incomplete native state again before issuing one File Save", async (t) => {
  const f = await fixture(t);
  const responses = [false, false, true];
  let reads = 0;
  f.desktop.documentState = async () => {
    reads++;
    return {
      documentDirty: f.state.calls === 0,
      nativeStateComplete: f.state.calls > 0 || (responses.shift() ?? true),
      pendingXmlBuffers: 0,
      pendingInput: false,
      dialogs: [],
    };
  };
  assert.equal((await f.document.status(f.target)).stateComplete, false);
  assert.equal((await f.document.save(f.input)).status, "saved");
  assert.equal(f.state.calls, 1);
  assert.ok(reads >= 4);
});

test("persistent incomplete state cannot report an already-clean document or submit Save", async (t) => {
  const f = await fixture(t);
  f.desktop.documentState = async () => ({
    documentDirty: false,
    nativeStateComplete: false,
    pendingXmlBuffers: 0,
    pendingInput: false,
    dialogs: [],
  });
  assert.equal((await f.document.status(f.target)).stateComplete, false);
  await assert.rejects(f.document.save(f.input), /LIVE_DOCUMENT_STATE_UNAVAILABLE/);
  assert.equal(f.state.calls, 0);
});

test("Save confirms clean native state from a complete observation after writing the archive", async (t) => {
  const f = await fixture(t);
  let afterCalls = 0;
  f.desktop.documentState = async () => ({
    documentDirty: f.state.calls === 0,
    nativeStateComplete: f.state.calls === 0 || ++afterCalls === 2,
    pendingXmlBuffers: 0,
    pendingInput: false,
    dialogs: [],
  });
  assert.equal((await f.document.save(f.input)).status, "saved");
  assert.equal(f.state.calls, 1);
  assert.equal(afterCalls, 2);
});

test("saved trigger artifacts distinguish a persisted GUI graph from stale generated files", async () => {
  const script = "MapScript.galaxy";
  const names = "enUS.SC2Data/LocalizedData/TriggerStrings.txt";
  const files = new Map([
    ["Triggers", '<TriggerData><Library Id="3"><Element Type="Trigger"/></Library></TriggerData>'],
    [script, "void lib3_InitLib () { }"],
    [names, "Library/Name/3=Existing\r\n"],
  ]);
  const read = async (_archive: string, entry: string) => {
    const value = files.get(entry);
    if (value === undefined) throw Error("unreadable component");
    return value;
  };
  const archive = "Current.SC2Map";
  const before = await savedTriggerLibraryIds(archive, read);
  assert.equal(await verifySavedTriggerArtifacts(archive, before, read), undefined);
  files.set("Triggers", files.get("Triggers")!.replace("</TriggerData>", [
    '<Library Id="4"><Element Type="Category"/></Library>',
    '<Library Id="5"><Element Type="FunctionDef"/></Library>',
    "</TriggerData>",
  ].join("")));
  assert.deepEqual(await verifySavedTriggerArtifacts(archive, before, read), {
    status: "incomplete",
    libraries: [{ id: "5", galaxyInitializer: "missing", enUsLibraryName: "missing" }],
  });
  files.set(script, files.get(script) + "\r\nvoid lib5_InitLib () { }");
  files.set(names, files.get(names) + "Library/Name/5=Restored\r\n");
  assert.deepEqual(await verifySavedTriggerArtifacts(archive, before, read), {
    status: "verified",
    libraries: [{ id: "5", galaxyInitializer: "present", enUsLibraryName: "present" }],
  });
  files.delete(names);
  assert.deepEqual(await verifySavedTriggerArtifacts(archive, before, read), {
    status: "unavailable",
    libraries: [{ id: "5", galaxyInitializer: "present", enUsLibraryName: "unavailable" }],
  });
});

for(const reason of ["timeout","connection_or_submission_uncertain","incomplete_response","unverified_result"]){
  test("native Save protects the rollback and never retries after "+reason,async t=>{
    const f=await fixture(t);
    let attempts=0;
    f.desktop.command=async (_window,operation)=>{
      assert.equal(operation,24);
      attempts++;
      if(reason==="timeout")throw Error("LIVE_MEMORY_NATIVE_TIMEOUT");
      if(reason==="connection_or_submission_uncertain")throw Error("connection lost");
      if(reason==="incomplete_response")return {};
      f.desktop.windows=async()=>{throw Error("readback unavailable");};
      return {saveRequested:true};
    };
    const result=await f.document.save(f.input);
    assert.equal(result.status,"unknown");
    if(result.status!=="unknown")throw Error("missing uncertain receipt");
    assert.equal(result.reason,reason);
    assert.equal(result.backupVerified,true);
    assert.equal(result.safeToRetry,false);
    assert.equal(attempts,1);
  });
}

test("a terrain receipt for a different point is uncertain even if the Editor is dirty", async (t) => {
  const f = await fixture(t);
  f.state.window.title = f.state.window.title.replace("*]", "]");
  let submissions = 0;
  const terrain = new LiveTerrain(f.root, {
    ...f.desktop,
    async command(_window, op, args) {
      assert.equal(op, 96);
      assert.equal(args?.expected, "22,21,8");
      submissions++;
      f.state.window.title = f.state.window.title.replace(".SC2Map]", ".SC2Map*]");
      return {
        status: "raised",
        before: { x: 23, y: 21, z: 8 },
        after: { x: 23, y: 21, z: 8.2 },
        undoAvailable: true,
      };
    },
  });
  t.after(() => terrain.close());
  const receipt = await terrain.raiseAt({
    ...f.input, x: 230, y: 215, expectedWorld: { x: 22, y: 21, z: 8 },
    editableArea: { minX: 0, minY: 0, maxX: 64, maxY: 64 }, protectedAreas: [],
  });
  assert.equal(receipt.status, "unknown");
  assert.ok("error" in receipt && receipt.error.includes("POINT_READBACK_UNCERTAIN"));
  assert.equal(receipt.retryMutation, false);
  assert.equal(submissions, 1);
});

for (const swap of ["before", "after", "external-save", "never"]) {
  test("heightfield dialog checks document ownership, replacement " + swap, async (t) => {
    const f = await fixture(t);
    f.state.window.title = f.state.window.title.replace("*]", "]");
    let submissions = 0;
    let token: string | undefined;
    const changeDocument = () => { f.state.window.title = "Terrain - [Other.SC2Map] - StarCraft II Editor"; };
    const terrain = new LiveTerrain(f.root, {
      ...f.desktop,
      async command(_window, op, args) {
        if (op === 51) {
          token = args?.token;
          assert.equal(args?.field, "terrain.heightfield");
          return { status: "pending" };
        }
        assert.ok(token && token === args?.token);
        if (op === 52)
          return { title: "Modify Height Field", manualInput: false, initial: "7", fingerprint: "7" };
        if (op === 59) {
          assert.equal(args?.value, "8");
          if (swap === "before") changeDocument();
          return { optionsSet: true };
        }
        assert.equal(op, 58);
        assert.equal(args?.value, "clearUndo");
        submissions++;
        if (swap === "after") changeDocument();
        if (swap === "external-save") await fs.writeFile(path.join(f.root, "Current.SC2Map"), "external revision");
        return { submitted: true };
      },
    }, undefined, async () => {});
    t.after(() => terrain.close());
    const result = await terrain.flatten({ ...f.target, entireMap: true, clearUndo: true, height: 8 });
    assert.equal(result.status, swap === "before" ? "stopped" : swap === "never" ? "submitted" : "unknown");
    if (swap === "external-save") assert.ok("error" in result && result.error?.includes("ARCHIVE_CHANGED_AFTER_SUBMIT"));
    assert.equal(submissions, swap === "before" ? 0 : 1);
    assert.equal(result.retryMutation, false);
    assert.equal(result.saved, false);
    if (swap === "never") assert.ok("terrainReadbackVerified" in result && !result.terrainReadbackVerified);
  });
}

test("lighting catalog only accepts contiguous pages after loading", async (t) => {
  const f = await fixture(t);
  const preset = { id: "Dawn", label: "Dawn", times: ["06:00"] };
  const page = { status: "inspected", total: 3, nextOffset: 2 as number | null, presets: [preset] };
  let reads = 0;
  const document = new LiveDocument(f.root, {
    ...f.desktop,
    command: async (_w, operation, args) => {
      assert.equal(operation, 110);
      assert.equal(args?.field, "catalog");
      assert.equal(args?.value, "1");
      return ++reads === 1 ? { status: "loading" } : page;
    },
  }, undefined, async () => {});
  t.after(() => document.close());
  const read = () => document.lightingPresets({ ...f.target, offset: 1 });
  const result = await read();
  assert.equal(result.status, "inspected");
  assert.ok("presets" in result);
  assert.deepEqual(result.presets, [preset]);
  assert.equal(reads, 2);
  for (const nextOffset of [1, 3, null]) {
    page.nextOffset = nextOffset;
    assert.equal((await read()).status, "stopped");
  }
  page.total = 1;
  assert.equal((await read()).status, "stopped");
  page.presets = [];
  assert.equal((await read()).status, "inspected");
  assert.equal(await fs.readFile(f.target.archive, "utf8"), "original");
});
