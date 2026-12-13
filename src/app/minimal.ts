import { McpServer } from "@modelcontextprotocol/server";
import { Workspace } from "../core/workspace.js";
import { APP_TITLE, APP_VERSION } from "./version.js";
import { registerHistory, registerProjectCore } from "./projectCore.js";
import { createToolServer } from "./toolServer.js";
import type { ModuleSelection } from "./moduleSelection.js";
import type { Project } from "./project.js";
import type { CatalogServices } from "./catalogProviders.js";
import { ResourceScope } from "../core/resourceScope.js";

export async function minimalSession(root: string, selection: ModuleSelection) {
  const workspace = new Workspace(root);
  await workspace.recover();
  const scope = new ResourceScope();
  let loaded: Promise<Project> | undefined;
  const load = () =>
    (loaded ??= import("./project.js")
      .then(({ createProject }) =>
        createProject(root, { selection, loadUiSchema: false, workspace, catalog }),
      )
      .catch((error) => {
        loaded = undefined;
        throw error;
      }));
  // Keep the data tool schemas out of the six-command minimal profile.
  const data =
    selection.profile === "focused-data"
      ? (await import("./focusedData.js")).focusedData(workspace, scope, load)
      : undefined;
  const catalog: CatalogServices | undefined = data?.services;
  return {
    workspace,
    server() {
      const server = createToolServer(
        new McpServer({ name: "sc2editor-mcp", title: APP_TITLE, version: APP_VERSION }),
        workspace.root,
        selection,
      );
      data?.register(server);
      registerHistory(server, { workspace });
      registerProjectCore(server, { workspace, selection }, load, () =>
        catalog ? [...catalog.data.extraRoots] : undefined,
      );
      return server;
    },
    async close() {
      try {
        await (await loaded)?.close();
      } finally {
        await scope.close();
      }
    },
  };
}
