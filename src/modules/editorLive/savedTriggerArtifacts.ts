// Check saved GUI definitions and generated script as separate trigger artifacts. A verified
// in-memory graph can still fail to persist or compile.

import { readArchiveEntry } from "../../archive/archiveAdapter.js";
import { scanXml } from "../../core/xmlScanner.js";

const graphEntry = "Triggers";
const scriptEntry = "MapScript.galaxy";
const stringsEntry = "enUS.SC2Data/LocalizedData/TriggerStrings.txt";
const decode = (bytes: Buffer) => new TextDecoder("utf-8", { fatal: true }).decode(bytes);

async function readComponent(archive: string, entry: string) {
  return decode(await readArchiveEntry(archive, entry, { timeoutMs: 5000 }));
}

function readLibraries(xml: string) {
  const { nodes, rootIds, diagnostics } = scanXml(xml);
  const root = nodes[rootIds[0]];
  if (rootIds.length !== 1 || root?.tag !== "TriggerData" || diagnostics.some(({ severity }) => severity === "error"))
    throw Error("LIVE_SAVED_TRIGGER_GRAPH_INVALID");

  const libraries = new Map<string, boolean>();
  for (const index of root.childIds) {
    const node = nodes[index];
    const id = node.attrs.Id;
    if (node.tag !== "Library" || !id || !/^\d+$/.test(id)) continue;
    if (libraries.has(id)) throw Error("LIVE_SAVED_TRIGGER_LIBRARY_ID_DUPLICATE");
    libraries.set(id, node.childIds.some((child) =>
      nodes[child].tag === "Element" && ["Trigger", "FunctionDef"].includes(nodes[child].attrs.Type)
    ));
  }
  return libraries;
}

export async function savedTriggerLibraryIds(archive: string, read = readComponent) {
  return new Set(readLibraries(await read(archive, graphEntry)).keys());
}

/** Confirm library-level output markers for newly persisted native GUI libraries. */
export async function verifySavedTriggerArtifacts(
  archive: string,
  previousIds: ReadonlySet<string>,
  read = readComponent,
) {
  const graph = await read(archive, graphEntry);
  const ids = [...readLibraries(graph)].flatMap(([id, executable]) => executable && !previousIds.has(id) ? [id] : []);
  if (!ids.length) return undefined;

  const [script, strings] = await Promise.allSettled([read(archive, scriptEntry), read(archive, stringsEntry)]);
  const names = new Set(strings.status === "fulfilled" ? strings.value
    .split(/\r?\n/)
    .flatMap((line) => (line.match(/^Library\/Name\/(\d+)=[^\r\n]*\S[^\r\n]*$/)?.[1] ?? [])) : []);
  const initializers = new Set(script.status === "fulfilled"
    ? [...script.value.matchAll(/^\s*void\s+lib(\d+)_InitLib\s*\(/gm)].map((match) => match[1])
    : []);
  const marker = (id: string, found: Set<string>, readback: PromiseSettledResult<string>) =>
    readback.status === "rejected" ? "unavailable" as const : found.has(id) ? "present" as const : "missing" as const;
  const libraries = ids.map((id) => ({
    id,
    galaxyInitializer: marker(id, initializers, script),
    enUsLibraryName: marker(id, names, strings),
  }));
  const missing = libraries.some(({ galaxyInitializer, enUsLibraryName }) =>
    galaxyInitializer === "missing" || enUsLibraryName === "missing");
  return {
    status: missing ? "incomplete" as const
      : script.status === "rejected" || strings.status === "rejected" ? "unavailable" as const
        : "verified" as const,
    libraries,
  };
}
