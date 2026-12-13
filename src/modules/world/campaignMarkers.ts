import type { PlacementDocument, PlacedObjectRecord } from "../../core/formats/placementDocument.js";
import type { Point2 } from "../terrain/types.js";

type Route = { points: Point2[] };
type Stage = { id: string; point: Point2; escort?: Route; waves?: (Route & { id: string })[] };
export function placeCampaignMarkers(
  objects: PlacementDocument,
  stages: Stage[],
  side: { id: string; point: Point2 }[],
) {
  const bindings = new Map<Point2, number>();
  const markers: { name: string; id: number; x: number; y: number }[] = [];
  function place(name: string, p: Point2) {
    if (bindings.has(p)) return;
    const { x, y } = p;
    const id = objects.addPoint({ name, position: { x, y, z: 0 } });
    markers.push({ name, id, x, y });
    bindings.set(p, id);
  }
  for (const s of stages) {
    place("Objective " + s.id, s.point);
    s.escort?.points.forEach((p, i) => place("Escort " + s.id + " " + (i + 1), p));
    for (const wave of s.waves ?? [])
      wave.points.forEach((p, i) =>
        place("Wave " + wave.id + (i ? " waypoint " + i : " spawn"), p),
      );
  }
  for (const s of side) place("Rescue " + s.id, s.point);
  return { bindings, markers };
}

export function verifyCampaignMarkers(
  markers: ReturnType<typeof placeCampaignMarkers>["markers"],
  records: PlacedObjectRecord[],
  source: string,
) {
  const byId = new Map(records.map((row) => [row.id, row]));
  const executable = source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|"(?:\\.|[^"\\])*"/g, " ");
  const referenced = new Set(
    Array.from(executable.matchAll(/\bPointFromId\(\s*(\d+)\s*\)/g), (m) => Number(m[1])),
  );
  for (const marker of markers) {
    const row = byId.get(marker.id);
    const [x, y] = row?.position?.split(",").map(Number) ?? [];
    if (
      records.filter((obj) => obj.id === marker.id).length !== 1 ||
      !row ||
      row.kind !== "ObjectPoint" ||
      row.attributes.Name !== marker.name ||
      row.attributes.Type !== "Normal" ||
      !(Math.hypot(x - marker.x, y - marker.y) < 0.01)
    )
      throw Error("WORLD_MARKER_READBACK: " + marker.name);
    if (!referenced.has(marker.id)) throw Error("WORLD_MARKER_UNUSED: " + marker.name);
  }
  return markers;
}
