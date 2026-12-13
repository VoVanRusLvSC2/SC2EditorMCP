import type { DecorPalette } from "../placement/decorPalette.js";
import type { PlacementObject } from "../placement/types.js";
import { measuredMemberGeometry } from "../placement/compositionGeometry.js";
import { areaDistance } from "../../core/geometry.js";
import type { TerrainState } from "../terrain/operations.js";
import type { FitCourtDecor } from "./operationalCourts.js";
import type { Point2 } from "../terrain/types.js";
import { facilityPassageDistance, facilitySpaceDistance, perimeterBlocks } from "./facility.js";
import { routeEdgeDistance, type WorldLayout, type WorldSpec } from "./plan.js";
import { riverDepth, roomDistance, type Structures } from "./structures.js";

type Reservation = Point2 & { radius: number; group?:string };
type Group = WorldLayout["decorGroups"][number];
type ResolveModel = (id: string, variation: number) => Promise<Awaited<ReturnType<DecorPalette["resolve"]>> | undefined>;
const sideAngles = { front: 0, left: Math.PI / 2, back: Math.PI, right: -Math.PI / 2 };
type DecorPose = { center: Point2; angle: number };

export function decorPlacementFrame(rule: Group["placement"], zone: Point2, placed: Map<string, DecorPose>) {
  if (rule.kind === "anchor") {
    const axis = rule.heading * Math.PI / 180;
    return { ideal: { x: zone.x + rule.offset.x, y: zone.y + rule.offset.y }, axis, facing: () => axis };
  }
  const parent = placed.get(rule.target)!;
  const axis = parent.angle + sideAngles[rule.side];
  return { ideal: offset(parent.center, axis, rule.distance), axis, parent, facing: (p: Point2) => {
    if (rule.facing === "match") return parent.angle;
    const bearing = Math.atan2(p.y - parent.center.y, p.x - parent.center.x);
    return rule.facing === "toward" ? bearing + Math.PI : bearing;
  } };
}

export function dominantMaterial(surface: TerrainState, x: number, y: number) {
  const weights = surface.masks!.weights(Math.floor(x * 8), Math.floor(y * 8));
  const slot = weights.indexOf(Math.max(...weights));
  const bank = surface.descriptor.blockSet(Math.floor(x), Math.floor(y));
  return surface.syncTextures!.names[8 * bank + slot];
}

function offset(origin: Point2, angle: number, forward: number, left = 0): Point2 {
  const c = Math.cos(angle), s = Math.sin(angle);
  return { x: origin.x + c * forward - s * left, y: origin.y + s * forward + c * left };
}

function normalize(angle: number) {
  const turn = Math.PI * 2;
  return ((angle % turn) + turn) % turn;
}

function *nearby(center: Point2, tolerance: number, heading: number) {
  yield center;
  for (let radius = Math.min(0.5, tolerance); radius > 0; radius = Math.min(radius + 0.5, tolerance)) {
    for (let i = 0; i < 8; i++) yield offset(center, heading + i * Math.PI / 4, radius);
    if (radius === tolerance) break;
  }
}

function rowOffsets(count: number, formation: Group["formation"], spacing: number) {
  const columns = formation === "row" ? count : Math.ceil(Math.sqrt(count));
  const rows = Math.ceil(count / columns);
  return Array.from({ length: count }, (_, i) => {
    const row = Math.floor(i / columns);
    const inRow = Math.min(columns, count - row * columns);
    return {
      forward: ((rows - 1) / 2 - row) * spacing,
      left: ((inRow - 1) / 2 - (i % columns)) * spacing,
    };
  });
}

/** Place the first pivot at the anchor. Each following bounding face starts at
 * the previous face plus the specified gap along the group's forward axis. */
export function measuredRunOffsets(items: ReadonlyArray<{
  min: readonly number[]; max: readonly number[]; member: { rotationOffset: number };
}>, gap: number, minPivotDistance?: number) {
  let end = 0, centerline = 0, lastForward = 0, lastLeft = 0;
  return items.map(({ min, max, member }, index) => {
    const origin = { x: 0, y: 0 };
    const { corners } = measuredMemberGeometry(origin, 0, {
      offset: origin, rotation: member.rotationOffset * Math.PI / 180, scale: 1,
      boundsFrame: "member", horizontalBounds: { minX: min[0], maxX: max[0], minY: min[1], maxY: max[1] },
    });
    const xs = corners.map(p => p.x), ys = corners.map(p => p.y);
    const middle = (Math.min(...ys) + Math.max(...ys)) / 2;
    if (index === 0) centerline = middle;
    const left = centerline - middle;
    let forward = index === 0 ? 0 : end + gap - Math.min(...xs);
    if (index && minPivotDistance) {
      // Respect the measured distance between adjacent pivots without
      // sacrificing the clear gap between rotated model bounds.
      const along = Math.sqrt(Math.max(0, minPivotDistance ** 2 - (left - lastLeft) ** 2));
      forward = Math.max(forward, lastForward + along);
    }
    end = forward + Math.max(...xs);
    lastForward = forward;
    lastLeft = left;
    return { forward, left };
  });
}

export async function placeLinkedDecor(
  spec: WorldSpec,
  layout: WorldLayout,
  structures: Structures,
  surface: TerrainState,
  resolveModel: ResolveModel,
  used: Reservation[],
  fitCourtDecor?: FitCourtDecor,
) {
  const objects: PlacementObject[] = [];
  const groups: {
    id: string; zone: string; center: Point2; heading: number; count: number; actors: string[];
    material?: string; relation?: { target: string; side: keyof typeof sideAngles; distance: number; actualDistance: number };
  }[] = [];
  const placed = new Map<string, { center: Point2; angle: number }>();
  const protectedCenters = layout.zones.filter(zone => spec.starts.includes(zone.id) || spec.objective === zone.id);
  for (const group of layout.decorGroups) {
    const zoneIndex = layout.zones.findIndex(zone => zone.id === group.zone);
    const zone = layout.zones[zoneIndex];
    const items = [];
    for (const member of group.members) {
      const model = await resolveModel(member.actor, member.variation);
      if (!model) throw Error(`WORLD_DECOR_GROUP_ASSET_UNAVAILABLE: ${group.id}/${member.actor}/${member.variation}`);
      const { min, max } = model.measured.measurement.bounds;
      const radius = Math.max(0.25, Math.hypot(
        Math.max(Math.abs(min[0]), Math.abs(max[0])),
        Math.max(Math.abs(min[1]), Math.abs(max[1])),
      ));
      const align = member.alignLongAxis && max[1] - min[1] > max[0] - min[0];
      const oriented = align ? { ...member, rotationOffset: member.rotationOffset + 90 } : member;
      for (let i = 0; i < member.count; i++) items.push({ member: oriented, model, radius, min, max });
    }
    const spacing = 2 * Math.max(...items.map(item => item.radius)) + group.gap;
    const formation = group.formation === "run" ? measuredRunOffsets(items, group.gap, group.minPivotDistance)
      : rowOffsets(items.length, group.formation, spacing);
    const rule = group.placement;
    const { parent, axis, ideal, facing } = decorPlacementFrame(rule, zone.center, placed);

    for (const center of nearby(ideal, group.tolerance, axis)) {
      if (parent && (center.x - parent.center.x) * Math.cos(axis) +
          (center.y - parent.center.y) * Math.sin(axis) <= 0) continue;
      const angle = facing(center);
      const candidates = [];
      for (const [i, item] of items.entries()) {
        const p = offset(center, angle, formation[i].forward, formation[i].left);
        const { radius } = item;
        if (Math.min(p.x, p.y, spec.width - p.x, spec.height - p.y) < radius + 2 ||
            layout.blocks[Math.floor(p.y / 8) * (spec.width / 8) + Math.floor(p.x / 8)] !== zoneIndex ||
            protectedCenters.some(site => Math.hypot(site.center.x - p.x, site.center.y - p.y) < radius + 2.5) ||
            used.some(o => Math.hypot(o.x - p.x, o.y - p.y) < o.radius + radius) ||
            layout.routes.some(route => routeEdgeDistance(p, route) < radius + 0.5) ||
            structures.perimeter.some(edge => perimeterBlocks(edge, p, radius)) ||
            structures.chambers.some(room => Math.abs(roomDistance(room, p.x, p.y)) < radius + 0.5) ||
            structures.facility.passages.some(path => facilityPassageDistance(path, p) < radius + 0.5) ||
            structures.facility.spaces.some(space => Math.abs(facilitySpaceDistance(space, p)) < radius) ||
            structures.facility.terraces.some(terrace => Math.abs(areaDistance(terrace.area, p)) < radius)) break;
        const floor = surface.heights.sample(p);
        const rotation = normalize(angle + item.member.rotationOffset * Math.PI / 180);
        const footprint = [p, ...[item.min[0], item.max[0]].flatMap(x =>
          [item.min[1], item.max[1]].map(y => offset(p, rotation, x, y)))];
        if (floor.slope > 0.3 || (group.material && dominantMaterial(surface, p.x, p.y) !== group.material) ||
            footprint.some(q => surface.visibility?.hidden(Math.floor(q.x), Math.floor(q.y)) ||
              riverDepth(q.x, q.y, structures) > 0.1 ||
              Math.abs(surface.heights.sample(q).height - floor.height) > 0.65)) break;
        candidates.push({ p, item, rotation, height: floor.height });
      }
      if (candidates.length !== items.length ||
          fitCourtDecor?.(candidates.map(({ p, item }) => ({ ...p, radius: item.radius }))) === false) continue;
      for (const { p, item, rotation, height } of candidates) {
        const actor = item.model.actor.id;
        const tint = zone.decorTints?.[actor];
        objects.push({
          kind: "Doodad", catalogId: actor, variation: item.member.variation,
          position: { ...p, z: height }, rotation, flags: { HeightAbsolute: "1" },
          ...(tint ? { tint } : {}),
        });
        used.push({ ...p, radius: item.radius, group:group.id });
      }
      placed.set(group.id, { center, angle });
      groups.push({
        id: group.id, zone: group.zone, center, heading: normalize(angle) * 180 / Math.PI,
        count: items.length, actors: [...new Set(items.map(item => item.model.actor.id))],
        ...(group.material ? { material: group.material } : {}),
        ...(rule.kind === "relative" ? { relation: {
          target: rule.target, side: rule.side, distance: rule.distance,
          actualDistance: Math.hypot(center.x - parent!.center.x, center.y - parent!.center.y),
        } } : {}),
      });
      break;
    }
    if (!placed.has(group.id)) throw Error(`WORLD_DECOR_GROUP_NO_CLEARANCE: ${group.id}/${group.material ?? "any material"}`);
  }
  return { objects, groups };
}
