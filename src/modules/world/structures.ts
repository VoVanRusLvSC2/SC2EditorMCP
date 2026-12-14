import { areaDistance, segmentDistance, valueNoise } from "../../core/geometry.js";
import { modelRotation } from "../../mission-sdk.js";
import type { DecorPalette } from "../placement/decorPalette.js";
import type { PlacementObject, Position3 } from "../placement/types.js";
import type { Point2, TerrainOperation } from "../terrain/types.js";
import type { GuiRequest, GuiValue } from "../trigger/authoring.js";
import { poolWater } from "./campaignPools.js";
import { wallCourseHeight, wallSections } from "./composition.js";
import {
  facilityFace,
  facilityPassageDistance,
  facilitySides,
  facilitySpaceDistance,
  onFacilityStair,
  partitionDistance,
  partitionSpans,
  terraceFace,
} from "./facility.js";
import { measuredFacing } from "./facings.js";
import type { FloorJoint } from "./floorJoints.js";
import { routeEdgeDistance, type WorldSpec } from "./plan.js";
import { createRoomDresser, loadRoomRecipes } from "./roomDressing.js";

import { riverDepth, riverHeight, shorelineWidth, Structures } from "./structureLayout.js";
export {
  riverDepth,
  roomDistance,
  shorelineWeight,
  shorelineWidth,
  structureLayout,
  Structures,
  worldPathing,
} from "./structureLayout.js";

export async function structureObjects(
  s: Structures,
  palette: DecorPalette,
  pointOnGround: (point: Point2) => Position3,
  floorJoints: FloorJoint[] = [],
) {
  const roomShellsStage = await placeRoomShells(s, palette, pointOnGround, floorJoints);
  const structuralEdgesStage = await fitStructuralEdges(roomShellsStage);
  const facilityInteriorsStage = await placeFacilityInteriors(structuralEdgesStage);
  const rampSupportsStage = await placeRampSupports(facilityInteriorsStage);
  const {
    panel, pointAt, passages, objects, reserved, edgeObjects, doors, facilityObjects, roomCompositions,
    perimeterObjects, rampFlanks, floorJointObjects
  } = rampSupportsStage;
  for (const edge of s.edges) {
    const model = await panel(edge.actor);
    const angle = Math.atan2(edge.to.y - edge.from.y, edge.to.x - edge.from.x);
    const length = Math.hypot(edge.to.x - edge.from.x, edge.to.y - edge.from.y);
    const pieces = Math.ceil(length / edge.spacing);
    const vertical = edge.from.x === edge.to.x;
    let count = 0;
    for (let i = 0; i < pieces; i++) {
      const jitter = (channel: number) => edge.roughness * valueNoise(i, channel, edge.seed);
      const p = pointAt(edge.from, edge.to, (i + 0.5 + 0.23 * jitter(0)) / pieces);
      p.x -= Math.sin(angle) * jitter(1);
      p.y += Math.cos(angle) * jitter(1);
      const height = edge.height * (1 + 0.48 * jitter(2));
      const depth = edge.depth * (1 + 0.24 * jitter(3));
      const span = (length / pieces) * (1.03 + 0.29 * jitter(4));
      const radius = Math.max(depth, span) / 2;
      if (
        !edge.gated &&
        (s.routes.some((route) => routeEdgeDistance(p, route) < radius + 1) ||
          passages.some((passage) => facilityPassageDistance(passage, p) < radius + 1))
      )
        continue;
      const foot = edge.area
        ? {
            x: p.x + (vertical ? -Math.sign(edge.ledge) * 1.25 : 0),
            y: p.y + (vertical ? 0 : -Math.sign(edge.ledge) * 1.25),
          }
        : p;
      const position = { ...p, z: pointOnGround(foot).z - Math.min(0.38, height / 3) };
      const face = edge.area && (vertical ? edge.ledge < 0 : edge.ledge > 0);
      objects.push(
        fittedPanel(
          model,
          position,
          vertical,
          span,
          panelLength(model),
          { height, depth, reverse: !!face },
          angle + 0.53 * jitter(5),
        ),
      );
      reserved.push({ ...p, radius });
      count++;
    }
    edgeObjects.push({ zone: edge.zone, count });
  }
  for (const b of s.crossings) {
    const shore = b.route.shoreline;
    if (!shore) continue;
    const models = await Promise.all([...new Set(shore.rockActors)].map(panel));
    const across = b.alongY ? s.width : s.height;
    const center = b.alongY ? b.center.x : b.center.y;
    for (const side of [-1, 1]) {
      const positionAt = (along: number, land: number) => {
        const axis = b.start + 4 + side * (shorelineWidth(b, along) + land);
        return b.alongY ? { x: along, y: axis } : { x: axis, y: along };
      };
      for (let i = 0; i < Math.floor(across / 5); i++) {
        const n = valueNoise(i * 0.7, side, b.seed);
        const at = 4 + i * 5 + n * 1.4;
        if (at < 4 || at > across - 4 || Math.abs(at - center) < 6 || (n < -0.3 && i % 3)) continue;
        const point = positionAt(at, 0.35 + n * 1.2);
        const model = models[(i + Number(side > 0)) % models.length];
        const position = pointOnGround(point);
        const large = Math.abs(at - center) < 20 && i % 3 === 0;
        objects.push(
          fittedPanel(
            model,
            { ...position, z: position.z - 0.45 },
            !b.alongY,
            large ? 5.6 : 3.65 + n,
            panelLength(model),
            {
              height: (large ? 2.5 : 1.36) + n * 0.52,
              depth: 2.9 + n,
              reverse: side * b.builtSide < 0,
            },
            (b.alongY ? 0 : Math.PI / 2) + n * 0.35,
          ),
        );
        reserved.push({ ...point, radius: large ? 2.7 : 1.9 });
      }
    }
  }
  for (const landmark of s.landmarks) {
    const actor = await palette.resolve({
      id: landmark.actor,
      variation: landmark.variation ?? 0,
      preview: false,
    });
    if (riverDepth(landmark.x, landmark.y, s) > 0.1)
      throw Error("WORLD_LANDMARK_IN_WATER: " + landmark.actor);
    const { min, max } = actor.measured.measurement.bounds;
    const radius = Math.hypot(
      Math.max(Math.abs(min[0]), Math.abs(max[0])),
      Math.max(Math.abs(min[1]), Math.abs(max[1])),
    );
    const rule = measuredFacing(landmark.actor, actor.variation ?? 0, s.measuredFacings);
    if (
      landmark.face &&
      (!rule || Math.hypot(landmark.face.x - landmark.x, landmark.face.y - landmark.y) < 0.01)
    )
      throw Error("WORLD_LANDMARK_FACING_UNRESOLVED: " + landmark.actor);
    reserved.push({ x: landmark.x, y: landmark.y, radius });
    objects.push({
      kind: "Doodad",
      catalogId: actor.actor.id,
      variation: actor.variation,
      position: pointOnGround(landmark),
      ...(landmark.face && rule
        ? {
            rotation: modelRotation(
              Math.atan2(landmark.face.y - landmark.y, landmark.face.x - landmark.x),
              rule.frontDegrees,
            ),
          }
        : {}),
      flags: { HeightAbsolute: "1" },
    });
  }
  return {
    objects,
    doors,
    reserved,
    edgeObjects,
    facilityObjects,
    roomCompositions,
    perimeterObjects,
    rampFlanks,
    floorJointObjects: [...floorJointObjects].map(([zone, count]) => ({ zone, count })),
  };
}
type Panel = Awaited<ReturnType<DecorPalette["resolve"]>>;

function panelLength(model: Panel) {
  const { width, depth } = model.measured.measurement.dimensions;
  const length = Math.max(width, depth);
  if (!Number.isFinite(length) || length < 0.25)
    throw Error("WORLD_INVALID_PANEL_MODEL: " + model.actor.id);
  return length;
}

function wallPanels(
  model: Panel,
  position: Position3,
  vertical: boolean,
  span: number,
  length: number,
  faces: "single" | "double",
  size?: { height: number; depth: number },
) {
  if (faces === "single")
    return [
      fittedPanel(model, position, vertical, span, length, size && { ...size, reverse: false }),
    ];
  const { width, depth, height } = model.measured.measurement.dimensions;
  const halfDepth = (size?.depth ?? Math.max(0.35, Math.min(width, depth))) / 2;
  return [-1, 1].map((side) => {
    const shift = side * (halfDepth / 2 + 0.015);
    const center = {
      x: position.x + (vertical ? shift : 0),
      y: position.y - (vertical ? 0 : shift),
      z: position.z,
    };
    return fittedPanel(model, center, vertical, span, length, {
      height: size?.height ?? height,
      depth: halfDepth,
      reverse: side < 0,
    });
  });
}

export function fittedPanel(
  model: Panel,
  position: Position3,
  vertical: boolean,
  span: number,
  length: number,
  lining?: { height: number; depth: number; reverse: boolean },
  angle = vertical ? Math.PI / 2 : 0,
): PlacementObject {
  const { center, dimensions, bounds } = model.measured.measurement;
  const alongX = dimensions.width >= dimensions.depth;
  const stretch = span / length;
  const rotation = angle - (alongX ? 0 : Math.PI / 2) + (lining?.reverse ? Math.PI : 0);
  const cross = lining
    ? lining.depth / Math.max(0.25, Math.min(dimensions.width, dimensions.depth))
    : 1;
  const sz = lining ? lining.height / Math.max(0.25, dimensions.height) : 1;
  const sx = alongX ? stretch : cross;
  const sy = alongX ? cross : stretch;
  return {
    kind: "Doodad",
    catalogId: model.actor.id,
    position: {
      x: position.x - (center[0] * sx * Math.cos(rotation) - center[1] * sy * Math.sin(rotation)),
      y: position.y - (center[0] * sx * Math.sin(rotation) + center[1] * sy * Math.cos(rotation)),
      z: lining ? position.z - bounds.min[2] * sz : position.z,
    },
    scale: { x: sx, y: sy, z: sz },
    rotation,
    flags: { HeightAbsolute: "1" },
  };
}

export function waterOperations(spec: WorldSpec, structures: Structures): TerrainOperation[] {
  const tileSet = spec.zones[0].tileSet;
  const parent =
    tileSet === "Redstone" ||
    tileSet === "BelShir" ||
    tileSet === "Tarsonis" ||
    tileSet === "PortZion"
      ? tileSet
      : "Agria";
  const basins = poolWater(
    structures.pools,
    parent,
    spec.width,
    spec.height,
    spec.portLandscape?.lighting === "campaign",
  );
  if (!structures.crossings.length) return basins;
  return [
    ...basins,
    { op: "water.material", id: "WorldRiverWater", parent: "Agria", height: riverHeight },
    ...structures.crossings.map((b) => {
      const margin = b.route.shoreline ? 8 : 0;
      return {
        op: "water.create" as const,
        template: "WorldRiverWater",
        area: {
          type: "rectangle" as const,
          minX: b.alongY ? 0 : b.start - margin,
          minY: b.alongY ? b.start - margin : 0,
          maxX: b.alongY ? spec.width : b.start + 8 + margin,
          maxY: b.alongY ? b.start + 8 + margin : spec.height,
        },
      };
    }),
  ];
}
export function gateRequests(
  gates: { id: number; position: Point2 }[],
  units: number[],
): GuiRequest[] {
  const fixed = (value: number): GuiValue => ({ kind: "literal", type: "fixed", value });
  const call = (name: string, args: Record<string, GuiValue>): GuiValue => ({
    kind: "call",
    function: name,
    args,
  });
  const p = (name: string): GuiValue => ({ kind: "preset", name });
  return gates.flatMap((g) =>
    [...units.map((id) => [id]), units].map((observed, index): GuiRequest => {
      const lower = index < units.length;
      const distances = observed.map((id) =>
        call("DistanceBetweenPoints", {
          p1: call("UnitGetPosition", { u: { kind: "unit", objectId: id } }),
          p2: call("Point", { x: fixed(g.position.x), y: fixed(g.position.y) }),
        }),
      );
      return {
        create: { identifier: "WorldGate" + g.id + (lower ? "Open" + index : "Close") },
        calls: [
          {
            kind: "Event" as const,
            function: "TriggerAddEventTimePeriodic",
            args: { dur: fixed(1), timeType: p("game") },
          },
          ...distances.map((distance) => ({
            kind: "Condition" as const,
            function: "Comparison",
            args: { val1: distance, op: p(lower ? "lt" : "gt"), val2: fixed(lower ? 5 : 7) },
          })),
          {
            kind: "Action" as const,
            function: "UnitIssueOrder",
            args: {
              u: { kind: "unit" as const, objectId: g.id },
              queue: p("replace"),
              ord: call("Order", {
                abilCmd: call("AbilityCommand", {
                  ability: {
                    kind: "gamelink",
                    domain: "Abil",
                    id: lower ? "SupplyDepotLower" : "SupplyDepotRaise",
                  },
                  command: { kind: "literal", type: "int", value: 0 },
                }),
              }),
            },
          },
        ],
      };
    }),
  );
}


async function placeRoomShells(
  s: Structures,
  palette: DecorPalette,
  pointOnGround: (point: Point2) => Position3,
  floorJoints: FloorJoint[] = [],) {
  const objects: PlacementObject[] = [];
  const doors: Point2[] = [];
  for (const c of s.chambers) {
    const model = await palette.resolve({
      id: c.wallActor ?? "MoebiusLabWallCap",
      variation: 0,
      preview: false,
    });
    const length = panelLength(model);
    for (const vertical of [false, true])
      for (const side of [-1, 1]) {
        const fixed = vertical ? c.c.x + side * c.hx : c.c.y + side * c.hy;
        const extent = vertical ? c.hy : c.hx;
        const axis = vertical ? c.c.y : c.c.x;
        const openings = c.gates
          .filter((g) => (vertical ? g.x : g.y) === fixed)
          .map((g) => {
            const at = vertical ? g.y : g.x;
            const half = g.width / 2 + (g.door && !g.doorActor ? 0.35 : 0);
            return { min: at - half, max: at + half };
          })
          .sort((a, b) => a.min - b.min);
        let start = axis - extent;
        const end = axis + extent;
        for (const opening of [...openings, { min: end, max: end }]) {
          const span = Math.min(end, opening.min) - start;
          const pieces = Math.ceil(span / length);
          for (let i = 0; i < pieces; i++) {
            const step = span / pieces;
            const at = start + (i + 0.5) * step;
            const point = vertical ? { x: fixed, y: at } : { x: at, y: fixed };
            objects.push(fittedPanel(model, pointOnGround(point), vertical, step, length));
          }
          start = Math.max(start, opening.max);
        }
      }
    for (const gate of c.gates.filter((g) => g.door)) {
      if (gate.doorActor) {
        const panel = await palette.resolve({ id: gate.doorActor, variation: 0, preview: false });
        objects.push(
          fittedPanel(panel, pointOnGround(gate), gate.vertical, gate.width, panelLength(panel)),
        );
      } else {
        doors.push(gate);
      }
    }
  }
  for (const b of s.crossings) {
    const failures: string[] = [];
    let m;
    for (const id of b.route.model
      ? [b.route.model]
      : [
          "KorhalBridge",
          "MarSaraBridge",
          "Aiur_Temple_BridgeSection",
          "ZerusLogBridge",
          "BattleStation_MechBridge",
        ]) {
      try {
        m = await palette.resolve({ id, variation: 0, preview: false });
        break;
      } catch (error) {
        failures.push(String(error));
      }
    }
    if (!m) throw Error("WORLD_BRIDGE_MODEL_UNAVAILABLE: " + failures.join(", "));
    const { dimensions, center } = m.measured.measurement;
    const [a, d] = b.route.points,
      angle = Math.atan2(d.y - a.y, d.x - a.x);
    const rotation = angle - (dimensions.width >= dimensions.depth ? 0 : Math.PI / 2);
    const compact = b.route.raisedBank && b.route.bankRise === 2;
    const framedSingle = b.route.raisedBank && !compact && s.embankments[0].shoreline?.framedSingle;
    const length = framedSingle ? 7 : compact ? 9 : 10;
    const shift = framedSingle
      ? s.embankments[0].inland * 1.5
      : compact
        ? s.embankments[0].inland * 0.5
        : 0;
    const target = b.alongY
      ? { ...b.center, y: b.center.y - shift }
      : { ...b.center, x: b.center.x - shift };
    const span = length / Math.max(Math.abs(Math.sin(angle)), Math.abs(Math.cos(angle)));
    const modelLength = Math.max(dimensions.width, dimensions.depth);
    const scale = span / modelLength;
    const cross = framedSingle ? 9 / modelLength : scale;
    const sx = dimensions.width >= dimensions.depth ? scale : cross;
    const sy = dimensions.width >= dimensions.depth ? cross : scale;
    objects.push({
      kind: "Doodad",
      catalogId: m.actor.id,
      scale: { x: sx, y: sy, z: cross },
      flags: { HeightAbsolute: "1" },
      rotation,
      position: {
        x: target.x - (center[0] * sx * Math.cos(rotation) - center[1] * sy * Math.sin(rotation)),
        y: target.y - (center[0] * sx * Math.sin(rotation) + center[1] * sy * Math.cos(rotation)),
        z: pointOnGround(target).z + 0.05,
      },
    });
  }
  for (const bank of s.embankments) {
    const shore = bank.shoreline;
    const at = (along: number, across: number) =>
      bank.alongY ? { x: along, y: across } : { x: across, y: along };
    const reverse = bank.alongY ? bank.inland < 0 : bank.inland > 0;
    if (shore) {
      const cap = bank.compact || shore.framedSingle;
      const wall = await palette.resolve({ id: shore.actor, variation: 0, preview: false });
      const length = panelLength(wall);
      const spans = bank.compact
        ? bank.steps[0].spans
        : [
            [2, shore.opening - shore.halfWidth],
            [shore.opening + shore.halfWidth, shore.limit - 2],
          ];
      for (const [from, to] of spans) {
        const pieces = Math.ceil((to - from) / length);
        for (let i = 0; i < pieces; i++) {
          const span = (to - from) / pieces;
          const along = from + span * (i + 0.5);
          const crest = pointOnGround(at(along, shore.edge + shore.inland)).z;
          const offset = cap ? 0.85 : 0.32;
          const bottom = cap ? riverHeight - 0.12 : crest - 1.1;
          const position = { ...at(along, shore.edge - shore.inland * offset), z: bottom };
          objects.push(
            fittedPanel(wall, position, !shore.alongY, span, length, {
              height: crest - bottom + 0.14,
              depth: cap ? 2.28 : 1.6,
              reverse,
            }),
          );
        }
      }
      if (shore.framedSingle) {
        for (const side of [-1, 1]) {
          const along = shore.opening + side * (shore.halfWidth + 0.17);
          const crest = pointOnGround(at(along, shore.edge + shore.inland)).z;
          const position = { ...at(along, shore.edge - shore.inland * 1.15), z: crest - 1.45 };
          objects.push(
            fittedPanel(wall, position, shore.alongY, 1.75, length, {
              height: 1.55,
              depth: 0.46,
              reverse: side > 0,
            }),
          );
        }
      }
    }
    const accents = await Promise.all(
      bank.cliffActors.map((id) => palette.resolve({ id, variation: 0, preview: false })),
    );
    for (const [tier, step] of bank.steps.entries())
      for (const [side, [from, to]] of step.spans.entries()) {
        if (!accents.length) continue;
        const groups = Math.floor((to - from) / 14);
        for (let i = 0; i < groups; i++) {
          const model = accents[(tier + side + i) % accents.length];
          const length = panelLength(model);
          const along = from + (to - from) * ((i + (side ? 0.65 : 0.4)) / groups);
          const crest = pointOnGround(at(along, step.face + bank.inland)).z;
          const offset = tier === 0 && shore && (bank.compact || shore.framedSingle) ? 2.15 : 1.22;
          const position = { ...at(along, step.face - bank.inland * offset), z: crest - 1.56 };
          objects.push(
            fittedPanel(model, position, !bank.alongY, Math.min(3.2, length), length, {
              height: 1.12,
              depth: 0.72,
              reverse,
            }),
          );
        }
      }
  }
  return { palette, floorJoints, pointOnGround, objects, s, doors };
}

async function fitStructuralEdges(stageInput: Awaited<ReturnType<typeof placeRoomShells>>) {
  const { palette, floorJoints, pointOnGround, objects, s, doors } = stageInput;
  const reserved: { x: number; y: number; radius: number }[] = [];
  const edgeObjects: { zone: string; count: number }[] = [];
  const pointAt = (from: Point2, to: Point2, t: number) => ({
    x: from.x + (to.x - from.x) * t,
    y: from.y + (to.y - from.y) * t,
  });
  const fitted = new Map<string, Panel>();
  const panel = async (id: string) => {
    if (!fitted.has(id))
      fitted.set(id, await palette.resolve({ id, variation: 0, preview: false }));
    return fitted.get(id)!;
  };
  const floorJointObjects = new Map<string, number>();
  for (const joint of floorJoints) {
    const { style, vertical, fixed, from, to } = joint;
    const model = await panel(style.actor);
    const length = panelLength(model);
    const count = Math.ceil((to - from) / style.segmentLength);
    const span = (to - from) / count;
    const point = (t: number, offset = 0) =>
      pointOnGround(vertical ? { x: fixed + offset, y: t } : { x: t, y: fixed + offset });
    for (let i = 0; i < count; i++) {
      const start = from + i * span;
      const mid = start + span / 2;
      const position = point(mid);
      if (
        [
          point(start + 0.08),
          point(start + span - 0.08),
          point(mid, -style.width / 2),
          point(mid, style.width / 2),
        ].some((sample) => Math.abs(sample.z - position.z) > 0.18)
      )
        continue;
      objects.push(
        fittedPanel(model, { ...position, z: position.z - 0.015 }, vertical, span, length, {
          height: style.height,
          depth: style.width,
          reverse: false,
        }),
      );
      floorJointObjects.set(joint.zone, (floorJointObjects.get(joint.zone) ?? 0) + 1);
    }
  }
  const perimeterObjects = [];
  for (const edge of s.perimeter) {
    const model = await panel(edge.style.actor);
    const length = panelLength(model);
    let sections = 0;
    const point = (at: number) =>
      pointOnGround(edge.vertical ? { x: edge.fixed, y: at } : { x: at, y: edge.fixed });
    for (const item of edge.spans) {
      const from = item.from - (item.from === edge.from ? edge.style.depth / 2 : 0);
      const to = item.to + (item.to === edge.to ? edge.style.depth / 2 : 0);
      const panels = wallSections(from, to, edge.style.spacing);
      const course = wallCourseHeight([
        point(item.from).z,
        ...panels.map((part) => point(part.center).z),
        point(item.to).z,
      ]);
      for (const part of panels) {
        const position = point(part.center);
        if (course !== undefined) position.z = course;
        objects.push(
          ...wallPanels(
            model,
            position,
            edge.vertical,
            part.span + 0.025,
            length,
            edge.style.faces,
            edge.style,
          ),
        );
        sections++;
      }
    }
    let corners = 0;
    if ("corners" in edge && edge.corners)
      for (const corner of edge.corners) {
        const cornerModel = await panel(corner.actor);
        const at = pointOnGround(corner.point);
        const size = cornerModel.measured.measurement.dimensions;
        const span = panelLength(cornerModel);
        objects.push(
          fittedPanel(
            cornerModel,
            at,
            false,
            span * corner.scale,
            span,
            {
              depth: Math.min(size.width, size.depth) * corner.scale,
              height: size.height * corner.scale,
              reverse: false,
            },
            corner.rotation,
          ),
        );
        corners++;
      }
    perimeterObjects.push({
      zone: edge.zone,
      side: edge.side,
      sections,
      backFaces: edge.style.faces === "double" ? sections : 0,
      ...(corners ? { corners } : {}),
    });
  }
  const spaces = s.facility.spaces;
  const passages = s.facility.passages;
  const passportSpaces = spaces.filter(
    ({ roomComposition }) => roomComposition && "activity" in roomComposition,
  );
  const roomCompositions: Array<
    Awaited<ReturnType<ReturnType<typeof createRoomDresser>>>["report"] & {
      zone: string;
      space: string;
    }
  > = [];
  const facilityObjects: {
    zone: string;
    space: string;
    role: string;
    wallSections: number;
    fixtures: number;
    partitionSections: number;
    backFaces: number;
  }[] = [];
  return {
    spaces, panel, pointOnGround, objects, s, passages, reserved, facilityObjects, passportSpaces,
    palette, pointAt, roomCompositions, edgeObjects, doors, perimeterObjects, floorJointObjects
  };
}

async function placeFacilityInteriors(stageInput: Awaited<ReturnType<typeof fitStructuralEdges>>) {
  const {
    spaces, panel, pointOnGround, objects, s, passages, reserved, facilityObjects, passportSpaces,
    palette, pointAt, roomCompositions, edgeObjects, doors, perimeterObjects, floorJointObjects
  } = stageInput;
  for (const space of spaces) {
    const receipt = {
      zone: space.zone,
      space: space.id,
      role: space.role,
      wallSections: 0,
      fixtures: 0,
      partitionSections: 0,
      backFaces: 0,
    };
    if (space.walls) {
      const model = await panel(space.walls.actor);
      const length = panelLength(model);
      for (const side of space.walls.sides) {
        const vertical = Boolean(facilitySides[side].x);
        const limit = (vertical ? space.height : space.width) / 2;
        const openings = space.openings
          .filter((o) => o.side === side)
          .sort((a, b) => a.offset - b.offset);
        let start = -limit;
        for (const end of [...openings, { offset: limit, width: 0 }]) {
          const span = end.offset - end.width / 2 - start;
          const pieces = Math.ceil(span / length);
          for (let i = 0; i < pieces; i++) {
            const step = span / pieces;
            const at = facilityFace(space, side, start + (i + 0.5) * step);
            const panels = wallPanels(
              model,
              pointOnGround(at),
              vertical,
              step,
              length,
              space.walls.faces ?? space.defaultWallFaces,
            );
            objects.push(...panels);
            receipt.backFaces += panels.length - 1;
            receipt.wallSections++;
          }
          start = end.offset + end.width / 2;
        }
      }
    }
    for (const part of space.partitions) {
      const model = await panel(part.actor);
      const length = panelLength(model);
      const vertical = part.from.x === part.to.x;
      for (const [from, to] of partitionSpans(part)) {
        const pieces = Math.ceil((to - from) / length);
        const step = (to - from) / pieces;
        for (let i = 0; i < pieces; i++) {
          const at = from + (i + 0.5) * step;
          const p = vertical ? { x: part.from.x, y: at } : { x: at, y: part.from.y };
          const panels = wallPanels(
            model,
            pointOnGround(p),
            vertical,
            step,
            length,
            part.faces ?? space.defaultWallFaces,
          );
          objects.push(...panels);
          receipt.backFaces += panels.length - 1;
          receipt.partitionSections++;
        }
      }
    }
    for (const row of space.fixtures) {
      const model = await panel(row.actor);
      const outward = facilitySides[row.side];
      const measured = measuredFacing(model.actor.id, model.variation ?? 0, s.measuredFacings);
      const { dimensions } = model.measured.measurement;
      const scale = row.scale ?? 1;
      const radius = (scale * Math.hypot(dimensions.width, dimensions.depth)) / 2;
      const clear = (p: Point2) => {
        const closeToPort = passages.some((pass) =>
          pass.ports.some(
            (port) =>
              port.space === space &&
              Math.hypot(p.x - port.point.x, p.y - port.point.y) < pass.width / 2 + radius,
          ),
        );
        return (
          facilitySpaceDistance(space, p) >= radius * 0.65 &&
          !space.partitions.some((part) => partitionDistance(part, p) < 0.65 * radius + 0.35) &&
          !s.facility.terraces.some(
            (t) =>
              Math.abs(areaDistance(t.footprint ?? t.area, p)) < 1 + 0.45 * radius ||
              t.stairs.some((stair) => onFacilityStair(stair, p, 0.45 * radius)),
          ) &&
          !closeToPort &&
          !(space.aisles ?? []).some(
            ({ from, to, width }) => segmentDistance(p, from, to) < width / 2 + radius,
          ) &&
          !s.routes.some((route) => routeEdgeDistance(p, route) < radius) &&
          !reserved.some(
            (old) => Math.hypot(p.x - old.x, p.y - old.y) < (radius + old.radius) * 0.75,
          )
        );
      };
      const offsets = row.adaptive ? [0, -2, 2, -4, 4, -6, 6, -8, 8] : [0];
      const inset = Math.max(row.inset, measured?.standOff ?? 0);
      const insets = row.adaptive
        ? [inset, inset - 2, inset + 2].filter((n) => n >= (measured?.standOff ?? 0))
        : [inset];
      for (let i = 0; i < row.count; i++) {
        const along = row.offset + (i - (row.count - 1) / 2) * row.spacing;
        const candidates = insets.flatMap((inset) =>
          offsets.map((offset) => {
            const at = facilityFace(space, row.side, along + offset);
            return { x: at.x - outward.x * inset, y: at.y - outward.y * inset };
          }),
        );
        const p = candidates.find(clear);
        if (!p) throw Error("WORLD_FACILITY_FIXTURE_CLEARANCE: " + space.id + "/" + row.actor);
        const position = pointOnGround(p);
        position.z += measured?.height ?? 0;
        objects.push({
          kind: "Doodad",
          catalogId: model.actor.id,
          variation: model.variation,
          position,
          ...(scale === 1 ? {} : { scale: { x: scale, y: scale, z: scale } }),
          flags: { HeightAbsolute: "1" },
          rotation:
            row.rotation === undefined
              ? measured
                ? modelRotation(Math.atan2(-outward.y, -outward.x), measured.frontDegrees)
                : Math.atan2(-outward.y, -outward.x)
              : (row.rotation * Math.PI) / 180,
        });
        reserved.push({ ...p, radius });
        receipt.fixtures++;
      }
    }
    facilityObjects.push(receipt);
  }
  if (passportSpaces.length) {
    const { recipes } = await loadRoomRecipes();
    const dress = createRoomDresser(palette, recipes, s.measuredFacings);
    const routes = [
      ...s.routes.map((route) => ({
        id: route.from + "/" + route.to,
        points: route.points,
        width: route.width,
      })),
      ...passages.map((passage) => ({
        id: passage.id,
        points: passage.points,
        width: passage.width,
      })),
    ];
    for (const space of passportSpaces) {
      const passport = space.roomComposition;
      if (!passport || !("activity" in passport)) continue;
      const fitted = await dress(space, passport, s.facility, routes, reserved, pointOnGround);
      objects.push(...fitted.objects);
      const outline = fitted.report.postOutline;
      const decal = fitted.report.postDecal;
      const jointStyle = s.facility.grounds.find(({ zone }) => zone === space.zone)?.floorJoints;
      if (decal) {
        objects.push({
          kind: "Doodad",
          catalogId: decal.actor,
          variation: decal.variation,
          position: decal.position,
          scale: { x: decal.scale, y: decal.scale, z: decal.scale },
          flags: { HeightAbsolute: "1" },
        });
      } else if (outline && jointStyle) {
        const trim = await panel(jointStyle.actor);
        for (const [i, a] of outline.entries()) {
          const b = outline[(i + 1) % outline.length];
          const mid = pointOnGround(pointAt(a, b, 0.5));
          const span = Math.hypot(b.x - a.x, b.y - a.y);
          objects.push(
            fittedPanel(
              trim,
              { ...mid, z: mid.z - 0.015 },
              false,
              span + 0.025,
              panelLength(trim),
              { height: jointStyle.height, depth: jointStyle.width, reverse: false },
              Math.atan2(b.y - a.y, b.x - a.x),
            ),
          );
        }
      }
      reserved.push(
        ...fitted.footprints.map(({ minX, minY, maxX, maxY }) => ({
          x: (minX + maxX) / 2,
          y: (minY + maxY) / 2,
          radius: Math.hypot(maxX - minX, maxY - minY) / 2,
        })),
      );
      const receipt = facilityObjects.find(
        ({ zone, space: id }) => zone === space.zone && id === space.id,
      )!;
      receipt.fixtures += fitted.objects.length;
      roomCompositions.push({ zone: space.zone, space: space.id, ...fitted.report });
    }
  }
  return {
    s, panel, pointOnGround, objects, reserved, passages, pointAt, edgeObjects, doors, facilityObjects,
    roomCompositions, perimeterObjects, floorJointObjects
  };
}

async function placeRampSupports(stageInput: Awaited<ReturnType<typeof placeFacilityInteriors>>) {
  const {
    s, panel, pointOnGround, objects, reserved, passages, pointAt, edgeObjects, doors, facilityObjects,
    roomCompositions, perimeterObjects, floorJointObjects
  } = stageInput;
  const rampFlanks: {
    zone: string;
    terrace: string;
    center: Point2;
    buttresses: Point2[];
    lights: Point2[];
  }[] = [];
  for (const terrace of s.facility.terraces) {
    for (const stair of terrace.stairs) {
      const inward = facilitySides[stair.direction];
      if (stair.flanks) {
        const { wallActor, lightActor, span, depth, height, gap } = stair.flanks;
        const wall = await panel(wallActor),
          light = await panel(lightActor);
        const lightSize = light.measured.measurement.dimensions;
        const lightRadius = Math.hypot(lightSize.width, lightSize.depth) / 2;
        if (lightRadius > gap + depth / 2)
          throw Error(`WORLD_RAMP_LIGHT_CLEARANCE: ${terrace.id}/${stair.side}`);
        const flank = {
          zone: terrace.zone,
          terrace: terrace.id,
          center: stair.center,
          buttresses: [] as Point2[],
          lights: [] as Point2[],
        };
        const count = Math.ceil(span / (depth / 2));
        for (const side of [-1, 1]) {
          const across = side * (2 + gap + depth / 2);
          const at = {
            x: stair.center.x - inward.y * across,
            y: stair.center.y + inward.x * across,
          };
          const foot = pointOnGround(at);
          objects.push(
            fittedPanel(wall, foot, Boolean(inward.y), span, panelLength(wall), {
              depth,
              height,
              reverse: side > 0,
            }),
          );
          const lightAt = {
            x: at.x - inward.x * (span / 2 - 0.35),
            y: at.y - inward.y * (span / 2 - 0.35),
          };
          objects.push({
            kind: "Doodad",
            catalogId: light.actor.id,
            variation: light.variation,
            position: { ...lightAt, z: foot.z + height + 0.05 },
            flags: { HeightAbsolute: "1" },
          });
          for (let i = 0; i <= count; i++) {
            const step = (i / count - 0.5) * span;
            const p = { x: at.x + inward.x * step, y: at.y + inward.y * step };
            if (s.routes.some((route) => routeEdgeDistance(p, route) < depth / 2 + 0.2))
              throw Error(`WORLD_RAMP_FLANK_BLOCKS_ROAD: ${terrace.id}/${stair.side}`);
            reserved.push({ ...p, radius: depth / 2 + 0.1 });
          }
          flank.buttresses.push(at);
          flank.lights.push(lightAt);
        }
        rampFlanks.push(flank);
      }
      if (!stair.treadActor) continue;
      const model = await panel(stair.treadActor);
      for (let i = 0; i < 5; i++) {
        const along = (i - 2) * 0.72;
        const p = pointOnGround({
          x: stair.center.x + inward.x * along,
          y: stair.center.y + inward.y * along,
        });
        objects.push(
          fittedPanel(model, { ...p, z: p.z - 0.06 }, Boolean(inward.x), 3.65, panelLength(model), {
            height: 0.22,
            depth: 0.64,
            reverse: false,
          }),
        );
      }
    }
    if (!terrace.faceActor) continue;
    const model = await panel(terrace.faceActor);
    const length = panelLength(model);
    for (const side of ["south", "east", "north", "west"] as const) {
      const face = terraceFace(terrace.area, side, terrace.cornerCut);
      const outward = facilitySides[side];
      const square = terrace.faceStyle === "square";
      const offset = square ? 1.15 : 0.9;
      const stairGap = square ? 2.18 : 2.7;
      const gaps = terrace.stairs
        .filter((stair) => stair.side === side)
        .map((stair) => stair.at)
        .sort((a, b) => a - b);
      const capHeight =
        square && gaps.length
          ? pointOnGround({
              x: (terrace.area.minX + terrace.area.maxX) / 2,
              y: (terrace.area.minY + terrace.area.maxY) / 2,
            }).z + 0.08
          : undefined;
      let from = face.from + (square ? -offset : 0.6);
      const edge = face.to + (square ? offset : -0.6);
      for (const gap of [...gaps, edge + stairGap]) {
        const end = gap - stairGap;
        const pieces = Math.ceil((end - from) / length);
        for (let i = 0; i < pieces; i++) {
          const span = (end - from) / pieces;
          const along = from + (i + 0.5) * span;
          const p = face.vertical ? { x: face.fixed, y: along } : { x: along, y: face.fixed };
          const foot = pointOnGround({ x: p.x + 2 * outward.x, y: p.y + 2 * outward.y });
          objects.push(
            fittedPanel(
              model,
              {
                x: p.x + offset * outward.x,
                y: p.y + offset * outward.y,
                z: capHeight === undefined ? foot.z - 0.1 : capHeight - 2.18,
              },
              face.vertical,
              span,
              length,
              { height: 2.05, depth: 0.85, reverse: side === "east" || side === "south" },
            ),
          );
          if (capHeight !== undefined)
            objects.push(
              fittedPanel(
                model,
                {
                  x: p.x + 0.2 * outward.x,
                  y: p.y + 0.2 * outward.y,
                  z: capHeight,
                },
                face.vertical,
                span,
                length,
                { height: 0.16, depth: 2.8, reverse: side !== "east" && side !== "south" },
              ),
            );
        }
        from = gap + stairGap;
      }
    }
  }
  for (const link of passages)
    for (const port of link.ports) {
      const normal = facilitySides[port.side];
      if (link.threshold) {
        const model = await panel(link.threshold);
        objects.push(
          fittedPanel(
            model,
            pointOnGround(port.point),
            Boolean(normal.x),
            link.width,
            panelLength(model),
          ),
        );
      }
      if (link.jamb) {
        const model = await panel(link.jamb);
        const { width, depth } = model.measured.measurement.dimensions;
        const gap = (link.width + Math.hypot(width, depth)) / 2;
        for (const n of [-gap, gap]) {
          const p = { x: port.point.x + normal.y * n, y: port.point.y + normal.x * n };
          if (
            facilityPassageDistance(link, p) < 0 ||
            p.x < 2 ||
            p.x > s.width - 2 ||
            p.y < 2 ||
            p.y > s.height - 2
          )
            throw Error("WORLD_FACILITY_JAMB_CLEARANCE: " + link.id);
          objects.push({
            kind: "Doodad",
            catalogId: model.actor.id,
            variation: model.variation,
            position: pointOnGround(p),
            flags: { HeightAbsolute: "1" },
            rotation: Math.atan2(normal.y, normal.x),
          });
        }
      }
    }
  return {
    panel, pointAt, passages, objects, reserved, edgeObjects, doors, facilityObjects, roomCompositions,
    perimeterObjects, rampFlanks, floorJointObjects
  };
}
