import { stepLevels } from "./nativeSteps.js";
import { army, waveTiming, decimal } from "./waveFacts.js";
import { aiFilePath } from "./mutationChecks.js";
import type { ApplyAiChangesRequest } from "./applyAiChanges.js";
import { Workspace } from "../../core/workspace.js";
import { AiDocument } from "./document.js";
import { AiReferenceResolver } from "./references.js";
import { AiSchemaRegistry } from "./schemaRegistry.js";
import type { AiValidationReport } from "./types.js";
import { validateAiDocument } from "./validator.js";
import type { DataWorkspace } from "../data/workspace.js";
import type { BrowseWorkspace } from "../browse/workspace.js";

/** Reads AI definitions and wave graphs, then validates and applies edits against the active workspace. */
export class AiWorkspace {
  readonly references: AiReferenceResolver;

  constructor(
    readonly workspace: Workspace,
    readonly schema: AiSchemaRegistry,
    readonly data?: DataWorkspace,
    readonly browse?: BrowseWorkspace,
  ) {
    this.references = new AiReferenceResolver(workspace.root, data?.extraRoots, workspace, browse);
  }

  async open(file = "CustomAI") {
    file = aiFilePath(file);
    const raw = await this.workspace.readRaw(file);
    return {
      ...raw,
      document: raw.exists || raw.staged ? new AiDocument(raw.text, raw.file) : AiDocument.create(),
    };
  }

  async context(
    args: {
      file?: string;
      definitions?: string[];
      waves?: string[];
      units?: string[];
      includeNative?: boolean;
      includeTriggers?: boolean;
      limit?: number;
    } = {},
  ) {
    const file = args.file ?? "CustomAI";
    const opened = await this.open(file);
    const ir = opened.document.toIR(this.schema, args.includeNative ?? false);
    const definitionNeedles = (args.definitions ?? []).map((entry) => entry.toLowerCase());
    const waveNeedles = (args.waves ?? []).map((entry) => entry.toLowerCase());
    const limit = args.limit ?? 100;
    const definitions = ir.definitions
      .filter(
        (entry) =>
          !definitionNeedles.length ||
          definitionNeedles.some((needle) => entry.id.toLowerCase().includes(needle)),
      )
      .slice(0, limit);
    const waves = ir.waves
      .filter(
        (entry) =>
          !waveNeedles.length ||
          waveNeedles.some((needle) => entry.id.toLowerCase().includes(needle)),
      )
      .slice(0, limit);
    const units = (
      await Promise.all(
        (args.units ?? []).map((unit) => this.references.search(unit, ["unit"], 20)),
      )
    ).flat();
    const triggerBindings =
      args.includeTriggers === false ? [] : await this.references.triggerBindings();
    return {
      component: {
        file,
        exists: opened.exists,
        staged: opened.staged,
        registeredAs: { typeCode: "aiai", path: "CustomAI" },
        sha256: opened.document.sha256,
      },
      definitions,
      waves: await Promise.all(
        waves.map(async (wave) => ({
          ...wave,
          army: wave.step ? undefined : army(wave),
          byDifficulty: stepLevels(wave),
          timing: waveTiming(wave),
          graph: await this.waveGraph(wave),
        })),
      ),
      nativeNodes: args.includeNative ? ir.nativeNodes.slice(0, limit) : undefined,
      units,
      triggerBindings: triggerBindings.slice(0, limit),
      references: await this.references.status(),
      diagnostics: ir.diagnostics,
      schema: {
        version: this.schema.data.schemaVersion,
        exactNativeTokens: this.schema.data.nodes.filter(
          (entry) => entry.evidence === "EDITOR_EXE_EXACT",
        ).length,
        inferredNodes: this.schema.data.nodes.filter(
          (entry) => entry.evidence === "STRUCTURE_INFERRED",
        ).length,
      },
      operations: {
        definition: [
          "definition.create",
          "definition.update",
          "definition.rename",
          "definition.clone",
          "definition.delete",
          "definition.reorder",
        ],
        observedStep: ["step.clone", "step.update"],
        wave: [
          "wave.create",
          "wave.update",
          "wave.rename",
          "wave.clone",
          "wave.delete",
          "wave.reorder",
          "composition.patch",
        ],
        escapeHatch: ["native.add", "native.set", "native.remove"],
      },
      recommendedWorkflow:
        "one ai.context + one ai.apply; apply validates, diffs and atomically updates CustomAI + ComponentList only",
      scope: {
        triggerEditing: false,
        terrainEditing: false,
        triggerReferences: "READ_ONLY; rename/delete of referenced IDs is blocked",
      },
      evidencePolicy:
        "Unknown XML is preserved. Unconfirmed serialization is gated by allowUnconfirmedStructure.",
    };
  }

  async waveGraph(wave: ReturnType<AiDocument["toIR"]>["waves"][number]) {
    if (wave.step)
      return {
        byDifficulty: stepLevels(wave),
        complete: false,
        policy: "Per-level counts. No implicit default quantity or cross-difficulty total.",
      };
    let minerals = 0;
    let vespene = 0;
    let supply = 0;
    let complete = true;
    const units = [] as Array<{
      unit: string;
      quantity: number;
      minerals?: number;
      vespene?: number;
      supply?: number;
      provenance: string[];
    }>;
    for (const entry of wave.composition) {
      const quantity = entry.quantity ?? 1;
      const dataMetrics = await this.data?.unitMetrics(entry.unit);
      const resolved = (await this.references.resolve("unit", entry.unit))[0];
      const metrics = dataMetrics ?? resolved?.metrics ?? {};
      if ([metrics.minerals, metrics.vespene, metrics.supply].some((value) => value === undefined))
        complete = false;
      minerals += (metrics.minerals ?? 0) * quantity;
      vespene += (metrics.vespene ?? 0) * quantity;
      supply += (metrics.supply ?? 0) * quantity;
      units.push({
        unit: entry.unit,
        quantity,
        ...metrics,
        provenance: dataMetrics?.provenance ?? resolved?.provenance ?? [],
      });
    }
    const rawTime = wave.properties.Time ?? wave.properties.Arrival ?? wave.properties.EditorDelay;
    return {
      time: rawTime === undefined ? undefined : Number(rawTime),
      minerals,
      vespene,
      supply,
      complete,
      units,
      policy: this.data
        ? "Values and inheritance are resolved through data.* against the current dependency catalog; missing values are not guessed."
        : "Values are read from current dependency catalog fields; missing/inherited values are not guessed.",
    };
  }

  async query(args: {
    file?: string;
    text?: string;
    unit?: string;
    minTime?: number;
    maxTime?: number;
    kind?: "definitions" | "waves" | "references" | "triggerBindings" | "invalid";
    limit?: number;
  }) {
    const opened = await this.open(args.file ?? "CustomAI");
    const ir = opened.document.toIR(this.schema, false);
    const needle = args.text?.toLowerCase();
    let definitions = ir.definitions.filter(
      (entry) => !needle || entry.id.toLowerCase().includes(needle),
    );
    let waves = ir.waves.filter((entry) => {
      const times = entry.step
        ? entry.step.entries
            .filter((e) => e.kind === "Duration" && e.type === "Arrival")
            .map((e) => e.value)
        : [
            decimal(
              entry.properties.Time ?? entry.properties.Arrival ?? entry.properties.EditorDelay,
            ),
          ];
      return (
        (!needle ||
          entry.id.toLowerCase().includes(needle) ||
          entry.personalityId.toLowerCase().includes(needle)) &&
        (!args.unit ||
          entry.composition.some((unit) => unit.unit.toLowerCase() === args.unit!.toLowerCase())) &&
        ((args.minTime === undefined && args.maxTime === undefined) ||
          times.some(
            (time) =>
              time !== null && time >= (args.minTime ?? 0) && time <= (args.maxTime ?? Infinity),
          ))
      );
    });
    const validation =
      args.kind === "invalid" ? await this.validate(args.file ?? "CustomAI") : undefined;
    const limit = args.limit ?? 100;
    definitions = definitions.slice(0, limit);
    waves = waves.slice(0, limit);
    return {
      definitions: args.kind && args.kind !== "definitions" ? undefined : definitions,
      waves:
        args.kind && args.kind !== "waves"
          ? undefined
          : await Promise.all(
              waves.map(async (wave) => ({
                ...wave,
                army: wave.step ? undefined : army(wave),
                byDifficulty: stepLevels(wave),
                timing: waveTiming(wave),
                graph: await this.waveGraph(wave),
              })),
            ),
      references:
        args.kind === "references"
          ? await this.references.search(args.text ?? "", undefined, limit)
          : undefined,
      triggerBindings:
        args.kind === "triggerBindings"
          ? (await this.references.triggerBindings()).slice(0, limit)
          : undefined,
      diagnostics: validation?.diagnostics.slice(0, limit),
    };
  }

  async apply(request: Parameters<AiWorkspace["applyTracked"]>[0]) {
    return this.workspace.withReadSet(() =>
      this.browse
        ? this.browse.withSnapshot(() => this.applyTracked(request))
        : this.applyTracked(request),
    );
  }
  private async applyTracked(request: ApplyAiChangesRequest) {
    return (await import("./applyAiChanges.js")).applyAiChanges(
      {
        references: this.references,
        workspace: this.workspace,
        schema: this.schema,
      },
      request,
    );
  }

  async validate(file = "CustomAI"): Promise<AiValidationReport> {
    return this.workspace.withReadSet(async () => {
      const opened = await this.open(file);
      const run = () => validateAiDocument(file, opened.document, this.schema, this.references);
      return this.browse ? this.browse.withSnapshot(run) : run();
    });
  }
}
