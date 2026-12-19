import type { McpServer, Tool, CallToolResult } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import type { BatchTool } from "./mcpBatch.js";
import { ToolExecutor, type ToolCallback } from "./toolExecutor.js";
import { ToolVisibilityPolicy } from "./toolPolicy.js";

type Registered = ReturnType<McpServer["registerTool"]>;
interface ToolConfiguration {
  description?: string;
  inputSchema?: unknown;
}
export interface Original {
  schema: BatchTool["schema"];
  callback: ToolCallback;
}
interface ToolEntry {
  description: string;
  registered: Pick<Registered, "enabled" | "enable">;
}

/** SDK typing is isolated here; callers retain the SDK's generic registerTool API. */
export class ToolRegistry {
  readonly originals = new Map<string, Original>();
  readonly batchTools = new Map<string, BatchTool>();
  private readonly entries = new Map<string, ToolEntry>();

  constructor(
    private readonly executor: ToolExecutor,
    readonly policy: ToolVisibilityPolicy,
    readonly deferHidden = false,
  ) {}

  bind(server: McpServer): McpServer {
    const register = server.registerTool.bind(server) as unknown as (
      name: string,
      config: ToolConfiguration,
      callback: ToolCallback,
    ) => Registered;
    const registerTool = (name: string, config: ToolConfiguration, callback: ToolCallback) => {
      const attach = () =>
        register(name, config, (args, context) =>
          this.executor.invoke(name, callback, args, context, "direct"),
        );
      const visible = this.policy.visible(name);
      let active = this.deferHidden && !visible ? undefined : attach();
      const registered = active ?? {
        get enabled() {
          return !!active?.enabled;
        },
        enable: () => {
          active ??= attach();
          return active.enable();
        },
      };
      this.entries.set(name, { description: config.description ?? "", registered });
      const schema =
        config.inputSchema && typeof (config.inputSchema as z.ZodType).parse === "function"
          ? (config.inputSchema as z.ZodType)
          : z.object((config.inputSchema ?? {}) as z.ZodRawShape).strict();
      this.originals.set(name, { callback, schema });
      this.batchTools.set(name, {
        schema,
        invoke: (args, context) => this.executor.invoke(name, callback, args, context, "internal"),
      });
      if (!visible) active?.disable();
      return registered;
    };
    // Keep SDK instance/private-field receivers intact without changing its methods.
    let closing: Promise<void> | undefined;
    const close = () =>
      (closing ??= (async () => {
        try {
          await server.close();
        } finally {
          await this.executor.drain();
        }
      })());
    return new Proxy(server, {
      get(target, key) {
        if (key === "registerTool") return registerTool;
        if (key === "close") return close;
        const value = Reflect.get(target, key, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  }

  installIndex(
    server: McpServer,
    manifest: { all: Tool[]; workflow: Tool[]; hidden: string[] },
    resolve: (name: string) => Promise<Original>,
  ) {
    const workflow = this.policy.selection.profile === "workflow";
    const listing = workflow
      ? [...manifest.workflow, ...manifest.all.filter((t) => manifest.hidden.includes(t.name))]
      : manifest.all;
    for (const { name, description } of listing) {
      if (this.batchTools.has(name)) continue;
      let original: Original | undefined;
      const prepare = async () => {
        original ??= await resolve(name);
      };
      const requireOriginal = () => {
        if (!original) throw Error("MCP_HANDLER_NOT_READY: " + name);
        return original;
      };
      server.registerTool(
        name,
        { description, inputSchema: z.looseObject({}) },
        async (args, context) => {
          await prepare();
          const target = requireOriginal();
          return (await target.callback(target.schema.parse(args), context)) as CallToolResult;
        },
      );
      this.batchTools.set(name, {
        prepare,
        schema: { parse: (value) => requireOriginal().schema.parse(value) },
        invoke: (args, context) =>
          this.executor.invoke(name, requireOriginal().callback, args, context, "internal"),
      });
    }
    const names = new Set(listing.map((t) => t.name));
    if (names.size !== this.entries.size || [...this.entries.keys()].some((n) => !names.has(n)))
      throw Error("MCP_INDEX_STALE");
    server.server.setRequestHandler("tools/list", () => ({
      tools: listing.filter((t) => this.entries.get(t.name)?.registered.enabled),
    }));
  }
  access(name: string) {
    const entry = this.entries.get(name);
    return !entry ? "unavailable" : entry.registered.enabled ? "direct" : "batch";
  }

  find(query: string, offset: number, limit: number) {
    const search = query.toLowerCase();
    const matches = [...this.entries].filter(([name, entry]) =>
      (name + " " + entry.description).toLowerCase().includes(search),
    );
    matches.sort(
      ([left], [right]) =>
        Number(right.toLowerCase() === search) - Number(left.toLowerCase() === search) ||
        Number(right.toLowerCase().startsWith(search)) -
          Number(left.toLowerCase().startsWith(search)),
    );
    return {
      total: matches.length,
      items: matches.slice(offset, offset + limit).map(([name, entry]) => ({
        name,
        description: entry.description,
        enabled: entry.registered.enabled,
      })),
      nextOffset: offset + limit < matches.length ? offset + limit : null,
    };
  }

  enable(names: string[]) {
    const missing = names.filter((name) => !this.entries.has(name));
    if (missing.length) throw new Error("MCP_TOOL_UNKNOWN: " + missing.join(", "));
    for (const name of names) this.entries.get(name)!.registered.enable();
    return {
      enabled: names,
      profile: this.policy.focused ? this.policy.selection.profile : "unchanged",
    };
  }
}
