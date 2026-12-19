import { McpServer, type Tool } from "@modelcontextprotocol/server";
import { readFile } from "node:fs/promises";
import { Workspace } from "../core/workspace.js";
import * as z from "zod/v4";
import { SchemaRegistry } from "../schema/schemaRegistry.js";
import type { ModuleSelection } from "./moduleSelection.js";
import { createToolServer, projectToolRegistry } from "./toolServer.js";
import { APP_TITLE, APP_VERSION } from "./version.js";

/** Only the document providers and command registry are needed for direct
 * Live reads. Retain the same native ownership, workspace and transaction queue
 * if a UI, compiler or authoring call subsequently needs the full project. */
export async function editorLiveSession(root: string, selection: ModuleSelection) {
  const raw = await readFile(new URL("./editor-live-index.json", import.meta.url), "utf8").catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      return undefined;
    },
  );
  if (!raw) return;
  const listing: Tool[] = JSON.parse(raw);
  const workspace = new Workspace(root, await SchemaRegistry.loadBundled());
  await workspace.recover();
  // The build captures the public, static capability response from the eager SDK server.
  // Never cache windows, process state, paths to user documents or adapter availability.
  const capabilities = await readFile(
    new URL("./editor-live-capabilities.json", import.meta.url),
    "utf8",
  ).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return undefined;
  });
  let providers:
    Promise<ReturnType<typeof import("./editorLiveProviders.js").editorLiveProviders>> | undefined;
  async function resolve(name: string) {
    const session = await (providers ??= import("./editorLiveProviders.js")
      .then((m) => m.editorLiveProviders(workspace, selection))
      .catch((error) => {
        providers = undefined;
        throw error;
      }));
    return session.resolve(name);
  }
  return {
    workspace,
    server() {
      const server = createToolServer(
        new McpServer({ name: "sc2editor-mcp", title: APP_TITLE, version: APP_VERSION }),
        root,
        selection,
      );
      if (capabilities)
        server.registerTool("live.capabilities", { inputSchema: z.strictObject({}) }, async () => ({
          content: [{ type: "text" as const, text: capabilities }],
        }));
      projectToolRegistry(server).installIndex(
        server,
        { all: listing, workflow: [], hidden: [] },
        resolve,
      );
      return server;
    },
    async close() {
      await (await providers)?.close();
    },
  };
}
