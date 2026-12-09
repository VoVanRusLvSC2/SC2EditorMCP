import fs from "node:fs/promises";
import type { Workspace } from "../../core/workspace.js";
import { parseTacticalSurvey, type Survey } from "./tacticalScheme.js";
import { measureCampaignStops } from "./comparePlans.js";

type Band = { absolute?: number; fraction?: number };
const criteria = {
  mapArea: {
    unit: "cells",
    band: { fraction: 0.2 },
    use: "Set the walking scale before fitting districts.",
  },
  aspect: {
    unit: "width/height",
    band: { absolute: 0.15 },
    use: "Fit the operation to the canvas proportions.",
  },
  playable: {
    unit: "% of map",
    band: { absolute: 7 },
    use: "Reserve space outside the playable boundary.",
  },
  assaults: {
    unit: "encounters",
    band: { absolute: 0 },
    use: "Count authored assault destinations separately from service or approach stops.",
  },
  support: {
    unit: "bases",
    band: { absolute: 0 },
    use: "Plan the player's support stop and its access.",
  },
  advance: {
    unit: "map diagonals",
    band: { fraction: 0.2 },
    use: "Measure the featured actor's total march, including bends.",
  },
  tiers: {
    unit: "occupied tiers",
    band: { absolute: 0 },
    use: "Reserve low ground, working floors and raised districts.",
  },
  dominantTier: {
    unit: "% of cells",
    band: { absolute: 10 },
    use: "Limit how much of the map reads as a single flat floor.",
  },
  cliff: {
    unit: "% of cells",
    band: { absolute: 4 },
    use: "Budget boundary relief around the operation.",
  },
  ramps: {
    unit: "ramps/1000 cells",
    band: { fraction: 0.25 },
    use: "Connect floors with purposeful approaches.",
  },
  painted: {
    unit: "materials",
    band: { absolute: 1 },
    use: "Give the painted material families an architectural job.",
  },
  materialPair: {
    unit: "% of mask weight",
    band: { absolute: 10 },
    use: "Balance the two primary surfaces against all accents.",
  },
  mixed: {
    unit: "% of painted texels",
    band: { absolute: 15 },
    use: "Design shoulders and transitions between dominant materials.",
  },
  scenery: {
    unit: "doodads/100 cells",
    band: { fraction: 0.25 },
    use: "Budget total dressing at the scale of the map.",
  },
  occupied: {
    unit: "% of 5x5 sectors",
    band: { absolute: 10 },
    use: "Place dense clusters and deliberate clear space.",
  },
  forces: {
    unit: "unit records/100 cells",
    band: { fraction: 0.25 },
    use: "Budget preplaced units, structures and resources together.",
  },
  surfaceObjects: {
    unit: "surface objects/1000 cells",
    band: { fraction: 0.35 },
    use: "Allow ground inserts in the industrial floor budget.",
  },
} satisfies Record<string, { unit: string; band: Band; use: string }>;
type Metric = keyof typeof criteria;
type Reading = { value: number; basis: "survey" | "annotation" | "estimate" };
const read = (value: number, basis: Reading["basis"] = "survey"): Reading => ({ value, basis });
const round = (n: number) => Math.round(n * 1000) / 1000;

export async function readCampaignSurvey(workspace: Workspace, filename: string) {
  const file = workspace.resolveUserPath(filename);
  if ((await fs.stat(file)).size > 8 * 1024 * 1024) throw Error("WORLD_TACTICAL_SURVEY_TOO_LARGE");
  return parseTacticalSurvey(await fs.readFile(file));
}

export function campaignProfile(s: Survey) {
  const area = s.width * s.height;
  const levels = new Map<number, number>();
  const inside = new Map<number, number>(), outside = new Map<number, number>();
  const b = s.source.evidence?.playable === "missing" ? undefined : s.playable;
  let cliffCells = 0;
  for (let y = 0; y < s.height; y++) {
    for (let x = 0; x < s.width; x++) {
      const level = s.cliffLevels[y][x];
      levels.set(level, (levels.get(level) ?? 0) + 1);
      if (b) {
        const segment = x + 0.5 >= b.left && x + 0.5 < b.right && y + 0.5 >= b.bottom && y + 0.5 < b.top
          ? inside : outside;
        segment.set(level, (segment.get(level) ?? 0) + 1);
      }
      if (
        (x > 0 && s.cliffLevels[y][x - 1] !== level) ||
        (x + 1 < s.width && s.cliffLevels[y][x + 1] !== level) ||
        (y > 0 && s.cliffLevels[y - 1][x] !== level) ||
        (y + 1 < s.height && s.cliffLevels[y + 1][x] !== level)
      )
        cliffCells++;
    }
  }
  const weights = new Map<string, number>();
  let paintedTexels = 0,
    mixedTexels = 0;
  for (const block of s.textureBlocks ?? []) {
    paintedTexels += block.paintedTexels;
    mixedTexels += block.mixedTexels;
    for (const [id, w] of Object.entries(block.weights))
      weights.set(id, (weights.get(id) ?? 0) + w);
  }
  const materials = [...weights].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const totalWeight = materials.reduce((sum, [, w]) => sum + w, 0);
  const counts = { Doodad: 0, Unit: 0, TerrainObject: 0 };
  const occupied = new Set<number>();
  const columns = Math.ceil(s.width / 5);
  for (const p of s.placements) {
    if (p.x < 0 || p.y < 0 || p.x >= s.width || p.y >= s.height) continue;
    counts[p.kind]++;
    if (p.kind === "Doodad") occupied.add(Math.floor(p.y / 5) * columns + Math.floor(p.x / 5));
  }
  const preview = Boolean(s.source.planId && !s.source.sha256);
  const objectsKnown =
    s.source.evidence?.objects !== "missing" &&
    Boolean(s.source.evidence?.objects === "archive" || s.placements.length);
  const dressingKnown = objectsKnown && !preview;
  const forceCountsKnown = objectsKnown && (!preview || counts.Unit > 0);
  const cliffsKnown = s.source.evidence?.cliffs !== "missing";
  const stops = s.firstLook?.stops;
  const routes = s.firstLook?.routes.filter((r) => r.kind === "advance") ?? [];
  const march = routes.reduce(
    (sum, r) =>
      sum +
      r.points
        .slice(1)
        .reduce((d, p, i) => d + Math.hypot(p[0] - r.points[i][0], p[1] - r.points[i][1]), 0),
    0,
  );
  const metrics: Record<Metric, Reading | null> = {
    mapArea: read(area),
    aspect: read(s.width / s.height),
    playable:
      b && s.source.evidence?.playable !== "missing"
        ? read((100 * (b.right - b.left) * (b.top - b.bottom)) / area)
        : null,
    assaults: stops ? read(stops.filter((p) => p.kind === "assault").length, "annotation") : null,
    support: stops ? read(stops.filter((p) => p.kind === "base").length, "annotation") : null,
    advance: routes.length
      ? read(
          march / Math.hypot(s.width, s.height),
          routes.some((r) => r.uncertain) ? "estimate" : "annotation",
        )
      : null,
    tiers: cliffsKnown ? read(levels.size) : null,
    dominantTier: cliffsKnown ? read((100 * Math.max(...levels.values())) / area) : null,
    cliff: cliffsKnown ? read((100 * cliffCells) / area) : null,
    ramps:
      s.ramps && s.source.evidence?.ramps !== "missing"
        ? read((1000 * s.ramps.length) / area)
        : null,
    painted: totalWeight ? read(weights.size) : null,
    materialPair: totalWeight
      ? read((100 * materials.slice(0, 2).reduce((sum, [, w]) => sum + w, 0)) / totalWeight)
      : null,
    mixed: paintedTexels ? read((100 * mixedTexels) / paintedTexels) : null,
    scenery: dressingKnown ? read((100 * counts.Doodad) / area) : null,
    occupied: dressingKnown
      ? read((100 * occupied.size) / (columns * Math.ceil(s.height / 5)))
      : null,
    forces: forceCountsKnown ? read((100 * counts.Unit) / area) : null,
    surfaceObjects: dressingKnown ? read((1000 * counts.TerrainObject) / area) : null,
  };
  return {
    name: s.name,
    encounters:
      forceCountsKnown && stops
        ? measureCampaignStops(s).flatMap((group, role) =>
            group.map(({ title, inventory, garrison }, i) => ({
              role: role === 0 ? "base" : "assault",
              index: i + 1,
              title,
              within20Cells: inventory,
              dominantOwnerWithin10Cells: Array.isArray(garrison) ? garrison[1] : null,
            })),
          )
        : null,
    source: s.source,
    size: [s.width, s.height],
    preview,
    rampCount: metrics.ramps ? s.ramps!.length : null,
    inventory: {
      forces: forceCountsKnown ? counts.Unit : null,
      doodads: dressingKnown ? counts.Doodad : null,
      surfaceObjects: dressingKnown ? counts.TerrainObject : null,
    },
    tierShare: cliffsKnown
      ? Object.fromEntries(
          [...levels].sort(([a], [b]) => a - b).map(([id, n]) => [id, round((100 * n) / area)]),
        )
      : null,
    tierCells: cliffsKnown ? Object.fromEntries(levels) : null,
    tierRegions: cliffsKnown && b ? { playable: Object.fromEntries(inside), perimeter: Object.fromEntries(outside) } : null,
    materialShare: Object.fromEntries(
      materials.map(([id, n]) => [id, round((100 * n) / totalWeight)]),
    ),
    metrics,
  };
}

function distributeTiers(counts: Record<string, number>, cells: number) {
  const sourceCells = Object.values(counts).reduce((a, b) => a + b, 0);
  if (!sourceCells) return cells === 0 ? {} : null;
  const shares = Object.entries(counts)
    .map(([tier, count]) => {
      const scaled = (count * cells) / sourceCells;
      return { tier, cells: Math.floor(scaled), remainder: scaled % 1 };
    })
    .sort((a, b) => b.remainder - a.remainder || Number(a.tier) - Number(b.tier));
  const leftover = cells - shares.reduce((sum, s) => sum + s.cells, 0);
  return Object.fromEntries(shares.map((s, i) => [s.tier, s.cells + Number(i < leftover)]));
}

function layoutBudget(profile: ReturnType<typeof campaignProfile>, width: number, height: number) {
  const cells = width * height;
  const sourceCells = profile.size[0] * profile.size[1];
  const scaledCount = (n: number | null) =>
    n === null ? null : Math.round((n * cells) / sourceCells);
  const occupied = profile.metrics.occupied;
  return {
    size: [width, height],
    totalCells: cells,
    tierCells: profile.tierCells && distributeTiers(profile.tierCells, cells),
    playableCells: profile.metrics.playable
      ? Math.round((profile.metrics.playable.value * cells) / 100)
      : null,
    ramps: scaledCount(profile.rampCount),
    doodads: scaledCount(profile.inventory.doodads),
    occupiedDecorSectors5x5: occupied
      ? Math.round((occupied.value * Math.ceil(width / 5) * Math.ceil(height / 5)) / 100)
      : null,
    unitRecords: scaledCount(profile.inventory.forces),
    surfaceObjects: scaledCount(profile.inventory.surfaceObjects),
  };
}

export function studyCampaign(
  reference: Survey,
  candidate?: Survey,
  targetSize?: [number, number],
) {
  const baseline = campaignProfile(reference);
  const proposed = candidate && campaignProfile(candidate);
  const rows = (Object.keys(criteria) as Metric[]).map((id) => {
    const { unit, band, use } = criteria[id];
    const left = baseline.metrics[id],
      right = proposed?.metrics[id] ?? null;
    const tolerance: Band = band;
    const margin = left
      ? Math.max(tolerance.absolute ?? 0, Math.abs(left.value) * (tolerance.fraction ?? 0))
      : null;
    const state = !proposed
      ? "reference"
      : !left || !right
        ? "unknown"
        : left.basis === "estimate" || right.basis === "estimate"
          ? "estimate"
          : Math.abs(left.value - right.value) <= margin! + 1e-10
            ? "within"
            : "outside";
    return {
      id,
      unit,
      reference: left ? round(left.value) : null,
      candidate: right ? round(right.value) : null,
      referenceBasis: left?.basis ?? null,
      candidateBasis: right?.basis ?? null,
      tolerance: margin === null ? null : round(margin),
      state,
      use,
    };
  });
  const comparable = rows.filter((r) => r.state === "within" || r.state === "outside").length;
  const matched = rows.filter((r) => r.state === "within").length;
  const header = ({ metrics: _metrics, ...rest }: ReturnType<typeof campaignProfile>) => rest;
  return {
    version: 1,
    layoutBudget: layoutBudget(
      baseline,
      targetSize?.[0] ?? candidate?.width ?? reference.width,
      targetSize?.[1] ?? candidate?.height ?? reference.height,
    ),
    reliefAdjustments: baseline.tierRegions && proposed?.tierRegions ? Object.fromEntries(
      (["playable", "perimeter"] as const).map(region => {
        const current = proposed.tierRegions![region];
        const capacity = Object.values(current).reduce((a, b) => a + b, 0);
        const target = distributeTiers(baseline.tierRegions![region], capacity);
        const tiers = [...new Set([...Object.keys(current), ...Object.keys(target ?? {})])].map(Number).sort((a,b) => a-b);
        return [region, target && tiers.map(tier => ({ tier, current: current[tier] ?? 0, target: target[tier] ?? 0,
          change: (target[tier] ?? 0) - (current[tier] ?? 0) }))];
      })) : null,
    reference: header(baseline),
    ...(proposed && { candidate: header(proposed) }),
    rows,
    ...(proposed && {
      summary: {
        total: rows.length,
        comparable,
        matched,
        coveragePct: round((100 * comparable) / rows.length),
        matchedPctOfAll: round((100 * matched) / rows.length),
        matchedPctOfComparable: comparable ? round((100 * matched) / comparable) : null,
        meets90PctOfAll: matched * 10 >= rows.length * 9,
      },
    }),
  };
}
