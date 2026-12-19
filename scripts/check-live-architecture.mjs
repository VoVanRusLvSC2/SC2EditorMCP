import { readFileSync, readdirSync } from "node:fs";
import { Buffer } from "node:buffer";
import console from "node:console";
import assert from "node:assert/strict";
import { liveBridgeSources, liveMemorySources } from "./live-runtime-cache.mjs";

const source = (path) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const inputs = new Set([...liveBridgeSources, ...liveMemorySources]);
const native = readdirSync("native/live-editor").filter((file) => /\.(?:cpp|inc|h|cs)$/.test(file));
for (const name of native) {
  assert(inputs.has(name), name + " is outside the immutable build fingerprint");
  const body = source("native/live-editor/" + name);
  assert(Buffer.byteLength(body) <= 50000, name + " exceeds 50 KB");
  // Lexical branch budget per translation fragment, not a C++ parser or a runtime metric.
  const code = body.replace(/\/\/.*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"/g, "");
  const decisions = code.match(/\b(?:if|for|while|case|catch)\b|&&|\|\|/g)?.length ?? 0;
  assert(decisions <= (name.endsWith(".cs") ? 350 : 560), name + " exceeds the branch budget");
}
const lines = {};
for (const [area, limit] of Object.entries({
  editorLive: 190,
  cutscenePreview: 371,
  cutscene: 60,
})) {
  const directory = "src/modules/" + area;
  lines[area] = readdirSync(directory, { recursive: true })
    .filter((f) => f.endsWith(".ts"))
    .reduce(
      (n, f) =>
        n +
        source(directory + "/" + f)
          .split("\n")
          .filter((x) => x.length > 180).length,
      0,
    );
  assert(lines[area] <= limit, area + " gained long lines: " + lines[area]);
}
console.log({ nativeFiles: native.length, linesOver180: lines });
