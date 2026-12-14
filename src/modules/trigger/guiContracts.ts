import type { inspectGuiVariables } from "./preparedXml.js";
import type { PresetJson, PresetValueJson, StructureJson, VariableJson } from "./ast/types.js";
export const GUI_VARIABLE_TYPES = [
  "abilcmd",
  "actor",
  "actorscope",
  "aifilter",
  "animlengthquery",
  "bank",
  "bitmask",
  "bool",
  "byte",
  "camerainfo",
  "cinematic",
  "color",
  "control",
  "conversation",
  "datatable",
  "dialog",
  "difficulty",
  "doodad",
  "effecthistory",
  "fixed",
  "generichandle",
  "int",
  "marker",
  "objective",
  "order",
  "path",
  "ping",
  "planet",
  "playercolor",
  "playergroup",
  "point",
  "portrait",
  "region",
  "reply",
  "revealer",
  "sound",
  "soundlink",
  "string",
  "targetfilter",
  "text",
  "timer",
  "transmission",
  "transmissionsource",
  "trigger",
  "unit",
  "unitfilter",
  "unitgroup",
  "wave",
  "waveinfo",
  "wavetarget",
  "preset",
  "struct",
  "gamelink",
  "filepath",
  "modelanim",
  "modelcamera",
  "timeofday",
  "datetime",
  "water",
  "convstateindex",
  "convcharacter",
  "convline",
  "actormsg",
  "attributegame",
  "attributeplayer",
  "attributevalue",
  "userfield",
  "userinstance",
  "fontstyle",
  "aidef",
  "aidefwave",
  "reference",
  "catalogscope",
  "catalogfieldname",
  "catalogfieldpath",
  "catalogentry",
  "layoutframe",
  "layoutframerel",
  "charge",
  "cooldown",
  "conversationtag",
  "gameoption",
  "gameoptionvalue",
] as const;

export type GuiTypeRef = {
  library?: string;
  type?: "Preset" | "Structure";
  id?: string;
  name?: string;
};
export type GuiArraySize = number | { variable: string; library?: string };
export interface GuiMemberAccess {
  field: string;
  indices?: GuiValue[];
}
export interface GuiDefinitions {
  presets: PresetJson[];
  presetValues: PresetValueJson[];
  structures: StructureJson[];
  variables: VariableJson[];
}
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
