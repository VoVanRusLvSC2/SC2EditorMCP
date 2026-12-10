// Read the saved lighting component for native round-trip checks. Use the exact preset when
// comparing its serialized color.

import { readArchiveEntry } from "../../archive/archiveAdapter.js";
import { scanXml } from "../../core/xmlScanner.js";

/** Recover the exact RGB bytes from a native-rendered single midnight entry.
 * The native sliders truncate the serialized six-decimal values on reload. */
export async function savedMidnightRgb(archive: string, preset: string): Promise<[number, number, number] | undefined> {
  const bytes = await readArchiveEntry(archive, "Base.SC2Data/GameData/LightData.xml").catch(() => undefined);
  if (!bytes) return;
  const parsed = scanXml(bytes.toString("utf8"));
  if (parsed.diagnostics.some(diagnostic => diagnostic.severity === "error")) return;
  const lights = parsed.nodes.filter(node => node.tag === "CLight" && node.attrs.id === preset);
  if (lights.length !== 1) return;
  const times = lights[0].childIds.map(index => parsed.nodes[index]).filter(node => node.tag === "ToDInfoArray");
  if (times.length !== 1 || (times[0].attrs.index !== undefined && times[0].attrs.index !== "0")) return;
  const time = times[0];
  const children = time.childIds.map(index => parsed.nodes[index]).filter(node => node.tag === "AmbientColor");
  const direct = time.attrs.AmbientColor;
  if (children.length > 1 || (direct !== undefined && children.length)) return;
  const channels = (direct ?? children[0]?.attrs.value)?.trim().split(/[,\s]+/).map(Number);
  if (!channels || channels.length !== 3 || channels.some(value => !Number.isFinite(value) || value < 0 || value > 1)) return;
  const scaled = channels.map(value => value * 255);
  const rgb = scaled.map(value => Math.round(value));
  if (scaled.some((value, index) => Math.abs(value - rgb[index]) > 0.000255)) return;
  return [rgb[0], rgb[1], rgb[2]];
}
