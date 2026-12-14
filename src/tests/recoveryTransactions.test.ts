import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { pathToFileURL } from "node:url";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { Workspace } from "../core/workspace.js";
import { FileTransactionFailure, TransactionQueue } from "../core/fileTransactions.js";
import { WorkspaceDraftHistory } from "../core/workspaceDraftHistory.js";

test("the newest large draft still has Undo and Redo when older history is evicted", async () => {
  const history = new WorkspaceDraftHistory(new TransactionQueue());
  let edited = true;
  history.record({ files: ["Objects"], retainedBytes: 16, kind: "text",
    verify: async () => {}, restore: () => ({}) });
  history.record({ files: ["t3TextureMasks"], retainedBytes: 65 * 1024 ** 2, kind: "binary",
    verify: async () => {}, restore: direction => { edited = direction === "redo"; return {}; } });
  const tip = (await history.inspect()).undo;
  assert.ok(tip);
  assert.deepEqual(tip.files, ["t3TextureMasks"]);
  await history.step("undo", tip.revisionId);
  assert.equal(edited, false);
  const after = await history.inspect();
  assert.equal(after.undo, null);
  assert.equal(after.redo?.revisionId, tip.revisionId);
  await history.step("redo", tip.revisionId);
  assert.equal(edited, true);
});

async function fixture(t: { after(fn:() => Promise<void>):void }) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),"sc2-recovery-")); t.after(() => fs.rm(root,{ recursive:true,force:true }));
  await fs.writeFile(path.join(root,"a"),Buffer.from([255,0,128])); await fs.writeFile(path.join(root,"b"),"original b"); return root;
}
async function killedCommit(root: string, after = "a") {
  const moduleUrl = pathToFileURL(path.resolve("dist/core/workspace.js")).href;
  const worker = path.join(root,"worker.mjs");
  await fs.writeFile(worker,`
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { Workspace } from ${JSON.stringify(moduleUrl)};
const root=process.argv[2],w=new Workspace(root),rename=fs.rename;
const link = fs.link;
fs.link=async(from,to)=>{
 await link(from,to);
 if(String(to)===path.join(root,process.argv[3])) {
  process.stdout.write('FIRST_RENAMED');
  setInterval(()=>{},1000);
  await new Promise(()=>{});
 }
};
fs.rename=async(from,to)=>{
 if(process.argv[3]==='history'&&path.dirname(String(to))===path.join(root,'.sc2mcp-history')) {
  process.stdout.write('FIRST_RENAMED\\n');
  setInterval(()=>{},1000);
  await new Promise(()=>{});
 }
 await rename(from,to);
 if(String(to)===path.join(root,process.argv[3])) {
  process.stdout.write('FIRST_RENAMED\\n');
  setInterval(()=>{},1000);
  await new Promise(()=>{});
 }
};
await w.binary.apply(['a','b','new'],()=>new Map([['a',Buffer.from('changed a')],['b',Buffer.from('changed b')],['new',Buffer.from('new file')]]),{dryRun:false,stage:false,backup:false});
`);
  const child = spawn(process.execPath,[worker,root,after],{ stdio:["pipe","pipe","pipe"] });
  let output = "", errors = "";
  child.stderr.on("data",chunk => { errors += chunk; });
  await new Promise<void>((resolve,reject) => {
    const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error("worker timeout: "+errors)); },10000);
    child.once("error",e => { clearTimeout(timer); reject(e); });
    child.once("exit",code => { clearTimeout(timer); if(!output.includes("FIRST_RENAMED")) reject(new Error(`worker exited ${code}: ${errors}`)); });
    child.stdout.on("data",chunk => { output += chunk; if(output.includes("FIRST_RENAMED")) { clearTimeout(timer); resolve(); } });
  });
  await new Promise<void>(resolve => { child.once("exit",() => resolve()); child.kill("SIGKILL"); });
}
test("process death between component renames is recovered before the next transaction, without backups",async t => {
  const root = await fixture(t); await killedCommit(root);
  assert.equal(await fs.readFile(path.join(root,"a"),"utf8"),"changed a");
  assert.equal(await fs.readFile(path.join(root,"b"),"utf8"),"original b");
  const restarted = new Workspace(root); await restarted.recover();
  assert.deepEqual(await fs.readFile(path.join(root,"a")),Buffer.from([255,0,128]));
  assert.equal(await fs.readFile(path.join(root,"b"),"utf8"),"original b");
  await assert.rejects(fs.stat(path.join(root,"new")),/ENOENT/);
  await assert.rejects(fs.stat(path.join(root,".sc2mcp-journal")),/ENOENT/);
  await assert.rejects(fs.stat(path.join(root,".sc2mcp-lock.json")),/ENOENT/);
  await restarted.binary.apply(["a"],() => new Map([["a",Buffer.from("after restart")]]),{ dryRun:false,stage:false,backup:false });
  assert.equal(await fs.readFile(path.join(root,"a"),"utf8"),"after restart");
});
test("death after a durable commit retains a single reversible component group", async t => {
  const root = await fixture(t);
  await killedCommit(root, "history");
  const workspace = new Workspace(root);
  const { revisions } = await workspace.history.list(0, 20);
  assert.equal(revisions.length, 1);
  const [{ revisionId }] = revisions;
  assert.equal(await fs.readFile(path.join(root, "a"), "utf8"), "changed a");
  assert.equal((await workspace.history.step("undo", revisionId)).status, "undone");
  assert.deepEqual(await fs.readFile(path.join(root, "a")), Buffer.from([255, 0, 128]));
  assert.equal(await fs.readFile(path.join(root, "b"), "utf8"), "original b");
  await assert.rejects(fs.stat(path.join(root, "new")), /ENOENT/);
  assert.equal((await workspace.history.step("redo", revisionId)).status, "redone");
  assert.equal(await fs.readFile(path.join(root, "new"), "utf8"), "new file");
  await fs.writeFile(path.join(root, "a"), "manual replacement");
  await assert.rejects(workspace.history.step("undo", revisionId), /WORKSPACE_HISTORY_STALE/);
  assert.equal(await fs.readFile(path.join(root, "b"), "utf8"), "changed b");
  assert.equal((await workspace.history.list(0, 20)).total, 1);
});

test("saved text revisions preserve the draft and refuse rollback until it is resolved", async t => {
  const root = await fixture(t);
  const first = new Workspace(root);
  await first.applyRawTransaction(["b"], () => new Map([["b", "committed b"]]), { dryRun: false, stage: false, backup: false });
  const restarted = new Workspace(root);
  const [{ revisionId }] = (await restarted.history.list(0, 20)).revisions;
  await restarted.applyRawTransaction(["b"], () => new Map([["b", "new draft"]]), { dryRun: false, stage: true });
  await assert.rejects(restarted.history.step("undo", revisionId), /TEXT_TRANSACTION_STAGED/);
  assert.equal((await restarted.readRaw("b", true)).text, "new draft");
  assert.equal(await fs.readFile(path.join(root, "b"), "utf8"), "committed b");
});

test("draft history restores mixed staged groups and preserves their original save IDs", async t => {
  const root = await fixture(t);
  const workspace = new Workspace(root);
  const original = Buffer.from([255, 0, 128]);
  const staged = Buffer.from([1, 0, 2]);
  const text = ["b", "new.txt"];
  await workspace.applyRawTransaction(text, () => new Map([
    ["b", "first draft"], ["new.txt", "new draft file"],
  ]), { dryRun: false, stage: true });
  const textId = (await workspace.draftHistory.inspect()).undo!.revisionId;
  const bytes = await workspace.binary.apply(["a"], () => new Map([["a", staged]]), {
    dryRun: false, stage: true,
  });
  const bytesId = (await workspace.draftHistory.inspect()).undo!.revisionId;
  await assert.rejects(workspace.draftHistory.step("undo", textId), /WORKSPACE_DRAFT_HISTORY_CHANGED/);
  const undoBytes = await workspace.draftHistory.step("undo", bytesId);
  assert.deepEqual(undoBytes.removedBinaryGroups, [{ transactionId: bytes.transactionId, files: ["a"] }]);
  assert.deepEqual((await workspace.binary.read("a")).bytes, original);
  assert.equal((await workspace.readRaw("b")).text, "first draft");
  await workspace.draftHistory.step("undo", textId);
  assert.equal((await workspace.readRaw("new.txt")).staged, false);
  assert.equal((await workspace.readRaw("b")).text, "original b");
  await workspace.draftHistory.step("redo", textId);
  const redoBytes = await workspace.draftHistory.step("redo", bytesId);
  assert.deepEqual(redoBytes.restoredBinaryGroups, [{ transactionId: bytes.transactionId, files: ["a"] }]);
  assert.equal((await workspace.readRaw("new.txt")).text, "new draft file");
  assert.deepEqual((await workspace.binary.read("a")).bytes, staged);
  assert.deepEqual(await fs.readFile(path.join(root, "a")), original);
  await assert.rejects(fs.stat(path.join(root, "new.txt")), { code: "ENOENT" });
  await workspace.binary.save(bytes.transactionId!, { dryRun: false, backup: false });
  assert.equal((await workspace.draftHistory.inspect()).undo?.revisionId, textId);
  assert.deepEqual(await fs.readFile(path.join(root, "a")), staged);
  assert.deepEqual((await workspace.save("new.txt", { backup: false })).savedFiles, text);
  assert.equal((await workspace.draftHistory.inspect()).undo, null);
});

test("draft redo refuses external changes and new staged text closes the redo branch", async t => {
  const root = await fixture(t);
  const workspace = new Workspace(root);
  const stage = (value: string) => workspace.applyRawTransaction(["b"], () => new Map([["b", value]]),
    { dryRun: false, stage: true });
  await stage("first");
  const first = (await workspace.draftHistory.inspect()).undo!.revisionId;
  await stage("second");
  const second = (await workspace.draftHistory.inspect()).undo!.revisionId;
  await workspace.draftHistory.step("undo", second);
  await fs.writeFile(path.join(root, "b"), "external");
  await assert.rejects(workspace.draftHistory.step("redo", second), /STALE_FILE_TRANSACTION/);
  assert.equal((await workspace.readRaw("b")).text, "first");
  await fs.writeFile(path.join(root, "b"), "original b");
  await stage("new branch");
  assert.equal((await workspace.draftHistory.inspect()).redo, null);
  const branch = (await workspace.draftHistory.inspect()).undo!.revisionId;
  await workspace.draftHistory.step("undo", branch);
  await workspace.draftHistory.step("undo", first);
  assert.equal((await workspace.readRaw("b")).staged, false);
});
test("recovery preflights every component and preserves an external edit with a conflict",async t => {
  const root = await fixture(t); await killedCommit(root);
  await fs.writeFile(path.join(root,"b"),"external editor");
  await assert.rejects(new Workspace(root).recover(),/RECOVERY_CONFLICT/);
  assert.equal(await fs.readFile(path.join(root,"a"),"utf8"),"changed a");
  assert.equal(await fs.readFile(path.join(root,"b"),"utf8"),"external editor");
  await fs.writeFile(path.join(root,"b"),"original b"); await new Workspace(root).recover();
  assert.deepEqual(await fs.readFile(path.join(root,"a")),Buffer.from([255,0,128]));
});
test("fully renamed but uncommitted group is rolled back and its newly created entry removed",async t => {
  const root = await fixture(t); await killedCommit(root,"new");
  assert.equal(await fs.readFile(path.join(root,"new"),"utf8"),"new file");
  await new Workspace(root).recover();
  assert.deepEqual(await fs.readFile(path.join(root,"a")),Buffer.from([255,0,128]));
  assert.equal(await fs.readFile(path.join(root,"b"),"utf8"),"original b");
  await assert.rejects(fs.stat(path.join(root,"new")),/ENOENT/);
});
test("two processes serialize read-modify-write through the workspace lock",async t => {
  const root = await fixture(t), worker = path.join(root,"increment.mjs"); await fs.writeFile(path.join(root,"counter"),"0");
  const moduleUrl = pathToFileURL(path.resolve("dist/core/workspace.js")).href;
  await fs.writeFile(worker,`
import {Workspace} from ${JSON.stringify(moduleUrl)};
const w=new Workspace(process.argv[2]);
for(let i=0;i<5;i++)await w.applyRawTransaction(['counter'],async source=>{
 await new Promise(resolve=>setTimeout(resolve,20));
 return new Map([['counter',String(Number(source.get('counter'))+1)]]);
},{dryRun:false,stage:false,backup:false});
`);
  const launch = () => new Promise<void>((resolve,reject) => {
    const child: ChildProcessWithoutNullStreams = spawn(process.execPath,[worker,root],{ stdio:["pipe","pipe","pipe"] }); let errors="";
    child.stderr.on("data",chunk => { errors += chunk; }); child.once("error",reject);
    child.once("exit",code => code === 0 ? resolve() : reject(new Error(`increment worker ${code}: ${errors}`)));
  });
  await Promise.all([launch(),launch()]); assert.equal(await fs.readFile(path.join(root,"counter"),"utf8"),"10");
});

test("journal marker retries bounded transient Windows sharing errors and preserves atomic replacement",async t=>{
  const root=await fixture(t),originalRename=fs.rename;let denied=0;
  fs.rename=async(from,to)=>{
    if(String(to).endsWith(path.join('.sc2mcp-journal','commit-never')))throw new Error('unreachable');
    if(String(to).endsWith('manifest.json')&&(await fs.readFile(from,'utf8')).includes('"committed"')&&denied++<2)throw Object.assign(new Error('injected sharing violation'),{code:'EPERM'});
    return originalRename(from,to);
  };
  try{await new Workspace(root).applyRawTransaction(['b'],()=>new Map([['b','updated b']]),{dryRun:false,stage:false,backup:false});}
  finally{fs.rename=originalRename;}
  assert.equal(denied,3);
  assert.equal(await fs.readFile(path.join(root,'b'),'utf8'),'updated b');
  await assert.rejects(fs.stat(path.join(root,'.sc2mcp-journal')),/ENOENT/);
});

test("persistent journal EPERM aborts save with draft intact and original on disk",async t=>{
  const root=await fixture(t),workspace=new Workspace(root),originalRename=fs.rename;
  await workspace.applyRawTransaction(['b'],()=>new Map([['b','staged b']]),{dryRun:false,stage:true});
  let attempts=0;
  fs.rename=async(from,to)=>{
    if(String(to).endsWith('manifest.json')&&(await fs.readFile(from,'utf8')).includes('"committed"')){attempts++;throw Object.assign(new Error('injected persistent sharing violation'),{code:'EPERM'});}
    return originalRename(from,to);
  };
  try{await assert.rejects(workspace.save('b',{backup:false}),error=>{assert.ok(error instanceof FileTransactionFailure);assert.equal(error.code,'FILE_TRANSACTION_FAILED');assert.deepEqual(error.state,{written:['b'],restored:['b'],recoveryRequired:false,stagedState:'UNCHANGED_BY_COMMIT'});assert.match(error.message,/EPERM/);return true;});}
  finally{fs.rename=originalRename;}
  assert.equal(attempts,4);
  assert.equal(await fs.readFile(path.join(root,'b'),'utf8'),'original b');
  assert.equal((await workspace.readRaw('b')).text,'staged b');
  await workspace.recover();
  await assert.rejects(fs.stat(path.join(root,'.sc2mcp-journal')),/ENOENT/);
});

test("post-rename error recognizes committed marker without replaying rename",async t=>{
  const root=await fixture(t),originalRename=fs.rename;let injected=false;
  fs.rename=async(from,to)=>{
    const commit=String(to).endsWith('manifest.json')&&(await fs.readFile(from,'utf8')).includes('"committed"');
    await originalRename(from,to);
    if(commit&&!injected){injected=true;throw Object.assign(new Error('injected after rename'),{code:'EPERM'});}
  };
  try{await new Workspace(root).applyRawTransaction(['b'],()=>new Map([['b','updated b']]),{dryRun:false,stage:false,backup:false});}
  finally{fs.rename=originalRename;}
  assert.equal(injected,true);
  assert.equal(await fs.readFile(path.join(root,'b'),'utf8'),'updated b');
  await assert.rejects(fs.stat(path.join(root,'.sc2mcp-journal')),/ENOENT/);
});


test("transient EPERM while reading a linked workspace lock does not mean unlocked",async t=>{
 const root=await fixture(t),originalRead=fs.readFile;let denied=0;
 fs.readFile=(async(...args:Parameters<typeof fs.readFile>)=>{
  if(String(args[0]).endsWith('.sc2mcp-lock.json')&&denied++<2)throw Object.assign(new Error('injected lock sharing violation'),{code:'EPERM'});
  return originalRead(...args);
 }) as typeof fs.readFile;
 try{await new Workspace(root).applyRawTransaction(['b'],()=>new Map([['b','new b']]),{dryRun:false,stage:false,backup:false});}
 finally{fs.readFile=originalRead;}
 assert.equal(denied,3);assert.equal(await fs.readFile(path.join(root,'b'),'utf8'),'new b');
});

test("target link failure compensates an earlier file and preserves the stage",async t=>{
 const root=await fixture(t),ws=new Workspace(root),originalLink=fs.link;
 await ws.applyRawTransaction(['b','new'],()=>new Map([['b','new b'],['new','new file']]),{dryRun:false,stage:true});
 fs.link=async(from,to)=>{
  if(String(to)===path.join(root,'new'))throw Object.assign(new Error('injected target link refusal'),{code:'EACCES'});
  return originalLink(from,to);
 };
 try{await assert.rejects(ws.applyRawTransaction(['b','new'],m=>new Map(m),{dryRun:false,stage:false,backup:false}),/EACCES|link refusal/);}
 finally{fs.link=originalLink;}
 assert.equal(await fs.readFile(path.join(root,'b'),'utf8'),'original b');
 await assert.rejects(fs.stat(path.join(root,'new')),/ENOENT/);
 assert.equal((await ws.readRaw('b')).text,'new b');
 assert.equal((await ws.readRaw('new')).text,'new file');
 await ws.recover();
});


test("restart recovery notices an external edit after group preflight",async t=>{
 const root=await fixture(t);await killedCommit(root);
 const originalRename=fs.rename;let changed=false;
 fs.rename=async(from,to)=>{
  await originalRename(from,to);
  if(!changed&&String(to)===path.join(root,'a')&&String(from).includes('.recover.')){changed=true;await fs.writeFile(path.join(root,'b'),'external during recovery');}
 };
 try{await assert.rejects(new Workspace(root).recover(),/RECOVERY_CONFLICT/);}
 finally{fs.rename=originalRename;}
 assert.equal(changed,true);
 assert.equal(await fs.readFile(path.join(root,'b'),'utf8'),'external during recovery');
 assert.deepEqual(await fs.readFile(path.join(root,'a')),Buffer.from([255,0,128]));
 assert.equal((await fs.readdir(path.join(root,'.sc2mcp-journal'))).some(name=>name.startsWith('commit-')),true);
});

test("empty or corrupt recovery manifest is reported without changing project files",async t=>{
 const root=await fixture(t),dir=path.join(root,'.sc2mcp-journal','commit-invalid');await fs.mkdir(dir,{recursive:true});await fs.writeFile(path.join(dir,'manifest.json'),'');
 await assert.rejects(new Workspace(root).recover(),/INVALID_RECOVERY_JOURNAL_JSON/);
 assert.equal(await fs.readFile(path.join(root,'b'),'utf8'),'original b');
 assert.equal(await fs.readFile(path.join(dir,'manifest.json'),'utf8'),'');
});

test("a manual edit during a group write is preserved and earlier writes are compensated", async t=>{
  const root=await fixture(t), ws=new Workspace(root), rename=fs.rename;
  let injected=false;
  fs.rename=async(from,to)=>{
    await rename(from,to);
    if(!injected && String(to)===path.join(root,"a")){
      injected=true; await fs.writeFile(path.join(root,"b"),"manual");
    }
  };
  try{
    await assert.rejects(ws.binary.apply(["a","b"],()=>new Map([["a",Buffer.from("one")],["b",Buffer.from("two")]]),
       {dryRun:false,stage:false,backup:false}),/STALE_FILE_TRANSACTION/);
  }finally{fs.rename=rename;}
  assert.ok(injected);
  assert.deepEqual(await fs.readFile(path.join(root,"a")),Buffer.from([255,0,128]));
  assert.equal(await fs.readFile(path.join(root,"b"),"utf8"),"manual");
  await ws.recover();
});

for (const stage of [".sc2mcp-lock.json","b"]) test("restart after forced exit at "+stage+" restores a single original state", async t=>{
  const root=await fixture(t);
  await killedCommit(root,stage);
  const ws=new Workspace(root);
  await ws.recover();await ws.recover();
  assert.deepEqual(await fs.readFile(path.join(root,"a")),Buffer.from([255,0,128]));
  assert.equal(await fs.readFile(path.join(root,"b"),"utf8"),"original b");
  await assert.rejects(fs.stat(path.join(root,"new")),/ENOENT/);
  await assert.rejects(fs.stat(path.join(root,".sc2mcp-lock.json")),/ENOENT/);
});
