import type { SpotBeam } from "../assets/spotBeams.js";
import { transformPoint, type Transform } from "../assets/transform.js";
import type { Point2 } from "../terrain/types.js";
import type { MeasuredSurface } from "./measuredGroups.js";

export type LightAim = { target: Point2; maxShift: number };
export type DecorPose = { position: Point2; rotation: number };

function groundCenter(beams: SpotBeam[], scale: Transform["scale"], dz: number): Point2 {
  const hits = beams.flatMap(({ origin, direction }) => {
    const [x, y, z] = transformPoint(origin, { scale });
    const [dx, dy, down] = transformPoint(direction, { scale });
    const t = (dz - z) / down;
    return t > 0 && Number.isFinite(t) ? [{ x: x + t * dx, y: y + t * dy }] : [];
  });
  if (!hits.length) throw Error("DECOR_SPOT_CANNOT_REACH_TARGET_HEIGHT");
  return {
    x: hits.reduce((sum, p) => sum + p.x, 0) / hits.length,
    y: hits.reduce((sum, p) => sum + p.y, 0) / hits.length,
  };
}

export function aimedLightPoses(
  aim: LightAim,
  near: Point2,
  beams: SpotBeam[],
  scale: Transform["scale"],
  surface: MeasuredSurface,
): DecorPose[] {
  if (!beams.length) throw Error("DECOR_DIRECTIONAL_LIGHT_DATA_UNAVAILABLE");
  const targetHeight = surface.sampleGround(aim.target).height;
  const level = groundCenter(beams, scale, 0);
  if (Math.hypot(level.x, level.y) < 0.01) throw Error("DECOR_SPOT_HAS_NO_HORIZONTAL_THROW");
  const first =
    Math.atan2(aim.target.y - near.y, aim.target.x - near.x) - Math.atan2(level.y, level.x);
  const poses: Array<DecorPose & { distance: number }> = [];
  for (let sample = 0; sample < 72; sample++) {
    const fullTurn = 2 * Math.PI;
    const rotation = (((first + (sample * Math.PI) / 36) % fullTurn) + fullTurn) % fullTurn;
    let hit = level;
    let position = near;
    for (let iteration = 0; iteration < 3; iteration++) {
      const [x, y] = transformPoint([hit.x, hit.y, 0], { rotation });
      position = { x: aim.target.x - x, y: aim.target.y - y };
      const bounds = surface.bounds;
      if (
        bounds &&
        (position.x < bounds.minX ||
          position.x > bounds.maxX ||
          position.y < bounds.minY ||
          position.y > bounds.maxY)
      )
        break;
      if (iteration === 2) {
        const distance = Math.hypot(position.x - near.x, position.y - near.y);
        if (distance <= aim.maxShift) poses.push({ distance, position, rotation });
        break;
      }
      try {
        hit = groundCenter(beams, scale, targetHeight - surface.sampleGround(position).height);
      } catch {
        break;
      }
    }
  }
  if (!poses.length) throw Error("DECOR_SPOT_TARGET_OUT_OF_REACH");
  return poses.sort((a, b) => a.distance - b.distance);
}
