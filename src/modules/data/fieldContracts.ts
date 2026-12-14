export type DataScalar = string | number | boolean;

export interface DataFieldPathSegment {
  ordinal?: number;
  name: string;
  index?: string;
}

export interface DataField {
  ordinal?: number;
  sourceSpan?: { start: number; end: number };
  path: string;
  name: string;
  index?: string;
  value?: string;
  link?: string;
  attrs: Record<string, string>;
  children: DataField[];
  sourcePath: string;
  rawSource?: string;
}

export interface DataObject {
  objectIdentity?: { domain?: string; id?: string };
  declarationKey?: { file: string; start: number };
  tokens?: Record<string, string>;
  tokenTypes?: Record<string, string>;
  ctype: string;
  domain?: string;
  id?: string;
  parent?: string;
  isDefault: boolean;
  attrs: Record<string, string>;
  fields: DataField[];
  sourcePath: string;
  rawSource?: string;
}

export interface DataReference {
  file: string;
  object: string;
  path: string;
  carrier: string;
  rule?: { schemaSha256?: string; ownerType: string; member: string; source: string };
  rewritePolicy?: "exactSpan" | "unknown" | "readOnly";
  inheritedFrom?: { object: string; file: string };
  rawExpression?: string;
  resolution?: "resolved" | "unknown";
  sourceSpan?: { start: number; end: number };
  value: string;
  targetDomain?: string;
  targetType?: string;
  evidence: "NATIVE_TYPED_ATTRIBUTE" | "TARGET_TYPE_UNRESOLVED";
}

export interface DataDiagnostic {
  level: "L1" | "L2" | "L3" | "L4" | "L5" | "L6";
  severity: "error" | "warning" | "info";
  code: string;
  message: string;
  file: string;
  path: string;
  reference?: { kind: string; value: string };
}

export interface DataValidationReport {
  validationScope?: string;
  semanticCoverage?: "PARTIAL";
  unresolvedRules?: string[];
  valid: boolean;
  errors: number;
  warnings: number;
  levels: Record<
    "L1" | "L2" | "L3" | "L4" | "L5" | "L6",
    "PASS" | "FAIL" | "UNAVAILABLE" | "UNTESTED"
  >;
  diagnostics: DataDiagnostic[];
}

export interface DataNativeFieldSpec {
  name: string;
  index?: string | number;
  value?: DataScalar;
  link?: string;
  attrs?: Record<string, DataScalar>;
  children?: DataNativeFieldSpec[];
}

export interface DataTextureVitalLayerSpec {
  slot: string;
  healthyFile: string;
  damagedFile: string;
}

export type DataObjectSelector = string | { id: string; ctype?: string; domain?: string };
