import { promises as fs } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import * as z from "zod/v4";
import { projectPath } from "../../app/paths.js";

export const toolkitRevision = "95d1ff82b8e89fb0078c4b8e5e6622271b927b94";
const receipt = z.object({ root: z.string(), revision: z.literal(toolkitRevision) }).strict();
const entries = {
  galaxy: "sc2-galaxy-lang/lib/src/index.js",
  layoutStore: "sc2-layout-lang/lib/src/index/store.js",
  layoutChecker: "sc2-layout-lang/lib/src/index/checker.js",
  layoutRegistry: "sc2-layout-lang/lib/src/schema/registry.js",
  xml: "sc2-xml/lib/src/index.js",
  mod: "sc2-mod/lib/src/index.js",
  trigger: "sc2-trigger/lib/src/index.js",
  data: "sc2-data/lib/src/index.js",
  text: "sc2-text/lib/src/index.js",
} as const;

export interface ToolkitDiagnostic {
  file: string;
  severity: "error" | "warning" | "info";
  code: string;
  offset: number;
  end: number;
  message: string;
}

export function toolkitSeverity(category: number): ToolkitDiagnostic["severity"] {
  return category === 1 ? "error" : category === 2 ? "warning" : "info";
}

/** Only a configured, locally built package is loaded. No installation is done on a tool call. */
export class GalaxyToolkitRuntime {
  private configuration?: Promise<z.infer<typeof receipt> | undefined>;
  private modules = new Map<keyof typeof entries, Promise<Record<string, unknown>>>();

  constructor(
    private readonly receiptFile = process.env.SC2_GALAXY_TOOLKIT_CONFIG ??
      projectPath("dist-runtime/galaxy-toolkit.json"),
  ) {}

  config() {
    return (this.configuration ??= (async () => {
      try {
        const config = receipt.parse(JSON.parse(await fs.readFile(this.receiptFile, "utf8")));
        if (!path.isAbsolute(config.root))
          throw Error("GALAXY_TOOLKIT_RUNTIME_ROOT_MUST_BE_ABSOLUTE");
        if (Number(process.versions.node.split(".")[0]) < 22)
          throw Error("GALAXY_TOOLKIT_REQUIRES_NODE_22");
        return config;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        return undefined;
      }
    })());
  }

  async load<T>(entry: keyof typeof entries, required: readonly string[]): Promise<T | undefined> {
    const config = await this.config();
    if (!config) return undefined;
    let module = this.modules.get(entry);
    if (!module) {
      module = import(
        pathToFileURL(path.join(config.root, "packages", entries[entry])).href
      ) as Promise<Record<string, unknown>>;
      this.modules.set(entry, module);
    }
    const namespace = await module;
    // Upstream's console transport can emit to stdout, which belongs to MCP.
    if (entry === "mod" && namespace.logger && typeof namespace.logger === "object") {
      (namespace.logger as { silent: boolean }).silent = true;
    }
    for (const key of required)
      if (typeof namespace[key] !== "function" && typeof namespace[key] !== "object")
        throw Error(`GALAXY_TOOLKIT_EXPORT_MISSING: ${entry}/${key}`);
    return namespace as T;
  }

  async layoutSchema() {
    const config = await this.config();
    if (!config) return undefined;
    const bytes = await fs.readFile(path.join(config.root, "packages/sc2-layout-lang/sc-min.json"));
    if (bytes.length > 16 * 1024 * 1024) throw Error("GALAXY_TOOLKIT_LAYOUT_SCHEMA_BYTE_LIMIT");
    return JSON.parse(bytes.toString("utf8")) as unknown;
  }
}
