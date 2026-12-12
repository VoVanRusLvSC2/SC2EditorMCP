// Register Live schemas and dispatch to the current workspace providers. Keep tool
// descriptions aligned with the checks enforced by the provider.

import { CallToolResultSchema } from "@modelcontextprotocol/core";

export const result = (value: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(value) }],
});
export const forwardedResult = (value: unknown) =>
  value && typeof value === "object" && "content" in value
    ? CallToolResultSchema.parse(value)
    : result(value);
