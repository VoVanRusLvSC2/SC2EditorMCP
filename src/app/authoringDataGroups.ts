import type { BatchStep, BatchTool } from "./mcpBatch.js";
import { expandSpellRecipe, type SpellRecipe } from "../modules/data/spellRecipe.js";

import { dataRecipeCommands } from "./dataRecipeCommands.js";

type Candidate = {
  step: BatchStep;
  save?: BatchStep;
  width: number;
  key: string;
  args: Record<string, unknown>;
  operations: unknown[];
  expandedOperations: number;
};

/** Group only schema-verified, adjacent, same-catalog authoring commands. Advanced
 * low-level edits and result-dependent requests keep their original boundaries. */
export function coalesceDataAuthoringSteps(
  steps: BatchStep[],
  mode: "plan" | "stage" | "save",
  tools?: ReadonlyMap<string, BatchTool>,
): BatchStep[] {
  if (!tools?.has("data.apply")) return steps;
  const references = new Set(
    [...JSON.stringify(steps.map((s) => s.args)).matchAll(/"\$from":"([^"\\]*)"/g)].map(
      (m) => m[1].split(".")[0],
    ),
  );
  const candidate = (index: number): Candidate | undefined => {
    const step = steps[index],
      recipe = dataRecipeCommands.get(step.tool);
    if (
      step.select ||
      (!recipe && step.tool !== "data.apply") ||
      references.has(step.id) ||
      JSON.stringify(step.args).includes('"$from":')
    )
      return;
    if (
      step.tool === "data.apply" &&
      Object.keys(step.args).some(
        (k) => !["file", "operations", "dryRun", "stage", "backup"].includes(k),
      )
    )
      return;
    let parsed: Record<string, unknown>;
    try {
      parsed = tools.get(step.tool)!.schema.parse(step.args) as Record<string, unknown>;
    } catch {
      return;
    }
    if (!parsed || typeof parsed.file !== "string") return;
    const { file, dryRun = true, stage = true, backup = true, ...body } = parsed;
    let operations: unknown[];
    if (recipe) operations = [{ ...body, op: recipe }];
    else {
      if (
        !Array.isArray(parsed.operations) ||
        !parsed.operations.length ||
        !parsed.operations.every(
          (o) =>
            o?.op === "field.set" && !(typeof o.object === "string" && o.object.startsWith("@")),
        )
      )
        return;
      operations = parsed.operations;
    }
    const save = mode === "save" ? steps[index + 1] : undefined;
    if (
      mode === "save" &&
      (!save || save.tool !== "modkit.save" || save.args.file !== file || references.has(save.id))
    )
      return;
    const args = { file, dryRun, stage, backup };
    let expandedOperations = 0;
    try {
      for (const operation of operations) {
        const { op, ...body } = operation as Record<string, unknown>;
        expandedOperations +=
          op === "recipe.spell" ? expandSpellRecipe(body as SpellRecipe).length : 1;
      }
    } catch {
      return;
    }
    return {
      step,
      save,
      width: save ? 2 : 1,
      key: JSON.stringify(args),
      args,
      operations,
      expandedOperations,
    };
  };
  const out: BatchStep[] = [];
  for (let index = 0; index < steps.length;) {
    const first = candidate(index);
    if (!first) {
      out.push(steps[index++]);
      continue;
    }
    const operations = [...first.operations];
    let expandedOperations = first.expandedOperations;
    let end = index + first.width,
      members = 1;
    while (end < steps.length) {
      const next = candidate(end);
      if (!next || next.key !== first.key || expandedOperations + next.expandedOperations > 500)
        break;
      operations.push(...next.operations);
      expandedOperations += next.expandedOperations;
      members++;
      end += next.width;
    }
    const args = { ...first.args, operations };
    let compatible = true;
    if (members > 1)
      try {
        tools.get("data.apply")!.schema.parse(args);
      } catch {
        compatible = false;
      }
    if (members === 1 || !compatible) out.push(...steps.slice(index, end));
    else {
      out.push({ id: first.step.id, tool: "data.apply", args });
      if (first.save) out.push(first.save);
    }
    index = end;
  }
  return out;
}
