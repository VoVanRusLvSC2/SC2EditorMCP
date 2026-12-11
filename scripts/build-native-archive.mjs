import { execFileSync, spawn } from "node:child_process";
import { stat } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const root = process.cwd();
const platform = process.platform === "win32" ? "windows" : process.platform;
if (!["windows", "linux"].includes(platform) || process.arch !== "x64") {
  throw Error("The native archive helper requires Windows or Linux x64.");
}
const build = path.join(root, "native", `build-${platform}`);
const output = path.join(root, "native", "bin", `${platform}-x64`);

function run(cmake, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmake, args, { stdio: "inherit", windowsHide: true });
    child.once("error", reject);
    child.once("close", code => code === 0 ? resolve() : reject(Error(`CMake exited with code ${code}`)));
  });
}

const configure = [
  "-S", path.join(root, "native"), "-B", build,
  "-DCMAKE_BUILD_TYPE=Release", "-DCMAKE_MSVC_RUNTIME_LIBRARY=MultiThreaded",
  `-DCMAKE_RUNTIME_OUTPUT_DIRECTORY=${output}`, `-DCMAKE_RUNTIME_OUTPUT_DIRECTORY_RELEASE=${output}`,
];
let cmake = process.env.SC2_MCP_CMAKE ?? "cmake";
try {
  await run(cmake, configure);
} catch (error) {
  if (error.code !== "ENOENT" || process.env.SC2_MCP_CMAKE || platform !== "windows") throw error;
  const installer = path.join(process.env["ProgramFiles(x86)"] ?? "C:/Program Files (x86)",
    "Microsoft Visual Studio", "Installer", "vswhere.exe");
  try {
    cmake = execFileSync(installer, [
      "-latest", "-products", "*", "-requires", "Microsoft.VisualStudio.Component.VC.CMake.Project",
      "-find", "Common7/IDE/CommonExtensions/Microsoft/CMake/CMake/bin/cmake.exe",
    ], { encoding: "utf8", windowsHide: true }).trim();
  } catch {
    cmake = "";
  }
  if (!cmake) throw Error("Install Visual Studio C++ Build Tools with CMake, or set SC2_MCP_CMAKE to cmake.exe.", { cause: error });
  await run(cmake, configure);
}
await run(cmake, ["--build", build, "--config", "Release", "--parallel", "4"]);
await stat(path.join(output, `sc2-mcp-archive${platform === "windows" ? ".exe" : ""}`));
process.stdout.write(JSON.stringify({ platform, output, editorValidation: "NOT_EXECUTED" }) + "\n");
