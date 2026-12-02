import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import * as z from "zod/v4";
import { withEditorSequenceLease } from "./editorLease.js";
import { WindowsMemoryDesktop } from "./memoryDesktop.js";
import type { Graph } from "./triggerPatchGraph.js";
import { triggerTargetSchema, type LiveTriggers } from "./triggers.js";

export const triggerPatchHistorySchema = triggerTargetSchema.extend({
  action: z.enum(["status", "stop"]).default("status"),
}).strict();

const directionSchema = z.enum(["undo", "redo"]);
const response = z.object({
  status: z.enum(["tracking", "armed", "inactive", "submitted"]),
  action: directionSchema.optional(),
});
type Direction = z.infer<typeof directionSchema>;
type Target = z.infer<typeof triggerTargetSchema>;
type Snapshot = Awaited<ReturnType<LiveTriggers["snapshot"]>>;
const fingerprint = (graph: Graph) => createHash("sha256").update(JSON.stringify(graph)).digest("hex");

interface Binding {
  id: string;
  target: Target;
  window: Snapshot["window"];
  sha256: string;
  paths: string[];
  states: string[];
  cursor: number;
  status: "tracking" | "armed" | "moving" | "inactive";
  stopping?: boolean;
  error?: string;
  last?: { direction: Direction; status: "verified" | "stopped"; completedSteps: number };
}

/** Couples the original Trigger shortcuts to a verified sequence of native history entries. */
export class TriggerPatchHistory {
  private readonly desktop = new WindowsMemoryDesktop();
  private binding?: Binding;
  private timer?: ReturnType<typeof setTimeout>;
  private task?: Promise<void>;

  constructor(private readonly triggers: LiveTriggers,
    private readonly run: <T>(fn: () => Promise<T>) => Promise<T>) {}

  private async command(binding: Binding, field: string, value = "") {
    return response.parse(await this.desktop.command(binding.window, 113, {
      field, token: binding.id, value,
    }));
  }

  async begin(id: string, target: Target, paths: string[], before: Snapshot) {
    const binding: Binding = {
      id, target, paths, window: before.window, sha256: before.sha256,
      states: [fingerprint(before.graph)], cursor: 0, status: "tracking",
    };
    this.binding = binding;
    try {
      if ((await this.command(binding, "track")).status !== "tracking")
        throw Error("LIVE_TRIGGER_PATCH_HISTORY_TRACK_UNCONFIRMED");
    } catch (error) {
      await this.disable(binding, String(error));
      throw error;
    }
  }

  async record(id: string, graph: Graph, insertionVerified: boolean) {
    const binding = this.binding;
    if (binding?.id !== id || binding.status !== "tracking") return;
    try {
      const state = fingerprint(graph);
      if (!insertionVerified || binding.states.includes(state) ||
          (await this.command(binding, "poll")).status !== "tracking")
        throw Error("LIVE_TRIGGER_PATCH_HISTORY_INSERTION_UNCONFIRMED");
      binding.states.push(state);
      binding.cursor++;
    } catch (error) {
      await this.disable(binding, String(error));
    }
  }

  async finish(id: string, count: number) {
    const binding = this.binding;
    if (binding?.id !== id) return;
    if (binding.status === "tracking") {
      try {
        if (binding.cursor !== count) throw Error("LIVE_TRIGGER_PATCH_HISTORY_INCOMPLETE");
        await this.arm(binding);
        this.schedule(binding);
      } catch (error) {
        await this.disable(binding, String(error));
      }
    }
    return this.status(binding);
  }

  private async arm(binding: Binding) {
    if ((await this.command(binding, "arm", binding.cursor ? "undo" : "redo")).status !== "armed")
      throw Error("LIVE_TRIGGER_PATCH_HISTORY_ARM_UNCONFIRMED");
    binding.status = "armed";
  }

  private status(binding: Binding) {
    return {
      status: binding.status, patchId: binding.id, triggerWindowId: binding.window.windowId,
      cursor: binding.cursor, total: binding.states.length - 1,
      ...(binding.last && { last: binding.last }), ...(binding.error && { error: binding.error }),
    };
  }

  async configure(target: Target, action: "status" | "stop") {
    const binding = this.binding;
    if (!binding) return { status: "inactive" };
    if (![binding.target.windowId, binding.window.windowId].includes(target.windowId) ||
        target.archive.toLowerCase() !== binding.target.archive.toLowerCase())
      throw Error("LIVE_TRIGGER_PATCH_HISTORY_CONTEXT_CHANGED");
    if (action === "stop") await this.stop();
    return this.status(binding);
  }

  private async observe(binding: Binding, cursor: number) {
    const current = await this.triggers.snapshot({ ...binding.target, paths: binding.paths });
    if (current.sha256 !== binding.sha256 || current.window.windowId !== binding.window.windowId ||
        current.window.processId !== binding.window.processId ||
        current.window.processStart !== binding.window.processStart)
      throw Error("LIVE_TRIGGER_PATCH_HISTORY_CONTEXT_CHANGED");
    return fingerprint(current.graph) === binding.states[cursor];
  }

  private async move(binding: Binding, direction: Direction) {
    let completed = 0;
    binding.status = "moving";
    try {
      await this.run(() => withEditorSequenceLease(binding.window, async () => {
        const destination = direction === "undo" ? 0 : binding.states.length - 1;
        if (binding.cursor === destination || !await this.observe(binding, binding.cursor))
          throw Error("LIVE_TRIGGER_PATCH_HISTORY_GRAPH_CHANGED");
        while (binding.cursor !== destination) {
          if (binding.stopping) throw Error("LIVE_TRIGGER_PATCH_HISTORY_STOPPED");
          const next = binding.cursor + (direction === "undo" ? -1 : 1);
          if ((await this.command(binding, "step", direction)).status !== "submitted")
            throw Error("LIVE_TRIGGER_PATCH_HISTORY_STEP_UNCONFIRMED");
          // A read may settle one GUI update. Never submit the native command again.
          if (!await this.observe(binding, next)) {
            await delay(120);
            if (!await this.observe(binding, next))
              throw Error("LIVE_TRIGGER_PATCH_HISTORY_STEP_UNVERIFIED");
          }
          binding.cursor = next;
          completed++;
        }
        if (!binding.stopping) await this.arm(binding);
      }));
      binding.last = { direction, status: "verified", completedSteps: completed };
    } catch (error) {
      binding.last = { direction, status: "stopped", completedSteps: completed };
      await this.disable(binding, String(error));
    }
  }

  private schedule(binding: Binding) {
    if (binding.status !== "armed") return;
    this.timer = setTimeout(() => {
      this.task = this.poll(binding).finally(() => {
        this.task = undefined;
        this.schedule(binding);
      });
    }, 500);
    this.timer.unref();
  }

  private async poll(binding: Binding) {
    try {
      const result = await this.command(binding, "poll");
      if (binding.status !== "armed") return;
      if (result.status !== "armed") throw Error("LIVE_TRIGGER_PATCH_HISTORY_LEASE_LOST");
      if (result.action) await this.move(binding, result.action);
    } catch (error) {
      await this.disable(binding, String(error));
    }
  }

  private async disable(binding: Binding, error?: string) {
    binding.status = "inactive";
    binding.error = error;
    clearTimeout(this.timer);
    await this.command(binding, "release").catch(() => undefined);
  }

  async stop() {
    clearTimeout(this.timer);
    const binding = this.binding;
    if (!binding || binding.status === "inactive") return;
    binding.stopping = true;
    if (binding.status === "armed") binding.status = "inactive";
    await this.task;
    await this.disable(binding, binding.error);
  }

  async close() {
    await this.stop();
    await this.desktop.close();
  }
}
