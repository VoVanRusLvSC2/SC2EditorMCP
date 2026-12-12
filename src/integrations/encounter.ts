import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { projectPath } from "../app/paths.js";

export const modkitVersion = "d4218ef890064108384e8b871081a02acaa86c87";
export const researchVersion = "0c3e5bac69598d1e8a9139e1e1ff2e5377494b6a";
const hashes = {
  "reference.json": "0110742f445730fac5b08bf6d11cd93defa811b4e63b99676580bb1a1bf7d255",
  "modkit.cjs": "9371985f5d83e6b83b1a66c4e7eb998fff56a99d3405cdae7710496af7ec4163",
};

export function dependencyFile(name: keyof typeof hashes) {
  const file = projectPath(".modkit-runtime/encounter/" + name);
  try {
    const bytes = readFileSync(file);
    if (createHash("sha256").update(bytes).digest("hex") !== hashes[name])
      return { state: "checksum_mismatch" as const };
    return { state: "ready" as const, file, bytes };
  } catch (e) {
    return {
      state:
        (e as NodeJS.ErrnoException).code === "ENOENT"
          ? ("missing" as const)
          : ("unreadable" as const),
    };
  }
}

export interface Research {
  natives: [string, number][];
  hookups: [string, string, boolean | null, boolean][];
  properties: [string, string, boolean, string | null, boolean][];
  timing: [string, number, Record<string, number>][];
}
let cached: Research | undefined;
export function research() {
  const source = dependencyFile("reference.json");
  if (source.state !== "ready") {
    cached = undefined;
    return { state: source.state, revision: researchVersion };
  }
  if (!cached) {
    cached = JSON.parse(source.bytes.toString("utf8")) as Research;
  }
  return { state: "ready" as const, revision: researchVersion, data: cached };
}

export function timingEvidence(seconds: number, kind?: string) {
  const ref = research();
  const samples = ref.data?.timing
    .filter(([k, s]) => s === seconds && (!kind || k === kind))
    .map(([source, , gaps]) => ({ source, gapLoopsHistogram: gaps }));
  return {
    state: ref.state,
    revision: ref.revision,
    build: 96921,
    seconds,
    samples,
    scope:
      "Exact durations in historical S2C tests only. Buffs, waits, triggers, actor timers and persistent effects have different semantics.",
  };
}
