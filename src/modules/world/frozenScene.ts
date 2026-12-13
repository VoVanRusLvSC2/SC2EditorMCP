import { applyEnvironment } from "./applyEnvironment.js";
import { regionalDepthFog, regionalLighting } from "./regionalLighting.js";
import { fitGroups, fitCourtPaint, type CourtEdit, type GroupEdit } from "./atlasGroups.js";
import type { RetryAccent } from "./accentTrials.js";
import type { CourtFloor } from "./operationalCourts.js";
import { PlanStore } from "../../core/planStore.js";
import { editorLoadFiles, editorLoadPath, prepareEditorLoad } from "../map/editorLoad.js";
import { promises as fs } from "node:fs";
import path from "node:path";
import { gzip, gunzip } from "node:zlib";
import { promisify } from "node:util";
import { directoryManifest, safeArchivePath } from "../../archive/archiveAdapter.js";
import { Workspace } from "../../core/workspace.js";
import { ModelMeasurements } from "../assets/measurement.js";
import { prepareMissionCatalog } from "../mission/appearance.js";
import { DecorPalette } from "../placement/decorPalette.js";
import { PlacementDocument } from "../../core/formats/placementDocument.js";
import { applyOperations, parseState } from "../terrain/operations.js";
import { architecturePlacements } from "./architectureSurface.js";
import { auditMissionArchitecture, assertMissionCirculation } from "./missionArchitectureAudit.js";
import { readWorkplaces } from "./workplaceAccess.js";
import { digest } from "./buildSupport.js";
import { buildFoundation, nativeCatalogs } from "./buildFoundation.js";
import { assembleScene } from "./assembleScene.js";
import { buildMission } from "./buildMission.js";
import { sightAssets } from "./sceneVisibility.js";
import { verifyComponents, type Frozen } from "./planningStages.js";
import type { BuildInputs } from "./workspace.js";
import { compileCellIndex, extendCellIndex } from "./cellIndex.js";

const maxBytes = 192 * 1024 * 1024;
const compress = promisify(gzip),
  decompress = promisify(gunzip);
export async function resolveScene(inputs: BuildInputs) {
  const foundation = await buildFoundation(inputs);
  const scene = await assembleScene({ ...inputs, ...foundation });
  const mission = await buildMission({ ...inputs, ...foundation, ...scene });
  return { ...foundation, ...scene, ...mission };
}
type Scene = Awaited<ReturnType<typeof resolveScene>>;

// Persist only description and audit inputs. Never serialize services, callbacks or handles.
function evidence(s: Scene) {
  const { files, ...surface } = s.surface;
  const { measuredActor, ...decoration } = s.decoration;
  const {
    authoredForces,
    permanentFootprints,
    economy,
    addonChecks,
    lighting,
    depthFog,
    placedLocalLights,
    outposts,
    workYards,
    portUnits,
    neutralRailStation,
    tarsonisPosts,
    jungleUnits,
    templeAssault,
    templeRescue,
    relays,
    assembled,
    baseYards,
    routeYard,
    canyonLava,
    baseScenes,
    yardMarkings,
    stageMarkers,
    architectureColors,
    colors,
    stages,
    sideObjectives,
  } = s;
  return {
    surface,
    decoration,
    authoredIds: [...s.authoredIds],
    scenicTypes: [...s.scenicTypes],
    authoredForces,
    permanentFootprints,
    economy,
    addonChecks,
    lighting,
    depthFog,
    placedLocalLights,
    outposts,
    workYards,
    portUnits,
    neutralRailStation,
    tarsonisPosts,
    jungleUnits,
    templeAssault,
    templeRescue,
    relays,
    assembled,
    baseYards,
    routeYard,
    canyonLava,
    baseScenes,
    yardMarkings,
    stageMarkers,
    architectureColors,
    colors,
    stages,
    sideObjectives,
  };
}
type Snapshot = {
  files: [string, string][];
  evidence: ReturnType<typeof evidence>;
  index: ReturnType<typeof compileCellIndex>;
  preflight?: string;
};

export async function freezeScene(inputs: BuildInputs) {
  const s = await resolveScene(inputs);
  return sealScene(inputs, s, evidence(s));
}

type Restored = Awaited<ReturnType<typeof restoreScene>>;
export type Lights = NonNullable<NonNullable<Frozen["lightingRevision"]>["additions"]>;

export async function reviseLights(inputs: BuildInputs, lights: Lights) {
  if (!inputs.frozen) throw Error("WORLD_ATLAS_REQUIRED");
  const s = await restoreScene(inputs, inputs.frozen);
  const added = inputs.frozen.lightingRevision?.additions ?? [];
  if (s.placedLocalLights.length + lights.length > 40) throw Error("WORLD_LOCAL_LIGHT_LIMIT");
  const initial = s.objects.list();
  await s.browse.withLightDefinitions(lights.map(light => light.actor), async () => {
    for (const { at, actor, heightAboveGround, purpose } of lights) {
      if (at.x < 0 || at.y < 0 || at.x >= inputs.spec.width || at.y >= inputs.spec.height)
        throw Error("WORLD_LOCAL_LIGHT_OUTSIDE_MAP");
      const light = await s.palette.resolveOmniLight(actor);
      const position = { ...at, z: s.state.heights.sample(at).height + heightAboveGround };
      if (
        s.placedLocalLights.some(
          (existing) => Math.hypot(existing.x - at.x, existing.y - at.y) < 0.25,
        )
      )
        throw Error("WORLD_LOCAL_LIGHT_OVERLAP");
      s.objects.addMany([
        {
          kind: "Doodad",
          catalogId: light.id,
          position,
          variation: 0,
          rotation: 0,
          flags: { HeightAbsolute: "1" },
        },
      ]);
      s.placedLocalLights.push({ actor: light.id, asset: light.asset, ...position, purpose });
    }
  });
  const result = s.objects.list();
  if (
    result.length !== initial.length + lights.length ||
    JSON.stringify(initial) !== JSON.stringify(result.slice(0, initial.length))
  )
    throw Error("WORLD_LIGHT_CHANGED_PLACEMENTS");
  await fs.writeFile(path.join(s.dir, "Objects"), s.objects.source);
  const sealed = await sealScene(inputs, s, s.description, initial.length);
  const before = inputs.frozen.components,
    after = sealed.frozen.components;
  const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
    (name) => before[name] !== after[name],
  );
  if (
    !changed.includes("Objects") ||
    changed.some((name) => !["Objects", "Preload.xml"].includes(name))
  )
    throw Error("WORLD_LIGHT_CHANGED_COMPONENTS: " + changed.join(","));
  sealed.frozen.fillRevision = inputs.frozen.fillRevision;
  sealed.frozen.groupRevision = inputs.frozen.groupRevision;
  sealed.frozen.courtRevision = inputs.frozen.courtRevision;
  sealed.frozen.surfaceRevision = inputs.frozen.surfaceRevision;
  sealed.frozen.paintHistory = inputs.frozen.paintHistory;
  sealed.frozen.lightingRevision = {
    basedOn: inputs.planId,
    changed,
    additions: [...added, ...lights],
  };
  return sealed;
}

export type SurfaceBrush = import("zod").output<
  typeof import("../terrain/schemas.js").terrainTextureBrushSchema
>;
export async function reviseSurface(
  inputs: BuildInputs,
  brushes: Omit<SurfaceBrush, "directory">[],
) {
  if (!inputs.frozen) throw Error("WORLD_ATLAS_REQUIRED");
  const s = await restoreScene(inputs, inputs.frozen);
  const { issues, changedTexturePixels } = applyOperations(
    s.state,
    brushes.map((b) => ({ ...b, op: "texture.blend" as const })),
  );
  if (issues.some((i) => i.severity === "error"))
    throw Error("WORLD_ATLAS_INVALID_SURFACE: " + JSON.stringify(issues));
  if (!changedTexturePixels) throw Error("WORLD_ATLAS_SURFACE_UNCHANGED");
  const keys = ["t3TextureMasks", "t3SyncTextureInfo"];
  for (const name of keys) await fs.writeFile(path.join(s.dir, name), s.state.sources.get(name)!);
  const surface = s.description.surface;
  const { masks, descriptor } = s.state;
  const used = new Set<string>();
  for (const { layers } of surface.textureBanks) for (const layer of layers) layer.maskWeight = 0;
  for (let y = 0; y < inputs.spec.height; y++) {
    inputs.signal?.throwIfAborted();
    for (let x = 0; x < inputs.spec.width; x++) {
      const bank = surface.textureBanks[descriptor.blockSet(x, y)];
      for (let v = y * 8; v < 8 * y + 8; v++)
        for (let u = x * 8; u < 8 * x + 8; u++)
          for (let slot = 0; slot < 8; slot++) {
            const w = masks!.get(u, v, slot);
            if (w) bank.layers[slot].maskWeight += w;
          }
    }
  }
  for (const { layers } of surface.textureBanks)
    for (const layer of layers) if (layer.maskWeight) used.add(layer.id);
  surface.paintedTextures = [...used].sort();
  const sealed = await sealScene(inputs, s, s.description);
  const before = inputs.frozen.components,
    after = sealed.frozen.components;
  const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
    (name) => before[name] !== after[name],
  );
  if (!changed.includes("t3TextureMasks") || changed.some((name) => !keys.includes(name)))
    throw Error("WORLD_SURFACE_CHANGED_COMPONENTS: " + changed.join(","));
  sealed.frozen.fillRevision = inputs.frozen.fillRevision;
  sealed.frozen.groupRevision = inputs.frozen.groupRevision;
  sealed.frozen.courtRevision = inputs.frozen.courtRevision;
  sealed.frozen.lightingRevision = inputs.frozen.lightingRevision;
  if (!inputs.frozen.surfaceRevision || inputs.frozen.paintHistory)
    sealed.frozen.paintHistory = [...(inputs.frozen.paintHistory ?? []), brushes];
  sealed.frozen.surfaceRevision = {
    basedOn: inputs.planId,
    changed,
    texels: changedTexturePixels,
    issues: issues.map((i) => i.code),
  };
  return sealed;
}

function auditCirculation(
  inputs: BuildInputs,
  s: Scene | Restored,
  state: Restored["state"],
  objects: ReturnType<PlacementDocument["list"]>,
  reserveFloor?: (floor: CourtFloor) => void,
) {
  const { architecture, spec, structures, courts, landscapeOnly } = inputs;
  const footprints = [
    ...s.assembled.reserved,
    ...s.permanentFootprints,
    ...s.decoration.architectureFootprints,
  ];
  if (architecture) {
    const units = architecturePlacements(objects, spec.width, spec.height).filter(
      (u) => u.kind === "Unit",
    );
    assertMissionCirculation(
      auditMissionArchitecture(
        spec,
        architecture,
        state,
        footprints,
        s.decor,
        s.lighting?.id,
        s.economy,
        structures.facility.terraces,
        courts,
        landscapeOnly ? undefined : units,
        reserveFloor,
        readWorkplaces(spec, s.decoration.decorGroups, objects),
      ),
    );
  }
  return footprints;
}

export async function reviseGroups(
  inputs: BuildInputs,
  groups: GroupEdit[] | CourtEdit,
  retry?: RetryAccent,
) {
  if (!inputs.frozen) throw Error("WORLD_ATLAS_REQUIRED");
  const s = await restoreScene(inputs, inputs.frozen);
  const floors: CourtFloor[] = [];
  const initial = s.objects.list();
  auditCirculation(inputs, s, s.state, initial, (floor) => floors.push(floor));
  const fitted = Array.isArray(groups)
    ? await fitGroups(inputs, s, groups, floors, retry)
    : await fitCourtPaint(inputs, s, groups);
  const result = s.objects.list();
  if (
    result.length !== initial.length + fitted.count ||
    JSON.stringify(initial) !== JSON.stringify(result.slice(0, initial.length))
  )
    throw Error("WORLD_GROUP_CHANGED_PLACEMENTS");
  await fs.writeFile(path.join(s.dir, "Objects"), s.objects.source);
  inputs.finishStage(Array.isArray(groups) ? "fitGroups" : "markCourt");
  const sealed = await sealScene(inputs, s, s.description, initial.length);
  const before = inputs.frozen.components,
    after = sealed.frozen.components;
  const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
    (name) => before[name] !== after[name],
  );
  if (
    !changed.includes("Objects") ||
    changed.some((name) => !["Objects", "Preload.xml"].includes(name))
  )
    throw Error("WORLD_GROUP_CHANGED_COMPONENTS: " + changed.join(","));
  sealed.frozen.lightingRevision = inputs.frozen.lightingRevision;
  sealed.frozen.surfaceRevision = inputs.frozen.surfaceRevision;
  sealed.frozen.paintHistory = inputs.frozen.paintHistory;
  sealed.frozen.fillRevision = inputs.frozen.fillRevision;
  if (!Array.isArray(groups)) {
    sealed.frozen.groupRevision = inputs.frozen.groupRevision;
    sealed.frozen.courtRevision = {
      basedOn: inputs.planId,
      changed,
      count: fitted.count,
      ...groups,
    };
    return sealed;
  }
  sealed.frozen.courtRevision = inputs.frozen.courtRevision;
  sealed.frozen.groupRevision = {
    basedOn: inputs.planId,
    changed,
    count: fitted.count,
    groups: fitted.groups.map(({ zone, id }) => ({ zone, id })),
  };
  return sealed;
}

export async function reviseFill(inputs: BuildInputs) {
  const frozen = inputs.frozen;
  if (!frozen) throw Error("WORLD_ATLAS_REQUIRED");
  const { spec, layout } = inputs;
  const lighting = regionalLighting(spec);
  if (lighting?.op !== "lighting.preset" || lighting.id !== "CampaignFill")
    throw Error("WORLD_CAMPAIGN_FILL_UNAVAILABLE");
  const s = await restoreScene(inputs, frozen);
  const depthFog = regionalDepthFog(spec.zones[0].tileSet);
  await s.browse.withSnapshot(() => applyEnvironment({ ...s, spec, layout, lighting, depthFog }));
  s.lighting = s.description.lighting = lighting;
  s.depthFog = s.description.depthFog = depthFog;
  inputs.finishStage("campaignFill");
  const sealed = await sealScene(inputs, s, s.description, s.objects.list().length);
  const before = frozen.components,
    after = sealed.frozen.components;
  const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
    (name) => before[name] !== after[name],
  );
  const allowed = [
    "Base.SC2Data/GameData/LightData.xml",
    "Base.SC2Data/GameData/TerrainData.xml",
    "Base.SC2Data/GameData.xml",
    "ComponentList.SC2Components",
    "Preload.xml",
  ];
  if (!changed.includes(allowed[0]) || changed.some((name) => !allowed.includes(name)))
    throw Error("WORLD_FILL_CHANGED_COMPONENTS: " + changed.join(","));
  sealed.frozen.lightingRevision = frozen.lightingRevision;
  sealed.frozen.surfaceRevision = frozen.surfaceRevision;
  sealed.frozen.paintHistory = frozen.paintHistory;
  sealed.frozen.groupRevision = frozen.groupRevision;
  sealed.frozen.courtRevision = frozen.courtRevision;
  sealed.frozen.fillRevision = {
    basedOn: inputs.planId,
    changed,
    exposure: spec.architecture!.exposureRepair!,
    ambientGain: spec.architecture!.ambientRepair,
  };
  return sealed;
}

async function sealScene(
  inputs: BuildInputs,
  s: Scene | Restored,
  description: Snapshot["evidence"],
  priorObjects?: number,
) {
  const { spec, layout, signal } = inputs;
  const manifest = (await directoryManifest(s.dir)).filter((e) => e.file !== "Minimap.tga");
  if (manifest.reduce((sum, e) => sum + e.size, 0) > maxBytes / 2)
    throw Error("WORLD_ATLAS_SIZE_LIMIT");
  const files = new Map<string, Buffer>();
  for (const { file, sha256 } of manifest) {
    signal?.throwIfAborted();
    const data = await fs.readFile(path.join(s.dir, file));
    if (digest(data) !== sha256) throw Error("WORLD_ATLAS_COMPONENT_CHANGED: " + file);
    files.set(file, data);
  }
  // Freeze the same normalized Editor inputs that map.export will pack.
  const names = new Map([...files.keys()].map((name) => [name.toLowerCase(), name]));
  const load = prepareEditorLoad(
    new Map(
      editorLoadFiles.map((name) => [
        name,
        files.get(editorLoadPath(name, names)) ?? Buffer.alloc(0),
      ]),
    ),
  );
  for (const name of load.changed) files.set(editorLoadPath(name, names), load.next.get(name)!);
  const state = parseState(files);
  const objects = new PlacementDocument(files.get("Objects")!.toString("utf8")).list();
  const footprints = auditCirculation(inputs, s, state, objects);
  const incremental =
    priorObjects !== undefined && "previousIndex" in s && s.previousIndex.routeContacts
      ? extendCellIndex(spec, layout, objects, footprints, s.previousIndex, priorObjects)
      : undefined;
  const index = incremental?.index ?? compileCellIndex(spec, layout, state, objects, footprints);
  const snapshot: Snapshot = {
    files: [...files].map(([file, data]) => [file, data.toString("base64")]),
    evidence: description,
    index,
    preflight: s.architecturePreflight
      ? await fs.readFile(path.join(inputs.attempt, "Architecture-Preflight.json"), "utf8")
      : undefined,
  };
  const raw = Buffer.from(JSON.stringify(snapshot));
  if (raw.length > maxBytes) throw Error("WORLD_ATLAS_SIZE_LIMIT");
  const bytes = await compress(raw, { level: 3 });
  const frozen: Frozen = {
    sha256: digest(bytes),
    coverage: index.coverage,
    indexedCells: incremental?.updated ?? index.coverage.cells,
    components: Object.fromEntries([...files].map(([name, value]) => [name, digest(value)])),
  };
  if (JSON.stringify(await inputs.resolveInputs()) !== JSON.stringify(inputs.resources))
    throw Error("WORLD_PLAN_INPUTS_CHANGED");
  inputs.finishStage("freeze");
  return { bytes, frozen };
}

async function checkedBytes(parent: string, frozen: Frozen) {
  const file = path.join(parent, "atlas.gz");
  if ((await fs.stat(file)).size > maxBytes) throw Error("WORLD_ATLAS_SIZE_LIMIT");
  const bytes = await fs.readFile(file);
  if (digest(bytes) !== frozen.sha256) throw Error("WORLD_STALE_ATLAS");
  return bytes;
}

export async function openScene(parent: string, frozen: Frozen) {
  return decodeScene(await checkedBytes(parent, frozen), frozen);
}

async function decodeScene(bytes: Buffer, frozen: Frozen) {
  const raw = await decompress(bytes, { maxOutputLength: maxBytes });
  const data: Snapshot = JSON.parse(raw.toString("utf8"));
  const files = new Map<string, Buffer>(
    data.files.map(([name, value]) => [safeArchivePath(name), Buffer.from(value, "base64")]),
  );
  verifyComponents(
    frozen.components,
    Object.fromEntries([...files].map(([name, value]) => [name, digest(value)])),
  );
  const state = parseState(files);
  const objects = new PlacementDocument(files.get("Objects")!.toString("utf8"));
  return {
    bytes: raw.length * 3,
    hashes: frozen.components,
    state,
    objects,
    files,
    index: data.index,
    preflight: data.preflight,
    evidence: data.evidence,
  };
}

// Only read-only lookups share decoded state. Build and verify always reopen an independent copy.
export class AtlasReader {
  private readonly cache = new PlanStore<Awaited<ReturnType<typeof decodeScene>>>(
    3,
    96 * 1024 * 1024,
    "WORLD_ATLAS_CACHE_LIMIT",
    undefined,
    (scene) => scene.bytes,
  );
  async read(parent: string, frozen: Frozen) {
    const bytes = await checkedBytes(parent, frozen);
    const hit = this.cache.get(frozen.sha256);
    if (hit) {
      verifyComponents(frozen.components, hit.hashes);
      return hit;
    }
    const scene = await decodeScene(bytes, frozen);
    if (scene.bytes <= 96 * 1024 * 1024) this.cache.set(frozen.sha256, scene);
    return scene;
  }
}

export async function restoreScene(inputs: BuildInputs, frozen: Frozen) {
  const { attempt, spec, key, signal, planId } = inputs;
  const {
    files,
    state,
    objects,
    preflight,
    index: previousIndex,
    evidence: e,
  } = await openScene(path.dirname(attempt), frozen);
  const dir = path.join(attempt, "components"),
    archive = path.join(attempt, "world.SC2Map");
  for (const [name, value] of files) {
    signal?.throwIfAborted();
    const target = path.join(dir, name);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, value, { flag: "wx" });
  }
  const audit = path.join(attempt, "Architecture-Preflight.json");
  if (preflight) await fs.writeFile(audit, JSON.stringify({ ...JSON.parse(preflight), planId }));
  const providers = inputs.getProviders();
  const copy = new Workspace(dir);
  const resolvedDependencies = await providers.document.dependencies.resolve(
    spec.dependencies,
    true,
  );
  const browse = await prepareMissionCatalog(
    copy,
    providers.casc,
    { resolvedDependencies },
    await nativeCatalogs(providers, !!e.lighting || !!spec.architecture?.exposureRepair),
  );
  const palette = new DecorPalette(
    browse,
    new ModelMeasurements(copy, providers.casc),
    undefined,
    true,
  );
  inputs.finishStage("restoreAtlas");
  return {
    ...e,
    previousIndex,
    description: e,
    state,
    objects,
    dir,
    archive,
    providers,
    copy,
    browse,
    palette,
    surface: { ...e.surface, files },
    decoration: e.decoration,
    decor: e.decoration.placements,
    sightModels: sightAssets(palette),
    authoredIds: new Set(e.authoredIds),
    scenicTypes: new Set(e.scenicTypes),
    architecturePreflight: preflight ? key(audit) : undefined,
  };
}
