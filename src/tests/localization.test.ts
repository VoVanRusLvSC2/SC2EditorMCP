import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { archiveBackendAvailable, extractArchive, packArchive } from "../archive/archiveAdapter.js";
import { Workspace } from "../core/workspace.js";
import { refreshRuntime } from "../core/runtimeCache.js";
import { inspectLocalization, translateMap } from "../modules/localization/tools.js";
import { translationSchema } from "../modules/localization/tables.js";
import type { TranslationRequest } from "../modules/localization/runtime.js";

const src = "enUS.SC2Data/LocalizedData/GameStrings.txt",
  dest = src.replace("enUS", "ruRU");
const manifest = "ComponentList.SC2Components";
const xml =
  '<Components>\r\n  <DataComponent Type="text" Locale="enUS">GameText</DataComponent>\r\n</Components>\r\n';
const source =
  '\uFEFFDocInfo/Name=My title\r\n// Preserve comment\r\nLabel= <c val="FF8899">Armor</c><n/>{0} %s ##ID## <d ref="Unit,Probe,LifeMax"/>\r\nButton/Hotkey/A=A\r\nUnknown=One<n/>Two\r\n';
async function temp(t: TestContext) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "SC2 localization "));
  t.after(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
}
async function fixture(t: TestContext) {
  const ws = new Workspace(await temp(t));
  async function write(file: string, text: string) {
    const target = ws.resolveUserPath(file);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, text);
  }
  const read = (file: string) => fs.readFile(ws.resolveUserPath(file), "utf8");
  await write(src, source);
  await write(manifest, xml);
  await write(src.replace("GameStrings", "GameHotkeys"), "Hotkey/A=A");
  return { ws, read, write };
}
function request(other: Record<string, unknown> = {}) {
  return translationSchema.parse({ sourceLocale: "enUS", targetLocale: "ruRU", ...other });
}
const engine = async (input: TranslationRequest) => ({
  runtime: { version: "test", channel: "release" as const, updated: false },
  rows: input.items.map(({ text }) =>
    text === "Two" ? { via: "unresolved" } : { via: "glossary", value: "Translated " + text },
  ),
});

test("preview, stage and save a grouped locale without sending metadata or markup", async (t) => {
  const { ws, read } = await fixture(t);
  const check = async (input: TranslationRequest) => {
    assert.deepEqual(
      input.items.map((item) => item.text),
      ["Armor", "One", "Two"],
    );
    assert.equal(input.provider, "glossary");
    return engine(input);
  };
  const report = await translateMap(ws, request(), check);
  assert.equal(report.translated, 1);
  assert.equal(report.copied, 2);
  assert.equal(report.unresolved, 1);
  assert.deepEqual(report.missing, [{ table: "GameStrings", key: "Unknown" }]);
  assert.deepEqual(ws.draftFiles(), []);
  assert.equal(await read(manifest), xml);
  assert.equal((await translateMap(ws, request({ dryRun: false }), check)).staged, true);
  assert.equal((await ws.readRaw(dest)).exists, false);
  assert.deepEqual(ws.draftFiles().sort(), [manifest, dest]);
  await ws.save(dest);
  assert.equal(await read(dest), source.replace("Armor", "Translated Armor").split("Unknown=")[0]);
  assert.equal(await read(src), source);
  assert.match(await read(manifest), /Locale="ruRU"/);
  assert.equal((await inspectLocalization(ws)).locales?.length, 2);
  const page = await inspectLocalization(ws, {
    page: { locale: "enUS", table: "GameStrings", offset: 1, limit: 1 },
  });
  assert.equal(page.items?.[0].key, "Label");
  assert.equal(page.nextOffset, 2);
  assert.equal((await ws.readRaw(dest.replace("GameStrings", "GameHotkeys"))).exists, false);
  assert.deepEqual((await translateMap(ws, request(), engine)).files, []);
});

test("only overwrite selected editable translations and keep target comments and title", async (t) => {
  const { ws, read, write } = await fixture(t);
  const existing = "\uFEFFDocInfo/Name=Existing\n// note\nLabel=Custom\nOther=Local\n";
  await write(dest, existing);
  const options = { keys: ["DocInfo/Name", "Label"], dryRun: false, stage: false };
  assert.equal((await translateMap(ws, request(options), engine)).saved, false);
  assert.equal(await read(dest), existing);
  await translateMap(ws, request({ ...options, overwrite: true }), engine);
  assert.match(await read(dest), /Existing\n\/\/ note\nLabel=<c val="FF8899">Translated Armor/);
  assert.match(await read(dest), /Other=Local\n$/);
  assert.equal(await read(src), source);
});

test("custom overrides work offline, reject lost markers and never change publication names", async (t) => {
  const { ws, read } = await fixture(t);
  const custom = (key: string, value: string) =>
    translateMap(
      ws,
      request({
        keys: [key],
        overrides: [{ table: "GameStrings", key, value }],
        dryRun: false,
        stage: false,
      }),
      async () => {
        throw Error("unexpected call");
      },
    );
  await assert.rejects(custom("DocInfo/Name", "Changed"), /protected/);
  await assert.rejects(custom("Unknown", "A B"), /markup/);
  await assert.rejects(custom("Unknown", "A<n/>B\nOther=Bad"), /line structure/);
  assert.equal(await read(manifest), xml);
  await custom("Unknown", "A<n/>B");
  assert.equal(await read(dest), "\uFEFF// Preserve comment\r\nUnknown=A<n/>B\r\n");
});

test("reject ambiguous inputs, stale source reads, broken responses and invalid component lists", async (t) => {
  const { ws, read, write } = await fixture(t);
  assert.throws(() => request({ provider: "UNKNOWN" }));
  assert.throws(() => request({ targetLocale: "../deDE" }));
  await assert.rejects(translateMap(ws, request({ targetLocale: "enUS" }), engine), /different/);
  await assert.rejects(
    translateMap(ws, request({ archive: "../escape.SC2Map" }), engine),
    /escapes/,
  );
  const args = request({ dryRun: false, stage: false });
  await assert.rejects(
    translateMap(ws, args, async (input) => ({ ...(await engine(input)), rows: [] })),
    /count/,
  );
  await assert.rejects(
    translateMap(ws, args, async (input) => {
      await write(src, source + "Label=Changed\n");
      return engine(input);
    }),
    /STALE|changed/i,
  );
  await assert.rejects(translateMap(ws, args, engine), /Duplicate/);
  await write(src, source);
  await write(manifest, "<Components>");
  await assert.rejects(translateMap(ws, args, engine), /Invalid/);
  assert.equal((await ws.readRaw(dest)).exists, false);
  assert.equal(await read(manifest), "<Components>");
});

test(
  "packed maps are reopened as new copies and preserve unrelated resources",
  { skip: !archiveBackendAvailable() },
  async (t) => {
    const { ws, write } = await fixture(t);
    const project = new Workspace(await temp(t));
    const file = "Example.SC2Map",
      packed = project.resolveUserPath(file);
    await write("Unrelated", "kept");
    await packArchive(ws.root, packed);
    const before = await fs.readFile(packed);
    const report = await translateMap(project, request({ archive: file }), engine);
    assert.equal(report.saved, false);
    assert.deepEqual(await fs.readdir(project.root), [file]);
    const result = await translateMap(project, request({ archive: file, dryRun: false }), engine);
    assert.ok("output" in result && result.output && result.reopened);
    assert.deepEqual(await fs.readFile(packed), before);
    const dir = path.join(project.root, "read");
    await extractArchive(project.resolveUserPath(result.output), dir);
    assert.equal(await fs.readFile(path.join(dir, src), "utf8"), source);
    assert.match(await fs.readFile(path.join(dir, dest), "utf8"), /Translated Armor/);
    assert.equal(await fs.readFile(path.join(dir, "Unrelated"), "utf8"), "kept");
  },
);

test("a localizer JAR uses its own main cache with hash verification and offline fallback", async (t) => {
  const home = await temp(t);
  let downloads = 0;
  let offline = false;
  const refresh = () =>
    refreshRuntime(
      home,
      "main",
      false,
      { name: "Localizer", filename: "localizer.jar" },
      async () => {
        if (offline) throw Error("offline");
        return { version: "sha" };
      },
      async (_, dir) => {
        downloads++;
        const app = path.join(dir, "app");
        await fs.mkdir(app);
        await fs.writeFile(path.join(app, "localizer.jar"), "test");
        return app;
      },
      async () => createHash("sha256").update("test").digest("hex"),
    );
  const first = await refresh();
  assert.equal((await refresh()).updated, false);
  assert.equal(downloads, 1);
  const state = path.join(home, "main.json");
  await fs.writeFile(
    state,
    JSON.stringify({ ...JSON.parse(await fs.readFile(state, "utf8")), checked: 0 }),
  );
  offline = true;
  assert.match((await refresh()).warning ?? "", /offline/);
  await fs.writeFile(first.probe, "tampered");
  await assert.rejects(refresh(), /offline/);
  offline = false;
  assert.notEqual((await refresh()).probe, first.probe);
  assert.equal(downloads, 2);
});
