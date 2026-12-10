// Describe the narrow workspace runtime that live providers use to reuse offline authoring
// tools in their staged document.

import type { Workspace } from "../../core/workspace.js";
import type { DataAuthoringReferenceResolver } from "../data/authoringValidation.js";
import type { GuiCatalogContext } from "../trigger/catalogContext.js";

export interface LiveRuntime {
  workspace: Workspace;
  call(tool: string, args: Record<string, unknown>, context?: unknown): Promise<unknown>;
  export(archive: string): Promise<unknown>;
  close(): Promise<void>;
  authorData?(script: string, file: string, resolveReferences?: DataAuthoringReferenceResolver): Promise<unknown>;
  authorUi?(script: string, file: string): Promise<unknown>;
  authorText?(script: string, locale: string): Promise<unknown>;
  author?(script: string, mode?: "plan" | "save"): Promise<unknown>;
  bindTriggerCatalog?(context: GuiCatalogContext): void;
}
export type LiveRuntimeFactory = (root: string, scope?: "trigger-library") => Promise<LiveRuntime>;
