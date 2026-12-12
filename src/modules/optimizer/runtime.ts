import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod/v4";

const run = promisify(execFile);
const repo = "VoVanRusLvSC2/StarCraft-II-Data-Helper";
const server = fileURLToPath(new URL("../../../", import.meta.url));
const exe = "SC2DataCollectionProbe.exe";
const day = 86400000;
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
type Channel = "release" | "main";
type Version = { version: string; url?: string; digest?: string; size?: number };
type Current = { version: string; folder: string; checked: number; probeHash: string };
const runtime = () =>
  path.resolve(process.env.SC2_DATA_HELPER_HOME || path.join(server, ".data-helper-runtime"));

async function get(url: string, timeout: number) {
  const response = await fetch(url, {
    headers: { "User-Agent": "SC2EditorMCP-Data-Helper" },
    signal: AbortSignal.timeout(timeout),
  });
  if (!response.ok) throw Error("Data Helper GitHub HTTP " + response.status);
  return response;
}
export function newestRelease(data: unknown): Version {
  // GitHub /latest omits prereleases even when they are the only compatible builds.
  const list = z
    .array(
      z.object({
        draft: z.boolean(),
        tag_name: z.string(),
        published_at: z.string().nullable(),
        assets: z.array(
          z.object({
            name: z.string(),
            digest: z.string().nullish(),
            size: z.number(),
            browser_download_url: z.string(),
          }),
        ),
      }),
    )
    .parse(data);
  for (const entry of list
    .filter((e) => !e.draft && e.published_at)
    .sort((a, b) => Date.parse(b.published_at!) - Date.parse(a.published_at!))) {
    if (!/^v[0-9][a-z0-9.-]*$/i.test(entry.tag_name)) continue;
    const asset = entry.assets.find((a) => /^SC2DataHelper-[\w.-]+-win64\.zip$/i.test(a.name));
    if (!asset) continue;
    const url =
      "https://github.com/" + repo + "/releases/download/" + entry.tag_name + "/" + asset.name;
    if (
      asset.browser_download_url !== url ||
      !/^sha256:[a-f0-9]{64}$/.test(asset.digest ?? "") ||
      asset.size <= 0 ||
      asset.size > 512 * 1024 * 1024
    )
      throw Error("Unverified Data Helper release metadata");
    return { version: entry.tag_name, url, digest: asset.digest!.slice(7), size: asset.size };
  }
  throw Error("No Data Helper portable release found");
}
async function resolveVersion(channel: Channel): Promise<Version> {
  const base = "https://api.github.com/repos/" + repo;
  if (channel === "release")
    return newestRelease(await (await get(base + "/releases?per_page=20", 15000)).json());
  const { sha: version } = z
    .object({ sha: z.string().regex(/^[a-f0-9]{40}$/) })
    .parse(await (await get(base + "/commits/main", 15000)).json());
  return { version };
}
async function unpack(info: Version, dir: string) {
  const bytes = Buffer.from(await (await get(info.url!, 180000)).arrayBuffer());
  if (bytes.length !== info.size || sha(bytes) !== info.digest)
    throw Error("Data Helper archive SHA-256 mismatch");
  const file = path.join(dir, "release.zip");
  await fs.writeFile(file, bytes);
  const tar = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe");
  const { stdout } = await run(tar, ["-tf", file], {
    windowsHide: true,
    maxBuffer: 8 * 1024 * 1024,
  });
  const entries = stdout
    .split(/\r?\n/)
    .filter(Boolean)
    .map((s) => s.replaceAll("\\", "/"));
  const found = entries.filter((s) => path.posix.basename(s) === exe);
  if (
    found.length !== 1 ||
    entries.some((s) => s.startsWith("/") || s.includes(":") || s.split("/").includes(".."))
  )
    throw Error("Unexpected Data Helper portable archive");
  const extracted = path.join(dir, "portable");
  await fs.mkdir(extracted);
  await run(tar, ["-xf", file, "-C", extracted], { windowsHide: true, timeout: 120000 });
  await fs.unlink(file);
  return path.join(extracted, path.posix.dirname(found[0]));
}
async function buildMain(info: Version, dir: string) {
  const source = path.join(dir, "source"),
    build = path.join(dir, "build");
  const options = {
    windowsHide: true,
    timeout: 900000,
    maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  };
  await run(
    "git",
    ["clone", "--depth=1", "--branch", "main", "https://github.com/" + repo + ".git", source],
    options,
  );
  const { stdout } = await run("git", ["-C", source, "rev-parse", "HEAD"], options);
  if (stdout.trim() !== info.version)
    throw Error("Data Helper main changed during download. Retry the update.");
  const qt = process.env.QTDIR;
  const cmake = process.env.CMAKE_COMMAND || "cmake";
  await run(
    cmake,
    [
      "-S",
      source,
      "-B",
      build,
      "-DCMAKE_BUILD_TYPE=Release",
      ...(qt ? ["-DCMAKE_PREFIX_PATH=" + qt] : []),
    ],
    options,
  );
  await run(
    cmake,
    [
      "--build",
      build,
      "--config",
      "Release",
      "--target",
      "SC2DataCollectionProbe",
      "--parallel",
      "3",
    ],
    options,
  );
  const bin = await fs.access(path.join(build, "Release", exe)).then(
    () => path.join(build, "Release"),
    () => build,
  );
  const app = path.join(dir, "portable");
  await fs.mkdir(app);
  await fs.copyFile(path.join(bin, exe), path.join(app, exe));
  // CMake puts the schema, type index, link rules and GUI bindings next to
  // the configuration files. Without these the native analyzer runs in partial mode.
  await fs.cp(path.join(build, "resources"), path.join(app, "resources"), { recursive: true });
  await fs.cp(path.join(build, "scripts"), path.join(app, "scripts"), { recursive: true });
  await run(
    qt ? path.join(qt, "bin", "windeployqt.exe") : "windeployqt.exe",
    ["--release", "--no-translations", path.join(app, exe)],
    options,
  );
  return app;
}
async function smoke(app: string, dir: string) {
  const probe = path.join(app, exe);
  const fixture = path.join(dir, "check.SC2Map"),
    data = path.join(fixture, "Base.SC2Data", "GameData");
  await fs.mkdir(data, { recursive: true });
  await fs.writeFile(
    path.join(data, "UnitData.xml"),
    '<Catalog><CUnit id="Check"/><CDataCollectionUnit id="Group"/><CEffectDamage id="UnusedProbe"/></Catalog>',
  );
  const request = path.join(dir, "request.json");
  const call = async (args: string[]) =>
    JSON.parse((await run(probe, args, { cwd: app, windowsHide: true, timeout: 30000 })).stdout);
  const layout = await call(["--family-layout", fixture]);
  if (!layout.dryRun || !layout.catalogs?.length || layout.manifest !== "GameData.xml")
    throw Error("Family layout self-test failed");
  for (const action of ["unused", "collectionAdd"]) {
    await fs.writeFile(
      request,
      JSON.stringify({
        action,
        objects: action === "unused" ? [] : ["Unit,Check"],
        collection: "Group",
        dryRun: true,
      }),
    );
    const report = await call(["--catalog-action", fixture, request]);
    if (
      !report.dryRun ||
      (action === "unused"
        ? report.allowed !== true ||
          !Array.isArray(report.candidates) ||
          !report.candidates.includes("Effect,UnusedProbe")
        : !report.added?.includes("Unit,Check"))
    )
      throw Error("Data Helper self-test failed for " + action);
  }
  return sha(await fs.readFile(probe));
}

export async function refresh(
  home: string,
  channel: Channel,
  force: boolean,
  resolve = resolveVersion,
  install = async (info: Version, dir: string) => {
    const app = channel === "release" ? await unpack(info, dir) : await buildMain(info, dir);
    return app;
  },
  verify = smoke,
) {
  const state = path.join(home, channel + ".json");
  const current: Current | undefined = await fs
    .readFile(state, "utf8")
    .then(JSON.parse)
    .catch(() => undefined);
  const cached =
    current && /^installed-[\w-]+$/.test(current.folder)
      ? path.join(home, current.folder, exe)
      : undefined;
  const usable =
    cached &&
    (channel !== "main" ||
      (await fs.access(path.join(path.dirname(cached), "resources", "catalogsData.xsd")).then(
        () => true,
        () => false,
      ))) &&
    (await fs
      .readFile(cached)
      .then(sha)
      .catch(() => null)) === current!.probeHash;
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
      probe: path.join(home, next.folder, exe),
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
      warning: "Using previous Data Helper after failed update: " + String(error).slice(0, 320),
    };
  } finally {
    await fs.rm(dir, { force: true, recursive: true, maxRetries: 3 }).catch(() => undefined);
  }
}

let retry: { state: Awaited<ReturnType<typeof refresh>>; until: number; home: string } | undefined;
let check: Promise<Awaited<ReturnType<typeof refresh>>> | undefined;

export async function optimizerRuntime(force = false) {
  const config = path.join(server, ".sc2-data-helper-probe");
  const pin =
    process.env.SC2_DATA_HELPER_PROBE ??
    (
      await fs.readFile(config, "utf8").catch((e) => {
        if (e.code !== "ENOENT") throw e;
        return "";
      })
    ).trim();
  if (pin) {
    if (!path.isAbsolute(pin)) throw Error("SC2_DATA_HELPER_PROBE must be an absolute path");
    await fs.access(pin);
    return { probe: pin, channel: "local", version: "pinned", updated: false };
  }
  const channel = z
    .enum(["release", "main"])
    .parse(process.env.SC2_DATA_HELPER_CHANNEL || "release");
  if (process.platform !== "win32")
    throw Error("Set SC2_DATA_HELPER_PROBE to a local build outside Windows.");
  if (
    !force &&
    retry &&
    retry.home === runtime() &&
    retry.state.channel === channel &&
    Date.now() < retry.until
  )
    return retry.state;
  if (!check)
    check = refresh(runtime(), channel, force).finally(() => {
      check = undefined;
    });
  const state = await check;
  retry = state.warning ? { state, until: Date.now() + 300000, home: runtime() } : undefined;
  if (state.warning) console.error("[optimizer]", state.warning);
  return state;
}
