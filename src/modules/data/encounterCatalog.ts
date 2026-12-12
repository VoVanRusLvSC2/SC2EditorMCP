import { Worker } from "node:worker_threads";
import { dependencyFile, modkitVersion } from "../../integrations/encounter.js";
import type { DataWorkspace } from "./workspace.js";
import { dataDomainFromType } from "./domains.js";

export interface CatalogInput {
  documents: { file: string; layer: string; xml: string }[];
  domain: string;
  id: string;
  owner?: { domain: string; id: string; field: string };
  mode: "card" | "graph";
  complete: boolean;
  locale: string;
  strings?: string;
}

export async function inspectCatalog(
  data: DataWorkspace,
  domain: string,
  id: string,
  mode: CatalogInput["mode"] = "card",
  selected?: { object: string; path: string },
  locale = "enUS",
) {
  const source = dependencyFile("modkit.cjs");
  const base = {
    revision: modkitVersion,
    coverage: "PARTIAL",
    scope:
      "Active local GameData and declared available dependencies. No dynamic consumers, GUI, external templates or engine defaults guaranteed.",
  };
  if (source.state !== "ready") return { ...base, state: source.state };
  const records = await data.catalog();
  const active = records
    .filter(
      (r) =>
        r.engineActive !== false &&
        (r.layer === "workspace" || r.dependencyAvailability === "DECLARED_AVAILABLE"),
    )
    .sort((a, b) => (a.declarationOrder ?? 0) - (b.declarationOrder ?? 0));
  const bytes = active.reduce((n, r) => n + Buffer.byteLength(r.document.source), 0);
  const warnings = [
    ...new Set(
      active.flatMap((r) =>
        (r.activationWarnings ?? []).filter(
          (w) =>
            !(
              r.engineActive === true &&
              r.activationMode === "UNVERIFIED_LOOSE" &&
              w.startsWith("GameData.xml absent:")
            ),
        ),
      ),
    ),
  ];
  const info = {
    ...base,
    files: active.length,
    bytes,
    issues: records.issues.length,
    activationWarnings: warnings.slice(0, 6),
  };
  if (active.length > 1500 || bytes > 64 * 1024 * 1024) return { ...info, state: "input_limit" };
  const documents = active.map((r) => ({
    file: r.file,
    layer: r.layer + "-" + (r.declarationOrder ?? 0),
    xml: r.document.source,
  }));
  const [ctype, ownerId] = selected?.object.split(":") ?? [];
  const ownerDomain = ctype && dataDomainFromType(ctype);
  const owner =
    ownerDomain && ownerId && selected?.path.startsWith(selected.object + ".")
      ? { domain: ownerDomain, id: ownerId, field: selected.path.slice(selected.object.length + 1) }
      : undefined;
  const strings =
    mode === "card"
      ? (await data.workspace.readRaw(locale + ".SC2Data/LocalizedData/GameStrings.txt")).text
      : undefined;
  if (strings && Buffer.byteLength(strings) + bytes > 64 * 1024 * 1024)
    return { ...info, state: "input_limit" };
  const input: CatalogInput = {
    locale,
    strings,
    documents,
    domain,
    id,
    owner,
    mode,
    complete:
      !records.issues.length && !warnings.length && active.every((r) => r.engineActive === true),
  };
  const result = await new Promise<Record<string, unknown>>((resolve) => {
    const worker = new Worker(new URL("./encounterWorker.js", import.meta.url), {
      workerData: input,
      resourceLimits: { maxOldGenerationSizeMb: 1536 },
    });
    const timer = setTimeout(() => {
      resolve({ state: "timeout" });
      void worker.terminate();
    }, 45000);
    worker.once("message", (value) => {
      clearTimeout(timer);
      resolve(value);
    });
    worker.once("error", () => {
      clearTimeout(timer);
      resolve({ state: "worker_error" });
    });
    worker.once("exit", () => {
      clearTimeout(timer);
      resolve({ state: "worker_exit" });
    });
  });
  return { ...info, ...result };
}
