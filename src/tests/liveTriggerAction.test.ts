import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Workspace } from "../core/workspace.js";
import { LiveTriggers } from "../modules/editorLive/triggers.js";
import { NativeMemoryTimeout, type MemoryDesktop } from "../modules/editorLive/memoryDesktop.js";

async function fixture(t: test.TestContext, loseReply = false, insertedLabel?: string, readTimeout = false) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "sc2-live-action-"));
  const archive = path.join(root, "Current.SC2Map");
  await fs.writeFile(archive, "map");
  const window = {
    windowId: "123",
    processId: 929345,
    processStart: "77",
    enabled: true,
    acceptsFiles: true,
    title: `Triggers - [${archive}] - StarCraft II Editor`,
  };
  const left = [
    { handle: "1", parent: "0", depth: 0, text: "MAIN" },
    { handle: "2", parent: "1", depth: 1, text: "Start" },
  ];
  const details = [
    { handle: "3", parent: "0", depth: 0, text: "Start" },
    { handle: "7", parent: "3", depth: 1, text: "Events" },
    { handle: "4", parent: "3", depth: 1, text: "Actions" },
    { handle: "5", parent: "4", depth: 2, text: "Existing action" },
  ];
  let fingerprint = "initial",
    commits = 0,
    cancellations = 0,
    pendingCloseReads = 0,
    selectedName = "",
    openings = 0,
    event = false;
  const timedOutReads = new Set<string>();
  const desktop: MemoryDesktop = {
    windows: async () => {
      if (!pendingCloseReads) return [window];
      pendingCloseReads--;
      return [{ ...window, enabled: false }];
    },
    command: async (_w, op, args) => {
      if (op === 50)
        return {
          trees: [
            { id: 28, count: left.length, fingerprint: "left", truncated: false, items: left },
            {
              id: 134,
              count: details.length,
              fingerprint: "detail",
              truncated: false,
              items: details,
            },
          ],
        };
      if (op === 55) return { selectionRequested: true };
      if (op === 51) {
        openings++;
        event = args?.field === "trigger.event";
        assert.equal(args?.value, event ? "2:7" : "2:5");
        return { status: "pending" };
      }
      if (op === 52 && readTimeout && !timedOutReads.has(fingerprint)) {
        timedOutReads.add(fingerprint);
        throw new NativeMemoryTimeout(op, "", 1);
      }
      if (op === 52 && args?.field === "picker_choices")
        return { items: [{ name: "Text Message", category: "UI", origin: "Built-In" }], total: 1, nextOffset: null };
      if (op === 52)
        return {
          title: event ? "Event" : "Action",
          fingerprint,
          initial: fingerprint,
          manualInput: false,
        };
      if (op === 59) {
        selectedName = args!.field!;
        fingerprint = "selected";
        return { optionsSet: true, category: event ? "Timer" : "General" };
      }
      if (op === 58) {
        commits++;
        const node = {
          handle: "6",
          parent: event ? "7" : "4",
          depth: 2,
          text: insertedLabel ?? (event ? "Timer -" : "General -") + selectedName,
        };
        if (event) details.splice(2, 0, node);
        else details.push(node);
        if (loseReply) throw Error("lost acknowledgement");
        return { submitted: true };
      }
      if (op === 54) {
        cancellations++;
        pendingCloseReads = 2;
        return { cancelRequested: true };
      }
      throw Error("Unexpected command " + op);
    },
  };
  const live = new LiveTriggers(
    new Workspace(root),
    () => undefined,
    desktop,
    () => false,
    async () => {},
  );
  t.after(async () => {
    await live.close();
    await fs.rm(root, { recursive: true, force: true });
  });
  return { live, archive, openings: () => openings, timedOutReads, counts: () => ({ commits, cancellations }) };
}

test("append uses the last existing action as its insertion point", async (t) => {
  const f = await fixture(t);
  const result = await f.live.appendAction({
    archive: f.archive,
    windowId: "123",
    path: "MAIN/Start",
    action: "skip_remaining",
  });
  assert.equal(result.status, "applied");
  assert.deepEqual(f.counts(), { commits: 1, cancellations: 0 });
});

test("a slow picker read rechecks the same dialog without reopening or submitting twice", async (t) => {
  const f = await fixture(t, false, undefined, true);
  const result = await f.live.appendAction({
    archive: f.archive, windowId: "123", path: "MAIN/Start", action: "skip_remaining",
  });
  assert.equal(result.status, "applied");
  assert.deepEqual([...f.timedOutReads], ["initial", "selected"]);
  assert.equal(f.openings(), 1);
  assert.deepEqual(f.counts(), { commits: 1, cancellations: 0 });
});

test("an uncertain action commit is not repeated or cancelled", async (t) => {
  const f = await fixture(t, true);
  const result = await f.live.appendAction({
    archive: f.archive,
    windowId: "123",
    path: "MAIN/Start",
    action: "skip_remaining",
  });
  assert.equal(result.status, "unknown");
  assert.deepEqual(f.counts(), { commits: 1, cancellations: 0 });
});

test("generic built-in insertion reports unverified default parameters", async (t) => {
  const f = await fixture(t);
  const result = await f.live.appendAction({
    archive: f.archive,
    windowId: "123",
    path: "MAIN/Start",
    action: "builtin_default",
    actionName: "Set Variable",
    useDefaults: true,
  });
  assert.equal(result.status, "needs_parameters");
  assert.ok("parametersVerified" in result);
  assert.equal(result.parametersVerified, false);
  assert.deepEqual(f.counts(), { commits: 1, cancellations: 0 });
});

test("reading the native picker waits for the original window to re-enable", async (t) => {
  const f = await fixture(t);
  const result = await f.live.pickerChoices({
    archive: f.archive, windowId: "123", path: "MAIN/Start", kind: "action", query: "text message",
  });
  assert.deepEqual(result.items, [{ name: "Text Message", category: "UI", origin: "Built-In" }]);
  assert.equal(result.mapMutation, false);
  assert.deepEqual(f.counts(), { commits: 0, cancellations: 1 });
});

test("built-in event is inserted under Events and reports unverified parameters", async (t) => {
  const f = await fixture(t);
  const result = await f.live.appendEvent({
    archive: f.archive,
    windowId: "123",
    path: "MAIN/Start",
    eventName: "Periodic Event",
    useDefaults: true,
  });
  assert.equal(result.status, "needs_parameters");
  assert.ok("createdEvent" in result);
  assert.equal(result.createdEvent, true);
  assert.deepEqual(f.counts(), { commits: 1, cancellations: 0 });
});

test("an empty native script is a partial insertion when a named event was selected", async (t) => {
  const f = await fixture(t, false, "Custom Script: (None)");
  const result = await f.live.appendEvent({
    archive: f.archive,
    windowId: "123",
    path: "MAIN/Start",
    event: "definition_default",
    eventName: "Live Period",
    origin: "Global",
    useDefaults: true,
  });
  assert.equal(result.status, "partial");
  assert.ok("placeholderInserted" in result && "nativeTreeVerified" in result && "itemIndex" in result);
  assert.equal(result.placeholderInserted, true);
  assert.equal(result.nativeTreeVerified, false);
  assert.equal(result.itemIndex, 1);
  assert.deepEqual(f.counts(), { commits: 1, cancellations: 0 });
});
