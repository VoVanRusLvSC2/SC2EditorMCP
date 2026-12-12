type Surface = {
  width: number;
  height: number;
  heightRows: number[][];
  cliffLevels: number[][];
  waterCells?: number[][];
  materialCells?: string[][];
};
type Outcome = "failed" | "unknown" | "passed";

function validVertex(s: Surface, x: number, y: number) {
  const level = s.cliffLevels[y]?.[x];
  return (
    Number.isFinite(s.heightRows[y]?.[x]) && Number.isInteger(level) && level >= 0 && level <= 15
  );
}
function waterStatus(wet: number | undefined, present: boolean): Outcome {
  return wet === 0 || wet === 1 ? "passed" : wet === 2 || !present ? "unknown" : "failed";
}
function rule(
  expected: number,
  locate: (i: number) => { x: number; y: number; side?: "east" | "north" },
) {
  const seen = new Uint8Array(expected);
  let visited = 0,
    duplicates = 0,
    failed = 0,
    unknown = 0;
  const examples: ({ index: number; reason: string } & ReturnType<typeof locate>)[] = [];
  function issue(index: number, reason: string) {
    if (examples.length < 8) examples.push({ index, reason, ...locate(index) });
  }
  return {
    visit(i: number, value: Outcome) {
      if (!Number.isInteger(i) || i < 0 || i >= expected) throw Error("WORLD_COVERAGE_INDEX");
      if (seen[i]) {
        duplicates++;
        issue(i, "duplicate");
        return;
      }
      seen[i] = 1;
      visited++;
      if (value === "failed") failed++;
      if (value === "unknown") unknown++;
      if (value !== "passed") issue(i, value);
    },
    report() {
      if (visited < expected) issue(seen.indexOf(0), "missing");
      const status: Outcome =
        failed || duplicates || visited !== expected
          ? "failed"
          : unknown || !expected
            ? "unknown"
            : "passed";
      return {
        expected,
        visited,
        missing: expected - visited,
        duplicates,
        failed,
        unknown,
        status,
        examples,
      };
    },
  };
}

// Southwest origin. Each cell owns its east and north internal interfaces.
export function worldCoverage(
  s: Surface,
  blocks: readonly (readonly number[])[] = [[0, 0, s.width, s.height]],
) {
  const { width: w, height: h } = s;
  if (![w, h].every((n) => Number.isInteger(n) && n > 0 && n <= 256))
    throw Error("WORLD_COVERAGE_SIZE");
  const cell = (i: number) => ({ x: i % w, y: Math.floor(i / w) });
  const east = (w - 1) * h;
  const vertices = rule((w + 1) * (h + 1), (i) => ({ x: i % (w + 1), y: Math.floor(i / (w + 1)) })),
    cells = rule(w * h, cell),
    edges = rule(east + (h - 1) * w, (i) =>
      i < east
        ? { x: i % (w - 1), y: Math.floor(i / (w - 1)), side: "east" }
        : { ...cell(i - east), side: "north" },
    );
  const material = rule(w * h, cell),
    water = rule(w * h, cell);
  const valid = new Uint8Array((w + 1) * (h + 1));
  for (let y = 0; y <= h; y++)
    for (let x = 0; x <= w; x++) {
      const i = y * (w + 1) + x;
      valid[i] = Number(validVertex(s, x, y));
      vertices.visit(i, valid[i] ? "passed" : "failed");
    }
  for (const block of blocks) {
    const [a, b, c, d] = block;
    if (
      block.length !== 4 ||
      !block.every(Number.isInteger) ||
      a < 0 ||
      b < 0 ||
      c > w ||
      d > h ||
      a >= c ||
      b >= d
    )
      throw Error("WORLD_COVERAGE_BOUNDS");
    for (let y = b; y < d; y++)
      for (let x = a; x < c; x++) {
        const i = y * w + x,
          v = i + y;
        cells.visit(
          i,
          valid[v] && valid[v + 1] && valid[v + w + 1] && valid[v + w + 2] ? "passed" : "failed",
        );
        material.visit(
          i,
          !s.materialCells ? "unknown" : s.materialCells[y]?.[x] ? "passed" : "failed",
        );
        const wet = s.waterCells?.[y]?.[x];
        water.visit(i, waterStatus(wet, !!s.waterCells));
        if (x < w - 1)
          edges.visit(y * (w - 1) + x, valid[v + 1] && valid[v + w + 2] ? "passed" : "failed");
        if (y < h - 1)
          edges.visit((w - 1) * h + i, valid[v + w + 1] && valid[v + w + 2] ? "passed" : "failed");
      }
  }
  const rules = {
    vertexGeometry: vertices.report(),
    cellCorners: cells.report(),
    internalEdgeEndpoints: edges.report(),
    material: material.report(),
    water: water.report(),
  };
  const status: Outcome = Object.values(rules).some((r) => r.status === "failed")
    ? "failed"
    : Object.values(rules).some((r) => r.status === "unknown")
      ? "unknown"
      : "passed";
  return { version: 1, width: w, height: h, origin: "southwest", status, rules };
}

// A single successful snapshot per workspace. This certificate covers only the five
// local predicates above. Navigation, masks, placements and cameras are separate.
type Snapshot = Required<Surface>;
type Placement = {
  kind: string;
  id: string;
  x: number;
  y: number;
  owner?: number;
  rotation?: number;
  scale?: number;
  appearance?: string;
};

// Keep this richer comparison key private to the invalidation pass. Survey
// consumers still receive their original compact placement schema.
export function coveragePlacements(
  objects: readonly import("../placement/document.js").PlacedObjectRecord[],
  survey: readonly Placement[],
): Placement[] {
  const entries = (m: Record<string, string>) =>
    Object.entries(m).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const result: Placement[] = survey.filter((p) => p.kind === "TerrainObject");
  for (const o of objects) {
    if (!o.position || !o.catalogId || !(o.kind === "ObjectUnit" || o.kind === "ObjectDoodad"))
      continue;
    const [x, y, z] = o.position.split(",").map(Number);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    result.push({
      kind: o.kind,
      id: o.catalogId,
      x,
      y,
      appearance: JSON.stringify([
        o.id,
        z,
        o.scale,
        o.rotation,
        o.variation,
        entries(o.attributes),
        entries(o.flags),
      ]),
    });
  }
  return result;
}
type Camera = { id: string; camera: { x: number; y: number; distance: number } };
function footprintChanges(previous: Map<string, number>, current: Map<string, number>) {
  const result: { x: number; y: number }[] = [];
  for (const [object, count] of previous)
    if (current.get(object) !== count) result.push(JSON.parse(object));
  for (const [object] of current) if (!previous.has(object)) result.push(JSON.parse(object));
  return result;
}
function placementCounts(objects: readonly Placement[]) {
  const counts = new Map<string, number>();
  for (const o of objects) {
    const key = JSON.stringify({
      kind: o.kind,
      id: o.id,
      x: o.x,
      y: o.y,
      owner: o.owner,
      rotation: o.rotation,
      scale: o.scale,
      appearance: o.appearance,
    });
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}
function snapshot(s: Surface): Snapshot {
  return {
    width: s.width,
    height: s.height,
    heightRows: s.heightRows.map((row) => row.slice()),
    cliffLevels: s.cliffLevels.map((row) => row.slice()),
    waterCells: s.waterCells!.map((row) => row.slice()),
    materialCells: s.materialCells!.map((row) => row.slice()),
  };
}
export class CoverageCache {
  private last?: {
    surface: Snapshot;
    proof: ReturnType<typeof worldCoverage>;
    objects: Placement[];
    revision: string;
  };
  check(
    s: Surface,
    revision: string,
    placements: readonly Placement[] = [],
    views: readonly Camera[] = [],
  ) {
    const prev = this.last;
    const w = s.width,
      h = s.height;
    const full = (reason: string) => {
      const proof = worldCoverage(s);
      this.last =
        proof.status === "passed"
          ? {
              surface: snapshot(s),
              proof: structuredClone(proof),
              objects: placements.map((p) => ({ ...p })),
              revision,
            }
          : undefined;
      return {
        coverage: proof,
        work: {
          mode: "full",
          reason,
          rechecked: w * h,
          reused: 0,
          priorityViews: views.map((v) => v.id),
          globalNavigation: "recompute",
          reuseFrames: false,
        },
      };
    };
    if (!prev || prev.surface.width !== w || prev.surface.height !== h)
      return full("cold or resized");
    if (!s.materialCells || !s.waterCells) return full("missing channel");
    const old = prev.surface;
    const dirty = new Set<number>(),
      side = 16,
      cols = Math.ceil(w / side);
    function mark(x: number, y: number) {
      if (x >= 0 && x < w && y >= 0 && y < h)
        dirty.add(Math.floor(x / side) + cols * Math.floor(y / side));
    }
    const changedRows = new Set<number>();
    for (let y = 0; y <= h; y++) {
      const heights = s.heightRows[y],
        levels = s.cliffLevels[y],
        wet = s.waterCells[y],
        materials = s.materialCells[y];
      if (!heights || !levels || (y < h && (!wet || !materials))) return full("missing row");
      for (let x = 0; x <= w; x++) {
        if (heights[x] !== old.heightRows[y][x] || levels[x] !== old.cliffLevels[y][x]) {
          changedRows.add(y);
          mark(x, y);
          mark(x - 1, y);
          mark(x, y - 1);
          mark(x - 1, y - 1);
        }
        if (
          y < h &&
          x < w &&
          (wet[x] !== old.waterCells[y][x] || materials[x] !== old.materialCells[y][x])
        ) {
          changedRows.add(y);
          mark(x, y);
        }
      }
    }
    let rechecked = 0;
    const areas: { x: number; y: number; radius: number }[] = [];
    for (const block of dirty) {
      const x0 = (block % cols) * side,
        y0 = Math.floor(block / cols) * side;
      const x1 = Math.min(x0 + side, w),
        y1 = Math.min(y0 + side, h);
      rechecked += (x1 - x0) * (y1 - y0);
      areas.push({ x: (x0 + x1) / 2, y: (y0 + y1) / 2, radius: side * Math.SQRT1_2 });
      // Every internal edge and cell predicate is a conjunction of vertex predicates.
      // Check both endpoints including the neighbouring block's shared boundary.
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          if (!validVertex(s, x, y)) return full("vertex changed validity");
          if (
            x < x1 &&
            y < y1 &&
            (!s.materialCells[y][x] || waterStatus(s.waterCells[y][x], true) !== "passed")
          )
            return full("channel changed validity");
        }
    }
    const same = (a: Placement, b: Placement) =>
      a.x === b.x &&
      a.y === b.y &&
      a.id === b.id &&
      a.kind === b.kind &&
      a.rotation === b.rotation &&
      a.scale === b.scale &&
      a.appearance === b.appearance &&
      a.owner === b.owner;
    let start = 0,
      endOld = prev.objects.length,
      endNew = placements.length;
    while (start < endOld && start < endNew && same(prev.objects[start], placements[start]))
      start++;
    while (
      endOld > start &&
      endNew > start &&
      same(prev.objects[endOld - 1], placements[endNew - 1])
    ) {
      endOld--;
      endNew--;
    }
    const changes = footprintChanges(
      placementCounts(prev.objects.slice(start, endOld)),
      placementCounts(placements.slice(start, endNew)),
    );
    const objects = changes.length ? placements.map((p) => ({ ...p })) : prev.objects;
    const spatial = new Set<number>();
    for (const p of changes) {
      for (
        let y = Math.max(0, Math.floor((p.y - 8) / side));
        y <= Math.min(Math.ceil(h / side) - 1, Math.floor((p.y + 8) / side));
        y++
      )
        for (
          let x = Math.max(0, Math.floor((p.x - 8) / side));
          x <= Math.min(cols - 1, Math.floor((p.x + 8) / side));
          x++
        )
          spatial.add(y * cols + x);
      areas.push({ x: p.x, y: p.y, radius: 8 });
    }
    // A priority list, never a visibility certificate. Tall or unmeasured models
    // can affect more distant cameras, so every changed revision needs new frames.
    const priorityViews = views
      .filter((v) =>
        areas.some(
          (p) => Math.hypot(p.x - v.camera.x, p.y - v.camera.y) <= p.radius + v.camera.distance,
        ),
      )
      .map((v) => v.id);
    for (const y of changedRows) {
      old.heightRows[y] = s.heightRows[y].slice();
      old.cliffLevels[y] = s.cliffLevels[y].slice();
      if (y < h) {
        old.waterCells[y] = s.waterCells[y].slice();
        old.materialCells[y] = s.materialCells[y].slice();
      }
    }
    this.last = { ...prev, revision, objects };
    return {
      coverage: structuredClone(prev.proof),
      work: {
        mode: "local",
        previousRevision: prev.revision,
        rechecked,
        reused: w * h - rechecked,
        blockSize: side,
        surfaceBlocks: [...dirty],
        objectNeighbourhoods: [...spatial],
        changedPlacements: changes.length,
        priorityViews,
        globalNavigation: "recompute",
        reuseFrames: false,
      },
    };
  }
}

// Generated world paints quantize a unit mixture into eight 4-bit channels.
// Check every texel, including both nibbles of the last pair of every block.
export function textureCoverage(
  masks: import("../terrain/document.js").TextureMasks | undefined,
  width: number,
  height: number,
) {
  if (![width, height].every((n) => Number.isInteger(n) && n >= 8 && n <= 256 && n % 8 === 0))
    throw Error("WORLD_TEXTURE_GRID");
  const expected = width * height * 64;
  if (!masks) return { status: "unknown" as const, expected, visited: 0, missing: expected };
  if (masks.width !== width * 8 || masks.height !== height * 8) throw Error("WORLD_TEXTURE_GRID");
  const examples: { x: number; y: number; u: number; v: number; sum: number }[] = [];
  const { bytes } = masks;
  const stride = expected / 2;
  let failed = 0,
    invalidCells = 0,
    visited = 0;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const before = failed;
      for (let v = 0; v < 8; v++) {
        const start = masks.byteIndex(8 * x, 8 * y + v, 0);
        for (let j = 0; j < 4; j++) {
          let left = 0,
            right = 0;
          for (let i = 0, k = start + j; i < 8; i++, k += stride) {
            const b = bytes[k];
            left += b >>> 4;
            right += b & 15;
          }
          visited += 2;
          if (left !== 15) {
            failed++;
            if (examples.length < 8) examples.push({ x, y, u: j * 2, v, sum: left });
          }
          if (right !== 15) {
            failed++;
            if (examples.length < 8) examples.push({ x, y, u: j * 2 + 1, v, sum: right });
          }
        }
      }
      if (failed !== before) invalidCells++;
    }
  return {
    status: failed || visited !== expected ? ("failed" as const) : ("passed" as const),
    cells: width * height,
    expected,
    visited,
    missing: expected - visited,
    failed,
    invalidCells,
    examples,
  };
}

// Reconstruct the applicable domains independently of the submitted rule list.
// Unknown channels remain inconclusive, never positive, in a well-formed report.
export function coverageIssues(
  c: ReturnType<typeof worldCoverage>,
  texture?: ReturnType<typeof textureCoverage>,
) {
  const { width: w, height: h } = c;
  const bad: string[] = [];
  if (
    c.version !== 1 ||
    c.origin !== "southwest" ||
    ![w, h].every((n) => Number.isSafeInteger(n) && n > 0 && n <= 256)
  )
    return ["grid"];
  const cells = w * h;
  const expected = {
    vertexGeometry: (w + 1) * (h + 1),
    cellCorners: cells,
    internalEdgeEndpoints: (w - 1) * h + (h - 1) * w,
    material: cells,
    water: cells,
  };
  let unknown = false;
  for (const key of Object.keys(expected) as (keyof typeof expected)[]) {
    const r = c.rules?.[key],
      n = expected[key];
    if (
      !r ||
      r.expected !== n ||
      r.visited !== n ||
      r.missing !== 0 ||
      r.failed !== 0 ||
      r.duplicates !== 0 ||
      !Number.isSafeInteger(r.unknown) ||
      r.unknown < 0 ||
      r.unknown > n ||
      r.status !== (r.unknown || !n ? "unknown" : "passed")
    )
      bad.push(key);
    if (r?.unknown || !n) unknown = true;
  }
  if (c.status !== (unknown ? "unknown" : "passed")) bad.push("summary");
  if (
    texture?.status === "passed" &&
    (texture.cells !== cells ||
      texture.expected !== cells * 64 ||
      texture.visited !== cells * 64 ||
      texture.failed !== 0 ||
      texture.invalidCells !== 0 ||
      texture.missing !== 0)
  )
    bad.push("textureWeights");
  return bad;
}
