import type { XmlNode } from "../../core/types.js";
interface AiDocument {
  nodes: readonly XmlNode[];
  root(): XmlNode;
  cloneNode(selector: { nodeId: number }, id: string): XmlNode;
  setAttribute(selector: { nodeId: number }, name: string, value: number): void;
}
import type { AiOperation, AiValidationDiagnostic, AiWave } from "./types.js";
import type { AiReferenceResolver } from "./references.js";
import { decimal, army } from "./waveFacts.js";

export function isStep(node: XmlNode) {
  return node.tag === "Step" && node.attrs.Type === "Wave";
}
export function isWave(node: XmlNode) {
  return node.tag === "Wave" || isStep(node);
}

// The Nova documents use parallel Count and Duration tables. Missing levels are not zeros.
export function stepDetails(doc: AiDocument, node: XmlNode) {
  const children = node.childIds.map((i) => doc.nodes[i]);
  const entries = children.flatMap((child) => {
    const kind = child.tag === "Unit" ? "Count" : child.tag === "Time" ? "Duration" : undefined;
    return kind
      ? child.childIds
          .map((i) => doc.nodes[i])
          .filter((n) => n.tag === kind)
          .map((n) => ({
            kind,
            type: child.attrs.Type,
            level: n.attrs.DiffLevel,
            raw: n.attrs.Value,
            value: decimal(n.attrs.Value),
            nodeId: n.id,
            parentId: child.id,
            trigger: child.attrs.Trigger,
            triggerRunAtEnd: child.attrs.TriggerRunAtEnd,
          }))
      : [];
  });
  const references = children.flatMap<{ kind: "trigger" | "point"; name: string; value: string }>(
    (c) => {
      if (c.tag === "Time" && c.attrs.Trigger)
        return [{ kind: "trigger" as const, name: c.attrs.Type, value: c.attrs.Trigger }];
      if (c.tag === "Point")
        return [{ kind: "point" as const, name: c.attrs.Type, value: c.attrs.Id ?? "" }];
      return [];
    },
  );
  return { evidence: "OBSERVED" as const, label: node.attrs.Text, entries, references };
}
export function stepLevels(w: AiWave) {
  if (!w.step) return;
  const entries = w.step.entries;
  return [...new Set(entries.map((e) => e.level))].map((level) => {
    const rows = entries.filter((e) => e.level === level);
    const composition = w.composition.map((unit) => {
      const counts = rows.filter((e) => e.kind === "Count" && e.parentId === unit.nodeId);
      return {
        ...unit,
        quantity: counts.length === 1 ? (counts[0].value ?? undefined) : undefined,
      };
    });
    return {
      level,
      army: army({ ...w, composition }),
      times: rows
        .filter((e) => e.kind === "Duration")
        .map((e) => ({
          type: e.type,
          value: e.value,
          trigger: e.trigger,
          triggerRunAtEnd: e.triggerRunAtEnd,
        })),
    };
  });
}
export async function validateStep(
  w: AiWave,
  refs: AiReferenceResolver,
  file: string,
  base: string,
  diagnostics: AiValidationDiagnostic[],
) {
  if (!w.step) return;
  const seen = new Set<string>();
  for (const e of w.step.entries) {
    const path = base + "/" + e.kind + "[" + e.type + "][" + e.level + "]";
    const key = e.parentId + "/" + e.level;
    if (!/^\d+$/.test(e.level ?? "") || !Number.isSafeInteger(Number(e.level)))
      diagnostics.push({
        severity: "error",
        level: "L2",
        code: "AI_DIFFICULTY_INVALID",
        message: "Invalid DiffLevel " + e.level,
        path,
        file,
      });
    if (e.value === null || (e.kind === "Count" && !Number.isSafeInteger(e.value)))
      diagnostics.push({
        severity: "error",
        level: "L2",
        code: "AI_NUMBER_INVALID",
        message: "Invalid " + e.kind + " value " + JSON.stringify(e.raw),
        path,
        file,
      });
    if (seen.has(key))
      diagnostics.push({
        severity: "warning",
        level: "L2",
        code: "AI_LEVEL_AMBIGUOUS",
        message: "Repeated difficulty row",
        path,
        file,
      });
    seen.add(key);
  }
  for (const ref of w.step.references) {
    if (!ref.value || !(await refs.resolve(ref.kind, ref.value)).length)
      diagnostics.push({
        file,
        path: base + "/" + ref.name,
        level: "L3",
        severity: "warning",
        code: "AI_STEP_REFERENCE_UNRESOLVED",
        message: "Unresolved " + ref.kind + " " + ref.value,
        reference: ref,
      });
  }
}
type Edit = Extract<AiOperation, { op: "step.clone" | "step.update" }>;
function unique(nodes: XmlNode[], label: string) {
  if (nodes.length !== 1)
    throw new Error("AI_STEP_TARGET: expected exactly one " + label + ", got " + nodes.length);
  return nodes[0];
}
export function editStep(doc: AiDocument, op: Edit) {
  const children = (parent: XmlNode) => parent.childIds.map((i) => doc.nodes[i]);
  const owner = unique(
    children(doc.root()).filter((n) => n.tag === "Definition" && n.attrs.Id === op.definition),
    "definition",
  );
  const step = unique(
    children(owner).filter((n) => isStep(n) && n.attrs.Id === op.wave),
    "wave step",
  );
  if (op.op === "step.clone") {
    if (
      !/^[1-9]\d*$/.test(op.newId) ||
      children(owner).some((n) => isWave(n) && n.attrs.Id === op.newId)
    )
      throw new Error("AI_STEP_ID: expected a new positive decimal ID within the definition");
    doc.cloneNode({ nodeId: step.id }, op.newId);
    return op.definition + "/" + op.newId;
  }
  const tag = op.field === "Count" ? "Unit" : "Time";
  const parent = unique(
    children(step).filter((n) => n.tag === tag && n.attrs.Type === op.type),
    tag,
  );
  const row = unique(
    children(parent).filter(
      (n) => n.tag === op.field && n.attrs.DiffLevel === String(op.diffLevel),
    ),
    op.field,
  );
  if (row.attrs.Value === undefined || !Number.isSafeInteger(op.value) || op.value < 1)
    throw new Error("AI_STEP_VALUE: only existing positive integer rows can be patched");
  doc.setAttribute({ nodeId: row.id }, "Value", op.value);
  return op.definition + "/" + op.wave;
}
