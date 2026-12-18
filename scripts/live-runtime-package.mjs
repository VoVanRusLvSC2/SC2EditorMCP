import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import {
  cachedLiveBridge,
  cachedLiveRuntime,
  liveBinaryNames,
  liveBridgeSources,
  liveMemorySources,
  liveDigest,
} from "./live-runtime-cache.mjs";

/** Copy only the activated immutable visible adapters, never old loaded versions. */
export async function copyLiveRuntimes(source, destination, sourceDirectory) {
  for (const [manifest, resolve, names, sources] of [
    ["sc2-mcp-live-bridge.json", cachedLiveBridge, ["sc2-mcp-live.exe"], liveBridgeSources],
    ["sc2-mcp-live-memory.json", cachedLiveRuntime, liveBinaryNames, liveMemorySources],
  ]) {
    let bytes;
    try {
      bytes = await fs.readFile(path.join(source, manifest));
    } catch (error) {
      if (!sourceDirectory && error.code === "ENOENT") continue;
      throw error;
    }
    const record = JSON.parse(bytes.toString("utf8"));
    if (sourceDirectory) {
      // Release builds require both halves from the exact checkout being packaged.
      const hash = createHash("sha256");
      for (const file of sources) {
        const input = await fs.readFile(path.join(sourceDirectory, file));
        if (record.sourceFiles?.[file] !== liveDigest(input))
          throw Error("LIVE_PORTABLE_SOURCE_MISMATCH: " + file);
        hash.update(file + "\0").update(input);
      }
      if (hash.digest("hex") !== record.sourceSha256)
        throw Error("LIVE_PORTABLE_SOURCE_MISMATCH: " + manifest);
    }
    const runtime = resolve(source, record.sourceSha256);
    if (!runtime) throw Error("LIVE_PORTABLE_RUNTIME_INVALID: " + manifest);
    const target = path.join(destination, record.home);
    await fs.mkdir(target, { recursive: true });
    for (const name of names) {
      await fs.copyFile(path.join(runtime.home, name), path.join(target, name));
      if (liveDigest(await fs.readFile(path.join(target, name))) !== record.files[name])
        throw Error("LIVE_PORTABLE_RUNTIME_COPY_MISMATCH");
    }
    // Verify the complete copied set before activating its manifest.
    await fs.writeFile(path.join(destination, manifest), bytes, { flag: "wx" });
    if (!resolve(destination, record.sourceSha256))
      throw Error("LIVE_PORTABLE_RUNTIME_COPY_MISMATCH");
  }
}
