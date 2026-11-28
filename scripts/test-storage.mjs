import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { URL } from "node:url";

let configuredRoot = process.env.SC2_MCP_TEST_ROOT;
if (configuredRoot === undefined) {
  try {
    configuredRoot = (
      await fs.readFile(new URL("../.sc2mcp-test-root", import.meta.url), "utf8")
    ).trim();
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

export let testRoot;
if (configuredRoot !== undefined) {
  if (
    !path.isAbsolute(configuredRoot) ||
    path.normalize(configuredRoot) === path.parse(configuredRoot).root
  ) {
    throw new Error("SC2MCP test storage requires an absolute directory below a volume root");
  }
  await fs.mkdir(configuredRoot, { recursive: true });
  testRoot = await fs.realpath(configuredRoot);
  const scratch = path.join(testRoot, "scratch");
  await fs.mkdir(scratch, { recursive: true });
  process.env.TEMP = scratch;
  process.env.TMP = scratch;
  process.env.TMPDIR = scratch;
}
