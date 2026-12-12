import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { Workspace } from "../core/workspace.js";
import { newestRelease, refresh } from "../modules/optimizer/runtime.js";
import {
  mergeDuplicates,
  mergeDuplicatesSchema,
  mergeProject,
  mergeProjectSchema,
} from "../modules/optimizer/merge.js";

async function folder(t: TestContext) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "SC2 optimizer test "));
  t.after(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
}
const file = "Base.SC2Data/GameData/UnitData.xml";
const donor = ".sc2mcp-import/Other.SC2Map";
async function fixture(t: TestContext) {
  const ws = new Workspace(await folder(t));
  async function write(name: string, text: string) {
    const f = ws.resolveUserPath(name);
    await fs.mkdir(path.dirname(f), { recursive: true });
    await fs.writeFile(f, text);
  }
  const read = (name: string) => fs.readFile(ws.resolveUserPath(name), "utf8");
  return { write, read, ws };
}

test("automatic selection includes a newer prerelease and requires a GitHub digest", () => {
  const entry = (tag: string, date: string) => ({
    draft: false,
    published_at: date,
    tag_name: tag,
    assets: [
      {
        name: "SC2DataHelper-" + tag + "-win64.zip",
        browser_download_url:
          "https://github.com/VoVanRusLvSC2/StarCraft-II-Data-Helper/releases/download/" +
          tag +
          "/SC2DataHelper-" +
          tag +
          "-win64.zip",
        size: 1024,
        digest: "sha256:" + "a".repeat(64),
      },
    ],
  });
  const first = entry("v2.1.0", "2025-01-01"),
    last = entry("v4.0.0-beta.4", "2026-12-12");
  assert.equal(newestRelease([first, last]).version, last.tag_name);
  last.assets[0].digest = "fallback";
  assert.throws(() => newestRelease([last]), /Unverified/);
  last.assets[0].digest = first.assets[0].digest;
  last.assets[0].browser_download_url = "https://example.org/package.zip";
  assert.throws(() => newestRelease([last]), /Unverified/);
});
test("updates are cached, tested before activation and preserve a working build on error", async (t) => {
  const dir = await folder(t);
  let queries = 0,
    broken = false;
  const resolve = async () => ({ version: "v" + ++queries });
  const exe = "SC2DataCollectionProbe.exe";
  const install = async (info: { version: string }, temp: string) => {
    const app = path.join(temp, "app");
    await fs.mkdir(app);
    await fs.writeFile(path.join(app, exe), info.version);
    return app;
  };
  const verify = async (app: string) => {
    if (broken) throw Error("self test failed");
    return createHash("sha256")
      .update(await fs.readFile(path.join(app, exe)))
      .digest("hex");
  };
  const check = (force = false) => refresh(dir, "release", force, resolve, install, verify);
  const a = await check();
  assert.equal(a.updated, true);
  assert.equal((await check()).version, "v1");
  assert.equal(queries, 1);
  const manifest = path.join(dir, "release.json");
  const expired = JSON.parse(await fs.readFile(manifest, "utf8"));
  expired.checked = 0;
  await fs.writeFile(manifest, JSON.stringify(expired));
  broken = true;
  const fallback = await check();
  assert.equal(fallback.probe, a.probe);
  assert.match(fallback.warning ?? "", /self test failed/);
  assert.deepEqual(JSON.parse(await fs.readFile(manifest, "utf8")), expired);
  await assert.rejects(check(true), /self test failed/);
  await fs.writeFile(a.probe, "tampered");
  await assert.rejects(check(), /self test failed/);
  broken = false;
  const current = await check();
  assert.notEqual(current.probe, a.probe);
  assert.equal(current.version, "v5");
});
test("project import defaults to preview and stages changes without editing the donor", async (t) => {
  const { ws, write, read } = await fixture(t);
  const original = '<Catalog><CUnit id="Existing"/></Catalog>';
  const input =
    '<Catalog><CUnit id="Existing"/><CUnit id="Visitor"><LifeMax value="120"/></CUnit></Catalog>';
  await write(file, original);
  await write(donor + "/" + file, input);
  const args = mergeProjectSchema.parse({ source: donor });
  const p = await mergeProject(ws, args);
  assert.deepEqual(p.identical, ["Unit,Existing"]);
  assert.deepEqual(p.added, ["Unit,Visitor"]);
  assert.equal(await read(file), original);
  assert.equal((await mergeProject(ws, { ...args, dryRun: false })).staged, true);
  assert.equal(await read(file), original);
  await ws.save(file);
  assert.match(await read(file), /Visitor/);
  assert.equal(await read(donor + "/" + file), input);
  assert.deepEqual((await mergeProject(ws, args)).added, []);
});
test("a conflicting identity blocks the entire import, including otherwise new records", async (t) => {
  const { ws, write, read } = await fixture(t);
  const original = '<Catalog><CUnit id="Hero"/></Catalog>';
  await write(file, original);
  await write(
    donor + "/" + file,
    '<Catalog><CUnit id="Hero" parent="Other"/><CUnit id="Spare"/></Catalog>',
  );
  const args = mergeProjectSchema.parse({ source: donor });
  assert.deepEqual((await mergeProject(ws, args)).conflicts, ["Unit,Hero"]);
  await assert.rejects(mergeProject(ws, { ...args, dryRun: false, stage: false }), /Merge blocked/);
  assert.equal(await read(file), original);
  await assert.rejects(mergeProject(ws, { ...args, source: "../elsewhere" }), /escapes/);
  await assert.rejects(mergeProject(ws, { ...args, source: "." }), /different project/);
});
test("explicit catalog inclusion ignores inactive records and respects collection dependencies", async (t) => {
  const { ws, write, read } = await fixture(t);
  await write(file, "<Catalog/>");
  await write(
    donor + "/" + file,
    '<Catalog><CUnit id="Fresh"/><CDataCollectionUnit id="Bundle"><DataRecord Entry="Unit,Fresh"/></CDataCollectionUnit></Catalog>',
  );
  await write(
    donor + "/Base.SC2Data/GameData.xml",
    '<Includes><Catalog path="GameData/UnitData.xml"/></Includes>',
  );
  await write(
    donor + "/Base.SC2Data/GameData/Unused.xml",
    '<Catalog><CUnit id="Inactive"/></Catalog>',
  );
  const args = mergeProjectSchema.parse({ source: donor });
  assert.deepEqual(
    (await mergeProject(ws, { ...args, objects: ["DataCollection,Bundle"] })).missing,
    ["Unit,Fresh"],
  );
  const saved = await mergeProject(ws, { ...args, dryRun: false, stage: false });
  assert.equal(saved.saved, true);
  assert.match(await read(file), /Fresh/);
  assert.doesNotMatch(await read(file), /Inactive/);
  assert.match(await read("Base.SC2Data/GameData/DataCollectionData.xml"), /Unit,Fresh/);
});
test("duplicates require explicit selection, preserve collection members and redirect typed references", async (t) => {
  const { ws, write, read } = await fixture(t);
  const original =
    '<Catalog><CUnit id="Keep"/><CUnit id="Twin"/><CUnit id="Protected"/><CUnit id="Child" parent="Twin"/><CDataCollectionUnit id="Bundle"><DataRecord Entry="Unit,Protected"/></CDataCollectionUnit></Catalog>';
  await write(file, original);
  const empty = mergeDuplicatesSchema.parse({});
  const review = await mergeDuplicates(ws, empty);
  assert.deepEqual("candidates" in review && review.candidates, [["Unit,Keep", "Unit,Twin"]]);
  await assert.rejects(mergeDuplicates(ws, { ...empty, dryRun: false }), /Select keep/);
  const args = mergeDuplicatesSchema.parse({ keep: "Unit,Keep", remove: ["Unit,Twin"] });
  await assert.rejects(mergeDuplicates(ws, { ...args, remove: ["Unit,Protected"] }), /protected/);
  await assert.rejects(mergeDuplicates(ws, { ...args, remove: ["Unit,Child"] }), /Different/);
  const p = await mergeDuplicates(ws, args);
  assert.equal("redirected" in p && p.redirected, 1);
  assert.equal(await read(file), original);
  const applied = await mergeDuplicates(ws, { ...args, dryRun: false, stage: false });
  assert.equal(applied.saved, true);
  assert.match(await read(file), /parent="Keep"/);
  assert.doesNotMatch(await read(file), /Twin/);
  assert.match(await read(file), /Unit,Protected/);
});
test("unknown consumers are never silently changed or orphaned", async (t) => {
  const { ws, write, read } = await fixture(t);
  const original =
    '<Catalog><CUnit id="Keep"/><CUnit id="Twin"/><CActor id="Other" token="Twin"/></Catalog>';
  await write(file, original);
  await assert.rejects(
    mergeDuplicates(
      ws,
      mergeDuplicatesSchema.parse({ keep: "Unit,Keep", remove: ["Unit,Twin"], dryRun: false }),
    ),
    /Unresolved/,
  );
  assert.equal(await read(file), original);
  assert.equal(ws.draftFiles().length, 0);
});

test("a main build without runtime schemas is replaced even if the upstream commit did not change", async (t) => {
  const dir = await folder(t);
  let downloads = 0;
  const version = "a".repeat(40);
  const check = () =>
    refresh(
      dir,
      "main",
      false,
      async () => ({ version }),
      async (_info, temp) => {
        downloads++;
        const app = path.join(temp, "app");
        await fs.mkdir(path.join(app, "resources"), { recursive: true });
        await fs.writeFile(path.join(app, "SC2DataCollectionProbe.exe"), "mock executable");
        await fs.writeFile(path.join(app, "resources", "catalogsData.xsd"), "mock catalog");
        return app;
      },
      async (app) =>
        createHash("sha256")
          .update(await fs.readFile(path.join(app, "SC2DataCollectionProbe.exe")))
          .digest("hex"),
    );
  const first = await check();
  assert.equal((await check()).updated, false);
  await fs.unlink(path.join(path.dirname(first.probe), "resources", "catalogsData.xsd"));
  const fixed = await check();
  assert.equal(fixed.updated, true);
  assert.notEqual(fixed.probe, first.probe);
  assert.equal(downloads, 2);
});
