import { registerOptimizerTools } from "../modules/optimizer/tools.js";
import type { McpServer } from "@modelcontextprotocol/server";
import type { Workspace } from "../core/workspace.js";
import type { ResourceScope } from "../core/resourceScope.js";
import { registerModkitIntegrationTools } from "../integrations/modkit/tools.js";
import { registerDataTools } from "../modules/data/tools.js";
import { catalogProviders, type CatalogServices } from "./catalogProviders.js";
import { ModuleContainer } from "./moduleContainer.js";
import type { Project } from "./project.js";

export function focusedData(
  workspace: Workspace,
  scope: ResourceScope,
  load: () => Promise<Project>,
) {
  const container: ModuleContainer<CatalogServices> = new ModuleContainer(
    catalogProviders(
      workspace,
      scope,
      () => container.services,
      async (resources, sources) =>
        (await load()).assets.modelAnimationInventory(resources, sources),
    ),
  );
  scope.own("focused providers", { close: () => container.seal() });
  const services = container.services;
  return {
    services,
    register(server: McpServer) {
      registerOptimizerTools(server, services.data.workspace);
      registerDataTools(server, { workspace: services.data });
      registerModkitIntegrationTools(server, services.modkit, { data: true, map: false });
    },
  };
}
