import { execFile } from "node:child_process";
import { lstat, readFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const execute = promisify(execFile);

/** Checks the identity, revision and tracked files of the configured Galaxy recovery checkout before use. */
export class RecoveryRuntime {
  private readonly configuredRoot = process.env.SC2_TRIGGER_RECOVERY_ROOT;
  readonly root = this.configuredRoot ?? "";
  readonly entry = path.join(this.root, "trigger-recovery.mjs");
  readonly gameRoot = path.resolve(process.env.SC2_CASC_ROOT ?? "C:/Program Files (x86)/StarCraft II");

  async status() {
    try {
      if (!this.configuredRoot || !path.isAbsolute(this.configuredRoot))
        throw Error("Set SC2_TRIGGER_RECOVERY_ROOT to an absolute path to the prepared Recovery checkout.");
      const git = async (args: string[]) => (await execute("git", args, {
        cwd: this.root, timeout: 10000, windowsHide: true,
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
      })).stdout.trim();
      const [contents, revision, dirty, entry, manifest, tracked] = await Promise.all([
        readFile(path.join(this.root, "package.json"), "utf8"),
        git(["rev-parse", "HEAD"]),
        git(["status", "--porcelain", "--untracked-files=no"]),
        lstat(this.entry),
        lstat(path.join(this.root, "package.json")),
        git(["ls-files", "-z", "--", "trigger-recovery.mjs", "package.json"]),
      ]);
      if (!entry.isFile() || !manifest.isFile() ||
          !["package.json", "trigger-recovery.mjs"].every(name => tracked.split("\0").includes(name)))
        throw Error("RECOVERY_ENTRY_NOT_TRACKED");
      const pkg = JSON.parse(contents);
      if (pkg.name !== "sc2-galaxy-trigger-recovery" || !/^[a-f0-9]{40}$/.test(revision))
        throw Error("RECOVERY_CHECKOUT_IDENTITY_INVALID");
      if (dirty) throw Error("RECOVERY_CHECKOUT_HAS_TRACKED_CHANGES");
      return { available: true as const, root: this.root, version: String(pkg.version), revision };
    } catch (error) {
      return { available: false as const, reason: (error as Error).message.slice(0, 500) };
    }
  }
}
