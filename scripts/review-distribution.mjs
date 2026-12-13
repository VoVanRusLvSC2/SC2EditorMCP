// Inventory only. No credentials, uploads or license grants.
import { readFileSync as bytes } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import process from "node:process";
import console from "node:console";
import { verify } from "./manage-install.mjs";
const json = (file) => JSON.parse(bytes(file, "utf8").replace(/^\uFEFF/, ""));
const hash = (data) => createHash("sha256").update(data).digest("hex");
const [dir, pin, installed, installedPin] = process.argv.slice(2);
const source = json("work/publication/audit.json");
const policy = json("publication-policy.json");
const holds = policy.publicationHolds.map((h) => h.id);
if (!source.readyForPublicPush) holds.push("source-inventory");
const components = [];
function record(name, version, origin, author, license, proof, sha256, observed) {
  const evidence = proof.map((file) => ({ file, sha256: hash(bytes(file)) }));
  components.push({ name, version, origin, author, license, evidence, sha256, observed });
}
async function inspect(folder, digest) {
  if (!folder || !/^[a-f0-9]{64}$/.test(digest)) throw Error("EXPECTED_PACKAGE_AND_TRUSTED_DIGEST");
  const meta = await verify(path.resolve(folder), digest);
  const entries = json(path.join(folder, "SC2MCP-SHA256.json"));
  return { ...meta, entries };
}
const pkg = await inspect(dir, pin);
const manifest = new Map(pkg.entries);
const candidate = json("package.json");
if (pkg.version !== candidate.version) throw Error("VERSION_MISMATCH");
const changed = [];
let extras = [];
if (installed) {
  const local = await inspect(installed, installedPin);
  const map = new Map(local.entries);
  for (const [name, sum] of manifest) if (map.get(name) !== sum) changed.push(name);
  extras = local.entries.filter(([file]) => !manifest.has(file));
  if (changed.length) throw Error("INSTALLED_PACKAGE_DIFF");
} else holds.push("installed-components-not-inspected");
record(
  candidate.name,
  pkg.version,
  candidate.homepage,
  candidate.author.name,
  candidate.license,
  ["LICENSE", "CREDITS.md"],
  pin,
  true,
);
record(
  "Node.js",
  hash(bytes(process.execPath)) === manifest.get("runtime/node.exe") ? process.version : null,
  "https://nodejs.org",
  "Node.js contributors",
  "MIT and third party terms",
  [],
  manifest.get("runtime/node.exe"),
  true,
);
for (const [id, file, target] of [
  ["StormLib", "native/STORMLIB-REVISION.json", "archive"],
  ["CascLib", "native/casc/CASC-REVISION.json", "casc"],
]) {
  const info = json(file);
  record(
    id,
    info.commit ?? info.revision,
    info.repository,
    "Ladislav Zezula and contributors",
    info.license,
    [file, "THIRD_PARTY_LICENSES.md"],
    manifest.get("app/native/bin/windows-x64/sc2-mcp-" + target + ".exe"),
    true,
  );
}
for (const [id, file] of [
  ["SC2EditorToolkit", "native-toolkit-release.json"],
  ["SC2GameToolkit", "game-toolkit-release.json"],
]) {
  const info = json(file);
  const observed = extras.some(
    ([name, sha]) => name.endsWith("/" + info.asset) && sha === info.archiveSha256,
  );
  if (!observed) holds.push(id + "-missing");
  record(
    id,
    info.version,
    "https://github.com/" + info.repository,
    "VoVanRusLvSC2",
    "SC2 Native Toolkit Attribution License 1.0",
    [file, "CREDITS.md"],
    info.archiveSha256,
    observed,
  );
}
for (const {
  name,
  version,
  origin,
  author,
  license,
  encounterFile: asset,
  candidateAsset,
  sha256: expected,
} of policy.componentReview) {
  if (candidateAsset) holds.push(name + "-runtime-verification-pending");
  const sha256 = asset
    ? extras.find(([f]) => f === "app/.modkit-runtime/encounter/" + asset)?.[1]
    : null;
  if (asset && sha256 !== expected) holds.push(name + "-missing-or-changed");
  record(
    name,
    version,
    origin,
    author,
    license,
    ["CREDITS.md", "THIRD_PARTY_LICENSES.md", "publication-policy.json"],
    expected ?? null,
    !!sha256 && sha256 === expected,
  );
  if (candidateAsset) components.at(-1).candidateAsset = candidateAsset;
}
const dependencies = [];
for (const [file] of manifest) {
  if (
    !/^app\/node_modules\/(?:@[^/]+\/)?[^/]+\/(?:node_modules\/(?:@[^/]+\/)?[^/]+\/)*package\.json$/.test(
      file,
    )
  )
    continue;
  const info = json(path.join(dir, file));
  const root = file.slice(0, -12);
  const entries = pkg.entries.filter(([name]) => name.startsWith(root));
  dependencies.push({
    file,
    name: info.name,
    version: info.version,
    license: info.license ?? null,
    author: info.author ?? null,
    origin: info.repository ?? null,
    sha256: hash(JSON.stringify(entries)),
    notices: entries.filter(([name]) => /\/(license|notice|copying)(\.|$)/i.test(name)),
  });
}
// Even an empty source hold list cannot clear distribution rights for the binary or updates.
holds.push("binary-and-downloaded-license-review-pending", "complete-runtime-acceptance-pending");
console.log(
  JSON.stringify(
    {
      version: pkg.version,
      ready: false,
      holds,
      components,
      dependencies,
      source: { summary: source.summary, trackedLocal: source.trackedLocalFiles.length },
      portable: pkg.entries,
      postInstall: extras,
    },
    null,
    2,
  ),
);
process.exitCode = 2;
