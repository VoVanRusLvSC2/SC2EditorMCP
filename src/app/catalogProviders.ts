import path from "node:path";
import {
  ModkitIntegration,
  ModkitCascBackend,
  modkitAvailable,
} from "../integrations/modkit/runtime.js";
import { implicitSc2CatalogFiles } from "../core/sc2BuiltinDependencies.js";
import { DataSchemaRegistry } from "../modules/data/schemaRegistry.js";
import { DataWorkspace } from "../modules/data/workspace.js";
import { BrowseWorkspace } from "../modules/browse/workspace.js";
import { CascWorkspace } from "../modules/casc/workspace.js";
import type { Workspace } from "../core/workspace.js";
import type { ResourceScope } from "../core/resourceScope.js";
import type { AnimationReader } from "../modules/data/animationRecipe.js";

export interface CatalogServices {
  modkit: ModkitIntegration;
  casc: CascWorkspace;
  data: DataWorkspace;
  browse: BrowseWorkspace;
}

// Both startup paths share mounting, dependency tracking and disposal order.
// If the focused session expands, its original services stay owned by that session.
export function catalogProviders(
  workspace: Workspace,
  scope: ResourceScope,
  current: () => CatalogServices,
  readModels: AnimationReader,
  cacheRoot?: string,
  existing?: CatalogServices,
) {
  if (existing)
    return {
      data: () => existing.data,
      browse: () => existing.browse,
      casc: () => existing.casc,
      modkit: () => existing.modkit,
    };
  let initialCatalog: Promise<void> | undefined;
  let catalogInitialized = false;
  const initializeCatalog = () => {
    if (catalogInitialized) return Promise.resolve();
    return (initialCatalog ??= (async () => {
      try {
        await current().casc.restoreMounts();
      } catch (error) {
        if (!(error instanceof Error) || error.message !== "CASC_INSTALL_BUILD_INFO_UNAVAILABLE")
          throw error;
      }
      const catalogFiles = modkitAvailable()
        ? await (await current().modkit.port()).catalogFiles()
        : [];
      current().data.nativeCatalogFiles = new Set([...implicitSc2CatalogFiles, ...catalogFiles]);
    })().then(
      () => {
        catalogInitialized = true;
        initialCatalog = undefined;
      },
      (error) => {
        initialCatalog = undefined;
        throw error;
      },
    ));
  };
  const cascPreparation = {};
  const refreshCasc = () =>
    workspace.prepareReadScope(cascPreparation, async () => {
      const initializing = !catalogInitialized && initialCatalog === undefined;
      await initializeCatalog();
      const { data, casc } = current();
      if (!data.extraRoots.some((root) => root.startsWith(casc.cacheRoot + path.sep))) return;
      await workspace.readDependency(path.join(casc.install, ".build.info"));
      await casc.refreshBuild();
      // Initialization restored these views in this same scope already.
      if (!initializing) await casc.restoreMounts();
    });
  return {
    modkit: () =>
      scope.own(
        "ModKit",
        new ModkitIntegration(
          workspace,
          path.resolve(process.env.SC2_CASC_ROOT ?? "C:/Program Files (x86)/StarCraft II"),
          () => current().data.extraRoots,
        ),
      ),
    casc: () => {
      const useModkit =
        process.env.SC2_CASC_BACKEND === "modkit" ||
        (process.env.SC2_CASC_BACKEND !== "native" && modkitAvailable());
      // Materialize the dependency before its consumer to preserve reverse disposal order.
      const modkit = useModkit ? current().modkit : undefined;
      return scope.own(
        "CASC",
        new CascWorkspace(workspace.root, {
          cacheRoot: cacheRoot,
          trackingWorkspace: workspace,
          ...(modkit
            ? { backendName: "ModKit", backendFactory: () => new ModkitCascBackend(modkit) }
            : {}),
          onMount: (root) => {
            current().data.addDependencyRoot(
              root,
              root.replaceAll("\\", "/").match(/\/views\/((?:mods|campaigns)\/[^/]+)$/i)?.[1],
            );
            current().browse.addDependencyRoot(root);
          },
          onUnmount: (root) => {
            current().data.removeDependencyRoot(root);
            current().browse.removeDependencyRoot(root);
          },
        }),
      );
    },
    data: () => {
      const data = new DataWorkspace(workspace, DataSchemaRegistry.lazy());
      scope.own("ModKit catalog", data.catalogSession);
      data.dependencyRefresh = refreshCasc;
      data.animationModelReader = readModels;
      return data;
    },
    browse: () => {
      const browse = new BrowseWorkspace(workspace, current().data);
      browse.setDependencyRefresh(refreshCasc);
      return browse;
    },
  };
}
