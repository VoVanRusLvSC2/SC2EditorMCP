import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

const day = 86400000;
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
export type Channel = "release" | "main";
export type Version = { version: string; url?: string; digest?: string; size?: number };
type Current = { version: string; folder: string; checked: number; probeHash: string };

/** Publish an immutable installation only after the tool-specific smoke test passes. */
export async function refreshRuntime(
  home: string,
  channel: Channel,
  force: boolean,
  tool: { name: string; filename: string; required?: string[] },
  resolve: (channel: Channel) => Promise<Version>,
  install: (info: Version, dir: string) => Promise<string>,
  verify: (app: string, dir: string) => Promise<string>,
) {
  const state = path.join(home, channel + ".json");
  const current: Current | undefined = await fs
    .readFile(state, "utf8")
    .then(JSON.parse)
    .catch(() => undefined);
  const cached =
    current && /^installed-[\w-]+$/.test(current.folder)
      ? path.join(home, current.folder, tool.filename)
      : undefined;
  const usable =
    cached &&
    typeof current?.probeHash === "string" &&
    (
      await Promise.all(
        (tool.required ?? []).map((file) =>
          fs.access(path.join(path.dirname(cached), file)).then(
            () => true,
            () => false,
          ),
        ),
      )
    ).every(Boolean) &&
    (await fs
      .readFile(cached)
      .then(sha)
      .catch(() => null)) === current.probeHash;
  if (
    usable &&
    current &&
    !force &&
    current.checked <= Date.now() &&
    Date.now() - current.checked < day
  )
    return { probe: cached!, version: current.version, channel, updated: false };
  await fs.mkdir(home, { recursive: true });
  const dir = await fs.mkdtemp(path.join(home, "update-"));
  try {
    const info = await resolve(channel);
    let next: Current;
    if (current && usable && current.version === info.version)
      next = { ...current, checked: Date.now() };
    else {
      const app = await install(info, dir);
      const folder = "installed-" + path.basename(dir);
      const target = path.join(home, folder);
      // Publish only the manifest after the executable passes its checks. On
      // Windows a recently launched binary can keep its parent directory locked.
      await fs.cp(app, target, { recursive: true, errorOnExist: true, force: false });
      const probeHash = await verify(target, dir).catch(async (err) => {
        await fs.rm(target, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
        throw err;
      });
      next = { version: info.version, folder, probeHash, checked: Date.now() };
    }
    const manifest = path.join(dir, "state.json");
    await fs.writeFile(manifest, JSON.stringify(next, null, 2));
    await fs.rename(manifest, state);
    return {
      probe: path.join(home, next.folder, tool.filename),
      version: next.version,
      channel,
      updated: next.folder !== current?.folder,
    };
  } catch (error) {
    if (!usable || !current || force) throw error;
    return {
      probe: cached!,
      version: current.version,
      channel,
      updated: false,
      warning:
        "Using previous " + tool.name + " after failed update: " + String(error).slice(0, 320),
    };
  } finally {
    await fs.rm(dir, { force: true, recursive: true, maxRetries: 3 }).catch(() => undefined);
  }
}
