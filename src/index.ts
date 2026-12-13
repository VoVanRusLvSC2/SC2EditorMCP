import { serveStdio } from "@modelcontextprotocol/server/stdio";

import { resolveModuleSelection } from "./app/moduleSelection.js";

const selection = resolveModuleSelection();
const root = process.env.SC2_UI_ROOT ?? process.cwd();
async function startup() {
  if (selection.profile === "minimal" || selection.profile === "focused-data") {
    const { minimalSession } = await import("./app/minimal.js");
    return minimalSession(root, selection);
  }
  if (
    (selection.profile === "workflow" || selection.profile === "all") &&
    process.env.SC2_MCP_EAGER !== "1" &&
    !selection.unknown.length
  ) {
    const { indexedSession } = await import("./app/indexedSession.js");
    const indexed = await indexedSession(root, selection);
    if (indexed) return indexed;
  }
  const [{ createProject }, { createProjectServer }] = await Promise.all([
    import("./app/project.js"),
    import("./app/server.js"),
  ]);
  const project = await createProject(root, {
    loadUiSchema: selection.modules.has("ui"),
    selection,
  });
  return {
    workspace: project.workspace,
    close: project.close,
    server: () => createProjectServer(project),
  };
}
const project = await startup();
// stdout is reserved for MCP protocol traffic.
console.error(
  `[sc2editor-mcp] workspace: ${project.workspace.root}; profile=${selection.profile}; modules=${[...selection.modules].join(",")}; shared transaction coordinator`,
);
const handle = serveStdio(project.server);
let closing = false;
const close = async () => {
  if (closing) return;
  closing = true;
  try {
    await project.close();
  } finally {
    await handle.close();
  }
};
process.stdin.once("end", () => {
  void close().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
});
process.once("SIGINT", () => {
  void close().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
});
process.once("SIGTERM", () => {
  void close().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
});
