import { withArchiveLock } from "../core/workspaceLock.js";
import { execFile, spawn } from "node:child_process";
import { promises as fs, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import os from "node:os";
import path from "node:path";
import { assertSnapshots, readSnapshot } from "../core/fileTransactions.js";
import { requireCutsceneDocumentRegistration } from "../modules/cutscene/documentRegistration.js";

export const archiveMetadataFile = ".sc2mcp-archive.json";
export interface ArchiveEntry {
  name: string; localPath: string; locale: number; flags: number;
  size: number; fileTime: string; internal: boolean;
}
export interface ArchiveManifest {
  readMany?: boolean;
  protocol: "sc2-mcp-storm-v1"; stormRevision: string; headerOffset: number; entries: ArchiveEntry[];
}
export interface ArchiveOptions { adapter?: string; timeoutMs?: number; backup?: boolean; beforePublish?: () => Promise<void> }
export interface ArchiveOperationResult {
  operation: "extract" | "pack";
  archive: string;
  componentDirectory: string;
  backup?: string;
  adapter: string;
  verification: { entryCount: number; contentSha256: Record<string, string>; reopened: boolean };
  performance?: {
    elapsedMilliseconds: number;
    stagesMilliseconds: Record<string, number>;
    inputFiles: number;
    inputBytes: number;
    scope: string;
  };
}
export interface DirectoryEntry { file: string; size: number; sha256: string }
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

export function resolveArchiveAdapter(adapter?: string) {
  const bundled = fileURLToPath(new URL(`../../native/bin/${process.platform === "win32" ? "windows" : process.platform}-${process.arch}/sc2-mcp-archive${process.platform === "win32" ? ".exe" : ""}`, import.meta.url));
  const selected = adapter ?? process.env.SC2_UI_ARCHIVE_ADAPTER;
  if(selected) return { path: selected, native: path.resolve(selected) === path.resolve(bundled) };
  if(existsSync(bundled)) return { path: bundled, native: true };
  throw new Error("ARCHIVE_BACKEND_UNAVAILABLE: build the bundled native helper or configure SC2_UI_ARCHIVE_ADAPTER");
}
export function archiveBackendAvailable(): boolean {
  try { return existsSync(resolveArchiveAdapter().path); } catch { return false; }
}
export function safeArchivePath(name: string): string {
  const value = name.replaceAll("\\", "/");
  if(!value || value.startsWith("/") || [...value].some(c => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127) || /[:*?"<>|]/.test(value)) throw new Error(`UNSAFE_ARCHIVE_NAME: ${name}`);
  if(value.split("/").some(p => !p || p === "." || p === ".." || /[. ]$/.test(p) || /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(p))) throw new Error(`UNSAFE_ARCHIVE_NAME: ${name}`);
  return value;
}
function toolFile(file: string): boolean {
  return file.split("/").some(part => part.includes(".sc2uimcp.") || /\.sc2cutscene\.sc2editormcp\.bak$/i.test(part) ||
    (part.startsWith(".sc2mcp-") && part !== ".sc2mcp-locales"));
}
function assertArchive(file: string): void {
  if(!/\.(?:SC2Map|SC2Mod)$/i.test(file)) throw new Error("Archive path must end in .SC2Map or .SC2Mod");
}
async function assertMissing(file: string) {
  try { await fs.lstat(file); } catch(e) { if((e as NodeJS.ErrnoException).code === "ENOENT") return; throw e; }
  throw new Error(`DESTINATION_EXISTS: ${file}`);
}
async function runAdapter(adapter: string, args: string[], timeoutMs = 15 * 60_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(adapter, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "", failed = false;
    const timer = setTimeout(() => { failed = true; child.kill(); reject(new Error("ARCHIVE_ADAPTER_TIMEOUT")); }, timeoutMs);
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      stdout += chunk;
      if(stdout.length > 16 * 1024 * 1024) { failed = true; child.kill(); reject(new Error("ARCHIVE_ADAPTER_OUTPUT_LIMIT")); }
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => { stderr = (stderr + chunk).slice(-65536); });
    child.once("error", error => { clearTimeout(timer); reject(error); });
    child.once("close", code => {
      clearTimeout(timer);
      if(failed) return;
      if(code !== 0) reject(new Error(`Archive adapter exited with ${code}: ${stderr.slice(0, 4000)}`));
      else resolve(stdout);
    });
  });
}
function parseManifest(text: string): ArchiveManifest {
  const m = JSON.parse(text) as ArchiveManifest;
  if(m.protocol !== "sc2-mcp-storm-v1" || !Array.isArray(m.entries) || m.entries.length > 100000 || !Number.isSafeInteger(m.headerOffset)) throw new Error("INVALID_ARCHIVE_MANIFEST");
  const seen = new Set<string>();
  for(const e of m.entries) {
    if(typeof e.name !== "string" || typeof e.localPath !== "string" || typeof e.fileTime !== "string" || !/^\d{1,20}$/.test(e.fileTime) || BigInt(e.fileTime) > 0xffffffffffffffffn || typeof e.internal !== "boolean") throw new Error("INVALID_ARCHIVE_ENTRY");
    safeArchivePath(e.name); safeArchivePath(e.localPath);
    for(const value of [e.locale, e.flags, e.size]) if(!Number.isInteger(value) || value < 0 || value > 0xffffffff) throw new Error("INVALID_ARCHIVE_ENTRY");
    const expectedLocal = (e.locale ? `.sc2mcp-locales/${e.locale}/` : "") + safeArchivePath(e.name);
    const expectedInternal = ["(listfile)", "(attributes)", "(signature)"].includes(e.name);
    if(e.localPath !== expectedLocal || e.internal !== expectedInternal || (!e.internal && toolFile(safeArchivePath(e.name)))) throw new Error("INVALID_ARCHIVE_STORAGE_PATH");
    const key = e.localPath.toLowerCase(); if(seen.has(key)) throw new Error("ARCHIVE_NAME_COLLISION"); seen.add(key);
  }
  return m;
}
export async function inspectArchive(archive: string, options: ArchiveOptions & {readCapabilities?:boolean} = {}): Promise<ArchiveManifest> {
  const source = path.resolve(archive); assertArchive(source);
  if(!(await fs.lstat(source)).isFile()) throw new Error("ARCHIVE_SOURCE_NOT_FILE");
  const adapter = resolveArchiveAdapter(options.adapter);
  if(!adapter.native) throw new Error("ARCHIVE_INSPECTION_REQUIRES_NATIVE_BACKEND");
  return parseManifest(await runAdapter(adapter.path, ["inspect", source, ...(options.readCapabilities ? ["capabilities"] : [])], options.timeoutMs));
}
function componentName(name: string) {
  const normalized = safeArchivePath(name);
  if(toolFile(normalized)||['(listfile)','(attributes)','(signature)'].includes(normalized.toLowerCase()))
    throw Error('ARCHIVE_COMPONENT_READ_FORBIDDEN');
  return normalized;
}

function decodeComponent(line: string, normalized: string): Buffer {
  const value = JSON.parse(line);
  if(value.protocol!=='sc2-mcp-entry-v1'||typeof value.name!=='string'||value.name.replaceAll('\\','/').toLowerCase()!==normalized.toLowerCase()||value.locale!==0||!Number.isInteger(value.size)||value.size<0||value.size>1024*1024||typeof value.hex!=='string'||value.hex.length!==value.size*2||!/^[a-f0-9]*$/.test(value.hex))throw Error('ARCHIVE_ENTRY_READ_INVALID');
  return Buffer.from(value.hex,'hex');
}

/** Read one neutral component up to 1 MiB without extracting an entire map. */
export async function readArchiveEntry(archive:string,name:string,options:ArchiveOptions={}):Promise<Buffer>{
  const source=path.resolve(archive);assertArchive(source);const normalized=componentName(name);
  if(!(await fs.lstat(source)).isFile())throw Error('ARCHIVE_SOURCE_NOT_FILE');
  const adapter=resolveArchiveAdapter(options.adapter);if(!adapter.native)throw Error('ARCHIVE_ENTRY_READ_REQUIRES_NATIVE_BACKEND');
  return decodeComponent(await runAdapter(adapter.path,['read',source,normalized],options.timeoutMs??60000),normalized);
}

/** Keep native process and output budgets bounded even for many installed locales. */
export async function* readArchiveGroup<T extends Pick<ArchiveEntry,"name"|"size">>(
  archive: string, entries: readonly T[], manifest: Pick<ArchiveManifest,"readMany">, options: ArchiveOptions = {},
) {
  const source=path.resolve(archive);
  assertArchive(source);
  const adapter=resolveArchiveAdapter(options.adapter);
  if(!adapter.native) throw Error("ARCHIVE_ENTRY_READ_REQUIRES_NATIVE_BACKEND");
  let next=0;
  while(next<entries.length){
    const first=next;
    let size=0, characters=source.length;
    const names:string[]=[];
    while(next<entries.length && names.length<32){
      const entry=entries[next], name=componentName(entry.name);
      if(!Number.isSafeInteger(entry.size)||entry.size<0||entry.size>1024*1024)
        throw Error("ARCHIVE_ENTRY_READ_LIMIT");
      if(names.length && (manifest.readMany!==true || size+entry.size>6*1024*1024 || characters+name.length>24000))break;
      size+=entry.size;
      characters+=name.length+3;
      names.push(name);
      next++;
    }
    if(!(await fs.lstat(source)).isFile())throw Error("ARCHIVE_SOURCE_NOT_FILE");
    const op=names.length===1?"read":"read-many";
    const output=await runAdapter(adapter.path,[op,source,...names],options.timeoutMs??60000);
    const lines=output.trimEnd().split(/\r?\n/);
    if(lines.length!==names.length)throw Error("ARCHIVE_GROUP_INCOMPLETE");
    for(let i=0;i<names.length;i++){
      const bytes=decodeComponent(lines[i],names[i]),entry=entries[first+i];
      if(bytes.length!==entry.size)throw Error("ARCHIVE_ENTRY_SIZE_CHANGED");
      yield {entry,bytes};
    }
  }
}
/** Read one neutral Assets resource within the native Import Files limit. */
export async function readArchiveResource(archive: string, name: string): Promise<Buffer> {
  const source = path.resolve(archive), normalized = safeArchivePath(name);
  assertArchive(source);
  if (!normalized.startsWith("Assets/") || toolFile(normalized)) throw Error("ARCHIVE_RESOURCE_READ_FORBIDDEN");
  return readNeutralBinary(source, normalized);
}

/** Large maps can exceed the 1 MiB JSON component limit. Restrict binary reads to the three review inputs. */
export async function readPlacementComponent(archive: string, name: "Objects" | "MapScript.galaxy" | "Triggers") {
  const source = path.resolve(archive);
  assertArchive(source);
  if (!["Objects", "MapScript.galaxy", "Triggers"].includes(name)) throw Error("ARCHIVE_COMPONENT_READ_FORBIDDEN");
  return readNeutralBinary(source, name);
}

async function readNeutralBinary(source: string, normalized: string) {
  if (!(await fs.lstat(source)).isFile()) throw Error("ARCHIVE_SOURCE_NOT_FILE");
  const adapter = resolveArchiveAdapter();
  if (!adapter.native) throw Error("ARCHIVE_ENTRY_READ_REQUIRES_NATIVE_BACKEND");
  const { stdout } = await promisify(execFile)(adapter.path, ["read-binary", source, normalized], {
    encoding: "buffer", windowsHide: true, timeout: 60000, maxBuffer: 16 * 1024 * 1024,
  });
  return stdout;
}
/** Hashes and pins the complete eligible tree, excluding only known tool/internal files. */
export async function directoryManifest(root: string): Promise<DirectoryEntry[]> {
  const result: DirectoryEntry[] = [],
    seen = new Set<string>();
  let total = 0;
  // Small reads run in bounded batches. Large files stay serial to keep peak
  // allocation bounded; every started read settles before the first error wins.
  const pending: Array<{ file: string; size: number }> = [];
  const flush = async () => {
    const batch = pending.splice(0);
    const settled = await Promise.allSettled(
      batch.map(async ({ file, size }) => {
        const bytes = await fs.readFile(path.join(root, file));
        if (bytes.length !== size) throw new Error(`STALE_ARCHIVE_SOURCE: ${file}`);
        return { file, size: bytes.length, sha256: hash(bytes) };
      }),
    );
    for (const entry of settled) {
      if (entry.status === "rejected") throw entry.reason;
      result.push(entry.value);
    }
  };
  if (!(await fs.lstat(root)).isDirectory()) throw new Error("COMPONENT_ROOT_NOT_DIRECTORY");
  const walk = async (relative: string) => {
    const entries = await fs.readdir(path.join(root, relative), { withFileTypes: true });
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const file = relative ? `${relative}/${e.name}` : e.name;
      if (toolFile(file) || ["(listfile)", "(attributes)", "(signature)"].includes(file)) continue;
      let stat;
      try {
        safeArchivePath(file);
        stat = await fs.lstat(path.join(root, file));
      } catch (error) {
        await flush();
        throw error;
      }
      if (stat.isSymbolicLink()) {
        await flush();
        throw new Error(`ARCHIVE_SYMLINK: ${file}`);
      }
      if (stat.isDirectory()) {
        await flush();
        await walk(file);
      } else if (stat.isFile()) {
        total += stat.size;
        if (
          stat.size > 512 * 1024 * 1024 ||
          total > 4 * 1024 * 1024 * 1024 ||
          result.length + pending.length >= 100000
        ) {
          await flush();
          throw new Error("ARCHIVE_SIZE_LIMIT");
        }
        const key = file.toLowerCase();
        if (seen.has(key)) {
          await flush();
          throw new Error("ARCHIVE_NAME_COLLISION");
        }
        seen.add(key);
        if (stat.size > 8 * 1024 * 1024) await flush();
        pending.push({ file, size: stat.size });
        if (pending.length >= 4 || stat.size > 8 * 1024 * 1024) await flush();
      } else {
        await flush();
        throw new Error(`ARCHIVE_SPECIAL_FILE: ${file}`);
      }
    }
    await flush();
  };
  await walk("");
  return result.sort((a, b) => a.file.localeCompare(b.file));
}
function assertManifestEqual(a: DirectoryEntry[], b: DirectoryEntry[], code: string) {
  if(JSON.stringify(a) !== JSON.stringify(b)) throw new Error(code);
}
async function metadata(root: string) {
  const snapshot = await readSnapshot(path.join(root, archiveMetadataFile));
  if(snapshot.exists && (await fs.lstat(path.join(root, archiveMetadataFile))).isSymbolicLink()) throw new Error("ARCHIVE_METADATA_SYMLINK");
  return { snapshot, manifest: snapshot.exists ? parseManifest(snapshot.bytes.toString("utf8")) : undefined };
}
// Windows retains the first spelling of a shared directory. Keep leaf names
// exact and preserve the original MPQ name and locale in the packing plan.
export function archiveStorageKey(file: string, windows = process.platform === "win32") {
  const end = file.lastIndexOf("/") + 1;
  return windows ? file.slice(0, end).replace(/[A-Z]/g, c => c.toLowerCase()) + file.slice(end) : file;
}

function assertReopenedFiles(files: DirectoryEntry[], reopened: DirectoryEntry[]) {
  const remaining = new Map(files.map(f => [archiveStorageKey(f.file), f]));
  if (remaining.size !== files.length) throw new Error("ARCHIVE_NAME_COLLISION");
  for (const f of reopened) {
    const key = archiveStorageKey(f.file);
    const expected = remaining.get(key);
    if (!expected || expected.size !== f.size || expected.sha256 !== f.sha256)
      throw new Error("ARCHIVE_CONTENT_VERIFICATION_FAILED");
    remaining.delete(key);
  }
  if (remaining.size) throw new Error("ARCHIVE_CONTENT_VERIFICATION_FAILED");
}

async function extractTo(adapter: { path: string; native: boolean }, source: string, destination: string, timeoutMs?: number) {
  const stdout = await runAdapter(adapter.path, ["extract", source, destination], timeoutMs);
  const manifest = adapter.native ? parseManifest(stdout) : undefined;
  const files = await directoryManifest(destination);
  if(manifest) {
    const records = manifest.entries.filter(e => !e.internal);
    const indexed = new Map(files.map(f => [archiveStorageKey(f.file), f]));
    if (indexed.size !== files.length || records.length !== files.length ||
        records.some(e => indexed.get(archiveStorageKey(e.localPath))?.size !== e.size))
      throw new Error("ARCHIVE_EXTRACTION_INCOMPLETE");
    await fs.writeFile(path.join(destination, archiveMetadataFile), JSON.stringify(manifest, null, 2) + "\n", { flag: "wx" });
  }
  return { files, manifest };
}
export async function extractArchive(archive: string, componentDirectory: string, options: ArchiveOptions = {}): Promise<ArchiveOperationResult> {
  const source = path.resolve(archive), destination = path.resolve(componentDirectory), adapter = resolveArchiveAdapter(options.adapter);
  assertArchive(source);
  if(!(await fs.lstat(source)).isFile()) throw new Error("Archive source must be a packed file");
  const original = await readSnapshot(source);
  await assertMissing(destination); await fs.mkdir(path.dirname(destination), { recursive: true });
  // A long destination basename must not inflate every native output path.
  // Keep staging on the same volume so publication remains an atomic rename.
  const temporary = await fs.mkdtemp(path.join(path.dirname(destination), ".sc2mcp-extract-"));
  try {
    const { files } = await extractTo(adapter, source, temporary, options.timeoutMs);
    const sourceSnapshot = new Map([[source, original]]);
    // Windows can briefly retain handles to newly extracted components.
    // Recheck both paths before every attempt to publish the same directory.
    for (let attempt = 0; ; attempt++) {
      await assertSnapshots(file => file, sourceSnapshot);
      await assertMissing(destination);
      try {
        await fs.rename(temporary, destination);
        break;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (process.platform !== "win32" || attempt >= 3 || !["EPERM", "EACCES", "EBUSY"].includes(code ?? "")) throw error;
        await delay(50 * (attempt + 1));
      }
    }
    return { operation: "extract", archive: source, componentDirectory: destination, adapter: adapter.path,
      verification: { entryCount: files.length, contentSha256: Object.fromEntries(files.map(f => [f.file,f.sha256])), reopened: false } };
  } finally { await fs.rm(temporary, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); }
}
export async function packArchive(
  componentDirectory: string,
  archive: string,
  options: ArchiveOptions = {},
): Promise<ArchiveOperationResult> {
  const started = performance.now(),
    stages: Record<string, number> = {};
  const phase = async <T>(name: string, work: () => Promise<T>): Promise<T> => {
    const start = performance.now();
    try {
      return await work();
    } finally {
      stages[name] = (stages[name] ?? 0) + performance.now() - start;
    }
  };
  const source = path.resolve(componentDirectory),
    destination = path.resolve(archive),
    adapter = resolveArchiveAdapter(options.adapter);
  assertArchive(destination);
  const relative = path.relative(source, destination);
  if (
    relative === "" ||
    (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative))
  )
    throw new Error("ARCHIVE_OUTPUT_INSIDE_SOURCE");
  const files = await phase("inputManifest", () => directoryManifest(source)),
    meta = await metadata(source);
  if (!files.length) throw new Error("EMPTY_COMPONENT_DIRECTORY");
  await requireCutsceneDocumentRegistration(source, files);
  if (!adapter.native && files.some((f) => f.file.startsWith(".sc2mcp-locales/")))
    throw new Error("LOCALE_PACK_REQUIRES_NATIVE_BACKEND");
  const metadataIndex = new Map(
    meta.manifest?.entries.filter((e) => !e.internal).map((e) => [archiveStorageKey(e.localPath), e]),
  );
  const records = files.map((f) => {
    const known = metadataIndex.get(archiveStorageKey(f.file));
    if (f.file.startsWith(".sc2mcp-locales/") && !known)
      throw new Error("UNTRACKED_ARCHIVE_LOCALE_ENTRY");
    return {
      ...f,
      name: known?.name ?? f.file,
      locale: known?.locale ?? 0,
      flags: known?.flags ?? 0,
      time: known?.fileTime ?? "0",
    };
  });
  const original = await readSnapshot(destination);
  if (original.exists && !(await fs.lstat(destination)).isFile())
    throw new Error("ARCHIVE_DESTINATION_NOT_FILE");
  await fs.mkdir(path.dirname(destination), { recursive: true });
  const outputRoot = await fs.mkdtemp(path.join(path.dirname(destination), ".sc2mcp-export-"));
  const staging = await fs.mkdtemp(path.join(os.tmpdir(), "sc2mcp-pack-"));
  const packed = path.join(outputRoot, "result.SC2Map"),
    snapshot = path.join(staging, "source"),
    reopened = path.join(staging, "reopened");
  let backup: string | undefined;
  try {
    await fs.mkdir(snapshot);
    await fs.mkdir(reopened);
    await phase("privateCopy", async () => {
      for (const f of files) {
        await fs.mkdir(path.dirname(path.join(snapshot, f.file)), { recursive: true });
        await fs.copyFile(path.join(source, f.file), path.join(snapshot, f.file));
      }
    });
    assertManifestEqual(
      files,
      await phase("snapshotManifest", () => directoryManifest(snapshot)),
      "STALE_ARCHIVE_SOURCE_DURING_SNAPSHOT",
    );
    const plan = path.join(staging, "entries.tsv");
    await fs.writeFile(
      plan,
      records.map((f) => [f.name, f.file, f.locale, f.flags, f.time].join("\t")).join("\n") + "\n",
    );
    await phase("adapterPack", () =>
      runAdapter(
        adapter.path,
        ["pack", snapshot, packed, ...(adapter.native ? [plan] : [])],
        options.timeoutMs,
      ),
    );
    if (!(await fs.stat(packed)).isFile() || !(await fs.stat(packed)).size)
      throw new Error("EMPTY_PACKED_ARCHIVE");
    const verified = await phase("reopenVerification", () =>
      extractTo(adapter, packed, reopened, options.timeoutMs),
    );
    assertReopenedFiles(files, verified.files);
    if (verified.manifest) {
      const identities = new Set(
        verified.manifest.entries
          .filter((e) => !e.internal)
          .map((e) => `${safeArchivePath(e.name).toLowerCase()}:${e.locale}`),
      );
      if (
        records.some((r) => !identities.has(`${safeArchivePath(r.name).toLowerCase()}:${r.locale}`))
      )
        throw new Error("ARCHIVE_ENTRY_IDENTITY_CHANGED");
    }
    if (options.beforePublish) await phase("callerFreshness", options.beforePublish);
    await withArchiveLock(destination, async () => {
      await assertSnapshots((file) => file, new Map([[destination, original]]));
      const stagedBackup = path.join(outputRoot, "original.bak");
      if (original.exists && (options.backup ?? true)) {
        backup = destination + ".sc2uimcp.bak";
        await fs.writeFile(stagedBackup, original.bytes, { flag: "wx" });
      }
      if (options.beforePublish) await phase("callerFreshness", options.beforePublish);
      assertManifestEqual(
        files,
        await phase("finalSourceManifest", () => directoryManifest(source)),
        "STALE_ARCHIVE_SOURCE",
      );
      await assertSnapshots((file) => file, new Map([
        [path.join(source, archiveMetadataFile), meta.snapshot],
        [destination, original],
      ]));
      if (backup) await fs.rename(stagedBackup, backup);
      await phase("publication", async () => {
        if (!original.exists) return fs.link(packed, destination);
        await assertSnapshots((file) => file, new Map([[destination, original]]));
        await fs.rename(packed, destination);
      });
    });
    return {
      operation: "pack",
      archive: destination,
      componentDirectory: source,
      adapter: adapter.path,
      backup,
      verification: {
        entryCount: files.length,
        contentSha256: Object.fromEntries(files.map((f) => [f.file, f.sha256])),
        reopened: true,
      },
      performance: {
        elapsedMilliseconds: Math.round(performance.now() - started),
        stagesMilliseconds: Object.fromEntries(
          Object.entries(stages).map(([name, ms]) => [name, Math.round(ms * 1000) / 1000]),
        ),
        inputFiles: files.length,
        inputBytes: files.reduce((total, file) => total + file.size, 0),
        scope:
          "Archive pack only; includes publication callbacks, excludes caller preparation and final temporary-directory cleanup. Stages are sequential measured work, not a sum of all filesystem activity.",
      },
    };
  } finally {
    await fs.rm(staging, { recursive: true, force: true });
    await fs.rm(outputRoot, { recursive: true, force: true });
  }
}
