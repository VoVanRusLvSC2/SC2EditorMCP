import { promises as fs } from "node:fs";
import path from "node:path";

// Only the trusted installation directory is eligible. CASC paths may point to data-only copies.
export async function activeGameExecutable(root: string): Promise<string | undefined> {
  let manifest: string;
  try {
    manifest = await fs.readFile(path.join(root, ".build.info"), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  const [header, ...rows] = manifest.trim().split(/\r?\n/);
  const fields = header!.split("|").map((field) => field.split("!")[0]);
  const builds = new Set<string>();
  for (const row of rows) {
    const values = row.split("|");
    if (values[fields.indexOf("Active")] !== "1") continue;
    const build = /^\d+\.\d+\.\d+\.(\d+)$/.exec(values[fields.indexOf("Version")] ?? "")?.[1];
    if (!build) throw Error("GAME_BUILD_INVALID: configure SC2_GAME_EXE");
    builds.add(build);
  }
  if (builds.size !== 1) throw Error("GAME_BUILD_AMBIGUOUS: configure SC2_GAME_EXE");
  const expected = path.resolve(root, "Versions", "Base" + [...builds][0], "SC2_x64.exe");
  const actual = await fs.realpath(expected);
  if (path.relative(expected, actual) || !(await fs.stat(actual)).isFile())
    throw Error("GAME_EXE_INVALID: check installation or configure SC2_GAME_EXE");
  return actual;
}
