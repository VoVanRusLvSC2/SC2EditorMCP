import type { McpServer } from "@modelcontextprotocol/server";
import { readFile } from "node:fs/promises";
import { SchemaRegistry } from "../schema/schemaRegistry.js";
import { Workspace } from "../core/workspace.js";
import type { ModuleSelection } from "./moduleSelection.js";
import type { Project } from "./project.js";
import { ResourceScope } from "../core/resourceScope.js";
import { registerHistory, registerProjectCore } from "./projectCore.js";
import { createToolServer, projectToolRegistry } from "./toolServer.js";
import { McpServer as Server } from "@modelcontextprotocol/server";
import { APP_TITLE, APP_VERSION } from "./version.js";
import { focusedData } from "./focusedData.js";

export async function indexedSession(root: string, selection: ModuleSelection) {
  const file = new URL("./tool-index.json", import.meta.url);
  const raw = await readFile(file, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
  if (!raw) return;
  const manifest = JSON.parse(raw);
  const schema = await SchemaRegistry.loadBundled();
  const workspace = new Workspace(root, schema);
  await workspace.recover();
  const scope = new ResourceScope();
  let project: Promise<Project> | undefined;
  const load = () =>
    (project ??= import("./project.js")
      .then(({ createProject }) =>
        createProject(root, { selection, workspace, catalog: data.services }),
      )
      .catch((error) => {
        project = undefined;
        throw error;
      }));
  const data = focusedData(workspace, scope, load);
  let full: Promise<McpServer> | undefined;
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
  return {
    workspace,
    server() {
      const server = createToolServer(
        new Server({ name: "sc2editor-mcp", title: APP_TITLE, version: APP_VERSION }),
        root,
        selection,
        true,
        true,
      );
      data.register(server);
      registerHistory(server, { workspace });
      registerProjectCore(server, { workspace, selection }, load, () => [
        ...data.services.data.extraRoots,
      ]);
      projectToolRegistry(server).installIndex(server, manifest, resolve);
      return server;
    },
    async close() {
      try {
        await (await full)?.close();
      } finally {
        try {
          await (await project)?.close();
        } finally {
          await scope.close();
        }
      }
    },
  };
}
