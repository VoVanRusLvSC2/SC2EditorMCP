import { scanXml } from "../../core/xmlScanner.js";
import { AiSchemaRegistry } from "./schemaRegistry.js";
import type { AiNativeNodeSpec, AiSelector } from "./types.js";
import path from "node:path";

function resolveAlias(selector: AiSelector, aliases: Map<string, string>): AiSelector {
  if (typeof selector === "string" && selector.startsWith("@")) {
    const value = aliases.get(selector.slice(1));
    if (!value) throw new Error(`Unknown AI operation alias '${selector}'`);
    return value;
  }
  return selector;
}

function componentListWithAi(source: string): string {
  const initial =
    source || `<?xml version="1.0" encoding="utf-8"?>\r\n<Components>\r\n</Components>`;
  const parsed = scanXml(initial);
  const root = parsed.rootIds
    .map((id) => parsed.nodes[id])
    .find((node) => node.tag === "Components");
  if (
    !root ||
    parsed.rootIds.length !== 1 ||
    parsed.diagnostics.some((entry) => entry.severity === "error")
  )
    throw new Error("ComponentList.SC2Components must have one valid <Components> root");
  const registrations = root.childIds
    .map((id) => parsed.nodes[id])
    .filter((node) => node.tag === "DataComponent" && node.attrs.Type?.toLowerCase() === "aiai");
  if (registrations.length > 1) throw new Error("Duplicate aiai component registration");
  if (registrations.length) {
    const node = registrations[0];
    if (initial.slice(node.startTagEnd, node.endTagStart).trim() !== "CustomAI")
      throw new Error(
        "aiai component must point to CustomAI; refusing to overwrite its existing path",
      );
    return initial;
  }
  if (root.selfClosing) {
    const open = initial.slice(root.start, root.startTagEnd).replace(/\/\s*>$/, ">");
    return (
      initial.slice(0, root.start) +
      `${open}\n    <DataComponent Type="aiai">CustomAI</DataComponent>\n</Components>` +
      initial.slice(root.end)
    );
  }
  const newline = initial.includes("\r\n") ? "\r\n" : "\n";
  const child = root.childIds.length ? parsed.nodes[root.childIds[0]] : undefined;
  const indent = child
    ? (initial
        .slice(initial.lastIndexOf("\n", child.start - 1) + 1, child.start)
        .match(/^\s*/)?.[0] ?? "    ")
    : "    ";
  const insertion = root.childIds.length
    ? `${indent}<DataComponent Type="aiai">CustomAI</DataComponent>${newline}`
    : `${newline}${indent}<DataComponent Type="aiai">CustomAI</DataComponent>${newline}`;
  return initial.slice(0, root.endTagStart) + insertion + initial.slice(root.endTagStart);
}

function aiFilePath(file: string): string {
  const normalized = path.posix.normalize(file.replaceAll("\\", "/"));
  if (
    path.posix.isAbsolute(normalized) ||
    normalized.startsWith("../") ||
    path.posix.basename(normalized) !== "CustomAI"
  )
    throw new Error(
      "AI_WRITE_SCOPE: only a workspace CustomAI component is writable; Trigger and Terrain writes are disabled",
    );
  return normalized;
}

function propertyAllowed(
  schema: AiSchemaRegistry,
  name: string,
  allowUnconfirmed: boolean | undefined,
): void {
  const property = schema.property(name);
  if (!property) {
    if (!allowUnconfirmed)
      throw new Error(
        `AI property '${name}' is not typed; pass allowUnconfirmedStructure=true only with Editor/XML evidence`,
      );
    return;
  }
  if (property.coverage !== "SUPPORTED" && !allowUnconfirmed)
    throw new Error(
      `AI property '${name}' has ${property.coverage} coverage; pass allowUnconfirmedStructure=true to write the theoretical mapping`,
    );
}

function nativeStructureAllowed(
  schema: AiSchemaRegistry,
  spec: AiNativeNodeSpec,
  parent: string,
  allowUnconfirmed?: boolean,
): void {
  if (allowUnconfirmed) return;
  const node = schema.node(spec.nativeType);
  if (!node || node.coverage !== "SUPPORTED" || !node.parents.includes(parent))
    throw new Error(
      `Native AI node '${spec.nativeType}' under '${parent}' is not confirmed writable`,
    );
  for (const child of spec.children ?? [])
    nativeStructureAllowed(schema, child, spec.nativeType, allowUnconfirmed);
}

export { resolveAlias, componentListWithAi, aiFilePath, propertyAllowed, nativeStructureAllowed };
