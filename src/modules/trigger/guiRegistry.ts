import type { inspectGuiVariables } from "./authoring.js";
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { projectPath } from "../../app/paths.js";
import { checkRegistrationSignature } from "./registration.js";
import {
  GUI_VARIABLE_TYPES,
  sameGuiType,
  type GuiArraySize,
  type GuiDefinitions,
  type GuiMemberAccess,
  type GuiTypeRef,
} from "./typeSystem.js";

export type GuiValue =
  | {
      kind: "literal";
      type: (typeof GUI_VARIABLE_TYPES)[number];
      value: string | number | boolean | null;
    }
  | {
      kind: "variable";
      library?: string;
      id?: string;
      name?: string;
      indices?: GuiValue[];
      members?: GuiMemberAccess[];
    }
  | {
      kind: "parameter";
      id?: string;
      name?: string;
      indices?: GuiValue[];
      members?: GuiMemberAccess[];
    }
  | { kind: "preset"; id?: string; name?: string; library?: string; preset?: string }
  | { kind: "presetBits"; preset: string; values: string[]; library?: string }
  | { kind: "gamelink"; domain: string; id: string }
  | { kind: "unit"; objectId: number }
  | { kind: "point"; objectId: number }
  | { kind: "region"; regionId: number }
  | { kind: "trigger"; id?: string; name?: string; library?: string }
  | { kind: "text"; value: string; translations?: Record<string, string> }
  | { kind: "nativeCall"; function: string }
  | {
      kind: "call";
      function: string;
      args: Record<string, GuiValue | GuiValue[]>;
      children?: GuiChild[];
    }
  | { kind: "block" | "customScript"; source: string };
export interface GuiChild {
  role: string;
  call: GuiCall;
}
export type GuiCall =
  | {
      kind: "Event" | "Action" | "Condition";
      function: string;
      args: Record<string, GuiValue | GuiValue[]>;
      children?: GuiChild[];
    }
  | {
      kind: "Registration";
      function: string;
      trigger: GuiValue;
      args: Record<string, GuiValue | GuiValue[]>;
    };
export interface GuiVariable extends GuiType {
  name: string;
  type: (typeof GUI_VARIABLE_TYPES)[number];
  constant?: boolean;
  arraySizes?: GuiArraySize[];
  scope?: "global" | "local";
  gameType?: string;
  initial?: GuiValue;
  translations?: Record<string, string>;
}
export interface GuiParameter extends GuiType {
  name: string;
  type: (typeof GUI_VARIABLE_TYPES)[number];
  default?: GuiValue;
  limits?: string;
  reference?: boolean;
  multiple?: boolean;
  variableOnly?: boolean;
  preload?: boolean;
  matchConstant?: boolean;
  alternateDisplay?: boolean;
  gameType?: string;
  translations?: Record<string, string>;
}
export interface GuiFunction {
  flags?: Array<"CreateThread" | "Hidden" | "NoScriptPrefix">;
  grammar?: string;
  hint?: string;
  name: string;
  kind: "Action" | "Condition" | "Event" | "Function";
  parameters?: GuiParameter[];
  returnType?: GuiType;
  variables?: GuiVariable[];
  calls: GuiCall[];
  returns?: GuiValue;
  translations?: Record<string, string>;
}
export interface GuiPreset {
  name: string;
  baseType: "int" | "fixed" | "bool" | "string";
  integer?: boolean;
  asBits?: boolean;
  generateConstants?: boolean;
  translations?: Record<string, string>;
  values: Array<{
    name: string;
    value?: string | number | boolean;
    default?: boolean;
    translations?: Record<string, string>;
  }>;
}
export interface GuiStructure {
  name: string;
  translations?: Record<string, string>;
  fields: GuiVariable[];
}
export interface GuiRequest {
  presets?: GuiPreset[];
  structures?: GuiStructure[];
  functions?: GuiFunction[];
  targetTrigger?: string;
  create?: {
    library?: string;
    identifier: string;
    category?: string;
    folder?: string;
    genre?: import("./organization.js").OrganizationArgs["genre"];
    translations?: Record<string, string>;
  };
  calls: GuiCall[];
  variables?: GuiVariable[];
  stringFiles?: string[];
}
export interface Parameter extends GuiType {
  variableType?: string;
  selectorPresetId?: string;
  presetLibrary?: string;
  id: string;
  name: string;
  type: string;
  library?: string;
  defaultValue?: GuiValue;
  defaultXml?: string;
  defaultLibrary?: string;
  gameType?: string;
  flags: string[];
  limits?: string;
  presetId?: string;
  presets?: Array<{ id: string; name: string }>;
}
export interface FunctionDef {
  name: string;
  id: string;
  library: string;
  flags: string[];
  origin?: "map" | "dependency";
  returnType?: string;
  returnGuiType?: GuiType;
  returnGameType?: string;
  parameters: Parameter[];
  subFunctions?: Array<{ id: string; name: string; kind: string }>;
  xml?: string;
}
export interface Registry {
  mapScope?: string;
  typeDefinitions?: GuiDefinitions;
  externalVariables?: ReturnType<typeof inspectGuiVariables>;
  schemaVersion: number;
  build: number;
  source: string;
  sha256: string;
  functions: FunctionDef[];
  nativeExpressions?: Array<{
    name: string;
    id: string;
    type: string;
    library: string;
    xml?: string;
  }>;
  definitions?: FunctionDef[];
  labels?: Array<{
    library: string;
    type: "Label";
    id: string;
    names: { enUS: string | null; ruRU: string | null };
    icon: string | null;
    color: string | null;
  }>;
  localeSources?: Record<string, { path: string; sha256: string }>;
}
export interface GuiType {
  type: string;
  gameType?: string;
  presetId?: string;
  structureId?: string;
  typeLibrary?: string;
  typeElement?: GuiTypeRef;
  arrayRank?: number;
  constant?: boolean;
}
export interface GuiText {
  key: string;
  value: string;
  translations?: Record<string, string>;
}
export interface RenderContext {
  functionId?: string;
  returnType?: GuiType;
  triggerId?: string;
  initializing?: string;
  globalOnly?: boolean;
  inLoop?: boolean;
  onText?: (text: GuiText) => void;
}
let cached: Registry | undefined,
  revision: string | undefined,
  cachedFile: string | undefined,
  cachedFileDigest: string | undefined;
export const registry = (file = projectPath("generated/trigger-authoring-registry.json")) => {
  const stat = statSync(file),
    next = stat.size + ":" + stat.mtimeMs;
  if (revision !== next || cachedFile !== file) {
    cachedFile = file;
    revision = next;
    const source = readFileSync(file, "utf8");
    cachedFileDigest = digest(source);
    cached = JSON.parse(source) as Registry;
  }
  return cached!;
};
export function registrySourceDigest(
  file = projectPath("generated/trigger-authoring-registry.json"),
) {
  registry(file);
  return cachedFileDigest!;
}
export const digest = (s: string) => createHash("sha256").update(s).digest("hex");
export const registryHashes = new WeakMap<Registry, string>();
export function registryDigest(r: Registry) {
  let value = registryHashes.get(r);
  if (!value) {
    value = digest(JSON.stringify(r));
    registryHashes.set(r, value);
  }
  return value;
}
export const allowedTypes = new Set<string>([
  ...GUI_VARIABLE_TYPES,
  "preset",
  "anynumber",
  "anycompare",
  "anyvariable",
  "sameas",
  "sameasparent",
  "anytype",
  "anygamelink",
  "anypreset",
  "return",
]);
export const allowedFlags = new Set([
  "FlagNative",
  "FlagAction",
  "FlagEvent",
  "FlagCall",
  "FlagCondition",
  "FlagSubFunctions",
  "FlagAllowBreak",
  "FlagOperator",
  "FlagNoScriptPrefix",
  "FlagCreateThread",
  "FlagHidden",
]);
export const allowedParamFlags = new Set([
  "ParamFlagPreload",
  "ParamFlagReference",
  "ParamFlagMatchConst",
  "ParamFlagVariableOnly",
  "ParamFlagAltDisplay",
  "ParamFlagMultiple",
]);

/** Eligibility describes known XML forms, not an SC2 compiler/engine guarantee. */
export function functionSupport(f: FunctionDef) {
  const reasons: string[] = [];
  if (f.library !== "Ntve" && !f.origin)
    reasons.push("Only verified built-in definitions are supported");
  for (const flag of f.flags)
    if (!allowedFlags.has(flag)) reasons.push("Unsupported function flag: " + flag);
  if (
    !f.flags.some((flag) => ["FlagAction", "FlagEvent", "FlagCondition", "FlagCall"].includes(flag))
  )
    reasons.push("No callable GUI role");
  if (new Set(f.parameters.map((p) => p.id)).size !== f.parameters.length)
    reasons.push("Duplicate parameter definitions");
  for (const p of f.parameters) {
    if (!allowedTypes.has(p.type)) reasons.push("Unsupported parameter type: " + String(p.type));
    for (const flag of p.flags ?? [])
      if (!allowedParamFlags.has(flag)) reasons.push("Unsupported parameter flag: " + flag);
    if (p.type === "preset" && !p.presets?.length && !p.typeElement?.id)
      reasons.push("Preset members unavailable");
    if (p.type === "sameas" && !f.parameters.some((other) => other.id === p.presetId))
      reasons.push("Polymorphic type source unavailable");
    if (p.type === "gamelink" && !p.gameType) reasons.push("Game domain unavailable");
  }
  if (
    f.returnType &&
    (!allowedTypes.has(f.returnType) ||
      ["sameas", "anynumber", "anycompare", "anyvariable"].includes(f.returnType) ||
      (f.returnType === "gamelink" && !f.returnGameType) ||
      (["preset", "struct"].includes(f.returnType) && !f.returnGuiType?.typeElement))
  )
    reasons.push("Return type details unavailable: " + f.returnType);
  if (f.subFunctions?.some((s) => !["Condition", "Action"].includes(s.kind)))
    reasons.push("Unsupported child role");
  return { supported: reasons.length === 0, reasons: [...new Set(reasons)] };
}
/** Runtime registration is a distinct role. Ordinary Event serialization does
 * not establish the compiler-supplied trigger argument or native API binding. */
export function registrationSupport(f: FunctionDef) {
  if (!f.flags.includes("FlagEvent")) return undefined;
  const reasons = [...functionSupport(f).reasons];
  try {
    checkRegistrationSignature(f);
  } catch (error) {
    reasons.push(error instanceof Error ? error.message : String(error));
  }
  return {
    supported: reasons.length === 0,
    callKind: "Registration" as const,
    targetType: "trigger" as const,
    reasons: [...new Set(reasons)],
  };
}
export function definitions(r: Registry) {
  return r.definitions ?? r.functions;
}
export const functionIndexes = new WeakMap<
  Registry,
  { ids: Map<string, FunctionDef[]>; names: Map<string, FunctionDef[]> }
>();
export function functionIndex(r: Registry) {
  let index = functionIndexes.get(r);
  if (index) return index;
  index = { ids: new Map(), names: new Map() };
  for (const f of definitions(r)) {
    index.ids.set(f.id, [...(index.ids.get(f.id) ?? []), f]);
    index.names.set(f.name, [...(index.names.get(f.name) ?? []), f]);
  }
  functionIndexes.set(r, index);
  return index;
}
export function compatible(expected: GuiType, actual: GuiType) {
  if (expected.type === "anynumber") return ["int", "fixed"].includes(actual.type);
  if (expected.type === "anycompare")
    return !["struct", "text"].includes(actual.type) && (actual.arrayRank ?? 0) === 0;
  if (expected.type === "anyvariable") return (actual.arrayRank ?? 0) === 0;
  if (expected.type === "anygamelink") return actual.type === "gamelink";
  if (expected.type === "anypreset") return actual.type === "preset";
  if (expected.type === "anytype") return (actual.arrayRank ?? 0) === 0;
  return sameGuiType(expected, actual);
}
export function resolveFunction(
  name: string,
  r: Registry,
  role?: GuiCall["kind"] | "Expression",
  expected?: GuiType,
) {
  const scopeSplit = name.indexOf("::"),
    explicitLibrary = scopeSplit >= 0 ? name.slice(0, scopeSplit) : undefined;
  name = scopeSplit >= 0 ? name.slice(scopeSplit + 2) : name;
  const prefix = name.startsWith("custom:")
      ? "map"
      : name.startsWith("native:")
        ? "native"
        : undefined,
    lookup = prefix ? name.slice(name.indexOf(":") + 1) : name;
  const index = functionIndex(r);
  let found = (index.ids.get(lookup) ?? index.names.get(lookup) ?? []).filter(
    (f) =>
      (explicitLibrary === undefined || f.library === explicitLibrary) &&
      (!prefix || (prefix === "map" ? f.origin === "map" : f.origin !== "map")),
  );
  if (explicitLibrary === undefined && r.mapScope !== undefined) {
    const exactId = index.ids.has(lookup),
      local = found.filter((f) => f.origin !== "map" || f.library === r.mapScope);
    if (!exactId || local.length) found = local;
  }
  if (!found.length) throw new Error("GUI_FUNCTION_UNSUPPORTED: " + name);
  if (role)
    found = found.filter((f) =>
      role === "Expression"
        ? !!f.returnType && (f.flags.includes("FlagCall") || f.flags.includes("FlagCondition"))
        : f.flags.includes("Flag" + role) ||
          (role === "Condition" && f.returnType === "bool" && f.flags.includes("FlagCall")),
    );
  if (expected)
    found = found.filter(
      (f) =>
        !!f.returnType &&
        compatible(expected, f.returnGuiType ?? { type: f.returnType, gameType: f.returnGameType }),
    );
  const eligible = found.filter((f) => functionSupport(f).supported);
  if (eligible.length) found = eligible;
  // Preserve the previously published nine name bindings; new overloads require
  // their definition ID or an expected expression return type.
  if (found.length > 1 && !found.some((f) => f.origin === "map")) {
    const legacy = r.functions.find(
      (f) => f.name === lookup && found.some((candidate) => candidate.id === f.id),
    );
    if (legacy) found = [legacy];
  }
  if (found.length !== 1)
    throw new Error(
      found.length ? "GUI_FUNCTION_AMBIGUOUS: " + name : "GUI_FUNCTION_ROLE_OR_TYPE: " + name,
    );
  const support = functionSupport(found[0]);
  if (!support.supported)
    throw new Error("GUI_FUNCTION_UNSUPPORTED: " + name + " " + support.reasons.join(", "));
  return found[0];
}
export function describeFunction(name: string, r = registry()) {
  const found = definitions(r).filter((f) => f.id === name || f.name === name);
  let selected = found;
  if (selected.length > 1) {
    const legacy = r.functions.find((f) => f.name === name);
    if (legacy) selected = [legacy];
  }
  if (selected.length !== 1)
    throw new Error(
      selected.length ? "GUI_FUNCTION_AMBIGUOUS: " + name : "GUI_FUNCTION_UNSUPPORTED: " + name,
    );
  const f = selected[0];
  return {
    ...f,
    build: r.build,
    provenance: { source: r.source, sha256: r.sha256 },
    serializerSupported: functionSupport(f).supported,
    support: functionSupport(f),
    registration: registrationSupport(f),
    supportedValues: [
      "literal",
      "variable:id-or-name:indices-and-members",
      "parameter:id-or-name:indices-and-members",
      "preset:id-or-name",
      "presetBits",
      "gamelink",
      "unit:placed-object",
      "trigger:id-or-name",
      "text:localized",
      "nativeCall:zeroArgReturn",
      "call:typed-recursive",
      "multiple-values:declared-parameters",
    ],
    arguments: "Parameter IDs or unique definition names; duplicate aliases rejected",
    unsupportedValues: ["block", "customScript"],
    compiler: "NOT_EXECUTED",
  };
}
