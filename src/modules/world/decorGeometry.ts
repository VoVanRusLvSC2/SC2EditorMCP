import { segmentDistance } from "../../core/geometry.js";

export function modelVariationIndices(files: readonly string[]) {
  return [
    ...new Set(
      files.map((file) => Number(file.match(/_(\d+)\.m3$/i)?.[1])).filter(Number.isFinite),
    ),
  ].sort((a, b) => a - b);
}

export function monumentalFace(id: string) {
  return /Temple|Altar|Archway|Statue|Inlay|Facade|Wall|Banner/.test(id);
}

export function facingNearestRoute(
  point: { x: number; y: number },
  segments: { from: { x: number; y: number }; to: { x: number; y: number } }[],
) {
  const nearest = segments.reduce((best, segment) =>
    segmentDistance(point, segment.from, segment.to) < segmentDistance(point, best.from, best.to)
      ? segment
      : best,
  );
  const dx = nearest.to.x - nearest.from.x;
  const dy = nearest.to.y - nearest.from.y;
  const cross = dx * (point.y - nearest.from.y) - dy * (point.x - nearest.from.x);
  // SC2 building assets use a cardinal local front. Face the side of the street.
  const normal = Math.atan2(dy, dx) + (cross < 0 ? Math.PI / 2 : -Math.PI / 2);
  return Math.round(normal / (Math.PI / 2)) * (Math.PI / 2);
}
