import type { Point2, TerrainArea } from "../terrain/types.js";

export function wallSections(from: number, to: number, spacing: number) {
  if (to <= from) return [];
  const count = Math.ceil((to - from) / spacing);
  const span = (to - from) / count;
  return Array.from({ length: count }, (_, index) => ({
    from: from + index * span,
    center: from + (index + 0.5) * span,
    to: from + (index + 1) * span,
    span,
  }));
}

export function wallCourseHeight(heights: number[], tolerance = 0.18) {
  if (!heights.length || Math.max(...heights) - Math.min(...heights) > tolerance) return undefined;
  return heights.reduce((sum, height) => sum + height, 0) / heights.length;
}

/** Segment a wall at crossings without moving its ends or changing its bearing. */
export function wallSpansWithGates(from: Point2, to: Point2, clear: (point: Point2) => boolean) {
  const steps = Math.ceil(4 * Math.hypot(to.x - from.x, to.y - from.y));
  if (!steps) return [];
  const at = (index: number) => ({
    x: from.x + (to.x - from.x) * index / steps,
    y: from.y + (to.y - from.y) * index / steps,
  });
  const spans: { from: Point2; to: Point2 }[] = [];
  let start: number | undefined;
  for (let i = 0; i <= steps; i++) {
    const allowed = clear(at(i));
    if (allowed && start === undefined) start = i;
    if (start === undefined || (allowed && i < steps)) continue;
    const end = allowed ? i : i - 1;
    if (start < end) spans.push({ from: at(start), to: at(end) });
    start = undefined;
  }
  return spans;
}

export function companionPoint(anchor: Point2, angle: number, distance: number): Point2 {
  return {
    x: anchor.x + Math.cos(angle) * distance,
    y: anchor.y + Math.sin(angle) * distance,
  };
}

export function yardPoint(center: Point2, angle: number, along: number, across: number): Point2 {
  return companionPoint(companionPoint(center, angle, along), angle + Math.PI / 2, across);
}

export function workDeckArea(center: Point2, angle: number, length: number, width: number):
  Extract<TerrainArea, { type: "polygon" }> {
  const x = length / 2, y = width / 2, corner = Math.min(3, width / 4);
  return { type: "polygon", points: [
    [-x, -y + corner], [-x + corner, -y], [x - corner, -y], [x, -y + corner],
    [x, y - corner], [x - corner, y], [-x + corner, y], [-x, y - corner],
  ].map(([along, across]) => yardPoint(center, angle, along, across)) };
}
