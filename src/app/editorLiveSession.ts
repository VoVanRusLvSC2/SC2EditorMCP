import { McpServer, type Tool } from "@modelcontextprotocol/server";
import { readFile } from "node:fs/promises";
import { Workspace } from "../core/workspace.js";
import { registerLiveTools } from "../modules/live/tools.js";
import { LiveWorkspace } from "../modules/live/workspace.js";
import { SchemaRegistry } from "../schema/schemaRegistry.js";
import type { ModuleSelection } from "./moduleSelection.js";
import type { Project } from "./project.js";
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
  const live = new LiveWorkspace(workspace);
  let project: Promise<Project> | undefined;
  let full: Promise<McpServer> | undefined;
  const load = () =>
    (project ??= import("./project.js")
      .then(({ createProject }) =>
        createProject(root, { selection, workspace, externalLive: live }),
      )
      .catch((error) => {
        project = undefined;
        throw error;
      }));
  const resolve = async (name: string) => {
    const server = await (full ??= Promise.all([import("./server.js"), load()])
      .then(([m, p]) => m.createProjectServer(p))
      .catch((error) => {
        full = undefined;
        throw error;
      }));
    const handler = projectToolRegistry(server).originals.get(name);
    if (!handler) throw Error("MCP_INDEX_MISMATCH: " + name);
    return handler;
  };
  live.current.refresh.nativeCompiled = async (id) => {
    const p = await load();
    return p.nativeGate.protect(p.nativeEditor).compiledGalaxy(id);
  };
  return {
    workspace,
    server() {
      const server = createToolServer(
        new McpServer({ name: "sc2editor-mcp", title: APP_TITLE, version: APP_VERSION }),
        root,
        selection,
      );
      registerLiveTools(
        server,
        live,
        async (directory, scope) => {
          const [m, p] = await Promise.all([import("./server.js"), load()]);
          return m.liveRuntimeFactory(p)(directory, scope);
        },
        false,
      );
      projectToolRegistry(server).installIndex(
        server,
        { all: listing, workflow: [], hidden: [] },
        resolve,
      );
      return server;
    },
    async close() {
      try {
        await live.close();
      } finally {
        try {
          await (await full)?.close();
        } finally {
          await (await project)?.close();
        }
      }
    },
  };
}
