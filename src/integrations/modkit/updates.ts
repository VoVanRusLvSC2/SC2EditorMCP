import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { projectPath } from "../../core/paths.js";
import { dependencyFile, modkitVersion, researchVersion } from "../encounter.js";
import type { ModkitIntegration } from "./runtime.js";

type Receipt = Record<string, unknown>;
type Candidate = { version: string; revision: string; sha256: string; bytes: number };
const missing = (e: unknown) =>
  (e as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : "unreadable";
async function metadata(file: string, limit: number, exact = false) {
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.size > limit || (exact && stat.size !== limit))
    throw Error("INVALID_METADATA");
  return fs.readFile(file);
}
async function document(file: string): Promise<Receipt> {
  const value = JSON.parse((await metadata(file, 65536)).toString("utf8"));
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("INVALID_METADATA");
  return value;
}

// Receipt comparisons are intentionally separate from executable integrity checks at use.
export async function inspectReceipt(
  file: string,
  key: string,
  expected?: string,
  constraints: Receipt = {},
) {
  try {
    const data = await document(file);
    const value = data[key];
    if (typeof value !== "string" || !/^[a-zA-Z0-9._+-]{1,96}$/.test(value))
      return { state: "invalid" };
    const matches = Object.entries(constraints).every(([k, v]) => data[k] === v);
    return {
      reported: value,
      state:
        expected === undefined
          ? "reported_only"
          : expected === value && matches
            ? "receipt_matches"
            : "mismatch",
    };
  } catch (error) {
    return { state: missing(error) };
  }
}

export async function sourceState(file: string, pin: Candidate) {
  try {
    if (!Number.isSafeInteger(pin.bytes) || pin.bytes < 62 || pin.bytes > 32 * 1024 * 1024)
      return "invalid";
    const bytes = await metadata(file, pin.bytes, true);
    const end = bytes.length - 62;
    return createHash("sha256").update(bytes).digest("hex") === pin.sha256 &&
      bytes.readUInt32LE(end) === 0x06054b50 &&
      bytes.readUInt16LE(end + 20) === 40 &&
      bytes.subarray(-40).toString("utf8") === pin.revision
      ? "verified_source_only"
      : "invalid";
  } catch (error) {
    return missing(error);
  }
}

export async function offlineUpdates(integration: Pick<ModkitIntegration, "provenance">) {
  const [local, registry, editor, game] = await Promise.all([
    integration.provenance(),
    document(projectPath("scripts/modkit/pins.json")),
    document(projectPath("native-toolkit-release.json")),
    document(projectPath("game-toolkit-release.json")),
  ]);
  const pins = registry.pins as Record<string, string>;
  const env = process.env;
  const candidate = game.sourceCandidate as Candidate;
  const editorPin = String(editor.version),
    gamePin = "v" + game.version;
  const editorHome =
    env.SC2_NATIVE_TOOLKIT_HOME ?? projectPath(".native-toolkit-runtime/" + editorPin);
  const gameHome =
    env.SC2_GAME_TOOLKIT_HOME ??
    projectPath(
      ".game-toolkit-runtime/" + game.version + "/" + path.basename(String(game.asset), ".zip"),
    );
  const helperChannel = env.SC2_DATA_HELPER_CHANNEL === "main" ? "main" : "release";
  const channel = env.SC2_LOCALIZER_CHANNEL === "main" ? "main" : "release";
  const [native, gameRuntime, galaxy, helper, localizer, source] = await Promise.all([
    inspectReceipt(path.join(editorHome, "sc2-mcp-runtime.json"), "version", editorPin, {
      nativeProtocol: editor.nativeProtocol,
      archiveSha256: editor.archiveSha256,
    }),
    inspectReceipt(path.join(gameHome, "sc2-game-runtime.json"), "releaseTag", gamePin, {
      zipSha256: game.archiveSha256,
    }),
    inspectReceipt(
      env.SC2_GALAXY_TOOLKIT_CONFIG ?? projectPath("dist-runtime/galaxy-toolkit.json"),
      "revision",
    ),
    inspectReceipt(
      path.join(
        env.SC2_DATA_HELPER_HOME ?? projectPath(".data-helper-runtime"),
        helperChannel + ".json",
      ),
      "version",
    ),
    inspectReceipt(
      path.join(env.SC2_LOCALIZER_HOME ?? projectPath(".localizer-runtime"), channel + ".json"),
      "version",
    ),
    sourceState(
      projectPath(".game-toolkit-runtime/sources/" + candidate.revision + ".zip"),
      candidate,
    ),
  ]);
  return {
    offline: true,
    upstreamChecked: false,
    restartRequired: local.restartRequired,
    components: {
      blizzard: { pin: pins.blizzard, ...local.capabilities.terrain },
      core: { pin: pins.core, ...local.capabilities.catalog },
      encounter: { pin: modkitVersion, state: dependencyFile("modkit.cjs").state },
      sc2Ida: { pin: researchVersion, state: dependencyFile("reference.json").state },
      editorToolkit: { pin: editorPin, protocol: editor.nativeProtocol, ...native },
      gameToolkit: {
        pin: gamePin,
        ...gameRuntime,
        configured: !!env.SC2_GAME_TOOLKIT_HOME,
        candidate: {
          version: candidate.version,
          revision: candidate.revision,
          state: source,
          installable: false,
          action:
            "Require reviewed release archive and manifest hashes before changing the runtime pin",
        },
      },
      galaxyToolkit: galaxy,
      dataHelper: { channel: helperChannel, externalProbe: !!env.SC2_DATA_HELPER_PROBE, ...helper },
      localizationEditor: { channel, ...localizer },
    },
  };
}
