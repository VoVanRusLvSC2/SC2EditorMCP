import { createHash } from "node:crypto";
import { Worker } from "node:worker_threads";
import type { CatalogInput } from "./encounterCatalog.js";

type Result = Record<string, unknown>;
// Serial requests share one immutable revision. Bound live data and release idle workers.
export class CatalogSession {
  private worker?: Worker;
  private revision?: string;
  private idle?: NodeJS.Timeout;
  private tail: Promise<void> = Promise.resolve();
  private pending = 0;
  private closed = false;
  private results = new Map<string, Result>();
  request(revision: string, input: CatalogInput): Promise<Result> {
    if (this.closed) return Promise.resolve({ state: "closed" });
    if (this.pending >= 4) return Promise.resolve({ state: "busy" });
    this.pending++;
    const next = this.tail.then(() => this.execute(revision, input)).finally(() => this.pending--);
    this.tail = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }
  private async release() {
    clearTimeout(this.idle);
    const worker = this.worker;
    this.worker = undefined;
    this.revision = undefined;
    this.results.clear();
    if (worker) await worker.terminate();
  }
  async close() {
    this.closed = true;
    await this.tail;
    await this.release();
  }
  private async execute(revision: string, input: CatalogInput): Promise<Result> {
    if (this.closed) return { state: "closed" };
    clearTimeout(this.idle);
    const { documents, ...query } = input;
    const key = JSON.stringify([
      query.mode,
      query.domain,
      query.id,
      query.owner,
      query.locale,
      // Localized names affect the card, never XML parsing or graph edges.
      query.strings ? createHash("sha256").update(query.strings).digest("hex") : null,
      query.complete,
    ]);
    if (this.revision !== revision) await this.release();
    try {
      const prior = this.results.get(key);
      if (prior)
        return {
          ...structuredClone(prior),
          cache: "result",
          timing: { parseMs: 0, graphMs: 0, queryMs: 0 },
        };
      const cold = !this.worker;
      const worker = (this.worker ??= new Worker(new URL("./encounterWorker.js", import.meta.url), {
        resourceLimits: { maxOldGenerationSizeMb: 1536 },
      }));
      if (cold) {
        worker.on("error", () => {
          if (this.worker === worker) void this.release();
        });
        worker.once("exit", () => {
          if (this.worker === worker) void this.release();
        });
      }
      worker.ref();
      this.revision = revision;
      const response = await new Promise<Result>((resolve) => {
        function finish(result: Result) {
          clearTimeout(timer);
          worker.off("error", failed);
          worker.off("exit", exited);
          worker.off("message", finish);
          resolve(result);
        }
        const failed = () => finish({ state: "worker_error" });
        const exited = () => finish({ state: "worker_exit" });
        const timer = setTimeout(() => finish({ state: "timeout" }), 45000);
        worker.once("error", failed);
        worker.once("exit", exited);
        worker.once("message", finish);
        worker.postMessage(cold ? { ...query, documents } : query);
      });
      if (response.state === "ready") {
        if (this.results.size >= 16) this.results.delete(this.results.keys().next().value!);
        this.results.set(key, structuredClone(response));
      } else if (response.state !== "not_in_catalog" && response.state !== "output_limit")
        await this.release();
      return { ...response, cache: cold ? "cold" : "catalog" };
    } catch {
      await this.release();
      return { state: "worker_error" };
    } finally {
      if (this.worker) {
        this.worker.unref();
        this.idle = setTimeout(() => {
          void this.release();
        }, 60_000);
        this.idle.unref();
      }
    }
  }
}
