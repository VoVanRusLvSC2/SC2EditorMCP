import { ComponentTransfer } from "../modules/editorLive/componentTransfer.js";
import test from "node:test";
import assert from "node:assert/strict";
import { captureTriggerCatalog, findLiveCatalogRow } from "../modules/editorLive/triggerCatalog.js";
import type { MemoryDesktop } from "../modules/editorLive/memoryDesktop.js";
const archive = "K:/Maps/Unsaved.SC2Map";
const source = {
  windowId: "1",
  processId: 963751,
  processStart: "77",
  title: `Triggers - [${archive}*] - StarCraft II Editor`,
  enabled: true,
  acceptsFiles: true,
};
const data = { ...source, windowId: "2", title: source.title.replace("Triggers - [", "Data - [") };
function fixture(mode: "normal" | "missing" | "pending" = "normal") {
  const calls: number[] = [];
  let id = "",
    domain = "",
    observations = 0;
  const desktop: MemoryDesktop = {
    windows: async () => [source, data],
    command: async (_w, op, args) => {
      calls.push(op);
      if (op === 91) {
        if (mode === "pending") throw Error("LIVE_CATALOG_PENDING_INPUT_OR_VIEW_UNAVAILABLE");
        id = args!.unit!;
        domain = args!.value!;
        return { prepared: true };
      }
      if (op === 92) {
        if (mode === "missing") return { ready: false, scannedRows: 0 };
        if (++observations === 1) return { ready: false };
        return { ready: true, id, domain, source: "Unsaved.SC2Map", label: id + " (Custom)" };
      }
      if (op === 93) return { viewRestored: true };
      assert.fail("Unexpected mutation " + op);
    },
  };
  return { desktop, calls };
}
test("live catalog reads unsaved committed IDs and restores the native filter for each domain", async () => {
  const f = fixture();
  const result = await captureTriggerCatalog(
    f.desktop,
    { archive, windowId: "1" },
    [
      { domain: "Unit", id: "UnsavedHero" },
      { domain: "Abil", id: "UnsavedSpell" },
    ],
    async () => {},
  );
  assert.equal(result.identities.length, 2);
  assert.equal(result.context.validate([{ domain: "Abil", id: "UnsavedSpell" }]), result.revision);
  assert.deepEqual(f.calls, [91, 92, 92, 93, 91, 92, 93]);
  const again = await captureTriggerCatalog(
    f.desktop,
    { archive, windowId: "1" },
    result.identities,
    async () => {},
  );
  assert.equal(again.revision, result.revision);
});
test("missing IDs restore the view and pending manual XML is never dismissed", async () => {
  const f = fixture("missing");
  await assert.rejects(
    captureTriggerCatalog(
      f.desktop,
      { archive, windowId: "1" },
      [{ domain: "Unit", id: "Missing" }],
      async () => {},
    ),
    /REFERENCE_UNRESOLVED/,
  );
  assert.equal(f.calls.at(-1), 93);
  assert.equal(f.calls.filter((op) => op === 91).length, 1);
  const pending = fixture("pending");
  await assert.rejects(
    captureTriggerCatalog(
      pending.desktop,
      { archive, windowId: "1" },
      [{ domain: "Unit", id: "Hero" }],
      async () => {},
    ),
    /PENDING_INPUT/,
  );
  assert.deepEqual(pending.calls, [91]);
});

test("catalog absence requires two seconds of complete stable scans of the requested table", async () => {
  const ref = { domain: "Unit" as const, id: "LateRow" };
  async function lookup(read: (index: number) => unknown) {
    let observations = 0, waited = 0, restored = false;
    const desktop: MemoryDesktop = {
      windows: async () => [data],
      command: async (_window, op) => {
        if (op === 91) return { prepared: true };
        if (op === 92) return read(observations++);
        assert.equal(op, 93);
        restored = true;
        return { viewRestored: true };
      },
    };
    try {
      const result = await findLiveCatalogRow(desktop, data, ref, async ms => { waited += ms; });
      return { result, waited, observations };
    } finally { assert.equal(restored, true); }
  }
  const miss = (count: number) => ({ ready: false, scannedRows: count });
  const absent = await lookup(() => miss(0));
  assert.equal(absent.result, undefined);
  assert.ok(absent.waited >= 2000 && absent.observations < 20);
  for (const unstable of [() => ({ ready: false }), (i: number) => miss(i % 2)])
    await assert.rejects(lookup(unstable), /LOOKUP_UNCONFIRMED/);
  const found = await lookup(i => i === 9 ? { ...ref, ready: true, source: "Liberty.SC2Mod", label: ref.id }
    : i === 5 ? { ready: false } : miss(3));
  assert.equal(found.result?.id, ref.id);
  await assert.rejects(lookup(() => { throw Error("LIVE_CATALOG_ID_AMBIGUOUS"); }), /ID_AMBIGUOUS/);
});

test("catalog surveys continue past a missing ID and only bind verified references", async () => {
  const missing = { domain: "Unit", id: "Proposed" };
  const existing = { domain: "Unit", id: "Marine" };
  const desktop = fixture("missing").desktop;
  const native = desktop.command;
  let unit: string | undefined;
  desktop.command = async (window, op, args) => {
    if (op === 91) unit = args?.unit;
    if (op === 92 && unit === existing.id)
      return { ...existing, source: "Liberty.SC2Mod", label: unit, ready: true };
    return native(window, op, args);
  };
  const result = await captureTriggerCatalog(desktop, { archive, windowId: "1" },
    [missing, existing], async () => {}, true);
  assert.deepEqual(result.missing, [missing]);
  assert.deepEqual(result.identities, [{ ...existing, source: "Liberty.SC2Mod" }]);
  assert.throws(() => result.context.validate([missing]), /GAMELINK_UNRESOLVED/);
  assert.equal(result.context.validate([existing]), result.revision);
});


for (const mode of ["late", "incomplete", "unstable", "wrong-domain", "missing"] as const) {
  test("Data creation requires a stable scan before opening Add: " + mode, async () => {
    let reads = 0;
    let adds = 0;
    let restores = 0;
    let elapsed = 0;
    let token: string | undefined;
    const desktop: MemoryDesktop = {
      windows: async () => [data],
      command: async (_window, op, args) => {
        if (op === 91) {
          token = args?.token;
          return { prepared: true };
        }
        if (op === 51) {
          adds++;
          throw Error("TEST_ADD_BOUNDARY");
        }
        assert.equal(args?.token, token);
        if (op === 93) {
          restores++;
          return { viewRestored: true };
        }
        assert.equal(op, 92);
        reads++;
        if (mode === "incomplete" || reads === 1) return { ready: false };
        if (mode === "unstable" || mode === "missing")
          return { ready: false, scannedRows: mode === "missing" ? 0 : reads };
        return {
          ready: true,
          domain: mode === "wrong-domain" ? "Effect" : "Unit",
          id: "Scout",
          source: "Core",
          label: "Scout",
        };
      },
    };
    const transfer = new ComponentTransfer(desktop, async ms => { elapsed += ms; });
    const run = () => transfer.addDataUnit(data, "Unsaved.SC2Map", async () => {}, {
      name: "Scout", id: "Scout", race: "Terran",
    });
    if (mode === "missing") {
      await run().catch(error => assert.match(String(error), /TEST_ADD_BOUNDARY/));
      assert.ok(elapsed >= 2000);
    } else {
      await assert.rejects(run, mode === "late" ? /ID_ALREADY_EXISTS/ :
        mode === "wrong-domain" ? /IDENTITY_MISMATCH/ : /LOOKUP_UNCONFIRMED/);
    }
    assert.equal(adds, mode === "missing" ? 1 : 0);
    assert.equal(restores, 1);
  });
}
