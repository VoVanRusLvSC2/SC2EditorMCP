import { execFileSync } from "node:child_process";
import { log } from "node:console";
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath, URL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
// Last revision before these development inputs were removed from the source distribution.
const revision = "e4a6ff8873b2c5292a28e1575c876f10fed74e98";
const inputs = [
  "src/tests/fixtures/Core_IdleButton.SC2Layout",
  "src/tests/fixtures/URLButton.SC2Layout",
  "src/tests/fixtures/ai-observed-documents.json",
  "src/tests/fixtures/cutscene",
  "src/tests/fixtures/lighting-native",
  "src/tests/fixtures/map-native",
  "src/tests/fixtures/mcp-hardening",
  "src/tests/fixtures/terrain-native",
  "src/tests/fixtures/terrain-visibility",
  "src/tests/fixtures/water-native",
  "examples/UI",
  "examples/TransactionDemo.SC2Layout",
  "examples/TransactionRequest.json",
  "examples/cutscene/full_example",
  "examples/text",
  "generated/camera-property-matrix.json",
  "generated/cutscene-object-types.json",
  "generated/cutscene-property-matrix.json",
  "generated/cutscene-tangent-modes.json",
  "generated/editor-build.json",
  "generated/rich-text-schema.json",
];
const git = (args) => execFileSync("git", args, { cwd: root, maxBuffer: 16 * 1024 * 1024 });
try {
  git(["cat-file", "-e", revision + "^{commit}"]);
} catch (cause) {
  throw new Error(
    "The fixture revision is missing. In a shallow clone, run git fetch --unshallow and retry.",
    { cause },
  );
}
const files = git(["ls-tree", "-r", "--name-only", "-z", revision, "--", ...inputs])
  .toString("utf8")
  .split("\0")
  .filter(Boolean);
let restored = 0;
for (const name of files) {
  const destination = path.join(root, name);
  try {
    await fs.access(destination);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    const bytes = git(["cat-file", "blob", revision + ":" + name]);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.writeFile(destination, bytes, { flag: "wx" });
    restored++;
  }
}
log(
  `Restored ${restored} missing test inputs from ${revision}. Existing inputs: ${files.length - restored}.`,
);
