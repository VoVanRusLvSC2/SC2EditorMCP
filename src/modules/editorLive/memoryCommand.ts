import type { EditorWindow } from "./desktop.js";

export interface MemoryCommand {
  command(
    window: EditorWindow,
    operation: number,
    args?: {
      unit?: string;
      field?: string;
      expected?: string;
      value?: string;
      token?: string;
      payload?: string;
    },
  ): Promise<unknown>;
}
