import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { documentTargetSchema } from "./documentIdentity.js";
import { seriesSchema } from "./sequenceSteps.js";
import type { EditorLiveWorkspace } from "./workspace.js";
import { result } from "./toolResult.js";

async function memoryAdapter() {
  const base = fileURLToPath(new URL("../../../native/bin/windows-x64/", import.meta.url));
  try {
    const record = JSON.parse(await readFile(path.join(base, "sc2-mcp-live-memory.json"), "utf8"));
    if (record.protocol !== 1 || !/^live-memory\/[a-f0-9]{16}-[a-f0-9]{8}$/.test(record.home))
      throw Error();
    for (const file of ["sc2-mcp-live-data.dll", "sc2-mcp-live-loader.exe"]) {
      const bytes = await readFile(path.join(base, record.home, file));
      if (createHash("sha256").update(bytes).digest("hex") !== record.files[file]) throw Error();
    }
    return { verified: true, build: record.home };
  } catch {
    return { verified: false, action: "npm run live:memory:build" };
  }
}
export function registerSequenceTools(server: McpServer, live: EditorLiveWorkspace) {
  const id = z.strictObject({ planId: z.uuid() });
  const series = live.sequences;
  server.registerTool(
    "live.session.status",
    {
      description:
        "Check the active bridge, visible editor frames and optionally a specific document. Never opens a map.",
      inputSchema: z.strictObject({ target: documentTargetSchema.optional() }),
    },
    async ({ target }) => {
      const memory = await memoryAdapter();
      try {
        const windows = await series.measure("windows", () => live.windows());
        const document = target
          ? await series.measure("document", () => live.document.status(target))
          : undefined;
        return result({
          busy: live.busy,
          memory,
          bridge: true,
          windows,
          document,
          mutation: false,
        });
      } catch (error) {
        return result({ memory, available: false, reason: String(error), mutation: false });
      }
    },
  );
  server.registerTool(
    "live.performance",
    {
      description:
        "Session timings for the last 256 phases in milliseconds. Includes bridge call counts and p95.",
      inputSchema: z.strictObject({}),
    },
    async () => result(series.performance()),
  );
  server.registerTool(
    "live.sequence.plan",
    {
      description:
        "Preflight a guarded sequence on one open archive. Use the main frame plus one Data group and one GUI patch in their module frames, and moves on the active layer. Saving is opt-in.",
      inputSchema: seriesSchema,
    },
    async (args) => result(await series.plan(args)),
  );
  server.registerTool(
    "live.sequence.apply",
    {
      description:
        "Consume a prepared sequence once. Stops at the first unconfirmed result. No automatic rollback or retry.",
      inputSchema: id,
    },
    async ({ planId }) => {
      const value = await series.apply(planId);
      return { ...result(value), isError: !value.ok };
    },
  );
  server.registerTool(
    "live.sequence.status",
    {
      description: "Show progress and journaled readback receipts without editing.",
      inputSchema: id,
    },
    async ({ planId }) => result(await series.status(planId)),
  );
  server.registerTool(
    "live.sequence.recover",
    {
      description:
        "Compare a persisted receipt with the open document after interruption. Read only. Inspect unresolved changes before replanning.",
      inputSchema: documentTargetSchema.extend(id.shape),
    },
    async ({ planId, ...target }) => result(await series.recover(planId, target)),
  );
}
