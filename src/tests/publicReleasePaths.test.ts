import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import test, { type TestContext } from "node:test";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { m3 } from "./support/triangleModel.js";

async function session(t: TestContext) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "sc2-public-"));
  const root = path.join(temp, "map"),
    checkout = path.join(temp, "recovery");
  const client = new Client({ name: "public-release-probe", version: "1" });
  t.after(async () => {
    try {
      await client.close();
    } finally {
      await fs.rm(temp, { recursive: true, force: true, maxRetries: 3 });
    }
  });
  await fs.mkdir(root);
  await fs.mkdir(checkout);
  const env = {
    ...process.env,
    SC2_UI_ROOT: root,
    SC2_MCP_PROFILE: "all",
    SC2_MCP_MODULES: "",
    SC2_TRIGGER_RECOVERY_ROOT: checkout,
    SC2_GAME_ALLOW_LAUNCH: "0",
    SC2_CASC_ROOT: path.join(temp, "no-game"),
  } as Record<string, string>;
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [path.resolve("dist/index.js")],
      env,
      stderr: "pipe",
    }),
  );
  async function call(name: string, args: Record<string, unknown> = {}, error?: RegExp) {
    const reply = await client.callTool({ name, arguments: args });
    const text = reply.content[0]?.type === "text" ? reply.content[0].text : "";
    if (error) {
      assert.match(text, error);
      return text;
    }
    assert.ok(!reply.isError, name + " " + text.slice(0, 320));
    return JSON.parse(text);
  }
  async function both(name: string, args: Record<string, unknown> = {}) {
    const result = await call(name, args);
    const batch = await call("modkit.batch", { steps: [{ id: "check", tool: name, args }] });
    assert.equal(batch.ok, true, JSON.stringify(batch).slice(0, 400));
    return result;
  }
  return { root, checkout, call, both };
}

test(
  "recovery requires tracked sources, checks the candidate and detects changing libraries",
  { timeout: 90000 },
  async (t) => {
    const { root, checkout, call, both } = await session(t);
    const git = (...args: string[]) =>
      execFileSync("git", args, { cwd: checkout, windowsHide: true, encoding: "utf8" }).trim();
    git("init", "--quiet");
    const commit = () =>
      git(
        "-c",
        "user.name=Fixture",
        "-c",
        "user.email=fixture@example.invalid",
        "-c",
        "commit.gpgsign=false",
        "commit",
        "-qm",
        "fixture",
      );
    await fs.writeFile(
      path.join(checkout, "package.json"),
      JSON.stringify({ name: "sc2-galaxy-trigger-recovery", version: "1" }),
    );
    git("add", "package.json");
    commit();
    const entry = path.join(checkout, "trigger-recovery.mjs");
    await fs.writeFile(
      entry,
      [
        'import fs from "node:fs/promises";import path from "node:path";import {createHash} from "node:crypto";',
        'const input=process.argv[3],out=process.argv[process.argv.indexOf("--out")+1];',
        'const dir=path.join(out,"candidates","recovered");await fs.mkdir(dir,{recursive:true});',
        'const bytes=await fs.readFile(input);const file=path.join(dir,"copy.SC2Map");await fs.writeFile(file,bytes);',
        "const candidate=path.relative(path.dirname(input),file);",
        'if(process.argv.includes("--library"))await fs.appendFile(process.argv[process.argv.indexOf("--library")+1],"updated");',
        'const candidateSha256=createHash("sha256").update(bytes).digest("hex");',
        'const report={status:"GENERATED",variants:[{status:"test",candidate,candidateSha256,staticEquivalent:true}]};',
        'await fs.writeFile(path.join(dir,"RESULT.json"),JSON.stringify(report));',
      ].join("\n"),
    );
    assert.match((await call("recovery.status")).reason, /NOT_TRACKED/);
    git("add", "trigger-recovery.mjs");
    commit();
    const revision = git("rev-parse", "HEAD");
    assert.equal((await both("recovery.status")).revision, revision);
    const args = { map: "Test.SC2Map", expectedRevision: revision, benchmark: false };
    await fs.writeFile(path.join(root, args.map), "test input");
    await call(
      "recovery.build",
      { ...args, expectedRevision: "a".repeat(40) },
      /REVISION_MISMATCH/,
    );
    const result = await both("recovery.build", args);
    assert.equal(result.status, "static_match");
    assert.equal(result.sourceSha256, result.candidateSha256);
    assert.equal(result.gameLaunched, false);
    await fs.writeFile(path.join(root, "test.SC2Lib"), "before");
    assert.equal(
      (await call("recovery.build", { ...args, libraries: ["test.SC2Lib"] })).status,
      "stale_input",
    );
    const failed = JSON.parse(await call("modkit.batch", {
      steps: [
        { id: "recover", tool: "recovery.build", args: { ...args, libraries: ["test.SC2Lib"] } },
        { id: "after", tool: "recovery.status", args: {} },
      ],
    }, /stale_input/));
    assert.equal(failed.ok, false);
    assert.equal(failed.failed, "recover");
    assert.equal(failed.completed, 0);
    assert.equal(failed.steps.length, 1);
    await fs.appendFile(entry, "\n// change");
    assert.equal((await call("recovery.status")).available, false);
    assert.equal(await fs.readFile(path.join(root, args.map), "utf8"), "test input");
  },
);

function voice() {
  const b = Buffer.alloc(8044);
  b.write("RIFF");
  b.writeUInt32LE(b.length - 8, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24);
  b.writeUInt32LE(8000, 28);
  b.writeUInt16LE(1, 32);
  b.writeUInt16LE(8, 34);
  b.write("data", 36);
  b.writeUInt32LE(8000, 40);
  b.fill(128, 44);
  return b;
}

test(
  "stdio and batch plan and stage localized dialogue with a synthetic portrait and explicit face fallback",
  { timeout: 90000 },
  async (t) => {
    const { root, both, call } = await session(t);
    const data = path.join(root, "Base.SC2Data/GameData");
    await fs.mkdir(data, { recursive: true });
    await fs.writeFile(
      path.join(data, "Dialogue.xml"),
      '<Catalog><CCharacter id="Lead"><Actor value="A"/></CCharacter><CActorUnit id="A"><Portrait value="Face"/></CActorUnit>' +
        '<CModel id="Face"><Model value="face.m3"/></CModel>' +
        '<CConversation id="D"><Lines><Id value="One"/><SpeakerCharacter value="Lead"/><Sound value="Speech"/><Text value="Lines/One"/></Lines></CConversation>' +
        '<CSound id="Speech"><AssetArray index="0" File="voice.wav"/></CSound></Catalog>',
    );
    await fs.writeFile(path.join(root, "voice.wav"), voice());
    await fs.writeFile(path.join(root, "face.m3"), m3());
    const entry = { conversation: "D", line: "One" };
    const file = "Base.SC2Data/Cutscenes/Radio.SC2Cutscene";
    for (const [locale, text] of [
      ["ruRU", "Сигнал"],
      ["enUS", "Signal"],
    ]) {
      const folder = path.join(root, locale + ".SC2Data/LocalizedData");
      await fs.mkdir(folder, { recursive: true });
      await fs.writeFile(path.join(folder, "ConversationStrings.txt"), "Lines/One=" + text);
      const options = { locale, allowSilentFace: true };
      const args = { ...options, lines: [entry, entry], gapMs: 250 };
      const shot = await both("dialogue.inspect", { ...options, entry });
      assert.equal(shot.shots[0].face, false);
      assert.equal(shot.shots[0].subtitle, text);
      const planned = await both("dialogue.plan", args);
      assert.equal(planned.duration, 2250);
      assert.equal((await both("dialogue.validate", args)).passed, true);
      const command = { ...args, file, expectedRevision: planned.revision };
      assert.equal((await both("dialogue.compose", command)).accepted, true);
      await call("dialogue.compose", { ...command, gapMs: 300 }, /REVISION_CHANGED/);
      if (locale === "enUS")
        assert.equal((await call("dialogue.compose", { ...command, dryRun: false })).staged, true);
    }
    await assert.rejects(fs.stat(path.join(root, file)), /ENOENT/);
  },
);
