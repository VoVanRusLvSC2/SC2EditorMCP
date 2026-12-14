import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";
import type { FileSnapshot } from "./fileSnapshot.js";

interface JournalEntry { file:string; originalExists:boolean; afterExists:boolean; originalSha256:string; afterSha256:string; before:string; after?:string }
interface JournalManifest { version:1; state:"prepared"|"committed"; entries:JournalEntry[]; revisionId?:string; committedAt?:number }
export interface FileJournal { root:string; directory:string; manifest:JournalManifest; committed:boolean }
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const revisionPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const historyRoot = (root: string) => path.join(root, ".sc2mcp-history");
async function durable(file: string, bytes: Buffer | string) {
  const handle = await fs.open(file,"wx");
  try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
}
async function noSymlink(file: string) {
  try { if((await fs.lstat(file)).isSymbolicLink()) throw new Error("JOURNAL_SYMLINK"); }
  catch(e) { if((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }
}
async function cleanup(journal: FileJournal) {
  await fs.rm(journal.directory,{ recursive:true,force:true });
  await fs.rmdir(journal.root).catch(e => { if(!["ENOENT","ENOTEMPTY","EEXIST"].includes((e as NodeJS.ErrnoException).code ?? "")) throw e; });
}
async function manifestWrite(journal: FileJournal, manifest: JournalManifest) {
  const target = path.join(journal.directory,"manifest.json");
  const temporary = path.join(journal.directory,`manifest-${randomUUID()}.tmp`);
  const previous = await readOptional(target);
  const desired = Buffer.from(JSON.stringify(manifest)+"\n");
  await durable(temporary,desired);
  try {
    // Windows may briefly deny replacing an opened manifest. Retrying the same
    // atomic rename is safe only while the destination is still our old value.
    for(let attempt=0;;attempt++) {
      const current=await readOptional(target);
      if(!sameBytes(current,previous))throw new Error("JOURNAL_MANIFEST_CONFLICT: destination changed");
      try { await fs.rename(temporary,target);break; }
      catch(error) {
        const actual=await readOptional(target),temp=await readOptional(temporary);
        // An injected/post-rename failure must not cause a second replacement.
        if(!temp&&sameBytes(actual,desired))break;
        if(!sameBytes(actual,previous))throw new Error("JOURNAL_MANIFEST_CONFLICT: destination changed",{cause:error});
        if(!temp||!sameBytes(temp,desired))throw new Error("JOURNAL_MANIFEST_TEMP_CHANGED",{cause:error});
        if(!["EPERM","EACCES","EBUSY"].includes((error as NodeJS.ErrnoException).code??"")||attempt>=3)throw error;
        await new Promise(resolve=>setTimeout(resolve,[20,50,100][attempt]));
      }
    }
  } finally { await fs.rm(temporary,{force:true}).catch(()=>undefined); }
  journal.manifest = manifest; journal.committed = manifest.state === "committed";
}
async function readOptional(file:string):Promise<Buffer|undefined> {
  try{return await fs.readFile(file);}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw e;}
}
const sameBytes=(a:Buffer|undefined,b:Buffer|undefined)=>a===undefined?b===undefined:b!==undefined&&a.equals(b);
export async function prepareFileJournal(root: string, resolve: (file:string) => string, originals: ReadonlyMap<string,FileSnapshot>, next: ReadonlyMap<string,Buffer>, removed: ReadonlySet<string>, retainHistory = false): Promise<FileJournal | undefined> {
  if(!next.size) return undefined;
  if(retainHistory) await noSymlink(historyRoot(root));
  const journalRoot = path.join(root,".sc2mcp-journal"); await noSymlink(journalRoot); await fs.mkdir(journalRoot,{ recursive:true });
  const directory = await fs.mkdtemp(path.join(journalRoot,"commit-"));
  const journal: FileJournal = { root:journalRoot,directory,manifest:{ version:1,state:"prepared",entries:[],
    ...(retainHistory ? { revisionId: randomUUID() } : {}) },committed:false };
  try {
    for(const [file,bytes] of next) {
      const relative = path.relative(root,resolve(file)).replaceAll("\\","/");
      if(!relative || relative === ".." || relative.startsWith("../") || path.isAbsolute(relative) || relative.split("/").some(p => p.startsWith(".sc2mcp-"))) throw new Error("INVALID_JOURNAL_TARGET");
      const original = originals.get(file)!;
      const before = `${journal.manifest.entries.length}.before`;
      const after = `${journal.manifest.entries.length}.after`;
      await durable(path.join(directory,before),original.bytes);
      if (retainHistory) await durable(path.join(directory,after),bytes);
      journal.manifest.entries.push({ file:relative,originalExists:original.exists,afterExists:!removed.has(file),originalSha256:hash(original.bytes),afterSha256:hash(bytes),before,
        ...(retainHistory ? { after } : {}) });
    }
    await manifestWrite(journal,journal.manifest); return journal;
  } catch(e) { await cleanup(journal); throw e; }
}
async function retainCommittedJournal(journal: FileJournal) {
  if (!journal.manifest.revisionId) return cleanup(journal);
  const root = historyRoot(path.dirname(journal.root));
  await noSymlink(root);
  await fs.mkdir(root, { recursive: true });
  await fs.rename(journal.directory, path.join(root, journal.manifest.revisionId));
  await fs.rmdir(journal.root).catch(error => {
    if (!["ENOENT", "ENOTEMPTY", "EEXIST"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
  });
}
export async function commitFileJournal(journal?: FileJournal) {
  if(!journal) return;
  await manifestWrite(journal,{ ...journal.manifest,state:"committed", ...(journal.manifest.revisionId ? { committedAt: Date.now() } : {}) });
  // A committed journal left after an interrupted move is retained on recovery.
  await retainCommittedJournal(journal).catch(() => undefined);
}
export async function discardFileJournal(journal?: FileJournal) { if(journal) await cleanup(journal); }

function parseJournal(bytes: Buffer) {
  if(bytes.length > 1024*1024) throw new Error("INVALID_RECOVERY_JOURNAL_SIZE");
  let manifest: JournalManifest;
  try { manifest = JSON.parse(bytes.toString("utf8")) as JournalManifest; }
  catch(error) { throw new Error("INVALID_RECOVERY_JOURNAL_JSON: manual inspection required", { cause: error }); }
  if(!manifest || manifest.version !== 1 || !["prepared","committed"].includes(manifest.state) || !Array.isArray(manifest.entries) ||
     !manifest.entries.length || manifest.entries.length > 64 || (manifest.revisionId !== undefined &&
       (!revisionPattern.test(manifest.revisionId) || (manifest.state === "committed" && !Number.isSafeInteger(manifest.committedAt)))))
    throw new Error("INVALID_RECOVERY_JOURNAL");
  const seen = new Set<string>();
  for (const entry of manifest.entries) {
    if(!entry || typeof entry.file !== "string" || !entry.file || entry.file.includes("\\") || entry.file.split("/").some(p => !p || p === "." || p === ".." || p.startsWith(".sc2mcp-")) || path.isAbsolute(entry.file) || !/^\d+\.before$/.test(entry.before) || !/^[a-f0-9]{64}$/.test(entry.originalSha256) || !/^[a-f0-9]{64}$/.test(entry.afterSha256) || typeof entry.originalExists !== "boolean" || typeof entry.afterExists !== "boolean" || seen.has(entry.file) ||
      (manifest.revisionId && entry.after !== entry.before.replace(/\.before$/, ".after"))) throw new Error("INVALID_RECOVERY_ENTRY");
    seen.add(entry.file);
  }
  return manifest;
}

export async function readFileRevision(root: string, revisionId: string) {
  if (!revisionPattern.test(revisionId)) throw Error("INVALID_HISTORY_REVISION_ID");
  const home = historyRoot(root), directory = path.join(home, revisionId), file = path.join(directory, "manifest.json");
  await noSymlink(home); await noSymlink(directory); await noSymlink(file);
  const manifest = parseJournal(await fs.readFile(file));
  if (manifest.state !== "committed" || manifest.revisionId !== revisionId) throw Error("INVALID_HISTORY_REVISION");
  return { directory, manifest };
}

export async function listFileRevisionIds(root: string) {
  const home = historyRoot(root);
  await noSymlink(home);
  try {
    return (await fs.readdir(home, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory() && revisionPattern.test(entry.name)).map((entry) => entry.name);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

export async function readRevisionBytes(directory: string, name: string, expected: string) {
  if (!/^\d+\.(before|after)$/.test(name)) throw Error("INVALID_HISTORY_SNAPSHOT");
  const file = path.join(directory, name);
  await noSymlink(file);
  const bytes = await fs.readFile(file);
  if (hash(bytes) !== expected) throw Error("HISTORY_SNAPSHOT_HASH_MISMATCH");
  return bytes;
}

/** Called only while holding the workspace process lock. Preflight all targets
 * before restoration; unknown external content is never overwritten.
 */
export async function recoverFileJournals(root: string, resolve: (file:string) => string) {
  const journalRoot = path.join(root,".sc2mcp-journal"); await noSymlink(journalRoot);
  let directories;
  try { directories = await fs.readdir(journalRoot,{ withFileTypes:true }); }
  catch(e) { if((e as NodeJS.ErrnoException).code === "ENOENT") return { recovered:0 }; throw e; }
  let recovered = 0;
  for(const item of directories.sort((a,b) => a.name.localeCompare(b.name))) {
    if(!item.isDirectory() || item.isSymbolicLink() || !/^commit-[a-zA-Z0-9_-]+$/.test(item.name)) throw new Error("INVALID_RECOVERY_JOURNAL_DIRECTORY");
    const directory = path.join(journalRoot,item.name), manifestFile = path.join(directory,"manifest.json");
    await noSymlink(manifestFile);
    let bytes;
    try { bytes = await fs.readFile(manifestFile); }
    catch(e) {
      if((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      // No manifest means prepare was interrupted before the first target rename.
      await fs.rm(directory,{ recursive:true,force:true }); continue;
    }
    const manifest = parseJournal(bytes);
    const journal = { root:journalRoot,directory,manifest,committed:manifest.state === "committed" };
    if(journal.committed) { await retainCommittedJournal(journal); continue; }
    const originals: Array<{ target:string; bytes:Buffer; exists:boolean; disk:Buffer; diskExists:boolean }> = [];
    for(const entry of manifest.entries) {
      const target = resolve(entry.file);
      const before = path.join(directory,entry.before); await noSymlink(before);
      const original = await fs.readFile(before); if(hash(original) !== entry.originalSha256) throw new Error("RECOVERY_ORIGINAL_HASH_MISMATCH");
      let disk = Buffer.alloc(0), exists = true;
      try { disk = await fs.readFile(target); } catch(e) { if((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; exists=false; }
      const diskHash = hash(disk);
      const unchanged = exists === entry.originalExists && diskHash === entry.originalSha256;
      const written = exists === entry.afterExists && (!exists || diskHash === entry.afterSha256);
      if(!unchanged && !written) throw new Error(`RECOVERY_CONFLICT: ${entry.file}; external content preserved`);
      originals.push({ target,bytes:original,exists:entry.originalExists,disk,diskExists:exists });
    }
    for(const original of originals) {
      // A non-MCP writer can race after the group preflight. Verify again
      // immediately before each restore; retain the journal on conflict.
      await restoreSnapshot(original.target, original, original.diskExists ? original.disk : undefined,
        "RECOVERY_CONFLICT: " + path.relative(root,original.target) + "; external content preserved");
    }
    recovered++;
    await cleanup(journal);
  }
  await fs.rmdir(journalRoot).catch(e => { if(!["ENOENT","ENOTEMPTY"].includes((e as NodeJS.ErrnoException).code ?? "")) throw e; });
  return { recovered };
}


/** Stage the original without truncating the live component. Recheck after the slow write. */
export async function restoreSnapshot(target: string, original: FileSnapshot, expected: Buffer | undefined, conflict: string) {
  const verify = async () => {
    await noSymlink(target);
    if (!sameBytes(await readOptional(target), expected)) throw new Error(conflict);
  };
  if (!original.exists) {
    await verify();
    if (expected !== undefined) await fs.unlink(target);
    return;
  }
  await fs.mkdir(path.dirname(target), {recursive:true});
  const temporary = target + ".sc2uimcp.recover." + randomUUID() + ".tmp";
  try {
    await durable(temporary,original.bytes);
    await verify();
    if (expected === undefined) await fs.link(temporary,target);
    else await fs.rename(temporary,target);
  } finally {
    await fs.rm(temporary, {force:true});
  }
}
