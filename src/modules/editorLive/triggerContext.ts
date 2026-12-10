// Resolve the exact document's module before reading or editing it. Opening a related module
// is asynchronous and requires a fresh window check.

import { currentDocumentMatches } from "./documentIdentity.js";
import type { EditorWindow } from "./desktop.js";
import { NativeMemoryTimeout, type MemoryDesktop } from "./memoryDesktop.js";
import { withEditorLease } from "./editorLease.js";

export async function readOwnedTriggerDialog(
  desktop: MemoryDesktop, window: EditorWindow, token: string, pause: (ms: number) => Promise<void>,
) {
  try {
    return await desktop.command(window, 52, { token });
  } catch (error) {
    if (!(error instanceof NativeMemoryTimeout) || error.operation !== 52) throw error;
    await pause(100);
    return desktop.command(window, 52, { token });
  }
}

/** Bind a chat/module window to the same document's native Trigger Editor. */
export async function resolveTriggerContext(
  desktop: MemoryDesktop,
  target: { archive: string; windowId: string },
  pause: (ms: number) => Promise<void>,
) {
  return resolveEditorModuleContext(desktop, target, pause, "Triggers");
}
export async function resolveEditorModuleContext(
  desktop: MemoryDesktop,
  target: { archive: string; windowId: string },
  pause: (ms: number) => Promise<void>,
  module: "Triggers" | "Data" | "Terrain" | "UI" | "Text" | "Import",
) {
  let windows = await desktop.windows();
  const source = windows.find((w) => w.windowId === target.windowId);
  if (
    !source ||
    !/^(AI(?: Assistant)?|Terrain|Data|Triggers|UI|Text|Import) - \[/.test(source.title) ||
    !(await currentDocumentMatches(desktop, source, target.archive))
  )
    throw Error("LIVE_TRIGGER_SOURCE_DOCUMENT_CHANGED");
  const sameProcess = (w: EditorWindow) =>
    w.processId === source.processId && w.processStart === source.processStart;
  // Titles alone are insufficient when several Editor processes/maps are open.
  const related = async (module: string) => {
    const found: EditorWindow[] = [];
    for (const w of windows)
      if (
        sameProcess(w) &&
        w.title.startsWith(module + " - [") &&
        (w.windowId === source.windowId || await currentDocumentMatches(desktop, w, target.archive))
      )
        found.push(w);
    if (found.length > 1) throw Error("LIVE_TRIGGER_MODULE_AMBIGUOUS");
    return found[0];
  };
  let trigger = await related(module);
  if (trigger) {
    if (!trigger.enabled) throw Error("LIVE_TRIGGER_USER_DIALOG_PRESENT");
    return trigger;
  }
  const terrain = await related("Terrain");
  const host =
    terrain ?? (/^(Triggers|Data|UI|Text|Import) - \[/.test(source.title) ? source : undefined);
  if (!source.enabled || !host?.enabled)
    throw Error("LIVE_TRIGGER_USER_DIALOG_OR_TERRAIN_UNAVAILABLE");
  await withEditorLease(host, async () => {
    const current = desktop.window
      ? await desktop.window(host.windowId)
      : (await desktop.windows()).find((w) => w.windowId === host.windowId);
    if (
      !current?.enabled ||
      !sameProcess(current) ||
      !(await currentDocumentMatches(desktop, current, target.archive))
    )
      throw Error("LIVE_TRIGGER_SOURCE_DOCUMENT_CHANGED");
    const operation = terrain ? 31 : 50;
    try {
      const result = (await desktop.command(current, operation, { field: "module", unit: module })) as {
        moduleRequested?: string;
        error?: string;
      };
      if (result.error || result.moduleRequested !== module)
        throw Error(result.error ?? "LIVE_TRIGGER_MODULE_OPEN_UNCONFIRMED");
    } catch (error) {
      if ((module !== "Triggers" && module !== "Text") || !(error instanceof NativeMemoryTimeout) ||
          error.operation !== operation || error.field !== "module" || error.nativeState !== 1)
        throw error;
      // The original command started. Only observe whether its exact module opens.
    }
  });
  // Opening a module is asynchronous; rediscover its actual document-bound
  // window rather than assuming the original chat window is the target.
  for (let i = 0; i < 50; i++) {
    windows = await desktop.windows();
    trigger = await related(module);
    if (trigger) {
      if (!trigger.enabled) throw Error("LIVE_TRIGGER_USER_DIALOG_PRESENT");
      return trigger;
    }
    await pause(100);
  }
  throw Error("LIVE_TRIGGER_MODULE_OPEN_UNCONFIRMED");
}
