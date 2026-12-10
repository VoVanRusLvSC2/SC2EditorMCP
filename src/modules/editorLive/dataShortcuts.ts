// Connect the Data window's Ctrl+Z and Ctrl+Y to a verified group. The binding is scoped to
// the window and expires when the tracked state changes.

import { randomUUID } from "node:crypto";
import path from "node:path";
import * as z from "zod/v4";
import type { LiveDataXml } from "./dataXml.js";
import type { EditorWindow } from "./desktop.js";
import { documentTargetSchema } from "./document.js";
import { WindowsMemoryDesktop, type MemoryDesktop, type NativeMemoryTimeout } from "./memoryDesktop.js";

export const dataShortcutsSchema = documentTargetSchema.extend({
  action: z.enum(["start", "status", "stop"]),
});

const direction = z.enum(["undo", "redo"]);
type Direction = z.infer<typeof direction>;
type Target = z.infer<typeof documentTargetSchema>;
type DataHistory = Pick<LiveDataXml, "groupHistory" | "groupStep">;
type History = Awaited<ReturnType<DataHistory["groupHistory"]>>;
type Actions = Partial<Record<Direction, string>>;
const nativeState = z.object({ status: z.enum(["armed", "inactive"]), action: direction.optional() });
const nativeOperation = 112;

function availableActions(history: History): Actions {
  if (history?.status !== "inspected") throw Error(history?.error ?? "LIVE_DATA_SHORTCUT_HISTORY_REQUIRED");
  return {
    ...(history.undo.enabled && { undo: history.undo.groupId }),
    ...(history.redo.enabled && { redo: history.redo.groupId }),
  };
}

type Binding = {
  window: EditorWindow;
  target: Target;
  token: string;
  actions: Actions;
  next?: Actions;
  active: boolean;
  error?: string;
  last?: { status: string; direction: Direction; error?: string; pendingId?: string;
    components?: string[]; nativeModelVerified?: boolean; failurePhase?: string; failureComponent?: string;
    nativeTimeout?: NativeMemoryTimeout["diagnostic"] };
  timer?: ReturnType<typeof setTimeout>;
  native?: Promise<void>;
  move?: Promise<void>;
};

/** Forward the original Data frame's keyboard events into the guarded MCP Data journal. */
export class LiveDataShortcuts {
  private binding?: Binding;
  private opening?: Promise<Binding>;
  private closed = false;

  constructor(private readonly root: string, private readonly data: DataHistory,
    private readonly desktop: MemoryDesktop = new WindowsMemoryDesktop()) {}

  async configure(input: z.infer<typeof dataShortcutsSchema>) {
    const { action, ...target } = dataShortcutsSchema.parse(input);
    if (this.closed || this.opening) throw Error("LIVE_DATA_SHORTCUT_SESSION_BUSY");
    if (action === "start") {
      if (this.binding?.active || this.binding?.move || this.binding?.native)
        throw Error("LIVE_DATA_SHORTCUT_SESSION_BUSY");
      const start = this.bind(target);
      this.opening = start;
      try { this.binding = await start; }
      finally { this.opening = undefined; }
      this.schedule(this.binding);
    }
    const binding = this.binding;
    if (!binding) return { status: "inactive" as const };
    const normalize = (file: string) => {
      const abs = path.resolve(this.root, file);
      return process.platform === "win32" ? abs.toLowerCase() : abs;
    };
    if (target.windowId !== binding.target.windowId || normalize(target.archive) !== normalize(binding.target.archive))
      throw Error("LIVE_DATA_SHORTCUT_CONTEXT_CHANGED");
    if (action === "stop") await this.stop(binding);
    return { status: binding.active ? "active" : "inactive", ...binding.target, processId: binding.window.processId,
      ...(binding.active && (binding.move || binding.next) && { processing: true }), ...(binding.last && { last: binding.last }),
      ...(binding.error && { error: binding.error }) };
  }

  private async bind(target: Target): Promise<Binding> {
    const history = await this.data.groupHistory(target);
    const actions = availableActions(history);
    if (!history || (!actions.undo && !actions.redo)) throw Error("LIVE_DATA_SHORTCUT_HISTORY_REQUIRED");
    const window = this.desktop.window ? await this.desktop.window(history.windowId) :
      (await this.desktop.windows()).find(frame => frame.windowId === history.windowId);
    if (!window?.enabled || window.processId !== history.processId || window.processStart !== history.processStart ||
        !window.title.startsWith("Data - ["))
      throw Error("LIVE_DATA_SHORTCUT_CONTEXT_CHANGED");
    const binding = { target: { archive: history.archive, windowId: history.windowId }, window, token: randomUUID(), active: true, actions };
    await this.arm(binding, actions);
    return binding;
  }

  private async arm(binding: Binding, actions: Actions) {
    const value = actions.undo && actions.redo ? "both" : actions.undo ? "undo" : "redo";
    const reply = nativeState.parse(await this.desktop.command(binding.window, nativeOperation, { field: "arm", token: binding.token, value }));
    if (reply.status !== "armed") throw Error("LIVE_DATA_SHORTCUT_ARM_UNCONFIRMED");
    binding.actions = actions;
  }

  private schedule(binding: Binding) {
    if (!binding.active || this.closed) return;
    binding.timer = setTimeout(() => {
      binding.native = this.poll(binding).catch(error => {
        binding.active = false;
        binding.error = String(error);
      }).finally(() => {
        binding.native = undefined;
        this.schedule(binding);
      });
    }, 750);
    binding.timer.unref();
  }

  private async poll(binding: Binding) {
    if (!binding.active) return;
    if (binding.next) {
      const actions = binding.next;
      if (actions.undo || actions.redo) await this.arm(binding, actions);
      else {
        await this.desktop.command(binding.window, nativeOperation, { field: "release", token: binding.token });
        binding.active = false;
      }
      binding.next = undefined;
      return;
    }
    const reply = await this.desktop.command(binding.window, nativeOperation, { field: "poll", token: binding.token })
      .then(value => nativeState.parse(value)).catch(error => {
        if (binding.move && error instanceof Error && error.message === "LIVE_MEMORY_NATIVE_TIMEOUT") return undefined;
        throw error;
      });
    if (!reply) return;
    if (reply.status === "inactive") {
      // The claimed step still owns its verified history ticket. A stalled
      // editor can let the hook expire while MCP is inspecting its catalogs.
      if (!binding.move && !binding.next) binding.active = false;
      return;
    }
    const direction = reply.action;
    if (!direction || !binding.active || binding.move) return;
    const previous = binding.last;
    binding.move = this.move(binding, direction).catch(error => {
      binding.error = String(error);
      if (binding.last === previous) binding.last = { status: "stopped", direction, error: binding.error };
      binding.next = {};
    }).finally(() => { binding.move = undefined; });
  }

  private async move(binding: Binding, direction: Direction) {
    const history = await this.data.groupHistory(binding.target);
    if (!binding.active) return;
    if (history?.status !== "inspected" || !binding.actions[direction] ||
        !history[direction].enabled || history[direction].groupId !== binding.actions[direction])
      throw Error("LIVE_DATA_SHORTCUT_HISTORY_CHANGED");
    const result = await this.data.groupStep(direction, { ...binding.target, historyId: history.historyId });
    if (!result) throw Error("LIVE_DATA_SHORTCUT_HISTORY_CHANGED");
    binding.last = { status: result.status, direction, ...("error" in result && { error: result.error }),
      ...("pendingId" in result && { pendingId: result.pendingId }),
      ...("components" in result && { components: result.components, nativeModelVerified: result.nativeModelVerified }),
      ...("failurePhase" in result && { failurePhase: result.failurePhase, failureComponent: result.failureComponent,
        nativeTimeout: result.nativeTimeout }) };
    binding.next = result.status === (direction === "undo" ? "undone" : "redone") && binding.active
      ? availableActions(await this.data.groupHistory(binding.target)) : {};
  }

  private async stop(binding: Binding) {
    binding.active = false;
    clearTimeout(binding.timer);
    await binding.native;
    await binding.move;
    await this.desktop.command(binding.window, nativeOperation, { field: "release", token: binding.token }).catch(() => undefined);
  }

  async close() {
    this.closed = true;
    const binding = this.binding ?? await this.opening?.catch(() => undefined);
    if (binding) await this.stop(binding);
    await this.desktop.close?.();
  }
}
