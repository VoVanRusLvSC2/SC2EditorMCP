import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { z } from "zod/v4";
import { refreshRuntime, type Channel, type Version } from "../../core/runtimeCache.js";

const run = promisify(execFile);
const repo = "VoVanRusLvSC2/Localization-Editor-SC2-KSP";
const upstream = "https://github.com/" + repo + ".git";
const server = fileURLToPath(new URL("../../../", import.meta.url));
const bridge = path.join(server, "scripts/localization/Sc2Localize.java");
const filename = "localizer.jar";
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const options = { windowsHide: true, timeout: 90000, maxBuffer: 8 * 1024 * 1024 };
const gitOptions = { ...options, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } };

export const providers = [
  "glossary",
  "GOOGLE_WEB_FREE",
  "GOOGLE_CLOUD",
  "DEEPL_FREE",
  "LIBRE_TRANSLATE",
  "GEMINI",
  "SILICONFLOW",
  "SILICONFLOW_DEEPSEEK_V3",
  "SILICONFLOW_M2M100",
  "CLOUDFLARE_M2M100",
] as const;
export type TranslationRequest = {
  source: string;
  target: string;
  provider: (typeof providers)[number];
  items: { key: string; text: string }[];
};
const rows = z.array(z.object({ value: z.string().optional(), via: z.string() }));

async function invoke(jar: string, input: TranslationRequest) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sc2-localize-"));
  try {
    await fs.writeFile(path.join(dir, "request.json"), JSON.stringify(input), { mode: 0o600 });
    // Isolate upstream settings and caches from both the desktop editor and the project.
    await run(
      "java",
      [
        "-Djava.awt.headless=true",
        "-Duser.home=" + dir,
        "-Dfile.encoding=UTF-8",
        "-cp",
        jar,
        "Sc2Localize",
        "request.json",
        "response.json",
      ],
      {
        ...options,
        cwd: dir,
        env: { ...process.env, LOCALAPPDATA: dir, APPDATA: dir },
        timeout: 900000,
      },
    ).catch((error) => {
      if (error.code === "ENOENT") throw Error("Install Java 17+ on PATH");
      throw Error(
        "Localization Editor failed for " +
          input.provider +
          ". Check service availability, credentials and Java 17+.",
      );
    });
    const output = rows.parse(
      JSON.parse(await fs.readFile(path.join(dir, "response.json"), "utf8")),
    );
    if (output.length !== input.items.length)
      throw Error("Localization Editor returned an incomplete result");
    return output;
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

async function resolveVersion(channel: Channel): Promise<Version> {
  let ref = "main";
  if (channel === "release") {
    const response = await fetch("https://api.github.com/repos/" + repo + "/releases/latest", {
      headers: { "User-Agent": "SC2EditorMCP-Localizer" },
      signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) throw Error("Localization Editor GitHub HTTP " + response.status);
    ref = z
      .object({
        tag_name: z.string().regex(/^v?[0-9][a-zA-Z0-9.-]*$/),
        draft: z.literal(false),
        prerelease: z.literal(false),
      })
      .parse(await response.json()).tag_name;
  }
  const exact = ref === "main" ? "refs/heads/main" : "refs/tags/" + ref;
  const remote = await run(
    "git",
    ["ls-remote", "--exit-code", upstream, exact, exact + "^{}"],
    gitOptions,
  );
  const refs = new Map(
    remote.stdout
      .trim()
      .split(/\r?\n/)
      .map((line) => {
        const [sha, name] = line.split("\t");
        return [name, sha] as const;
      }),
  );
  const digest = z
    .string()
    .regex(/^[0-9a-f]{40}$/)
    .parse(refs.get(exact + "^{}") ?? refs.get(exact));
  return { version: ref === "main" ? digest : ref, digest };
}

async function install(info: Version, dir: string) {
  const source = path.join(dir, "source"),
    app = path.join(dir, "app"),
    classes = path.join(dir, "classes");
  const jar = path.join(app, filename);
  const ref = info.version === info.digest ? "main" : info.version;
  await run(
    "git",
    ["clone", "--quiet", "--depth", "1", "--branch", ref, upstream, source],
    gitOptions,
  );
  const head = await run("git", ["rev-parse", "HEAD"], { ...gitOptions, cwd: source });
  if (head.stdout.trim() !== info.digest)
    throw Error("Localization Editor revision changed during installation");
  const java = await run("java", ["-XshowSettings:properties", "-version"], options);
  const javaHome = /java\.home = (.+)/.exec(java.stderr)?.[1]?.trim();
  if (!javaHome) throw Error("Install JDK 17+ on PATH");
  const maven = ["-q", "-B", "-Dmaven.test.skip=true", "compile", "jar:jar", "shade:shade"];
  const windows = process.platform === "win32";
  // Skip the package phase: the desktop project also builds an interactive installer.
  await run(
    windows ? (process.env.ComSpec ?? "cmd.exe") : "mvn",
    windows ? ["/d", "/c", "mvn.cmd", ...maven] : maven,
    { ...options, cwd: source, env: { ...process.env, JAVA_HOME: javaHome }, timeout: 600000 },
  ).catch(() => {
    throw Error(
      "Could not build Localization Editor. Check Maven, JDK 17+ and dependency downloads.",
    );
  });
  const target = path.join(source, "target");
  const jars = (await fs.readdir(target)).filter((file) =>
    /^Localization_Editor_SC2_KSP-[\w.-]+\.jar$/.test(file),
  );
  if (jars.length !== 1) throw Error("Expected one Localization Editor application JAR");
  await fs.mkdir(app);
  await fs.mkdir(classes);
  await fs.copyFile(path.join(target, jars[0]), jar);
  await run(
    "javac",
    ["--release", "17", "-proc:none", "-encoding", "UTF-8", "-cp", jar, "-d", classes, bridge],
    options,
  );
  await run("jar", ["--update", "--file", jar, "-C", classes, "."], options);
  return app;
}

async function verify(app: string) {
  const jar = path.join(app, filename);
  const result = await invoke(jar, {
    source: "enUS",
    target: "ruRU",
    provider: "glossary",
    items: [{ key: "Probe", text: "Armor" }],
  });
  if (result[0].via !== "glossary" || !result[0].value || result[0].value === "Armor")
    throw Error("Localization Editor glossary self-test failed");
  return sha(await fs.readFile(jar));
}

type Runtime = Awaited<ReturnType<typeof refreshRuntime>>;
const checks = new Map<string, Promise<Runtime>>();
let retry: { key: string; until: number; state: Runtime } | undefined;

export async function localizerRuntime(force = false) {
  const channel = z.enum(["release", "main"]).parse(process.env.SC2_LOCALIZER_CHANNEL || "release");
  const home = path.resolve(
    process.env.SC2_LOCALIZER_HOME || path.join(server, ".localizer-runtime"),
    sha(await fs.readFile(bridge)).slice(0, 16),
  );
  const key = path.join(home, channel);
  if (!force && retry?.key === key && Date.now() < retry.until) return retry.state;
  let check = checks.get(key);
  if (!check) {
    check = refreshRuntime(
      home,
      channel,
      force,
      { name: "Localization Editor", filename },
      resolveVersion,
      install,
      verify,
    ).finally(() => checks.delete(key));
    checks.set(key, check);
  }
  const state = await check;
  retry = state.warning ? { state, key, until: Date.now() + 300000 } : undefined;
  return state;
}

export async function translate(input: TranslationRequest) {
  const { probe, ...runtime } = await localizerRuntime();
  return { runtime, rows: await invoke(probe, input) };
}
