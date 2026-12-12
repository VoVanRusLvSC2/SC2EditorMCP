import { materialStudies } from "./materialStudies.js";
import type { WorldLayout, WorldSpec } from "./plan.js";
import { routeEdgeDistance } from "./worldGeometry.js";
import { areaDistance, gridAreaRows } from "../terrain/geometry.js";
type Point = { x: number; y: number };
type Mark = NonNullable<WorldSpec["siteContours"]>[number];

export function studiedEdge(source: string, revision: string, ground: string, material: string) {
  const study = materialStudies.find((m) => m.id === source && m.revision === revision);
  const layer = study?.layers.find((l) => l.id === material);
  const contacts = layer?.neighbors.find(([id]) => id === ground)?.[1];
  if (!study || !layer || !contacts || contacts < 8 || layer.cells < 32) return;
  const share = contacts / layer.neighbors.reduce((n, [, count]) => n + count, 0);
  return { mission: study.id, sha: study.sha, span: layer.span, contacts, share };
}

// Search in the local road frame. A clearing gets an irregular vegetated
// tongue, a service court a straight inset with a clipped end. Neither
// treatment may consume the walkable centre or spill into another site.
export function vergeFinish(spec: WorldSpec, layout: WorldLayout, id: string, preferred: Point) {
  const index = layout.zones.findIndex((z) => z.id === id);
  const zone = layout.zones[index],
    site = spec.architecture?.sites[id];
  const role = site?.composition?.role,
    palette = zone?.materials;
  const forest = role === "forest",
    court = spec.architecture?.courts?.find((c) => c.site === id);
  const floor = spec.siteContours?.find((c) => c.zone === id && c.id === court?.footprint);
  const prefix = "Verge" + index + "G";
  if (
    !zone ||
    !site?.composition ||
    !(forest
      ? ["woodland", "pasture"].includes(site.composition.surroundings ?? "")
      : site.composition.frontage) ||
    !palette?.continuousGround ||
    !zone.decorGroups?.some((g) => g.afterDressing) ||
    (spec.siteContours?.length ?? 0) > 78 ||
    spec.siteContours?.some((c) => c.id.startsWith(prefix)) ||
    (forest
      ? !!court
      : !["laboratory", "loading"].includes(role ?? "") ||
        !floor ||
        floor.grade ||
        floor.cliffLevel !== undefined ||
        court?.finishes?.length ||
        zone.courtMarkings)
  )
    return [];
  const material = forest
    ? palette.scatter?.find((x) => /Foliage|Brush|Moss/i.test(x))
    : role === "loading"
      ? palette.road
      : palette.trim;
  if (!material || material === floor?.material || material === palette.ground) return [];
  const c = site.composition;
  const ground = floor?.material ?? palette.ground;
  const edge =
    c.evidence === "measured" && ground && c.source && c.revision
      ? studiedEdge(c.source, c.revision, ground, material)
      : undefined;
  // A soft dirt-to-concrete contact is an eroded rim, not an isolated
  // rectangle of loose earth in the middle of an intact working floor.
  const eroded =
    !!floor &&
    /Dirt|Sand|Rough|Mud|Gravel/i.test(material) &&
    /Concrete|Tiles|Plates|Metal/i.test(floor.material);
  const center = zone.center;
  const action = site.actionArea ?? { ...center, radius: 2.5 };
  const area = floor && { type: "polygon" as const, points: floor.points };
  const choices: { score: number; mark: Mark; at: Point }[] = [];
  const routes = layout.routes.filter((r) => r.from === id || r.to === id);
  const shape = forest
    ? [
        [-3, -1],
        [-1, -1.7],
        [1.5, -1.25],
        [3.6, 0.15],
        [1.3, 1.1],
        [0.5, 2],
        [-2, 1.4],
      ]
    : role === "loading"
      ? [
          [-3, -1.6],
          [2, -1.6],
          [3.2, -0.5],
          [3.2, 1.6],
          [-3, 1.6],
        ]
      : [
          [-3.8, -1.1],
          [3.8, -1.1],
          [3.8, 1.1],
          [-3.8, 1.1],
        ];
  const crossScale = edge ? Math.max(0.7, Math.min(1.25, edge.span[1] / (forest ? 3.5 : 4))) : 1;
  for (const route of routes) {
    const seg = route.from === id ? route.segments[0] : route.segments.at(-1);
    if (!seg || seg.length < 5) continue;
    const dx = seg.dx / seg.length,
      dy = seg.dy / seg.length;
    for (const side of [-1, 1])
      for (const offset of [2.4, 3.5, 4.6])
        for (const along of [-4, -2, 0, 2, 4]) {
          const at = {
            x: center.x + dx * along - dy * side * (route.width / 2 + offset),
            y: center.y + dy * along + dx * side * (route.width / 2 + offset),
          };
          const points = shape.map(([u, v]) => ({
            x: Math.round(at.x + dx * u - dy * v * crossScale),
            y: Math.round(at.y + dy * u + dx * v * crossScale),
          }));
          if (
            points.some(
              (p) => p.x < 4 || p.y < 4 || p.x > spec.width - 4 || p.y > spec.height - 4,
            ) ||
            new Set(points.map((p) => p.x + "," + p.y)).size !== points.length
          )
            continue;
          const rim = area ? Math.min(...points.map((p) => areaDistance(area, p))) : 0;
          if (eroded && rim > 2) continue;
          const patch = { type: "polygon" as const, points };
          if (!gridAreaRows(patch, 2).length) continue;
          let safe = true;
          for (
            let y = Math.min(...points.map((p) => p.y)) - 1;
            y <= Math.max(...points.map((p) => p.y)) + 1 && safe;
            y += 0.5
          )
            for (
              let x = Math.min(...points.map((p) => p.x)) - 1;
              x <= Math.max(...points.map((p) => p.x)) + 1;
              x += 0.5
            ) {
              const p = { x, y };
              if (areaDistance(patch, p) < -0.4) continue;
              if (
                layout.blocks[Math.floor(y / 8) * (spec.width / 8) + Math.floor(x / 8)] !== index ||
                Math.hypot(x - action.x, y - action.y) < action.radius + 0.2 ||
                (area && areaDistance(area, p) < 0.4) ||
                layout.routes.some((r) => routeEdgeDistance(p, r) < 0.25) ||
                spec.siteContours?.some(
                  (c) =>
                    c !== floor && areaDistance({ type: "polygon", points: c.points }, p) > -0.25,
                )
              ) {
                safe = false;
                break;
              }
            }
          if (!safe) continue;
          const score =
            Math.hypot(at.x - center.x - preferred.x, at.y - center.y - preferred.y) +
            Math.max(0, Math.abs(at.x - center.x) - 4.5) +
            (eroded ? rim * 2 : 0);
          choices.push({
            score,
            at,
            mark: {
              id: prefix + "0",
              zone: id,
              material,
              points,
              edgeBlend: forest ? 1.05 : eroded ? 1.6 : 0.45,
              strength: forest
                ? 0.94
                : eroded
                  ? Math.min(0.46, 0.29 + (edge?.share ?? 0.12))
                  : 0.85,
              purpose:
                (forest ? "Understory beside " : "Service inset beside ") +
                route.from +
                " to " +
                route.to +
                (edge
                  ? " (" +
                    edge.mission +
                    ", " +
                    edge.contacts +
                    " contacts, span " +
                    edge.span.join("/") +
                    ")"
                  : ""),
            },
          });
        }
  }
  choices.sort((a, b) => a.score - b.score);
  const first = choices[0];
  if (!first) return [];
  const other = choices.find(
    (c) =>
      Math.hypot(c.at.x - first.at.x, c.at.y - first.at.y) > 9 && Math.abs(c.at.x - center.x) < 6.5,
  );
  const marks = [first.mark];
  if (other && role !== "laboratory") {
    const secondary = forest ? palette.scatter?.find((m) => /Yellow|Dry/i.test(m)) : palette.trim;
    if (secondary && secondary !== floor?.material && (!eroded || secondary === material))
      marks.push({
        ...other.mark,
        id: prefix + "1",
        material: secondary,
        strength: eroded ? 0.34 : 0.78,
        purpose: "Secondary " + secondary + " patch beside the same approach",
      });
  }
  return marks;
}

// A worn outside strip where two matching decks turn through the same buffer.
// Derive its width from actual contacts in the selected material study.
export function bendVerge(spec: WorldSpec, layout: WorldLayout, id: string) {
  const c = spec.architecture?.sites[id]?.composition;
  const zone = layout.zones.find((z) => z.id === id);
  const m = zone?.materials;
  if (
    !spec.architecture?.referenceMode ||
    zone?.biome !== "natural" ||
    !m?.continuousGround ||
    !m.ground ||
    (c?.roadVerge !== "contact" && c?.roadVerge !== "trim") ||
    c.role !== "transition" ||
    c.surroundings !== "buffer" ||
    c.evidence !== "measured" ||
    !c.source ||
    !c.revision
  )
    return;
  const links = layout.routes.filter((r) => r.from === id || r.to === id);
  if (
    links.length !== 2 ||
    links.some((r) => r.kind !== "road" || r.bankBoundary || !r.pavement || r.points.length < 2)
  )
    return;
  const [a, b] = links;
  const finish = a.pavement!;
  if (b.pavement!.floor !== finish.floor || b.pavement!.trim !== finish.trim || b.pavement!.shoulder !== finish.shoulder || b.width !== a.width)
    return;
  const [[p, l], [q, r]] = links.map((link) =>
    link.from === id ? link.points : [...link.points].reverse(),
  );
  if (p.x !== q.x || p.y !== q.y) return;
  const len = Math.hypot(l.x - p.x, l.y - p.y) * Math.hypot(r.x - p.x, r.y - p.y);
  const cosine = ((l.x - p.x) * (r.x - p.x) + (l.y - p.y) * (r.y - p.y)) / len;
  if (!(cosine > -0.94 && cosine < 0.1)) return;
  // For a second pass the border must have measured neighbours on BOTH
  // sides. Borrow a local trim from this site's own palette, never a new bank.
  const border = c.roadVerge === "trim";
  for (const material of border ? [m.trim] : m.scatter ?? []) {
    if (!material) continue;
    if (border && (!studiedEdge(c.source,c.revision,finish.floor,material) ||
        !finish.trim || !studiedEdge(c.source,c.revision,finish.trim,material))) continue;
    if ([m.ground, m.road, finish.floor, finish.trim].includes(material)) continue;
    const edge = studiedEdge(c.source, c.revision, m.ground, material);
    if (!edge) continue;
    return {
      center: p,
      radius: a.width * 2.6,
      material,
      span: Math.min(3, Math.max(1.5, edge.span[1])),
      shoulder: finish.shoulder,
    };
  }
}
