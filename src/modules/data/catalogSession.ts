import { createHash } from "node:crypto";
import { PlanStore } from "../../core/planStore.js";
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
  private readonly results = new PlanStore<Result>(16, 8 * 1024 * 1024, "CATALOG_RESULT_TOO_LARGE");
  private readonly inFlight = new Map<string, Promise<Result>>();
  private key(input: CatalogInput) {
    const { mode, domain, id, owner, locale, strings, complete } = input;
    const query = { mode, domain, id, owner, locale, strings, complete };
    return createHash("sha256").update(JSON.stringify(query)).digest("hex");
  }
  request(revision: string, input: CatalogInput): Promise<Result> {
    if (this.closed) return Promise.resolve({ state: "closed" });
    const token = JSON.stringify([revision, this.key(input)]);
    const shared = this.inFlight.get(token);
    if (shared) return shared.then((value) => structuredClone(value));
    if (this.pending >= 4) return Promise.resolve({ state: "busy" });
    this.pending++;
    const next = this.tail
      .then(() => this.execute(revision, input))
      .finally(() => {
        this.inFlight.delete(token);
        this.pending--;
      });
    this.inFlight.set(token, next);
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
    const key = this.key(input);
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
        try {
          this.results.set(key, structuredClone(response));
        } catch (error) {
          if (!(error instanceof Error && error.message === "CATALOG_RESULT_TOO_LARGE"))
            throw error;
        }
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
