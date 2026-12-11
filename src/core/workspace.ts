import {formatUiXml,isUiXml} from './uiXmlFormat.js';
import { lstatSync, promises as fs } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { BinaryTransactions } from "./binaryTransactions.js";
import { internalWorkspaceDirectory } from "./discoveryPaths.js";
import { WorkspaceFileHistory } from "./workspaceFileHistory.js";
import { WorkspaceDraftHistory } from "./workspaceDraftHistory.js";
import { recoverFileJournals } from "./recoveryJournal.js";
import { TransactionQueue, readSnapshot, decodeUtf8, assertSnapshots, changedSnapshot, commitFiles, type FileSnapshot } from "./fileTransactions.js";
import { LayoutDocument } from "./layoutDocument.js";
import { StyleDocument } from "./styleDocument.js";
import { CrossFileResolver } from "./resolver.js";
import { validateLayout } from "./validator.js";
import { applyLayoutOperations } from "./layoutOperations.js";
import { SchemaRegistry } from "../schema/schemaRegistry.js";
import type { ApplyTransactionResult, LayoutOperation, MutationResult, ValidationReport } from "./types.js";

const layoutSource = /\.(?:SC2Layout|StormLayout)$/i;
const styleSource = /\.SC2Style$/i;
const stringSource = /(?:GameStrings|ObjectStrings|TriggerStrings|EditorStrings)\.txt$/i;

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function shortPreview(before: string, after: string, max = 5000): string {
  if (before === after) return "No changes";
  let prefix = 0;
  while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < before.length - prefix &&
    suffix < after.length - prefix &&
    before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
  ) suffix++;
  const b = before.slice(Math.max(0, prefix - 250), before.length - suffix + 250);
  const a = after.slice(Math.max(0, prefix - 250), after.length - suffix + 250);
  const text = `--- before\n${b}\n+++ after\n${a}`;
  return text.length > max ? text.slice(0, max) + "\n… preview truncated …" : text;
}

async function readOptional(file: string): Promise<{ exists: boolean; text: string }> {
  const snapshot = await readSnapshot(file); return { exists: snapshot.exists, text: decodeUtf8(snapshot.bytes, file) };
}
export interface RawTransactionOptions {
  dryRun?: boolean; stage?: boolean; backup?: boolean; expectedSha256?: Record<string, string>; summary?: string;
  backupSuffix?: string; requireMissing?: boolean | string[]; requireExisting?: boolean; accept?: () => boolean;
  includePreview?: boolean;
}
interface DirectoryRead {directory:string;entries:string[];accept:(entry:import('node:fs').Dirent)=>boolean}
interface TextDraftState {
  text: string;
  creates: boolean;
  base: FileSnapshot;
  group: Set<string>;
  reads: Map<string, FileSnapshot>;
  directories: Map<string, DirectoryRead>;
  effective: Map<string, string>;
}
type ReadSet = Map<string, FileSnapshot> & { effective: Map<string, string>;directories:Map<string,DirectoryRead> };
export interface WorkspaceReadMemo {readonly kind:'workspace-read-memo'}

/** Owns component paths, dependency reads, staged drafts and transactional writes for one project root. */
export class Workspace {
  readonly root: string;
  readonly binary: BinaryTransactions;
  private readonly drafts = new Map<string, string>();
  private readonly draftCreates = new Set<string>();
  readonly transactions: TransactionQueue;
  private readonly draftBases = new Map<string, FileSnapshot>();
  private readonly draftGroups = new Map<string, Set<string>>();
  private readonly draftReadSets = new Map<string, Map<string, FileSnapshot>>();
  private readonly draftDirectories=new Map<string,Map<string,DirectoryRead>>();
  private readonly draftEffectiveReads = new Map<string, Map<string, string>>();
  private readonly reads = new AsyncLocalStorage<ReadSet>();
  private readonly readMemos=new WeakMap<WorkspaceReadMemo,ReadSet>();
  private readonly readPreparations = new WeakMap<ReadSet, Map<object, Promise<unknown>>>();
  private runReadScope<T>(reads: ReadSet, work: () => Promise<T>): Promise<T> {
    return this.reads.run(reads, async () => {
      try {
        return await work();
      } finally {
        this.readPreparations.delete(reads);
      }
    });
  }
  withReadSet<T>(work: () => Promise<T>): Promise<T> {
    return this.reads.getStore() ? work() : this.runReadScope(
      Object.assign(new Map<string, FileSnapshot>(), {
        effective: new Map<string, string>(), directories: new Map<string, DirectoryRead>(),
      }), work,
    );
  }
  get trackingReads(): boolean { return this.reads.getStore() !== undefined; }
  /** Share guarded dependency preparation only inside this read scope.
   * Work must capture its inputs through the tracked readers. Failed work may
   * retry; independent calls and isolated read memos never share preparation.
   */
  prepareReadScope<T>(key: object, work: () => Promise<T>): Promise<T> {
    const reads = this.reads.getStore();
    if (!reads) return work();
    let preparations = this.readPreparations.get(reads);
    if (!preparations) this.readPreparations.set(reads, (preparations = new Map()));
    const prior = preparations.get(key);
    if (prior) return prior as Promise<T>;
    const prepared = Promise.resolve()
      .then(work)
      .catch((error) => {
        if (preparations.get(key) === prepared) preparations.delete(key);
        throw error;
      });
    preparations.set(key, prepared);
    return prepared;
  }
  private mergeReads(reads:ReadSet){
    for(const [file,snapshot]of reads)this.captureRead(file,snapshot);
    for(const [file,text]of reads.effective)this.captureEffective(file,text);
    const target=this.reads.getStore();if(!target)return;
    for(const [key,directory]of reads.directories){const previous=target.directories.get(key);if(previous&&JSON.stringify(previous.entries)!==JSON.stringify(directory.entries))throw Error('STALE_DIRECTORY_DEPENDENCY: '+directory.directory);target.directories.set(key,directory);}
    if(target.directories.size>8192)throw Error('DIRECTORY_DEPENDENCY_LIMIT');
  }
  /** Isolated cache dependencies, replayable into later guarded operations. */
  async memoizeReads<T>(work:()=>Promise<T>):Promise<{value:T;memo:WorkspaceReadMemo}>{
    const reads:ReadSet=Object.assign(new Map<string,FileSnapshot>(),{effective:new Map<string,string>(),directories:new Map<string,DirectoryRead>()});
    const value=await this.runReadScope(reads,work);this.mergeReads(reads);
    const memo:WorkspaceReadMemo=Object.freeze({kind:'workspace-read-memo'});this.readMemos.set(memo,reads);return {value,memo};
  }
  async reuseReads(memo:WorkspaceReadMemo):Promise<boolean>{
    const reads=this.readMemos.get(memo);if(!reads)throw Error('FOREIGN_READ_MEMO');
    // Compare content, not only timestamps: same-size edits and restored mtimes
    // must invalidate cached interpretation and its eventual transaction guard.
    if(await changedSnapshot(file=>file,reads)!==undefined)return false;
    for(const [file,expected]of reads.effective){const key=this.fileKey(file),current=this.drafts.get(key)??decodeUtf8((await this.binary.read(key)).bytes,file);if(current!==expected)return false;}
    for(const directory of reads.directories.values()){
      let entries;try{entries=await fs.readdir(directory.directory,{withFileTypes:true});}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return false;throw e;}
      if(JSON.stringify(entries.filter(directory.accept).map(e=>e.name).sort())!==JSON.stringify(directory.entries))return false;
    }
    this.mergeReads(reads);return true;
  }
  readMemoFingerprint(memo:WorkspaceReadMemo,identities:ReadonlyMap<string,string>=new Map(),relativeToWorkspace=false):string{
    const reads=this.readMemos.get(memo);if(!reads)throw Error('FOREIGN_READ_MEMO');const hash=createHash('sha256');
    const workspaceIdentity = (file: string) => {
      if (!relativeToWorkspace || !path.isAbsolute(file)) return file;
      const relative = path.relative(this.root, file);
      if (relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative))
        return file;
      return "@sc2mcp/target/" + relative.replaceAll("\\", "/");
    };
    const seen = new Map<string, string>();
    const identity = (file: string, fallback = workspaceIdentity(file)) => {
      const key = identities.get(file) ?? fallback, previous = seen.get(key);
      if (previous !== undefined && previous !== file) throw Error("READ_MEMO_IDENTITY_COLLISION");
      seen.set(key, file);
      return key;
    };
    for(const [file,snapshot]of [...reads].map(([file,value])=>[identity(file),value] as const).sort(([a],[b])=>a.localeCompare(b)))hash.update(JSON.stringify([file,snapshot.exists,createHash('sha256').update(snapshot.bytes).digest('hex')]));
    for(const [file,text]of [...reads.effective].map(([file,value])=>[identity(file),value] as const).sort(([a],[b])=>a.localeCompare(b)))hash.update(JSON.stringify([file,sha256(text)]));
    for (const [key, directory] of [...reads.directories].map(([key, value]) => {
      const [, scope] = JSON.parse(key) as [string, string];
      return [identity(key, JSON.stringify([workspaceIdentity(value.directory), scope])), value] as const;
    }).sort(([a], [b]) => a.localeCompare(b))) hash.update(JSON.stringify([key, directory.entries]));
    return hash.digest('hex');
  }
  private captureRead(absolute: string, snapshot: FileSnapshot) {
    const reads = this.reads.getStore(); if (!reads) return;
    const previous = reads.get(absolute);
    if (previous && (previous.exists !== snapshot.exists || !previous.bytes.equals(snapshot.bytes))) throw new Error(`STALE_DEPENDENCY: ${absolute}`);
    reads.set(absolute, snapshot);
  }
  private captureEffective(absolute: string, text: string) {
    const reads = this.reads.getStore(); if (!reads) return;
    const previous = reads.effective.get(absolute);
    if (previous !== undefined && previous !== text) throw new Error(`STALE_DEPENDENCY_DRAFT: ${absolute}`);
    reads.effective.set(absolute, text);
  }
  async readDirectory(directory:string,scope:string,accept:(entry:import('node:fs').Dirent)=>boolean=()=>true) {
    const absolute=path.resolve(directory),entries=await fs.readdir(absolute,{withFileTypes:true}),reads=this.reads.getStore();
    if(reads){const key=JSON.stringify([absolute,scope]),snapshot={directory:absolute,entries:entries.filter(accept).map(e=>e.name).sort(),accept},old=reads.directories.get(key);if(old&&JSON.stringify(old.entries)!==JSON.stringify(snapshot.entries))throw new Error('STALE_DIRECTORY_DEPENDENCY: '+absolute);reads.directories.set(key,snapshot);if(reads.directories.size>8192)throw new Error('DIRECTORY_DEPENDENCY_LIMIT');}
    return entries;
  }

  async readDependency(file: string, optional = false): Promise<string> {
    const absolute = path.resolve(file), snapshot = await readSnapshot(absolute);
    this.captureRead(absolute, snapshot);
    if (!snapshot.exists && !optional) throw new Error(`Dependency not found: ${absolute}`);
    return decodeUtf8(snapshot.bytes, absolute);
  }
  async readBinaryDependency(file:string,optional=false):Promise<Buffer>{
    const absolute=path.resolve(file),snapshot=await readSnapshot(absolute);
    this.captureRead(absolute,snapshot);
    if(!snapshot.exists&&!optional)throw new Error(`Dependency not found: ${absolute}`);
    return Buffer.from(snapshot.bytes);
  }
  private draftRevision = 0;
  coupledDraftFiles(files:string[]):string[]{const result=new Set(files.map(file=>this.fileKey(file)));for(const file of result)for(const member of this.draftGroups.get(file)??[])result.add(member);return [...result];}
  draftFiles(): string[] { return [...this.drafts.keys()]; }
  private clearDraft(file: string) { this.drafts.delete(file); this.draftCreates.delete(file); this.draftBases.delete(file); this.draftGroups.delete(file); this.draftReadSets.delete(file); this.draftEffectiveReads.delete(file);this.draftDirectories.delete(file); this.draftRevision++; }
  private assertCompleteGroup(keys: string[]) {
    for (const key of keys) if ([...(this.draftGroups.get(key) ?? [])].some(file => !keys.includes(file))) throw new Error("PARTIAL_TEXT_TRANSACTION: save/discard the full staged group first");
  }
  private captureDrafts(keys: string[]) {
    const state = new Map<string, TextDraftState>();
    for (const key of keys) {
      const text = this.drafts.get(key);
      if (text === undefined) continue;
      state.set(key, { text, creates: this.draftCreates.has(key), base: this.draftBases.get(key)!,
        group: this.draftGroups.get(key)!, reads: this.draftReadSets.get(key)!,
        directories: this.draftDirectories.get(key)!, effective: this.draftEffectiveReads.get(key)! });
    }
    return state;
  }
  private restoreDrafts(keys: string[], expected: Map<string, TextDraftState>, target: Map<string, TextDraftState>) {
    this.binary.assertNoDraft(keys);
    for (const key of keys)
      if (this.drafts.get(key) !== expected.get(key)?.text || this.draftGroups.get(key) !== expected.get(key)?.group)
        throw Error("WORKSPACE_DRAFT_HISTORY_STALE: " + key);
    for (const key of keys) {
      this.clearDraft(key);
      const row = target.get(key);
      if (!row) continue;
      this.drafts.set(key, row.text);
      if (row.creates) this.draftCreates.add(key);
      this.draftBases.set(key, row.base);
      this.draftGroups.set(key, row.group);
      this.draftReadSets.set(key, row.reads);
      this.draftDirectories.set(key, row.directories);
      this.draftEffectiveReads.set(key, row.effective);
    }
    return {};
  }


  constructor(root: string, readonly schema?: SchemaRegistry) {
    this.root = path.resolve(root);
    this.transactions = new TransactionQueue(this.root,() => recoverFileJournals(this.root,file => this.resolveUserPath(file)));
    this.draftHistory = new WorkspaceDraftHistory(this.transactions);
    this.binary = new BinaryTransactions(this.root, file => this.resolveUserPath(file), file => this.drafts.get(file), file => { this.clearDraft(file); }, this.transactions, files => { this.assertCompleteGroup(files); for (const file of files) if (this.drafts.has(file)) throw new Error(`TEXT_TRANSACTION_STAGED: ${file}; save/discard before binary editing`); }, this.draftHistory);
    this.history = new WorkspaceFileHistory(this.root, file => this.resolveUserPath(file), this.transactions, files => {
      this.binary.assertNoDraft(files);
      for (const file of files) if (this.drafts.has(file)) throw Error(`TEXT_TRANSACTION_STAGED: ${file}`);
    });
  }
  readonly history: WorkspaceFileHistory;
  readonly draftHistory: WorkspaceDraftHistory;
  recover() { return this.transactions.run(async () => ({ checked:true })); }

  resolveUserPath(file: string): string {
    const candidate = path.resolve(this.root, file);
    const rel = path.relative(this.root, candidate);
    if (rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) throw new Error("Path escapes SC2_UI_ROOT");
    let ancestor = this.root;
    for (const part of rel.split(path.sep).filter(Boolean)) {
      ancestor = path.join(ancestor, part);
      try { if (lstatSync(ancestor).isSymbolicLink()) throw new Error("Workspace symlink paths are not editable"); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") break; throw error; }
    }
    return candidate;
  }

  private fileKey(file: string): string {
    return path.relative(this.root, this.resolveUserPath(file)).replaceAll("\\", "/");
  }

  private async listMatchingFiles(pattern: RegExp): Promise<string[]> {
    const out: string[] = [];
    const walk = async (dir: string) => {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isDirectory() && internalWorkspaceDirectory(entry.name)) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) await walk(full);
        else if (pattern.test(entry.name)) out.push(path.relative(this.root, full).replaceAll("\\", "/"));
      }
    };
    await walk(this.root);
    for (const file of this.drafts.keys()) if (pattern.test(file) && !out.includes(file)) out.push(file);
    return out.sort();
  }

  async listLayoutFiles(): Promise<string[]> {
    return this.listMatchingFiles(layoutSource);
  }

  async listStyleFiles(): Promise<string[]> {
    return this.listMatchingFiles(styleSource);
  }

  async listStringFiles(): Promise<string[]> {
    return this.listMatchingFiles(stringSource);
  }

  async listFiles(): Promise<{ layouts: string[]; styles: string[] }> {
    const files = await this.listMatchingFiles(new RegExp(layoutSource.source + "|" + styleSource.source, "i"));
    return { layouts: files.filter(file => layoutSource.test(file)), styles: files.filter(file => styleSource.test(file)) };
  }

  async listTextFiles(includeLayouts = false): Promise<{ layouts: string[]; styles: string[]; strings: string[] }> {
    const patterns = includeLayouts ? [layoutSource, styleSource, stringSource] : [styleSource, stringSource];
    const files = await this.listMatchingFiles(new RegExp(patterns.map(pattern => pattern.source).join("|"), "i"));
    return {
      layouts: includeLayouts ? files.filter(file => layoutSource.test(file)) : [],
      styles: files.filter(file => styleSource.test(file)),
      strings: files.filter(file => stringSource.test(file)),
    };
  }

  async read(file: string, includeDraft = true): Promise<{ absolute: string; text: string; doc: LayoutDocument }> {
    const absolute = this.resolveUserPath(file);
    const key = this.fileKey(file);
    const raw = await this.readRaw(key, includeDraft);
    if (!raw.exists && !raw.staged) throw new Error(`File not found: ${key}`);
    const text = raw.text;
    return { absolute, text, doc: new LayoutDocument(text) };
  }

  async createFile(file: string, kind: "layout" | "style", options: { dryRun?: boolean; stage?: boolean } = {}): Promise<MutationResult> {
    const key = this.fileKey(file);
    if (!(kind === "layout" ? /\.(?:SC2Layout|StormLayout)$/i : /\.SC2Style$/i).test(key)) throw new Error(`Invalid ${kind} extension`);
    const source = kind === "layout" ? `<?xml version="1.0" encoding="utf-8" standalone="yes"?>\n<Desc>\n</Desc>\n` : `<?xml version="1.0" encoding="utf-8" standalone="yes"?>\n<StyleFile>\n</StyleFile>\n`;
    return (await this.applyRawTransaction([key], () => new Map([[key, source]]), { ...options, requireMissing: true, summary: `Create ${kind} file ${key}` })).files[0]!;
  }

  async readStyle(file: string, includeDraft = true): Promise<{ absolute: string; text: string; doc: StyleDocument }> {
    const absolute = this.resolveUserPath(file);
    const key = this.fileKey(file);
    const raw = await this.readRaw(key, includeDraft);
    if (!raw.exists && !raw.staged) throw new Error(`File not found: ${key}`);
    const text = raw.text;
    return { absolute, text, doc: new StyleDocument(text) };
  }

  async createLayoutWithInclude(file: string, includeIn: string, options: { dryRun?: boolean; stage?: boolean } = {}) {
    const key = this.fileKey(file), includeKey = this.fileKey(includeIn);
    if (key === includeKey || !/\.(?:SC2Layout|StormLayout)$/i.test(key)) throw new Error("Invalid layout/Include target");
    const result = await this.applyRawTransaction([key, includeKey], async sources => {
      const target = await this.readRaw(key), index = await this.readRaw(includeKey);
      if (target.exists || target.staged) throw new Error(`File already exists: ${key}`);
      if (!index.exists && !index.staged) throw new Error(`Include file not found: ${includeKey}`);
      const document = new LayoutDocument(sources.get(includeKey)!); document.addInclude(key);
      return new Map([[key, `<?xml version="1.0" encoding="utf-8" standalone="yes"?>\n<Desc>\n</Desc>\n`], [includeKey, document.source]]);
    }, { ...options, summary: "Create layout and register Include as one staged group" });
    return { created: result.files[0]!, include: result.files[1]!, saveFiles: [key, includeKey] };
  }

  async readRaw(file: string, includeDraft = true): Promise<{ absolute: string; file: string; text: string; exists: boolean; staged: boolean }> {
    const absolute = this.resolveUserPath(file);
    const key = this.fileKey(file);
    const snapshot = await readSnapshot(absolute); this.captureRead(absolute, snapshot);
    const disk = { exists: snapshot.exists, text: decodeUtf8(snapshot.bytes, key) };
    const byteText = includeDraft ? await this.binary.stagedText(key) : undefined;
    const staged = includeDraft && (this.drafts.has(key) || byteText !== undefined);
    const text = byteText ?? (staged ? this.drafts.get(key)! : disk.text);
    if (includeDraft) this.captureEffective(absolute, text);
    return { absolute, file: key, text, exists: disk.exists, staged };
  }

  async applyRawTransaction(
    files: string[],
    transform: (sources: ReadonlyMap<string, string>) => Map<string, string> | Promise<Map<string, string>>,
    options: RawTransactionOptions = {},
  ): Promise<{ accepted: true; files: MutationResult[]; efficiency: { toolCalls: 1; files: number } }> {
    if (!this.trackingReads) return this.withReadSet(() => this.applyRawTransaction(files, transform, options));
    return this.transactions.run(async () => {
      const keys = [...new Set(files.map(file => this.fileKey(file)))];
      if (!keys.length || keys.length > 64) throw new Error("A raw transaction requires 1..64 files");
      this.binary.assertNoDraft(keys); this.assertCompleteGroup(keys);
      const requireMissing = new Set(options.requireMissing === true ? keys : Array.isArray(options.requireMissing) ? options.requireMissing.map(file=>this.fileKey(file)) : []);
      if([...requireMissing].some(key=>!keys.includes(key)))throw new Error("Undeclared create target");
      const revision = this.draftRevision;
      const reads = this.reads.getStore()!;
      const absoluteKeys = new Set(keys.map(key => this.resolveUserPath(key)));
      const dependencyReads = () => {
        const collected = new Map<string, FileSnapshot>();
        for (const key of keys) for (const [file, snapshot] of this.draftReadSets.get(key) ?? []) collected.set(file, snapshot);
        for (const [file, snapshot] of reads) {
          const old = collected.get(file);
          if (old && (old.exists !== snapshot.exists || !old.bytes.equals(snapshot.bytes))) throw new Error(`STALE_DEPENDENCY: ${file}`);
          collected.set(file, snapshot);
        }
        for (const file of absoluteKeys) collected.delete(file);
        return collected;
      };
      const effectiveDependencies = () => {
        const effective = new Map<string, string>();
        for (const key of keys) for (const [file, text] of this.draftEffectiveReads.get(key) ?? []) effective.set(file, text);
        for (const [file, text] of reads.effective) {
          const previous = effective.get(file);
          if (previous !== undefined && previous !== text) throw new Error(`STALE_DEPENDENCY_DRAFT: ${file}`);
          effective.set(file, text);
        }
        for (const file of absoluteKeys) effective.delete(file);
        return effective;
      };
      const directoryDependencies=()=>{const directories=new Map<string,DirectoryRead>();for(const key of keys)for(const [id,snapshot]of this.draftDirectories.get(key)??[])directories.set(id,snapshot);for(const [id,snapshot]of reads.directories){const old=directories.get(id);if(old&&JSON.stringify(old.entries)!==JSON.stringify(snapshot.entries))throw new Error('STALE_DIRECTORY_DEPENDENCY: '+snapshot.directory);directories.set(id,snapshot);}return directories;};
      const verifyDirectories=async()=>{for(const snapshot of directoryDependencies().values()){
        const writable=(name:string)=>{const absolute=path.join(snapshot.directory,name);return [...absoluteKeys].some(key=>key===absolute||key.startsWith(absolute+path.sep));};
        const before=snapshot.entries.filter(name=>!writable(name)),after=(await fs.readdir(snapshot.directory,{withFileTypes:true})).filter(snapshot.accept).map(e=>e.name).filter(name=>!writable(name)).sort();if(JSON.stringify(before)!==JSON.stringify(after))throw new Error('STALE_DIRECTORY_DEPENDENCY: '+snapshot.directory);
      }};
      const verify = async () => {
        await verifyDirectories();
        await assertSnapshots(file => file, dependencyReads());
        for (const [file, text] of effectiveDependencies()) {
          if (decodeUtf8((await this.binary.read(file)).bytes, file) !== text) throw new Error(`STALE_DEPENDENCY_DRAFT: ${file}`);
        }
      };
      const guard = () => { this.binary.assertNoDraft(keys); if (revision !== this.draftRevision) throw new Error("STALE_TEXT_DRAFT: draft changed during transaction"); };
      const disk = new Map<string, FileSnapshot>(), current = new Map<string, string>();
      for (const key of keys) {
        const snapshot = await readSnapshot(this.resolveUserPath(key)), text = decodeUtf8(snapshot.bytes, key), base = this.draftBases.get(key);
        if (base && (base.exists !== snapshot.exists || !base.bytes.equals(snapshot.bytes))) throw new Error(`STALE_TEXT_DRAFT: ${key}; disk changed after staging`);
        if (requireMissing.has(key) && (snapshot.exists || this.hasDraft(key))) throw new Error(`File already exists: ${key}`);
        if (options.requireExisting && !snapshot.exists && !this.hasDraft(key)) throw new Error(`File not found: ${key}`);
        if (options.expectedSha256?.[key] && sha256(text) !== options.expectedSha256[key]) throw new Error(`File changed since it was read: ${key}`);
        disk.set(key, snapshot); current.set(key, this.drafts.get(key) ?? text);
        this.captureRead(this.resolveUserPath(key), snapshot);
        this.captureEffective(this.resolveUserPath(key), current.get(key)!);
      }
      await verify(); guard();
      const transformed = await transform(new Map(current));
      for (const [key, value] of transformed) if (!current.has(key) || typeof value !== "string") throw new Error(`Invalid or undeclared transformer output: ${key}`);
      const next = new Map(keys.map(key => {const value=transformed.get(key)??current.get(key)!;return [key,isUiXml(key)&&value!==current.get(key)?formatUiXml(value):value];}));
      const dryRun = options.dryRun ?? true, stage = options.stage ?? true, accepted = options.accept?.() ?? true;
      const changed = keys.filter(key => next.get(key) !== (stage ? current.get(key) : decodeUtf8(disk.get(key)!.bytes, key)) || ((requireMissing.has(key) || (!stage && this.draftCreates.has(key))) && !disk.get(key)!.exists));
      await assertSnapshots(file => this.resolveUserPath(file), disk); await verify(); guard();
      if (!dryRun && accepted && (changed.length || (!stage && keys.some(key => this.drafts.has(key))))) {
        if (stage) {
          const before = this.captureDrafts(keys);
          const group = new Set(keys);
          const dependencies = dependencyReads(), effective = effectiveDependencies();
          for (const key of changed) if(!disk.get(key)!.exists)this.draftCreates.add(key);
          for (const key of keys) { this.drafts.set(key, next.get(key)!); this.draftBases.set(key, disk.get(key)!); this.draftGroups.set(key, group); }
          for (const key of keys) {this.draftReadSets.set(key, dependencies);this.draftDirectories.set(key,directoryDependencies());}
          for (const key of keys) this.draftEffectiveReads.set(key, effective);
          this.draftRevision++;
          const after = this.captureDrafts(keys);
          const rows = [...before.values(), ...after.values()];
          const retainedBytes = rows.reduce((sum, row) => sum + row.text.length * 2 + row.base.bytes.length, 0);
          this.draftHistory.record({ files: keys, kind: "text", retainedBytes,
            verify: () => assertSnapshots(file => this.resolveUserPath(file), disk),
            restore: direction => direction === "undo" ? this.restoreDrafts(keys, after, before) : this.restoreDrafts(keys, before, after),
          });
        } else {
          await commitFiles(file => this.resolveUserPath(file), disk, new Map(changed.map(key => [key, Buffer.from(next.get(key)!)])), { backup: options.backup, backupSuffix: options.backupSuffix, guard, verify,journalRoot:this.root,retainHistory:true });
          for (const key of keys) this.clearDraft(key);
          this.draftHistory.supersede(keys);
        }
      }
      return { accepted: true, files: keys.map(key => ({
        changed: changed.includes(key), beforeSha256: sha256(decodeUtf8(disk.get(key)!.bytes, key)), afterSha256: sha256(next.get(key)!), file: key, dryRun,
        staged: !dryRun && accepted && stage && changed.length > 0,
        saved: !dryRun && accepted && !stage && changed.includes(key),
        summary: options.summary ?? `Apply atomic raw transaction to ${keys.length} file(s)`,
        preview: options.includePreview === false ? undefined :
          !disk.get(key)!.exists && (requireMissing.has(key) || this.draftCreates.has(key)) && next.get(key) === ""
            ? "Create empty file"
            : shortPreview(current.get(key)!, next.get(key)!),
      })), efficiency: { toolCalls: 1, files: keys.length } };
    });
  }

  async mutate(file: string, options: { dryRun?: boolean; stage?: boolean; expectedSha256?: string; backup?: boolean; summary: string }, fn: (doc: LayoutDocument) => void): Promise<MutationResult> {
    const key = this.fileKey(file);
    return (await this.applyRawTransaction([key], sources => {
      const doc = new LayoutDocument(sources.get(key)!); fn(doc); return new Map([[key, doc.source]]);
    }, { ...options, stage: options.stage ?? false, expectedSha256: options.expectedSha256 ? { [key]: options.expectedSha256 } : undefined })).files[0]!;
  }

  async apply(
    file: string,
    operations: LayoutOperation[],
    options: {
      dryRun?: boolean;
      stage?: boolean;
      expectedSha256?: string;
      backup?: boolean;
      validate?: boolean;
      allowInvalid?: boolean;
      summary?: string;
    } = {},
  ): Promise<ApplyTransactionResult> {
    if (!this.schema) throw new Error("Schema registry is not configured");
    if (!operations.length) throw new Error("ui.apply requires at least one operation");
    if (operations.length > 100) throw new Error("ui.apply accepts at most 100 operations");

    const key = this.fileKey(file);
    let execution!: ReturnType<typeof applyLayoutOperations>;
    let validation: ValidationReport | undefined;
    let accepted = true;
    const shouldValidate = options.validate ?? true;
    const transaction = await this.applyRawTransaction([key], async sources => {
      const doc = new LayoutDocument(sources.get(key)!);
      execution = applyLayoutOperations(doc, this.schema!, operations);
      validation = shouldValidate ? validateLayout(key, doc, this.schema!, await this.resolver(new Map([[key, doc.source]]))) : undefined;
      accepted = !validation || validation.valid || Boolean(options.allowInvalid);
      return new Map([[key, doc.source]]);
    }, { ...options, requireExisting: true, expectedSha256: options.expectedSha256 ? { [key]: options.expectedSha256 } : undefined, accept: () => accepted });
    return { mutation: transaction.files[0]!, accepted, applied: execution.applied, aliases: execution.aliases, validation, efficiency: { toolCalls: 1, operations: operations.length, includesValidation: shouldValidate, includesDiff: true } };
  }

  async mutateStyle(file: string, options: { dryRun?: boolean; stage?: boolean; expectedSha256?: string; summary: string }, fn: (doc: StyleDocument) => void): Promise<MutationResult> {
    const key = this.fileKey(file);
    return (await this.applyRawTransaction([key], sources => {
      const doc = new StyleDocument(sources.get(key)!); fn(doc); return new Map([[key, doc.source]]);
    }, { ...options, expectedSha256: options.expectedSha256 ? { [key]: options.expectedSha256 } : undefined })).files[0]!;
  }

  async diff(file: string): Promise<{ file: string; changed: boolean; beforeSha256: string; afterSha256: string; preview: string }> {
    const key = this.fileKey(file);
    const disk = await readOptional(this.resolveUserPath(file));
    const draft = (await this.readRaw(key)).text;
    return {
      file: key,
      changed: disk.text !== draft,
      beforeSha256: sha256(disk.text),
      afterSha256: sha256(draft),
      preview: shortPreview(disk.text, draft),
    };
  }

  hasDraft(file: string): boolean {
    return this.drafts.has(this.fileKey(file)) || this.binary.hasDraft(file);
  }

  async save(file: string, options: { expectedSha256?: string; backup?: boolean; backupSuffix?: string } = {}): Promise<MutationResult & { savedFiles: string[] }> {
    const key = this.fileKey(file), keys = [...(this.draftGroups.get(key) ?? [key])];
    const result = await this.applyRawTransaction(keys, sources => new Map(sources), { ...options, dryRun: false, stage: false, expectedSha256: options.expectedSha256 ? { [key]: options.expectedSha256 } : undefined, summary: "Save the complete staged text transaction" });
    return { ...result.files.find(f => f.file === key)!, savedFiles: result.files.filter(f => f.saved).map(f => f.file) };
  }

  discard(file: string): boolean {
    const key = this.fileKey(file), keys = [...(this.draftGroups.get(key) ?? [key])];
    const binary = this.binary.discard(file, false).discarded;
    const existed = keys.some(f => this.drafts.has(f));
    for (const f of keys) this.clearDraft(f);
    if (existed) this.draftHistory.supersede(keys);
    return existed || binary;
  }

  async resolver(overrides = new Map<string, string>()): Promise<CrossFileResolver> {
    const files = await this.listFiles();
    return CrossFileResolver.build(files.layouts, files.styles, async (file) => {
      const key = this.fileKey(file);
      if (overrides.has(key)) return overrides.get(key)!;
      return (await this.readRaw(key)).text;
    });
  }

  async validate(file: string): Promise<ValidationReport> {
    if (!this.schema) throw new Error("Schema registry is not configured");
    const [{ doc }, resolver] = await Promise.all([this.read(file), this.resolver()]);
    return validateLayout(this.fileKey(file), doc, this.schema, resolver);
  }
}
