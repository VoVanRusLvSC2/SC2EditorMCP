import assert from "node:assert/strict";
import test from "node:test";
import { stockGroupedUnitSide } from "../modules/editorLive/dataXml.js";
import { ComponentTransfer } from "../modules/editorLive/componentTransfer.js";
import type { EditorWindow } from "../modules/editorLive/desktop.js";
import type { MemoryDesktop } from "../modules/editorLive/memoryDesktop.js";

const window: EditorWindow = {
  windowId: "12", processId: 456, processStart: "789", enabled: true, acceptsFiles: true,
  title: "Data - [Current.SC2Map] - StarCraft II Editor",
};

test("grouped Unit removal accepts only the stock record and the group's own link", () => {
  const unit = { id: "LocalScout", name: "Local Scout", race: "Protoss" } as const;
  const catalog = (fields: string) => `<Catalog><CUnit id="LocalScout">${fields}</CUnit></Catalog>`;
  const defaults = '<Race value="Prot"/><EditorCategories value=""/>';
  assert.equal(stockGroupedUnitSide(catalog(defaults), unit, "Strike"), "created");
  assert.equal(stockGroupedUnitSide(catalog(defaults + '<AbilArray Link="Strike"/>'), unit, "Strike"), "after");
  for (const extra of ['<LifeMax value="105"/>', '<AbilArray Link="Move"/>', '<!--manual override-->']) {
    assert.throws(() => stockGroupedUnitSide(catalog(defaults + extra), unit, "Strike"), /CREATED_UNIT_CHANGED/);
  }
  assert.throws(() => stockGroupedUnitSide(catalog(defaults.replace('"Prot"', '"Terr"')), unit, "Strike"), /CREATED_UNIT_CHANGED/);
});

test("native Unit removal requires a local row and submits at most one removal", async t => {
  for (const outcome of ["removed", "inherited", "lost"] as const) {
    await t.test(outcome, async () => {
      const archive = "Current.SC2Map";
      const id = "LocalScout";
      const operations: number[] = [];
      const desktop: MemoryDesktop = {
        windows: async () => [window],
        command: async (_window, operation, args) => {
          operations.push(operation);
          switch (operation) {
            case 42:
              assert.deepEqual(args, { unit: archive, value: "Unit", field: "local_catalog" });
              return {};
            case 1: return {};
            case 0: return { unitReady: true };
            case 2: return { source: outcome === "inherited" ? "Liberty.SC2Mod" : archive };
            case 40: return { selected: true, mapLocal: true };
            case 41:
              assert.deepEqual(args, { unit: id, value: "Unit", field: "remove_unit", expected: archive });
              if (outcome === "lost") throw Error("lost native acknowledgement");
              return { unitRemovalSubmitted: true };
            case 91: return { prepared: true };
            case 92: return { ready: false, scannedRows: 0 };
            case 93: return { viewRestored: true };
            default: throw Error(`Unexpected operation ${operation}`);
          }
        },
      };
      const transfer = new ComponentTransfer(desktop, async () => {});
      const remove = () => transfer.removeDataUnit(window, archive, async () => {}, id);
      if (outcome === "inherited") {
        await assert.rejects(remove(), /LIVE_DATA_LOCAL_UNIT_REQUIRED/);
        assert.ok(!operations.includes(41));
        return;
      }
      const result = await remove();
      assert.equal(result.status, outcome === "lost" ? "unknown" : "applied");
      assert.equal(result.retryMutation, false);
      assert.equal(operations.filter(operation => operation === 41).length, 1);
    });
  }
});

test("native Unit ability changes preserve duplicates, reject stale groups and submit once", async t => {
  for (const outcome of ["existing ability", "collateral edit", "stale group", "uncertain commit"] as const) {
    await t.test(outcome, async () => {
      const duplicate = outcome === "existing ability";
      const before = duplicate ? "(Move|Strike|Attack)" : "(Move|Attack)";
      const requestedValue = duplicate ? before : outcome === "collateral edit" ? "(Move|Strike)" : "(Move|Attack|Strike)";
      const operations: number[] = [];
      const desktop: MemoryDesktop = {
        windows: async () => [window],
        command: async (_window, operation, args) => {
          operations.push(operation);
          switch (operation) {
            case 91: return { prepared: true };
            case 92: return { ready: true, domain: "Abil", id: "Strike", source: "Current.SC2Map", label: "Strike" };
            case 93: return { viewRestored: true };
            case 1: return { refreshRequired: false };
            case 0: return { unitReady: true, fieldReady: true, fieldOwnerReady: true, controls: [] };
            case 2: return { source: "Current.SC2Map", refreshRequired: false };
            case 3:
              assert.equal(args?.field, "AbilArray");
              assert.equal(args?.expected, "attach");
              return { editOpened: true };
            case 4: return { editor: "inline", unit: "LocalScout", field: "AbilArray", value: before, requestedValue, fingerprint: "12345" };
            case 5:
              assert.equal(args?.expected, "12345");
              throw Error("lost native acknowledgement");
            case 6: return { cancelRequested: true };
            default: throw Error(`Unexpected operation ${operation}`);
          }
        },
      };
      const transfer = new ComponentTransfer(desktop, async () => {});
      const attach = (before?: string[]) => transfer.changeUnitAbility(window, "Current.SC2Map", async () => {},
        "LocalScout", "Strike", "attach", before);
      if (outcome === "stale group") {
        await assert.rejects(attach(["Move"]), /LIVE_DATA_UNIT_ABILITY_LIST_CHANGED/);
        assert.ok(!operations.includes(5));
        assert.equal(operations.filter(operation => operation === 6).length, 1);
        return;
      }
      if (outcome === "collateral edit") {
        await assert.rejects(attach(), /ABILITY_PLAN_MISMATCH/);
        assert.ok(!operations.includes(5));
        assert.equal(operations.filter(operation => operation === 6).length, 1);
        return;
      }
      const result = await attach();
      if (duplicate) {
        assert.equal(result.status, "unchanged");
        assert.ok("abilities" in result);
        assert.deepEqual(result.abilities, ["Move", "Strike", "Attack"]);
        assert.ok(!operations.includes(5));
        assert.equal(operations.filter(operation => operation === 6).length, 1);
      } else {
        assert.equal(result.status, "unknown");
        assert.equal(result.retryMutation, false);
        assert.equal(operations.filter(operation => operation === 5).length, 1);
        assert.ok(!operations.includes(6));
      }
    });
  }
});
