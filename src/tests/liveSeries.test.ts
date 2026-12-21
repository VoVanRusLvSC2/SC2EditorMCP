import assert from "node:assert/strict";
import test from "node:test";
import { stablePlacementRows } from "../modules/editorLive/placement.js";
import { EditSeries } from "../modules/editorLive/sequence.js";
import type { Providers, Series } from "../modules/editorLive/sequenceSteps.js";
import {
  withEditorLease,
  withEditorSequenceLease,
  withEditorSeries,
} from "../modules/editorLive/editorLease.js";
const target = { archive: "Current.SC2Map", windowId: "1" };
const move = { kind: "move" as const, objectKey: "42", x: 3, y: 7 };
function fixture() {
  const state = {
    ...target,
    sha256: "a".repeat(64),
    processId: process.pid,
    processStart: "123",
    stateComplete: true,
    documentDirty: false,
    pendingXmlBuffers: 0,
    pendingInput: false,
    dialogPresent: false,
  };
  const log: string[] = [];
  let scene = 1,
    inventories = 0;
  const providers = {
    document: {
      status: async () => ({ ...state }),
      save: async () => {
        log.push("save");
        return { status: "saved", sha256: "b".repeat(64) };
      },
    },
    data: {
      authorGroup: async (
        a: { apply: boolean; edits: { domain: string; expectedFingerprint?: string }[] },
        sha: string,
        files?: string[],
      ) =>
        withEditorSequenceLease(state, async () => {
          const component = a.edits[0].domain + "Data.xml";
          assert.equal(sha, state.sha256);
          if (!a.apply)
            return { status: "prepared", dataspaces: [{ component, fingerprint: "a".repeat(64) }] };
          assert.deepEqual(files, [component]);
          assert.equal(a.edits[0].expectedFingerprint, state.sha256);
          log.push("data");
          state.documentDirty = true;
          return { status: "applied" };
        }),
    },
    triggers: {
      snapshot: async () => ({ window: state, sha256: state.sha256, graph: { missing: [] } }),
    },
    triggerPatches: {
      start: async (_: unknown, hash: string) =>
        withEditorSequenceLease(state, async () => {
          assert.equal(hash.length, 64);
          log.push("trigger");
          state.documentDirty = true;
          return { status: "applied" };
        }),
    },
    placement: {
      inspect: async (a: { expectedSceneHash?: string }) => {
        if (++inventories > 2) throw Error("repeat inventory");
        if (a.expectedSceneHash) assert.equal(a.expectedSceneHash, String(scene));
        return {
          snapshotId: "a",
          objects: [{ key: "42" }],
          nextOffset: null,
          sceneHash: String(scene),
        };
      },
      move: async (_: unknown, chain?: (id: string) => void) =>
        withEditorLease(state, async () => {
          log.push("move");
          chain?.("chained");
          state.documentDirty = true;
          return {
            status: "applied",
            verified: true,
            scene: { sceneHash: String(++scene) },
            objectKey: "42",
          };
        }),
    },
  };
  const create = () =>
    new EditSeries(
      providers as unknown as Providers,
      () => false,
      (fn) => fn(),
    );
  return { state, log, providers, series: create(), create };
}
test("disjoint Data groups keep order and save once, overlapping files stop before writes", async () => {
  const { series, log } = fixture();
  const data = (domain: "Unit" | "Effect") => ({
    kind: "data" as const,
    windowId: "2",
    edits: [{ domain, object: "Boss", script: "set LifeMax 400" }],
  });
  await assert.rejects(
    series.plan({ ...target, operations: [data("Unit"), data("Unit")] }),
    /MERGE_SAME_COMPONENT/,
  );
  const plan = await series.plan({
    ...target,
    operations: [data("Unit"), move, data("Effect")],
    save: true,
  });
  assert.deepEqual(log, []);
  assert.equal((await series.apply(plan.planId)).status, "applied");
  assert.deepEqual(log, ["data", "move", "data", "save"]);
});
for (const n of [1, 10, 50])
  test("One process lease for " + n + " edits", async () => {
    const { log, series, create } = fixture();
    const operations: Series["operations"] =
      n === 1
        ? [move]
        : [
            {
              kind: "data",
              windowId: "2",
              edits: [{ domain: "Unit", object: "Boss", script: "set LifeMax 400" }],
            },
            { kind: "trigger", windowId: "3", path: "MAIN/Start", script: "gather_workers" },
            ...Array.from({ length: n - 2 }, () => move),
          ];
    const { planId } = await series.plan({ ...target, operations, save: n === 10 });
    assert.deepEqual(log, []);
    const result = await series.apply(planId);
    assert.equal(result.status, "applied", JSON.stringify(result));
    assert.equal(result.completed, n);
    assert.deepEqual(log, [...operations.map((op) => op.kind), ...(n === 10 ? ["save"] : [])]);
    assert.equal((await create().recover(planId, target)).completed, n);
    await assert.rejects(series.apply(planId), /CONSUMED/);
    assert.ok(series.performance().phases.some((x) => x.phase === "verify" && x.samples === 1));
  });
for (const change of [
  { processStart: "222" },
  { documentDirty: true },
  { sha256: "x" },
  { pendingInput: true },
  { dialogPresent: true },
  { stateComplete: false },
  { pendingXmlBuffers: 1 },
]) {
  test("Guard rejects " + JSON.stringify(change), async () => {
    const { state, log, series } = fixture();
    const { planId } = await series.plan({ ...target, operations: [move] });
    Object.assign(state, change);
    assert.equal((await series.apply(planId)).status, "stopped");
    assert.deepEqual(log, []);
  });
}
test("An uncertain move retains only the provider code and never continues", async () => {
  const { series, providers, log, create } = fixture();
  const { planId } = await series.plan({ ...target, operations: [move, move], save: true });
  Object.assign(providers.placement, {
    move: async () => {
      log.push("move");
      return { status: "unknown", error: "Error: LIVE_PLACEMENT_COMMITTED_OBJECT_AMBIGUOUS private detail" };
    },
  });
  const result = await series.apply(planId);
  assert.equal(result.status, "unknown");
  assert.equal(result.reason, "LIVE_SEQUENCE_MOVE_UNCONFIRMED");
  assert.equal(result.providerReason, "LIVE_PLACEMENT_COMMITTED_OBJECT_AMBIGUOUS");
  assert.equal((await create().recover(planId, target)).providerReason, result.providerReason);
  assert.deepEqual(log, ["move"]);
});

test("Lost acknowledgement cannot dispatch another operation or a save", async () => {
  const { series, create, providers, log } = fixture();
  const { planId } = await series.plan({ ...target, operations: [move, move], save: true });
  providers.placement.move = async () => {
    log.push("lost");
    throw Error("LIVE_MEMORY_NATIVE_TIMEOUT");
  };
  const apply = series.apply(planId);
  await assert.rejects(series.apply(planId), /BUSY/);
  assert.equal((await apply).status, "unknown");
  assert.equal((await create().recover(planId, target)).retryMutation, false);
  assert.deepEqual(log, ["lost"]);
  await assert.rejects(series.apply(planId), /CONSUMED/);
});
test("A provider cannot borrow a different process or nest unbounded leases", async () => {
  const { state } = fixture();
  await withEditorSeries(state, async () => {
    await assert.rejects(
      withEditorLease({ ...state, processStart: "other" }, async () => {}),
      /PROCESS_CHANGED/,
    );
    await withEditorSequenceLease(state, async () => {
      await assert.rejects(
        withEditorSequenceLease(state, async () => {}),
        /NESTED/,
      );
      await withEditorLease(state, async () => {
        await assert.rejects(
          withEditorLease(state, async () => {}),
          /OVERLAP/,
        );
      });
    });
  });
});

test("Only a stable row identity can feed the next move", () => {
  const before = {
    layer: "Units" as const,
    count: 2,
    preview: "",
    sceneHash: "9",
    selectedKey: "1",
    objects: [
      { key: "1", type: "A", row: 0, name: "lead" },
      { key: "2", type: "B", row: 1, name: "scout" },
    ],
  };
  const after = structuredClone(before);
  after.objects[0].name = "changed";
  after.sceneHash = "10";
  assert.ok(stablePlacementRows(before, after, "1"));
  assert.ok(!stablePlacementRows(before, after, "2"));
  after.objects.reverse();
  assert.ok(!stablePlacementRows(before, after, "1"));
});
