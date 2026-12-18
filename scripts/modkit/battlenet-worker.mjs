// Private IPC boundary. No credentials, account identifiers or upstream diagnostics go to the MCP process.
import process from "node:process";
import { setTimeout, clearTimeout } from "node:timers";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

const controller = new globalThis.AbortController();
let session;
async function shutdown() {
  if (controller.signal.aborted) return;
  controller.abort();
  try {
    await session?.close();
  } catch {
    // Drop backend diagnostics. Closing IPC is the only failure signal.
  } finally {
    if (process.connected) process.disconnect();
  }
}

process.once("disconnect", shutdown);
process.once("message", async ({ backend, options, region }) => {
  try {
    const { createDesktopLoginBackend } = await import(pathToFileURL(backend).href);
    controller.signal.throwIfAborted();
    // Only the isolated browser profile may persist. Never forward a ticket or the native API.
    const provider = createDesktopLoginBackend(options);
    if (!provider.supportedRegions.includes(region)) return shutdown();
    const timer = setTimeout(shutdown, 15 * 60_000);
    try {
      session = await provider.login({
        region,
        signal: controller.signal,
        browserSessionId: randomUUID(),
      });
    } finally {
      clearTimeout(timer);
    }
    if (controller.signal.aborted) return await session.close();
    if (
      session.region !== region ||
      !session.profileId ||
      !session.accountId ||
      session.signal?.aborted
    )
      return shutdown();
    session.signal?.addEventListener("abort", shutdown, { once: true });
    process.send("authenticated", (error) => {
      if (error) void shutdown();
    });
  } catch {
    await shutdown();
  }
});
