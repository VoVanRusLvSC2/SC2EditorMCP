import { randomUUID, createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import * as z from "zod/v4";
import { liveCounters } from "../../core/livePerformance.js";
import { withEditorSeries } from "./editorLease.js";
import {
  UnconfirmedMove,
  checkState,
  executeStep,
  prepare,
  seriesSchema,
  type Providers,
  type Series,
  type State,
} from "./sequenceSteps.js";
import { documentTargetSchema } from "./documentIdentity.js";

type Plan = Awaited<ReturnType<typeof prepare>> & { state: State; expires: number; save: boolean };
type Target = z.output<typeof documentTargetSchema>;
const idSchema = z.uuid();
const recordSchema = z.object({
  planId: idSchema,
  identity: z.string(),
  sha256: z.string(),
  processId: z.number(),
  processStart: z.string(),
  status: z.enum(["running", "applied", "stopped", "unknown"]),
  completed: z.number(),
  total: z.number(),
  saved: z.boolean(),
  phase: z.string(),
  reason: z.string().optional(),
  providerReason: z.string().optional(),
  savedSha256: z.string().optional(),
  receipts: z
    .array(
      z.object({
        kind: z.string(),
        status: z.string(),
        ms: z.number(),
        objectKey: z.string().optional(),
        patchId: z.string().optional(),
        groupId: z.string().optional(),
      }),
    )
    .max(50),
});
type RecordState = z.output<typeof recordSchema>;
const identity = (s: Target) =>
  createHash("sha256")
    .update(JSON.stringify([s.archive, s.windowId]))
    .digest("hex");
const directory = () => path.join(os.tmpdir(), "SC2EditorToolkit-live-memory", "series");
const file = (id: string) => path.join(directory(), idSchema.parse(id) + ".json");
async function persist(record: RecordState) {
  await fs.mkdir(directory(), { recursive: true });
  const tmp = file(record.planId) + "." + randomUUID();
  await fs.writeFile(tmp, JSON.stringify(record), { flag: "wx", flush: true });
  await fs.rename(tmp, file(record.planId));
}
function report(r: RecordState) {
  const { identity: _identity, ...rest } = r;
  return {
    ...rest,
    ok: r.status === "applied",
    retryMutation: false,
    unifiedUndo: false,
    recovery:
      r.status === "applied"
        ? undefined
        : "Inspect document and provider history. Never replay a submitted plan.",
  };
}
export class EditSeries {
  private readonly plans = new Map<string, Plan>();
  private active?: Promise<unknown>;
  private running?: RecordState;
  private readonly measurements: Array<{
    phase: string;
    ms: number;
    calls: number;
    bridgeMs: number;
    failed: boolean;
  }> = [];
  constructor(
    private readonly p: Providers,
    private readonly blocked: () => boolean,
    private readonly enter: <T>(fn: () => Promise<T>) => Promise<T>,
  ) {}
  get busy() {
    return !!this.active;
  }
  async close() {
    await this.active?.catch(() => {});
    this.plans.clear();
  }
  private async exclusive<T>(fn: () => Promise<T>) {
    if (this.active || this.blocked()) throw Error("LIVE_SEQUENCE_BUSY");
    const task = Promise.resolve()
      .then(() => this.enter(fn))
      .finally(() => {
        this.active = undefined;
        this.running = undefined;
      });
    this.active = task;
    return task;
  }
  async measure<T>(phase: string, fn: () => Promise<T>) {
    const before = performance.now(),
      metrics = liveCounters(),
      calls = metrics?.bridgeCalls ?? 0,
      bridge = metrics?.bridgeMs ?? 0;
    let failed = true;
    try {
      const value = await fn();
      failed = false;
      return value;
    } finally {
      this.measurements.push({
        phase,
        ms: performance.now() - before,
        calls: (metrics?.bridgeCalls ?? 0) - calls,
        bridgeMs: (metrics?.bridgeMs ?? 0) - bridge,
        failed,
      });
      if (this.measurements.length > 256) this.measurements.shift();
    }
  }
  performance() {
    return {
      scope: "current_session",
      phases: [...new Set(this.measurements.map((x) => x.phase))].map((phase) => {
        const rows = this.measurements.filter((x) => x.phase === phase).sort((a, b) => a.ms - b.ms);
        return {
          phase,
          samples: rows.length,
          p50: rows[Math.ceil(rows.length * 0.5) - 1].ms,
          p95: rows[Math.ceil(rows.length * 0.95) - 1].ms,
          bridgeCalls: rows.reduce((n, x) => n + x.calls, 0),
          bridgeMs: rows.reduce((n, x) => n + x.bridgeMs, 0),
          errors: rows.filter((x) => x.failed).length,
        };
      }),
    };
  }
  private read(target: Target, previous?: State, dirty = false, phase = "document") {
    return this.measure(phase, async () => {
      const state = await this.p.document.status(target);
      checkState(state, previous, dirty);
      return state;
    });
  }
  plan(input: z.input<typeof seriesSchema>) {
    const a = seriesSchema.parse(input);
    if (Buffer.byteLength(JSON.stringify(a)) > 1024 * 1024) throw Error("LIVE_SEQUENCE_SIZE_LIMIT");
    return this.exclusive(() => this.preparePlan(a));
  }
  private async preparePlan(a: Series) {
    const target = { archive: a.archive, windowId: a.windowId };
    const state = await this.read(target);
    return withEditorSeries(state, async () => {
      await this.read(target, state, true);
      const steps = await this.measure("prepare", () => prepare(this.p, state, a.operations));
      await this.read(target, state, true);
      const planId = randomUUID(),
        expires = Date.now() + 90000;
      for (const [id, plan] of this.plans) if (plan.expires <= Date.now()) this.plans.delete(id);
      if (this.plans.size >= 16) this.plans.delete(this.plans.keys().next().value!);
      this.plans.set(planId, { ...steps, state, expires, save: a.save });
      return {
        planId,
        status: "prepared",
        expires,
        save: a.save,
        sha256: state.sha256,
        documentDirty: state.documentDirty,
        localeRisk: state.localeRisk,
        operations: steps.steps.map((x) => x.kind),
        mutation: false,
      };
    });
  }
  async status(id: string) {
    idSchema.parse(id);
    if (this.running?.planId === id) return structuredClone(report(this.running));
    const plan = this.plans.get(id);
    if (plan)
      return {
        planId: id,
        status: plan.expires > Date.now() ? "prepared" : "expired",
        total: plan.steps.length,
        completed: 0,
      };
    const record = await this.load(id);
    if (record.status === "running")
      return { ...report(record), status: "unconfirmed", retryMutation: false };
    return report(record);
  }
  private async load(id: string) {
    const stat = await fs.lstat(file(id));
    if (!stat.isFile() || stat.size > 65536) throw Error("LIVE_SEQUENCE_RECEIPT_INVALID");
    const record = recordSchema.parse(JSON.parse(await fs.readFile(file(id), "utf8")));
    if (record.planId !== id) throw Error("LIVE_SEQUENCE_RECEIPT_INVALID");
    return record;
  }
  recover(id: string, target: Target) {
    return this.exclusive(async () => {
      const record = await this.load(id);
      const state = await this.p.document.status(documentTargetSchema.parse(target));
      if (
        identity(state) !== record.identity ||
        state.processId !== record.processId ||
        state.processStart !== record.processStart
      )
        throw Error("LIVE_SEQUENCE_DOCUMENT_CHANGED");
      return {
        ...report(record),
        status: record.status === "running" ? "unconfirmed" : record.status,
        mutation: false,
        archiveMatches: state.sha256 === (record.savedSha256 ?? record.sha256),
        documentDirty: state.documentDirty,
        pendingInput: state.pendingInput,
        dialogPresent: state.dialogPresent,
        stateComplete: state.stateComplete,
        pendingXmlBuffers: state.pendingXmlBuffers,
      };
    });
  }
  apply(id: string) {
    return this.exclusive(async () => {
      const plan = this.plans.get(idSchema.parse(id));
      this.plans.delete(id);
      if (!plan || plan.expires <= Date.now()) throw Error("LIVE_SEQUENCE_EXPIRED_OR_CONSUMED");
      return withEditorSeries(plan.state, () => this.execute(id, plan));
    });
  }
  private async execute(planId: string, plan: Plan) {
    const { state, steps } = plan;
    const { archive, windowId, sha256, processId, processStart } = state;
    const target = { archive, windowId };
    const r: RecordState = {
      planId,
      identity: identity(target),
      sha256,
      processId,
      processStart,
      status: "running",
      completed: 0,
      total: steps.length,
      saved: false,
      phase: "guard",
      receipts: [],
    };
    this.running = r;
    let inflight = false;
    try {
      let sceneHash = plan.sceneHash;
      const cursor = { remaining: steps.filter((step) => step.kind === "move").length };
      for (const op of steps) {
        r.phase = "guard";
        await this.read(target, state, !r.completed);
        r.phase = op.kind;
        await persist(r);
        const start = performance.now();
        inflight = true;
        const result = await this.measure(op.kind, () =>
          executeStep(this.p, target, op, sha256, sceneHash, cursor),
        );
        sceneHash = result.sceneHash;
        r.receipts.push({ ...result, kind: op.kind, ms: performance.now() - start });
        if (!["applied", "unchanged", "already_current"].includes(result.status))
          throw Error("LIVE_SEQUENCE_READBACK_REQUIRED");
        inflight = false;
        r.completed++;
      }
      r.phase = "verify";
      const final = await this.read(target, state, false, "verify");
      if (plan.save && final.documentDirty) {
        r.phase = "save";
        await persist(r);
        inflight = true;
        const saved = await this.measure("save", () =>
          this.p.document.save({ ...target, expectedSha256: sha256 }),
        );
        if (saved.status !== "saved" || !("sha256" in saved))
          throw Error("LIVE_SEQUENCE_SAVE_UNCONFIRMED");
        r.saved = true;
        r.savedSha256 = saved.sha256;
        inflight = false;
      }
      r.status = "applied";
      r.phase = "complete";
    } catch (error) {
      if (error instanceof UnconfirmedMove) r.providerReason = error.providerReason;
      r.status = inflight ? "unknown" : "stopped";
      r.reason = String(error).match(/LIVE_[A-Z0-9_]+/)?.[0] ?? "LIVE_SEQUENCE_INTERRUPTED";
    }
    await persist(r);
    return report(r);
  }
}
