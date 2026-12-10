import { promises as fs } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { aiButtonFilesFor, aiButtonDigest, aiButtonBuildId, inspectAiButtonModule } from "./ai-button-module.mjs";

if (process.platform !== "win32") throw Error("AI_BUTTON_WINDOWS_REQUIRED");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pin = JSON.parse(await fs.readFile(path.join(root, "ai-button-release.json"), "utf8"));
const source = path.resolve(
  process.argv[2] ?? process.env.SC2_AI_BUTTON_SOURCE ?? path.join(root, "work/ai-button-source"),
);
const buildId = aiButtonBuildId(pin);
const output = path.join(root, "native/bin/windows-x64/ai-button", buildId);
const git = (...args) =>
  execFileSync("git", ["-C", source, ...args], { encoding: "utf8", windowsHide: true }).trim();
try {
  await fs.access(source);
} catch (error) {
  if (error.code !== "ENOENT") throw error;
  await fs.mkdir(path.dirname(source), { recursive: true });
  execFileSync("git", ["clone", "--no-checkout", pin.repository, source], {
    stdio: "inherit",
    windowsHide: true,
  });
  git("checkout", "--detach", pin.revision);
}
if (
  git("rev-parse", "HEAD") !== pin.revision ||
  git("status", "--porcelain", "--untracked-files=no")
)
  throw Error("AI_BUTTON_PINNED_CLEAN_SOURCE_REQUIRED");
try {
  const existing = await inspectAiButtonModule(output);
  if (aiButtonBuildId(existing) !== buildId) throw Error("AI_BUTTON_EXISTING_MODULE_VERSION_DIFFERS");
  process.stdout.write(JSON.stringify({ output, reused: true, revision: pin.revision }) + "\n");
} catch (error) {
  // Refuse to replace any existing module, including a corrupt or loaded one.
  if (error.code !== "ENOENT") throw error;
  try {
    await fs.access(output);
    throw Error("AI_BUTTON_OUTPUT_ALREADY_EXISTS", { cause: error });
  } catch (missing) {
    if (missing.code !== "ENOENT") throw missing;
  }
  const patches = [];
  if (pin.supportedEditorVersions) patches.push("ai-button-98745.patch");
  if (pin.windowLayout === "right-sidebar-v1") {
    patches.push("ai-button-sidebar.patch");
  } else if (pin.windowLayout) {
    for (const [layout, patch] of [
      ["embedded-panel-v2", "ai-button-embedded.patch"],
      ["embedded-workspace-v3", "ai-button-workspace.patch"],
      ["embedded-workspace-v4", "ai-button-active-highlight.patch"],
      ["embedded-workspace-v5", "ai-button-trigger-expression.patch"],
      ["embedded-workspace-v6", "ai-button-proportional-workspace.patch"],
      ["embedded-workspace-v7", "ai-button-composer.patch"],
      ["embedded-workspace-v8", "ai-button-readable-columns.patch"],
      ["embedded-workspace-v9", "ai-button-live-controls.patch"],
    ]) {
      patches.push(patch);
      if (pin.windowLayout === layout) break;
    }
  }
  let buildSource = source;
  if (patches.length) {
    const work = path.join(root, "work");
    await fs.mkdir(work, { recursive: true });
    buildSource = await fs.mkdtemp(path.join(work, "ai-button-source-"));
    const archive = path.join(buildSource, "source.tar");
    git("archive", "--format=tar", "--output=" + archive, pin.revision);
    execFileSync("tar.exe", ["-xf", archive, "-C", buildSource], { windowsHide: true });
    await fs.unlink(archive);
    const relative = path.relative(root, buildSource).split(path.sep).join("/");
    for (const patch of patches) {
      const contents = await fs.readFile(path.join(root, "windows", patch), "utf8");
      // The pinned Git archive uses LF even in Windows worktrees with CRLF checkout.
      execFileSync("git", ["apply", "--directory=" + relative, "-"],
        { cwd: root, windowsHide: true, input: contents.replace(/\r\n/g, "\n") });
    }
  }
  execFileSync(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(buildSource, "build.ps1")],
    { cwd: buildSource, stdio: "inherit", windowsHide: true, timeout: 300000 },
  );
  const temporary = output + ".building-" + process.pid;
  await fs.mkdir(temporary, { recursive: true });
  const files = {};
  for (const file of aiButtonFilesFor(pin)) {
    const from = path.join(
      buildSource,
      file.endsWith(".dll") || file.endsWith(".exe") ? "build" : "",
      file,
    );
    const target = path.join(temporary, file);
    const bytes = await fs.readFile(from);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, bytes, { flag: "wx" });
    files[file] = aiButtonDigest(bytes);
  }
  await fs.writeFile(
    path.join(temporary, "module.json"),
    JSON.stringify(
      {
        schemaVersion: 1,
        ...pin,
        loader: "SC2AILoader.exe",
        files,
        requirements: {
          node: ">=18.14 installed",
          provider: "Signed-in Codex or configured Claude API",
        },
        mcp: "Reuse the user's configured sc2editor MCP; no checkpoint fallback",
      },
      null,
      2,
    ) + "\n",
    { flag: "wx" },
  );
  await inspectAiButtonModule(temporary);
  await fs.rename(temporary, output);
  process.stdout.write(JSON.stringify({ output, reused: false, revision: pin.revision }) + "\n");
}
