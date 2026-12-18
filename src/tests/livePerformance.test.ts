import { sampleRelief } from "../modules/editorLive/terrain.js";
import type { MemoryCommand } from "../modules/editorLive/memoryCommand.js";
import { WindowsMemoryDesktop } from "../modules/editorLive/memoryDesktop.js";
import assert from "node:assert/strict";
import test from "node:test";
import { ToolExecutor, type InvocationSpan } from "../app/toolExecutor.js";
import { timeBridge, liveCounters } from "../core/livePerformance.js";
import { DeclarationCache, snapshotSource } from "../modules/editorLive/dataSnapshot.js";

test("inline XML preserves UTF-8 bytes and invalid replies never open a transfer file", async () => {
  const source = '<Catalog>\r\n<CUnit id="Тест" />\r\n</Catalog>';
  const good = {
    inlineXml: source,
    bytes: Buffer.byteLength(source),
    mapMutation: false,
    bufferModified: true,
  };
  const noFile = async (): Promise<string> => assert.fail("unexpected disk access");
  assert.equal(await snapshotSource(good, noFile), source);
  const long = "x".repeat(24001);
  for (const patch of [
    { bytes: source.length },
    { inlineXml: null },
    { mapMutation: true },
    { inlineXml: long, bytes: long.length },
    { inlineXml: "\0", bytes: 1 },
    { bufferModified: undefined },
  ])
    await assert.rejects(
      snapshotSource({ ...good, ...patch }, noFile),
      /LIVE_DATA_INLINE_SNAPSHOT_INVALID/,
    );
});

test("declarations are immutable, bounded, and invalidated by exact content", () => {
  const cache = new DeclarationCache();
  const xml = (id: number) => '<Catalog><CUnit id="Hero' + id + '"/></Catalog>';
  const first = cache.read(xml(1));
  assert.equal(first[0].attrs.id, "Hero1");
  assert.throws(() => {
    first[0].attrs.id = "mutated";
  }, TypeError);
  assert.equal(cache.read(xml(1)), first);
  assert.notEqual(cache.read(xml(2)), first);
  for (let i = 3; i <= 5; i++) cache.read(xml(i));
  assert.notEqual(cache.read(xml(1)), first);
  assert.throws(() => cache.read("<Catalog>"), /INVALID_CATALOG/);
  const recent = cache.read(xml(1));
  cache.clear();
  assert.notEqual(cache.read(xml(1)), recent);
});

test("direct and nested live calls keep timing and counters local, including failures", async () => {
  const spans = new Map<string, InvocationSpan>();
  const executor = new ToolExecutor({
    record: (name, _args, _result, _ms, span) => {
      spans.set(name, span!);
    },
  });
  const cache = new DeclarationCache();
  const task = async () => {
    cache.read("<Catalog/>");
    cache.read("<Catalog/>");
    return timeBridge(async () => 42);
  };
  await Promise.all([
    executor.invoke("live.a", task, {}, null, "direct"),
    executor.invoke(
      "modkit.batch",
      async () =>
        executor.invoke(
          "live.b",
          async () => {
            await assert.rejects(
              timeBridge(async () => {
                throw Error("fake");
              }),
              /fake/,
            );
            return 0;
          },
          {},
          null,
          "internal",
        ),
      {},
      null,
      "direct",
    ),
  ]);
  assert.equal(spans.get("live.b")?.parentSpanId, spans.get("modkit.batch")?.spanId);
  assert.equal(spans.get("modkit.batch")?.live, undefined);
  assert.equal(spans.get("live.a")?.live?.catalogHits, 1);
  assert.equal(spans.get("live.a")?.live?.catalogMisses, 1);
  assert.equal(spans.get("live.a")?.live?.bridgeCalls, 1);
  assert.equal(spans.get("live.a")?.live?.bridgeErrors, 0);
  assert.equal(spans.get("live.b")?.live?.bridgeErrors, 1);
  assert.equal(spans.get("live.b")?.live?.operations.other.errors, 1);
  assert.equal(liveCounters(), undefined);
});

test("one transfer-root read per process lifetime, without caching document checks", async () => {
  const window = {
    windowId: "2",
    processId: 5,
    processStart: "123",
    title: "A",
    enabled: true,
    acceptsFiles: false,
  };
  const calls: number[] = [];
  class Fake extends WindowsMemoryDesktop {
    override async command(_window: typeof window, op: number) {
      calls.push(op);
      if (op === 64)
        return {
          temporaryDirectory: "root" + _window.processStart,
          componentDirectory: "components",
        };
      return {};
    }
  }
  const desktop = new Fake();
  assert.equal(await desktop.temporaryDirectory(window), "root123");
  assert.equal(await desktop.componentDirectory(window), "components");
  await desktop.documentState(window);
  await desktop.documentState(window);
  assert.equal(await desktop.temporaryDirectory({ ...window, processStart: "456" }), "root456");
  await desktop.close();
  await desktop.componentDirectory(window);
  assert.deepEqual(calls, [64, 25, 25, 64, 64]);
});

test("terrain sampling negotiates a bounded read, matches legacy order and never retries a mixed result", async () => {
  const window = {
    windowId: "2",
    processId: 5,
    processStart: "123",
    title: "A",
    enabled: true,
    acceptsFiles: false,
  };
  const points = Array.from({ length: 16 }, (_, i) => ({ x: i + 0.25, y: i + 0.5 }));
  const sample = (x: number, y: number) => ({ x, y, z: 2 });
  let calls = 0,
    modern = false,
    reverse = false;
  const desktop: MemoryCommand = {
    async command(_window, op, args) {
      calls++;
      assert.equal(op, 95);
      const field = args!.field!,
        unit = args!.unit!;
      assert.ok(field.length < 128);
      if (unit === "@samples") {
        assert.equal(modern, true);
        const samples = field.split(";").map((pair) => {
          const [x, y] = pair.split(",").map(Number);
          return sample(x, y);
        });
        return { samples: reverse ? samples.reverse() : samples, mapMutation: false };
      }
      return {
        hit: true,
        world: sample(+unit.slice(1), +field),
        ...(modern && { sampleBatch: true }),
      };
    },
  };
  const old = await sampleRelief(desktop, window, points);
  assert.equal(calls, 16);
  calls = 0;
  modern = true;
  assert.deepEqual(await sampleRelief(desktop, window, points), old);
  assert.equal(calls, 3);
  calls = 0;
  reverse = true;
  await assert.rejects(sampleRelief(desktop, window, points), /SAMPLE_ORDER_CHANGED/);
  assert.equal(calls, 2);
});
