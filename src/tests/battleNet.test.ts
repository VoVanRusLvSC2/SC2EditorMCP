import test from "node:test";
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { BattleNetLogin } from "../integrations/modkit/battleNet.js";
import { modkitHome, readModkitReceipt } from "../integrations/modkit/runtime.js";

async function fixture(t: test.TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "sc2-account-test-"));
  t.after(() => fs.rm(root, { force: true, recursive: true }));
  return root;
}

test(
  "Battle.net MCP status, strict input, batch restrictions and missing runtime",
  { timeout: 90000 },
  async (t) => {
    const root = await fixture(t);
    const client = new Client({ name: "account-test", version: "1" });
    t.after(() => client.close());
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [path.resolve("dist/index.js")],
        stderr: "pipe",
        env: {
          SC2_UI_ROOT: root,
          SC2_MCP_PROFILE: "workflow",
          SC2_GAME_ALLOW_LAUNCH: "0",
          SC2_MODKIT_BATTLENET_CONFIG: "",
        },
      }),
    );
    const name = "modkit.battlenet";
    const invoke = async (tool: string, args: Record<string, unknown>) => {
      const result = await client.callTool({ name: tool, arguments: args });
      const text = (result.content as Array<{ text: string }>)[0].text;
      assert.doesNotMatch(text, /PRIVATE_SENTINEL/);
      return { error: !!result.isError, text };
    };
    const batch = (args: Record<string, unknown>) =>
      invoke("modkit.batch", { steps: [{ tool: name, id: "check", args }] });
    const summary = JSON.parse((await batch({ action: "status" })).text);
    assert.equal(summary.steps[0].result.reason, "desktop_helper_not_configured");
    assert.equal(summary.steps[0].result.authenticated, false);
    assert.match((await batch({ action: "login", region: "eu" })).text, /REQUIRES_DIRECT_CALL/);
    assert.equal((await invoke("modkit.enable_tools", { names: [name] })).error, false);
    const tool = (await client.listTools()).tools.find((t) => t.name === name);
    assert.deepEqual(Object.keys(tool?.inputSchema.properties ?? {}).sort(), [
      "action",
      "autoLogin",
      "region",
    ]);
    for (const field of ["email", "password", "otp", "ticket", "url", "researchDirectory"]) {
      assert.equal(
        (await invoke(name, { action: "login", region: "eu", [field]: "PRIVATE_SENTINEL" })).error,
        true,
      );
    }
    assert.equal((await invoke(name, { action: "login", region: "eu" })).error, true);
    assert.equal(JSON.parse((await invoke(name, {})).text).state, "unavailable");
  },
);

test(
  "worker only signals a verified session and closes it on disconnect",
  { timeout: 30000 },
  async (t) => {
    const root = await fixture(t);
    const backend = path.join(root, "mock.mjs");
    await fs.writeFile(
      backend,
      [
        'import {writeFile} from "node:fs/promises";',
        'export function createDesktopLoginBackend(){return {supportedRegions:["eu","us","kr"], async login({region}){',
        'if(region==="kr") throw Error("PRIVATE_SENTINEL");',
        'return {region: "eu", accountId:"PRIVATE_SENTINEL", profileId:"PRIVATE_SENTINEL",webTicket:"PRIVATE_SENTINEL",',
        'close:()=>writeFile(new URL("./closed-"+region, import.meta.url),"closed")};}}}',
      ].join("\n"),
    );
    for (const region of ["eu", "us", "kr"]) {
      const worker = fork(path.resolve("scripts/modkit/battlenet-worker.mjs"), [], {
        execArgv: [],
        stdio: ["ignore", "ignore", "ignore", "ipc"],
      });
      t.after(() => {
        if (worker.exitCode === null) worker.kill();
      });
      const messages: unknown[] = [];
      worker.on("message", (m) => {
        messages.push(m);
        worker.disconnect();
      });
      const done = once(worker, "exit");
      worker.send({ backend, options: {}, region });
      assert.equal((await done)[0], 0);
      assert.deepEqual(messages, region === "eu" ? ["authenticated"] : []);
      if (region !== "kr")
        assert.equal(await fs.readFile(path.join(root, "closed-" + region), "utf8"), "closed");
    }
  },
);

test("unverified local configuration never starts login or discloses paths", async (t) => {
  const root = await fixture(t);
  const login = new BattleNetLogin(async () => {
    throw Error("PRIVATE_SENTINEL");
  });
  const previous = process.env.SC2_MODKIT_BATTLENET_CONFIG;
  process.env.SC2_MODKIT_BATTLENET_CONFIG = path.join(root, "PRIVATE_SENTINEL.json");
  try {
    await fs.writeFile(process.env.SC2_MODKIT_BATTLENET_CONFIG, "{}");
    const result = await login.run({ action: "login", region: "kr" });
    assert.equal(result.ok, false);
    assert.equal(result.state, "unavailable");
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE_SENTINEL/);
    await login.close();
    assert.equal((await login.run({ action: "login", region: "eu" })).reason, "workspace_closed");
  } finally {
    if (previous === undefined) delete process.env.SC2_MODKIT_BATTLENET_CONFIG;
    else process.env.SC2_MODKIT_BATTLENET_CONFIG = previous;
  }
});

// Explicit local contract test with the installed Blizzard JS backend and a synthetic, offline desktop.
if (process.env.SC2_TEST_MODKIT_DESKTOP === "1")
  test(
    "pinned desktop session lifecycle without Blizzard access",
    { timeout: 90000 },
    async (t) => {
      const root = await fixture(t);
      const runtimeRoot = modkitHome();
      const receipt = await readModkitReceipt(
        runtimeRoot,
        undefined,
        !(await fs.stat(path.join(runtimeRoot, "sc2-mcp-runtime.json")).catch(() => false)),
      );
      assert.equal(receipt.state, "ready");
      const makeProvider = () =>
        new BattleNetLogin(
          async () => ({
            runtimeRoot,
            terrainAvailable: true,
            restartRequired: false,
          }),
          root,
          path.join(root, "test-profile"),
        );
      let provider = makeProvider();
      const config = path.join(root, "config.json");
      const old = process.env.SC2_MODKIT_BATTLENET_CONFIG;
      process.env.SC2_MODKIT_BATTLENET_CONFIG = config;
      t.after(async () => {
        await provider.close();
        if (old === undefined) delete process.env.SC2_MODKIT_BATTLENET_CONFIG;
        else process.env.SC2_MODKIT_BATTLENET_CONFIG = old;
      });
      const sha = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
      const file = path.join(root, "content_login.cjs");
      const script = [
        "const region=process.argv[2];",
        'if(process.argv[5]) require("node:fs").appendFileSync(require("node:path").join(process.argv[5],"test-visits"),region);',
        'const socket=require("node:net").connect(process.argv[4],()=>{',
        ' if(process.env.MODKIT_WEB_TICKET || region==="us") return;',
        ' socket.write("MODKIT_SOURCE:"+JSON.stringify({type:"ready",region,accountId:"fake",profileId:"fake",accountName:"PRIVATE_SENTINEL",profileName:"PRIVATE_SENTINEL"})+"\\n");',
        ' if(region==="kr") setTimeout(()=>socket.end(),500);',
        '});socket.on("data",()=>socket.end());',
      ].join("\n");
      await fs.writeFile(file, script);
      await fs.writeFile(path.join(root, "content_worker.py"), "");
      const node = sha(await fs.readFile(process.execPath));
      const { battleNetDesktop } = JSON.parse(
        await fs.readFile(path.resolve("scripts/modkit/pins.json"), "utf8"),
      );
      const supportFiles: Record<string, string> = {};
      for (const module of battleNetDesktop.supportFiles) {
        await fs.mkdir(path.dirname(path.join(root, module)), { recursive: true });
        await fs.writeFile(path.join(root, module), "");
        supportFiles[module] = sha("");
      }
      await fs.writeFile(
        config,
        JSON.stringify({
          researchDirectory: root,
          supportFiles,
          electronExecutable: process.execPath,
          pythonExecutable: process.execPath,
          sha256: {
            electron: node,
            python: node,
            "content_login.cjs": sha(script),
            "content_worker.py": sha(""),
          },
        }),
      );
      const status = () => provider.run({ action: "status" });
      async function expectState(state: string) {
        for (let i = 0; i < 200; i++) {
          const result = await status();
          assert.doesNotMatch(JSON.stringify(result), /PRIVATE_SENTINEL/);
          if (result.state === state) return;
          if (result.state === "failed") break;
          await delay(80);
        }
        assert.equal((await status()).state, state);
      }
      const login = (region: "eu" | "us" | "kr") => provider.run({ action: "login", region });
      assert.equal((await status()).state, "signed_out");
      assert.equal((await login("eu")).state, "waiting_for_user");
      assert.equal((await login("us")).reason, "disconnect_first");
      await expectState("authenticated");
      assert.equal((await provider.run({ action: "cancel" })).reason, "use_logout");
      assert.equal((await provider.run({ action: "logout" })).state, "signed_out");
      await login("us");
      assert.equal((await provider.run({ action: "cancel" })).state, "signed_out");
      await login("kr");
      await expectState("expired");
      await provider.run({ action: "login", region: "eu", autoLogin: true });
      await expectState("authenticated");
      assert.equal((await status()).autoLogin, true);
      const second = makeProvider();
      try {
        assert.equal((await second.run({ action: "logout" })).reason, "profile_busy");
        assert.equal((await second.run({ action: "login", region: "eu" })).reason, "profile_busy");
      } finally {
        await second.close();
      }
      await provider.close();
      provider = makeProvider();
      await provider.resume();
      await expectState("authenticated");
      const profiles = path.join(root, "test-profile", "profiles");
      const dir = path.join(profiles, (await fs.readdir(profiles))[0]);
      const visits = path.join(dir, "battlenet-login", "account", "test-visits");
      assert.equal(await fs.readFile(visits, "utf8"), "eueu");
      assert.equal(await fs.readFile(path.join(dir, "region"), "utf8"), "eu");
      assert.equal((await provider.run({ action: "logout" })).autoLogin, false);
      await assert.rejects(fs.stat(visits), { code: "ENOENT" });
      await provider.resume();
      await expectState("signed_out");
      await provider.run({ action: "login", region: "us", autoLogin: true });
      await provider.run({ action: "cancel" });
      await provider.resume();
      await expectState("signed_out");
      const schema = path.join(root, "bsn", "native-metadata.bin");
      await fs.unlink(schema);
      const incomplete = await login("eu");
      assert.deepEqual("missing" in incomplete && incomplete.missing, ["bsn/native-metadata.bin"]);
      await fs.writeFile(schema, "");
      const policy = path.join(root, "native_auth_policy.cjs");
      await fs.unlink(policy);
      const missing = await login("eu");
      assert.equal(missing.reason, "missing_desktop_components");
      assert.deepEqual("missing" in missing && missing.missing, ["native_auth_policy.cjs"]);
      await fs.writeFile(policy, "bad");
      assert.equal((await login("eu")).reason, "component_mismatch");
      await fs.writeFile(policy, "");
      await fs.appendFile(file, "// changed");
      assert.equal((await login("eu")).reason, "component_mismatch");
    },
  );
