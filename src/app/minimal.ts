import { McpServer } from "@modelcontextprotocol/server";
import { Workspace } from "../core/workspace.js";
import { APP_TITLE, APP_VERSION } from "./version.js";
import { registerHistory, registerProjectCore } from "./projectCore.js";
import { createToolServer } from "./toolServer.js";
import type { ModuleSelection } from "./moduleSelection.js";
import type { Project } from "./project.js";

export async function minimalSession(root: string, selection: ModuleSelection) {
  const workspace = new Workspace(root);
  await workspace.recover();
  let loaded: Promise<Project> | undefined;
  const load = () =>
    (loaded ??= import("./project.js")
      .then(({ createProject }) =>
        createProject(root, { selection, loadUiSchema: false, workspace }),
      )
      .catch((error) => {
        loaded = undefined;
        throw error;
      }));
  return {
    workspace,
    server() {
      const server = createToolServer(
        new McpServer({ name: "sc2editor-mcp", title: APP_TITLE, version: APP_VERSION }),
        workspace.root,
        selection,
        false,
      );
      registerHistory(server, { workspace });
      registerProjectCore(server, { workspace, selection }, load);
      return server;
    },
    async close() {
      await (await loaded)?.close();
    },
  };
}
