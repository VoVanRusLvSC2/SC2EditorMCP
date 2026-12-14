import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import process from "node:process";

// Share the exact suite list and concurrency settings with npm test.
const { scripts } = JSON.parse(readFileSync("package.json", "utf8"));
const prefix = "npm run build && node --import ./scripts/test-storage.mjs --test ";
if (!scripts.test.startsWith(prefix)) throw Error("UPDATE_OFFLINE_TEST_RUNNER");
const args = scripts.test.slice(prefix.length).split(" ");
if (args.some((arg) => !/^[-a-zA-Z0-9_.*=/]+$/.test(arg))) throw Error("INVALID_TEST_ARGUMENT");
const result = spawnSync(
  process.execPath,
  [
    "--import",
    "./scripts/test-storage.mjs",
    "--test",
    "--test-reporter=spec",
    "--test-reporter-destination=stdout",
    "--test-reporter=./scripts/offline-skips.mjs",
    "--test-reporter-destination=stderr",
    ...args,
  ],
  { stdio: "inherit", windowsHide: true, env: { ...process.env, SC2_GAME_ALLOW_LAUNCH: "0" } },
);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
