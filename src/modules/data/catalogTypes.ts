import type { DataDocument } from "./document.js";
export interface CatalogCoverageIssue {
  file: string;
  code: string;
  reason: string;
}
export type CatalogRecords = CatalogRecord[] & { issues: CatalogCoverageIssue[] };
export interface CatalogRecord {
  file: string;
  absolute: string;
  layer: "workspace" | "dependency";
  provenance: string[];
  document: DataDocument;
  engineActive?: boolean;
  activationMode?: string;
  activationWarnings?: string[];
  dependencyAvailability?: string;
  declarationOrder?: number;
}

export interface CatalogInput {
  documents: { file: string; layer: string; xml: string }[];
  domain: string;
  id: string;
  owner?: { domain: string; id: string; field: string };
  mode: "card" | "graph";
  complete: boolean;
  locale: string;
  strings?: string;
}
