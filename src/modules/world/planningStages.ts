import { promises as fs } from "node:fs";
import path from "node:path";
import { digest } from "./buildSupport.js";
import type { WorldSpec, WorldLayout } from "./plan.js";
import type { WorldWorkspace } from "./workspace.js";

export type Level = 1 | 2 | 3;
export type Planning = {
  throughLevel?: Level;
  scope?: "full" | "layout" | "landscape";
  views?: boolean;
};
export type Frozen = {
  sha256: string;
  indexedCells?: number;
  fillRevision?: { basedOn: string; changed: string[]; exposure: number; ambientGain?: number };
  courtRevision?: {
    basedOn: string;
    zone: string;
    style: string;
    count: number;
    changed: string[];
  };
  groupRevision?: {
    basedOn: string;
    changed: string[];
    count: number;
    groups: { zone: string; id: string }[];
  };
  paintHistory?: Omit<import("./frozenScene.js").SurfaceBrush, "directory">[][];
  surfaceRevision?: {
    basedOn: string;
    changed: string[];
    texels: number;
    issues: string[];
  };
  lightingRevision?: {
    basedOn: string;
    changed: string[];
    additions: NonNullable<NonNullable<WorldSpec["architecture"]>["localLights"]>;
  };
  components: Record<string, string>;
  coverage: { cells: number; vertices: number; internalEdges: number; maskSamples: number };
};
export type Stage = {
  version: 1;
  level: Level;
  scope: "full" | "layout" | "landscape";
  parent?: string;
  frozen?: Frozen;
  decisions?: ReturnType<typeof conceptDecisions> | ReturnType<typeof zoneDecisions>;
  references?: string;
};
export type Inputs = {
  spec: WorldSpec;
  layout: WorldLayout;
  resources: Awaited<ReturnType<WorldWorkspace["resources"]>>;
};

export async function readPlan(
  root: string,
  id: string,
  expected?: number,
): Promise<Inputs & { stage?: Stage }> {
  if (!/^[a-f0-9]{64}$/.test(id)) throw Error("WORLD_INVALID_PLAN_ID");
  const raw = await fs.readFile(path.join(root, id, "plan.json"), "utf8");
  if (digest(raw) !== id) throw Error("WORLD_STALE_PLAN");
  const saved = JSON.parse(raw) as Inputs & { stage?: Stage };
  const stage = saved.stage;
  if (
    stage &&
    (stage.version !== 1 ||
      ![1, 2, 3].includes(stage.level) ||
      Boolean(stage.frozen) !== (stage.level === 3) ||
      (stage.level === 1 ? !!stage.parent : !stage.parent))
  )
    throw Error("WORLD_INVALID_STAGE");
  if (expected !== undefined && stage?.level !== expected)
    throw Error("WORLD_INVALID_STAGE_PARENT");
  if (stage) {
    const decisions =
      stage.level === 1
        ? conceptDecisions(saved)
        : stage.level === 2
          ? zoneDecisions(saved)
          : undefined;
    if (JSON.stringify(stage.decisions) !== JSON.stringify(decisions))
      throw Error("WORLD_STAGE_DECISIONS_CHANGED");
    if (stage.parent) {
      const parent = await readPlan(root, stage.parent, stage.level - 1);
      if (parent.stage?.scope !== stage.scope || parent.stage.references !== stage.references)
        throw Error("WORLD_INVALID_STAGE_PARENT");
      assertInputs(stage.parent, saved, parent.stage);
    }
  }
  return saved;
}

export function assertInputs(id: string, { spec, resources, layout }: Inputs, stage?: Stage) {
  if (digest(JSON.stringify({ spec, resources, layout, stage })) !== id)
    throw Error("WORLD_PLAN_INPUTS_CHANGED");
}

// Publish the plan and all its data together, including on concurrent identical requests.
export async function publishPlan(root: string, payload: string, frozen?: Buffer) {
  const id = digest(payload);
  const target = path.join(root, id);
  await fs.mkdir(root, { recursive: true });
  const draft = await fs.mkdtemp(path.join(root, "pending-"));
  try {
    await fs.writeFile(path.join(draft, "plan.json"), payload);
    if (frozen) await fs.writeFile(path.join(draft, "atlas.gz"), frozen);
    await fs.rename(draft, target).catch(async (error) => {
      if (
        !["EEXIST", "ENOTEMPTY", "EPERM"].includes(error.code) ||
        (await fs.readFile(path.join(target, "plan.json"), "utf8")) !== payload ||
        (frozen && !(await fs.readFile(path.join(target, "atlas.gz"))).equals(frozen))
      )
        throw error;
    });
  } finally {
    await fs.rm(draft, { recursive: true, force: true });
  }
  return id;
}

export function verifyComponents(expected: Record<string, string>, actual: Record<string, string>) {
  for (const name of new Set([...Object.keys(expected), ...Object.keys(actual)]))
    if (expected[name] !== actual[name]) throw Error("WORLD_ATLAS_COMPONENT_CHANGED: " + name);
}

export function summary(planId: string, stage: Stage) {
  return {
    planId,
    level: stage.level,
    name: (["concept", "zoneLayout", "technicalAtlas"] as const)[stage.level - 1],
    parent: stage.parent,
    scope: stage.scope,
    buildable: stage.level === 3,
    referenceRevision: stage.references,
    coverage: stage.frozen?.coverage,
    indexedCells: stage.frozen?.indexedCells,
    snapshotSha256: stage.frozen?.sha256,
    lightingRevision: stage.frozen?.lightingRevision,
    surfaceRevision: stage.frozen?.surfaceRevision,
    groupRevision: stage.frozen?.groupRevision,
    courtRevision: stage.frozen?.courtRevision,
    fillRevision: stage.frozen?.fillRevision,
  };
}

export function conceptDecisions({ spec, layout }: Pick<Inputs, "spec" | "layout">) {
  const reached = new Set(spec.starts);
  for (let n = 0; n < layout.zones.length; n++) {
    const count = reached.size;
    for (const { from, to } of layout.routes) {
      if (reached.has(from)) reached.add(to);
      if (reached.has(to)) reached.add(from);
    }
    if (count === reached.size) break;
  }
  for (const zone of [...(spec.stages ?? []).map((s) => s.zone), spec.objective]) {
    if (zone && !reached.has(zone)) throw Error("WORLD_CONCEPT_DISCONNECTED: " + zone);
  }
  const a = layout.architecture;
  return {
    goal: a?.goal,
    starts: spec.starts,
    objective: spec.objective,
    locations: layout.zones.map(({ id, center, landform }) => ({
      id,
      center,
      landform,
      purpose: spec.architecture?.sites[id]?.purpose,
    })),
    progression: spec.stages?.map(({ id, zone, title }) => ({ id, zone, title })),
    links: layout.routes.map(({ from, to }) => [from, to]),
    alternatives: a?.detours,
    landforms: a?.landforms,
  };
}

export function zoneDecisions({ spec, layout }: Pick<Inputs, "spec" | "layout">) {
  const { zones, routes, architecture: a } = layout;
  return {
    approaches: routes.map(({ from, to, width, points, pavement }) => {
      if (!points.length || width <= 0) throw Error("WORLD_INVALID_APPROACH: " + from + "/" + to);
      return { from, to, width, entry: points[0], exit: points.at(-1), pavement };
    }),
    zones: zones.map(({ id, tileSet }, i) => ({
      id,
      tileSet,
      materials: spec.zones[i].materials,
      entrances: routes.flatMap((r, n) => (r.from === id || r.to === id ? [n] : [])),
    })),
    courts: a?.courts,
    forceGroups: a?.forceGroups,
    reservations: a?.reservations,
    sites: a?.sites.map(({ id, actionArea, view }) => ({ id, actionArea, view })),
  };
}

// Map the critic's existing observation axes to the earliest decision they invalidate.
export function repairSteps(axis: string) {
  switch (axis) {
    case "mission-route":
    case "storytelling":
      return [1, 2, 3] as const;
    case "terrain":
    case "encounters":
      return [2, 3] as const;
    case "materials":
    case "functional-props":
    case "lighting":
    case "map-edge":
      return [3] as const;
    default:
      throw Error("WORLD_UNKNOWN_REVIEW_AXIS: " + axis);
  }
}

// Do not treat global exposure or removal of an existing light as an append-only edit.
export function lightAdditions(before: WorldSpec, after: WorldSpec) {
  const lights = before.architecture?.localLights ?? [];
  const next = after.architecture?.localLights ?? [];
  if (next.length <= lights.length || !before.architecture || !after.architecture) return;
  const strip = (spec: WorldSpec) => ({
    ...spec,
    architecture: { ...spec.architecture, localLights: undefined },
  });
  if (
    JSON.stringify(strip(before)) !== JSON.stringify(strip(after)) ||
    JSON.stringify(next.slice(0, lights.length)) !== JSON.stringify(lights)
  )
    return;
  return next.slice(lights.length);
}
