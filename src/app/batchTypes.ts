export interface BatchTool {
  prepare?: () => Promise<void>;
  schema: { parse: (value: unknown) => unknown };
  invoke: (args: unknown, context: unknown) => Promise<unknown>;
}
export interface BatchStep {
  id: string;
  tool: string;
  target?: "offline" | "live" | "game" | "auto";
  args: Record<string, unknown>;
  select?: string[];
}
