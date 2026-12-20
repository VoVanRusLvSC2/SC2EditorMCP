import { gzipSync } from "node:zlib";
import { sha } from "./previewResources.js";

/** Split packed assets by content. Identical assets share a file across edits. */
export function sharedPreviewData(
  metadata: object,
  models: object,
  resources: Map<string, string>,
) {
  const bindings: [string, string, string][] = [];
  let bytes = 0;
  for (const [kind, group] of Object.entries({
    models,
    textures: Reflect.get(metadata, "textures"),
    audio: Reflect.get(metadata, "audio"),
  })) {
    if (!group) continue;
    for (const [key, value] of Object.entries(group)) {
      const raw = JSON.stringify(value);
      bytes += Buffer.byteLength(raw);
      if (bytes > 384 * 1024 * 1024) throw Error("CUTSCENE_PREVIEW_HTML_BUDGET");
      const packed = gzipSync(raw, { level: 1 }).toString("base64");
      const body = 'document.currentScript.textContent="' + packed + '";';
      const id = sha(body);
      resources.set(id, body);
      bindings.push([kind, key, id]);
    }
  }
  const scripts = [...resources.keys()]
    .map((id) => '<script data-resource="' + id + '" src="../resources/' + id + '.js"></script>')
    .join("");
  return { scripts, bindings };
}

/** Included verbatim in the local viewer. Keep the payload out of executable markup. */
export async function restorePreviewData(scene: Record<string, unknown>, bindings: string[][]) {
  const blocks = new Map(
    Array.from(
      document.querySelectorAll<HTMLScriptElement>("script[data-resource]"),
      (el) => [el.dataset.resource!, el] as const,
    ),
  );
  const models = new Map<string, string>();
  const uses = new Map<string, number>();
  for (const [, , id] of bindings) uses.set(id, (uses.get(id) ?? 0) + 1);
  for (const [kind, key, id] of bindings) {
    const block = blocks.get(id);
    if (!block?.textContent)
      throw Error("Missing preview resource " + id + ". Rebuild the preview or use embedded mode.");
    const bytes = atob(block.textContent);
    const binary = new Uint8Array(bytes.length);
    for (let i = 0; i < bytes.length; i++) binary[i] = bytes.charCodeAt(i);
    const stream = new Blob([binary]).stream().pipeThrough(new DecompressionStream("gzip"));
    const text = await new Response(stream).text();
    if (kind === "models") models.set(key, text);
    else if (kind === "textures" || kind === "audio")
      Object.defineProperty(scene[kind] as object, key, {
        value: JSON.parse(text),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    uses.set(id, uses.get(id)! - 1);
    if (!uses.get(id)) block.remove();
  }
  return models;
}
