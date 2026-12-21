import test from "node:test";
import assert from "node:assert/strict";
import { createRegion, type RegionTransferContext } from "../modules/editorLive/regionTransfer.js";
import type { EditorWindow } from "../modules/editorLive/desktop.js";

for (const mode of ["confirmed", "switched", "manual", "lost"] as const) {
  test("region creation after native Add: " + mode, async () => {
    const original: EditorWindow = {
      windowId: "123",
      processId: 12,
      processStart: "41",
      title: "Terrain - [Probe.SC2Map]",
      enabled: true,
      acceptsFiles: true,
    };
    const dirty = { ...original, title: "Terrain - [Probe.SC2Map*]" };
    const shape = { type: "diamond" as const, x: 48, y: 48, width: 6, height: 8 };
    const initial = {
      fingerprint: "12",
      brush: "Brush: Add Region (Diamond)",
      table: { count: 0, headers: ["Name", "Visible"], rows: [] },
    };
    let placements = 0,
      edits = 0;
    const ctx = {
      listRegions: async () => initial,
      command: async (_w: EditorWindow, _op: number, args: { field: string }) => {
        if (args.field === "prepare") return { selectionRequested: true };
        assert.equal(args.field, "place");
        placements++;
        if (mode === "lost") throw Error("reply lost");
        return { initialized: true, finished: true, recorded: true };
      },
      regionList: async (w: EditorWindow) => {
        if (!placements) return initial;
        assert.equal(w.title, dirty.title);
        return {
          ...initial,
          fingerprint: "13",
          table: { ...initial.table, count: 1, rows: [["Region 001", "Yes"]] },
        };
      },
      regionDiamond: async (w: EditorWindow, name: string) => {
        assert.equal(w.title, dirty.title);
        assert.equal(name, "Region 001");
        edits++;
        return { status: "applied", after: shape };
      },
    } as unknown as RegionTransferContext;
    const result = await createRegion(
      ctx,
      original,
      async () => {},
      shape,
      initial.fingerprint,
      async () => {
        if (mode === "manual") throw Error("pending input");
        return mode === "switched" ? { ...dirty, processStart: "42" } : dirty;
      },
    );
    assert.equal(placements, 1);
    assert.equal(edits, mode === "confirmed" ? 1 : 0);
    assert.equal(result.status, mode === "confirmed" ? "applied" : "unknown");
    assert.equal(result.retryMutation, false);
  });
}
