import { compareProfiles } from "./geographyComparison.js";
import type { editableRelief } from "./editableRelief.js";
import { createHash } from "node:crypto";
import type { CampaignDesign, compileCampaignDesign } from "./campaignDesign.js";
type Spec = ReturnType<typeof compileCampaignDesign>;
type Point = { x: number; y: number };
const N = 96;
const key = (a: unknown) => createHash("sha256").update(JSON.stringify(a)).digest("hex");

// Coordinates are centred and isotropically scaled. Each of the eight transforms
// acts on the entire site, road and courtyard drawing, never on a single feature.
function paint(mask: Uint8Array, p: Point[], width = 0) {
  if (!p.length) return;
  const xs = p.map((q) => q.x),
    ys = p.map((q) => q.y);
  const left = Math.max(0, Math.floor(Math.min(...xs) - width)),
    right = Math.min(N, Math.ceil(Math.max(...xs) + width));
  const bottom = Math.max(0, Math.floor(Math.min(...ys) - width)),
    top = Math.min(N, Math.ceil(Math.max(...ys) + width));
  for (let j = bottom; j < top; j++)
    for (let i = left; i < right; i++) {
      const x = i + 0.5,
        y = j + 0.5;
      let inside = false;
      for (let k = 0; k < p.length; k++) {
        const a = p[k],
          b = p[(k + 1) % p.length];
        if (width) {
          if (k === p.length - 1) break;
          const dx = b.x - a.x,
            dy = b.y - a.y;
          const t = Math.max(
            0,
            Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)),
          );
          if ((x - a.x - t * dx) ** 2 + (y - a.y - t * dy) ** 2 <= width ** 2) {
            inside = true;
            break;
          }
        } else if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x)
          inside = !inside;
      }
      if (inside) mask[j * N + i] = 1;
    }
}
const maps = Array.from({ length: 8 }, (_, op) =>
  Uint16Array.from({ length: N * N }, (_, i) => {
    let x = i % N,
      y = Math.floor(i / N);
    if (op >= 4) x = N - 1 - x;
    for (let k = 0; k < op % 4; k++) [x, y] = [N - 1 - y, x];
    return y * N + x;
  }),
);
function intersect(a: Uint8Array, b: Uint8Array, op: number) {
  let union = 0,
    both = 0;
  const order = maps[op];
  for (let i = 0; i < a.length; i++) {
    union += a[i] | b[order[i]];
    both += a[i] & b[order[i]];
  }
  return union ? 1 - both / union : 0;
}
const allowed = (d: CampaignDesign) => ({
  courts: d.sites.some(
    (s) =>
      s.yard &&
      !s.yard.outline &&
      d.compositionSearch?.sites[s.id]?.vary.some((x) => x === "form" || x === "proportions"),
  ),
  geography: d.sites.some(
    (s) => s.biome === "natural" && d.compositionSearch?.sites[s.id]?.vary.includes("landform"),
  ),
  positions: d.sites.some((s) => typeof s.at === "string"),
  routes:
    !!d.compositionSearch?.optionalLinks?.length ||
    d.sites.some(
      (s) =>
        typeof s.at === "string" || d.compositionSearch?.sites[s.id]?.vary.includes("approach"),
    ),
  graph: !!d.compositionSearch?.optionalLinks?.length,
});
export function layoutProfile(spec: Spec, design: CampaignDesign) {
  const scale = N / Math.max(spec.width, spec.height);
  const normalize = (p: Point) => ({
    x: N / 2 + (p.x - spec.width / 2) * scale,
    y: N / 2 + (p.y - spec.height / 2) * scale,
  });
  const sites = new Map(
    spec.zones.map((z) => {
      if (!z.anchor) throw Error("WORLD_SIMILARITY_MISSING_ANCHOR " + z.id);
      return [
        z.id,
        normalize({
          x: 10 + z.anchor.x * (spec.width - 20),
          y: 10 + z.anchor.y * (spec.height - 20),
        }),
      ];
    }),
  );
  const roles = new Map(
    spec.zones.map((z) => [z.id, spec.architecture?.sites[z.id]?.composition?.role ?? z.biome]),
  );
  const permission = allowed(design);
  const court = new Uint8Array(N * N),
    roads = new Uint8Array(N * N),
    operation = new Uint8Array(N * N),
    locations = new Uint8Array(N * N);
  const graph = spec.connections.map((e) => ({ from: e.from, to: e.to, kind: e.kind ?? "road" }));
  const edges = new Set<string>();
  for (const j of spec.architecture?.journeys ?? [])
    if (j.required) {
      for (let k = 1; k < j.via.length; k++) edges.add([j.via[k - 1], j.via[k]].sort().join("/"));
    }
  // Prefer author IDs. For renamed plans match only within the same scene role.
  const march = [design.start];
  for (const beat of design.beats) {
    if (beat.through.length || beat.site !== march.at(-1)) march.push(...beat.through, beat.site);
  }
  const operationPath = spec.architecture?.journeys?.find((j) => j.id === "Operation")?.via ?? [];
  const byId = new Map(design.sites.map((s) => [s.id, s]));
  const source = (id: string) => {
    const exact = byId.get(id);
    if (exact) return exact;
    const matches = design.sites.filter(
      (s) =>
        !sites.has(s.id) &&
        (design.compositionSearch?.sites[s.id]?.role ??
          (s.biome === "natural" ? "forest" : "loading")) === roles.get(id),
    );
    return matches.length === 1
      ? matches[0]
      : matches.find((s) => s.id === march[operationPath.indexOf(id)]);
  };
  const options = design.compositionSearch;
  const terrain: string[] = [];
  const editableSites = new Set<string>();
  for (const z of spec.zones) {
    const at = sites.get(z.id)!;
    const site = source(z.id);
    if (!site) continue;
    const vary = options?.sites[site.id]?.vary ?? [];
    if (typeof site.at === "string") paint(locations, [at, at], 3);
    if (site.biome === "natural" && vary.includes("landform")) {
      editableSites.add(z.id);
      // Used only as a preliminary ordering hint until preflight.
      terrain.push(key([site.id, z.landform ?? "automatic"]));
    }
    const c = spec.siteContours?.find((c) => c.id === z.id && c.zone === z.id);
    if (
      c &&
      site.yard &&
      !site.yard.outline &&
      (vary.includes("form") || vary.includes("proportions"))
    )
      paint(court, c.points.map(normalize));
  }
  for (const e of spec.connections) {
    const from = source(e.from),
      to = source(e.to);
    if (!from || !to) continue;
    const link = (r: { from: string; to: string }) => r.from === from.id && r.to === to.id;
    const road = design.roads.find(link);
    if (
      typeof from.at !== "string" &&
      typeof to.at !== "string" &&
      !options?.optionalLinks?.some(link) &&
      !(
        options?.sites[to.id]?.vary.includes("approach") &&
        (!road?.bends?.length || road.width === undefined)
      )
    )
      continue;
    const p = [sites.get(e.from)!, ...(e.waypoints ?? []).map(normalize), sites.get(e.to)!];
    const width = Math.max(1, ((e.width ?? 4) * scale) / 2);
    paint(roads, p, width);
    if (edges.has([e.from, e.to].sort().join("/"))) paint(operation, p, width);
  }
  let labels = new Map(
    spec.zones.map((z) => [
      z.id,
      key([
        spec.architecture?.journeys
          ?.filter((j) => j.required)
          .map((j) => j.via.indexOf(z.id))
          .sort(),
      ]),
    ]),
  );
  for (let i = 0; i < sites.size; i++) {
    const prev = labels;
    labels = new Map(
      [...sites.keys()].map((id) => [
        id,
        key([
          prev.get(id),
          graph
            .flatMap((e) =>
              e.from === id || e.to === id ? [[e.kind, prev.get(id === e.to ? e.from : e.to)]] : [],
            )
            .sort(),
        ]),
      ]),
    );
  }
  const topology = key([...labels.values()].sort());
  const remaining = new Set(sites.keys());
  let components = 0;
  for (const start of remaining) {
    components++;
    const pending = [start];
    while (pending.length) {
      const id = pending.pop()!;
      if (!remaining.delete(id)) continue;
      for (const edge of graph) {
        if (edge.from === id) pending.push(edge.to);
        if (edge.to === id) pending.push(edge.from);
      }
    }
  }
  const cycles = graph.length - sites.size + components;
  const degree = [...sites.keys()].map(
    (id) => graph.filter((e) => e.from === id || e.to === id).length,
  );
  return {
    permission,
    topology,
    terrain: key(terrain.sort()),
    editableSites,
    relief: undefined as ReturnType<typeof editableRelief> | undefined,
    court,
    roads,
    locations,
    operation,
    summary: {
      topology,
      reliefCells: undefined as ReturnType<typeof editableRelief>["counts"] | undefined,
      components,
      cycles,
      junctions: degree.filter((n) => n > 2).length,
      deadEnds: degree.filter((n) => n === 1).length,
    },
  };
}
type Profile = ReturnType<typeof layoutProfile>;
export function compareLayouts(a: Profile, b: Profile) {
  const p = a.permission;
  const graph = p.graph && a.topology !== b.topology ? 1 : 0;
  // maps[op] goes from a to b. compareProfiles transforms its second input.
  const relief =
    p.geography && a.relief && b.relief ? compareProfiles(b.relief, a.relief) : undefined;
  const alignments = maps.map((_, op) => {
    const geometry = relief?.alignments[op];
    const geography = geometry
      ? (geometry.features ?? 0)
      : p.geography && a.terrain !== b.terrain
        ? 1
        : 0;
    const courts = p.courts ? intersect(a.court, b.court, op) : 0;
    const routes = p.routes ? intersect(a.roads, b.roads, op) : 0;
    const journey = p.routes ? intersect(a.operation, b.operation, op) : 0;
    const positions = p.positions ? intersect(a.locations, b.locations, op) : 0;
    const difference = Math.max(graph, geography, courts, routes, journey, positions);
    return {
      op,
      difference,
      graph,
      geography,
      courts,
      routes,
      journey,
      positions,
      ...(geometry && {
        relief: {
          raised: geometry.masks.raised,
          lowered: geometry.masks.lowered,
          cliff: geometry.masks.cliff,
        },
      }),
    };
  });
  return alignments.sort((a, b) => a.difference - b.difference || a.op - b.op)[0];
}
