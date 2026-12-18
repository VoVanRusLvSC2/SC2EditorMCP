import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import { createServer, type Server } from "node:net";
import os from "node:os";
import path from "node:path";

export type Region = "eu" | "us" | "kr";

export const privateHome = () =>
  path.join(
    process.platform === "win32"
      ? process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local")
      : path.join(os.homedir(), ".local", "share"),
    "SC2EditorMCP",
    "BattleNet",
  );

// This directory belongs only to this MCP workspace. Never inspect browser storage.
export class BattleNetProfile {
  readonly directory: string;
  private readonly marker: string;
  private lock?: Server;

  constructor(root: string, home = privateHome()) {
    const absolute = path.resolve(root);
    const key = createHash("sha256")
      .update(process.platform === "win32" ? absolute.toLowerCase() : absolute)
      .digest("hex");
    this.directory = path.join(home, "profiles", key);
    this.marker = path.join(this.directory, "region");
  }
  async remembered(): Promise<Region | undefined> {
    try {
      const file = await fs.lstat(this.marker);
      if (!file.isFile() || file.size !== 2) return;
      const value = await fs.readFile(this.marker, "utf8");
      if (value === "eu" || value === "us" || value === "kr") return value;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }

  // Kernel-owned lease. A second MCP cannot race login or erase a profile in use.
  async acquire() {
    if (this.lock) return true;
    const id = createHash("sha256").update(this.directory).digest("hex").slice(0, 32);
    const pipe =
      process.platform === "win32"
        ? "\\\\.\\pipe\\sc2mcp-bnet-" + id
        : process.platform === "linux"
          ? "\0sc2mcp-bnet-" + id
          : path.join(os.tmpdir(), "sc2mcp-bnet-" + id);
    const server = createServer((socket) => socket.destroy());
    const held = await new Promise<boolean>((resolve) => {
      server.on("error", () => resolve(false));
      server.listen(pipe, () => resolve(true));
    });
    if (held) this.lock = server.unref();
    return held;
  }
  release() {
    this.lock?.close();
    this.lock = undefined;
  }

  async prepare() {
    if (!this.lock) throw Error("Profile is busy");
    await fs.mkdir(this.directory, { recursive: true, mode: 0o700 });
    for (const dir of [
      this.directory,
      path.join(this.directory, "battlenet-login"),
      path.join(this.directory, "battlenet-login", "account"),
    ]) {
      await fs.mkdir(dir, { recursive: true, mode: 0o700 });
      if (!(await fs.lstat(dir)).isDirectory()) throw Error("Invalid profile directory");
    }
  }
  async remember(region: Region) {
    if (!this.lock) throw Error("Profile is busy");
    const tmp = this.marker + "-" + randomUUID();
    await fs.writeFile(tmp, region, { mode: 0o600, flag: "wx" });
    await fs.rename(tmp, this.marker);
  }
  async forget() {
    if (!this.lock) throw Error("Profile is busy");
    const root = await fs.lstat(this.directory).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== "ENOENT") throw e;
    });
    if (!root) return;
    if (!root.isDirectory()) throw Error("Invalid profile directory");
    await fs.rm(this.marker, { force: true });
    await fs.rm(path.join(this.directory, "battlenet-login"), {
      recursive: true,
      force: true,
      maxRetries: 3,
    });
  }
}
