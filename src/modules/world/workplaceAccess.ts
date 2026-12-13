import type { WorldSpec } from "./plan.js";
import type { PlacedObjectRecord } from "../../core/formats/placementDocument.js";
import { measuredFacing } from "./facings.js";
import type { Point2 } from "../terrain/types.js";

export type WorkTarget = {
  id: string;
  court: string;
  approach: string;
  group: string;
  actor: string;
  objectId: number;
  point: Point2;
  start: Point2;
  facingSource: string;
  frontDegrees: number;
  standOff: number;
};
type Group = { id: string; zone: string; center: Point2; heading: number };

// Recover the actual pose from the imported XML. Only a singleton group has
// its pivot at the recorded centre regardless of formation.
export function readWorkplaces(spec: WorldSpec, groups: Group[], objects: PlacedObjectRecord[]) {
  const targets: WorkTarget[] = [];
  const claimed = new Set<number>();
  for (const court of spec.architecture?.courts ?? [])
    for (const w of court.workplaces ?? []) {
      const name = court.id + "/" + w.id;
      const group = groups.find((g) => g.id === w.group && g.zone === court.site);
      const authored = spec.zones
        .find((z) => z.id === court.site)
        ?.decorGroups?.find((g) => g.id === w.group);
      const member = authored?.members[0];
      if (!group || !member || member.count !== 1 || authored!.members.length !== 1)
        throw Error("WORLD_WORKPLACE_MISSING_GROUP: " + name);
      const { actor, variation } = member;
      const facing = measuredFacing(actor, variation, spec.missionPack?.facings);
      if (!facing || facing.standOff <= 0)
        throw Error("WORLD_WORKPLACE_UNKNOWN_FACING: " + name + "/" + actor);
      const matching = objects.filter((o) => {
        if (
          o.kind !== "ObjectDoodad" ||
          o.catalogId !== actor ||
          Number(o.variation ?? 0) !== variation
        )
          return false;
        const [x, y] = (o.position ?? "").split(",").map(Number);
        return Math.hypot(group.center.x - x, group.center.y - y) < 0.001;
      });
      const saved = matching[0];
      if (matching.length !== 1 || saved.id === undefined || claimed.has(saved.id))
        throw Error("WORLD_WORKPLACE_OBJECT_MISMATCH: " + name);
      claimed.add(saved.id);
      const rotation = Number(saved.rotation ?? 0);
      if (!Number.isFinite(rotation) || saved.scale?.split(",").some((s) => Number(s) !== 1))
        throw Error("WORLD_WORKPLACE_UNSUPPORTED_POSE: " + name);
      const [x, y] = saved.position!.split(",").map(Number);
      const angle = rotation + (facing.frontDegrees * Math.PI) / 180;
      const point = {
        x: x + Math.cos(angle) * facing.standOff,
        y: y + Math.sin(angle) * facing.standOff,
      };
      const start = court.approaches.find((a) => a.id === w.approach)?.points.at(-1);
      if (!start) throw Error("WORLD_WORKPLACE_UNKNOWN_GATE: " + name);
      targets.push({
        start,
        ...w,
        court: court.id,
        point,
        objectId: saved.id,
        actor,
        facingSource: facing.source,
        standOff: facing.standOff,
        frontDegrees: facing.frontDegrees,
      });
    }
  return targets;
}

type Court = NonNullable<NonNullable<WorldSpec["architecture"]>["courts"]>[number];
export function workplaceProbes(
  courts: ReadonlyArray<Court>,
  saved: WorkTarget[],
  owner: number,
  existing: string[],
) {
  const points: Record<string, Point2> = {};
  const routes = [];
  for (const court of courts)
    for (const work of court.workplaces ?? []) {
      const match = saved.filter(
        (t) =>
          t.court === court.id &&
          t.group === work.group &&
          t.approach === work.approach &&
          t.id === work.id,
      );
      const start = court.approaches.find((a) => a.id === work.approach)?.points.at(-1);
      if (match.length !== 1 || !start || !match[0].point)
        throw Error("WORLD_WORKPLACE_EVIDENCE_MISSING: " + court.id + "/" + work.id);
      const id: string = "operator" + routes.length;
      const from = id + "Start",
        to = id + "Target";
      if (existing.includes(from) || existing.includes(to))
        throw Error("WORLD_WORKPLACE_PROBE_NAME: " + id);
      points[from] = start;
      points[to] = match[0].point;
      routes.push({
        id,
        from,
        to,
        owner,
        mobility: "ground" as const,
        type: "Marine",
        timeout: 60,
        tolerance: 0.45,
        required: true,
        bidirectional: true,
      });
    }
  return { routes, points };
}

type ManifestGame = {
  points: Record<string, Point2>;
  routes: {
    id: string;
    from: string;
    to: string;
    mobility: string;
    type: string;
    expected: string;
    tolerance: number;
    bidirectional: boolean;
    required: boolean;
  }[];
};
export function checkOperatorRun(
  work: WorkTarget[],
  game: ManifestGame | undefined,
  checks: { id: string; status: string; evidence?: unknown }[],
) {
  const near = (a: Point2 | undefined, b: Point2) =>
    !!a && Math.hypot(a.x - b.x, a.y - b.y) < 0.001;
  return work.map((w, index) => {
    const id = "operator" + index;
    const routes = game?.routes.filter((r) => r.id === id) ?? [];
    const route = routes[0];
    const matched =
      routes.length === 1 &&
      route.type === "Marine" &&
      route.mobility === "ground" &&
      route.expected === "arrive" &&
      route.required &&
      route.bidirectional &&
      route.tolerance > 0 &&
      route.tolerance <= 0.45 &&
      near(game?.points[route.from], w.start) &&
      near(game?.points[route.to], w.point);
    const completed = (direction: string) => {
      const hits = checks.filter((c) => c.id === "route:" + id + ":" + direction);
      const evidence = hits[0]?.evidence as
        { arrived?: boolean; orderSubmitted?: boolean; type?: string } | undefined;
      return (
        hits.length === 1 &&
        hits[0].status === "passed" &&
        evidence?.arrived === true &&
        evidence.orderSubmitted === true &&
        evidence.type === "Marine"
      );
    };
    const forward = completed("forward"),
      reverse = completed("reverse");
    return {
      id,
      group: w.group,
      court: w.court,
      workplace: w.id,
      point: w.point,
      matched,
      forward,
      reverse,
      confirmed: matched && forward && reverse,
    };
  });
}
