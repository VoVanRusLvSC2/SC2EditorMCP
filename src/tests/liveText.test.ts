import { archiveBackendAvailable, packArchive } from "../archive/archiveAdapter.js";
import { liveDigest } from "../modules/editorLive/identity.js";
import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import * as z from "zod/v4";
import { Workspace } from "../core/workspace.js";
import { LiveText, textCreateSchema, textLocaleSchema, textRemoveSchema, textSetSchema, textStyleCreateSchema, textStyleSchema } from "../modules/editorLive/text.js";
import { PendingText } from "../modules/editorLive/pendingText.js";
import {
  parseNativeLocale,
  parseArchivedGameStrings,
  nativeLocaleEntriesSignature,
  nativeLocaleSignature,
  localeComponents,
  encodeNativeLocale,
} from "../modules/editorLive/nativeLocale.js";
import { NativeMemoryTimeout, type MemoryDesktop } from "../modules/editorLive/memoryDesktop.js";
import type { LiveRuntimeFactory } from "../modules/editorLive/runtime.js";
import { TextWorkspace } from "../modules/text/workspace.js";
import { TextSchemaRegistry } from "../modules/text/schemaRegistry.js";
import { registerTextTools } from "../modules/text/tools.js";
import { compileAuthorScript } from "../app/authoringScript.js";
import { runMcpBatch, type BatchTool } from "../app/mcpBatch.js";
import type { McpServer } from "@modelcontextprotocol/server";

test("native Add Text preserves its suffix and literal value and requires explicit stage", () => {
  const command = 'live text.create archive=Current.SC2Map windowId=42 locale=ruRU ' +
    'name=Mission/Arrival value="  Конвой прибыл  " expectedSha256=' + "a".repeat(64);
  assert.throws(() => compileAuthorScript(command, "plan"), /LIVE_REQUIRES_STAGE/);
  const [step] = compileAuthorScript(command, "stage");
  assert.equal(step.tool, "live.text.create");
  const input = textCreateSchema.parse(step.args);
  assert.equal(input.name, "Mission/Arrival");
  assert.equal(input.value, "  Конвой прибыл  ");
  assert.throws(() => textCreateSchema.parse({ ...input, name: "DOCSTR_Mission/Arrival" }));
  assert.throws(() => textCreateSchema.parse({ ...input, value: "first\nsecond" }));
});

test("compact Font Styles reads can plan and changes require an explicit stage", () => {
  const command = "live text.style archive=Current.SC2Map windowId=42 id=ConvoyAlert";
  assert.equal(compileAuthorScript(command, "plan")[0].tool, "live.text.style");
  const change = command + " change.property=height change.value=30";
  assert.throws(() => compileAuthorScript(change, "plan"), /LIVE_REQUIRES_STAGE/);
  assert.deepEqual({ ...compileAuthorScript(change, "stage")[0].args.change as object }, { property: "height", value: 30 });
});

test("native Remove Text requires an exact document key and an explicit stage", () => {
  const command = "live text.remove archive=Current.SC2Map windowId=42 locale=enUS " +
    "key=DOCSTR_Mission/Arrival expectedSha256=" + "a".repeat(64);
  assert.throws(() => compileAuthorScript(command, "plan"), /LIVE_REQUIRES_STAGE/);
  const [step] = compileAuthorScript(command, "stage");
  assert.equal(step.tool, "live.text.remove");
  const input = textRemoveSchema.parse(step.args);
  assert.equal(input.key, "DOCSTR_Mission/Arrival");
  assert.throws(() => textRemoveSchema.parse({ ...input, key: "DocInfo/Name" }));
  assert.throws(() => textRemoveSchema.parse({ ...input, key: "DOCSTR_Mission/*" }));
});

test("active locale inspection can plan while native selection requires an explicit stage and previous locale", () => {
  const command = "live text.locale archive=Current.SC2Map windowId=42";
  assert.equal(compileAuthorScript(command, "plan")[0].tool, "live.text.locale");
  const select = command + " select.locale=ruRU select.expectedActive=enUS";
  assert.throws(() => compileAuthorScript(select, "plan"), /LIVE_REQUIRES_STAGE/);
  const [step] = compileAuthorScript(select, "stage");
  assert.deepEqual(textLocaleSchema.parse(step.args).select, { locale: "ruRU", expectedActive: "enUS" });
  assert.throws(() => textLocaleSchema.parse({ ...step.args, select: { locale: "ruRU" } }));
});

test("native Text Entry set preserves literal whitespace and demands an explicit stage", () => {
  const command = 'live text.set archive=Current.SC2Map windowId=42 locale=ruRU ' +
    'key=DOCSTR_Mission/Arrival value="  Конвой прибыл = да  " expectedSha256=' + "a".repeat(64);
  assert.throws(() => compileAuthorScript(command, "plan"), /LIVE_REQUIRES_STAGE/);
  const [step] = compileAuthorScript(command, "stage");
  assert.equal(step.tool, "live.text.set");
  assert.equal(textSetSchema.parse(step.args).value, "  Конвой прибыл = да  ");
  assert.throws(() => textSetSchema.parse({ ...step.args, value: "first\nsecond" }));
});

test("native localization codec retains literal spaces, markup, locale tables and entry-order equivalence", () => {
  const source =
    "[LocalizedData/GameStrings.txt]Mission/Name=  Keep = this <n/>\r\n[LocalizedData/TriggerStrings.txt]Trigger/Name/X=Init\r\n";
  const encoded = encodeNativeLocale(localeComponents(source, "ruRU"), "ruRU");
  assert.equal(encoded, source);
  assert.equal(parseNativeLocale(source)[0].value, "  Keep = this <n/>");
  assert.equal(
    nativeLocaleSignature(source),
    nativeLocaleSignature(source.trimEnd().split("\r\n").reverse().join("\n")),
  );
  assert.throws(() => parseNativeLocale("[../GameStrings.txt]A=x"), /FORMAT/);
  assert.throws(
    () => parseNativeLocale(source + "[LocalizedData/GameStrings.txt]Mission/Name=another\n"),
    /DUPLICATE/,
  );
  assert.throws(() => parseNativeLocale("[LocalizedData/GameStrings.txt]A=\0"), /BOUND/);
});

test("archived GameStrings verification preserves values and tolerates save ordering and BOM", () => {
  const before = parseArchivedGameStrings("\uFEFF# comment\r\nDOCSTR_Mission/A=  Alpha  \r\nDOCSTR_Mission/B=Бета\r\n");
  const reordered = parseArchivedGameStrings("DOCSTR_Mission/B=Бета\nDOCSTR_Mission/A=  Alpha  \n");
  assert.equal(nativeLocaleEntriesSignature(reordered), nativeLocaleEntriesSignature(before));
  assert.notEqual(nativeLocaleEntriesSignature(before), nativeLocaleEntriesSignature(
    parseArchivedGameStrings("DOCSTR_Mission/A=Alpha\nDOCSTR_Mission/B=Бета\n"),
  ));
  assert.throws(() => parseArchivedGameStrings("DOCSTR_Mission/A=x\nDOCSTR_Mission/A=y"), /DUPLICATE/);
});
test("compact Text scopes locale/table safely and permits verification without a mutation stage", () => {
  const steps = compileAuthorScript(
    "text set table=TriggerStrings key=Trigger/Name/X value=Init",
    "save",
    undefined,
    undefined,
    { textLocale: "ruRU" },
  );
  assert.equal(steps[0].tool, "text.apply");
  assert.deepEqual(steps[0].args.stringFiles, {
    ruRU: "ruRU.SC2Data/LocalizedData/TriggerStrings.txt",
  });
  assert.throws(
    () => compileAuthorScript("text set table=../Wrong key=X value=Init", "save"),
    /TEXT_SET_ARGS/,
  );
  const verify = compileAuthorScript(
    "live text.verify archive=Current.SC2Map windowId=3934182 locale=ruRU pendingId=11111111-1111-4111-8111-111111111111",
    "plan",
  );
  assert.equal(verify[0].tool, "live.text.verify");
  assert.equal(verify[0].args.windowId, "3934182");
  assert.throws(
    () =>
      compileAuthorScript(
        "live text.author snapshotId=11111111-1111-4111-8111-111111111111 script=change",
        "plan",
      ),
    /REQUIRES_STAGE/,
  );
});
async function fixture(t: test.TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "sc2-live-text-")),
    archive = path.join(root, "Current.SC2Map");
  await fs.writeFile(archive, "original archive bytes");
  const w = {
    windowId: "72",
    processId: 999992,
    processStart: "456",
    title: `Text - [${archive}*] - StarCraft II Editor`,
    enabled: true,
    acceptsFiles: true,
  };
  const state = {
    source:
      "[LocalizedData/GameStrings.txt]Mission/Name=Before\r\n[LocalizedData/GameStrings.txt]Manual=  keep spaces\r\n[LocalizedData/TriggerStrings.txt]Trigger/Name/ID=Init\r\n",
    entryWrites: 0,
    imports: 0,
    cancellations: 0,
    unavailableLocale: "",
    activeLocale: "enUS",
    localeSelections: 0,
    loseLocaleAcknowledgement: false,
    menuRebuilding: false,
    buffered: "",
    lose: false,
    extra: false,
  };
  let dialog = "",
    mode = "",
    id = "",
    locale = "enUS";
  const transfers = new Set<string>();
  const transfer = (name: string) =>
    path.join(os.tmpdir(), "SC2EditorToolkit-live-components", name);
  const desktop: MemoryDesktop = {
    windows: async () => [w],
    command: async (_w, op, args = {}) => {
      if (op === 50 && args.field === "text_remove_prepare")
        return { status: "ready", guard: "1", value: "Before" };
      if (op === 69 && args.field === "text_value_set") {
        state.entryWrites++;
        return { status: "submitted" };
      }
      if (op === 50 && args.field === "text_value_observe")
        return { status: "pending", waitingFor: "undo_action" };
      if (op === 50 && args.field === "text_create_prepare") return { status: "ready", guard: "1" };
      if (op === 69 && args.field === "text_create") {
        w.title = w.title.replace("]", "*]");
        state.buffered = state.source + "[LocalizedData/GameStrings.txt]DOCSTR_" + args.unit + "=" + args.payload + "\r\n";
        return { status: "created", id: "DOCSTR_" + args.unit };
      }
      if (op === 50 && args.field === "trigger_locale_menu") {
        if (state.menuRebuilding) {
          state.menuRebuilding = false;
          throw Error("LIVE_TRIGGER_LOCALE_MENU_UNAVAILABLE");
        }
        return { active: state.activeLocale, registered: ["enUS", "ruRU"] };
      }
      if (op === 50 && args.field === "text_locale_select") {
        assert.equal(args.expected, state.activeLocale);
        state.localeSelections++;
        state.activeLocale = args.value!;
        if (state.loseLocaleAcknowledgement) {
          state.menuRebuilding = true;
          throw new NativeMemoryTimeout(op, args.field, 1);
        }
        return { status: "submitted" };
      }
      if (op === 51) {
        if (dialog) throw Error("LIVE_COMPONENT_DIALOG_BUSY");
        id = args.unit!;
        mode = args.field!;
        if (mode === "locale.import") {
          transfers.add(transfer(id + ".txt"));
          transfers.add(transfer(`${id}_${locale}.txt`));
        }
        dialog = mode === "locale.export" ? "Export Localized Text" : "Import Localized Text";
        return { status: "pending" };
      }
      if (op === 52)
        return {
          title: dialog,
          fingerprint: "fresh",
          initial: "fresh",
          manualInput: false,
          controls:
            dialog === "Choose File"
              ? [{ id: 1, type: "Button", text: mode === "locale.export" ? "&Save" : "&Open" }]
              : [
                  { id: -1, type: "Static", text: id + ".txt" },
                  {
                    id: 14,
                    type: "SysTreeView32",
                    text: "",
                    tree: {
                      truncated: false,
                      items: [{ text: `Language <${locale}>`, stateImage: 2 }],
                    },
                  },
                  {
                    id: 15,
                    type: "Button",
                    text: "Include Text Which Only Displays In Editor",
                    checked: 1,
                  },
                ],
        };
      if (op === 59) {
        if (args.field === state.unavailableLocale) throw Error("LIVE_LOCALE_OPTIONS_INVALID");
        locale = args.field!;
        return { optionsSet: true };
      }
      if (op === 57) {
        dialog = "Choose File";
        return { browseRequested: true };
      }
      if (op === 53) {
        dialog = mode === "locale.export" ? "Export Localized Text" : "Import Localized Text";
        return { submitted: true };
      }
      if (op === 58) {
        if (mode === "locale.import") {
          state.imports++;
          const file = transfer(id + ".txt");
          transfers.add(file);
          state.buffered = await fs.readFile(file, "utf8");
          if (state.lose) throw Error("lost native import acknowledgement");
        } else {
          const file = transfer(`${id}_${locale}.txt`);
          await fs.mkdir(path.dirname(file), { recursive: true });
          await fs.writeFile(file, state.source, { flag: "wx" });
          transfers.add(file);
        }
        dialog = "";
        return { submitted: true };
      }
      if (op === 54) {
        assert.equal(args.expected, "fresh");
        dialog = "";
        state.cancellations++;
        return { cancelRequested: true };
      }
      throw Error("Unexpected native operation " + op);
    },
  };
  const factory: LiveRuntimeFactory = async (directory) => {
    const workspace = new Workspace(directory),
      text = new TextWorkspace(workspace, await TextSchemaRegistry.load()),
      tools = new Map<string, BatchTool>();
    const server = {
      registerTool(name: string, config: { inputSchema: z.ZodType }, invoke: BatchTool["invoke"]) {
        tools.set(name, { schema: config.inputSchema, invoke });
      },
    } as unknown as McpServer;
    registerTextTools(server, { workspace: text });
    tools.set("modkit.save", {
      schema: z.object({ file: z.string() }),
      invoke: async (args) =>
        workspace.save(z.object({ file: z.string() }).parse(args).file, { backup: false }),
    });
    return {
      workspace,
      call: async () => {
        throw Error("unused");
      },
      export: async () => {
        throw Error("Map export prohibited");
      },
      close: async () => {},
      authorText: async (script, locale) => {
        const steps = compileAuthorScript(script, "save", tools, undefined, { textLocale: locale });
        const result = await runMcpBatch(steps, tools, {});
        if (state.extra)
          await fs.writeFile(
            path.join(directory, "FontStyles.SC2Style"),
            "unapplied extra component",
          );
        return result;
      },
    };
  };
  const live = new LiveText(
      new Workspace(root),
      () => factory,
      desktop,
      () => false,
      async () => {},
    ),
    target = { archive, windowId: w.windowId, locale: "enUS", keys: ["Mission/Name"] };
  t.after(async () => {
    await live.close();
    const journal = new PendingText(),
      pending = await journal.read(w, archive);
    if (pending) await journal.release(w, archive, pending.id);
    for (const file of transfers) await fs.rm(file, { force: true });
    await fs.rm(root, { recursive: true, force: true });
  });
  return {
    live,
    state,
    target,
    archive,
    fork: () =>
      new LiveText(
        new Workspace(root),
        () => factory,
        desktop,
        () => false,
        async () => {},
      ),
    save: async () => {
      state.source = state.buffered;
      w.title = w.title.replace("*]", "]");
      await fs.writeFile(archive, "native saved bytes");
    },
  };
}
test("locale selection observes a started native command through a transient menu rebuild without submitting twice", async t => {
  const f = await fixture(t);
  const target = { archive: f.archive, windowId: f.target.windowId };
  const select = { locale: "ruRU", expectedActive: "enUS" };
  const before = await f.live.locale(target);
  assert.ok("active" in before);
  assert.equal(before.active, "enUS");
  await assert.rejects(f.live.locale({ ...target, select }), /CLEAN_DOCUMENT_REQUIRED/);
  await f.save();
  f.state.loseLocaleAcknowledgement = true;
  const result = await f.live.locale({ ...target, select });
  assert.equal(result.status, "selected");
  assert.ok("active" in result);
  assert.equal(result.active, "ruRU");
  assert.equal(result.mapMutation, false);
  await assert.rejects(f.live.locale({ ...target, select }), /ACTIVE_CHANGED/);
  assert.equal(f.state.localeSelections, 1);
});

test("current Text author uses existing typed writer, preserves other tables/manual spaces and leaves archive unsaved", async (t) => {
  const f = await fixture(t),
    s = await f.live.read(f.target);
  assert.equal(s.values[0].value, "Before");
  const result = await f.live.author({
    snapshotId: s.snapshotId,
    script: `text set key=Mission/Name value="After <n/>"
text set table=TriggerStrings key=Trigger/Name/ID value=Initialize`,
    apply: true,
  });
  assert.equal(result.status, "import_submitted");
  assert.equal(f.state.imports, 1);
  assert.match(f.state.buffered, /Manual= {2}keep spaces/);
  assert.match(f.state.buffered, /Trigger\/Name\/ID=Initialize/);
  assert.equal(await fs.readFile(f.archive, "utf8"), "original archive bytes");
  await assert.rejects(f.live.read(f.target), /PENDING_SAVE_OR_VERIFY/);
  const peer = f.fork();
  t.after(() => peer.close());
  await assert.rejects(peer.read(f.target), /PENDING_SAVE_OR_VERIFY/);
  assert.ok("pendingId" in result);
  const pendingId = String(result.pendingId),
    verify = { archive: f.archive, windowId: f.target.windowId, locale: "enUS", pendingId };
  assert.equal((await peer.verify(verify)).status, "pending_save");
  await f.save();
  assert.equal((await peer.verify(verify)).status, "verified");
  const fresh = await peer.read(f.target);
  assert.equal(fresh.values[0].value, "After <n/>");
  assert.equal(f.state.imports, 1);
});
test("manual Text changes invalidate the snapshot before native import", async (t) => {
  const f = await fixture(t),
    s = await f.live.read(f.target);
  f.state.source = f.state.source.replace("Before", "Manual edit");
  await assert.rejects(
    f.live.author({
      snapshotId: s.snapshotId,
      script: "text set key=Mission/Name value=After",
      apply: true,
    }),
    /STALE_COMPONENT/,
  );
  assert.equal(f.state.imports, 0);
});
test("post-save manual conflicts remain a failed verification without replaying import", async (t) => {
  const f = await fixture(t),
    s = await f.live.read(f.target),
    a = await f.live.author({
      snapshotId: s.snapshotId,
      script: "text set key=Mission/Name value=After",
      apply: true,
    });
  assert.ok("pendingId" in a);
  await f.save();
  f.state.source = f.state.source.replace("=After", "=Human");
  const checked = await f.live.verify({
    archive: f.archive,
    windowId: f.target.windowId,
    locale: "enUS",
    pendingId: a.pendingId,
  });
  assert.equal(checked.status, "verification_failed");
  assert.equal(f.state.imports, 1);
  const current = await f.live.read(f.target);
  assert.equal(current.values[0].value, "Human");
});
test("uncertain Text import consumes its snapshot and never replays", async (t) => {
  const f = await fixture(t),
    s = await f.live.read(f.target);
  f.state.lose = true;
  const result = await f.live.author({
    snapshotId: s.snapshotId,
    script: "text set key=Mission/Name value=After",
    apply: true,
  });
  assert.equal(result.status, "unknown");
  assert.equal(f.state.imports, 1);
  await assert.rejects(
    f.live.author({
      snapshotId: s.snapshotId,
      script: "text set key=Mission/Name value=After",
      apply: true,
    }),
    /EXPIRED/,
  );
  assert.equal(f.state.imports, 1);
});
test("unsupported linked files and locale changes refuse before native import", async (t) => {
  const f = await fixture(t),
    s = await f.live.read(f.target);
  f.state.extra = true;
  await assert.rejects(
    f.live.author({
      snapshotId: s.snapshotId,
      script: "text set key=Mission/Name value=After",
      apply: true,
    }),
    /MULTI_COMPONENT/,
  );
  assert.equal(f.state.imports, 0);
  f.state.extra = false;
  await assert.rejects(
    f.live.author({
      snapshotId: s.snapshotId,
      script: "text set key=Mission/Name value=After locale=ruRU",
      apply: true,
    }),
    /LOCALE_SCOPE_MISMATCH/,
  );
  assert.equal(f.state.imports, 0);
});

test("a rejected locale choice closes its unchanged export dialog", async (t) => {
  const f = await fixture(t);
  f.state.unavailableLocale = "ruRU";
  await assert.rejects(f.live.read({ ...f.target, locale: "ruRU" }), /LIVE_LOCALE_OPTIONS_INVALID/);
  assert.equal(f.state.cancellations, 1);
  assert.equal(f.state.imports, 0);
  const current = await f.live.read(f.target);
  assert.equal(current.values[0].value, "Before");
});

test("font style creation requires stage and preserves the exact style and template IDs", () => {
  const command = 'live text.style_create archive=Current.SC2Map windowId=42 id=001 template=002 expectedSha256=' + "a".repeat(64);
  assert.throws(() => compileAuthorScript(command, "plan"), /LIVE_REQUIRES_STAGE/);
  const [step] = compileAuthorScript(command, "stage");
  assert.deepEqual(textStyleCreateSchema.parse(step.args), {
    archive: "Current.SC2Map", windowId: "42", id: "001", template: "002", expectedSha256: "a".repeat(64),
  });
});

test("font style color changes require RGB strings and retain numeric field input", () => {
  const target = { archive: "Preview.SC2Map", windowId: "42", id: "Briefing" };
  const guards = { expectedSha256: "a".repeat(64), expectedStyleHash: "123" };
  const color = { ...guards, property: "textColorEnd", value: "3c91e5" };
  assert.deepEqual(textStyleSchema.parse({ ...target, change: color }).change, color);
  assert.equal(textStyleSchema.safeParse({ ...target, change: { ...color, value: 123456 } }).success, false);
  assert.equal(textStyleSchema.safeParse({ ...target, change: { ...color, value: "#3C91E5" } }).success, false);
  const height = { ...guards, property: "height", value: 24 };
  assert.deepEqual(textStyleSchema.parse({ ...target, change: height }).change, height);
});

test("font style layout preserves native choices and requires boolean flags", () => {
  const target = { archive: "Preview.SC2Map", windowId: "42", id: "Briefing" };
  const guards = { expectedSha256: "a".repeat(64), expectedStyleHash: "123" };
  const font = { ...guards, property: "font", value: "UI\\Fonts\\Eurostile-Reg.otf" };
  assert.deepEqual(textStyleSchema.parse({ ...target, change: font }).change, font);
  const italic = { ...guards, property: "italic", value: false };
  assert.deepEqual(textStyleSchema.parse({ ...target, change: italic }).change, italic);
  assert.equal(textStyleSchema.safeParse({ ...target, change: { ...italic, value: "false" } }).success, false);
});

for (const loss of ["none", "active", "other"] as const) {
  test("new text checks saved archive against fresh export, loss: " + loss, {
    skip: !archiveBackendAvailable(),
  }, async t => {
    const f = await fixture(t);
    const root = path.dirname(f.archive);
    const pack = async (version: string, active: boolean, other: boolean) => {
      const dir = path.join(root, version);
      const packed = dir + ".SC2Map";
      await fs.mkdir(dir);
      await fs.writeFile(path.join(dir, "ComponentList.SC2Components"), "<Components/>");
      for (const locale of other ? ["enUS", "ruRU"] : ["enUS"]) {
        const folder = path.join(dir, locale + ".SC2Data", "LocalizedData");
        await fs.mkdir(folder, { recursive: true });
        const text = locale === "ruRU" ? "Other=Keep" :
          "Mission/Name=Before\r\nManual=  keep spaces\r\n" + (active ? "DOCSTR_Alert=Ready" : "");
        await fs.writeFile(path.join(folder, "GameStrings.txt"), text);
      }
      await fs.writeFile(path.join(dir, "Version.txt"), version);
      await packArchive(dir, packed);
      await fs.copyFile(packed, f.archive);
    };
    f.state.buffered = f.state.source;
    await f.save();
    await pack("before", false, true);
    const { archive, windowId, locale } = f.target;
    const created = await f.live.create({
      archive, windowId, locale, expectedSha256: liveDigest(await fs.readFile(archive)), name: "Alert", value: "Ready",
    });
    assert.equal(created.status, "create_submitted");
    assert.ok("pendingId" in created && created.pendingId);
    await f.save();
    await pack("after", loss !== "active", loss !== "other");
    const result = await f.live.verify({ archive, windowId, locale, pendingId: created.pendingId });
    assert.equal(result.nativeTextVerified, true);
    assert.equal(result.status, loss === "none" ? "verified" : "verification_failed");
  });
}

test("unconfirmed Text history preserves pending verification and blocks replay", {
  skip: !archiveBackendAvailable(),
}, async t => {
  const f = await fixture(t);
  const { archive, windowId, locale } = f.target;
  const dir = path.join(path.dirname(f.archive), "before");
  const folder = path.join(dir, "enUS.SC2Data", "LocalizedData");
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(path.join(dir, "ComponentList.SC2Components"), "<Components/>");
  await fs.writeFile(path.join(folder, "GameStrings.txt"), "DOCSTR_Alert=Before");
  f.state.buffered = "[LocalizedData/GameStrings.txt]DOCSTR_Alert=Before\r\n";
  await f.save();
  await packArchive(dir, dir + ".SC2Map");
  await fs.copyFile(dir + ".SC2Map", archive);
  const args = { archive, windowId, locale, expectedSha256: liveDigest(await fs.readFile(archive)),
    key: "DOCSTR_Alert", value: "After" };
  const result = await f.live.set(args);
  assert.ok("waitingFor" in result && result.waitingFor === "undo_action");
  assert.equal(result.status, "unknown");
  assert.equal(result.safeToRetry, false);
  assert.ok(result.pendingId);
  await assert.rejects(f.live.set(args), /LIVE_TEXT_PENDING_SAVE_OR_VERIFY/);
  assert.equal(f.state.entryWrites, 1);
});
