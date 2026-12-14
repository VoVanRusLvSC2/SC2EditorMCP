import { areaDistance, gridAreaRows, segmentDistance, valueNoise } from "../../core/geometry.js";
import type { Point2 } from "../terrain/types.js";
import { campaignPoolShape, poolDepth, poolOverlaps } from "./campaignPools.js";
import { wallSpansWithGates, workDeckArea } from "./composition.js";
import {
  facilityPassageDistance,
  facilityPerimeter,
  facilityRimBlocks,
  facilitySpaceDistance,
  facilityTerraceBlocks,
  onFacilityStair,
  partitionSpans,
  perimeterBlocks,
  planFacilities,
} from "./facility.js";
import {
  bridgeAxis,
  insidePlayableBounds,
  routeEdgeDistance,
  seedFor,
  smoothstep,
  type WorldLayout,
  type WorldSpec,
} from "./plan.js";

import { planEastPerimeter } from "./eastPerimeter.js";
import { planTarsonisQuarters, tarsonisRunoffPools } from "./tarsonisDressing.js";

export const riverHeight = 3.2;

export function structureLayout(spec: WorldSpec, layout: WorldLayout) {
  const courtsAndCrossingsStage = planCourtsAndCrossings(spec, layout);
  const structuralSupportsStage = planStructuralSupports(courtsAndCrossingsStage);
  const { facility, chambers, crossings, pools, embankments, eastPerimeter, contours, workDecks, perimeter } = structuralSupportsStage;
  const landmarks = layout.zones.flatMap((zone) =>
    zone.landmark
      ? [
          {
            actor: zone.landmark.actor,
            ...(zone.landmark.faceZone
              ? { face: layout.zones.find((z) => z.id === zone.landmark!.faceZone)!.center }
              : {}),
            ...(zone.landmark.variation === undefined
              ? {}
              : { variation: zone.landmark.variation }),
            x: zone.center.x + zone.landmark.offset.x,
            y: zone.center.y + zone.landmark.offset.y,
          },
        ]
      : [],
  );
  const edges = layout.zones.flatMap((zone) =>
    (zone.composition?.edges ?? []).flatMap((run) =>
      run.points.slice(1).flatMap((to, i) => {
        const from = run.points[i];
        const vertical = from.x === to.x;
        const ledge = run.ledge ?? 0;
        const minX = Math.min(from.x, to.x),
          maxX = Math.max(from.x, to.x);
        const minY = Math.min(from.y, to.y),
          maxY = Math.max(from.y, to.y);
        const area = ledge
          ? {
              type: "rectangle" as const,
              minX: vertical ? minX + Math.min(0, ledge) : minX,
              maxX: vertical ? maxX + Math.max(0, ledge) : maxX,
              minY: vertical ? minY : minY + Math.min(0, ledge),
              maxY: vertical ? maxY : maxY + Math.max(0, ledge),
            }
          : undefined;
        if (area)
          for (let y = area.minY; y <= area.maxY; y += 1)
            for (let x = area.minX; x <= area.maxX; x += 1)
              if (layout.routes.some((route) => routeEdgeDistance({ x, y }, route) < 2))
                throw Error("WORLD_EDGE_LEDGE_OVERLAPS_ROUTE: " + zone.id);
        const margin = (run.gateClearance ?? 0) + run.depth / 2 + (run.roughness ?? 0) + 0.25;
        const spans =
          run.gateClearance === undefined
            ? [{ from, to }]
            : wallSpansWithGates(
                from,
                to,
                (p) =>
                  layout.routes.every((route) => routeEdgeDistance(p, route) >= margin) &&
                  facility.passages.every(
                    (passage) => facilityPassageDistance(passage, p) >= margin,
                  ),
              );
        return spans.map((span) => ({
          zone: zone.id,
          ...span,
          area,
          actor: run.actor,
          spacing: run.spacing,
          height: run.height,
          depth: run.depth,
          roughness: run.roughness ?? 0,
          blocking: run.blocking,
          gated: run.gateClearance !== undefined,
          seed: seedFor(spec.seed, zone.id + "/edge/" + span.from.x + "/" + span.from.y),
          ledge,
        }));
      }),
    ),
  );
  for (const space of facility.spaces) {
    for (const part of space.partitions)
      for (const t of facility.terraces)
        for (const [a, b] of partitionSpans(part)) {
          const vertical = part.from.x === part.to.x;
          for (let along = a; along <= b; along += 0.5) {
            const point = vertical ? { x: part.from.x, y: along } : { x: along, y: part.from.y };
            if (
              Math.abs(areaDistance(t.footprint ?? t.area, point)) < 2 ||
              t.stairs.some((stair) => onFacilityStair(stair, point, 1))
            )
              throw Error("WORLD_FACILITY_PARTITION_ON_TERRACE_EDGE: " + space.id + "/" + t.id);
          }
        }
    for (let y = space.center.y - space.height / 2; y <= space.center.y + space.height / 2; y++)
      for (let x = space.center.x - space.width / 2; x <= space.center.x + space.width / 2; x++) {
        const point = { x, y };
        if (facilitySpaceDistance(space, point) < 0) continue;
        if (
          chambers.some((room) => roomDistance(room, x, y) <= 1) ||
          edges.some((edge) => edge.area && areaDistance(edge.area, point) >= 0) ||
          crossings.some((b) => {
            const axis = b.alongY ? y : x;
            const across = b.alongY ? x : y;
            return Math.abs(axis - b.start - 4) <= shorelineWidth(b, across);
          })
        )
          throw Error("WORLD_FACILITY_SURFACE_CONFLICT: " + space.id);
        if (
          facilityRimBlocks(space, point) &&
          layout.routes.some((r) =>
            r.segments.some(
              ({ from, dx, dy }) =>
                segmentDistance(point, from, { x: from.x + dx, y: from.y + dy }) <= 0.5,
            ),
          )
        )
          throw Error("WORLD_FACILITY_BLOCKS_WORLD_ROUTE: " + space.id);
      }
  }
  for (const t of facility.terraces) {
    for (const path of [...layout.routes, ...facility.passages])
      for (let i = 1; i < path.points.length; i++) {
        const a = path.points[i - 1],
          b = path.points[i];
        const samples = Math.ceil(2 * Math.hypot(b.x - a.x, b.y - a.y));
        for (let j = 0; j <= samples; j++) {
          const p = { x: a.x + ((b.x - a.x) * j) / samples, y: a.y + ((b.y - a.y) * j) / samples };
          if (facilityTerraceBlocks(t, p))
            throw Error("WORLD_FACILITY_TERRACE_BLOCKS_ROUTE: " + t.id);
        }
      }
  }
  const tarsonis = planTarsonisQuarters(spec, layout, pools);
  return {
    crossings,
    pools: spec.districtDrainage === "dry" ? [] : pools,
    ...(spec.districtDrainage === "dry" ? { dryCuts: pools } : {}),
    railScenes: tarsonis.railScenes,
    tarsonisQuarters: tarsonis.lots,
    tarsonisBanks: tarsonis.banks,
    tarsonisBlocks: tarsonis.blocks,
    chambers,
    embankments,
    landmarks,
    ...(spec.missionPack ? { measuredFacings: spec.missionPack.facings } : {}),
    edges,
    eastPerimeter: eastPerimeter.equipment,
    facility,
    contours,
    workDecks,
    perimeter,
    routes: layout.routes,
    width: spec.width,
    height: spec.height,
  };
}
export type Structures = ReturnType<typeof structureLayout>;
export type Crossing = Structures["crossings"][number];

export function shorelineWidth(b: Crossing, across: number) {
  const center = b.alongY ? b.center.x : b.center.y;
  if (!b.route.shoreline) return 4;
  const variation = valueNoise(across / 17, 0, b.seed);
  return 4 + 1.65 * variation * smoothstep((Math.abs(center - across) - 6) / 10);
}

export function shorelineWeight(b: Crossing, x: number, y: number) {
  if (!b.route.shoreline) return 0;
  const axis = b.alongY ? y : x,
    across = b.alongY ? x : y;
  const center = b.alongY ? b.center.x : b.center.y;
  const fromWater = Math.max(0, Math.abs(axis - b.start - 4) - shorelineWidth(b, across));
  const focus = 0.55 + 0.45 * smoothstep(1 - Math.abs(across - center) / 44);
  const paleBays = 0.84 + 0.16 * valueNoise(across / 12, 3, b.seed);
  return focus * smoothstep(1 - fromWater / (b.route.shoreline.reach * paleBays));
}

export function roomDistance(room: Structures["chambers"][number], x: number, y: number) {
  return Math.max(Math.abs(x - room.c.x) - room.hx, Math.abs(y - room.c.y) - room.hy);
}
export function riverDepth(x: number, y: number, structures: Structures) {
  let depth = 0;
  for (const pool of structures.pools) depth = Math.max(depth, poolDepth(x, y, pool));
  for (const b of structures.crossings) {
    const axis = b.alongY ? y : x;
    const half = shorelineWidth(b, b.alongY ? x : y);
    const bank = Math.max(0, Math.min(1, (half - Math.abs(axis - b.start - 4)) / 2));
    const span = Math.max(
      0,
      Math.min(
        1,
        segmentDistance({ x, y }, b.route.points[0], b.route.points[1]) - b.route.width / 2,
      ),
    );
    depth = Math.max(depth, 1.7 * bank * span);
  }
  return depth;
}
export function worldPathing(
  spec: WorldSpec,
  structures: Structures,
  liquid?: (x: number, y: number) => boolean,
) {
  const bytes = Buffer.alloc(4 + spec.width * spec.height);
  const walls = structures.edges.filter((edge) => edge.blocking);
  const terraceRims = structures.contours.filter((contour) => contour.terrace);
  bytes.writeUInt32LE(spec.width * spec.height * 8);
  for (let y = 0; y < spec.height; y++)
    for (let x = 0; x < spec.width; x++) {
      const px = x + 0.5,
        py = y + 0.5;
      let blocked =
        !insidePlayableBounds(spec.playableBounds, { x: px, y: py }) ||
        riverDepth(px, py, structures) > 0.4 ||
        liquid?.(px, py) === true;
      if (structures.perimeter.some((edge) => perimeterBlocks(edge, { x: px, y: py })))
        blocked = true;
      if (
        walls.some(
          (edge) => segmentDistance({ x: px, y: py }, edge.from, edge.to) <= edge.depth / 2,
        ) &&
        !structures.routes.some((route) => routeEdgeDistance({ x: px, y: py }, route) < 1)
      )
        blocked = true;
      if (
        structures.facility.terraces.some((t) => facilityTerraceBlocks(t, { x: px, y: py })) ||
        terraceRims.some((rim) => areaDistance(rim.area, { x: px, y: py }) >= 0)
      )
        blocked = true;
      if (structures.facility.spaces.some((space) => facilityRimBlocks(space, { x: px, y: py })))
        blocked = true;
      for (const room of structures.chambers) {
        const rim = Math.abs(roomDistance(room, px, py)) <= 0.51;
        const opening = room.gates.some(
          (g) =>
            Math.abs(px - g.x) <= (g.vertical ? 1 : g.width / 2) &&
            Math.abs(py - g.y) <= (g.vertical ? g.width / 2 : 1),
        );
        if (rim && !opening) blocked = true;
      }
      if (blocked) bytes[4 + y * spec.width + x] = 255;
    }
  return bytes;
}


function planCourtsAndCrossings(spec: WorldSpec, layout: WorldLayout) {
  const facility = planFacilities(spec, layout);
  const workDecks = layout.zones.flatMap((zone) =>
    (zone.composition?.pockets ?? []).flatMap((pocket) => {
      const { center, deck, facing, material, actors, count } = pocket;
      if (!deck || facing === undefined || !material || !actors || !count) return [];
      const heading = (facing * Math.PI) / 180;
      const area = workDeckArea(center, heading, deck.length, deck.width);
      const floor = workDeckArea(center, heading, deck.length - 2, deck.width - 2);
      if (area.points.some((p) => p.x < 1 || p.y < 1 || p.x >= spec.width || p.y >= spec.height))
        throw Error("WORLD_WORK_DECK_BOUNDS: " + zone.id);
      for (const row of gridAreaRows(area, 2))
        for (let x = row.minX + 1; x < row.maxX; x += 2) {
          const block = Math.floor((row.minY + 1) / 8) * (spec.width / 8) + Math.floor(x / 8);
          if (layout.zones[layout.blocks[block]].bank !== zone.bank)
            throw Error("WORLD_WORK_DECK_PALETTE_BOUNDARY: " + zone.id);
        }
      return [
        {
          ...deck,
          zone: zone.id,
          bank: zone.bank,
          center,
          heading,
          material,
          actors,
          count,
          area,
          floor,
        },
      ];
    }),
  );
  const eastPerimeter = planEastPerimeter(spec);
  const contours = [...(spec.siteContours ?? []), ...eastPerimeter.contours].map((contour) => {
    const zone = layout.zones.find((zone) => zone.id === contour.zone);
    const area = { type: "polygon" as const, points: contour.points };
    if (!zone || contour.points.some((p) => p.x > spec.width - 4 || p.y > spec.height - 4))
      throw Error("WORLD_SITE_CONTOUR_BOUNDS: " + contour.id);
    const rows = gridAreaRows(area, 2);
    if (!rows.length) throw Error("WORLD_SITE_CONTOUR_EMPTY: " + contour.id);
    const supports = contour.terrace
      ? facility.terraces.filter((terrace) => terrace.id === contour.terrace)
      : [];
    const support = supports[0];
    if (
      contour.terrace &&
      (supports.length !== 1 || support.level !== 2 || support.bank !== zone.bank)
    )
      throw Error("WORLD_SITE_CONTOUR_TERRACE: " + contour.id);
    const deck = support && (support.footprint ?? support.area);
    for (const row of rows)
      for (let x = row.minX + 1; x < row.maxX; x += 2) {
        const p = { x, y: row.minY + 1 };
        const bank =
          layout.zones[layout.blocks[Math.floor(p.y / 8) * (spec.width / 8) + Math.floor(x / 8)]]
            .bank;
        if (bank !== zone.bank) throw Error("WORLD_SITE_CONTOUR_PALETTE_BOUNDARY: " + contour.id);
        if (
          deck &&
          [-1, 1].some((dx) =>
            [-1, 1].some((dy) => areaDistance(deck, { x: x + dx, y: p.y + dy }) < 0),
          )
        )
          throw Error(
            "WORLD_SITE_CONTOUR_TERRACE_FOOTPRINT: " + contour.id + " at " + x + "," + p.y,
          );
        if (
          (contour.cliffLevel !== undefined || contour.grade) &&
          (layout.routes.some((route) => routeEdgeDistance(p, route) < 3.5) ||
            facility.passages.some((pass) => facilityPassageDistance(pass, p) < 3.5) ||
            support?.stairs.some((stair) => onFacilityStair(stair, p, 2)) ||
            facility.terraces.some(
              (terrace) =>
                terrace !== support && areaDistance(terrace.footprint ?? terrace.area, p) > -3.5,
            ) ||
            (contour.grade && facility.grounds.some((ground) => areaDistance(ground.area, p) > -2)))
        )
          throw Error("WORLD_SITE_CONTOUR_BLOCKS_ACCESS: " + contour.id + " at " + x + "," + p.y);
      }
    return { ...contour, area, rows, bank: zone.bank };
  });
  if (new Set(contours.map((contour) => contour.id)).size !== contours.length)
    throw Error("WORLD_SITE_CONTOUR_DUPLICATE_ID");
  const byContour = new Map(contours.map((contour) => [contour.id, contour]));
  for (const contour of contours)
    for (const id of contour.joins ?? []) {
      const neighbor = byContour.get(id);
      // A native tier shares a grid edge or tile. Corner contact leaves separate ledges.
      const connected =
        contour.cliffLevel !== undefined &&
        neighbor &&
        contour.id !== id &&
        contour.cliffLevel === neighbor.cliffLevel &&
        contour.bank === neighbor.bank &&
        contour.rows.some((a) =>
          neighbor.rows.some((b) => {
            const x = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX);
            const y = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY);
            return (x >= 0 && y > 0) || (x > 0 && y >= 0);
          }),
        );
      if (!connected) throw Error("WORLD_SITE_CONTOUR_JOIN: " + contour.id + "/" + id);
    }
  const pools =
    spec.pools?.map((pool, i) => campaignPoolShape(pool, seedFor(spec.seed, "pool/" + i))) ??
    (spec.railInterchanges && layout.zones.every((zone) => zone.tileSet === "Tarsonis")
      ? tarsonisRunoffPools(spec, layout)
      : []);
  for (const pool of pools) {
    const bounds = pool.bounds;
    if (
      bounds.minX < 2 ||
      bounds.minY < 2 ||
      bounds.maxX > spec.width - 2 ||
      bounds.maxY > spec.height - 2
    )
      throw Error("WORLD_POOL_OUTSIDE_PLAYABLE_TERRAIN");
    const overlaps = (p: Point2, margin: number) => poolOverlaps(pool, p, margin);
    for (const route of layout.routes)
      for (const segment of route.segments)
        for (let n = 0; n <= Math.ceil(segment.length); n++) {
          const t = n / Math.ceil(segment.length);
          if (
            overlaps(
              { x: segment.from.x + t * segment.dx, y: segment.from.y + t * segment.dy },
              route.width / 2 + 0.8,
            )
          )
            throw Error("WORLD_POOL_OVERLAPS_ROUTE: " + route.from + "/" + route.to);
        }
    for (const base of layout.defense?.bases ?? []) {
      const { minX, maxX, minY, maxY } = base.bounds;
      if (
        bounds.maxX < minX - 1 ||
        bounds.minX > maxX + 1 ||
        bounds.maxY < minY - 1 ||
        bounds.minY > maxY + 1
      )
        continue;
      for (let y = minY; y <= maxY; y++)
        for (let x = minX; x <= maxX; x++)
          if (overlaps({ x, y }, 1)) throw Error("WORLD_POOL_OVERLAPS_BASE: " + base.id);
    }
  }
  const perimeter = facility.grounds.flatMap((ground) =>
    ground.perimeter
      ? facilityPerimeter(ground.area, ground.perimeter, [
          ...layout.routes.map((route) => ({
            points: route.points,
            halfWidthAt: (p: Point2) => -routeEdgeDistance(p, route),
          })),
          ...facility.passages
            .filter((pass) => pass.zone === ground.zone)
            .map((pass) => ({ points: pass.points, halfWidthAt: () => pass.width / 2 })),
        ]).map((edge) => ({ ...edge, zone: ground.zone }))
      : [],
  );
  const crossings = layout.routes
    .filter((r) => r.kind === "bridge")
    .map((route) => {
      const [a, b] = route.points;
      const { alongY, start } = bridgeAxis(route.points, route.bankStart);
      const across = alongY ? spec.height : spec.width;
      if (start < 8 || start + 8 > across - 8) throw Error("WORLD_BRIDGE_LANDINGS_OUT_OF_BOUNDS");
      const aAxis = alongY ? a.y : a.x;
      const bAxis = alongY ? b.y : b.x;
      if (
        route.bankStart !== undefined &&
        (Math.min(aAxis, bAxis) > start - 4 || Math.max(aAxis, bAxis) < start + 12)
      )
        throw Error("WORLD_BRIDGE_LANDINGS_DO_NOT_REACH_BANKS");
      const coord = (start + 4 - aAxis) / (bAxis - aAxis);
      const x = a.x + (b.x - a.x) * coord,
        y = a.y + (b.y - a.y) * coord;
      const engineered =
        layout.zones.find((z) => z.id === route.to)!.biome === "engineered" ? b : a;
      const builtSide = (alongY ? engineered.y : engineered.x) > start ? 1 : -1;
      return {
        route,
        alongY,
        start,
        center: { x, y },
        builtSide,
        seed: seedFor(spec.seed, route.from + "/shore"),
      };
    });
  return { layout, spec, crossings, facility, pools, eastPerimeter, contours, workDecks, perimeter };
}

function planStructuralSupports(stageInput: ReturnType<typeof planCourtsAndCrossings>) {
  const { layout, spec, crossings, facility, pools, eastPerimeter, contours, workDecks, perimeter } = stageInput;
  const chambers = layout.zones
    .filter(
      (z) =>
        z.biome === "engineered" &&
        (z.walls ||
          z.room ||
          z.wallActor ||
          layout.routes.some((r) => r.kind === "door" && (r.from === z.id || r.to === z.id))),
    )
    .map((z) => {
      const seed =
        spec.mode === "ladder"
          ? layout.zones.find(
              (t) =>
                t.id === z.id ||
                (t.center.x + z.center.x === spec.width && t.center.y + z.center.y === spec.height),
            )!.terrainSeed
          : z.terrainSeed;
      const half = 5 + Math.abs(seed % 4),
        c = z.center,
        hx = z.room ? z.room.width / 2 : half,
        hy = z.room ? z.room.height / 2 : half;
      if (
        z.room &&
        (c.x - hx < 4 || c.x + hx > spec.width - 4 || c.y - hy < 4 || c.y + hy > spec.height - 4)
      )
        throw Error("WORLD_ROOM_OUT_OF_BOUNDS: " + z.id);
      const gates = layout.routes
        .filter((r) => r.from === z.id || r.to === z.id)
        .map((r) => {
          const dest = r.points[r.from === z.id ? 1 : r.points.length - 2];
          const dx = dest.x - c.x,
            dy = dest.y - c.y,
            scale = Math.min(hx / Math.abs(dx), hy / Math.abs(dy));
          const vertical = Math.abs(dx) / hx > Math.abs(dy) / hy;
          const doorActor = r.kind === "door" ? z.room?.doorActor : undefined;
          return {
            x: Math.round(c.x + scale * dx),
            y: Math.round(c.y + scale * dy),
            vertical,
            door: r.kind === "door",
            width: r.kind === "door" && !doorActor ? 2 : r.width,
            doorActor,
          };
        });
      return { id: z.id, c, hx, hy, gates, wallActor: z.wallActor, room: z.room, bank: z.bank };
    });
  const columns = spec.width / 8;
  for (const [i, room] of chambers.entries()) {
    for (const other of chambers.slice(i + 1)) {
      if (
        (room.room || other.room) &&
        Math.abs(other.c.x - room.c.x) <= other.hx + room.hx &&
        Math.abs(other.c.y - room.c.y) <= other.hy + room.hy
      )
        throw Error("WORLD_ROOM_OVERLAP: " + room.id + "/" + other.id);
    }
    if (!room.room) continue;
    const tileSet = layout.zones.find((zone) => zone.id === room.id)!.tileSet;
    for (
      let y = Math.floor((room.c.y - room.hy) / 8);
      y <= Math.floor((room.c.y + room.hy) / 8);
      y++
    )
      for (
        let x = Math.floor((room.c.x - room.hx) / 8);
        x <= Math.floor((room.c.x + room.hx) / 8);
        x++
      )
        if (layout.zones[layout.blocks[y * columns + x]].tileSet !== tileSet)
          throw Error("WORLD_ROOM_PALETTE_BOUNDARY: " + room.id);
  }
  for (const r of layout.routes.filter((r) => r.kind === "door"))
    if (!chambers.some((c) => c.id === r.from || c.id === r.to))
      throw Error("WORLD_DOOR_REQUIRES_ROOM");
  for (const b of crossings)
    for (const z of layout.zones) {
      const axis = b.alongY ? z.center.y : z.center.x;
      if (axis >= b.start - 3 && axis <= b.start + 11)
        throw Error("WORLD_RIVER_OVERLAPS_ZONE_CENTER: " + z.id);
    }
  const embankments = crossings
    .filter((b) => b.route.raisedBank)
    .map((b) => {
      const to = layout.zones.find((z) => z.id === b.route.to)!;
      const from = layout.zones.find((z) => z.id === b.route.from)!;
      const target = to.biome === "engineered" ? to : from;
      const axis = b.alongY ? "y" : "x",
        lateral = b.alongY ? "x" : "y";
      const high = target.center[axis] > b.start;
      const inland = high ? 1 : -1;
      const shoreEdge = high ? b.start + 8 : b.start;
      const compact = b.route.bankRise === 2;
      const framedSingle = !compact && !!b.route.bankWallActor;
      const edge = shoreEdge + inland * (compact ? 2 : framedSingle ? 0 : 4);
      const across = b.alongY ? spec.height : spec.width;
      const center = {
        ...b.center,
        [axis]: edge + (high ? -2 : 2),
        [lateral]: 2 * Math.floor(b.center[lateral] / 2) + 1,
      };
      const [a, d] = b.route.points;
      const sideMargin = compact ? 9 : 6;
      if (
        (high ? to : from).biome === (high ? from : to).biome ||
        edge < 8 ||
        edge > across - 8 ||
        Math.abs(a[lateral] - d[lateral]) > 1 ||
        center[lateral] < sideMargin ||
        center[lateral] >= (b.alongY ? spec.width : spec.height) - sideMargin
      )
        throw Error("WORLD_RAISED_BANK_REQUIRES_ALIGNED_BRIDGE");
      const opening = center[lateral];
      const cutout = Math.max(5, b.route.width / 2 + 2.5);
      const left = Math.floor((opening - cutout) / 2) * 2;
      const right = Math.ceil((opening + cutout) / 2) * 2;
      const limit = b.alongY ? spec.width : spec.height;
      const rectangle = (
        alongMin: number,
        alongMax: number,
        acrossMin: number,
        acrossMax: number,
      ) =>
        b.alongY
          ? {
              type: "rectangle" as const,
              minX: alongMin,
              minY: acrossMin,
              maxX: alongMax,
              maxY: acrossMax,
            }
          : {
              type: "rectangle" as const,
              minX: acrossMin,
              minY: alongMin,
              maxX: acrossMax,
              maxY: alongMax,
            };
      // Keep a short ramp landing in the center. The side faces are projected
      // toward the water together so the structure reads as one double ledge.
      const steps = Array.from({ length: b.route.bankRise ?? 1 }, (_, i) => {
        const front = edge + inland * i * 6;
        const face = compact ? shoreEdge + inland * i * 4 : front;
        const margin = 2 + i * 4;
        const min = high ? front : margin;
        const max = high ? across - margin : front;
        const area = rectangle(margin, limit - margin, min, max);
        const shoulder = compact ? i * 2 : 0;
        const spans = [
          [margin, left - shoulder],
          [right + shoulder, limit - margin],
        ].filter(([from, to]) => to - from >= 2);
        const wings = compact
          ? spans.map(([from, to]) =>
              rectangle(from, to, Math.min(face, front), Math.max(face, front)),
            )
          : [];
        const ramp = { ...center, [axis]: front - inland * 2 };
        return { area, center: ramp, level: 2 + i, wings, face, spans };
      });
      const upper = steps.at(-1)!.area;
      if (upper.maxX - upper.minX < 4 || upper.maxY - upper.minY < 4)
        throw Error("WORLD_RAISED_BANK_OUT_OF_BOUNDS");
      for (const room of chambers) {
        if (
          room.c.x - room.hx < upper.minX + 2 ||
          room.c.x + room.hx > upper.maxX - 2 ||
          room.c.y - room.hy < upper.minY + 2 ||
          room.c.y + room.hy > upper.maxY - 2
        )
          throw Error("WORLD_ROOM_OVERLAPS_EMBANKMENT_EDGE: " + room.id);
      }
      const direction = b.alongY ? (high ? "north" : "south") : high ? "east" : "west";
      const shoreline = b.route.bankWallActor
        ? {
            actor: b.route.bankWallActor,
            alongY: b.alongY,
            inland,
            edge: shoreEdge,
            opening: b.center[lateral],
            halfWidth: b.route.width / 2 + 0.85,
            framedSingle,
            limit: b.alongY ? spec.width : spec.height,
          }
        : undefined;
      const cliffActors = [...new Set(b.route.bankCliffActors ?? [])];
      return {
        area: steps[0].area,
        center: steps[0].center,
        steps,
        direction,
        zone: target.id,
        shoreline,
        cliffActors,
        lift: b.route.bankLift ?? 0,
        alongY: b.alongY,
        inland,
        compact,
      };
    });
  if (embankments.length > 1) throw Error("WORLD_RAISED_BANK_LIMIT");
  return { facility, chambers, crossings, pools, embankments, eastPerimeter, contours, workDecks, perimeter };
}
