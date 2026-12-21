import type { BatchStep, BatchTool } from "./batchTypes.js";

// A target is a state boundary. A missing provider never authorizes a fallback.
export function routeStep(step: BatchStep, tools: ReadonlyMap<string, BatchTool>): BatchStep {
  const { target, tool, args } = step;
  if (!target) return step;
  if (!/^[a-zA-Z]\w*(?:\.\w+)*$/.test(tool) || /^(live|game|editor|modkit)\./.test(tool))
    throw Error("MCP_ROUTE_INVALID_INTENT");
  let backend = target;
  if (target === "auto") {
    if (!["placement.inspect", "terrain.inspect", "trigger.inspect"].includes(tool))
      throw Error("MCP_ROUTE_EXPLICIT_TARGET_REQUIRED");
    // A window binds the read to the open document. Never infer disk from a missing window.
    if (!args.windowId) throw Error("MCP_ROUTE_AMBIGUOUS_TARGET");
    backend = "live";
  }
  const name =
    backend === "offline"
      ? tool === "placement.inspect"
        ? "placement.scan"
        : tool
      : backend + "." + tool;
  if (!tools.has(name)) throw Error("MCP_ROUTE_UNAVAILABLE: " + name);
  return { ...step, tool: name };
}
