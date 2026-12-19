import { McpServer } from "@modelcontextprotocol/server";
import type { Workspace } from "../core/workspace.js";
import { registerLiveTools } from "../modules/live/tools.js";
import { LiveWorkspace } from "../modules/live/workspace.js";
import type { ModuleSelection } from "./moduleSelection.js";
import type { Project } from "./project.js";
import { createToolServer, projectToolRegistry } from "./toolServer.js";
import { APP_TITLE, APP_VERSION } from "./version.js";

export function editorLiveProviders(workspace: Workspace, selection: ModuleSelection) {
  const root = workspace.root;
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
  return {
    async resolve(name: string) {
      return projectToolRegistry(server).originals.get(name) ?? resolve(name);
    },
    async close() {
      try {
        await server.close();
      } finally {
        try {
          await live.close();
        } finally {
          try {
            await (await full)?.close();
          } finally {
            await (await project)?.close();
          }
        }
      }
    },
  };
}
