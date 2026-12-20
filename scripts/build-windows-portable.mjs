import { copyLiveRuntimes } from "./live-runtime-package.mjs";
import { sealPackage } from "./manage-install.mjs";
import { promises as fs } from "node:fs";
import path from "node:path";
import process from "node:process";
import { buildPeLauncher } from "./build-pe-launcher.mjs";
import { installAiButtonHost } from "./ai-button-module.mjs";
import {checkDistributionPrivacy} from './check-distribution-privacy.mjs';

const projectRoot = process.cwd();
const output = path.resolve(process.argv[2] ?? "release/SC2-UI-Workbench-Windows");
const app = path.join(output, "app");
const releaseRoot=path.resolve(projectRoot,"release");
const relativeOutput=path.relative(releaseRoot,output);
if(!relativeOutput || relativeOutput.startsWith("..") || path.isAbsolute(relativeOutput) || relativeOutput.includes(path.sep))throw new Error("PORTABLE_OUTPUT_SCOPE_INVALID");
for(const candidate of [releaseRoot,output]){try{if((await fs.lstat(candidate)).isSymbolicLink())throw new Error("PORTABLE_OUTPUT_SYMLINK");}catch(error){if(error.code!=="ENOENT")throw error;}}
await fs.rm(output, { recursive: true, force: true });
await fs.mkdir(app, { recursive: true });

for (const directory of ["dist", "schema", "resources"]) {
  await fs.cp(path.join(projectRoot,directory === "dist" ? "dist-runtime" : directory), path.join(app, directory), { recursive: true });
}
await fs.cp(path.join(projectRoot,"vendor","blizzard-models"),path.join(app,"vendor","blizzard-models"),{recursive:true});
await fs.cp(path.join(projectRoot,"vendor","modkit-scene"),path.join(app,"vendor","modkit-scene"),{recursive:true});
await fs.mkdir(path.join(app,'scripts'),{recursive:true});
await fs.cp(path.join(projectRoot,'scripts/modkit'),path.join(app,'scripts/modkit'),{recursive:true});
for(const script of ["localization", "localizer-update.mjs", "optimizer-update.mjs"])
  await fs.cp(path.join(projectRoot,"scripts",script),path.join(app,"scripts",script),{recursive:true});
await fs.copyFile(path.join(projectRoot,'scripts/setup-modkit-runtime.mjs'),path.join(app,'scripts/setup-modkit-runtime.mjs'));
await fs.copyFile(path.join(projectRoot,'scripts/setup-native-toolkit.mjs'),path.join(app,'scripts/setup-native-toolkit.mjs'));
await fs.copyFile(path.join(projectRoot,'scripts/native-release-assets.mjs'),path.join(app,'scripts/native-release-assets.mjs'));
await fs.copyFile(path.join(projectRoot,'native-toolkit-release.json'),path.join(app,'native-toolkit-release.json'));
await fs.copyFile(path.join(projectRoot,'game-toolkit-release.json'),path.join(app,'game-toolkit-release.json'));
await fs.copyFile(path.join(projectRoot,'scripts/setup-game-toolkit.mjs'),path.join(app,'scripts/setup-game-toolkit.mjs'));
await fs.copyFile(path.join(projectRoot,'scripts/run-map-tests.mjs'),path.join(app,'scripts/run-map-tests.mjs'));
await fs.copyFile(path.join(projectRoot,'scripts/test-storage.mjs'),path.join(app,'scripts/test-storage.mjs'));
await fs.copyFile(path.join(projectRoot,'scripts/mcp-session.mjs'),path.join(app,'scripts/mcp-session.mjs'));
await fs.copyFile(path.join(projectRoot,'scripts/verify-native-editor.mjs'),path.join(app,'scripts/verify-native-editor.mjs'));
const runtimeSchemas=["cutscene-schema.json","text-font-style-schema.json","font-style-corpus.json","ai-module-schema.json","data-editor-schema.json","data-observed-schema.json", "galaxy-native-api.json", "trigger-authoring-registry.json", "trigger-skirmish-recipe.json", "o200k_base.tiktoken", "o200k_base.sha256", "TIKTOKEN_LICENSE.txt"];
await fs.mkdir(path.join(app,"generated"),{recursive:true});
for(const file of runtimeSchemas)await fs.copyFile(path.join(projectRoot,"generated",file),path.join(app,"generated",file));
await fs.cp(path.join(projectRoot,"generated","data-xsd-index"),path.join(app,"generated","data-xsd-index"),{recursive:true});
await fs.mkdir(path.join(app, "src", "gui"), { recursive: true });
await fs.cp(path.join(projectRoot, "src", "gui", "public"), path.join(app, "src", "gui", "public"), { recursive: true });
await fs.copyFile(path.join(projectRoot, "package.json"), path.join(app, "package.json"));
for (const file of ["LICENSE", "CREDITS.md", "THIRD_PARTY_LICENSES.md"]) {
  await fs.copyFile(path.join(projectRoot, file), path.join(app, file));
  await fs.copyFile(path.join(projectRoot, file), path.join(output, file));
}
await fs.mkdir(path.join(app, "src", "modules", "terrain", "surface"), { recursive: true });
await fs.copyFile(path.join(projectRoot, "src", "modules", "terrain", "surface", "NOTICE.md"), path.join(app, "src", "modules", "terrain", "surface", "NOTICE.md"));
const nativeArchiveSource = path.join(projectRoot,"native","bin","windows-x64");
await fs.stat(path.join(nativeArchiveSource,"sc2-mcp-archive.exe"));
await fs.stat(path.join(nativeArchiveSource,"sc2-mcp-casc.exe"));
await fs.mkdir(path.join(app,"native","bin","windows-x64"),{recursive:true});
for (const file of ["sc2-mcp-archive.exe", "sc2-mcp-casc.exe"]) {
  const source = path.join(nativeArchiveSource, file);
  if (!(await fs.lstat(source)).isFile()) throw Error("PORTABLE_NATIVE_INPUT_INVALID: " + file);
  await fs.copyFile(source, path.join(app, "native", "bin", "windows-x64", file));
}
const liveRoot = process.env.SC2_MCP_PORTABLE_LIVE_ROOT;
if (liveRoot) {
  await copyLiveRuntimes(
    path.resolve(liveRoot),
    path.join(app, "native/bin/windows-x64"),
    path.join(projectRoot, "native/live-editor"),
  );
}
await fs.mkdir(path.join(app,"native"),{ recursive:true });
await fs.copyFile(path.join(projectRoot,"native","vendor","StormLib","LICENSE"),path.join(app,"native","StormLib-LICENSE.txt"));
await fs.copyFile(path.join(projectRoot,"native","STORMLIB-REVISION.json"),path.join(app,"native","STORMLIB-REVISION.json"));
await fs.copyFile(path.join(projectRoot,"native","README.md"),path.join(app,"native","README.md"));
await fs.copyFile(path.join(projectRoot,"native","casc","LICENSE-CascLib.txt"),path.join(app,"native","CascLib-LICENSE.txt"));
await fs.copyFile(path.join(projectRoot,"native","casc","CASC-REVISION.json"),path.join(app,"native","CASC-REVISION.json"));

// The parser and scanner only import types and utils. Ship their MIT notice too.
const compiler = "lib/src/compiler";
for (const file of ["LICENSE", "package.json", ...["parser", "scanner", "types", "utils"].map(name => compiler + "/" + name + ".js")]) {
  const relative = path.join("node_modules", "plaxtony", file);
  const target = path.join(app, relative);
  await fs.mkdir(path.dirname(target), {recursive: true});
  await fs.copyFile(path.join(projectRoot, relative), target);
}

for (const dependency of ["@opentelemetry/api", "@modelcontextprotocol/server", "@modelcontextprotocol/core", "zod", "@xmldom/xmldom", "sharp", "@img/colour", "@img/sharp-win32-x64", "detect-libc", "semver"]) {
  const source = path.join(projectRoot, "node_modules", ...dependency.split("/"));
  const destination = path.join(app, "node_modules", ...dependency.split("/"));
  await fs.mkdir(path.dirname(destination), { recursive: true });
  await fs.cp(source, destination, { recursive: true });
}

await fs.copyFile(path.join(projectRoot, "windows", "SC2-UI-Workbench.ps1"), path.join(output, "SC2-UI-Workbench.ps1"));
await fs.copyFile(path.join(projectRoot, "windows", "SC2-MCP.cmd"), path.join(output, "SC2-MCP.cmd"));
await fs.copyFile(path.join(projectRoot, "windows", "SC2-MCP-MAP-BUILDER.cmd"), path.join(output, "SC2-MCP-MAP-BUILDER.cmd"));
await fs.copyFile(path.join(projectRoot,"windows","SC2-MCP-WORKFLOW.cmd"),path.join(output,"SC2-MCP-WORKFLOW.cmd"));
await fs.copyFile(path.join(projectRoot,"windows","SC2-MCP-CUTSCENE-PREVIEW.cmd"),path.join(output,"SC2-MCP-CUTSCENE-PREVIEW.cmd"));
await fs.copyFile(path.join(projectRoot, "windows", "README-WINDOWS.md"), path.join(output, "README-WINDOWS.md"));
await fs.copyFile(path.join(projectRoot, "README.md"), path.join(output, "README.md"));
await fs.copyFile(path.join(projectRoot, "README_LEGACY.md"), path.join(output, "README_LEGACY.md"));
await fs.copyFile(path.join(projectRoot,'AGENTS.md'),path.join(output,'AGENTS.md'));
await fs.cp(path.join(projectRoot,'.agents','skills'),path.join(output,'.agents','skills'),{recursive:true});
await fs.mkdir(path.join(output,"generated"),{recursive:true});
for(const file of runtimeSchemas)await fs.copyFile(path.join(projectRoot,"generated",file),path.join(output,"generated",file));
await fs.cp(path.join(projectRoot,"generated","data-xsd-index"),path.join(output,"generated","data-xsd-index"),{recursive:true});
for (const file of ["casc-tools.json", "settings-tools.json", "settings-evidence.json", "document-tools.json", "document-foundation-evidence.json"]) {
  const source = path.join(projectRoot, "generated", file);
  try { await fs.access(source); } catch (error) { if (error.code === "ENOENT") continue; throw error; }
  await fs.copyFile(source, path.join(output, "generated", file));
}
await fs.cp(path.join(projectRoot, "docs"), path.join(output, "docs"), { recursive: true });
// Private test maps and generated examples are not runtime dependencies.
await buildPeLauncher(path.join(output, "SC2-UI-Workbench.exe"));
// Keep the original DLL and bridge as an optional module. Do not embed their
// source or replace the user's MCP configuration when starting the extension.
const aiButtonModule = await installAiButtonHost(projectRoot, output, { optional: true });

const {version}=JSON.parse(await fs.readFile(path.join(projectRoot,"package.json"),"utf8"));
let bundledNode = false;
if (process.platform === "win32" && path.extname(process.execPath).toLowerCase() === ".exe") {
  await fs.mkdir(path.join(output, "runtime"), { recursive: true });
  await fs.copyFile(process.execPath, path.join(output, "runtime", "node.exe"));
  bundledNode = true;
} else {
  await fs.mkdir(path.join(output, "runtime"), { recursive: true });
  await fs.writeFile(path.join(output, "runtime", "PUT-NODE-EXE-HERE.txt"),
    "Optional: copy a Windows Node.js 20+ node.exe into this directory. Otherwise the launcher uses installed Node.js.\r\n", "utf8");
}
await fs.writeFile(path.join(output, "BUILD-INFO.json"), `${JSON.stringify({
  version,
  bundledArchiveBackend: true,
  bundledCascBackend: true,
  bundledEditorLive: Boolean(liveRoot),
  publicModules: (await import("../dist-runtime/app/moduleSelection.js")).publicModules.length,
  aiButtonModule: aiButtonModule ?? null,
  privateGameToolkitBundled: false,
  privateModkitRuntimeBundled: false,
  mcpLauncher: "SC2-MCP.cmd",
  mcpDefaultProfile: "all",
  settingsEditorValidation: "NOT_EXECUTED",
  archiveWindowsExecution: "NOT_EXECUTED",
  platformBuiltOn: process.platform,
  bundledNode,
  requiresInstalledNode: !bundledNode,
  launcher: "SC2-UI-Workbench.exe",
}, null, 2)}\n`, "utf8");
await fs.copyFile(path.join(projectRoot,"scripts","manage-install.mjs"),path.join(output,"manage-install.mjs"));
await fs.copyFile(path.join(projectRoot,"SC2MCP.ps1"),path.join(output,"SC2MCP.ps1"));
const privacy=await checkDistributionPrivacy(output,{privateRoots:process.env.SC2_GAME_TOOLKIT_HOME?[process.env.SC2_GAME_TOOLKIT_HOME]:[]});
await fs.writeFile(path.join(output,'PRIVACY-CHECK.json'),JSON.stringify(privacy,null,2)+'\n');
if(!privacy.passed)throw Error('PORTABLE_PRIVACY_CHECK_FAILED: '+privacy.violations.map(v=>v.file).join(', '));
await fs.copyFile(path.join(projectRoot,"SC2MCP-Setup.ps1"),path.join(output,"SC2MCP-Setup.ps1"));
const manifestSha256=await sealPackage(output);
process.stdout.write(`${JSON.stringify({ output, bundledNode, privacy, manifestSha256 }, null, 2)}\n`);
