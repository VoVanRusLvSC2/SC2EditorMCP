import {defaultSiteRole,inferSurroundings} from "./surroundings.js";
import { approachProposal } from "./approachStudies.js";
import { spacingEvidence } from "./eventSpacing.js";
import { gridAreaRows } from "../../core/geometry.js";
import { measureRoute, routeEdgeDistance } from "./worldGeometry.js";
import type { Survey } from "./tacticalScheme.js";
import { createHash } from "node:crypto";
import { compileCampaignDesign, type CampaignDesign } from "./campaignDesign.js";
import {
  campaignIndex,
  relationships,
  studyRevision,
  selectSceneReference,
  type ReferenceRule,
} from "./sceneEvidence.js";
import { seedFor } from "./plan.js";
import { jointPlacement } from "./jointPlacement.js";
import { sectors } from "./sectors.js";

type Site = CampaignDesign["sites"][number];
type Options = NonNullable<CampaignDesign["compositionSearch"]>["sites"][string];
type XY = [number, number];
const distance = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const round = (n: number) => Math.round(n * 100) / 100;
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const shapeRadius = (s: Site) =>
  s.yard?.outline
    ? Math.max(...s.yard.outline.map((p) => Math.hypot(...p)))
    : s.yard
      ? Math.hypot(s.yard.width, s.yard.depth) / 2
      : 3;

// Use exactly the contour cells and clearance checked by structureLayout.
// This is a bounded proposal pass. Full world preflight remains authoritative.
function avoidCliffs(
  d: CampaignDesign,
  spec: ReturnType<typeof compileCampaignDesign>,
  links: CampaignDesign["roads"],
) {
  const cells = (spec.siteContours ?? []).flatMap((c) => {
    if (c.cliffLevel === undefined && !c.grade) return [];
    const result: { x: number; y: number; id: string }[] = [];
    for (const row of gridAreaRows({ type: "polygon", points: c.points }, 2)) {
      for (let x = row.minX + 1; x < row.maxX; x += 2)
        result.push({ x, y: row.minY + 1, id: c.id });
    }
    return result;
  });
  const center = (id: string) => {
    const [x, y] = d.sites.find((s) => s.id === id)!.at as XY;
    return { x, y };
  };
  const repairs = [];
  for (const link of links) {
    const road = d.roads.find((r) => r.from === link.from && r.to === link.to);
    if (!road || road.kind !== "road" || link.bends?.length) continue;
    const a = center(road.from),
      b = center(road.to);
    const width =
      spec.connections.find((e) => e.from === road.from && e.to === road.to)?.width ?? 5;
    const blocked = (points: (typeof a)[]) => {
      const measured = { ...measureRoute(points), width };
      return cells.find((c) => routeEdgeDistance(c, measured) < 3.5);
    };
    const obstacle = blocked([a, ...(road.bends ?? []).map(([x, y]) => ({ x, y })), b]);
    if (!obstacle) continue;
    const dx = b.x - a.x,
      dy = b.y - a.y,
      len = Math.hypot(dx, dy);
    if (!len) continue;
    const bounds = d.bounds ?? { left: 0, right: spec.width, bottom: 0, top: spec.height };
    const margin = width / 2 + 2;
    let selected;
    for (let delta = 2; delta <= Math.min(32, len * 0.6) && !selected; delta += 2) {
      for (const fraction of [0.5, 0.375, 0.625])
        for (const offset of [delta, -delta]) {
          const x = Math.round(a.x + dx * fraction - (dy * offset) / len),
            y = Math.round(a.y + dy * fraction + (dx * offset) / len);
          if (
            selected ||
            x < bounds.left + margin ||
            y < bounds.bottom + margin ||
            x > bounds.right - margin ||
            y > bounds.top - margin
          )
            continue;
          if (!blocked([a, { x, y }, b])) selected = { x, y };
        }
    }
    if (!selected) continue;
    road.bends = [[selected.x, selected.y]];
    repairs.push({ from: road.from, to: road.to, obstacle, bend: selected });
  }
  return repairs;
}

// Pinned domains are singletons. A rejected relative choice may move an earlier relative site.
export function planningDeadline(budgetMs?: number, now = () => performance.now()) {
  const start = now();
  const expired = () => budgetMs !== undefined && now() - start >= budgetMs;
  return {
    expired,
    check(phase: string) {
      if (expired())
        throw Error(
          "WORLD_SEARCH_budget_exhausted: " +
            JSON.stringify({
              status: "budget_exhausted",
              limit: "time",
              budgetMs,
              phase,
            }),
        );
    },
  };
}
function fitSites(d: CampaignDesign, seed: number, expired: () => boolean) {
  const [w, h] = d.size;
  const b = d.bounds ?? { left: 0, bottom: 0, right: w, top: h };
  const radii = d.sites.map(shapeRadius);
  const domains = d.sites.map((s, i) => {
    if (typeof s.at !== "string") return [s.at];
    const [u, v] = sectors[s.at];
    const margin = s.yard ? Math.ceil(radii[i]) : 0;
    const candidates: XY[] = [];
    for (let k = 0; k < 64; k++) {
      const jitter = (axis: string, size: number) => {
        const n = Math.max(2, Math.floor(size * 0.085));
        return ((seedFor(seed, s.id + "/" + k + "/" + axis) >>> 0) % (2 * n + 1)) - n;
      };
      const x = Math.round(b.left + u * (b.right - b.left)) + jitter("x", w);
      const y = Math.round(b.bottom + v * (b.top - b.bottom)) + jitter("y", h);
      if (
        x >= 10 &&
        x <= w - 10 &&
        y >= 10 &&
        y <= h - 10 &&
        x >= b.left + margin &&
        x < b.right - margin &&
        y >= b.bottom + margin &&
        y < b.top - margin
      )
        candidates.push([x, y]);
    }
    return candidates;
  });
  const fit = jointPlacement(
    domains,
    (a, b, i, j) => distance(a, b) > radii[i] + radii[j],
    undefined,
    undefined,
    expired,
  );
  if (fit.status !== "solved")
    throw Error("WORLD_SITE_SEARCH_" + fit.status + ": " + d.sites.map((s) => s.id).join(","));
  d.sites.forEach((s, i) => (s.at = fit.selected.get(i)!));
  return fit.nodes;
}

const preferredForm = {
  base: "apron",
  city: "apron",
  loading: "dogleg",
  forest: "fork",
  laboratory: "fork",
  transition: "dogleg",
} as const;
// Offsets are in the local road frame. Preserve the role-specific anchors.
export function spreadClusterOffsets(
  initial: XY[],
  count: number,
  lateral: number,
  depth: number,
  side: number,
): XY[] {
  const result = initial.slice(0, count);
  if (result.length === count) return result;
  // Search both shoulders inside the same longitudinal envelope. Leave enough
  // separation to survive the final rotation and rounding onto the tile grid.
  const extent = Math.max(8, depth * 0.4);
  const candidates: XY[] = [];
  for (const sign of [side, -side])
    for (let i = -16; i <= 16; i++)
      candidates.push([round(sign * lateral), round((extent * i) / 16)]);
  while (result.length < count) {
    let best = -1;
    let clearance = Math.SQRT2;
    for (const [i, point] of candidates.entries()) {
      const gap = Math.min(...result.map((other) => distance(point, other)));
      if (gap > clearance) {
        best = i;
        clearance = gap;
      }
    }
    if (best < 0) throw Error("WORLD_CLUSTER_CAPACITY");
    result.push(candidates.splice(best, 1)[0]);
  }
  return result;
}

function propose(site: Site, options: Options, source: ReferenceRule | undefined, index: number) {
  const { role, vary, rule } = options;
  const y = site.yard;
  const aspect = Math.min(1.55, source?.aspect ?? 1.25);
  const target =
    rule?.widthDepthRatio ?? (role === "laboratory" || role === "transition" ? 1 / aspect : aspect);
  const editable = y && !y.outline;
  if (editable && vary.includes("form"))
    y.form = [
      preferredForm[role],
      ...(["apron", "dogleg", "fork"] as const).filter((f) => f !== preferredForm[role]),
    ][index % 3];
  if (editable && vary.includes("proportions")) {
    const area = y.width * y.depth;
    const ratio = [target, 1 / target, 1, y.width / y.depth][index % 4];
    y.width = Math.max(10, Math.min(52, Math.round(Math.sqrt(area * ratio))));
    y.depth = Math.max(10, Math.min(48, Math.round(Math.sqrt(area / ratio))));
  }

  if (index && vary.includes("stations") && y) {
    for (const g of site.groups) {
      if (g.members.some((m) => m.plots?.length) || g.resourceLine) continue;
      const [u, v] = g.at;
      const side = Math.sign(u) || 1;
      const flank = Math.max(y.aisle / 2 + g.radius, y.width / 2 - g.radius - 1);
      const depth = Math.max(0, y.depth / 2 - g.radius - 1);
      g.at = (
        [
          [-u, v],
          [-side * flank, -depth],
          [side * flank, -depth],
          [-side * flank, depth],
          [side * flank, depth],
        ] as XY[]
      )[(index - 1) % 5];
    }
  }
  if (site.dressing && vary.includes("clusters")) {
    const depth = y?.depth ?? 20;
    const margin = source?.local?.medianPropDistance ?? 3;
    const spacing = (y?.aisle ?? 5) / 2 + margin;
    const lateral = Math.max(spacing, (y?.width ?? 20) * 0.4);
    const plantGap = role === "forest" ? (source?.local?.medianPlantSpacing ?? 0) : 0;
    const patterns: Record<typeof role, XY[]> = {
      forest: [
        [1, -0.38],
        [-1, -0.15],
        [1.35, 0.24],
        [-1.2, 0.43],
      ],
      city: [
        [-1, -0.36],
        [1, -0.36],
        [-1, 0.32],
        [1, 0.32],
      ],
      loading: [
        [1, 0.32],
        [1, -0.24],
        [-1, 0.36],
      ],
      laboratory: [
        [-1, 0.3],
        [1, 0.3],
        [1, -0.3],
        [-1, -0.3],
      ],
      base: [
        [-1, 0.4],
        [1, 0.4],
        [-1, -0.32],
        [1, -0.32],
      ],
      transition: [
        [-1, -0.35],
        [1.3, 0.28],
        [-1.4, 0.15],
      ],
    };
    const flank = lateral + plantGap;
    const side = index % 2 ? -1 : 1;
    const offsets = spreadClusterOffsets(
      patterns[role].map(([x, z]) => [round(x * flank * side), round(z * depth)]),
      site.dressing.clusters.length,
      flank,
      depth,
      side,
    );
    site.dressing.clusters.forEach((cluster, i) => {
      cluster.at = offsets[i];
    });
  }
  return {
    target,
    role,
    ...(vary.includes("landform") && site.biome === "natural" && { fitRelief: true as const }),
    ...(vary.includes("frontage") && { frontage: true as const, gameFrame: "east28" as const }),
    ...(vary.includes("frontage") &&
      !rule &&
      source?.flank &&
      source.flank.sides >= 4 && { rampStudy: source.flank.objectsSha }),
    ...(options.surroundings && { surroundings: options.surroundings }),
    ...(!rule &&
      source &&
      role === "transition" &&
      options.surroundings === "buffer" && { roadVerge: "contact" as const }),
    ...(!rule && source?.local && { surveyRevision: source.local.revision }),
    source: rule?.source ?? source?.id ?? "general",
    revision: rule?.revision ?? source?.revision ?? "unknown",
    evidence: rule ? ("author" as const) : source ? ("measured" as const) : ("unknown" as const),
    relationship: relationships[role],
    family: y?.outline ? "authored" : (y?.form ?? "open"),
    fixed: !editable || !vary.includes("proportions"),
  };
}

// A pocket is an opportunity for dressing. Keep it close to the role pattern
// while recovering space lost to the measured corridor. Actual models still
// pass through the surface, route and court solvers.
export function fitPocketMargins(
  d: CampaignDesign,
  spec: ReturnType<typeof compileCampaignDesign>,
) {
  const anchors = new Map(
    d.sites.map((s) => {
      const [x, y] = s.at as XY;
      return [s.id, { x, y }] as const;
    }),
  );
  const roads = spec.connections.map((r) => ({
    ...measureRoute([anchors.get(r.from)!, ...(r.waypoints ?? []), anchors.get(r.to)!]),
    width: r.width ?? 5,
  }));
  const moves = [];
  for (const z of spec.zones) {
    const pockets = z.composition?.pockets;
    if (!pockets?.length || !d.compositionSearch?.sites[z.id]?.vary.includes("clusters")) continue;
    const base = anchors.get(z.id)!;
    for (const [index, pocket] of pockets.entries()) {
      const { center, radius } = pocket;
      const nearest = (p: typeof center) =>
        roads.reduce((m, r) => Math.min(m, routeEdgeDistance(p, r)), Infinity);
      const before = nearest(center);
      if (before >= radius) continue;
      const other = pockets.filter((p) => p !== pocket);
      const gap = (p: typeof center, q: typeof center) => Math.hypot(p.x - q.x, p.y - q.y);
      let best = center,
        score = before,
        after = before;
      const reach = Math.min(4, Math.floor(radius / 2));
      for (let x = -reach; x <= reach; x++)
        for (let y = -reach; y <= reach; y++) {
          const step = Math.hypot(x, y);
          if (!step || step > reach) continue;
          const p = { x: center.x + x, y: center.y + y };
          if (
            Math.min(p.x, p.y, spec.width - p.x, spec.height - p.y) < radius ||
            gap(p, base) > gap(center, base) + reach * 0.75 ||
            other.some((q) => gap(p, q.center) < Math.min(gap(center, q.center), radius + q.radius))
          )
            continue;
          const free = nearest(p);
          const merit = Math.min(radius, free) - 0.35 * step;
          if (merit > score) {
            best = p;
            score = merit;
            after = free;
          }
        }
      if (best !== center) {
        moves.push({
          site: z.id,
          index,
          from: center,
          to: best,
          before: round(before),
          after: round(after),
        });
        pocket.center = best;
      }
    }
  }
  return moves;
}

// A rotation/reflection invariant, ID-free description of the silhouette and route.
function geometry(d: CampaignDesign, spec: ReturnType<typeof compileCampaignDesign>) {
  const sites = d.sites.map((s) => s.at as XY);
  const spans = sites
    .flatMap((p, i) => sites.slice(i + 1).map((q) => Math.round(distance(p, q))))
    .sort((a, b) => a - b);
  const outlines = (spec.siteContours ?? [])
    .map((c) =>
      c.points
        .flatMap((p, i) =>
          c.points.slice(i + 1).map((q) => Math.round(Math.hypot(p.x - q.x, p.y - q.y))),
        )
        .sort((a, b) => a - b),
    )
    .sort();
  const point = (id: string) => d.sites.find((s) => s.id === id)!.at as XY;
  const routes = spec.connections
    .map((c) => {
      const path = [
        point(c.from),
        ...(c.waypoints ?? []).map((p) => [p.x, p.y] as XY),
        point(c.to),
      ];
      return [
        c.kind,
        c.width,
        Math.round(distance(path[0], path.at(-1)!)),
        Math.round(path.slice(1).reduce((sum, p, i) => sum + distance(path[i], p), 0)),
      ];
    })
    .sort();
  // Iterative neighbourhood labels retain connectivity independent of input order, names and decoration.
  let labels = new Map(d.sites.map((s) => [s.id, "site"]));
  for (let i = 0; i < d.sites.length; i++) {
    const previous = labels;
    labels = new Map(
      d.sites.map((s) => [
        s.id,
        hash([
          previous.get(s.id),
          spec.connections
            .flatMap((edge) =>
              edge.from === s.id || edge.to === s.id
                ? [[edge.kind, previous.get(edge.from === s.id ? edge.to : edge.from)]]
                : [],
            )
            .sort(),
        ]),
      ]),
    );
  }
  const topology = hash([...labels.values()].sort());
  return {
    structure: hash({ spans, outlines, routes, topology }),
    topology,
    spans,
    outlines: hash(outlines),
    routes,
  };
}

export async function campaignCandidates(
  design: CampaignDesign,
  seed: number,
  survey?: Survey,
  deadline = planningDeadline(design.compositionSearch?.budgetMs),
) {
  const search = design.compositionSearch!;
  deadline.check("start");
  const { rules, sources } = await campaignIndex(search.catalog);
  deadline.check("references");
  const { study, roadWidth, pinned, reliefSites } = resolveCandidateReferences(
    design, seed, survey, rules, sources,
  );
  // Keep the original terrain available with alternate station placement.
  // Otherwise one failed garrison could rule out the entire original relief.
  const stationControl =
    search.attempts >= 3 &&
    reliefSites.length &&
    Object.values(search.sites).some((o) => o.vary.includes("stations"))
      ? Math.min(1 + 2 * reliefSites.length, search.attempts - 1)
      : -1;
  const seen = new Set<string>();
  const rejected: { index: number; reason: string }[] = [];
  const variants = [];
  for (let index = 0; index < (search.mode === "fast" ? 1 : search.attempts); index++) {
    try {
      deadline.check("candidate");
      const d = structuredClone(design);
      // The author marks permissible shortcuts. Never delete or reroute the mandatory links.
      const addedLinks = (search.optionalLinks ?? []).filter((_, bit) => index & (1 << bit));
      if (d.roads.length + addedLinks.length > 48) throw Error("WORLD_ROUTE_LIMIT");
      d.roads.push(...structuredClone(addedLinks));
      const reliefIndex = index - 1 - Number(stationControl > 0 && index > stationControl);
      const intents = d.sites.map((site) => {
        const options = search.sites[site.id] ?? {
          role: defaultSiteRole(d,site),
          vary: [],
        };
        const reference =
          pinned.get(site.id) ??
          selectSceneReference(rules, options.role, site.tileSet ?? d.tileSet);
        // Change one terrain district at a time. A blocked site must not
        // veto every proposal for a different district in the same design.
        if (
          index &&
          index !== stationControl &&
          reliefSites.length &&
          site.id === reliefSites[reliefIndex % reliefSites.length]
        ) {
          const forms = (["hill", "basin", "plain", "massif", "ravine"] as const).filter(
            (form) => form !== site.landform,
          );
          const turn = Math.floor(reliefIndex / reliefSites.length);
          site.landform = forms[turn % forms.length];
        }
        const proposed=inferSurroundings(d,site,options,reference);
        const intent = {
          ...propose(site,proposed?{...options,surroundings:proposed.surroundings}:options,
            reference,index && index === stationControl ? 1 : index),
          ...proposed,
        };
        if (
          search.concepts &&
          index % 6 === 2 &&
          options.vary.length === 1 &&
          options.vary.includes("clusters") &&
          site.dressing &&
          !search.optionalLinks?.length &&
          design.sites.every(
            (s) =>
              typeof s.at !== "string" && !search.sites[s.id]?.vary.some((v) => v !== "clusters"),
          )
        ) {
          // A third pocket arrangement across the depth of the yard.
          for (const cluster of site.dressing.clusters) cluster.at[1] *= -1;
        }
        return intent;
      });
      // Interpreted widths only guide unpinned widths when the caller granted approach freedom.
      for (const road of d.roads)
        if (
          roadWidth &&
          road.width === undefined &&
          search.sites[road.to]?.vary.includes("approach")
        )
          road.width = Math.max(4, Math.min(8, Math.round(roadWidth)));
      const nodes = fitSites(
        d,
        index === 0 ? seed : seedFor(seed, "layout/" + index),
        deadline.expired,
      );
      const initial = compileCampaignDesign(d, seed);
      let changedRoads = false;
      const approachTrials = [];
      for (const link of initial.connections) {
        if (!search.sites[link.to]?.vary.includes("approach") || link.waypoints?.length || !index)
          continue;
        const a = d.sites.find((s) => s.id === link.from)!.at as XY,
          b = d.sites.find((s) => s.id === link.to)!.at as XY;
        const target = intents[d.sites.findIndex((s) => s.id === link.to)];
        // Pinned studies retain their original contract. The extra local
        // observations inform only automatically selected, editable roads.
        const proposal =
          search.sites[link.to].reference || search.sites[link.to].rule
            ? undefined
            : approachProposal(
                target.source,
                target.surveyRevision,
                seedFor(seed, "approach/" + link.from + "/" + link.to),
                index,
                distance(a, b),
              );
        const sign = proposal?.sign ?? (index % 2 ? 1 : -1);
        const t = proposal?.progress ?? 0.5;
        const offset = (proposal?.offset ?? 0.16) * sign;
        const bend: XY = [
          Math.round(a[0] + (b[0] - a[0]) * t - (b[1] - a[1]) * offset),
          Math.round(a[1] + (b[1] - a[1]) * t + (b[0] - a[0]) * offset),
        ];
        if (proposal)
          approachTrials.push({ from: link.from, to: link.to, ...proposal, proposedBend: bend });
        const road = d.roads.find((r) => r.from === link.from && r.to === link.to);
        changedRoads = true;
        if (road) road.bends = [bend];
        else
          d.roads.push({
            from: link.from,
            to: link.to,
            why: "Turn before the entrance",
            kind: "road",
            role: "main",
            risk: 1,
            width: link.width,
            bends: [bend],
          });
      }
      const detours =
        search.concepts && addedLinks.length ? avoidCliffs(d, initial, addedLinks) : [];
      // Keep the first compile when no approach or shortcut could have changed the roads.
      const spec =
        changedRoads || (search.concepts && addedLinks.length)
          ? compileCampaignDesign(d, seed)
          : initial;
      spec.architecture!.referenceMode = search.catalog??"wol_main";
      spec.architecture!.placedMarkers = true;
      const margins = fitPocketMargins(d, spec);
      const spacing = study ? spacingEvidence(design, d, study) : undefined;
      let cost = spacing?.penalty ?? 0;
      const decisions = d.sites.map((s, i) => {
        const { target, fixed, ...intent } = intents[i];
        const court = spec.siteContours?.find((c) => c.id === s.id);
        const site = spec.architecture!.sites[s.id];
        let observedRatio: number | undefined;
        if (court && site.view) {
          const { from } = site.view,
            [x, y] = s.at as XY;
          const dx = x - from.x,
            dy = y - from.y;
          const span = (u: number, v: number) => {
            const a = court.points.map((p) => p.x * u + p.y * v);
            return Math.max(...a) - Math.min(...a);
          };
          observedRatio = round(span(dy, -dx) / span(dx, dy));
        }
        const error = observedRatio ? Math.abs(Math.log(observedRatio / target)) : Infinity;
        if (search.sites[s.id]?.rule?.required && error > 0.12)
          throw Error("WORLD_REQUIRED_RATIO_CONFLICT: " + s.id);
        if (observedRatio)
          cost += error + (intent.family === preferredForm[intent.role] ? 0 : 0.08);
        const reason = !observedRatio
          ? "No court measurement"
          : fixed && error > 0.12
            ? "Author geometry retained over soft recommendation"
            : error > 0.12
              ? "Closest feasible proportion"
              : "Within ratio tolerance";
        site.composition = { ...intent, requestedRatio: round(target), observedRatio, reason };
        return { id: s.id, ...site.composition };
      });
      const fingerprint = geometry(d, spec);
      if (search.excludeStructures?.includes(fingerprint.structure)) {
        rejected.push({ index, reason: "previously built structure " + fingerprint.structure });
        continue;
      }
      const candidateKey = hash([
        fingerprint.structure,
        ...(search.concepts || search.previousPlanIds?.length
          ? [
              spec.connections.map((c) => c.waypoints),
              d.sites.map((s) => s.dressing?.clusters.map((c) => c.at)),
            ]
          : []),
        d.sites.map((s) => [s.landform, s.groups.map((g) => g.at)]),
      ]);
      if (seen.has(candidateKey)) {
        rejected.push({ index, reason: "same structure" });
        continue;
      }
      seen.add(candidateKey);
      variants.push({
        spec,
        index,
        ...(approachTrials.length && {
          approachTrials: approachTrials.map((p) => {
            const actual =
              spec.connections.find((c) => c.from === p.from && c.to === p.to)?.waypoints ?? [];
            return {
              ...p,
              retained: actual.some((q) => q.x === p.proposedBend[0] && q.y === p.proposedBend[1]),
            };
          }),
        }),
        ...(detours.length && { detours }),
        ...(margins.length && { margins }),
        addedLinks: addedLinks.map(({ from, to }) => ({ from, to })),
        cost: round(cost),
        ...(spacing && { spacing }),
        decisions,
        nodes,
        fingerprint,
      });
    } catch (e) {
      if (!(e instanceof Error) || !/^WORLD_|^CAMPAIGN_/.test(e.message)) throw e;
      deadline.check("candidate");
      rejected.push({ index, reason: e.message });
    }
  }
  deadline.check("ranking");
  variants.sort((a, b) => a.cost - b.cost || a.index - b.index);
  return {
    variants,
    rejected,
    referenceSurvey: survey
      ? {
          revision: survey.source?.sha256 ?? "unknown",
          medianWidth: roadWidth ?? "unknown",
          applied:
            !!roadWidth &&
            design.roads.some(
              (r) => r.width === undefined && search.sites[r.to]?.vary.includes("approach"),
            ),
        }
      : undefined,
  };
}

function resolveCandidateReferences(
  design: CampaignDesign, seed: number, survey: Survey | undefined,
  rules: Awaited<ReturnType<typeof campaignIndex>>["rules"],
  sources: Awaited<ReturnType<typeof campaignIndex>>["sources"],
) {
  const search = design.compositionSearch!;
  const reference = sources.find((s) => s.id === search.eventStudy);
  const study = reference && "eventRegions" in reference ? reference.eventRegions : undefined;
  if (search.eventStudy && !study) throw Error("WORLD_UNKNOWN_EVENT_STUDY: " + search.eventStudy);
  const referenceWidths = Object.values(survey?.roadWidths ?? {}).sort((a, b) => a - b);
  const roadWidth = referenceWidths[Math.floor(referenceWidths.length / 2)];
  for (const key of Object.keys(search.sites))
    if (!design.sites.some((s) => s.id === key)) throw Error("WORLD_UNKNOWN_SCENE: " + key);
  const pinned = new Map<string, ReferenceRule>();
  for (const [site, option] of Object.entries(search.sites)) {
    const ref = option.reference;
    if (!ref) continue;
    if (option.rule) throw Error("WORLD_AMBIGUOUS_SCENE_REFERENCE " + site);
    const rule = rules.find(
      (r) =>
        r.id === ref.mission &&
        r.role === option.role &&
        studyRevision(rules, ref.mission) === ref.revision,
    );
    if (!rule)
      throw Error("WORLD_SCENE_REFERENCE_MISMATCH " + site + "/" + ref.mission + "/" + option.role);
    pinned.set(site, { ...rule, revision: ref.revision });
  }
  const reliefSites = design.sites
    .filter((s) => s.biome === "natural" && search.sites[s.id]?.vary.includes("landform"))
    .map((s) => s.id)
    .sort(
      (a, b) =>
        (seedFor(seed, "relief/" + a) >>> 0) - (seedFor(seed, "relief/" + b) >>> 0) ||
        a.localeCompare(b),
    );
  return { study, roadWidth, pinned, reliefSites };
}
