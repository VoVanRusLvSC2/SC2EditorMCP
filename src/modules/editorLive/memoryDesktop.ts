import type { MemoryCommand } from "./memoryCommand.js";
// Send one native request at a time over the Windows bridge. A lost or ambiguous response
// makes the transport stop accepting new requests.

import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { WindowsLiveDesktop, editorWindowSchema, type EditorWindow } from "./desktop.js";
import * as z from "zod/v4";
import { existsSync } from "node:fs";
import { liveCounters, timeBridge } from "../../core/livePerformance.js";
import type { DocumentIdentityReader } from "./documentIdentity.js";
import { readTriggerTreePages } from "./triggerTreePages.js";

export interface MemoryDesktop extends DocumentIdentityReader, MemoryCommand {
  close?(): Promise<void>;
  windows(): Promise<EditorWindow[]>;
  window?(windowId: string): Promise<EditorWindow | undefined>;
  triggerTree?(window: EditorWindow, id: number): ReturnType<typeof readTriggerTreePages>;
  temporaryDirectory?(window: EditorWindow): Promise<string>;
  componentDirectory?(window: EditorWindow): Promise<string>;
  documentState?(window: EditorWindow): Promise<unknown>;
  refreshDocumentModule?(window: EditorWindow): Promise<boolean>;
}

/** Carries the operation, field and last native state when a live Editor request times out. */
export class NativeMemoryTimeout extends Error {
  constructor(readonly operation: number, readonly field: string, readonly nativeState: number) {
    super("LIVE_MEMORY_NATIVE_TIMEOUT");
  }
  get diagnostic() {
    return { operation: this.operation, ...(this.field && { field: this.field }), nativeState: this.nativeState };
  }
}

/** Explicit opt-in to our visible Data adapter; never the hidden test bridge. */
export class WindowsMemoryDesktop extends WindowsLiveDesktop implements MemoryDesktop {
  private child?: ChildProcessWithoutNullStreams;
  private exited?: Promise<void>;
  private pending?: {
    resolve(value: unknown): void;
    reject(error: Error): void;
    timer: NodeJS.Timeout;
    nullable: boolean;
    command?: { operation: number; field: string };
  };
  private uncertain = false;
  private buffer = "";

  private start() {
    if (process.platform !== "win32") throw Error("LIVE_WINDOWS_REQUIRED");
    if (!existsSync(this.executable)) throw Error("LIVE_BRIDGE_NOT_BUILT: npm run live:build");
    if (this.child) return;
    const child = spawn(this.executable, ["memory-stdio"], { windowsHide: true, stdio: "pipe" });
    this.child = child;
    this.exited = new Promise((resolve) =>
      child.once("close", () => {
        this.uncertain = true;
        if (this.pending) {
          clearTimeout(this.pending.timer);
          this.pending.reject(Error("LIVE_MEMORY_BRIDGE_EXITED"));
          this.pending = undefined;
        }
        resolve();
      }),
    );
    child.on("error", (error) => {
      this.uncertain = true;
      if (this.pending) clearTimeout(this.pending.timer);
      this.pending?.reject(error);
    });
    child.stdin.on("error", (error) => {
      this.uncertain = true;
      if (this.pending) clearTimeout(this.pending.timer);
      this.pending?.reject(error);
    });
    child.stderr.on("data", () => {});
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (part: string) => {
      this.buffer += part;
      if (this.buffer.length > 256 * 1024) {
        this.uncertain = true;
        if (this.pending) clearTimeout(this.pending.timer);
        this.pending?.reject(Error("LIVE_MEMORY_RESPONSE_BOUND"));
        return;
      }
      let end;
      while ((end = this.buffer.indexOf("\n")) >= 0) {
        const line = this.buffer.slice(0, end);
        this.buffer = this.buffer.slice(end + 1);
        const pending = this.pending;
        this.pending = undefined;
        if (!pending) {
          this.uncertain = true;
          continue;
        }
        clearTimeout(pending.timer);
        try {
          const result = JSON.parse(line);
          if (result === null ? !pending.nullable : typeof result !== "object")
            throw Error("LIVE_MEMORY_RESPONSE_INVALID");
          if (result?.error === "LIVE_MEMORY_NATIVE_TIMEOUT" && pending.command && Number.isInteger(result.nativeState))
            pending.reject(new NativeMemoryTimeout(pending.command.operation, pending.command.field, result.nativeState));
          else if (result?.error) pending.reject(Error(String(result.error)));
          else pending.resolve(result);
        } catch (error) {
          this.uncertain = true;
          pending.reject(error instanceof Error ? error : Error(String(error)));
        }
      }
    });
  }

  private tail = Promise.resolve();
  private closing = false;
  private request(args: string[]): Promise<unknown> {
    if (this.closing) return Promise.reject(Error("LIVE_MEMORY_BRIDGE_CLOSED"));
    const next = this.tail.then(() =>
      timeBridge(() => this.dispatchRequest(args), args[0] === "memory-command" ? args[5] : args[0]),
    );
    // A protocol failure poisons dispatchRequest. Queued work must never reconnect or replay.
    this.tail = next.then(() => undefined, () => undefined);
    return next;
  }

  private dispatchRequest(args: string[]): Promise<unknown> {
    if (this.uncertain || this.pending)
      return Promise.reject(Error("LIVE_MEMORY_BRIDGE_UNCERTAIN_OR_BUSY"));
    this.start();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.uncertain = true;
        reject(Error("LIVE_MEMORY_BRIDGE_TIMEOUT_UNCERTAIN"));
      }, 45000);
      this.pending = { resolve, reject, timer, nullable: args[0] === "window",
        ...(args[0] === "memory-command" && { command: { operation: Number(args[5]), field: args[7] } }),
        ...(args[0] === "open" && { command: { operation: 108, field: "archive_open" } }) };
      this.child!.stdin.write(JSON.stringify(args) + "\n", (error) => {
        if (error) {
          this.uncertain = true;
          clearTimeout(timer);
          reject(error);
        }
      });
    });
  }

  override async windows() {
    return z
      .array(editorWindowSchema)
      .max(32)
      .parse(await this.request(["list"]));
  }
  async window(windowId: string) {
    if (!/^\d+$/.test(windowId)) throw Error("LIVE_WINDOW_ID_INVALID");
    const value = await this.request(["window", windowId]);
    return value == null ? undefined : editorWindowSchema.parse(value);
  }

  triggerTree(window: EditorWindow, id: number) {
    return readTriggerTreePages(this, window, id);
  }
  override async present(window: EditorWindow, archive: string) {
    try {
      return await this.request([
        "open",
        window.windowId,
        String(window.processId),
        window.processStart,
        window.title,
        archive,
      ]);
    } catch (error) {
      // Older bridges reject this request before dispatch. All other errors
      // retain the one-shot recovery marker.
      if (error instanceof Error && error.message === "LIVE_MEMORY_REQUEST_INVALID")
        return super.present(window, archive);
      throw error;
    }
  }
  documentIdentity(window: EditorWindow, archive: string) {
    return this.request([
      "archive-owner",
      window.windowId,
      String(window.processId),
      window.processStart,
      window.title,
      archive,
    ]);
  }
  // Operation 64 returns two user-profile roots. Never cache document or window state.
  private roots?: {pid:number; start:string; temporaryDirectory?:string; componentDirectory?:string};
  private async transferRoot(window:EditorWindow, field:"temporaryDirectory"|"componentDirectory") {
    if(this.uncertain || this.pending) throw Error("LIVE_MEMORY_BRIDGE_UNCERTAIN_OR_BUSY");
    const previous=this.roots;
    if(previous?.pid===window.processId && previous.start===window.processStart && previous[field]){
      const metrics=liveCounters();
      if(metrics)metrics.directoryHits++;
      return previous[field]!;
    }
    this.roots=undefined;
    const directory=z.string().min(1).max(259).optional();
    const result=z.object({temporaryDirectory:directory,componentDirectory:directory}).parse(await this.command(window,64));
    const value=result[field];
    if(!value)throw Error("LIVE_TRANSFER_TEMP_ROOT_INVALID");
    this.roots={pid:window.processId,start:window.processStart,...result};
    return value;
  }
  temporaryDirectory(window: EditorWindow) {
    return this.transferRoot(window,"temporaryDirectory");
  }
  componentDirectory(window: EditorWindow) {
    return this.transferRoot(window,"componentDirectory");
  }
  documentState(window: EditorWindow) {
    return this.command(window, 25);
  }
  async refreshDocumentModule(window: EditorWindow) {
    return z.object({ activated: z.boolean() }).parse(await this.command(window, 109, { field: "state" })).activated;
  }
  async close() {
    this.closing = true;
    await this.tail;
    this.roots=undefined;
    this.child?.stdin.end();
    await this.exited;
  }
  command(
    window: EditorWindow,
    operation: number,
    args: {
      unit?: string;
      field?: string;
      expected?: string;
      value?: string;
      token?: string;
      payload?: string;
    } = {},
  ) {
    return this.request([
      "memory-command",
      window.windowId,
      String(window.processId),
      window.processStart,
      window.title,
      String(operation),
      args.unit ?? "",
      args.field ?? "",
      args.expected ?? "",
      args.value ?? "",
      args.token ?? "",
      ...(args.payload === undefined ? [] : [args.payload]),
    ]);
  }
}
