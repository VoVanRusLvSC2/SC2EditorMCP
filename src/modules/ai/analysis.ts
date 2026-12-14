import { stepLevels } from "./nativeSteps.js";
import { createHash } from "node:crypto";
import type { AiWorkspace } from "./workspace.js";
import { army, waveTiming, waveOwners } from "./waveFacts.js";
import type { ApplyAiChangesRequest } from "./applyAiChanges.js";

interface Projection {
  previous?: number[];
  rows: { active: boolean; flags: number; delta: number }[][];
}
export function accumulate(input: Projection) {
  const values = [...(input.previous ?? [])];
  const totals = input.rows.map((row) =>
    row.map(({ active, flags, delta }, i) => {
      const next = (values[i] ?? 0) + (active && !(flags & 8) ? delta : 0);
      if (!Number.isFinite(next)) throw new Error("Non-finite lane total");
      values[i] = next;
      return next;
    }),
  );
  return {
    totals,
    build: 97563,
    evidence: "IDA_INFERRED",
    scope:
      "Caller-provided editor lanes only. No XML mapping, difficulty names or time conversion assumed.",
  };
}
interface Filter {
  projection?: Projection;
  file?: string;
  definition?: string;
  wave?: string;
  offset?: number;
  limit?: number;
}
function page<T>(items: T[], { offset = 0, limit = 50 }: Filter) {
  const rows = items.slice(offset, offset + limit);
  return {
    total: items.length,
    offset,
    items: rows,
    nextOffset: offset + rows.length < items.length ? offset + rows.length : null,
  };
}

export async function analyzeAi(
  ai: AiWorkspace,
  kind: "inspect" | "schedule" | "references",
  args: Filter,
) {
  const opened = await ai.open(args.file);
  const ir = opened.document.toIR(ai.schema, false);
  const owners = waveOwners(ir);
  const waves = ir.waves.filter(
    (w) =>
      (!args.definition || args.definition === w.personalityId) &&
      (!args.wave || w.id === args.wave),
  );
  const definitions = ir.definitions.filter(
    (d) =>
      (!args.definition || d.id === args.definition) &&
      (!args.wave || d.waveIds.includes(args.wave)),
  );
  const source = {
    file: opened.file,
    exists: opened.exists,
    staged: opened.staged,
    sha256: opened.document.sha256,
    editorBuild: ai.schema.data.editorBuild,
    evidence: {
      serialization: ir.waves.length && ir.waves.every((w) => w.step) ? "OBSERVED" : "UNKNOWN",
      recoveredBuild: 97563,
      scope: "Parsed XML and known scalar fields only. Runtime behavior is untested.",
    },
  };
  const window = page(waves, args);
  if (kind === "inspect")
    return {
      source,
      definitions: page(definitions, args),
      waves: {
        ...window,
        items: window.items.map((w) => ({
          ...w,
          army: w.step ? undefined : army(w),
          byDifficulty: stepLevels(w),
          owners: owners.get(w.id),
          selector: { nodeId: w.nodeId, nativeType: w.step ? "Step" : "Wave" },
        })),
      },
      diagnostics: ir.diagnostics,
    };
  if (kind === "schedule") {
    const rows = [];
    const metrics = new Map<string, Awaited<ReturnType<AiWorkspace["waveGraph"]>>>();
    for (const w of window.items) {
      const byDifficulty = [];
      for (const row of stepLevels(w) ?? []) {
        let complete = row.army.unknown === 0;
        const cost = { minerals: 0, vespene: 0, supply: 0 };
        for (const [unit, count] of Object.entries(row.army.counts)) {
          let unitCost = metrics.get(unit);
          if (!unitCost) {
            const entry = w.composition.find((e) => e.unit === unit)!;
            unitCost = await ai.waveGraph({
              ...w,
              step: undefined,
              composition: [{ ...entry, quantity: 1 }],
            });
            metrics.set(unit, unitCost);
          }
          if (!unitCost.complete) {
            complete = false;
            continue;
          }
          cost.minerals += (unitCost.minerals ?? 0) * count;
          cost.vespene += (unitCost.vespene ?? 0) * count;
          cost.supply += (unitCost.supply ?? 0) * count;
        }
        byDifficulty.push({ ...row, cost: complete ? cost : null });
      }
      const graph = await ai.waveGraph(w);
      const composition = army(w);
      rows.push({
        definition: w.personalityId,
        wave: w.id,
        ...waveTiming(w),
        composition: w.step ? undefined : composition,
        byDifficulty: w.step ? byDifficulty : undefined,
        repeatWaves:
          ir.definitions.find((d) => d.id === w.personalityId)?.properties.RepeatWaves ?? null,
        cost:
          graph.complete && !composition.unknown
            ? { minerals: graph.minerals, vespene: graph.vespene, supply: graph.supply }
            : null,
      });
    }
    return {
      source,
      ...window,
      items: rows,
      projection: args.projection ? accumulate(args.projection) : undefined,
      policy:
        "Source order. A delay, arrival or duration is not a spawn timestamp. Repeats and script overrides are not simulated.",
    };
  }
  const bindings = (await ai.references.triggerBindings())
    .map((b) => {
      const candidates =
        b.referenceKind === "aidefwave"
          ? owners.get(b.value ?? "")?.filter((id) => !b.definitionId || id === b.definitionId)
          : b.referenceKind === "aidef"
            ? ir.definitions.filter((d) => d.id === b.value).map((d) => d.id)
            : undefined;
      return {
        ...b,
        definitions: candidates ?? [],
        status:
          b.referenceKind === "custom-ai-function" || !b.value
            ? "UNKNOWN"
            : !candidates?.length
              ? "missing"
              : candidates.length > 1
                ? "ambiguous"
                : "resolved",
      };
    })
    .filter(
      (b) =>
        (!args.definition ||
          b.definitionId === args.definition ||
          b.definitions.includes(args.definition)) &&
        (!args.wave || (b.referenceKind === "aidefwave" && b.value === args.wave)),
    );
  const links = [];
  for (const entry of [...definitions, ...waves]) {
    const owner =
      "personalityId" in entry
        ? { definition: entry.personalityId, wave: entry.id }
        : { definition: entry.id };
    for (const [name, value] of Object.entries(entry.properties)) {
      const ref = name === "ConfigTrigger" ? "trigger" : ai.schema.property(name)?.referenceKind;
      if (!ref || !value) continue;
      const matches = await ai.references.resolve(ref, value);
      links.push({
        ...owner,
        name,
        kind: ref,
        value,
        status: matches.length ? "resolved" : "unresolved",
        files: matches.map((m) => m.file),
      });
    }
    if ("step" in entry && entry.step)
      for (const link of entry.step.references) {
        const matches = link.value ? await ai.references.resolve(link.kind, link.value) : [];
        links.push({
          ...owner,
          ...link,
          status: matches.length ? "resolved" : "unresolved",
          files: matches.map((m) => m.file),
        });
      }
    if ("composition" in entry)
      for (const unit of entry.composition) {
        const matches = await ai.references.resolve("unit", unit.unit);
        links.push({
          ...owner,
          kind: "unit",
          value: unit.unit,
          status: matches.length ? "resolved" : "unresolved",
          files: matches.map((m) => m.file),
        });
      }
  }
  return { source, links: page(links, args), bindings: page(bindings, args), readOnly: true };
}

export async function planAi(ai: AiWorkspace, args: ApplyAiChangesRequest) {
  if (args.dryRun === false)
    throw new Error("ai.plan only previews. Use ai.apply for a guarded edit.");
  const preview = await ai.apply({ ...args, validate: true, allowInvalid: false, dryRun: true });
  const apply = {
    ...args,
    validate: true,
    allowInvalid: false,
    dryRun: false,
    expectedSourceSha256: preview.sourceSha256,
  };
  return {
    planId: createHash("sha256").update(JSON.stringify(apply)).digest("hex"),
    dryRun: true,
    preview,
    apply,
  };
}
