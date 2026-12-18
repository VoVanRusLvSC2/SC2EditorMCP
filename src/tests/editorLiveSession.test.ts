import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import test from "node:test";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { createProject } from "../app/project.js";
import { Workspace } from "../core/workspace.js";
import { LiveWorkspace } from "../modules/live/workspace.js";

test(
  "editor-live retains its real SDK index before and after a mixed batch",
  { timeout: 90000 },
  async (t) => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "live-profile-"));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const client = new Client({ name: "offline-live-contract", version: "1" });
    const env = Object.fromEntries(
      Object.entries(process.env).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    );
    Object.assign(env, {
      SC2_MCP_EAGER: "0",
      SC2_UI_ROOT: root,
      SC2_GAME_ALLOW_LAUNCH: "0",
      SC2_MCP_PROFILE: "editor-live",
      SC2_MCP_MODULES: "",
    });
    try {
      await client.connect(
        new StdioClientTransport({
          command: process.execPath,
          args: [path.resolve("dist/index.js")],
          env,
          stderr: "pipe",
        }),
      );
      const expected = JSON.parse(
        await fs.readFile(new URL("../app/editor-live-index.json", import.meta.url), "utf8"),
      );
      const before = (await client.listTools()).tools;
      assert.deepEqual(before, expected);
      assert.ok(before.some((t) => t.name === "live.data.read"));
      assert.ok(!before.some((t) => t.name === "live.connect"));
      const invoke = async (name: string, input: Record<string, unknown>) => {
        const reply = await client.callTool({ name, arguments: input });
        const raw = (reply.content as Array<{ text?: string }>)[0]?.text ?? "";
        assert.ok(!reply.isError, raw.slice(0, 200));
        return JSON.parse(raw);
      };
      const first = await invoke("live.capabilities", {});
      assert.equal(first.module, "editor-live");
      const release = {
        id: "release",
        tool: "live.data.release",
        args: { snapshotId: "6f87ff62-9ffe-40d0-b69f-177609157f57" },
        select: ["released"],
      };
      const history = { id: "history", tool: "project.history", args: { mode: "draft" } };
      const result = await invoke("modkit.batch", { steps: [release, history] });
      assert.equal(result.ok, true);
      assert.equal(result.completed, 2);
      assert.equal(result.steps[0].result.released, true);
      assert.deepEqual(await invoke("live.capabilities", {}), first);
      assert.deepEqual((await client.listTools()).tools, before);
    } finally {
      await client.close();
    }
  },
);

test("extended project borrows one live session and rejects a different workspace", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "live-borrow-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const workspace = new Workspace(root),
    live = new LiveWorkspace(workspace);
  let closed = false;
  const close = live.close.bind(live);
  live.close = () => {
    closed = true;
    return close();
  };
  try {
    await assert.rejects(
      createProject(root, { workspace: new Workspace(root), externalLive: live }),
      /LIVE_PROJECT_WORKSPACE_MISMATCH/,
    );
    const p = await createProject(root, { workspace, externalLive: live });
    try {
      assert.equal(p.live, live);
      assert.equal(p.live.current, live.current);
      assert.equal(p.workspace, workspace);
    } finally {
      await p.close();
    }
    assert.equal(closed, false);
  } finally {
    await live.close();
  }
});
