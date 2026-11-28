import type { Vec3 } from "./transform.js";

export interface SpotBeam {
  origin: Vec3;
  direction: Vec3;
}

/** Reads ground-facing opaque spots from MD34 LITE v7 and IREF v0.
 * Layout reference: SC2Mapster/m3addon structures.xml.
 * A spot emits down the local -Z axis of its bind-pose bone.
 */
export function readM3SpotBeams(bytes: Buffer): SpotBeam[] {
  if (bytes.length < 24 || bytes.toString("ascii", 0, 4) !== "43DM") return [];
  const index = bytes.readUInt32LE(4),
    count = bytes.readUInt32LE(8);
  if (index < 24 || count > 10_000 || index + count * 16 > bytes.length) return [];
  const sections = Array.from({ length: count }, (_, i) => {
    const start = index + i * 16;
    return {
      tag: bytes.toString("ascii", start, start + 4),
      offset: bytes.readUInt32LE(start + 4),
      count: bytes.readUInt32LE(start + 8),
      version: bytes.readUInt32LE(start + 12),
    };
  });
  const lights = sections.find(({ tag }) => tag === "ETIL");
  const bind = sections.find(({ tag }) => tag === "FERI");
  if (
    !lights ||
    !bind ||
    lights.version !== 7 ||
    bind.version !== 0 ||
    lights.count > 64 ||
    lights.offset + 212 * lights.count > index ||
    bind.offset + 64 * bind.count > index
  )
    return [];
  const result: SpotBeam[] = [];
  for (let i = 0; i < lights.count; i++) {
    const record = lights.offset + i * 212;
    const bone = bytes.readUInt16LE(record + 2);
    if (
      bytes.readUInt16LE(record) !== 2 ||
      !(bytes.readUInt32LE(record + 4) & 8) ||
      bone >= bind.count
    )
      continue;
    const matrix = Array.from({ length: 16 }, (_, cell) =>
      bytes.readFloatLE(bind.offset + bone * 64 + cell * 4),
    );
    const beam = beamFromInverseBind(matrix);
    if (beam && beam.direction[2] < -1e-5) result.push(beam);
  }
  return result;
}

function beamFromInverseBind(matrix: number[]): SpotBeam | undefined {
  if (matrix.some((value) => !Number.isFinite(value))) return;
  const [a, d, g, , b, e, h, , c, f, i, , tx, ty, tz] = matrix;
  const inverse = [
    [e * i - f * h, c * h - b * i, b * f - c * e],
    [f * g - d * i, a * i - c * g, c * d - a * f],
    [d * h - e * g, b * g - a * h, a * e - b * d],
  ];
  const determinant = a * inverse[0][0] + b * inverse[1][0] + c * inverse[2][0];
  if (Math.abs(determinant) < 1e-10) return;
  const origin = inverse.map(([x, y, z]) => -(x * tx + y * ty + z * tz) / determinant) as Vec3;
  const direction = inverse.map((row) => -row[2] / determinant) as Vec3;
  return { origin, direction };
}
