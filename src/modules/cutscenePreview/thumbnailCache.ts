import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
export interface CachedThumbnail {
  bytes: Buffer;
  width: number;
  height: number;
  format: string;
}
const hash = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const keyPattern = /^[a-f0-9]{64}-(128|256|512|1024|2048)-v1(?:-cube-v2)?$/;
const pending = new Map<string, Promise<CachedThumbnail>>();

export class ThumbnailMemory {
  private readonly items = new Map<string, CachedThumbnail>();
  private bytes = 0;
  constructor(
    private readonly maxBytes = 64 * 1024 * 1024,
    private readonly maxEntries = 2048,
  ) {}
  get(key: string) {
    return this.items.get(key);
  }
  store(key: string, value: CachedThumbnail) {
    if (value.bytes.length > this.maxBytes || this.maxEntries < 1) return;
    const previous = this.items.get(key);
    if (previous) {
      this.bytes -= previous.bytes.length;
      this.items.delete(key);
    }
    while (
      this.items.size &&
      (this.items.size >= this.maxEntries || this.bytes + value.bytes.length > this.maxBytes)
    ) {
      const oldest = this.items.keys().next().value!;
      this.bytes -= this.items.get(oldest)!.bytes.length;
      this.items.delete(oldest);
    }
    this.items.set(key, value);
    this.bytes += value.bytes.length;
  }
}

/** Source-hash keyed preview PNG cache survives MCP restarts; it never supplies original assets. */
export async function cachedThumbnail(
  root: string,
  key: string,
  create: () => CachedThumbnail,
): Promise<CachedThumbnail> {
  if (!keyPattern.test(key)) throw new Error("THUMBNAIL_CACHE_KEY");
  const id = path.resolve(root, key);
  const existing = pending.get(id);
  if (existing) return existing;
  const result = readOrCreate(root, key, create);
  pending.set(id, result);
  try {
    return await result;
  } finally {
    pending.delete(id);
  }
}
async function readOrCreate(root: string, key: string, create: () => CachedThumbnail) {
  const file = path.join(root, key + ".png"),
    meta = file + ".json";
  try {
    const [stat, mstat] = await Promise.all([fs.lstat(file), fs.lstat(meta)]);
    if (!stat.isFile() || !mstat.isFile()) throw Error("THUMBNAIL_CACHE_NOT_FILE");
    if (stat.size > 16 * 1024 * 1024 || mstat.size > 4096)
      throw new Error("THUMBNAIL_CACHE_ENTRY_BUDGET");
    const [bytes, text] = await Promise.all([fs.readFile(file), fs.readFile(meta, "utf8")]),
      m = JSON.parse(text);
    if (
      m?.key === key &&
      m.sha256 === hash(bytes) &&
      bytes.length >= 24 &&
      bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
      Number.isInteger(m.width) &&
      Number.isInteger(m.height) &&
      m.width === bytes.readUInt32BE(16) &&
      m.height === bytes.readUInt32BE(20) &&
      m.width > 0 &&
      m.height > 0 &&
      m.width * m.height <= 2048 * 2048 &&
      typeof m.format === "string"
    )
      return { bytes, width: m.width, height: m.height, format: m.format };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT" && !(e instanceof SyntaxError)) throw e;
  }
  const value = create();
  await fs.mkdir(root, { recursive: true });
  const temp = path.join(root, randomUUID() + ".tmp");
  try {
    await fs.writeFile(temp, value.bytes, { flag: "wx" });
    await fs.rename(temp, file);
    await fs.writeFile(
      temp,
      JSON.stringify({
        key,
        width: value.width,
        height: value.height,
        format: value.format,
        sha256: hash(value.bytes),
      }),
      { flag: "wx" },
    );
    await fs.rename(temp, meta);
  } finally {
    await fs.unlink(temp).catch(() => {});
  }
  return value;
}

/** Removes only generated hash-keyed cache entries, never source assets or unrelated files. */
export async function trimThumbnailCache(root: string, maxBytes = 256 * 1024 * 1024) {
  const absolute = path.resolve(root),
    names = await fs.readdir(absolute).catch((e) => {
      if (e.code === "ENOENT") return [];
      throw e;
    }),
    entries = [];
  let bytes = 0;
  for (const name of names) {
    if (!name.endsWith(".png") || !keyPattern.test(name.slice(0, -4))) continue;
    const file = path.resolve(absolute, name),
      relative = path.relative(absolute, file);
    if (relative.startsWith("..") || path.isAbsolute(relative))
      throw new Error("THUMBNAIL_CACHE_SCOPE");
    const stat = await fs.lstat(file).catch((error) => {
      if (error.code !== "ENOENT") throw error;
      return undefined;
    });
    if (!stat?.isFile() || stat.isSymbolicLink()) continue;
    const meta = file + ".json",
      mstat = await fs.lstat(meta).catch(() => undefined),
      size = stat.size + (mstat?.isFile() ? mstat.size : 0);
    bytes += size;
    entries.push({
      file,
      meta,
      size,
      time: stat.mtimeMs,
      hasMeta: !!mstat?.isFile() && !mstat?.isSymbolicLink(),
    });
  }
  let removed = 0;
  for (const entry of entries.sort((a, b) => a.time - b.time)) {
    if (bytes <= maxBytes) break;
    if (pending.has(entry.file.slice(0, -4))) continue;
    await fs.rm(entry.file, { force: true });
    if (entry.hasMeta) await fs.rm(entry.meta, { force: true });
    bytes -= entry.size;
    removed++;
  }
  return { bytes, removed };
}
