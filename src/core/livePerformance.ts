import { AsyncLocalStorage } from "node:async_hooks";
import { performance } from "node:perf_hooks";

// Bounded, per-invocation counters. Never store titles, arguments, XML or row contents.
export interface LiveCounters {
  bridgeCalls: number;
  bridgeErrors: number;
  bridgeMs: number;
  directoryHits: number;
  operations: Record<string, { calls: number; errors: number; ms: number }>;
  treePages: number;
  treeItems: number;
  inlineBytes: number;
  fileBytes: number;
  catalogHits: number;
  catalogMisses: number;
  parseMs: number;
  ownerIndexHits: number;
  ownerFilesRead: number;
  ownerLookupMs: number;
}
const current = new AsyncLocalStorage<LiveCounters>();
export const liveCounters = () => current.getStore();

export function withLiveCounters<T>(span: { live?: LiveCounters }, run: () => T): T {
  const metrics = {
    bridgeCalls: 0,
    bridgeErrors: 0,
    bridgeMs: 0,
    directoryHits: 0,
    operations: {},
    treePages: 0,
    treeItems: 0,
    inlineBytes: 0,
    fileBytes: 0,
    catalogHits: 0,
    catalogMisses: 0,
    parseMs: 0,
    ownerIndexHits: 0,
    ownerFilesRead: 0,
    ownerLookupMs: 0,
  };
  span.live = metrics;
  return current.run(metrics, run);
}

export async function timeBridge<T>(request: () => Promise<T>, operation = "other"): Promise<T> {
  const metrics = current.getStore();
  if (!metrics) return request();
  const start = performance.now();
  metrics.bridgeCalls++;
  const key = /^(?:list|window|open|archive-owner|[0-9]{1,3})$/.test(operation)
    ? operation
    : "other";
  const item = (metrics.operations[key] ??= { calls: 0, errors: 0, ms: 0 });
  item.calls++;
  try {
    return await request();
  } catch (error) {
    item.errors++;
    metrics.bridgeErrors++;
    throw error;
  } finally {
    const elapsed = performance.now() - start;
    item.ms += elapsed;
    metrics.bridgeMs += elapsed;
  }
}
