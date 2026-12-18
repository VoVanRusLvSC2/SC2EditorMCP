import { AsyncLocalStorage } from "node:async_hooks";
import { withLiveCounters, type LiveCounters } from "../core/livePerformance.js";
import { performance } from "node:perf_hooks";

export type ToolCallback = (args: unknown, context: unknown) => unknown | Promise<unknown>;
export interface InvocationSpan {
  spanId: string;
  parentSpanId?: string;
  live?: LiveCounters;
  origin: "direct" | "internal";
}

export interface InvocationRecorder {
  record(
    tool: string,
    args: unknown,
    result: unknown,
    durationMs: number,
    span?: InvocationSpan,
  ): void;
  flush?(): Promise<void>;
}

/** Both MCP and batch invocations pass through this boundary after schema parsing. */
export class ToolExecutor {
  private readonly spans = new AsyncLocalStorage<InvocationSpan>();
  private readonly running = new Set<Promise<unknown>>();
  private sequence = 0;

  constructor(private readonly telemetry: InvocationRecorder) {}

  async drain() {
    // An active invocation can still start nested work while shutdown waits.
    // Drain to a fixed point before flushing its final telemetry records.
    while (this.running.size) await Promise.allSettled([...this.running]);
    await this.telemetry.flush?.();
  }

  async invoke(
    name: string,
    callback: ToolCallback,
    args: unknown,
    context: unknown,
    origin: InvocationSpan["origin"],
  ): Promise<unknown> {
    const parent = this.spans.getStore();
    const span: InvocationSpan = {
      spanId: String(++this.sequence),
      origin,
      ...(parent ? { parentSpanId: parent.spanId } : {}),
    };
    const run = async () => {
      const start = performance.now();
      try {
        const result = await callback(args, context);
        this.telemetry.record(name, args, result, performance.now() - start, span);
        return result;
      } catch (error) {
        this.telemetry.record(
          name,
          args,
          {
            isError: true,
            content: [
              { type: "text", text: error instanceof Error ? error.message : String(error) },
            ],
          },
          performance.now() - start,
          span,
        );
        throw error;
      }
    };
    const task = this.spans.run(span, () =>
      name.startsWith("live.") ? withLiveCounters(span, run) : run(),
    );
    this.running.add(task);
    try {
      return await task;
    } finally {
      this.running.delete(task);
    }
  }
}
