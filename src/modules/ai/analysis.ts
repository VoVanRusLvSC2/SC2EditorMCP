import { stepLevels } from "./nativeSteps.js";
import { createHash } from "node:crypto";
import type { AiWorkspace } from "./workspace.js";
import { army, waveTiming, waveOwners } from "./waveFacts.js";
import type { ApplyAiChangesRequest } from "./applyAiChanges.js";
import type { AiOperation } from "./types.js";

interface Strategy {
  file: string;
  definition: string;
  diffLevel: number;
  waves: {
    wave: string;
    total: number;
    weights?: Record<string, number>;
    budget?: { minerals: number; vespene: number; supply: number };
    duration?: { type: string; value: number };
  }[];
}

// Keep every native row positive, then distribute residual seats by largest
// remainder. Source order breaks ties so repeated plans are deterministic.
function allocate(rows: { type: string; value: number }[], request: Strategy["waves"][number]) {
  const weights = new Map(Object.entries(request.weights ?? {}));
  if ([...weights.keys()].some((unit) => !rows.some((r) => r.type === unit)))
    throw Error("AI_UNKNOWN_WEIGHT");
  if (!rows.length || rows.length > request.total) throw Error("AI_STRATEGY_TOTAL");
  const scores = rows.map((r) => r.value * (weights.get(r.type) ?? 1));
  const sum = scores.reduce((a, b) => a + b, 0);
  const quotas = scores.map((s) => (s * request.total) / sum);
  const counts = quotas.map((n) => Math.max(1, Math.floor(n)));
  let delta = request.total - counts.reduce((a, b) => a + b, 0);
  while (delta) {
    const sign = Math.sign(delta);
    let best = -1;
    for (let i = 0; i < rows.length; i++) {
      if (sign < 0 && counts[i] === 1) continue;
      if (best < 0 || sign * (quotas[i] - counts[i]) > sign * (quotas[best] - counts[best]))
        best = i;
    }
    if (best < 0) throw Error("AI_STRATEGY_TOTAL");
    counts[best] += sign;
    delta -= sign;
  }
  return counts;
}

export async function planStrategy(ai: AiWorkspace, input: Strategy) {
  const { definition, diffLevel, waves } = input;
  const opened = await ai.open(input.file);
  const ir = opened.document.toIR(ai.schema, false);
  const operations: AiOperation[] = [];
  if (new Set(waves.map((w) => w.wave)).size !== waves.length) throw Error("AI_DUPLICATE_WAVE");
  const changes = waves.map((request) => {
    const wave = request.wave;
    const matches = ir.waves.filter((w) => w.personalityId === definition && w.id === wave);
    if (matches.length !== 1 || !matches[0].step) throw Error("AI_STRATEGY_NATIVE_STEP " + wave);
    const entries = matches[0].step.entries.filter((e) => e.level === String(diffLevel));
    const rows = entries
      .filter((e) => e.kind === "Count")
      .map((e) => {
        if (!e.type || !e.value || !Number.isSafeInteger(e.value) || e.value < 1)
          throw Error("AI_INVALID_COUNT");
        return { type: e.type, value: e.value };
      });
    if (rows.length > 250 || new Set(rows.map((r) => r.type)).size !== rows.length)
      throw Error("AI_AMBIGUOUS_ARMY");
    const counts = allocate(rows, request);
    const base = { op: "step.update" as const, definition, diffLevel, wave };
    const units = rows.map(({ type, value }, i) => {
      if (counts[i] !== value) operations.push({ ...base, field: "Count", type, value: counts[i] });
      return { type, before: value, after: counts[i] };
    });
    if (request.duration) operations.push({ ...base, field: "Duration", ...request.duration });
    return { wave, units, total: request.total, duration: request.duration };
  });
  if (operations.length > 250) throw Error("AI_STRATEGY_OPERATION_LIMIT");
  const budgets = [];
  for (const [i, request] of waves.entries()) {
    const { budget, wave } = request;
    if (!budget) continue;
    const source = ir.waves.find((w) => w.personalityId === definition && w.id === wave)!;
    const composition = changes[i].units.map(({ type, after }) => {
      const entry = source.composition.find((e) => e.unit === type);
      if (!entry) throw Error("AI_STRATEGY_COST_UNKNOWN " + type);
      return { ...entry, quantity: after };
    });
    const cost = await ai.waveGraph({ ...source, step: undefined, composition });
    for (const key of ["minerals", "vespene", "supply"] as const) {
      const value = cost[key];
      if (!cost.complete || value === undefined || !Number.isFinite(value) || value < 0)
        throw Error("AI_STRATEGY_COST_UNKNOWN " + wave);
      if (value > budget[key])
        throw Error(
          "AI_STRATEGY_OVER_BUDGET " + wave + " " + key + " " + value + " > " + budget[key],
        );
    }
    budgets.push({
      wave,
      budget,
      minerals: cost.minerals,
      vespene: cost.vespene,
      supply: cost.supply,
    });
  }
  const policy =
    "Existing positive rows only. Weights multiply original counts. Timings are native values, not inferred spawn times.";
  if (!operations.length) return { dryRun: true, changes, budgets, policy, unchanged: true };
  const plan = await planAi(ai, {
    file: opened.file,
    operations,
    expectedSourceSha256: { [opened.file]: opened.document.sha256 },
  });
  return { ...plan, changes, budgets, policy };
}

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
