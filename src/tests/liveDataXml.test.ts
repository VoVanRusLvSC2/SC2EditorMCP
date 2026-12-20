import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import * as z from "zod/v4";
import { Workspace } from "../core/workspace.js";
import { LiveDataXml, dataXmlSignature, matchesSavedCatalogFieldRewrites } from "../modules/live/dataXml.js";
import { DataWorkspace } from "../modules/data/workspace.js";
import { registerDataTools } from "../modules/data/tools.js";
import { compileAuthorScript } from "../app/authoringScript.js";
import { runMcpBatch, type BatchTool } from "../app/mcpBatch.js";
import type { LiveRuntimeFactory } from "../modules/live/workspace.js";
import { archiveBackendAvailable, packArchive } from "../archive/archiveAdapter.js";
import { dataComponent, dataGroupJournal, rememberNativeDataAnchor } from "../modules/editorLive/dataGroupJournal.js";
import { liveFileDigest } from "../modules/editorLive/identity.js";
import { beginSavedRevision, finishSavedRevision } from "../modules/editorLive/refreshHistory.js";
import { NativeMemoryTimeout } from "../modules/editorLive/memoryDesktop.js";
import { scanXml } from "../core/xmlScanner.js";
import { dataDomainFromType } from "../modules/data/domains.js";

const initial =
  '<Catalog><CUnit id="Hero"><LifeMax value="100"/><LifeStart value="100"/><UnknownManual value="kept"/></CUnit><CActorUnit id="HeroActor" unitName="Hero"><?token id="unitName" value="Hero"?></CActorUnit></Catalog>';
const linkedXml = '<Catalog><CEffectDamage id="Impact"/><CAbilEffectTarget id="Strike"><Effect index="0" value="Impact"/></CAbilEffectTarget><CActorModel id="ImpactActor"><On Terms="Effect.Impact.Start" Send="Create"/></CActorModel></Catalog>';
const linkedIds = ["Effect:Impact", "Abil:Strike", "Actor:ImpactActor"];
async function fixture(t: test.TestContext, catalogs?: Map<string, string>) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "sc2-live-data-test-"));
  const archive = path.join(root, "Current.SC2Map");
  if (catalogs) {
    const components = path.join(root, "Components");
    const gameData = path.join(components, "Base.SC2Data", "GameData");
    await fs.mkdir(gameData, { recursive: true });
    for (const [domain, xml] of catalogs) await fs.writeFile(path.join(gameData, `${domain}Data.xml`), xml);
    await packArchive(components, archive, { backup: false });
  } else await fs.writeFile(archive, "original map bytes");
  const window = {
    windowId: "444",
    processId: 999995,
    processStart: "823456789",
    title: `Data - [${archive}*] - StarCraft II Editor`,
    enabled: true,
    acceptsFiles: true,
  };
  const state = {
    source: catalogs?.get("Unit") ?? initial,
    inline: false,
    inlineReads: 0,
    domain: "Unit",
    window,
    modified: !catalogs,
    lost: false,
    extraFile: false,
    closed: 0,
    blocked: false,
    writes: 0,
    preparations: 0,
    bootstrap: !!catalogs,
    xmlControl: true,
    selected: true,
    selectionRequests: 0,
    loseFirstSelection: false,
    manualAfterView: false,
    manualCatalogInput: false,
    catalog: new Map<string, string>(),
    lookups: [] as string[],
    groupHistoryArmed: false,
    trackNativeOwnership: false,
    indexedBundle: false,
    modelFromXml: false,
    changeReferenceSourceAfterLookup: false,
    firstCommittedReadError: "",
    emptyCatalogActivityReads: 0,
    loseCommitIn: "",
    loseCatalogPrepare: false,
  };
  let lookup: { domain: string; id: string; token: string } | undefined;
  let committedToken: string | undefined;
  let committedSource: string | undefined;
  let activityReads = 0;
  const transfers: string[] = [];
  const location = (token: string, candidate = false) =>
    path.join(
      os.tmpdir(),
      "SC2EditorToolkit-live-data",
      token + (candidate ? ".candidate.xml" : ".xml"),
    );
  await fs.mkdir(path.dirname(location("unused")), { recursive: true });
  const factory: LiveRuntimeFactory = async (directory) => {
    const workspace = new Workspace(directory),
      data = new DataWorkspace(workspace),
      tools = new Map<string, BatchTool>();
    registerDataTools(
      {
        registerTool(
          name: string,
          config: { inputSchema: BatchTool["schema"] },
          invoke: BatchTool["invoke"],
        ) {
          tools.set(name, { schema: config.inputSchema, invoke });
        },
      } as never,
      { workspace: data },
    );
    tools.set("modkit.save", {
      schema: z.object({ file: z.string() }),
      invoke: async (a) => ({
        content: [
          {
            type: "text",
            text: JSON.stringify(
              await workspace.save((a as { file: string }).file, { backup: false }),
            ),
          },
        ],
      }),
    });
    return {
      workspace,
      export: async () => {},
      call: async () => {},
      close: async () => {
        state.closed++;
      },
      authorData: async (script, file, resolveReferences) => {
        state.preparations++;
        data.authoringReferenceResolver = resolveReferences;
        const result = await runMcpBatch(
          compileAuthorScript(script, "save", tools, undefined, { dataFile: file }),
          tools,
          {},
        );
        if (state.extraFile)
          await fs.writeFile(path.join(directory, "GameStrings.txt"), "unexpected change");
        return result;
      },
    };
  };
  const live = new LiveDataXml(
    new Workspace(root),
    () => factory,
    {
      windows: async () => [structuredClone(state.window)],
      window: async () => {
        if (activityReads === 0) return structuredClone(state.window);
        activityReads--;
        return { ...state.window, enabled: false };
      },
      command: async (_w, op, args = {}) => {
        if (op === 91) {
          assert.equal(lookup, undefined);
          lookup = { domain: args.value!, id: args.unit!, token: args.token! };
          state.lookups.push(`${lookup.domain}:${lookup.id}`);
          if (state.loseCatalogPrepare) {
            state.loseCatalogPrepare = false;
            throw Error("LIVE_MEMORY_NATIVE_TIMEOUT");
          }
          return { prepared: true };
        }
        if (op === 92) {
          assert.equal(lookup?.token, args.token);
          const current = lookup!;
          const source = state.catalog.get(`${current.domain}:${current.id}`);
          return source ? { ...current, source, ready: true, label: current.id } : { ready: false, scannedRows: 0 };
        }
        if (op === 93) {
          assert.equal(lookup?.token, args.token);
          if (state.changeReferenceSourceAfterLookup && lookup!.domain === "Model")
            state.catalog.set(`Model:${lookup!.id}`, "Changed.SC2Mod");
          lookup = undefined;
          return { viewRestored: true };
        }
        if (op === 40 && ["arm_model_history", "arm_model_patch_history"].includes(args.field ?? "")) {
          assert.equal(args.token, committedToken);
          assert.equal(args.expected, state.source);
          if (!catalogs) assert.equal(args.unit, "Hero");
          state.groupHistoryArmed = true;
          committedSource = state.source;
          return { modelHistoryArmed: true };
        }
        if (op === 40 && args.field === "status")
          return {
            xmlControl: state.xmlControl,
            selected: state.selected && (!catalogs || state.domain === args.value),
            mapLocal: !catalogs || state.domain === args.value,
            readOnly: 0,
            modified: state.modified ? 1 : 0,
          };
        if (state.bootstrap && op === 1) {
          if (catalogs && state.domain !== args.value) {
            catalogs.set(state.domain, state.source);
            state.domain = args.value!;
            state.source = catalogs.get(state.domain)!;
            state.selected = false;
            state.xmlControl = false;
            if (state.trackNativeOwnership) state.modified = false;
          }
          return { prepared: true };
        }
        if (state.bootstrap && op === 0) return { unitReady: true };
        if (state.bootstrap && op === 2) {
          state.selectionRequests++;
          if (!state.loseFirstSelection || state.selectionRequests > 1) state.selected = true;
          return { selectionRequested: true, source: path.basename(archive) };
        }
        if (state.bootstrap && op === 42) {
          if (args.field === "local_catalog" && state.manualCatalogInput) throw Error("LIVE_DATA_XML_UNCOMMITTED_USER_BUFFER");
          if (args.field === "local_catalog" && catalogs && state.domain !== args.value) {
            assert.equal(args.unit, path.basename(archive));
            catalogs.set(state.domain, state.source);
            state.domain = args.value!;
            state.source = catalogs.get(state.domain) ?? "<Catalog/>";
          }
          state.xmlControl = true;
          state.selected = false;
          if (state.manualAfterView) {
            state.modified = true;
            state.source += "<!--manual-->";
          }
          return { xmlViewRequested: true };
        }
        if (op === 40 && args.field === "messages")
          return { sourceCoverage: "fake fixture only", windows: [] };
        if (op === 40 && args.field === "history_ownership")
          return state.trackNativeOwnership && committedToken && state.source === committedSource
            ? { side: "after", token: committedToken }
            : { side: "", token: "" };
        if (op === 40) {
          if (args.field === "local_catalog" && (state.domain !== args.value || state.manualCatalogInput))
            throw Error(JSON.stringify({ error: "LIVE_DATA_XML_COMMITTED_LOCAL_SOURCE_REQUIRED" }));
          if (state.writes && state.firstCommittedReadError) {
            const error = state.firstCommittedReadError;
            state.firstCommittedReadError = "";
            throw Error(error);
          }
          if (state.inline && args.expected === "inline-xml-v1") {
            state.inlineReads++;
            return {
              snapshotExported: true,
              inlineXml: state.source,
              fingerprint: "native-id",
              bytes: Buffer.byteLength(state.source),
              bufferModified: state.modified,
              mapMutation: false,
            };
          }
          const file = location(args.token!);
          transfers.push(file);
          await fs.writeFile(file, state.source, { flag: "wx" });
          return {
            snapshotExported: true,
            fingerprint: state.source,
            bytes: Buffer.byteLength(state.source),
            bufferModified: state.modified,
          };
        }
        assert.equal(op, 41);
        assert.equal(args.expected, state.source);
        const file = location(args.token!, true);
        transfers.push(file);
        const catalogIds = (source: string) => {
          const parsed = scanXml(source);
          return parsed.nodes[parsed.rootIds[0]].childIds.map(id => parsed.nodes[id])
            .filter(node => node.attrs.id).map(node => `${dataDomainFromType(node.tag)}:${node.attrs.id}`);
        };
        if (state.modelFromXml) for (const id of catalogIds(state.source)) state.catalog.delete(id);
        state.source = await fs.readFile(file, "utf8");
        if (state.modelFromXml) {
          const ids = catalogIds(state.source);
          for (const id of ids) state.catalog.set(id, path.basename(archive));
          if (ids.length === 0) activityReads = state.emptyCatalogActivityReads;
        }
        state.writes++;
        committedToken = args.token;
        if (state.indexedBundle) {
          for (const id of linkedIds) state.catalog.set(id, path.basename(archive));
        }
        if (state.loseCommitIn === state.domain) {
          state.loseCommitIn = "";
          throw new NativeMemoryTimeout(op, args.field ?? "", 1);
        }
        if (state.lost) throw Error("Commit acknowledgement lost");
        return { commitRequested: true };
      },
    },
    () => state.blocked,
    async () => {},
  );
  t.after(async () => {
    await live.close();
    if (catalogs) {
      const journal = await dataGroupJournal.read(window, archive);
      if (journal) await dataGroupJournal.release(window, archive, journal.id);
    }
    for (const file of transfers) await fs.unlink(file).catch(() => {});
    assert.ok(path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep));
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3 });
  });
  const target = { archive, windowId: window.windowId, unit: "Hero" };
  return { root, archive, state, live, target };
}

test("a cross-file Data group observes a lost commit before recovery and moves both files as one", {
  skip: !archiveBackendAvailable(),
}, async (t) => {
  const catalogs = new Map([
    ["Unit", initial],
    ["Effect", '<Catalog><CEffectDamage id="Impact"><Amount value="9"/></CEffectDamage></Catalog>'],
  ]);
  const { archive, live, state, target } = await fixture(t, catalogs);
  state.catalog.set("Unit:Hero", path.basename(archive));
  state.catalog.set("Effect:Impact", path.basename(archive));
  state.loseCommitIn = "Effect";
  const document = { archive, windowId: target.windowId };
  const saved = await fs.readFile(archive);
  const group = await live.authorGroup({
    ...document, apply: true, edits: [
      { domain: "Unit", object: "Hero", script: "data set id=Hero path=LifeMax value=200" },
      { domain: "Effect", object: "Impact", script: "data set id=Impact path=Amount value=11" },
    ],
  });
  assert.equal(group.status, "unknown");
  assert.ok("groupId" in group && group.groupId);
  assert.ok("failurePhase" in group);
  assert.equal(group.failurePhase, "commit");
  assert.equal(group.failureComponent, dataComponent("Effect"));
  assert.deepEqual(group.nativeTimeout, { operation: 41, nativeState: 1 });
  assert.equal(state.writes, 2);
  const blocked = await live.groupHistory(document);
  assert.equal(blocked?.status, "blocked");
  assert.equal((await live.groupRecover({ ...document, groupId: group.groupId, restore: "after" })).status, "recovered");
  assert.equal(state.writes, 2);
  const undo = await live.groupHistory(document);
  assert.ok(undo?.status === "inspected");
  assert.equal((await live.groupStep("undo", { ...document, historyId: undo.historyId }))?.status, "undone");
  assert.equal(state.writes, 4);
  assert.match(state.domain === "Unit" ? state.source : catalogs.get("Unit")!, /LifeMax value="100"/);
  assert.match(state.domain === "Effect" ? state.source : catalogs.get("Effect")!, /Amount value="9"/);
  const redo = await live.groupHistory(document);
  assert.ok(redo?.status === "inspected");
  assert.equal((await live.groupStep("redo", { ...document, historyId: redo.historyId }))?.status, "redone");
  assert.equal(state.writes, 6);
  assert.match(state.domain === "Unit" ? state.source : catalogs.get("Unit")!, /LifeMax value="200"/);
  assert.match(state.domain === "Effect" ? state.source : catalogs.get("Effect")!, /Amount value="11"/);
  state.modified = true;
  assert.equal((await live.groupHistory(document))?.status, "blocked");
  assert.equal(state.writes, 6);
  assert.deepEqual(await fs.readFile(archive), saved);
});

test("a group that collides with an inherited ID preserves the previous Undo and Redo", {
  skip: !archiveBackendAvailable(),
}, async t => {
  const catalogs = new Map([["Unit", initial],
    ["Effect", '<Catalog><CEffectDamage id="Impact"><Amount value="9"/></CEffectDamage></Catalog>']]);
  const { archive, live, state, target } = await fixture(t, catalogs);
  const document = { archive, windowId: target.windowId };
  state.catalog.set("Unit:Hero", path.basename(archive));
  state.catalog.set("Effect:Impact", path.basename(archive));
  state.catalog.set("Effect:MarineBlast", "Liberty.SC2Mod");
  const group = await live.authorGroup({ ...document, apply: true, edits: [
    { domain: "Unit", object: "Hero", script: "data set id=Hero path=LifeMax value=120" },
  ] });
  assert.ok(group.status === "applied" && "groupId" in group);
  const collide = () => live.authorGroup({ ...document, apply: true, edits: [
    { domain: "Effect", object: "Impact", xml: '<Catalog><CEffectDamage id="MarineBlast"/></Catalog>' },
  ] });
  for (const direction of ["undo", "redo"] as const) {
    const writes = state.writes;
    await assert.rejects(collide(), /LIVE_DATA_BUNDLE_DUPLICATE_ID: Effect:MarineBlast/);
    assert.equal(state.writes, writes);
    const history = await live.groupHistory(document);
    assert.ok(history?.status === "inspected");
    assert.equal(history[direction].groupId, group.groupId);
    assert.equal((await live.groupStep(direction, { ...document, historyId: history.historyId }))?.status,
      direction === "undo" ? "undone" : "redone");
  }
});

test("a sequence cannot write through a changed physical component binding", {
  skip: !archiveBackendAvailable(),
}, async t => {
  const { archive, live, state, target } = await fixture(t, new Map([["Unit", initial]]));
  state.catalog.set("Unit:Hero", path.basename(archive));
  const args = { archive, windowId: target.windowId, edits: [
    { domain: "Unit" as const, object: "Hero", script: "data set id=Hero path=LifeMax value=124" },
  ] };
  const prepared = await live.authorGroup(args);
  assert.ok("dataspaces" in prepared);
  const before = state.source;
  await assert.rejects(live.authorGroup({ ...args, apply: true }, undefined, ["Other.xml"]),
    /LIVE_SEQUENCE_DATA_BINDING_CHANGED/);
  assert.equal(state.source, before);
  const receipt = await live.authorGroup({ ...args, apply: true }, undefined, prepared.components);
  assert.equal(receipt.status, "applied");
});

test("overlapping groups retain Undo and Redo across a Save at the middle of history", {
  skip: !archiveBackendAvailable(),
}, async (t) => {
  const catalogs = new Map([
    ["Unit", initial],
    ["Effect", '<Catalog><CEffectDamage id="Impact"><Amount value="9"/></CEffectDamage></Catalog>'],
  ]);
  const { root, archive, live, state, target } = await fixture(t, catalogs);
  state.catalog.set("Unit:Hero", path.basename(archive));
  state.catalog.set("Effect:Impact", path.basename(archive));
  const document = { archive, windowId: target.windowId };
  const apply = (life: number, damage: number) => live.authorGroup({
    ...document, apply: true, edits: [
      { domain: "Unit", object: "Hero", script: `data set id=Hero path=LifeMax value=${life}` },
      { domain: "Effect", object: "Impact", script: `data set id=Impact path=Amount value=${damage}` },
    ],
  });
  const step = async (direction: "undo" | "redo") => {
    const history = await live.groupHistory(document);
    assert.ok(history?.status === "inspected");
    const result = await live.groupStep(direction, { ...document, historyId: history.historyId });
    assert.equal(result?.status, direction === "undo" ? "undone" : "redone");
    return result?.groupId;
  };
  const groupA = await apply(120, 10);
  const groupB = await apply(140, 11);
  assert.ok(groupA.status === "applied" && "groupId" in groupA);
  assert.ok(groupB.status === "applied" && "groupId" in groupB);
  assert.equal(await step("undo"), groupB.groupId);
  const components = path.join(root, "Components");
  for (const [domain, xml] of catalogs) {
    await fs.writeFile(path.join(components, "Base.SC2Data", "GameData", `${domain}Data.xml`),
      state.domain === domain ? state.source : xml);
  }
  await packArchive(components, archive, { backup: false });
  const middle = await live.groupHistory(document);
  assert.ok(middle?.status === "inspected");
  assert.equal(middle.undo.groupId, groupA.groupId);
  assert.equal(middle.redo.groupId, groupB.groupId);
  assert.equal(await step("undo"), groupA.groupId);
  assert.equal(await step("redo"), groupA.groupId);
  state.loseCommitIn = "Effect";
  const failedBranch = await apply(170, 15);
  assert.ok(failedBranch.status === "unknown" && "groupId" in failedBranch);
  assert.equal((await live.groupRecover({ ...document, groupId: failedBranch.groupId, restore: "before" })).status, "recovered");
  assert.equal(await step("redo"), groupB.groupId);
  assert.match(state.domain === "Unit" ? state.source : catalogs.get("Unit")!, /LifeMax value="140"/);
  assert.match(state.domain === "Effect" ? state.source : catalogs.get("Effect")!, /Amount value="11"/);
  const single = await live.authorGroup({
    ...document, apply: true, edits: [
      { domain: "Effect", object: "Impact", script: "data set id=Impact path=Amount value=20" },
    ],
  });
  assert.ok(single.status === "applied" && "groupId" in single);
  assert.equal(await step("undo"), single.groupId);
  assert.equal(await step("undo"), groupB.groupId);
  assert.match(state.domain === "Unit" ? state.source : catalogs.get("Unit")!, /LifeMax value="120"/);
  assert.match(state.domain === "Effect" ? state.source : catalogs.get("Effect")!, /Amount value="10"/);
});

test("verified snapshot edits share grouped history and a lost commit preserves its earlier steps", {
  skip: !archiveBackendAvailable(),
}, async (t) => {
  const catalogs = new Map([
    ["Unit", initial],
    ["Effect", '<Catalog><CEffectDamage id="EarlierImpact"><Amount value="9"/></CEffectDamage></Catalog>'],
  ]);
  const { archive, live, state, target } = await fixture(t, catalogs);
  for (const id of ["Unit:Hero", "Effect:EarlierImpact"]) state.catalog.set(id, path.basename(archive));
  const document = { archive, windowId: target.windowId };
  const effect = { domain: "Effect" as const, object: "EarlierImpact" };
  const script = (value: number) => `data set id=EarlierImpact path=Amount value=${value}`;
  const author = async (value: number) => {
    const { snapshotId } = await live.read({ ...document, ...effect });
    return live.author({ snapshotId, script: script(value), verifyModel: true, apply: true });
  };
  const step = async (direction: "undo" | "redo", groupId: unknown) => {
    const history = await live.groupHistory(document);
    assert.ok(history?.status === "inspected");
    assert.equal(history[direction].groupId, groupId);
    const result = await live.groupStep(direction, { ...document, historyId: history.historyId });
    assert.equal(result?.status, direction === "undo" ? "undone" : "redone");
  };
  const single = await author(10);
  assert.ok(single.status === "applied" && "undoDepth" in single && single.undoDepth === 1);
  const group = await live.authorGroup({ ...document, edits: [
    { ...effect, script: script(12) },
    { domain: "Unit", object: "Hero", script: "data set id=Hero path=LifeMax value=180" },
  ], apply: true });
  assert.ok(group.status === "applied" && "undoDepth" in group && group.undoDepth === 2);
  state.loseCommitIn = "Effect";
  const lost = await author(14);
  assert.ok(lost.status === "unknown" && "pendingId" in lost && lost.pendingId);
  assert.equal((await live.groupHistory(document))?.status, "blocked");
  assert.equal((await live.groupRecover({ ...document, groupId: lost.pendingId, restore: "before" })).status, "recovered");
  const next = await author(15);
  assert.ok(next.status === "applied" && "undoDepth" in next && next.undoDepth === 3);
  await step("undo", next.groupId);
  await step("undo", group.groupId);
  await step("undo", single.groupId);
  assert.match(state.source, /Amount value="9"/);
  state.trackNativeOwnership = true;
  state.modified = true;
  const committed = state.source;
  state.source += "<!--manual-->";
  await assert.rejects(live.read(target), /LIVE_DATA_PRESERVE_UNSELECTED_XML_BUFFER/);
  assert.equal(state.source, committed + "<!--manual-->");
  state.source = committed;
  const secondFile = await live.read(target);
  assert.equal(secondFile.anchor.domain, "Unit");
  assert.equal(secondFile.bufferModified, false);
  live.release(secondFile.snapshotId);
  await step("redo", single.groupId);
  await step("redo", group.groupId);
  await step("redo", next.groupId);
  assert.match(state.source, /Amount value="15"/);
});

test("only same-process Save omissions with exact retained live XML can rebind grouped history", {
  skip: !archiveBackendAvailable(),
}, async (t) => {
  const effect = '<Catalog><CEffectDamage id="EarlierImpact"><Amount value="9"/></CEffectDamage></Catalog>';
  const { root, archive, live, state, target } = await fixture(t, new Map([["Unit", initial], ["Effect", effect]]));
  state.catalog.set("Effect:EarlierImpact", path.basename(archive));
  const document = { archive, windowId: target.windowId };
  const before = await fs.readFile(archive);
  const sha256 = await liveFileDigest(archive);
  const group = await live.authorGroup({ ...document, apply: true, edits: [{
    domain: "Effect", object: "EarlierImpact",
    script: "data set id=EarlierImpact path=Amount value=10\ndata set id=EarlierImpact path=Kind value=Spell",
  }] });
  assert.ok(group.status === "applied" && "groupId" in group);
  const liveXml = state.source;
  const serialize = async (source: string, verified: boolean) => {
    await fs.writeFile(archive, before);
    const revision = verified && await beginSavedRevision(root, archive, sha256, { ...state.window, windowId: "555" });
    const components = path.join(root, "Components");
    await fs.writeFile(path.join(components, "Base.SC2Data", "GameData", "EffectData.xml"), source);
    await packArchive(components, archive, { backup: false });
    if (revision) await finishSavedRevision(revision, await liveFileDigest(archive));
  };
  const blocked = async (reason: RegExp) => {
    const history = await live.groupHistory(document);
    assert.ok(history?.status === "blocked");
    assert.match(history.error, reason);
  };
  const omitted = effect.replace('value="9"', 'value="10"');
  await serialize(omitted, false);
  await blocked(/LIVE_DATA_GROUP_ARCHIVE_CHANGED/);
  await serialize(omitted.replace('value="10"', 'value="99"'), true);
  await blocked(/LIVE_DATA_GROUP_ARCHIVE_CHANGED/);
  await serialize(omitted, true);
  state.source = liveXml.replace('value="10"', 'value="11"');
  await blocked(/LIVE_DATA_GROUP_XML_CHANGED/);
  state.source = liveXml;
  const restored = await live.groupHistory(document);
  assert.ok(restored?.status === "inspected");
  assert.deepEqual(restored.savedCatalogOmissions, ["Base.SC2Data/GameData/EffectData.xml"]);
  assert.equal((await live.groupStep("undo", { ...document, historyId: restored.historyId }))?.status, "undone");
  assert.match(state.source, /Amount value="9"/);
  const redo = await live.groupHistory(document);
  assert.ok(redo?.status === "inspected");
  assert.equal((await live.groupStep("redo", { ...document, historyId: redo.historyId }))?.status, "redone");
  assert.equal(state.source, liveXml);
});

test("same-process Save can serialize a sparse hero command card while live history retains its authored XML", {
  skip: !archiveBackendAvailable(),
}, async (t) => {
  const effect = '<Catalog><CEffectDamage id="EarlierImpact"/></Catalog>';
  const { root, archive, live, state, target } = await fixture(t, new Map([["Effect", effect]]));
  state.modelFromXml = true;
  state.catalog.set("Effect:EarlierImpact", path.basename(archive));
  const document = { archive, windowId: target.windowId };
  const before = await fs.readFile(archive);
  const sha256 = await liveFileDigest(archive);
  const command = 'Face="Snipe" Type="AbilCmd" AbilCmd="Strike,Execute" Row="2" Column="4"';
  const card = `<LayoutButtons index="14" ${command}/>`;
  const group = await live.authorGroup({ ...document, apply: true, edits: [{
    domain: "Effect", object: "EarlierImpact",
    xml: `<Catalog><CUnit id="Warden" parent="Marauder"><CardLayouts index="0">${card}</CardLayouts></CUnit>` +
      '<CEffectDamage id="StrikeDamage"><Amount value="7"/><Kind value="Spell"/></CEffectDamage></Catalog>',
  }] });
  assert.ok(group.status === "applied" && "groupId" in group);
  const liveXml = state.source;
  const dense = liveXml.replace(card, '<LayoutButtons Row="0" Column="0"/>'.repeat(6) + `<LayoutButtons ${command}/>`)
    .replace('<Kind value="Spell"/>', "");
  const serialize = async (xml: string, verified: boolean) => {
    await fs.writeFile(archive, before);
    const revision = verified && await beginSavedRevision(root, archive, sha256, state.window);
    const components = path.join(root, "Components");
    await fs.writeFile(path.join(components, "Base.SC2Data", "GameData", "EffectData.xml"), xml);
    await packArchive(components, archive, { backup: false });
    if (revision) await finishSavedRevision(revision, await liveFileDigest(archive));
  };
  const blocked = async (reason: RegExp) => {
    const history = await live.groupHistory(document);
    assert.ok(history?.status === "blocked");
    assert.match(history.error, reason);
  };
  await serialize(dense, false);
  await blocked(/LIVE_DATA_GROUP_ARCHIVE_CHANGED/);
  for (const changed of [
    dense.replace('AbilCmd="Strike,Execute"', 'AbilCmd="Other,Execute"'),
    dense.replace('<LayoutButtons Row="0" Column="0"/>', '<LayoutButtons Row="1" Column="0"/>'),
    dense.replace('<LayoutButtons Row="0" Column="0"/>', '<LayoutButtons Row="0" Column="0"/><!--manual-->'),
  ]) {
    await serialize(changed, true);
    await blocked(/LIVE_DATA_GROUP_ARCHIVE_CHANGED/);
  }
  await serialize(dense, true);
  state.source = dense;
  await blocked(/LIVE_DATA_GROUP_XML_CHANGED/);
  state.source = liveXml;
  const history = await live.groupHistory(document);
  assert.ok(history?.status === "inspected");
  assert.deepEqual(history.savedCatalogOmissions, [dataComponent("Effect")]);
  assert.deepEqual(history.savedCommandCardNormalizations, [dataComponent("Effect")]);
  assert.equal((await live.groupStep("undo", { ...document, historyId: history.historyId }))?.status, "undone");
  assert.equal(state.source, effect);
  const redo = await live.groupHistory(document);
  assert.ok(redo?.status === "inspected");
  assert.equal((await live.groupStep("redo", { ...document, historyId: redo.historyId }))?.status, "redone");
  assert.equal(state.source, liveXml);
});

test("same-process Save retains history across the original catalog field encodings", {
  skip: !archiveBackendAvailable(),
}, async (t) => {
  const { root, archive, live, state, target } = await fixture(t, new Map([["Unit", initial]]));
  state.modelFromXml = true;
  const document = { archive, windowId: target.windowId };
  const before = await fs.readFile(archive);
  const sha256 = await liveFileDigest(archive);
  const mover = '<CMoverMissile id="Arc"><MotionPhases index="0"><Driver value="Ballistic"/>' +
    '<Gravity value="11"/><FlightTime value="3"/></MotionPhases></CMoverMissile>';
  const pad = '<CFootprint id="Pad"><Shape><Radius value="2.625"/></Shape></CFootprint>';
  const rates = [[1, "0.879"], [16, "15.996"], [45, "45"], [63, "62.9296"], [64, "63.9843"],
    [65, "64.8632"], [72, "71.8945"], [90, "90"], [120, "119.8828"], [180, "180"], [359, "358.9453"]] as const;
  const turret = (id: number, rate: string | number) => `<CTurret id="Yaw${id}"><YawRate value="${rate}"/></CTurret>`;
  const alert = (fade: string) => `<Catalog><CAlert id="Arrival"><Fade value="${fade}"/></CAlert></Catalog>`;
  const group = await live.authorGroup({ ...document, apply: true, edits: [
    { domain: "Mover", catalog: true, xml: `<Catalog>${mover}</Catalog>` },
    { domain: "Footprint", catalog: true, xml: `<Catalog>${pad}</Catalog>` },
    { domain: "Turret", catalog: true, xml: `<Catalog>${rates.map(([rate]) => turret(rate, rate)).join("")}</Catalog>` },
    { domain: "Alert", catalog: true, xml: alert("1.25") },
  ] });
  assert.ok(group.status === "applied" && "groupId" in group);
  const files = path.join(root, "Components");
  const savedMover = '<Catalog><CMoverMissile id="Arc"><MotionPhases Driver="Ballistic" Gravity="11" FlightTime="3"/></CMoverMissile></Catalog>';
  const savedPad = '<Catalog><CFootprint id="Pad"><Shape Radius="2.625"/></CFootprint></Catalog>';
  const savedTurret = `<Catalog>${rates.map(([rate, stored]) => turret(rate, stored)).join("")}</Catalog>`;
  const save = async (moverXml: string, turretXml: string, verified: boolean, fade = "1.250000") => {
    await fs.writeFile(archive, before);
    const revision = verified && await beginSavedRevision(root, archive, sha256, state.window);
    await fs.writeFile(path.join(files, dataComponent("Mover")), moverXml);
    await fs.writeFile(path.join(files, dataComponent("Footprint")), savedPad);
    await fs.writeFile(path.join(files, dataComponent("Turret")), turretXml);
    await fs.writeFile(path.join(files, dataComponent("Alert")), alert(fade));
    await packArchive(files, archive, { backup: false });
    if (revision) await finishSavedRevision(revision, await liveFileDigest(archive));
  };
  await save(savedMover, savedTurret, false);
  const external = await live.groupHistory(document);
  assert.ok(external?.status === "blocked");
  assert.match(external.error, /LIVE_DATA_GROUP_ARCHIVE_CHANGED/);
  await save(savedMover.replace('Gravity="11"', 'Gravity="12"'), savedTurret, true);
  const changed = await live.groupHistory(document);
  assert.ok(changed?.status === "blocked");
  assert.match(changed.error, /LIVE_DATA_GROUP_ARCHIVE_CHANGED/);
  await save(savedMover, savedTurret.replace('value="63.9843"', 'value="63.8085"'), true);
  const differentAngle = await live.groupHistory(document);
  assert.ok(differentAngle?.status === "blocked");
  assert.match(differentAngle.error, /LIVE_DATA_GROUP_ARCHIVE_CHANGED/);
  await save(savedMover, savedTurret, true, "1.250001");
  const differentFade = await live.groupHistory(document);
  assert.ok(differentFade?.status === "blocked");
  assert.equal(differentFade.error, "Error: LIVE_DATA_GROUP_ARCHIVE_CHANGED: " + dataComponent("Alert"));
  await save(savedMover, savedTurret, true);
  const history = await live.groupHistory(document);
  assert.ok(history?.status === "inspected");
  assert.deepEqual(history.savedCatalogFieldNormalizations, (["Mover", "Footprint", "Turret", "Alert"] as const).map(dataComponent));
  assert.equal((await live.groupStep("undo", { ...document, historyId: history.historyId }))?.status, "undone");
  assert.equal(state.catalog.size, 0);
  const redo = await live.groupHistory(document);
  assert.ok(redo?.status === "inspected");
  assert.equal((await live.groupStep("redo", { ...document, historyId: redo.historyId }))?.status, "redone");
  assert.deepEqual([...state.catalog.keys()].sort(), ["Alert:Arrival", "Footprint:Pad", "Mover:Arc", ...rates.map(([rate]) => `Turret:Yaw${rate}`).sort()]);
});

test("saved environment decimals must retain the exact field and value", () => {
  for (const [type, field] of [["CPhysicsMaterial", "Friction"], ["CTerrainTex", "HeightMapScale"], ["CCamera", "DistanceMax"]]) {
    const xml = (value: string) => `<Catalog><${type} id="Local"><${field} value="${value}"/></${type}></Catalog>`;
    assert.ok(matchesSavedCatalogFieldRewrites(xml("0.75"), xml("0.750000")));
    assert.equal(matchesSavedCatalogFieldRewrites(xml("0.75"), xml("0.750001")), false);
    assert.equal(matchesSavedCatalogFieldRewrites(xml("0.75"), xml("0.750000").replace('id="Local"', 'id="Other"')), false);
  }
});

test("same-process Save retains Validator history for omission of the explicit default target", {
  skip: !archiveBackendAvailable(),
}, async (t) => {
  for (const unit of ["Target", "Caster"] as const) {
    await t.test(unit, async (caseTest) => {
      const validator = `<Catalog><CValidatorUnitCompareBehaviorCount id="Burning"><Value value="1"/><WhichUnit Value="${unit}"/></CValidatorUnitCompareBehaviorCount></Catalog>`;
      const { root, archive, live, state, target } = await fixture(caseTest, new Map([["Validator", validator]]));
      state.catalog.set("Validator:Burning", path.basename(archive));
      const document = { archive, windowId: target.windowId };
      const sha256 = await liveFileDigest(archive);
      const group = await live.authorGroup({ ...document, apply: true, edits: [{
        domain: "Validator", object: "Burning", catalog: true,
        script: "data set id=CValidatorUnitCompareBehaviorCount:Burning path=Value value=2",
      }] });
      assert.equal(group.status, "applied");
      const revision = await beginSavedRevision(root, archive, sha256, state.window);
      const components = path.join(root, "Components");
      const written = state.source.replace(`<WhichUnit Value="${unit}"/>`, "");
      await fs.writeFile(path.join(components, dataComponent("Validator")), written);
      await packArchive(components, archive, { backup: false });
      await finishSavedRevision(revision, await liveFileDigest(archive));
      const history = await live.groupHistory(document);
      if (unit === "Caster") {
        assert.ok(history?.status === "blocked");
        assert.match(history.error, /LIVE_DATA_GROUP_ARCHIVE_CHANGED/);
      } else {
        assert.ok(history?.status === "inspected");
        assert.deepEqual(history.savedCatalogOmissions, [dataComponent("Validator")]);
        assert.equal((await live.groupStep("undo", { ...document, historyId: history.historyId }))?.status, "undone");
        assert.equal(state.source, validator);
      }
    });
  }
});

test("a grouped edit can address a Unit stored in the Effect dataspace", {
  skip: !archiveBackendAvailable(),
}, async (t) => {
  const catalogs = new Map([
    ["Unit", initial],
    ["Effect", '<Catalog><CEffectDamage id="Impact"/><CUnit id="SharedHero"><LifeMax value="100"/></CUnit></Catalog>'],
  ]);
  const { archive, live, state, target } = await fixture(t, catalogs);
  state.catalog.set("Unit:SharedHero", path.basename(archive));
  const document = { archive, windowId: target.windowId };
  const hero = { domain: "Unit" as const, object: "SharedHero", script: "data set id=SharedHero path=LifeMax value=180" };
  await assert.rejects(live.authorGroup({ ...document, edits: [
    hero, { domain: "Effect", object: "Impact", script: "data set id=Impact path=Amount value=7" },
  ] }), /LIVE_DATA_GROUP_DUPLICATE_DATASPACE/);
  assert.equal(state.writes, 0);
  const applied = await live.authorGroup({ ...document, edits: [hero], apply: true });
  assert.ok(applied.status === "applied" && "components" in applied);
  assert.deepEqual(applied.components, ["Base.SC2Data/GameData/EffectData.xml"]);
  assert.match(state.source, /LifeMax value="180"/);
  for (const [direction, life] of [["undo", 100], ["redo", 180]] as const) {
    const history = await live.groupHistory(document);
    assert.ok(history?.status === "inspected");
    const result = await live.groupStep(direction, { ...document, historyId: history.historyId });
    assert.equal(result?.status, direction === "undo" ? "undone" : "redone");
    assert.match(state.source, new RegExp(`LifeMax value="${life}"`));
  }
  assert.equal(catalogs.get("Unit"), initial);
});

test("qualified group edits pin live mixed dataspaces and recover the same two buffers", {
  skip: !archiveBackendAvailable(),
}, async t => {
  const catalogs = new Map([["Unit", initial]]);
  const { archive, live, state, target } = await fixture(t, catalogs);
  const document = { archive, windowId: target.windowId };
  const saved = await fs.readFile(archive);
  // Neither record nor its containing file exists in the saved archive or an MCP journal.
  const effect = '<CEffectDamage id="Shared"><Amount value="9"/></CEffectDamage>';
  catalogs.set("Objective", '<Catalog>' + effect + '</Catalog>');
  catalogs.set("Map", '<Catalog><CObjective id="Shared"><RequiredCount value="4"/></CObjective></Catalog>');
  state.catalog.set("Effect:Shared", path.basename(archive));
  state.catalog.set("Objective:Shared", path.basename(archive));
  const effectList = await live.list({ ...document, domain: "Objective" });
  const goalList = await live.list({ ...document, domain: "Map" });
  const damage = { domain: "Effect" as const, object: "Shared", dataspace: effectList.dataspace,
    expectedFingerprint: effectList.fingerprint, script: "data set id=CEffectDamage:Shared path=Amount value=15" };
  const goal = { domain: "Objective" as const, object: "Shared", dataspace: goalList.dataspace,
    expectedFingerprint: goalList.fingerprint, script: "data set id=CObjective:Shared path=RequiredCount value=6" };
  const preview = await live.authorGroup({ ...document, edits: [damage, goal] });
  assert.ok(preview.status === "prepared" && "dataspaces" in preview);
  assert.deepEqual(preview.dataspaces, [effectList, goalList].map(row => ({
    domain: row.dataspace, component: row.component, fingerprint: row.fingerprint,
  })));
  const apply = (edits: (typeof damage | typeof goal)[]) => live.authorGroup({ ...document, edits, apply: true });
  await assert.rejects(apply([damage, { ...goal, expectedFingerprint: effectList.fingerprint }]), /STALE_FINGERPRINT: .*MapData/);
  await assert.rejects(apply([damage, { ...goal, dataspace: damage.dataspace, expectedFingerprint: damage.expectedFingerprint }]), /LOCAL_ANCHOR_MISSING/);
  assert.equal(state.domain, "Objective");
  const valid = state.source;
  state.source = '<Catalog>' + effect + effect + '</Catalog>';
  await assert.rejects(apply([damage, goal]), /LOCAL_ANCHOR_AMBIGUOUS/);
  state.source = valid;
  assert.equal(state.writes, 0);
  assert.ok(!(await dataGroupJournal.read(state.window, archive)));

  state.loseCommitIn = "Map";
  const interrupted = await apply([damage, goal]);
  assert.ok(interrupted.status === "unknown" && "groupId" in interrupted);
  assert.equal(interrupted.failureComponent, dataComponent("Map"));
  assert.equal(state.writes, 2);
  assert.equal((await live.groupRecover({ ...document, groupId: interrupted.groupId, restore: "after" })).status, "recovered");
  assert.equal(state.writes, 2);
  for (const [direction, amount, count] of [["undo", "9", "4"], ["redo", "15", "6"]] as const) {
    const ticket = await live.groupHistory(document);
    assert.ok(ticket?.status === "inspected");
    const moved = await live.groupStep(direction, { ...document, historyId: ticket.historyId });
    assert.equal(moved?.status, direction === "undo" ? "undone" : "redone");
    for (const [record, field, expected] of [[damage, "Amount", amount], [goal, "RequiredCount", count]] as const) {
      const row = await live.read({ ...document, domain: record.domain, object: record.object,
        dataspace: record.dataspace, fields: [field] });
      assert.equal(scanXml(row.declaredFields![0].xml!).nodes[0].attrs.value, expected);
      live.release(row.snapshotId);
    }
  }
  assert.deepEqual(await fs.readFile(archive), saved);
});

test("interleaved edits to named dataspaces commit once per file and can refine new records", {
  skip: !archiveBackendAvailable(),
}, async t => {
  const catalogs = new Map([["Unit", initial], ["Effect", '<Catalog><CEffectDamage id="Impact"><Amount value="9"/></CEffectDamage></Catalog>']]);
  const { archive, live, state, target } = await fixture(t, catalogs);
  state.modelFromXml = true;
  const document = { archive, windowId: target.windowId };
  const local = path.basename(archive);
  for (const id of ["Effect:Impact", "Unit:Hero", "Actor:HeroActor"]) state.catalog.set(id, local);
  const effect = { domain: "Effect" as const, dataspace: "Effect" as const, object: "Impact" };
  const hero = { domain: "Unit" as const, dataspace: "Unit" as const, object: "Hero" };
  const add = { ...effect, xml: '<Catalog><CEffectDamage id="Extra"><Amount value="1"/></CEffectDamage></Catalog>' };
  const balance = { ...hero, script: 'data set id=Hero path=LifeMax value=125' };
  const extra = { ...effect, object: "Extra", script: 'data set id=Extra path=Amount value=5' };
  const damage = { ...effect, script: 'data set id=Impact path=Amount value=20' };
  const edits = [add, balance, extra, damage];
  await assert.rejects(live.authorGroup({ ...document, edits: [extra, balance, add] }), /LOCAL_ANCHOR_MISSING/);
  await assert.rejects(live.authorGroup({ ...document, edits: [...edits, { ...extra, expectedFingerprint: '0'.repeat(64) }] }), /STALE_FINGERPRINT/);
  const preview = await live.authorGroup({ ...document, edits });
  assert.ok(preview.status === "prepared" && "dataspaces" in preview);
  assert.deepEqual(preview.dataspaces.map(s => s.domain), ["Effect", "Unit"]);
  assert.equal(state.writes, 0);
  const result = await live.authorGroup({ ...document, edits, apply: true });
  assert.ok(result.status === "applied" && "receipts" in result);
  assert.equal(result.receipts.length, 2);
  assert.equal(state.writes, 2);
  const timeline = await dataGroupJournal.read(state.window, archive);
  assert.equal(timeline?.cursor, 1);
  assert.deepEqual(timeline?.groups[0].entries.map(e => e.component), [dataComponent("Effect"), dataComponent("Unit")]);
  for (const [direction, extraCount, life] of [["undo", 0, "100"], ["redo", 1, "125"]] as const) {
    const ticket = await live.groupHistory(document);
    assert.ok(ticket?.status === "inspected");
    const moved = await live.groupStep(direction, { ...document, historyId: ticket.historyId });
    assert.equal(moved?.status, direction === "undo" ? "undone" : "redone");
    assert.equal((await live.list({ ...document, domain: "Effect", text: "Extra" })).total, extraCount);
    const unit = await live.read({ ...document, ...hero, fields: ["LifeMax"] });
    assert.equal(scanXml(unit.declaredFields![0].xml!).nodes[0].attrs.value, life);
    live.release(unit.snapshotId);
  }
  const last = await live.read({ ...document, ...effect, object: "Extra", fields: ["Amount"] });
  assert.equal(scanXml(last.declaredFields![0].xml!).nodes[0].attrs.value, "5");
  live.release(last.snapshotId);
});

test("an empty catalog can be created and refined in the same native group", {
  skip: !archiveBackendAvailable(),
}, async t => {
  const { archive, live, state, target } = await fixture(t, new Map([["Unit", initial]]));
  state.modelFromXml = true;
  const document = { archive, windowId: target.windowId };
  const create = { domain: "Effect" as const, catalog: true as const,
    xml: '<Catalog><CEffectDamage id="NewImpact"><Amount value="1"/></CEffectDamage></Catalog>' };
  const edit = { domain: "Effect" as const, object: "NewImpact", dataspace: "Effect" as const,
    script: "data set id=NewImpact path=Amount value=8" };
  await assert.rejects(live.authorGroup({ ...document, edits: [create, create], apply: true }), /CATALOG_NOT_EMPTY/);
  assert.equal(state.writes, 0);
  const applied = await live.authorGroup({ ...document, edits: [create, edit], apply: true });
  assert.ok(applied.status === "applied" && "receipts" in applied);
  assert.equal(applied.receipts.length, 1);
  assert.equal(state.writes, 1);
  assert.match(state.source, /Amount value="8"/);
  const ticket = await live.groupHistory(document);
  assert.ok(ticket?.status === "inspected");
  assert.equal((await live.groupStep("undo", { ...document, historyId: ticket.historyId }))?.status, "undone");
  assert.equal((await live.list({ ...document, domain: "Effect" })).total, 0);
});

test("a verified group can address an Ability created in another dataspace before Save", {
  skip: !archiveBackendAvailable(),
}, async (t) => {
  const catalogs = new Map([
    ["Unit", initial],
    ["Effect", '<Catalog><CEffectDamage id="EarlierImpact"/></Catalog>'],
  ]);
  const { archive, live, state, target } = await fixture(t, catalogs);
  state.indexedBundle = true;
  const document = { archive, windowId: target.windowId };
  const before = await fs.readFile(archive);
  const create = await live.authorGroup({ ...document, apply: true, edits: [
    { domain: "Effect", object: "EarlierImpact", xml: linkedXml },
  ] });
  assert.equal(create.status, "applied");
  const update = await live.authorGroup({ ...document, apply: true, edits: [
    { domain: "Abil", object: "Strike", script: "data set id=CAbilEffectTarget:Strike path=Range value=12" },
  ] });
  assert.ok(update.status === "applied" && "undoDepth" in update);
  assert.deepEqual(update.components, ["Base.SC2Data/GameData/EffectData.xml"]);
  assert.equal(update.undoDepth, 2);
  assert.match(state.source, /Range value="12"/);
  assert.deepEqual(await fs.readFile(archive), before);
});

test("explicit dataspace reads match the live domain and ID even without MCP history", async t => {
  const { archive, live, state, target } = await fixture(t);
  state.modified = false;
  const input = { archive, windowId: target.windowId, domain: "Effect" as const, object: "Shared", dataspace: "Unit" as const };
  const damage = '<CEffectDamage id="Shared"><Amount value="9"/></CEffectDamage>';
  state.source = '<Catalog><CButton id="Shared"/>' + damage + '</Catalog>';
  const found = await live.read({ ...input, fields: ["Amount"] });
  assert.equal(found.declaredFields![0].xml, '<Amount value="9"/>');
  assert.equal(found.component, dataComponent("Unit"));
  live.release(found.snapshotId);
  state.source = '<Catalog><CUnit id="Shared"><LifeMax value="88"/></CUnit></Catalog>';
  const unit = await live.read({ archive, windowId: target.windowId, unit: "Shared", dataspace: "Unit", fields: ["LifeMax"] });
  assert.equal(unit.declaredFields![0].xml, '<LifeMax value="88"/>');
  live.release(unit.snapshotId);
  state.source = '<Catalog>' + damage + damage + '</Catalog>';
  await assert.rejects(live.read(input), /LOCAL_ANCHOR_AMBIGUOUS/);
  state.source = '<Catalog><CButton id="Shared"/></Catalog>';
  await assert.rejects(live.read(input), /LOCAL_ANCHOR_MISSING/);
  assert.equal(state.writes, 0);
});

test("read and edit a foreign record in the discovered unsaved dataspace", {
  skip: !archiveBackendAvailable(),
}, async t => {
  const catalogs = new Map([["Unit", initial], ["Effect", '<Catalog><CEffectDamage id="EarlierImpact"/></Catalog>']]);
  const { archive, live, state, target } = await fixture(t, catalogs);
  state.indexedBundle = true;
  const document = { archive, windowId: target.windowId };
  const creation = await live.authorGroup({ ...document, apply: true, edits: [
    { domain: "Effect", object: "EarlierImpact", xml: linkedXml },
  ] });
  assert.equal(creation.status, "applied");
  const list = await live.list({ ...document, domain: "Effect", text: "Strike" });
  assert.equal(list.items[0].domain, "Abil");
  const requested = { domain: "Abil" as const, object: "Strike" };
  const input = { ...document, ...requested, fields: ["Effect[0]", "Range"] };
  await assert.rejects(live.read({ ...input, dataspace: "Actor" }), /LOCAL_ANCHOR_MISSING/);
  const discovered = await live.read(input);
  assert.deepEqual(discovered.anchor, requested);
  assert.equal(discovered.dataspace, "Effect");
  assert.deepEqual(discovered.declaredFields?.[1], { path: "Range", xml: null });
  live.release(discovered.snapshotId);
  const snapshot = await live.read({ ...input, dataspace: list.dataspace });
  assert.match(snapshot.declaredFields![0].xml!, /value="Impact"/);
  const edit = await live.author({ snapshotId: snapshot.snapshotId,
    script: "data set id=CAbilEffectTarget:Strike path=Range value=12", apply: true });
  assert.equal(edit.status, "applied");
  const history = await dataGroupJournal.read(state.window, archive);
  assert.equal(history?.groups[1].entries[0].catalog, true);
  assert.equal(history?.groups[1].entries[0].component, dataComponent("Effect"));
  for (const [direction, expected] of [["undo", null], ["redo", "12"]] as const) {
    const ticket = await live.groupHistory(document);
    assert.ok(ticket?.status === "inspected");
    const moved = await live.groupStep(direction, { ...document, historyId: ticket.historyId });
    assert.equal(moved?.status, direction === "undo" ? "undone" : "redone");
    const current = await live.read(input);
    const xml = current.declaredFields![1].xml;
    assert.equal(xml === null ? null : scanXml(xml).nodes[0].attrs.value, expected);
    live.release(current.snapshotId);
  }
});

test("verified original Add identities support grouped edits before their files exist on disk", {
  skip: !archiveBackendAvailable(),
}, async (t) => {
  const catalogs = new Map([["Unit", initial]]);
  const { archive, live, state, target } = await fixture(t, catalogs);
  const before = await fs.readFile(archive);
  const document = { archive, windowId: target.windowId };
  const edits = [
    { domain: "Effect" as const, object: "FirstImpact", script: "data set id=FirstImpact path=Amount value=13" },
    { domain: "Abil" as const, object: "FirstAbility", script: "data set id=FirstAbility path=Range value=9" },
  ];
  catalogs.set("Effect", '<Catalog><CEffectDamage id="FirstImpact"/></Catalog>');
  catalogs.set("Abil", '<Catalog><CAbilEffectTarget id="FirstAbility"/></Catalog>');
  for (const { domain, object } of edits) state.catalog.set(`${domain}:${object}`, path.basename(archive));
  await assert.rejects(live.authorGroup({ ...document, edits }), /LIVE_DATA_GROUP_COMPONENT_UNCONFIRMED/);
  const sha256 = await liveFileDigest(archive);
  await rememberNativeDataAnchor(state.window, archive, sha256, { object: "FirstImpact", type: "CEffectDamage" });
  await rememberNativeDataAnchor(state.window, archive, sha256, { object: "FirstAbility", type: "CAbilEffectTarget" });
  const group = await live.authorGroup({ ...document, edits, apply: true });
  assert.ok(group.status === "applied" && "undoDepth" in group);
  assert.deepEqual(group.components, ["Base.SC2Data/GameData/EffectData.xml", "Base.SC2Data/GameData/AbilData.xml"]);
  for (const direction of ["undo", "redo"] as const) {
    const history = await live.groupHistory(document);
    assert.ok(history?.status === "inspected");
    const moved = await live.groupStep(direction, { ...document, historyId: history.historyId });
    assert.equal(moved?.status, direction === "undo" ? "undone" : "redone");
    assert.deepEqual(await fs.readFile(archive), before);
  }
});

test("changing UnitData ability links stops all writes in a linked group", {
  skip: !archiveBackendAvailable(),
}, async (t) => {
  const impact = '<Catalog><CEffectDamage id="Impact"><Amount value="12"/></CEffectDamage></Catalog>';
  const ability = '<Catalog><CAbilEffectTarget id="Strike"/></Catalog>';
  const catalogs = new Map([["Unit", initial], ["Effect", impact], ["Abil", ability]]);
  const { archive, live, state, target } = await fixture(t, catalogs);
  const unit = { domain: "Unit" as const, object: "Hero" };
  const document = { archive, windowId: target.windowId };
  state.catalog.set("Unit:Hero", path.basename(archive));
  state.catalog.set("Effect:Impact", path.basename(archive));
  state.catalog.set("Abil:Strike", path.basename(archive));
  const script = `data apply operations='[{"op":"array.append","object":"CUnit:Hero","path":"AbilArray","link":"Strike"}]'`;
  const error = /LIVE_DATA_UNIT_FILE_ABILITY_CHANGE_UNAVAILABLE/;
  await assert.rejects(live.authorGroup({ ...document, apply: true, edits: [
    { domain: "Effect", object: "Impact", script: "data set id=CEffectDamage:Impact path=Amount value=15" },
    { ...unit, script },
  ] }), error);
  const snapshot = await live.read({ ...document, ...unit });
  await assert.rejects(live.author({ snapshotId: snapshot.snapshotId, script, apply: true }), error);
  const balance = "data set id=CUnit:Hero path=LifeMax value=125";
  assert.equal(state.writes, 0);
  assert.equal(catalogs.get("Effect"), impact);
  assert.equal(catalogs.get("Unit"), initial);
  assert.equal((await live.authorGroup({ ...document, apply: true, edits: [{ ...unit, script: balance }] })).status, "applied");
});

test("one grouped history action creates, removes and restores all entries in initially empty catalogs", {
  skip: !archiveBackendAvailable(),
}, async (t) => {
  const effect = { domain: "Effect", catalog: true, xml: '<Catalog><CEffectDamage id="Impact"/></Catalog>' } as const;
  const cases = [
    {
      label: "Effect, Ability and Actor",
      ids: linkedIds,
      edits: [effect,
        { domain: "Abil", catalog: true, xml: '<Catalog><CAbilEffectTarget id="Strike"><Effect index="0" value="Impact"/></CAbilEffectTarget></Catalog>' },
        { domain: "Actor", catalog: true, xml: '<Catalog><CActorModel id="ImpactActor"><On Terms="Effect.Impact.Start" Send="Create"/></CActorModel></Catalog>' },
      ],
    },
    {
      label: "Effect, Behavior, Validator and Upgrade",
      ids: ["Effect:Impact", "Behavior:Burn", "Validator:Burning", "Upgrade:BurnUpgrade"],
      edits: [effect,
        { domain: "Behavior", catalog: true, xml: '<Catalog><CBehaviorBuff id="Burn"><PeriodicEffect value="Impact"/></CBehaviorBuff></Catalog>' },
        { domain: "Validator", catalog: true, xml: '<Catalog><CValidatorUnitCompareBehaviorCount id="Burning"><Behavior value="Burn"/></CValidatorUnitCompareBehaviorCount></Catalog>' },
        { domain: "Upgrade", catalog: true, xml: '<Catalog><CUpgrade id="BurnUpgrade"/></Catalog>' },
      ],
    },
    {
      label: "Effect, Weapon, Button and Ability",
      ids: ["Effect:Impact", "Weapon:Launcher", "Button:StrikeFace", "Abil:Strike"],
      edits: [effect,
        { domain: "Weapon", catalog: true, xml: '<Catalog><CWeaponLegacy id="Launcher"><Effect value="Impact"/><Range value="6"/></CWeaponLegacy></Catalog>' },
        { domain: "Button", catalog: true, xml: '<Catalog><CButton id="StrikeFace"/></Catalog>' },
        { domain: "Abil", catalog: true, xml: '<Catalog><CAbilEffectTarget id="Strike"><Effect index="0" value="Impact"/><CmdButtonArray index="Execute" DefaultButtonFace="StrikeFace"/></CAbilEffectTarget></Catalog>' },
      ],
    },
    {
      label: "Effect, Model, Button, Ability and Actor",
      ids: ["Effect:Impact", "Model:ImpactVisual", "Button:StrikeFace", "Abil:Strike", "Actor:ImpactActor"],
      edits: [effect,
        { domain: "Model", catalog: true, xml: '<Catalog><CModel id="ImpactVisual" parent="Marine"/></Catalog>' },
        { domain: "Button", catalog: true, xml: '<Catalog><CButton id="StrikeFace"/></Catalog>' },
        { domain: "Abil", catalog: true, xml: '<Catalog><CAbilEffectTarget id="Strike"><Effect index="0" value="Impact"/><CmdButtonArray index="Execute" DefaultButtonFace="StrikeFace"/></CAbilEffectTarget></Catalog>' },
        { domain: "Actor", catalog: true, xml: '<Catalog><CActorModel id="ImpactActor"><Model value="ImpactVisual"/><On Terms="Effect.Impact.Start" Send="Create"/></CActorModel></Catalog>' },
      ],
    },
    {
      label: "Effect, Upgrade, Requirement Node, Requirement and Ability",
      ids: ["Effect:Impact", "Upgrade:Training", "RequirementNode:Trained", "Requirement:CanStrike", "Abil:Strike"],
      edits: [effect,
        { domain: "Upgrade", catalog: true, xml: '<Catalog><CUpgrade id="Training"><EffectArray Reference="Effect,Impact,Amount" Value="3"/></CUpgrade></Catalog>' },
        { domain: "RequirementNode", catalog: true, xml: '<Catalog><CRequirementCountUpgrade id="Trained"><Count Link="Training" State="CompleteOnly"/></CRequirementCountUpgrade></Catalog>' },
        { domain: "Requirement", catalog: true, xml: '<Catalog><CRequirement id="CanStrike"><NodeArray index="Use" Link="Trained"/></CRequirement></Catalog>' },
        { domain: "Abil", catalog: true, xml: '<Catalog><CAbilEffectTarget id="Strike"><Effect index="0" value="Impact"/><CmdButtonArray index="Execute" DefaultButtonFace="Snipe" Requirements="CanStrike"/></CAbilEffectTarget></Catalog>' },
      ],
    },
    {
      label: "Mover, Footprint, Sound and Turret",
      ids: ["Mover:ArcMover", "Footprint:LandingPad", "Sound:ArcSound", "Turret:ArcTurret"],
      edits: [
        { domain: "Mover", catalog: true, xml: '<Catalog><CMoverMissile id="ArcMover"><MotionPhases index="0"><Driver value="Ballistic"/></MotionPhases></CMoverMissile></Catalog>' },
        { domain: "Footprint", catalog: true, xml: '<Catalog><CFootprint id="LandingPad" parent="Footprint3x3"/></Catalog>' },
        { domain: "Sound", catalog: true, xml: '<Catalog><CSound id="ArcSound" parent="Marine_AttackLaunch"/></Catalog>' },
        { domain: "Turret", catalog: true, xml: '<Catalog><CTurret id="ArcTurret"><YawRate value="61.5"/></CTurret></Catalog>' },
      ],
    },
    {
      label: "terrain texture referencing a new local physics material",
      ids: ["PhysicsMaterial:Sand", "TerrainTex:Shore"],
      edits: [
        { domain: "PhysicsMaterial", catalog: true, xml: '<Catalog><CPhysicsMaterial id="Sand"><Friction value="0.75"/></CPhysicsMaterial></Catalog>' },
        { domain: "TerrainTex", catalog: true, xml: '<Catalog><CTerrainTex id="Shore"><PhysicsMaterial value="Sand"/></CTerrainTex></Catalog>' },
      ],
    },
    {
      label: "campaign Map, Location and Objective",
      ids: ["Location:Depot", "Objective:Delivery", "Map:RelayMission"],
      edits: [
        { domain: "Location", catalog: true, xml: '<Catalog><CLocation id="Depot"/></Catalog>' },
        { domain: "Objective", catalog: true, xml: '<Catalog><CObjective id="Delivery"><RequiredCount value="4"/></CObjective></Catalog>' },
        { domain: "Map", catalog: true, xml: '<Catalog><CMap id="RelayMission"><Location value="Depot"/><ObjectiveArray value="Delivery"/></CMap></Catalog>' },
      ],
    },
    {
      label: "Conversation State and a Conversation with a local Character",
      ids: ["Character:Operator", "ConversationState:Signal", "Conversation:CheckIn"],
      edits: [
        { domain: "Character", catalog: true, xml: '<Catalog><CCharacter id="Operator"><Age value="37"/></CCharacter></Catalog>' },
        { domain: "ConversationState", catalog: true, xml: '<Catalog><CConversationState id="Signal"/></Catalog>' },
        { domain: "Conversation", catalog: true, xml: '<Catalog><CConversation id="CheckIn"><DefaultSpeaker1 value="Operator"/></CConversation></Catalog>' },
      ],
    },
    {
      label: "linked Item, Item Class, Item Container and Loot",
      ids: ["ItemClass:SupplyClass", "ItemContainer:SupplyPouch", "Item:Supply", "Loot:SupplyDrop"],
      edits: [
        { domain: "ItemClass", catalog: true, xml: '<Catalog><CItemClass id="SupplyClass"/></Catalog>' },
        { domain: "ItemContainer", catalog: true, xml: '<Catalog><CItemContainer id="SupplyPouch"><ModelWidth value="125"/></CItemContainer></Catalog>' },
        { domain: "Item", catalog: true, xml: '<Catalog><CItem id="Supply"><Class value="SupplyClass"/><Container value="SupplyPouch"/></CItem></Catalog>' },
        { domain: "Loot", catalog: true, xml: '<Catalog><CLootItem id="SupplyDrop"><ClassArray value="SupplyClass"/></CLootItem></Catalog>' },
      ],
    },
  ] as const;
  for (const { label, ids, edits } of cases) {
    await t.test(label, async (caseTest) => {
      const { archive, live, state, target } = await fixture(caseTest, new Map([["Unit", initial]]));
      state.modelFromXml = true;
      if (edits[0].domain === "Mover") state.emptyCatalogActivityReads = 12;
      const document = { archive, windowId: target.windowId };
      const before = await fs.readFile(archive);
      await assert.rejects(live.authorGroup({ ...document, edits: [{ ...edits[0], xml: edits[1].xml }] }), /CATALOG_DOMAIN_MISMATCH/);
      const group = await live.authorGroup({ ...document, edits: [...edits], apply: true });
      assert.ok(group.status === "applied" && "components" in group && "groupId" in group);
      assert.deepEqual([...state.catalog.keys()].sort(), [...ids].sort());
      assert.deepEqual(group.components, edits.map(edit => dataComponent(edit.domain)));
      assert.equal(state.writes, edits.length);
      await assert.rejects(live.authorGroup({ ...document, edits: [edits[0]], apply: true }), /CATALOG_NOT_EMPTY/);
      assert.equal(state.writes, edits.length);
      for (const direction of ["undo", "redo"] as const) {
        const history = await live.groupHistory(document);
        assert.ok(history?.status === "inspected");
        assert.equal(history[direction].groupId, group.groupId);
        const moved = await live.groupStep(direction, { ...document, historyId: history.historyId });
        assert.equal(moved?.status, direction === "undo" ? "undone" : "redone");
        assert.deepEqual([...state.catalog.keys()].sort(), direction === "undo" ? [] : [...ids].sort());
        assert.deepEqual(await fs.readFile(archive), before);
      }
    });
  }
});

test("the original catalog view can edit an existing Unit file with a verified XML baseline", {
  skip: !archiveBackendAvailable(),
}, async (t) => {
  const { archive, live, state, target } = await fixture(t, new Map([["Unit", initial]]));
  state.catalog.set("Unit:Hero", path.basename(archive));
  const document = { archive, windowId: target.windowId };
  const edits = [{ domain: "Unit" as const, catalog: true as const, object: "Hero", script: "data set id=CUnit:Hero path=LifeMax value=180" }];
  state.source = initial.replace('LifeMax value="100"', 'LifeMax value="110"');
  await assert.rejects(live.authorGroup({ ...document, edits, apply: true }), /LIVE_DATA_GROUP_COMPONENT_UNCONFIRMED/);
  assert.equal(state.writes, 0);
  state.source = initial;
  const group = await live.authorGroup({ ...document, edits, apply: true });
  assert.ok(group.status === "applied" && "components" in group);
  assert.deepEqual(group.components, ["Base.SC2Data/GameData/UnitData.xml"]);
  assert.match(state.source, /LifeMax value="180"/);
});

test("fog range checks cover XML attributes, scripts and mixed dataspaces without blocking unrelated edits", async (t) => {
  const { live, state, target } = await fixture(t);
  state.source = initial.replace("</Catalog>", '<CFoW id="Fog"><BlendSpeed value="-1"/></CFoW></Catalog>');
  const { snapshotId } = await live.read(target);
  const error = /LIVE_DATA_FIELD_OUT_OF_RANGE: CFoW:NewFog BlendSpeed=4/;
  for (const apply of [false, true]) {
    await assert.rejects(live.appendXml({ snapshotId, xml: '<Catalog><CFoW id="NewFog" BlendSpeed="4"/></Catalog>', apply }), error);
    await assert.rejects(live.author({ snapshotId, script: "data set id=CFoW:Fog path=BlendSpeed value=-2", apply }),
      /LIVE_DATA_FIELD_OUT_OF_RANGE: CFoW:Fog BlendSpeed=-2/);
  }
  assert.equal((await live.author({ snapshotId, script: "data set id=CUnit:Hero path=LifeMax value=130" })).status, "prepared");
  assert.equal((await live.author({ snapshotId, script: "data set id=CFoW:Fog path=BlendSpeed value=0" })).status, "prepared");
  assert.equal(state.writes, 0);
});

test("a group checks the final staged fog value before its first catalog write", {
  skip: !archiveBackendAvailable(),
}, async (t) => {
  const { archive, live, state, target } = await fixture(t, new Map([["Unit", initial]]));
  state.modelFromXml = true;
  const document = { archive, windowId: target.windowId };
  const edits = [
    { domain: "Effect", catalog: true, xml: '<Catalog><CEffectDamage id="Impact"/></Catalog>' },
    { domain: "FoW", catalog: true, xml: '<Catalog><CFoW id="Cloud"><BlendSpeed value="4"/></CFoW></Catalog>' },
  ] as const;
  await assert.rejects(live.authorGroup({ ...document, edits: [...edits], apply: true }),
    /LIVE_DATA_FIELD_OUT_OF_RANGE: CFoW:Cloud BlendSpeed=4/);
  assert.equal(state.writes, 0);
  const result = await live.authorGroup({ ...document, edits: [...edits, {
    domain: "FoW", dataspace: "FoW", object: "Cloud", script: "data set id=CFoW:Cloud path=BlendSpeed value=3",
  }], apply: true });
  assert.equal(result.status, "applied");
  assert.equal(state.writes, 2);
});

test("the standalone Unit XML identity guard stops grouped commits and retained history before any native write", {
  skip: !archiveBackendAvailable(),
}, async (t) => {
  const originalActor = '<Catalog><CActorModel id="ExistingActor"/></Catalog>';
  const catalogs = new Map([["Unit", initial], ["Actor", originalActor]]);
  const { archive, live, state, target } = await fixture(t, catalogs);
  const document = { archive, windowId: target.windowId };
  const unitNode = '<CUnit id="NewHero"/>';
  const error = /LIVE_DATA_UNIT_FILE_IDENTITY_CHANGE_UNAVAILABLE/;
  const edits = [
    { domain: "Actor", object: "ExistingActor", catalog: true, xml: '<Catalog><CActorUnit id="NewHero" unitName="NewHero"/></Catalog>' },
    { domain: "Unit", object: "Hero", catalog: true, xml: `<Catalog>${unitNode}</Catalog>` },
  ] as const;
  for (const apply of [false, true]) await assert.rejects(live.authorGroup({ ...document, edits: [...edits], apply }), error);
  const { snapshotId } = await live.read(target);
  await assert.rejects(live.appendXml({ snapshotId, xml: edits[1].xml, verifyModel: true, apply: true }), error);
  const originalHash = await liveFileDigest(archive);
  const { windowId, processId, processStart } = state.window;
  const journal = { id: randomUUID(), revision: randomUUID(), archive, sha256: originalHash,
    windowId, processId, processStart, pending: null };
  const after = initial.replace("</Catalog>", `${unitNode}</Catalog>`);
  const group = { id: journal.id, entries: [{
    domain: "Unit" as const, object: "Hero", catalog: true as const, component: dataComponent("Unit"),
    before: initial, after, references: [],
  }] };
  await dataGroupJournal.reserve(state.window, { ...journal, groups: [group], cursor: 0 });
  for (const direction of ["redo", "undo"] as const) {
    const cursor = direction === "redo" ? 0 : 1;
    state.source = cursor === 0 ? initial : after;
    await dataGroupJournal.update(state.window, { ...journal, groups: [group], cursor });
    const history = await live.groupHistory(document);
    assert.ok(history?.status === "inspected");
    assert.equal(history[direction].enabled, false);
    assert.match(history[direction].error ?? "", error);
    await assert.rejects(live.groupStep(direction, { ...document, historyId: history.historyId }), error);
  }
  assert.equal(state.writes, 0);
  assert.equal(await liveFileDigest(archive), originalHash);
});

test("a linked Data addition checks every native ID before and after one commit", async (t) => {
  const { live, target, state } = await fixture(t);
  state.modified = false;
  state.indexedBundle = true;
  const { snapshotId } = await live.read(target);
  const result = await live.appendXml({ snapshotId, xml: linkedXml, verifyModel: true, apply: true });
  assert.equal(result.status, "applied");
  assert.equal("nativeModelVerified" in result && result.nativeModelVerified, true);
  assert.equal(state.writes, 1);
  assert.deepEqual(state.lookups, [...linkedIds, ...linkedIds]);
  assert.equal(state.groupHistoryArmed, true);
});

test("an inherited duplicate outside the XML view refuses the entire linked addition", async (t) => {
  const { live, target, state } = await fixture(t);
  state.modified = false;
  state.catalog.set("Actor:ImpactActor", "Liberty.SC2Mod");
  const { snapshotId } = await live.read(target);
  await assert.rejects(live.appendXml({ snapshotId, xml: linkedXml, verifyModel: true, apply: true }),
    /LIVE_DATA_BUNDLE_DUPLICATE_ID: Actor:ImpactActor/);
  assert.equal(state.writes, 0);
  assert.equal(state.groupHistoryArmed, false);
  assert.deepEqual(state.lookups, linkedIds);
});

test("a typed edit of two existing Data records verifies only those local IDs and groups the commit", async (t) => {
  const { archive, live, target, state } = await fixture(t);
  state.modified = false;
  state.catalog.set("Unit:Hero", path.basename(archive));
  state.catalog.set("Effect:Impact", path.basename(archive));
  state.source = initial.replace("</Catalog>", '<CEffectDamage id="Impact"><Amount value="9"/></CEffectDamage></Catalog>');
  const { snapshotId } = await live.read(target);
  const result = await live.author({
    snapshotId,
    script: "data set id=Hero path=LifeMax value=200\ndata set id=Impact path=Amount value=11",
    apply: true,
    verifyModel: true,
  });
  assert.equal(result.status, "applied");
  assert.equal("nativeModelVerified" in result && result.nativeModelVerified, true);
  assert.deepEqual(state.lookups, ["Unit:Hero", "Effect:Impact", "Unit:Hero", "Effect:Impact"]);
  assert.equal(state.writes, 1);
  assert.equal(state.groupHistoryArmed, true);
  assert.match(state.source, /LifeMax value="200"/);
  assert.match(state.source, /Amount value="11"/);
});

test("typed live Data resolves authored links through the exact current catalog and rechecks their source", async (t) => {
  const { live, target, state } = await fixture(t);
  state.modified = false;
  state.source = initial.replace("</Catalog>", '<CActorModel id="Visual"><Model value="Marine"/></CActorModel></Catalog>');
  state.catalog.set("Model:ExternalFixtureModel", "Liberty.SC2Mod");
  const script = "data set id=Visual path=Model value=ExternalFixtureModel";
  const { snapshotId } = await live.read(target);
  const result = await live.author({ snapshotId, script, apply: true });
  assert.equal(result.status, "applied");
  assert.deepEqual("catalogReferences" in result && result.catalogReferences, [
    { domain: "Model", id: "ExternalFixtureModel", source: "Liberty.SC2Mod" },
  ]);
  assert.deepEqual(state.lookups, ["Model:ExternalFixtureModel", "Model:ExternalFixtureModel"]);
  assert.match(state.source, /<Model value="ExternalFixtureModel"\/>/);
  assert.equal(state.writes, 1);
});

test("a missing localized tooltip reports its reference kind and key before any Data commit", async t => {
  const { live, target, state } = await fixture(t);
  state.modified = false;
  state.source = initial.replace("</Catalog>", '<CButton id="Start"/></Catalog>');
  const s = await live.read(target);
  const result = await live.author({ snapshotId: s.snapshotId, apply: true,
    script: "data set id=CButton:Start path=Tooltip value=Button/Tooltip/Unknown" });
  assert.equal(result.status, "preparation_failed");
  assert.match(JSON.stringify(result), /LIVE_DATA_REFERENCE_OUTSIDE_CATALOGS: String:Button\/Tooltip\/Unknown/);
  assert.deepEqual(state.lookups, []);
  assert.equal(state.writes, 0);
});

test("a missing or rebound live Data link cannot reach native Commit", async (t) => {
  const { live, target, state } = await fixture(t);
  state.modified = false;
  state.source = initial.replace("</Catalog>", '<CActorModel id="Visual"><Model value="Marine"/></CActorModel></Catalog>');
  const script = "data set id=Visual path=Model value=ExternalFixtureModel";
  const missing = await live.read(target);
  assert.equal((await live.author({ snapshotId: missing.snapshotId, script, apply: true })).status,
    "preparation_failed");
  state.catalog.set("Model:ExternalFixtureModel", "Liberty.SC2Mod");
  state.changeReferenceSourceAfterLookup = true;
  const changed = await live.read(target);
  await assert.rejects(live.author({ snapshotId: changed.snapshotId, script, apply: true }),
    /LIVE_DATA_REFERENCE_SOURCE_CHANGED: Model:ExternalFixtureModel/);
  assert.equal(state.writes, 0);
});

test("a lost catalog acquisition restores only its token before a fresh lookup", async (t) => {
  const { live, target, state } = await fixture(t);
  state.modified = false;
  state.source = initial.replace("</Catalog>", '<CActorModel id="Visual"><Model value="Marine"/></CActorModel></Catalog>');
  state.catalog.set("Model:ExternalFixtureModel", "Liberty.SC2Mod");
  state.loseCatalogPrepare = true;
  const { snapshotId } = await live.read(target);
  const script = "data set id=Visual path=Model value=ExternalFixtureModel";
  assert.equal((await live.author({ snapshotId, script })).status, "preparation_failed");
  assert.equal((await live.author({ snapshotId, script })).status, "prepared");
  assert.deepEqual(state.lookups, ["Model:ExternalFixtureModel", "Model:ExternalFixtureModel"]);
  assert.equal(state.writes, 0);
});

test("a transient bridge failure observing a completed native commit retries only the read", async (t) => {
  for (const error of ["LIVE_MEMORY_NATIVE_TIMEOUT", "LIVE_MEMORY_EXACT_DATA_WINDOW_REQUIRED"]) {
    await t.test(error, async (caseTest) => {
      const { live, target, state } = await fixture(caseTest);
      state.firstCommittedReadError = error;
      const { snapshotId } = await live.read(target);
      const result = await live.author({
        snapshotId, script: "data set id=Hero path=LifeMax value=200", apply: true,
      });
      assert.equal(result.status, "applied");
      assert.equal(state.writes, 1);
    });
  }
});

test("live field reads return exact pending declarations, indexed children and explicit misses", async t => {
  const { live, target, state } = await fixture(t);
  state.source = '<Catalog><CUnit id="Hero"><LifeMax value="104"/><AbilArray Link="A"/>' +
    '<AbilArray Link="B"/><CardLayouts index="1"><LayoutButtons Row="2"/></CardLayouts>' +
    '<Large value="' + "X".repeat(16384) + '"/></CUnit><CActorUnit id="Hero"><OnlyActor value="1"/></CActorUnit></Catalog>';
  await assert.rejects(live.read({ ...target, fields: ["AbilArray"] }), /FIELD_SELECTOR_AMBIGUOUS/);
  await assert.rejects(live.read({ ...target, fields: ["Large"] }), /LIVE_DATA_FIELD_OUTPUT_BOUND/);
  const fields = ["LifeMax", "AbilArray[#1]", "CardLayouts[1].LayoutButtons", "OnlyActor"];
  const snapshot = await live.read({ ...target, fields });
  assert.equal(snapshot.bufferModified, true);
  assert.deepEqual(snapshot.declaredFields, [
    { path: fields[0], xml: '<LifeMax value="104"/>' },
    { path: fields[1], xml: '<AbilArray Link="B"/>' },
    { path: fields[2], xml: '<LayoutButtons Row="2"/>' },
    { path: fields[3], xml: null },
  ]);
  assert.equal(live.release(snapshot.snapshotId).released, true);
  assert.equal(state.writes, 0);
});

test("live Data reuses existing recipe compiler and preserves pending manual XML in one native commit", async (t) => {
  const f = await fixture(t),
    read = await f.live.read(f.target);
  assert.equal(read.bufferModified, true);
  const result = await f.live.author({
    snapshotId: read.snapshotId,
    script: "data unit.configure id=Hero life=240",
    apply: true,
  });
  assert.equal(result.status, "applied");
  assert.equal(f.state.writes, 1);
  assert.match(f.state.source, /LifeMax value="240"/);
  assert.match(f.state.source, /UnknownManual value="kept"/);
  assert.match(f.state.source, /<\?token id="unitName" value="Hero"\?>/);
  assert.equal(await fs.readFile(f.archive, "utf8"), "original map bytes");
  assert.equal(f.state.closed, 1);
});

test("live Data validates the named catalog domain before applying the existing writer", async (t) => {
  const f = await fixture(t);
  const target = { archive: f.archive, windowId: f.target.windowId, object: "Hero", domain: "Weapon" as const };
  await assert.rejects(f.live.read(target), /LIVE_DATA_LOCAL_ANCHOR_MISSING/);
  f.state.source = '<Catalog><CWeaponLegacy id="Hero"><Range value="7"/></CWeaponLegacy></Catalog>';
  const read = await f.live.read(target);
  assert.deepEqual(read.anchor, { object: "Hero", domain: "Weapon" });
  const changed = await f.live.author({ snapshotId: read.snapshotId, script: "data set id=Hero path=Range value=11", apply: true });
  assert.equal(changed.status, "applied");
  assert.equal(f.state.writes, 1);
  assert.match(f.state.source, /Range value="11"/);
});

test("first XML View restores its cleared local selection before exporting a snapshot", async (t) => {
  const f = await fixture(t);
  Object.assign(f.state, { bootstrap: true, xmlControl: false, selected: false, modified: false });
  const result = await f.live.read(f.target);
  assert.equal(result.bufferModified, false);
  assert.equal(f.state.selectionRequests, 2);
  assert.equal(f.state.writes, 0);
  assert.equal(await fs.readFile(f.archive, "utf8"), "original map bytes");
});

test("Data read retries a missed view selection without a model write", async (t) => {
  const f = await fixture(t);
  Object.assign(f.state, { bootstrap: true, xmlControl: false, selected: false, modified: false, loseFirstSelection: true });
  const result = await f.live.read(f.target);
  assert.equal(result.bufferModified, false);
  assert.equal(f.state.selectionRequests, 3);
  assert.equal(f.state.writes, 0);
});

test("manual XML appearing during view initialization prevents automatic reselection", async (t) => {
  const f = await fixture(t);
  Object.assign(f.state, {
    bootstrap: true, xmlControl: false, selected: false, modified: false, manualAfterView: true,
  });
  await assert.rejects(f.live.read(f.target), /PRESERVE_UNSELECTED_XML_BUFFER/);
  assert.equal(f.state.selectionRequests, 1);
  assert.match(f.state.source, /<!--manual-->/);
  assert.equal(f.state.writes, 0);
});
test("preparation never commits to Editor or consumes the live snapshot", async (t) => {
  const f = await fixture(t),
    read = await f.live.read(f.target);
  const result = await f.live.author({
    snapshotId: read.snapshotId,
    script: "data unit.configure id=Hero life=240",
  });
  assert.equal(result.status, "prepared");
  assert.equal(f.state.writes, 0);
  assert.equal(f.state.source, initial);
  assert.equal(f.live.release(read.snapshotId).released, true);
});
test("manual XML edits after the snapshot refuse before native buffer replacement", async (t) => {
  const f = await fixture(t),
    read = await f.live.read(f.target);
  f.state.source = initial.replace('value="kept"', 'value="manual edit"');
  await assert.rejects(
    f.live.author({
      snapshotId: read.snapshotId,
      script: "data unit.configure id=Hero life=240",
      apply: true,
    }),
    /STALE_BUFFER/,
  );
  assert.equal(f.state.writes, 0);
  assert.match(f.state.source, /manual edit/);
});
test("changed archive and replaced process refuse before native Data writes", async (t) => {
  const f = await fixture(t),
    read = await f.live.read(f.target);
  await fs.writeFile(f.archive, "saved by another client");
  await assert.rejects(
    f.live.author({
      snapshotId: read.snapshotId,
      script: "data unit.configure id=Hero life=240",
      apply: true,
    }),
    /ARCHIVE_CHANGED/,
  );
  const next = await f.live.read(f.target);
  f.state.window.processStart = "different process";
  await assert.rejects(
    f.live.author({
      snapshotId: next.snapshotId,
      script: "data unit.configure id=Hero life=240",
      apply: true,
    }),
    /EXACT_DATA_WINDOW/,
  );
  assert.equal(f.state.writes, 0);
});
test("a lost native commit is unknown and cannot replay the consumed snapshot", async (t) => {
  const f = await fixture(t),
    read = await f.live.read(f.target);
  f.state.lost = true;
  const args = {
    snapshotId: read.snapshotId,
    script: "data unit.configure id=Hero life=240",
    apply: true,
  };
  const result = await f.live.author(args);
  assert.equal(result.status, "unknown");
  assert.equal(f.state.writes, 1);
  await assert.rejects(f.live.author(args), /SNAPSHOT_EXPIRED/);
  assert.equal(f.state.writes, 1);
});
test("additional prepared components refuse before applying a partial live Data batch", async (t) => {
  const f = await fixture(t),
    read = await f.live.read(f.target);
  f.state.extraFile = true;
  await assert.rejects(
    f.live.author({
      snapshotId: read.snapshotId,
      script: "data unit.configure id=Hero life=240",
      apply: true,
    }),
    /MULTI_COMPONENT/,
  );
  assert.equal(f.state.writes, 0);
  assert.equal(f.state.closed, 1);
});
test("Data signature retains Actor tokens, array order and meaningful content", () => {
  assert.equal(
    dataXmlSignature(initial),
    dataXmlSignature(initial.replace('id="Hero"', 'id = "Hero"')),
  );
  assert.notEqual(
    dataXmlSignature(initial),
    dataXmlSignature(initial.replace('value="Hero"?>', 'value="Other"?>')),
  );
  assert.throws(() => dataXmlSignature("<Catalog><CUnit></Catalog>"), /INVALID_CATALOG/);
});
test("native Save may serialize a uniform Actor scale as one number", () => {
  const scale = (value: string, type = "CActorModel") =>
    dataXmlSignature(`<Catalog><${type} id="Visual"><Scale value="${value}"/></${type}></Catalog>`);
  assert.equal(scale("1.25,1.25,1.25"), scale("1.250000"));
  assert.notEqual(scale("1.25,1.25,1.26"), scale("1.250000"));
  assert.notEqual(scale("1.25,1.25,1.25", "CModel"), scale("1.250000", "CModel"));
});
test("native Save may omit zero indices from a single-slot Unit command card", () => {
  const layout = '<CardLayouts index="0"><LayoutButtons index="0" Face="Strike" Type="AbilCmd" AbilCmd="Strike,Execute" Row="0" Column="0"/></CardLayouts>';
  const xml = (card: string) => '<Catalog><CUnit id="Hero">' + card + '</CUnit></Catalog>';
  const saved = layout.replaceAll(' index="0"', "");
  const fingerprint = (card: string) => dataXmlSignature(xml(card), { implicitCommandCardIndex: true });

  assert.notEqual(dataXmlSignature(xml(layout)), dataXmlSignature(xml(saved)));
  assert.equal(fingerprint(layout), fingerprint(saved));
  assert.notEqual(fingerprint(layout), fingerprint(saved.replace('Face="Strike"', 'Face="Other"')));
  assert.notEqual(fingerprint(layout.replace('LayoutButtons index="0"', 'LayoutButtons index="1"')), fingerprint(saved));
  const multipleLayouts = layout + '<CardLayouts index="1"/>';
  assert.notEqual(fingerprint(multipleLayouts), fingerprint(multipleLayouts.replace(' index="0"', "")));
  const multipleButtons = layout.replace("</CardLayouts>", '<LayoutButtons index="1"/></CardLayouts>');
  assert.notEqual(fingerprint(multipleButtons), fingerprint(multipleButtons.replace(' index="0"', "")));
});
test("native catalog regrouping is equivalent without reordering fields or repeated entries", () => {
  const a =
    '<Catalog><CUnit id="A"><Flags value="1"/><Flags value="2"/></CUnit><CEffectDamage id="B"/></Catalog>';
  const reordered =
    '<Catalog><CEffectDamage id="B"/><CUnit id="A"><Flags value="1"/><Flags value="2"/></CUnit></Catalog>';
  assert.equal(dataXmlSignature(a), dataXmlSignature(reordered));
  assert.notEqual(
    dataXmlSignature(a),
    dataXmlSignature(
      a.replace('<Flags value="1"/><Flags value="2"/>', '<Flags value="2"/><Flags value="1"/>'),
    ),
  );
  const duplicate =
    '<Catalog><CUnit id="A"><LifeMax value="1"/></CUnit><CUnit id="A"><LifeMax value="2"/></CUnit></Catalog>';
  assert.notEqual(
    dataXmlSignature(duplicate),
    dataXmlSignature(duplicate.replace('value="1"', 'value="3"')),
  );
});

test("local catalog discovery preserves pending input and binds continuation to the live view and filter", async t => {
  const { archive, live, state, target } = await fixture(t);
  const request = { archive, windowId: target.windowId, domain: "Unit" as const };
  state.bootstrap = true;
  const first = await live.list({ ...request, limit: 1 });
  assert.equal(first.total, 2);
  assert.deepEqual(first.items, [{ id: "Hero", type: "CUnit", domain: "Unit" }]);
  assert.equal(first.nextOffset, 1);
  const next = await live.list({ ...request, offset: 1, expectedRevision: first.catalogRevision });
  assert.deepEqual(next.items, [{ id: "HeroActor", type: "CActorUnit", domain: "Actor" }]);
  assert.equal(next.nextOffset, null);
  await assert.rejects(live.list({ ...request, offset: 1 }), /Continuation/);
  await assert.rejects(live.list({ ...request, text: "actor", expectedRevision: first.catalogRevision }), /REVISION_CHANGED/);
  state.source = state.source.replace("</Catalog>", '<CUnit default="1" parent="TemplateUnit"/></Catalog>');
  await assert.rejects(live.list({ ...request, offset: 1, expectedRevision: first.catalogRevision }), /REVISION_CHANGED/);
  assert.deepEqual((await live.list({ ...request, text: "tEmPlAtE" })).items,
    [{ id: null, type: "CUnit", domain: "Unit", parent: "TemplateUnit" }]);
  state.manualCatalogInput = true;
  const before = state.source;
  await assert.rejects(live.list({ ...request, domain: "Effect" }), /UNCOMMITTED_USER_BUFFER/);
  assert.equal(state.source, before);
  assert.equal(state.domain, "Unit");
  assert.equal(state.writes, 0);
});

test("inline catalog reads still observe manual edits, even if the native fingerprint repeats", async (t) => {
  const {live, state, target} = await fixture(t);
  state.inline = true;
  const first = await live.read(target);
  const same = await live.read(target);
  assert.equal(first.fingerprint, same.fingerprint);
  state.source = initial.replace('value="100"', 'value="107"');
  const next = await live.read(target);
  assert.notEqual(next.fingerprint, same.fingerprint);
  assert.ok(state.inlineReads >= 3);
  assert.equal(state.writes, 0);
  assert.equal(next.bufferModified, true);
  state.source = "<Catalog/>";
  await assert.rejects(live.read(target), /LIVE_DATA_LOCAL_ANCHOR_MISSING/);
});
