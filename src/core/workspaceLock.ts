import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { hostname } from "node:os";
import { execFile } from "node:child_process";

interface Owner {
  pid: number;
  nonce: string;
  host?: string;
  observedAtMs?: number;
}
const host = hostname();
// A PID may already belong to a different process after an interrupted write.
// Probe only on contention. A live local PID must demonstrably have started
// after the previous writer's observation. Age alone never expires a lock.
function windowsProcessStart(pid: number): Promise<number | undefined> {
  if (process.platform !== "win32" || !process.env.SystemRoot) return Promise.resolve(undefined);
  const shell = path.join(
    process.env.SystemRoot,
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe",
  );
  return new Promise((resolve) => {
    execFile(
      shell,
      [
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "(Get-Process -Id ([int]$env:SC2_LOCK_OWNER_PID) -ErrorAction Stop).StartTime.ToUniversalTime().ToFileTimeUtc()",
      ],
      {
        windowsHide: true,
        timeout: 2500,
        maxBuffer: 4096,
        encoding: "utf8",
        env: { ...process.env, SC2_LOCK_OWNER_PID: String(pid) },
      },
      (error, stdout) => {
        const value = stdout?.trim();
        if (error || !/^[0-9]{17,19}$/.test(value)) return resolve(undefined);
        resolve(Number(BigInt(value) / 10000n - 11644473600000n));
      },
    );
  });
}
function sameOwner(a: Owner | undefined, b: Owner) {
  return (
    !!a &&
    a.pid === b.pid &&
    a.nonce === b.nonce &&
    a.host === b.host &&
    a.observedAtMs === b.observedAtMs
  );
}
async function owner(file: string): Promise<Owner | undefined> {
  for (let attempt = 0; ; attempt++) {
    try {
      const stat = await fs.lstat(file);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 8192)
        throw new Error("INVALID_WORKSPACE_LOCK");
      if (stat.size === 0) {
        if (file.endsWith(".reclaim")) throw new Error("INVALID_WORKSPACE_LOCK_RECLAIM");
        return undefined;
      } // Another process may be initializing its exclusive lock.
      const parsed = JSON.parse(await fs.readFile(file, "utf8")) as Owner;
      if (
        !Number.isSafeInteger(parsed.pid) ||
        parsed.pid < 1 ||
        parsed.pid > 2147483647 ||
        !parsed.nonce ||
        typeof parsed.nonce !== "string" ||
        (parsed.host !== undefined && (typeof parsed.host !== "string" || !parsed.host)) ||
        (parsed.observedAtMs !== undefined &&
          (!parsed.host || !Number.isSafeInteger(parsed.observedAtMs) || parsed.observedAtMs < 1))
      )
        throw new Error("INVALID_WORKSPACE_LOCK");
      return parsed;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code === "ENOENT") return undefined;
      // A peer opening/linking the lock can briefly deny reads on Windows.
      // Never infer an absent owner from a sharing error.
      if (!["EPERM", "EACCES", "EBUSY"].includes(code ?? "") || attempt >= 3) throw e;
      await new Promise((resolve) => setTimeout(resolve, [20, 50, 100][attempt]));
    }
  }
}
async function ownerGone(token: Owner, probes: Map<number, number | undefined>) {
  if (token.host !== undefined && token.host !== host) return false;
  try {
    process.kill(token.pid, 0);
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ESRCH";
  }
  if (!token.observedAtMs || token.host !== host || process.platform !== "win32") return false;
  if (token.pid === process.pid && token.observedAtMs >= Math.floor(performance.timeOrigin))
    return false;
  // Recheck existence on every poll. Cache only the observed start time for this acquisition.
  if (!probes.has(token.pid)) {
    const observed = await windowsProcessStart(token.pid);
    // A cold PowerShell startup can time out on busy Windows runners.
    // Retry an inconclusive observation within the existing acquisition budget.
    if (observed === undefined) return false;
    probes.set(token.pid, observed);
  }
  const current = probes.get(token.pid);
  return current !== undefined && current > token.observedAtMs;
}
async function acquire(root: string, timeoutMs = 5000, name = ".sc2mcp-lock.json") {
  await fs.mkdir(root, { recursive: true });
  if ((await fs.lstat(root)).isSymbolicLink()) throw new Error("WORKSPACE_SYMLINK_ROOT");
  const file = path.join(root, name),
    reclaim = `${file}.reclaim`,
    token: Owner = {
      pid: process.pid,
      nonce: randomUUID(),
      host,
      observedAtMs: Math.ceil(Math.max(Date.now(), performance.timeOrigin + performance.now())),
    };
  const probes = new Map<number, number | undefined>();
  const initial = path.join(root, `.sc2mcp-lock-init-${token.nonce}.json`);
  const handle = await fs.open(initial, "wx");
  try {
    await handle.writeFile(JSON.stringify(token));
    await handle.sync();
  } finally {
    await handle.close();
  }
  const deadline = performance.now() + timeoutMs;
  try {
    while (performance.now() <= deadline) {
      const claiming = await owner(reclaim);
      if (claiming) {
        if (await ownerGone(claiming, probes))
          throw new Error(
            "WORKSPACE_LOCK_RECLAIM_INTERRUPTED: stale reclaim marker requires inspection; no files changed",
          );
        await new Promise((resolve) => setTimeout(resolve, 25));
        continue;
      }
      try {
        // An initialized inode is linked exclusively: peers never see an empty
        // lock file, and a process dying during init has not claimed the lock.
        await fs.link(initial, file);
        return { file, token };
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      }
      const existing = await owner(file);
      if (existing && (await ownerGone(existing, probes))) {
        let gate = false;
        try {
          await fs.link(initial, reclaim);
          gate = true;
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
        }
        if (gate) {
          try {
            const current = await owner(file);
            if (sameOwner(current, existing) && (await ownerGone(existing, probes)))
              await fs.unlink(file);
          } finally {
            await fs.unlink(reclaim);
          }
        }
      } else await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error("WORKSPACE_LOCKED: another process owns this workspace");
  } finally {
    await fs.rm(initial, { force: true });
  }
}
async function release(lock: { file: string; token: Owner }) {
  const current = await owner(lock.file);
  if (!sameOwner(current, lock.token)) throw new Error("WORKSPACE_LOCK_LOST");
  await fs.unlink(lock.file);
}
export async function withWorkspaceLock<T>(root: string, work: () => Promise<T>): Promise<T> {
  return runLocked(await acquire(root), work);
}

/** Independent namespace so exporting into the current workspace cannot self-deadlock. */
export async function withArchiveLock<T>(destination: string, work: () => Promise<T>): Promise<T> {
  const name = path.basename(destination).toLowerCase();
  const id = createHash("sha256").update(name).digest("hex");
  return runLocked(
    await acquire(path.dirname(destination), 15000, ".sc2mcp-archive-" + id + ".lock"),
    work,
  );
}

async function runLocked<T>(
  lock: Awaited<ReturnType<typeof acquire>>,
  work: () => Promise<T>,
): Promise<T> {
  try {
    return await work();
  } finally {
    await release(lock);
  }
}
