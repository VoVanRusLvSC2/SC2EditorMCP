import { modelTokens } from "./catalogTokens.js";
import { scanXml } from "../xmlScanner.js";
export interface SoundEntry {
  parent?: string;
  tokens?: Record<string, string>;
  fields: Record<string, string>;
  assets: Map<number, Record<string, string>>;
  next: number;
  fades?: Record<string, Array<{ time: number; volume: number }>>;
}
export function addSoundCatalog(catalog: Map<string, SoundEntry>, text: string) {
  const xml = scanXml(text);
  if (xml.diagnostics.some((d) => d.severity === "error")) throw new Error("SOUND_CATALOG_XML");
  for (const n of xml.nodes.filter(
    (n) => n.tag === "CSound" && (n.attrs.id || n.attrs.default === "1"),
  )) {
    const key = n.attrs.id ?? "__default__",
      old = catalog.get(key),
      entry: SoundEntry = {
        parent: n.attrs.parent ?? old?.parent,
        tokens: { ...old?.tokens, ...modelTokens(text, n) },
        fields: { ...old?.fields },
        assets: new Map(old?.assets),
        next: old?.next ?? 0,
        fades: { ...old?.fades },
      };
    for (const id of n.childIds) {
      const c = xml.nodes[id];
      if (c.tag === "AssetArray") {
        const index = c.attrs.index === undefined ? entry.next : Number(c.attrs.index);
        if (!Number.isInteger(index) || index < 0 || index > 1024)
          throw new Error("SOUND_VARIATION_INDEX");
        entry.next = Math.max(entry.next, index + 1);
        const fields = { ...entry.assets.get(index), ...c.attrs };
        for (const id of c.childIds) {
          const child = xml.nodes[id];
          if (child.attrs.value !== undefined) fields[child.tag] = child.attrs.value;
        }
        entry.assets.set(index, fields);
      } else if (c.attrs.value !== undefined)
        entry.fields[c.tag + (c.attrs.index ? ":" + c.attrs.index : "")] = c.attrs.value;
      else if (["OffsetFadeIn", "OffsetFadeOut"].includes(c.tag)) {
        if (c.attrs.Time === undefined) entry.fades![c.tag] = [];
        else {
          const time = Number(c.attrs.Time),
            volume = Number(c.attrs.Volume ?? 0);
          if (
            !Number.isFinite(time) ||
            time < 0 ||
            time > 1e9 ||
            !Number.isFinite(volume) ||
            Math.abs(volume) > 120
          )
            throw new Error("SOUND_FADE_BOUNDS");
          (entry.fades![c.tag] ??= []).push({ time: time / 1000, volume });
        }
      }
    }
    catalog.set(key, entry);
  }
}
export function resolvedSound(catalog: Map<string, SoundEntry>, link: string, index = 0) {
  const seen = new Set<string>();
  function get(id: string): SoundEntry {
    if (seen.has(id) || seen.size > 32) throw new Error("SOUND_PARENT_CYCLE");
    seen.add(id);
    const own = catalog.get(id);
    if (!own) return { fields: {}, assets: new Map(), next: 0 };
    const base = own.parent
      ? get(own.parent)
      : id !== "__default__" && catalog.has("__default__")
        ? get("__default__")
        : { fields: {}, assets: new Map<number, Record<string, string>>(), next: 0 };
    const assets = new Map(base.assets);
    for (const [index, value] of own.assets)
      if (value.removed === "1") assets.delete(index);
      else assets.set(index, { ...assets.get(index), ...value });
    return {
      tokens: { ...base.tokens, ...own.tokens },
      fields: { ...base.fields, ...own.fields },
      assets,
      next: Math.max(own.next, base.next),
      fades: { ...base.fades, ...own.fades },
    };
  }
  const entry = get(link),
    selected = entry.assets.has(index)
      ? index
      : entry.assets.size === 1 && index >= entry.next
        ? [...entry.assets.keys()][0]
        : index,
    asset = entry.assets.get(selected),
    tokens = { ...entry.tokens, id: link },
    expand = (raw: string | undefined) => {
      if (!raw) return raw;
      let value = raw;
      const seen = new Set<string>();
      for (let i = 0; i < 24; i++) {
        if (seen.has(value)) throw new Error("SOUND_TOKEN_CYCLE");
        seen.add(value);
        const next = value.replace(
          /##([A-Za-z0-9_]+)##/g,
          (m, n: string) => tokens[n.toLowerCase() as keyof typeof tokens] ?? m,
        );
        if (next === value) return /##[^#]+##/.test(next) ? undefined : next;
        value = next;
      }
      throw new Error("SOUND_TOKEN_DEPTH");
    },
    mid = (s: string | undefined, d: number) => {
      const n = (s ?? "").split(",").filter(Boolean).map(Number);
      return n.length && n.every(Number.isFinite) ? n.reduce((a, b) => a + b, 0) / n.length : d;
    };
  return {
    variationSelected: selected,
    singleVariationFallback: selected !== index,
    asset: expand(asset?.File),
    facialAnim: expand(asset?.FacialAnim),
    facialFile: expand(asset?.FacialFile),
    subtitle: expand(asset?.Subtitle),
    speaker: expand(asset?.Speaker),
    facialGroup: expand(asset?.FacialGroup) ?? "Default",
    gain: 10 ** (mid(entry.fields.Volume, 0) / 20),
    pitch: 2 ** (mid(entry.fields.Pitch, 0) / 12),
    loop: Number(entry.fields.LoopCount) < 0,
    near: Math.max(0.01, mid(entry.fields.AttenuationStart, 1)),
    far: Math.max(0.02, mid(entry.fields.AttenuationEnd, 100)),
    fadeIn: entry.fades?.OffsetFadeIn,
    fadeOut: entry.fades?.OffsetFadeOut,
    fields: entry.fields,
  };
}
