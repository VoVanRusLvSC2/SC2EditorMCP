import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { TestContext } from "node:test";

export async function sdkGameSource(t: TestContext, root: string) {
  const configured = process.env.SC2_CASC_ROOT;
  if (
    process.env.SC2_MCP_PUBLIC_OFFLINE === "1" &&
    process.env.SC2_MCP_REQUIRE_ALL !== "1" &&
    !configured
  ) {
    const install = await fs.mkdtemp(path.join(root, "synthetic-casc-"));
    await fs.writeFile(
      path.join(install, ".build.info"),
      "Active!DEC:1|Build Key!HEX:16|Version!STRING:0\n1|11111111111111111111111111111111|5.0.17.98310\n",
    );
    t.diagnostic(
      "Synthetic CASC catalog, real SDK and archive round trip. Native game reads excluded.",
    );
    return { install, preload: fileURLToPath(new URL("./offlineCasc.js", import.meta.url)) };
  }
  const install = configured ?? "C:/Program Files (x86)/StarCraft II";
  try {
    await fs.access(path.join(install, ".build.info"));
  } catch (error) {
    if (configured || process.env.SC2_MCP_REQUIRE_ALL === "1") throw error;
    t.skip("Installed SC2 is unavailable");
    return;
  }
  return { install, preload: undefined };
}
