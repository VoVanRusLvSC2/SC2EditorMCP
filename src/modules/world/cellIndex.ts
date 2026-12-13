import { cellPurpose, approachCard, missionTrips } from "./cellPurpose.js";
import { siteReference } from "./stageReferences.js";
import { polylineDistance } from "../../core/geometry.js";
import type { PlacementDocument } from "../../core/formats/placementDocument.js";
import type { TerrainState } from "../terrain/operations.js";
import { sampleArchitectureWater, sampleArchitectureCliffs } from "./architectureSurface.js";
import { movementMasks, type auditMissionArchitecture } from "./missionArchitectureAudit.js";
import type { BuildInputs } from "./workspace.js";

type Objects = ReturnType<PlacementDocument["list"]>;
type Footprints = (Parameters<typeof auditMissionArchitecture>[3][number] & { group?: string })[];
type Spec = BuildInputs["spec"];
type Layout = BuildInputs["layout"];
export type Cell = { x: number; y: number };

type Route = Layout["routes"][number];

// Intersect the route normal with circles and axis-aligned squares. Only
// footprints count here. Terrain and group movement are tested separately.
export function routeSection(route: Route, p: Cell, footprints: Footprints) {
  let nearest = Infinity,
    nx = 0,
    ny = 0,
    x = 0,
    y = 0;
  for (const { from, dx, dy, length } of route.segments) {
    if (!length) continue;
    const t = Math.max(
      0,
      Math.min(1, ((p.x - from.x) * dx + (p.y - from.y) * dy) / (length * length)),
    );
    const a = from.x + dx * t,
      b = from.y + dy * t;
    const d = Math.hypot(p.x - a, p.y - b);
    if (d >= nearest) continue;
    nearest = d;
    x = a;
    y = b;
    nx = -dy / length;
    ny = dx / length;
  }
  if (!Number.isFinite(nearest))
    throw Error("WORLD_INVALID_APPROACH: " + route.from + "/" + route.to);
  const half = route.width / 2;
  const occupied = footprints
    .flatMap((f, id) => {
      let lo = -half,
        hi = half;
      if (f.halfWidth === undefined) {
        const offset = (f.x - x) * nx + (f.y - y) * ny;
        const along = (f.x - x) * ny - (f.y - y) * nx;
        if (Math.abs(along) >= f.radius) return [];
        const span = Math.sqrt(f.radius ** 2 - along ** 2);
        lo = Math.max(lo, offset - span);
        hi = Math.min(hi, offset + span);
      } else {
        for (const [delta, n] of [
          [f.x - x, nx],
          [f.y - y, ny],
        ]) {
          if (!n) {
            if (Math.abs(delta) >= f.halfWidth) return [];
            continue;
          }
          const a = (delta - f.halfWidth) / n,
            b = (delta + f.halfWidth) / n;
          lo = Math.max(lo, Math.min(a, b));
          hi = Math.min(hi, Math.max(a, b));
        }
      }
      return hi > lo ? [{ lo, hi, id }] : [];
    })
    .sort((a, b) => a.lo - b.lo);
  let edge = -half,
    free = 0;
  for (const { lo, hi } of occupied) {
    free = Math.max(free, lo - edge);
    edge = Math.max(edge, hi);
  }
  return { x, y, freeOfFootprints: Math.max(free, half - edge), occupied };
}

export function assertRouteOpen(layout: Layout, objects: Objects, footprints: Footprints) {
  for (const route of layout.routes) {
    for (const f of footprints) {
      if (polylineDistance(f, route.points) > route.width / 2 + f.radius) continue;
      const section = routeSection(route, f, footprints);
      if (section.freeOfFootprints > 1e-6) continue;
      // The end caps can be inside an interaction target. Court and action
      // checks own access to the target, including its working side.
      if (
        [route.points[0], route.points.at(-1)!].some(
          (p) => Math.hypot(p.x - section.x, p.y - section.y) < route.width / 2,
        )
      )
        continue;
      const blockers = section.occupied.map(({ id }) => {
        const { x, y } = footprints[id];
        const matching = objects
          .filter((o) => {
            if (!o.position) return false;
            const [a, b] = o.position.split(",").map(Number);
            return Math.hypot(a - x, b - y) < 0.05;
          })
          .map(({ id, catalogId }) => ({ id, catalogId }));
        return { footprint: id, x, y, matching };
      });
      throw Error(
        "WORLD_ATLAS_PASSAGE_BLOCKED: " +
          JSON.stringify({
            from: route.from,
            to: route.to,
            requiredWidth: route.width,
            section,
            blockers,
            repairLevel: 3,
          }),
      );
    }
  }
}

function indexPlacements(
  w: number,
  h: number,
  objects: Objects,
  footprints: Footprints,
  objectOffset = 0,
  footprintOffset = 0,
) {
  const byCell: Record<number, number[]> = {},
    occupied: Record<number, number[]> = {};
  objects.forEach((o, i) => {
    if (!o.position) return;
    const [x, y] = o.position.split(",").map(Number);
    if (x >= 0 && y >= 0 && x <= w && y <= h)
      (byCell[Math.min(h - 1, Math.floor(y)) * w + Math.min(w - 1, Math.floor(x))] ??= []).push(
        i + objectOffset,
      );
  });
  footprints.forEach((f, i) => {
    const radius = f.halfWidth ?? f.radius;
    for (let y = Math.max(0, Math.floor(f.y - radius)); y < Math.min(h, f.y + radius); y++)
      for (let x = Math.max(0, Math.floor(f.x - radius)); x < Math.min(w, f.x + radius); x++) {
        const dx = Math.max(0, Math.abs(f.x - x - 0.5) - 0.5),
          dy = Math.max(0, Math.abs(f.y - y - 0.5) - 0.5);
        if ((f.halfWidth === undefined ? Math.hypot(dx, dy) : Math.max(dx, dy)) < radius)
          (occupied[y * w + x] ??= []).push(i + footprintOffset);
      }
  });
  return { byCell, occupied };
}

export function compileCellIndex(
  spec: Spec,
  layout: Layout,
  state: TerrainState,
  objects: Objects,
  footprints: Footprints,
) {
  const { width: w, height: h, playableBounds: b } = spec;
  const { descriptor, heights, masks, syncTextures } = state;
  if (descriptor.width !== w + 1 || descriptor.height !== h + 1 || !masks || !syncTextures)
    throw Error("WORLD_ATLAS_GRID_MISMATCH");
  assertRouteOpen(layout, objects, footprints);
  const { waterCells } = sampleArchitectureWater(state);
  const movement = movementMasks(state, w, h);
  if (movement.sources.some((m) => m.status === "corrupt" || m.status === "unknown"))
    throw Error("WORLD_ATLAS_PATHING_UNKNOWN");
  const cliffs = new Map(sampleArchitectureCliffs(state).cliffTiles.map((t) => [t.y * w + t.x, t]));
  const sites = layout.architecture?.sites ?? [];
  const { byCell, occupied } = indexPlacements(w, h, objects, footprints);
  let vertices = 0,
    internalEdges = 0,
    maskSamples = 0;
  for (let y = 0; y <= h; y++)
    for (let x = 0; x <= w; x++) {
      if (!Number.isFinite(heights.z(x, y))) throw Error("WORLD_ATLAS_HEIGHT: " + x + "," + y);
      vertices++;
    }
  const uses: string[] = [],
    rows: number[][] = [];
  const routeContacts: {
    x: number;
    y: number;
    route: number;
    objects: number[];
    footprints: number[];
  }[] = [];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x,
        p = { x: x + 0.5, y: y + 0.5 };
      const zone = layout.blocks[Math.floor(y / 8) * (w / 8) + Math.floor(x / 8)];
      if (!layout.zones[zone]) throw Error("WORLD_ATLAS_UNASSIGNED: " + x + "," + y);
      const route = layout.routes.findIndex((r) => polylineDistance(p, r.points) <= r.width / 2);
      const site = sites.findIndex(
        ({ actionArea: a }) => a && Math.hypot(p.x - a.x, p.y - a.y) <= a.radius,
      );
      const cliff = cliffs.get((y & ~1) * w + (x & ~1));
      const water = waterCells?.[y][x] ?? 0;
      const blocked = movement.cells.some((c) => c[i] === 255);
      const outside = b && (x < b.left || x >= b.right || y < b.bottom || y >= b.top);
      const background = () => {
        if (
          layout.architecture?.reservations.some(
            (a) => Math.hypot(p.x - a.x, p.y - a.y) <= a.radius,
          )
        )
          return "reserve";
        if (
          layout.routes.some(
            (r) => polylineDistance(p, r.points) <= r.width / 2 + (r.pavement?.shoulder ?? 1),
          )
        )
          return "verge";
        if (
          spec.zones[zone].composition?.pockets.some(
            (q) => Math.hypot(p.x - q.center.x, p.y - q.center.y) <= q.radius,
          )
        )
          return "pocket";
        if (
          [i - w, i + w, i - 1, i + 1].some(
            (n) => waterCells?.[Math.floor(n / w)]?.[n % w] && Math.abs((n % w) - x) <= 1,
          )
        )
          return "shore";
        if (
          [i - w, i + w, i - 1, i + 1].some(
            (n) =>
              n >= 0 &&
              n < w * h &&
              Math.abs((n % w) - x) <= 1 &&
              layout.blocks[Math.floor(n / w / 8) * (w / 8) + Math.floor((n % w) / 8)] !== zone,
          )
        )
          return "transition";
        return "openGround";
      };
      const use = outside
        ? "perimeter"
        : site >= 0
          ? "action"
          : route >= 0
            ? "passage"
            : water
              ? "water"
              : cliff
                ? "relief"
                : occupied[i]
                  ? "footprint"
                  : byCell[i]
                    ? "placement"
                    : blocked
                      ? "barrier"
                      : background();
      if (!uses.includes(use)) uses.push(use);
      const bank = descriptor.blockSet(x, y);
      for (let v = 8 * y; v < 8 * y + 8; v++)
        for (let u = 8 * x; u < 8 * x + 8; u++) {
          let painted = false;
          for (let k = 0; k < 8; k++)
            if (masks.get(u, v, k)) {
              if (!syncTextures.names[bank * 8 + k])
                throw Error("WORLD_ATLAS_TEXTURE_BANK: " + x + "," + y);
              painted = true;
            }
          if (!painted) throw Error("WORLD_ATLAS_EMPTY_MASK: " + x + "," + y);
          maskSamples++;
        }
      if (x > 0) internalEdges++;
      if (y > 0) internalEdges++;
      if (route >= 0 && occupied[i])
        routeContacts.push({ x, y, route, objects: byCell[i] ?? [], footprints: occupied[i] });
      rows.push([zone, uses.indexOf(use), route, site, bank, water, Number(blocked)]);
    }
  return {
    coverage: { cells: rows.length, vertices, internalEdges, maskSamples },
    uses,
    rows,
    byCell,
    occupied,
    footprints,
    routeContacts,
  };
}

type CellIndex = ReturnType<typeof compileCellIndex>;

// A caller may use this only for an append to Objects with unchanged native terrain,
// zone decisions and existing placements. Validate the full route network anyway.
export function extendCellIndex(
  spec: Spec,
  layout: Layout,
  objects: Objects,
  footprints: Footprints,
  previous: CellIndex,
  priorObjects: number,
) {
  const { width: w, height: h } = spec;
  if (
    previous.rows.length !== w * h ||
    priorObjects > objects.length ||
    previous.footprints.length > footprints.length ||
    JSON.stringify(previous.footprints) !==
      JSON.stringify(footprints.slice(0, previous.footprints.length))
  )
    throw Error("WORLD_GROUP_CHANGED_SUPPORT");
  assertRouteOpen(layout, objects, footprints);
  const change = indexPlacements(
    w,
    h,
    objects.slice(priorObjects),
    footprints.slice(previous.footprints.length),
    priorObjects,
    previous.footprints.length,
  );
  const touched = new Set(
    [...Object.keys(change.byCell), ...Object.keys(change.occupied)].map(Number),
  );
  const byCell = { ...previous.byCell },
    occupied = { ...previous.occupied },
    rows = previous.rows.slice(),
    uses = previous.uses.slice();
  const routeContacts = previous.routeContacts.filter((c) => !touched.has(c.y * w + c.x));
  for (const i of touched) {
    if (change.byCell[i]) byCell[i] = [...(byCell[i] ?? []), ...change.byCell[i]];
    if (change.occupied[i]) occupied[i] = [...(occupied[i] ?? []), ...change.occupied[i]];
    const [, u, route] = rows[i];
    if (!["perimeter", "action", "passage", "water", "relief"].includes(uses[u])) {
      const role = occupied[i] ? "footprint" : "placement";
      if (!uses.includes(role)) uses.push(role);
      rows[i] = rows[i].slice();
      rows[i][1] = uses.indexOf(role);
    }
    if (route >= 0 && occupied[i])
      routeContacts.push({
        x: i % w,
        y: Math.floor(i / w),
        route,
        objects: byCell[i] ?? [],
        footprints: occupied[i],
      });
  }
  routeContacts.sort((a, b) => a.y - b.y || a.x - b.x);
  return {
    index: { ...previous, uses, rows, footprints, byCell, occupied, routeContacts },
    updated: touched.size,
  };
}

export function inspectCell(
  { x, y }: Cell,
  spec: Spec,
  layout: Layout,
  state: TerrainState,
  objects: Objects,
  index: ReturnType<typeof compileCellIndex>,
) {
  if (
    !Number.isInteger(x) ||
    !Number.isInteger(y) ||
    x < 0 ||
    y < 0 ||
    x >= spec.width ||
    y >= spec.height
  )
    throw Error("WORLD_ATLAS_CELL_OUTSIDE");
  const i = y * spec.width + x;
  const [z, use, r, s, bank, water, blocked] = index.rows[i];
  const zone = layout.zones[z],
    route = layout.routes[r],
    site = layout.architecture?.sites[s];
  const { heights, masks, syncTextures } = state;
  const context = cellPurpose(spec, layout, zone.id, x, y);
  const links = context.routes.map((n) => layout.routes[n]);
  const related = spec.stages?.filter((_, n) => context.events.includes(n));
  const passages = links.map((r) => ({
    from: r.from,
    to: r.to,
    width: r.width,
    section: routeSection(r, { x: x + 0.5, y: y + 0.5 }, index.footprints),
  }));
  const neighbors = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ].flatMap(([dx, dy]) => {
    const u = x + dx,
      v = y + dy;
    if (u < 0 || u >= spec.width || v < 0 || v >= spec.height) return [];
    const [z2, purpose, , , bank2] = index.rows[v * spec.width + u];
    return [
      {
        x: u,
        y: v,
        zone: layout.zones[z2].id,
        purpose: index.uses[purpose],
        bank: bank2,
        transition: z !== z2 || bank !== bank2,
      },
    ];
  });
  return {
    x,
    y,
    block: [Math.floor(x / 5), Math.floor(y / 5)],
    sector: [Math.floor(x / 25), Math.floor(y / 25)],
    zone: zone.id,
    purpose: index.uses[use],
    design: approachCard(spec, layout, site?.id ?? zone.id),
    neighbors,
    passages,
    actionAreas: context.actions,
    reviewSightlines: context.sightlines,
    action: site?.action,
    site: site?.id,
    mission: spec.name,
    objective: spec.objective,
    story: spec.zones[z].landscapeScene,
    reference: spec.architecture?.referenceMode
      ? { catalog: spec.architecture.referenceMode, ...siteReference(spec, site?.id ?? zone.id) }
      : undefined,
    events: related?.map(({ id, zone, title }) => ({ id, zone, title, status: "design-only" })),
    approaches: links.map(({ from, to, width }) => ({ from, to, width })),
    view: site?.view,
    lights: (spec.architecture?.localLights ?? []).filter(
      (l) => Math.floor(l.at.x) === x && Math.floor(l.at.y) === y,
    ),
    route: route && { from: route.from, to: route.to, width: route.width },
    section: passages.find((p) => p.from === route?.from && p.to === route?.to)?.section,
    keepClear: !!site || !!route || index.uses[use] === "reserve",
    reservedFor:
      site?.id ??
      (route ? [route.from, route.to] : index.uses[use] === "reserve" ? zone.id : undefined),
    movementMaskBlocked: !!blocked,
    water,
    bank,
    vertices: [
      [x, y],
      [x + 1, y],
      [x + 1, y + 1],
      [x, y + 1],
    ].map(([u, v]) => ({ x: u, y: v, height: heights.z(u, v), flags: heights.mask(u, v) })),
    cliff: sampleArchitectureCliffs(state).cliffTiles.find(
      (t) => t.x === (x & ~1) && t.y === (y & ~1),
    ),
    textures: syncTextures!.names.slice(bank * 8, bank * 8 + 8),
    weights: Array.from({ length: 8 }, (_, v) =>
      Array.from({ length: 8 }, (_, u) =>
        Array.from({ length: 8 }, (_, k) => masks!.get(x * 8 + u, y * 8 + v, k)),
      ),
    ),
    objects: (index.byCell[i] ?? []).map((id) => objects[id]),
    groups: [
      ...new Set(
        (index.occupied[i] ?? [])
          .map((id) => index.footprints[id].group)
          .filter((g): g is string => !!g),
      ),
    ],
    footprints: (index.occupied[i] ?? []).map((id) => index.footprints[id]),
  };
}

// Intern identical mask tiles for the offline viewer. Coordinates stay southwest-origin.
export function cellViewerData(
  spec: Spec,
  layout: Layout,
  state: TerrainState,
  objects: Objects,
  index: ReturnType<typeof compileCellIndex>,
) {
  const patterns = new Map<string, number>(),
    masks: number[] = [],
    tile = Buffer.alloc(512);
  const heights: number[] = [],
    flags: number[] = [];
  for (let y = 0; y <= spec.height; y++)
    for (let x = 0; x <= spec.width; x++) {
      heights.push(state.heights.z(x, y));
      flags.push(state.heights.mask(x, y));
      if (x === spec.width || y === spec.height) continue;
      for (let v = 0; v < 8; v++)
        for (let u = 0; u < 8; u++)
          for (let k = 0; k < 8; k++)
            tile[(v * 8 + u) * 8 + k] = state.masks!.get(x * 8 + u, y * 8 + v, k);
      const key = tile.toString("base64");
      if (!patterns.has(key)) patterns.set(key, patterns.size);
      masks.push(patterns.get(key)!);
    }
  const unique = new Map<string, number>();
  const contexts: ReturnType<typeof cellPurpose>[] = [];
  const widths: Record<number, number[]> = {};
  const journeys = missionTrips(spec, layout);
  const links = index.rows.map(([z], i) => {
    const x = i % spec.width,
      y = Math.floor(i / spec.width);
    const context = cellPurpose(spec, layout, layout.zones[z].id, x, y, journeys);
    if (context.routes.length)
      widths[i] = context.routes.map(
        (n) =>
          routeSection(layout.routes[n], { x: x + 0.5, y: y + 0.5 }, index.footprints)
            .freeOfFootprints,
      );
    const key = JSON.stringify(context);
    const found = unique.get(key);
    if (found !== undefined) return found;
    unique.set(key, contexts.length);
    return contexts.push(context) - 1;
  });
  return {
    index,
    contexts,
    links,
    widths,
    heights,
    flags,
    masks,
    patterns: [...patterns.keys()],
    names: state.syncTextures!.names,
    objects,
    zones: spec.zones.map((z) => approachCard(spec, layout, z.id)),
    events: (spec.stages ?? []).map(({ id, zone, title, via }) => ({ id, zone, title, via })),
    sites: layout.architecture?.sites ?? [],
    routes: layout.routes.map(({ from, to, width }) => ({ from, to, width })),
  };
}
export type CellViewerData = ReturnType<typeof cellViewerData>;
