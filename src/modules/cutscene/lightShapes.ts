import type { PointSource } from "./types.js";
import type { SpotSource } from "./effectSpecs.js";
import { pointProperties } from "./customModels.js";

type Vec = [number, number, number];
export function aimAngles(position: number[], target: Vec) {
  const [x, y, z] = target.map((v, i) => v - position[i]),
    d = Math.hypot(x, y, z);
  if (position.length !== 3 || !Number.isFinite(d) || d < 1e-8)
    throw Error("CUTSCENE_LIGHT_TARGET");
  // The preview and M3 light reference direction is local -Z. Keep native neutral facing.
  return [(Math.atan2(y, -z) * 180) / Math.PI, (-Math.asin(x / d) * 180) / Math.PI, -90]
    .map((a) => a.toFixed(6))
    .join(",");
}
export function localProperties(op: {
  point?: PointSource;
  spot?: SpotSource;
  properties?: Record<string, unknown>;
  nativeType?: string;
}) {
  const p = op.point ?? op.spot;
  if (!p) return;
  if ((op.point && op.spot) || (op.nativeType && op.nativeType !== "CCutsceneNodeLight"))
    throw Error("CUTSCENE_POINT_LIGHT_PROPERTY_CONFLICT");
  const values: Record<string, string | number | boolean> = pointProperties(p);
  if (op.spot) {
    const { hotspot, falloff, target, shadow } = op.spot;
    if (!(0 <= hotspot && hotspot < falloff && falloff <= Math.PI))
      throw Error("CUTSCENE_SPOT_CONE");
    Object.assign(values, {
      type: 2,
      hotspot,
      falloff,
      rotation: aimAngles(p.position, target),
      shadowCasting: shadow ?? false,
    });
  }
  if (Object.keys(values).some((k) => Object.hasOwn(op.properties ?? {}, k)))
    throw Error("CUTSCENE_POINT_LIGHT_PROPERTY_CONFLICT");
  return values;
}
