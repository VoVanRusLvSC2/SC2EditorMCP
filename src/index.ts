import { serveStdio } from "@modelcontextprotocol/server/stdio";

import { resolveModuleSelection } from "./app/moduleSelection.js";

if (process.env.SC2_BENCH_REPEATS) performance.mark("sc2.entry");
const selection = resolveModuleSelection();
const root = process.env.SC2_UI_ROOT ?? process.cwd();
async function startup() {
  if (selection.profile === "minimal" || selection.profile === "focused-data") {
    const { minimalSession } = await import("./app/minimal.js");
    if (process.env.SC2_BENCH_REPEATS) performance.mark("sc2.minimal");
    return minimalSession(root, selection);
  }
  if (
    selection.profile === "editor-live" &&
    process.env.SC2_MCP_EAGER !== "1" &&
    !selection.unknown.length
  ) {
    const { editorLiveSession } = await import("./app/editorLiveSession.js");
    const session = await editorLiveSession(root, selection);
    if (session) {
      if (process.env.SC2_BENCH_REPEATS) performance.mark("sc2.editorLive");
      return session;
    }
  }
  if (
    (selection.profile === "workflow" || selection.profile === "all") &&
    process.env.SC2_MCP_EAGER !== "1" &&
    !selection.unknown.length
  ) {
    const { indexedSession } = await import("./app/indexedSession.js");
    if (process.env.SC2_BENCH_REPEATS) performance.mark("sc2.indexed");
    const indexed = await indexedSession(root, selection);
    if (indexed) return indexed;
  }
  const [{ createProject }, { createProjectServer }] = await Promise.all([
    import("./app/project.js"),
    import("./app/server.js"),
  ]);
  if (process.env.SC2_BENCH_REPEATS) performance.mark("sc2.eager");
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
if (process.env.SC2_BENCH_REPEATS) performance.mark("sc2.start");
const project = await startup();
// stdout is reserved for MCP protocol traffic.
console.error(
  `[sc2editor-mcp] workspace: ${project.workspace.root}; profile=${selection.profile}; modules=${[...selection.modules].join(",")}; shared transaction coordinator`,
);
if (process.env.SC2_BENCH_REPEATS) performance.mark("sc2.ready");
const handle = serveStdio(project.server);
if (process.env.SC2_BENCH_REPEATS) performance.mark("sc2.registered");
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
