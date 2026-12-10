import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { homedir } from "node:os";
import { existsSync } from "node:fs";
import { promisify } from "node:util";

const execute = promisify(execFile);
const upstream = "https://github.com/VoVanRusLvSC2/SC2-Galaxy-Trigger-Recovery.git";
const checkInterval = 30 * 60 * 1000;

async function git(root: string, args: string[], timeout = 10000) {
  const result = await execute("git", ["-c", "safe.directory=" + root.replaceAll("\\", "/"), ...args], {
    cwd: root, timeout, windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "Never" },
  });
  return result.stdout.trim();
}

export class RecoveryRuntime {
  private lastCheck?: { at: number; status: string };
  private queue: Promise<unknown> = Promise.resolve();
  readonly root: string;
  readonly entry: string;
  readonly gameRoot: string;

  constructor(workspaceRoot: string) {
    const sibling = path.join(path.dirname(workspaceRoot), "SC2_Triggers_Rivizer");
    const configuredRoot = process.env.SC2_TRIGGER_RECOVERY_ROOT ??
      (existsSync(path.join(sibling, "trigger-recovery.mjs")) ? sibling :
        path.join(homedir(), "Documents", "ChatGPT", "SC2_Triggers_Rivizer"));
    this.root = path.resolve(configuredRoot);
    this.entry = path.join(this.root, "trigger-recovery.mjs");
    this.gameRoot = path.resolve(process.env.SC2_CASC_ROOT ?? "C:/Program Files (x86)/StarCraft II");
  }

  async status() {
    try {
      const [manifest, revision] = await Promise.all([
        fs.readFile(path.join(this.root, "package.json"), "utf8"),
        git(this.root, ["rev-parse", "HEAD"]),
        fs.access(this.entry),
      ]);
      const pkg = JSON.parse(manifest);
      return { available: pkg.name === "sc2-galaxy-trigger-recovery", root: this.root,
        version: String(pkg.version), revision, update: this.lastCheck?.status ?? "check_on_next_build",
        gameRoot: this.gameRoot };
    } catch (error) {
      return { available: false, root: this.root, reason: (error as Error).message.slice(0, 500), setup: "Set SC2_TRIGGER_RECOVERY_ROOT to the prepared Recovery checkout" };
    }
  }

  private async refresh() {
    if (this.lastCheck && Date.now() - this.lastCheck.at < checkInterval) return;
    let status: string;
    try {
      status = await this.refreshCheckout();
    } catch {
      status = "upstream_unavailable_using_local";
    }
    this.lastCheck = { at: Date.now(), status };
  }

  private async refreshCheckout() {
    const [remote, dirty, branch] = await Promise.all([
      git(this.root, ["remote", "get-url", "origin"]),
      git(this.root, ["status", "--porcelain"]),
      git(this.root, ["branch", "--show-current"]),
    ]);
    if (remote !== upstream) return "custom_origin_using_local";
    if (dirty || branch !== "main") return "local_checkout_preserved";

    const tags = await git(this.root, ["ls-remote", "--tags", "--sort=-version:refname", upstream]);
    const entry = tags.split(/\r?\n/).map(line => line.split(/\s+/))
      .find(([, ref]) => /^refs\/tags\/v\d+\.\d+\.\d+$/.test(ref ?? ""));
    if (!entry) return "no_stable_release_using_local";
    const [tagObject, ref] = entry;
    if (!/^[a-f0-9]{40}$/.test(tagObject) || !ref) throw Error("RECOVERY_RELEASE_REF_INVALID");
    const peeledRef = tags.split(/\r?\n/).map(line => line.split(/\s+/))
      .find(([, candidate]) => candidate === ref + "^{}");
    const release = peeledRef?.[0] ?? tagObject;
    if (!/^[a-f0-9]{40}$/.test(release)) throw Error("RECOVERY_RELEASE_COMMIT_INVALID");

    try {
      await git(this.root, ["merge-base", "--is-ancestor", release, "HEAD"]);
      return "latest_release_in_local_checkout";
    } catch {
      await git(this.root, ["fetch", "--no-tags", upstream, ref], 25000);
    }
    if (await git(this.root, ["rev-parse", "FETCH_HEAD^{commit}"]) !== release)
      return "release_changed_retry_later";
    try {
      await git(this.root, ["merge-base", "--is-ancestor", "HEAD", release]);
    } catch {
      return "diverged_using_local";
    }
    const dependencyChanges = await git(this.root, [
      "diff", "--name-only", "HEAD", release, "--",
      "scripts/fetch-public-runtime.py", "scripts/build-public-runtime.mjs", "scripts/fetch-release-tools.py",
    ]);
    // Release version bumps alone do not invalidate the installed lockfile.
    const normalizedLock = async (revision: string) => {
      const lock = JSON.parse(await git(this.root, ["show", revision + ":package-lock.json"]));
      delete lock.version;
      if (lock.packages?.[""]) delete lock.packages[""].version;
      return JSON.stringify(lock);
    };
    if (dependencyChanges || await normalizedLock("HEAD") !== await normalizedLock(release))
      return "release_requires_runtime_setup_using_local";
    if (await git(this.root, ["status", "--porcelain"]) ||
        await git(this.root, ["branch", "--show-current"]) !== "main")
      return "local_checkout_preserved";
    await git(this.root, ["merge", "--ff-only", release], 25000);
    return "updated_to_" + ref.slice("refs/tags/".length);
  }

  run<T>(work: (runtime: { root: string; version: string; revision: string; update: string }) => Promise<T>) {
    const job = this.queue.then(async () => {
      if (!(await this.status()).available) throw Error("RECOVERY_RUNTIME_UNAVAILABLE");
      if (process.env.SC2_TRIGGER_RECOVERY_AUTO_UPDATE !== "0") await this.refresh();
      const runtime = await this.status();
      if (!runtime.available || !runtime.revision || !runtime.version) throw Error("RECOVERY_RUNTIME_UNAVAILABLE");
      return work({ root: runtime.root, version: runtime.version, revision: runtime.revision,
        update: process.env.SC2_TRIGGER_RECOVERY_AUTO_UPDATE === "0" ? "disabled" : runtime.update! });
    });
    this.queue = job.then(() => undefined, () => undefined);
    return job;
  }
}
