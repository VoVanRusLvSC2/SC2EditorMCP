import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { createReadStream, promises as fs } from "node:fs";
import path from "node:path";
import * as z from "zod/v4";

import { BattleNetProfile, privateHome, type Region } from "./battleNetProfile.js";
export type BattleNetRequest = {
  action: "login" | "status" | "cancel" | "logout";
  region?: Region;
  autoLogin?: boolean;
};
type Provenance = { terrainAvailable: boolean; runtimeRoot: string; restartRequired: boolean };
type State =
  "signed_out" | "waiting_for_user" | "authenticated" | "failed" | "expired" | "unavailable";
const portal = "https://account.battle.net/";
const absolute = z.string().refine((value) => path.isAbsolute(value));
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const installation = z.strictObject({
  researchDirectory: absolute,
  pythonExecutable: absolute,
  electronExecutable: absolute,
  supportFiles: z.record(z.string(), digest).default({}),
  sha256: z.strictObject({
    python: digest,
    electron: digest,
    "content_login.cjs": digest,
    "content_worker.py": digest,
  }),
});

async function matches(file: string, expected: string) {
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.size > 512 * 1024 * 1024) return false;
  const hash = createHash("sha256");
  for await (const bytes of createReadStream(file)) hash.update(bytes);
  return hash.digest("hex") === expected;
}

// Installation paths and reviewed checksums are controlled by the local operator, never by a tool call.
async function inspectRuntime(provenance: () => Promise<Provenance>) {
  const config =
    process.env.SC2_MODKIT_BATTLENET_CONFIG ?? path.join(privateHome(), "desktop.json");
  if (!config) return { reason: "desktop_helper_not_configured" } as const;
  try {
    const stat = await fs.lstat(config).catch(() => undefined);
    if (!stat) return { reason: "desktop_helper_not_configured" } as const;
    if (!path.isAbsolute(config) || !stat.isFile() || stat.size > 16384)
      return { reason: "invalid_config" } as const;
    const { sha256, supportFiles, ...options } = installation.parse(
      JSON.parse(await fs.readFile(config, "utf8")),
    );
    const runtime = await provenance();
    if (runtime.restartRequired) return { reason: "reconnect_required" } as const;
    if (!runtime.terrainAvailable) return { reason: "modkit_not_verified" } as const;
    const { battleNetDesktop: pin } = JSON.parse(
      await fs.readFile(new URL("../../../scripts/modkit/pins.json", import.meta.url), "utf8"),
    );
    const required: string[] = pin.supportFiles;
    const missing: string[] = [];
    for (const name of required) {
      const file = path.join(options.researchDirectory, name);
      if (
        !(await fs.lstat(file).then(
          (stat) => stat.isFile(),
          () => false,
        ))
      )
        missing.push(name);
    }
    if (missing.length) return { reason: "missing_desktop_components", missing } as const;
    const unverified = required.filter((name) => !Object.hasOwn(supportFiles, name));
    if (unverified.length)
      return { reason: "missing_component_checksums", missing: unverified } as const;
    const backend = path.join(runtime.runtimeRoot, pin.file);
    const files = [
      [backend, pin.sha256],
      ...required.map((name) => [path.join(options.researchDirectory, name), supportFiles[name]]),
      [options.electronExecutable, sha256.electron],
      [options.pythonExecutable, sha256.python],
      ...(["content_login.cjs", "content_worker.py"] as const).map((name) => [
        path.join(options.researchDirectory, name),
        sha256[name],
      ]),
    ];
    for (const [file, hash] of files)
      if (!(await matches(file, hash))) return { reason: "component_mismatch" } as const;
    return { backend, options };
  } catch {
    return { reason: "invalid_or_missing_installation" } as const;
  }
}

function privateWorker() {
  const env: NodeJS.ProcessEnv = { PYTHONNOUSERSITE: "1", PYTHONDONTWRITEBYTECODE: "1" };
  for (const key of [
    "SystemRoot",
    "WINDIR",
    "TEMP",
    "TMP",
    "USERPROFILE",
    "APPDATA",
    "LOCALAPPDATA",
    "HOME",
    "LANG",
    "DISPLAY",
    "XDG_RUNTIME_DIR",
    "WAYLAND_DISPLAY",
    "PATH",
  ])
    if (process.env[key]) env[key] = process.env[key];
  const worker = fileURLToPath(
    new URL("../../../scripts/modkit/battlenet-worker.mjs", import.meta.url),
  );
  return spawn(process.execPath, [worker], {
    stdio: ["ignore", "ignore", "ignore", "ipc"],
    env,
    windowsHide: true,
  });
}

/** One interactive session per workspace. The parent never receives the native session object. */
export class BattleNetLogin {
  private state: State = "signed_out";
  private region?: Region;
  private active?: { child: ChildProcess; stopped: Promise<void> };
  private queue = Promise.resolve();
  private closed = false;

  private autoLogin = false;
  private readonly profile: BattleNetProfile;

  constructor(
    private readonly provenance: () => Promise<Provenance>,
    root = process.cwd(),
    home?: string,
  ) {
    this.profile = new BattleNetProfile(root, home);
  }

  async resume() {
    const region = await this.profile.remembered();
    if (region && !this.closed)
      await this.enqueue(() => this.execute({ action: "login", region }, true));
  }

  private enqueue<T>(job: () => Promise<T>) {
    const work = this.queue.then(job);
    this.queue = work.then(
      () => undefined,
      () => undefined,
    );
    return work;
  }

  run(request: BattleNetRequest) {
    return this.enqueue(() => this.execute(request));
  }
  private report(ok = true, reason?: string, state: State = this.state) {
    return {
      ok,
      state,
      autoLogin: this.autoLogin,
      authenticated: state === "authenticated",
      region: this.region ?? null,
      ...(reason ? { reason } : {}),
      ...(state === "unavailable"
        ? {
            accountPortal: portal,
            next: "Check the ModKit Desktop runtime and local manifest. Install verified missing files before signing in.",
          }
        : state === "waiting_for_user"
          ? {
              next: "Complete sign-in and MFA privately in the Blizzard window. Poll status or cancel.",
            }
          : {}),
    };
  }
  private async execute({ action, region, autoLogin }: BattleNetRequest, restoring = false) {
    if (this.closed) return this.report(false, "workspace_closed");
    if (action !== "login" && autoLogin !== undefined)
      return this.report(false, "auto_login_requires_login");
    if (action === "logout" || action === "cancel") {
      if (action === "cancel" && this.state === "authenticated")
        return this.report(false, "use_logout");
      if (action === "cancel" && !this.active) return this.report();
      if (!(await this.profile.acquire())) return this.report(false, "profile_busy");
      try {
        await this.stop();
        await this.profile.forget();
        this.autoLogin = false;
        return this.report();
      } catch {
        return this.report(false, "profile_cleanup_failed");
      } finally {
        this.profile.release();
      }
    }
    if (this.active) {
      if (
        action === "login" &&
        ((region && region !== this.region) ||
          (autoLogin !== undefined &&
            this.state === "authenticated" &&
            autoLogin !== this.autoLogin))
      )
        return this.report(false, "disconnect_first");
      return this.report();
    }
    const saved = await this.profile.remembered();
    this.autoLogin = !!saved;
    if (restoring && saved !== region) return this.report();
    if (action === "status" && this.state !== "signed_out") return this.report();
    const runtime = await inspectRuntime(this.provenance);
    if (!runtime.options)
      return {
        ...this.report(action === "status", runtime.reason, "unavailable"),
        ...("missing" in runtime ? { missing: runtime.missing } : {}),
      };
    if (action === "status") return this.report();
    if (this.closed) return this.report(false, "workspace_closed");
    const selected = region ?? saved;
    if (!selected) return this.report(false, "region_required");
    if (saved && autoLogin === false) return this.report(false, "disconnect_first");
    const persist = autoLogin ?? !!saved;
    if (!(await this.profile.acquire())) return this.report(false, "profile_busy");
    try {
      if (restoring && (await this.profile.remembered()) !== selected) return this.report();
      if (persist) await this.profile.prepare();
      const options = {
        ...runtime.options,
        ...(persist ? { stateDirectory: this.profile.directory } : {}),
      };
      this.start(runtime.backend, options, selected, persist);
      return this.report();
    } finally {
      if (!this.active) this.profile.release();
    }
  }

  private start(backend: string, options: object, region: Region, persist: boolean) {
    const child = privateWorker();
    this.region = region;
    this.state = "waiting_for_user";
    const stopped = new Promise<void>((resolve) => {
      const finish = () => {
        if (this.active?.child === child) {
          this.active = undefined;
          this.profile.release();
          this.state = this.state === "authenticated" ? "expired" : "failed";
          this.region = undefined;
        }
        resolve();
      };
      // Parent-initiated IPC disconnect can skip "close" on Windows. A spawn failure can skip "exit".
      child.once("exit", finish);
      child.once("close", finish);
    });
    this.active = { child, stopped };
    child.once("error", () => {
      if (child.connected) child.disconnect();
    });
    child.on("message", (value) => {
      if (value !== "authenticated") return;
      void this.enqueue(async () => {
        if (this.active?.child !== child) return;
        if (persist) {
          try {
            await this.profile.remember(region);
            this.autoLogin = true;
          } catch {
            await this.stop();
            this.profile.release();
            this.state = "failed";
            return;
          }
        }
        if (this.active?.child === child) this.state = "authenticated";
      });
    });
    child.send({ backend, options, region });
  }

  private async stop() {
    const active = this.active;
    this.active = undefined;
    if (active) {
      if (active.child.connected) active.child.disconnect();
      const timer = setTimeout(() => active.child.kill(), 10000);
      try {
        await active.stopped;
      } finally {
        clearTimeout(timer);
      }
    }
    this.region = undefined;
    this.state = "signed_out";
  }

  async close() {
    this.closed = true;
    await this.queue;
    try {
      await this.stop();
    } finally {
      this.profile.release();
    }
  }
}
