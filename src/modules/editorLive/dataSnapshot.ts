import { performance } from "node:perf_hooks";
import { promises as fs } from "node:fs";
import { DataDocument } from "../data/document.js";
import { liveCounters } from "../../core/livePerformance.js";
import type { XmlNode } from "../../core/types.js";
import { limit } from "./dataContracts.js";

function hasInvalidControl(source: string) {
  for (let i = 0; i < source.length; i++) {
    const code = source.charCodeAt(i);
    if (code < 32 && code !== 9 && code !== 10 && code !== 13) return true;
  }
  return false;
}

export async function snapshotSource(
  result: Record<string, unknown>,
  location: () => Promise<string>,
  invalidFile = "LIVE_DATA_SNAPSHOT_INVALID",
) {
  const metrics = liveCounters();
  if ("inlineXml" in result) {
    const source = result.inlineXml;
    if (
      typeof source !== "string" ||
      !source.length ||
      source.length > 24000 ||
      Buffer.byteLength(source) !== result.bytes ||
      result.bytes > 24000 ||
      result.mapMutation !== false ||
      typeof result.bufferModified !== "boolean" ||
      hasInvalidControl(source)
    )
      throw Error("LIVE_DATA_INLINE_SNAPSHOT_INVALID");
    if (metrics) metrics.inlineBytes += result.bytes;
    return source;
  }
  const file = await location();
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > limit || stat.size !== result.bytes)
    throw Error(invalidFile);
  const source = await fs.readFile(file, "utf8").finally(() => fs.unlink(file));
  if (Buffer.byteLength(source) !== stat.size) throw Error("LIVE_DATA_SNAPSHOT_CHANGED");
  if (metrics) metrics.fileBytes += stat.size;
  return source;
}

// Keep the document private. Callers get immutable declarations and exact
// field fragments, never the editable document or its mutable field nodes.
function project(source: string) {
  if (Buffer.byteLength(source) > limit) throw Error("LIVE_DATA_XML_BUFFER_BOUND");
  const document = new DataDocument(source);
  if (
    document.rootCount !== 1 ||
    document.root().tag !== "Catalog" ||
    document.diagnostics.some((d) => d.severity === "error")
  )
    throw Error("LIVE_DATA_XML_INVALID_CATALOG");
  const declarations = document.entries();
  const weight =
    source.length * 2 +
    document.nodes.reduce(
      (sum, node) => sum + 320 + node.attrSpans.length * 160 + node.childIds.length * 8,
      0,
    );
  function fields(domain: string, id: string, paths: readonly string[]) {
    const record = document.resolve({ domain, id });
    let bytes = 0;
    return paths.map((path) => {
      const field = document.fieldNode(record, path);
      const xml = field ? source.slice(field.start, field.end) : null;
      bytes += Buffer.byteLength(xml ?? "");
      if (bytes > 16384)
        throw Error("LIVE_DATA_FIELD_OUTPUT_BOUND: request fewer or narrower field paths");
      return { path, xml };
    });
  }
  return { source, weight, declarations, fields };
}

export class DeclarationCache {
  private entries: ReturnType<typeof project>[] = [];
  clear() {
    this.entries.length = 0;
  }
  read(source: string): XmlNode[] {
    return this.view(source).declarations;
  }
  view(source: string) {
    const metrics = liveCounters();
    const index = this.entries.findIndex((entry) => entry.source === source);
    if (index >= 0) {
      if (metrics) metrics.catalogHits++;
      const [hit] = this.entries.splice(index, 1);
      this.entries.push(hit);
      return hit;
    }
    const start = performance.now();
    if (metrics) metrics.catalogMisses++;
    let entry: ReturnType<typeof project>;
    try {
      entry = project(source);
    } finally {
      if (metrics) metrics.parseMs += performance.now() - start;
    }
    const budget = 4 * 1024 * 1024;
    if (entry.weight <= budget) {
      for (const node of entry.declarations) {
        Object.freeze(node.attrs);
        for (const attr of node.attrSpans) Object.freeze(attr);
        Object.freeze(node.attrSpans);
        Object.freeze(node.childIds);
        Object.freeze(node);
      }
      Object.freeze(entry.declarations);
      Object.freeze(entry);
      this.entries.push(entry);
      while (
        this.entries.length > 4 ||
        this.entries.reduce((n, item) => n + item.weight, 0) > budget
      )
        this.entries.shift();
    }
    return entry;
  }
}
