import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { AiSchemaData, AiSchemaProperty } from "./types.js";

function projectPath(relative: string): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../", relative);
}

/** Looks up the supported AI node kinds and the properties each kind accepts. */
export class AiSchemaRegistry {
  private readonly properties = new Map<string, AiSchemaProperty>();

  private constructor(readonly data: AiSchemaData) {
    for (const property of data.properties)
      this.properties.set(property.nativeName.toLowerCase(), property);
  }

  static async load(
    file = projectPath("generated/ai-module-schema.json"),
  ): Promise<AiSchemaRegistry> {
    return new AiSchemaRegistry(JSON.parse(await fs.readFile(file, "utf8")) as AiSchemaData);
  }

  property(name: string): AiSchemaProperty | undefined {
    return this.properties.get(name.toLowerCase());
  }

  node(name: string) {
    return this.data.nodes.find((entry) => entry.nativeName.toLowerCase() === name.toLowerCase());
  }

  describe(name?: string) {
    const needle = name?.toLowerCase();
    return {
      schemaVersion: this.data.schemaVersion,
      editorBuild: this.data.editorBuild,
      editorSha256: this.data.editorSha256,
      nodes: this.data.nodes.filter(
        (entry) => !needle || entry.nativeName.toLowerCase().includes(needle),
      ),
      properties: this.data.properties.filter(
        (entry) =>
          !needle ||
          entry.nativeName.toLowerCase().includes(needle) ||
          entry.owners.some((owner) => owner.toLowerCase().includes(needle)),
      ),
      triggerTypes: this.data.triggerTypes,
      runtimeFunctions: this.data.runtimeFunctions,
      sources: this.data.sources,
      observedVariants: [
        {
          nativeName: "Step",
          type: "Wave",
          owner: "Definition",
          key: ["Definition.Id", "Step.Id"],
          evidence: "OBSERVED",
          operations: ["step.clone", "step.update"],
        },
        {
          nativeName: "Count",
          owner: "Step/Unit",
          key: ["Type", "DiffLevel"],
          value: "Value",
          evidence: "OBSERVED",
        },
        {
          nativeName: "Duration",
          owner: "Step/Time",
          key: ["Type", "DiffLevel"],
          value: "Value",
          evidence: "OBSERVED",
        },
        {
          nativeName: "RepeatWaves",
          owner: "Definition",
          value: "integer or legacy boolean",
          evidence: "CONFLICT",
        },
      ].filter(
        (row) =>
          !needle ||
          [row.nativeName, row.owner, row.type].some((v) => v?.toLowerCase().includes(needle)),
      ),
      observedSource:
        "SC2Mapster/SC2GameData@6dd323aae4209a01f110719a00b4e8f7a88389bc, Nova CustomAI",
      policy:
        "Unconfirmed nesting is readable/preserved. Creation requires allowUnconfirmedStructure=true.",
    };
  }
}
