import { bytesHash } from "../../core/binaryTransactions.js";
import type { PlacementPlan, PlacementMutation, ExclusionZone } from "../placement/types.js";
import { measuredObjects } from "../placement/measuredGroups.js";
import { checkGroupClearance } from "../../core/groupClearance.js";
import { verifyLandscapeUnit } from "./landscapeUnits.js";
import {
  PlacementDocument,
  componentListWithObjects,
} from "../../core/formats/placementDocument.js";
import type { TerrainArea, TerrainIssue, TerrainPlanRequest } from "./types.js";
import { parseState, TERRAIN_COMPONENTS } from "./operations.js";
import { featureRecipe, TERRAIN_STYLES } from "./recipes.js";
import { areaDistance, areaBounds, corridorWithinArea } from "../../core/geometry.js";
import {
  landscapeIntentSchema,
  landscapeStateSchema,
  landscapeOrder,
  landscapeClosure,
  landscapeAncestors,
  landscapeHash,
  landscapeContext,
  objectFingerprints,
  restoreLandscapePatch,
  LandscapeTouches,
  LANDSCAPE_RECIPE_REVISION,
  type LandscapeState,
} from "./landscapeOwnership.js";
import { prepareNativeGeometryFoundation } from "./nativeGeometry.js";
import { restoreTopologyPatch, topologyConflicts } from "./nativeTopologyOwnership.js";
import {
  resolveLandscapeRouteSource,
  mergeRouteReservations,
  addedRouteReservations,
  ownedReservationConflicts,
} from "./landscapeRouteSource.js";
import {
  resolveLandscapePadSource,
  padReservationAreas,
  addedPadReservations,
} from "./landscapePadSource.js";
import type * as z from "zod/v4";
import type { PlanStore } from "../../core/planStore.js";
import type { Workspace } from "../../core/workspace.js";
import type { BrowseWorkspace } from "../browse/workspace.js";
import type { LocationPlacementPort } from "./locationPlanner.js";
import type { TerrainPlanSummary, HeightSetResult } from "./types.js";
import type { terrainSurface, TerrainTouches } from "./terrainState.js";

export interface StoredPlan {
  summary: TerrainPlanSummary;
  before: Map<string, Buffer>;
  next: Map<string, Buffer>;
  dependencyHashes: Record<string, string>;
  browseFingerprint?: string;
  waterDependencySnapshot?: string;
  routeSourceSnapshot?: { file: string; sha256: string };
  padSourceSnapshot?: { file: string; sha256: string };
  applied?: boolean;
  transactionId?: string;
}
interface PlanOwnedLandscapeServices {
  placement?: LocationPlacementPort;
  browse?: BrowseWorkspace;
  workspace: Workspace;
  load(): Promise<{
    sources: Map<string, Buffer>;
    sourceSha256: Record<string, string>;
    diskSha256: Record<string, string>;
  }>;
  generateOperations: typeof import("./recipes.js").generateOperations;
  plan(
    request: TerrainPlanRequest,
    foundation?: Map<string, Buffer>,
    touches?: TerrainTouches,
  ): Promise<TerrainPlanSummary>;
  checked(id: string): Promise<StoredPlan>;
  surface(directory?: string, planId?: string): Promise<ReturnType<typeof terrainSurface>>;
  remember(
    directory: string,
    operations: TerrainPlanSummary["operations"],
    before: Map<string, Buffer>,
    next: Map<string, Buffer>,
    sourceSha256: Record<string, string>,
    diskSha256: Record<string, string>,
    dependencyHashes: Record<string, string>,
    issues: TerrainIssue[],
    changedVertices: number,
    changedTexturePixels: number,
    heightResults?: HeightSetResult[],
    objectAnchors?: TerrainPlanSummary["objectAnchors"],
  ): TerrainPlanSummary;
  plans: Pick<PlanStore<StoredPlan>, "get">;
}
export async function planOwnedLandscape(
  services: PlanOwnedLandscapeServices,
  selectIntent: (old: LandscapeState) => z.input<typeof landscapeIntentSchema>,
) {
  if (!services.placement || !services.browse) throw Error("PLACEMENT_CONTEXT_UNAVAILABLE");
  const placement = services.placement,
    browse = services.browse;
  return services.workspace.withReadSet(() =>
    browse.withSnapshot(() => planLandscapeSnapshot(services,selectIntent,placement,browse)),
  );
}

async function planLandscapeSnapshot(
  services: PlanOwnedLandscapeServices,
  selectIntent: (old: LandscapeState) => z.input<typeof landscapeIntentSchema>,
  placement:NonNullable<PlanOwnedLandscapeServices["placement"]>,
  browse: NonNullable<PlanOwnedLandscapeServices["browse"]>,
){
  const landscapeRevisionsStage = await resolveLandscapeRevisions(services, selectIntent, placement, browse);
  const ownedRegionsStage = await restoreOwnedRegions(landscapeRevisionsStage);
  const landscapeOperationsStage = await queueLandscapeOperations(ownedRegionsStage);
  const landscapeObjectsStage = await fitLandscapeObjects(landscapeOperationsStage);
  const ownedLandscapeStage = resnapOwnedLandscape(landscapeObjectsStage);
  const {
    data, sources, objectRaw, componentRaw, file, raw, routeBinding, padBinding, affectedObjects,
    document, doc, outputContext, order, records, originalRecords, rebuild, resnapped,
    routeBindingChanged, padBindingChanged, issues, operations, changedVertices, changedTexturePixels,
    fingerprint, lightingDependencySnapshot, rebuilt, foundationPreparation, old, intent,
    routeGeometryChanged, resolvedRouteSource, padGeometryChanged, resolvedPadSource
  } = ownedLandscapeStage;
      const before = new Map([...data.sources].map(([name, b]) => [name, Buffer.from(b)])),
        next = new Map(sources),
        sourceSha256 = { ...data.sourceSha256 },
        diskSha256 = { ...data.diskSha256 };
      for (const [name, text] of [
        ["Objects", objectRaw.text],
        ["ComponentList.SC2Components", componentRaw.text],
        [file, raw.text],
      ]) {
        before.set(name, Buffer.from(text));
        sourceSha256[name] = bytesHash(Buffer.from(text));
        diskSha256[name] = bytesHash((await services.workspace.binary.read(name, false)).bytes);
      }
      if (routeBinding) {
        sourceSha256[routeBinding.file] = routeBinding.sha256;
        diskSha256[routeBinding.file] = bytesHash(
          (await services.workspace.binary.read(routeBinding.file, false)).bytes,
        );
      }
      if (padBinding) {
        sourceSha256[padBinding.file] = padBinding.sha256;
        diskSha256[padBinding.file] = bytesHash(
          (await services.workspace.binary.read(padBinding.file, false)).bytes,
        );
      }
      const registeredComponents =
        sources.get("ComponentList.SC2Components")?.toString("utf8") ?? componentRaw.text;
      const reconciled = affectedObjects.size ? document() : doc;
      reconciled.reconcileOwnedObjects(doc, affectedObjects);
      const objectText =
        objectRaw.text || reconciled.list().length ? reconciled.source : objectRaw.text;
      next.set("Objects", Buffer.from(objectText));
      next.set(
        "ComponentList.SC2Components",
        Buffer.from(
          objectText !== objectRaw.text
            ? componentListWithObjects(registeredComponents)
            : registeredComponents,
        ),
      );
      const ledger = {
        version: 1 as const,
        context: outputContext,
        ...(routeBinding ? { routeSource: routeBinding } : {}),
        ...(padBinding ? { padSource: padBinding } : {}),
        zones: order.map((id) => {
          const record = records.get(id)!,
            original = originalRecords.get(id);
          return original && !rebuild.has(id)
            ? resnapped.some((r) => r.id === id)
              ? { ...original, objects: record.objects }
              : original
            : record;
        }),
      };
      landscapeStateSchema.parse(ledger);
      const text =
        rebuild.size || routeBindingChanged || padBindingChanged
          ? JSON.stringify(ledger) + "\n"
          : raw.text;
      if (Buffer.byteLength(text) > 64 * 1024 * 1024) throw Error("LANDSCAPE_STATE_TOO_LARGE");
      next.set(file, Buffer.from(text));
      issues.push({
        severity: "warning",
        code: "LANDSCAPE_NATIVE_REVIEW_REQUIRED",
        message:
          "Owned height/texture cells, supported native cliff/ramp rows and decoration are reconciled. Declared overlays are rebuilt; model footprints, engine navigation and unowned-object resnapping require separate review.",
      });
      const summary = services.remember(
        "",
        operations,
        before,
        next,
        sourceSha256,
        diskSha256,
        {},
        issues,
        changedVertices,
        changedTexturePixels,
      );
      services.plans.get(summary.id)!.browseFingerprint = fingerprint;
      if (lightingDependencySnapshot)
        services.plans.get(summary.id)!.waterDependencySnapshot = lightingDependencySnapshot;
      if (routeBinding)
        services.plans.get(summary.id)!.routeSourceSnapshot = {
          file: routeBinding.file,
          sha256: routeBinding.sha256,
        };
      if (padBinding)
        services.plans.get(summary.id)!.padSourceSnapshot = {
          file: padBinding.file,
          sha256: padBinding.sha256,
        };
      return {
        ...summary,
        ownership: {
          file,
          rebuilt,
          resnapped,
          unchanged: order.filter((id) => !rebuild.has(id) && !resnapped.some((r) => r.id === id)),
          totalZones: records.size,
          topologyZones: [...records.values()].filter((r) => r.topology).map((r) => r.id),
          foundationPreparation,
          ...(routeBinding || old.routeSource || intent.routeSource === null
            ? {
                routeSource: {
                  file: routeBinding?.file,
                  sha256: routeBinding?.sha256,
                  clearWidth: routeBinding?.clearWidth,
                  corridors: routeBinding?.corridors.length ?? 0,
                  blockedRouteIds: routeBinding?.blockedRouteIds ?? [],
                  geometryChanged: routeGeometryChanged,
                  metadataOnly: routeBindingChanged && !rebuild.size,
                  disabled: !routeBinding,
                  manifestMap: resolvedRouteSource?.manifestMap,
                  mapIdentity: "not_verified",
                  scope:
                    "Positive route and per-member formation center corridors with explicit authored width. Owned measured rest bounds/scatter centers only; no native navigation, unowned-object or collision certification.",
                },
              }
            : {}),
          ...(padBinding || old.padSource || intent.padSource === null
            ? {
                padSource: {
                  file: padBinding?.file,
                  sha256: padBinding?.sha256,
                  reservations: padBinding?.reservations ?? [],
                  geometryChanged: padGeometryChanged,
                  metadataOnly: padBindingChanged && !rebuild.size,
                  disabled: !padBinding,
                  manifestMap: resolvedPadSource?.manifestMap,
                  mapIdentity: "not_verified",
                  scope:
                    "Explicit design rectangles from selected exact placement checks. Owned measured rest bounds/scatter centers only; native predicate execution, engine footprint, unowned objects and terrain flattening remain separate.",
                },
              }
            : {}),
          scope:
            "Regional height/texture masks, supported native cliff/ramp rows, owned decoration and measured groups with explicit overlay dependencies",
          preservationScope:
            "Unselected zones are not rewritten. Changed route/pad-source geometry reviews their owned measured bounds or scatter centers and rejects conflicts; affected ancestor objects receive guarded height-only resnaps.",
        },
        atomicComponents: "terrain + Objects + ComponentList + location ownership",
      };
}


async function resolveLandscapeRevisions(
  services: PlanOwnedLandscapeServices,
  selectIntent: (old: LandscapeState) => z.input<typeof landscapeIntentSchema>,
  placement:NonNullable<PlanOwnedLandscapeServices["placement"]>,
  browse: NonNullable<PlanOwnedLandscapeServices["browse"]>,) {
      if (services.workspace.draftFiles().length || services.workspace.binary.draftFiles().length)
        throw Error("LANDSCAPE_PENDING_DRAFTS: save or discard complete groups first");
      const file = ".sc2mcp/locations.json",
        raw = await services.workspace.readRaw(file);
      if (Buffer.byteLength(raw.text) > 64 * 1024 * 1024) throw Error("LANDSCAPE_STATE_TOO_LARGE");
      const original = raw.text
        ? (JSON.parse(raw.text) as z.input<typeof landscapeStateSchema>)
        : undefined;
      const data = await services.load(),
        initial = parseState(data.sources),
        context = landscapeContext(initial),
        old: LandscapeState = original
          ? landscapeStateSchema.parse(original)
          : { version: 1, context, zones: [] },
        originalRecords = new Map(original?.zones.map((zone) => [zone.id, zone]) ?? []);
      const intent = landscapeIntentSchema.parse(selectIntent(old));
      if (old.context !== context)
        throw Error(
          "LANDSCAPE_COMPONENT_LAYOUT_CHANGED: review ownership after changing terrain layout or palette",
        );
      const oldOrder = landscapeOrder(old.zones),
        requestedOrder = landscapeOrder(
          intent.zones.map((z) => ({
            ...z,
            dependsOn: z.dependsOn.filter((id) => intent.zones.some((v) => v.id === id)),
          })),
        );
      if (requestedOrder.length !== intent.zones.length) throw Error("LANDSCAPE_DUPLICATE_ZONE");
      const definitions = new Map(
        old.zones.map((zone) => [
          zone.id,
          {
            id: zone.id,
            dependsOn: zone.dependsOn,
            purpose: zone.purpose,
            condition: zone.condition,
            config: zone.config,
          },
        ]),
      );
      for (const zone of intent.zones) {
        if (
          zone.config.objectFile !== "Objects" ||
          zone.config.componentListFile !== "ComponentList.SC2Components" ||
          zone.config.terrain.directory !== ""
        )
          throw Error("LANDSCAPE_ROOT_COMPONENTS_REQUIRED");
        definitions.set(zone.id, zone);
      }
      if (definitions.size > 32) throw Error("LANDSCAPE_ZONE_LIMIT");
      const zones = [...definitions.values()],
        order = landscapeOrder(zones),
        byOld = new Map(old.zones.map((zone) => [zone.id, zone])),
        fingerprint = (await browse.index()).fingerprint;
      const requestedRouteSource =
        intent.routeSource === undefined ? old.routeSource : intent.routeSource;
      const resolvedRouteSource = requestedRouteSource
          ? await resolveLandscapeRouteSource(services.workspace, requestedRouteSource)
          : undefined,
        routeBinding = resolvedRouteSource?.binding;
      const routeBindingChanged =
          landscapeHash(old.routeSource ?? null) !== landscapeHash(routeBinding ?? null),
        routeGeometryChanged =
          landscapeHash(old.routeSource?.corridors ?? []) !==
          landscapeHash(routeBinding?.corridors ?? []);
      const declaredRoutes = zones.flatMap((zone) => zone.config.terrain.routes),
        allRoutes = routeBinding
          ? mergeRouteReservations([...declaredRoutes, ...routeBinding.corridors])
          : declaredRoutes;
      const newlyReserved =
        routeGeometryChanged && routeBinding
          ? addedRouteReservations(
              [
                ...old.zones.flatMap((zone) => zone.config.terrain.routes),
                ...(old.routeSource?.corridors ?? []),
              ],
              allRoutes,
            )
          : [];
      const requestedPadSource = intent.padSource === undefined ? old.padSource : intent.padSource;
      const resolvedPadSource = requestedPadSource
          ? await resolveLandscapePadSource(services.workspace, requestedPadSource)
          : undefined,
        padBinding = resolvedPadSource?.binding;
      const padAreas = padReservationAreas(padBinding),
        oldPadAreas = padReservationAreas(old.padSource);
      const padBindingChanged =
          landscapeHash(old.padSource ?? null) !== landscapeHash(padBinding ?? null),
        padGeometryChanged = landscapeHash(oldPadAreas) !== landscapeHash(padAreas);
      const newlyReservedPads = padGeometryChanged
        ? addedPadReservations(oldPadAreas, padAreas)
        : [];
      const endX =
          initial.descriptor.offset[0] + (initial.heights.width - 1) * initial.descriptor.scale[0],
        endY =
          initial.descriptor.offset[1] + (initial.heights.height - 1) * initial.descriptor.scale[1];
      const worldArea: TerrainArea = {
        type: "rectangle",
        minX: Math.min(initial.descriptor.offset[0], endX),
        minY: Math.min(initial.descriptor.offset[1], endY),
        maxX: Math.max(initial.descriptor.offset[0], endX),
        maxY: Math.max(initial.descriptor.offset[1], endY),
      };
      if (
        routeBinding?.corridors.some((route) =>
          route.points.some((point) => areaDistance(worldArea, point) < 0),
        )
      )
        throw Error("LANDSCAPE_ROUTE_SOURCE_OUTSIDE_TERRAIN");
      if (
        padAreas.some(
          (p) =>
            p.minX < worldArea.minX ||
            p.maxX > worldArea.maxX ||
            p.minY < worldArea.minY ||
            p.maxY > worldArea.maxY,
        )
      )
        throw Error("LANDSCAPE_PAD_SOURCE_OUTSIDE_TERRAIN");
      if (old.zones.some((zone) => zone.generatorRevision > LANDSCAPE_RECIPE_REVISION))
        throw Error("LANDSCAPE_NEWER_GENERATOR_STATE");
      const changed = new Set(
        intent.zones
          .filter((zone) => {
            const previous = byOld.get(zone.id);
            return (
              !previous ||
              previous.generatorRevision !== LANDSCAPE_RECIPE_REVISION ||
              previous.requestHash !== landscapeHash(zone) ||
              previous.browseFingerprint !== fingerprint
            );
          })
          .map((zone) => zone.id),
      );
      let rebuild = landscapeClosure(zones, changed);
      for (let size = -1; size !== rebuild.size;) {
        size = rebuild.size;
        rebuild = landscapeClosure(zones, landscapeClosure(old.zones, rebuild));
      }
  return {
    services, data, newlyReserved, old, worldArea, rebuild, intent, changed, zones, newlyReservedPads,
    oldOrder, byOld, context, order, definitions, allRoutes, fingerprint, initial, padAreas, placement,
    routeGeometryChanged, file, raw, routeBinding, padBinding, originalRecords, routeBindingChanged,
    padBindingChanged, resolvedRouteSource, padGeometryChanged, resolvedPadSource
  };
}

async function restoreOwnedRegions(stageInput: Awaited<ReturnType<typeof resolveLandscapeRevisions>>) {
  const {
    services, data, newlyReserved, old, worldArea, intent, changed, zones, newlyReservedPads, oldOrder,
    byOld, context, order, definitions, allRoutes, fingerprint, initial, padAreas, placement,
    routeGeometryChanged, file, raw, routeBinding, padBinding, originalRecords, routeBindingChanged,
    padBindingChanged, resolvedRouteSource, padGeometryChanged, resolvedPadSource
  } = stageInput;
  let { rebuild } = stageInput;
      const objectRaw = await services.workspace.readRaw("Objects"),
        componentRaw = await services.workspace.readRaw("ComponentList.SC2Components");
      const copy = () => new Map([...data.sources].map(([name, b]) => [name, Buffer.from(b)]));
      const document = () =>
        objectRaw.text ? new PlacementDocument(objectRaw.text) : PlacementDocument.create();
      if (newlyReserved.length) {
        const conflicts = ownedReservationConflicts(
            old.zones,
            document(),
            newlyReserved,
            worldArea,
            rebuild,
          ),
          requestedIds = new Set(intent.zones.map((zone) => zone.id));
        for (const id of conflicts) {
          if (!requestedIds.has(id))
            throw Error(
              "LANDSCAPE_ROUTE_SOURCE_CONFLICT: include " + id + " in the reviewed request",
            );
          changed.add(id);
        }
        rebuild = landscapeClosure(zones, changed);
        for (let size = -1; size !== rebuild.size;) {
          size = rebuild.size;
          rebuild = landscapeClosure(zones, landscapeClosure(old.zones, rebuild));
        }
      }
      if (newlyReservedPads.length) {
        const conflicts = ownedReservationConflicts(
            old.zones,
            document(),
            [],
            worldArea,
            rebuild,
            newlyReservedPads,
          ),
          requestedIds = new Set(intent.zones.map((zone) => zone.id));
        for (const id of conflicts) {
          if (!requestedIds.has(id))
            throw Error(
              "LANDSCAPE_PAD_SOURCE_CONFLICT: include " + id + " in the reviewed request",
            );
          changed.add(id);
        }
        rebuild = landscapeClosure(zones, changed);
        for (let size = -1; size !== rebuild.size;) {
          size = rebuild.size;
          rebuild = landscapeClosure(zones, landscapeClosure(old.zones, rebuild));
        }
      }
      const restore = (sources: Map<string, Buffer>, doc: PlacementDocument, ids: Set<string>) => {
        const fingerprints = objectFingerprints(doc),
          remove: number[] = [];
        for (const id of [...oldOrder].reverse()) {
          if (!ids.has(id)) continue;
          const zone = byOld.get(id)!;
          restoreTopologyPatch(sources, zone.topology, id);
          restoreLandscapePatch(sources, zone.patches, id);
          for (const object of zone.objects) {
            if (fingerprints.get(object.id) !== object.fingerprint)
              throw Error("LANDSCAPE_OWNED_OBJECT_CHANGED: " + id + " " + object.id);
            remove.push(object.id);
          }
        }
        doc.removeMany(remove);
      };
      // Verify requested no-op zones through their overlay dependants as well.
      restore(
        copy(),
        document(),
        landscapeClosure(old.zones, new Set([...intent.zones.map((z) => z.id), ...rebuild])),
      );
      const sources = copy(),
        doc = document();
      restore(sources, doc, rebuild);
      const affectedObjects = new Set(
        old.zones
          .filter((zone) => rebuild.has(zone.id))
          .flatMap((zone) => zone.objects.map((object) => object.id)),
      );
      let outputContext = context,
        foundationPreparation:
          { changed: boolean; changedVertices: number; maxWorldDelta: number } | undefined;
      if (
        rebuild.size &&
        zones.some(
          (z) =>
            z.config.terrain.topology &&
            (z.config.terrain.topology.cliffs.length || z.config.terrain.topology.ramps.length),
        )
      ) {
        const foundation = parseState(sources),
          standard = Number(foundation.descriptor.vert.attrs.standardHeight ?? 8);
        const relief = Math.max(
          0,
          ...zones.map((z) =>
            z.config.terrain.heightMode === "preserve"
              ? 0
              : (z.config.terrain.relief ?? TERRAIN_STYLES[z.config.terrain.style].relief),
          ),
        );
        const requestedLevel = Math.max(
          3,
          ...zones.flatMap(({ config }) => [
            ...(config.terrain.topology?.cliffs.map((cliff) => cliff.level) ?? []),
            ...(config.terrain.topology?.ramps.map((ramp) => ramp.lowerLevel + 1) ?? []),
          ]),
        );
        const prepared = prepareNativeGeometryFoundation(
          foundation,
          old.zones.length ? 0 : Math.min(128, Math.ceil(Math.abs(standard) + relief + 3)),
          requestedLevel,
        );
        if (prepared.changed && old.zones.length)
          throw Error(
            "LANDSCAPE_NATIVE_FOUNDATION_MIGRATION_REQUIRED: existing region preimages cannot be silently requantized",
          );
        outputContext = landscapeContext(foundation);
        foundationPreparation = {
          changed: prepared.changed,
          changedVertices: prepared.vertices.size,
          maxWorldDelta: prepared.maxWorldDelta,
        };
      }
      const occupied = new Set(doc.list().flatMap((o) => (o.id === undefined ? [] : [o.id]))),
        reserved = new Set<number>();
      for (const zone of old.zones)
        for (const object of zone.objects) {
          if (reserved.has(object.id)) throw Error("LANDSCAPE_DUPLICATE_OWNERSHIP: " + object.id);
          reserved.add(object.id);
        }
      let nextId = 1;
      for (const id of [...occupied, ...reserved]) nextId = Math.max(nextId, id + 1);
      const allocate = () => {
        if (nextId > 2_147_483_647) nextId = 1;
        while (occupied.has(nextId) || reserved.has(nextId)) nextId++;
        if (nextId > 2_147_483_647) throw Error("LANDSCAPE_OBJECT_IDS_EXHAUSTED");
        const id = nextId++;
        occupied.add(id);
        return id;
      };
  return {
    old, rebuild, order, definitions, sources, services, allRoutes, zones, fingerprint, intent, initial,
    padAreas, placement, doc, byOld, occupied, allocate, affectedObjects, routeGeometryChanged, changed,
    data, objectRaw, componentRaw, file, raw, routeBinding, padBinding, document, outputContext,
    originalRecords, routeBindingChanged, padBindingChanged, foundationPreparation, resolvedRouteSource,
    padGeometryChanged, resolvedPadSource
  };
}

async function queueLandscapeOperations(stageInput: Awaited<ReturnType<typeof restoreOwnedRegions>>) {
  const {
    old, rebuild, order, definitions, sources, services, allRoutes, zones, fingerprint, intent, initial,
    padAreas, placement, doc, byOld, occupied, allocate, affectedObjects, routeGeometryChanged, changed,
    data, objectRaw, componentRaw, file, raw, routeBinding, padBinding, document, outputContext,
    originalRecords, routeBindingChanged, padBindingChanged, foundationPreparation, resolvedRouteSource,
    padGeometryChanged, resolvedPadSource
  } = stageInput;
      const records = new Map(
        old.zones.filter((zone) => !rebuild.has(zone.id)).map((zone) => [zone.id, zone]),
      );
      const operations: TerrainPlanRequest["operations"] = [],
        issues: TerrainIssue[] = [],
        rebuilt: Array<{ id: string; objects: number; reusedObjectIds: number }> = [];
      const queue: Array<{ id: string; area: TerrainArea }> = [];
      let lastTerrainPlanId: string | undefined;
      const changedVertices = 0;
      for (const id of order) {
        if (!rebuild.has(id)) continue;
        const zone = definitions.get(id)!,
          args = zone.config,
          p = args.area;
        const area: TerrainArea =
          p.type === "polygon"
            ? { type: "polygon", points: p.points }
            : p.type === "circle"
              ? { type: "circle", center: { x: p.center.x, y: p.center.y }, radius: p.radius }
              : { type: "rectangle", minX: p.minX, minY: p.minY, maxX: p.maxX, maxY: p.maxY };
        const { routes, topology, ...settings } = args.terrain;
        for (const route of routes)
          if (
            (route.flatten || route.texture) &&
            !corridorWithinArea(area, route.points, route.width)
          )
            throw Error("LOCATION_ROUTE_OUTSIDE_AREA: " + id);
        const generation = { ...settings, area, seed: args.seed ?? settings.seed },
          state = parseState(sources),
          touches = new LandscapeTouches(state);
        const roads = routes.flatMap((route) =>
          (route.flatten
            ? featureRecipe("road", route)
            : route.texture
              ? [
                  {
                    op: "texture.paint" as const,
                    area: { type: "corridor" as const, points: route.points, width: route.width },
                    texture: route.texture,
                    edgeBlend: route.edgeBlend,
                  },
                ]
              : []
          ).map((op) => ({
            ...op,
            protectedAreas: settings.protectedAreas,
            ...(settings.protectedEdgeBlend !== undefined && {
              protectedEdgeBlend: settings.protectedEdgeBlend,
            }),
          })),
        );
        const generated = services.generateOperations(generation, state).map((op) => {
            if (!("pattern" in op) || !op.pattern) return op;
            const protectedAreas = [
              ...(op.protectedAreas ?? []),
              ...allRoutes.map((route) => ({
                type: "corridor" as const,
                points: route.points,
                width: route.width,
              })),
            ];
            if (protectedAreas.length > 50)
              throw Error(
                "LANDSCAPE_MATERIAL_ROUTE_PROTECTION_LIMIT: at most 50 explicit and reserved material masks",
              );
            return { ...op, protectedAreas };
          }),
          native: TerrainPlanRequest["operations"] = [
            ...(topology?.cliffs.map((c) => ({
              op: "cliff.paint" as const,
              area: c.area,
              parameters: { level: c.level, cliffSet: c.cliffSet, variation: c.variation },
            })) ?? []),
            ...(topology?.ramps.map((r) => ({
              op: "ramp.create" as const,
              parameters: {
                center: r.center,
                direction: r.direction,
                lowerLevel: r.lowerLevel,
                width: r.width,
                cliffSet: r.cliffSet,
              },
            })) ?? []),
          ];
        const zoneOperations = [
          ...generated.filter((op) => op.op.startsWith("height.")),
          ...native,
          ...generated.filter((op) => !op.op.startsWith("height.")),
          ...roads,
        ];
        operations.push(...zoneOperations);
        if (operations.length > 100)
          throw Error(
            "LANDSCAPE_OPERATION_LIMIT: at most 100 generated operations in one atomic plan",
          );
        const terrainPlan = await services.plan(
            { operations: zoneOperations, maxSlope: args.maxSlope },
            sources,
            touches,
          ),
          stored = await services.checked(terrainPlan.id);
        const after = new Map(
            TERRAIN_COMPONENTS.map((name) => [name, Buffer.from(stored.next.get(name)!)]),
          ),
          patches = touches.patches(sources, after),
          nativePatch = touches.topology(sources, after),
          ancestors = landscapeAncestors(zones, id);
        if (nativePatch) {
          const width = state.heights.width - 1,
            protectedBoxes = (settings.protectedAreas ?? []).map((p) => ({
              type: "rectangle" as const,
              ...areaBounds(p),
            }));
          for (const cell of touches.nativeCells) {
            const x = (cell % (width / 2)) * 2,
              y = Math.floor(cell / (width / 2)) * 2;
            try {
              checkGroupClearance(
                {
                  position: { x: x + 1, y: y + 1 },
                  corners: [
                    { x, y },
                    { x: x + 2, y },
                    { x, y: y + 2 },
                    { x: x + 2, y: y + 2 },
                  ],
                },
                area,
                [],
                protectedBoxes,
              );
            } catch (e) {
              throw Error(
                "LANDSCAPE_NATIVE_HALO_OR_PROTECTION_CONFLICT: " +
                  id +
                  " " +
                  cell +
                  " " +
                  String(e),
                { cause: e },
              );
            }
          }
        }
        for (const other of records.values())
          if (
            !ancestors.has(other.id) &&
            (touches.conflicts(other.patches) || topologyConflicts(nativePatch, other.topology))
          )
            throw Error(
              `LANDSCAPE_OWNERSHIP_OVERLAP: ${id} touches ${other.id}; declare the actual overlay dependency`,
            );
        records.set(id, {
          ...zone,
          requestHash: landscapeHash(zone),
          browseFingerprint: fingerprint,
          generatorRevision: LANDSCAPE_RECIPE_REVISION,
          patches,
          ...(nativePatch ? { topology: nativePatch } : {}),
          objects: [],
        });
        sources.clear();
        for (const [name, bytes] of after) sources.set(name, bytes);
        issues.push(...terrainPlan.issues);
        queue.push({ id, area });
        lastTerrainPlanId = terrainPlan.id;
      }
  return {
    intent, operations, services, sources, issues, lastTerrainPlanId, initial, changedVertices, queue,
    definitions, allRoutes, padAreas, placement, doc, byOld, occupied, allocate, affectedObjects,
    records, rebuilt, rebuild, zones, routeGeometryChanged, changed, data, objectRaw, componentRaw, file,
    raw, routeBinding, padBinding, document, outputContext, order, originalRecords, routeBindingChanged,
    padBindingChanged, fingerprint, foundationPreparation, old, resolvedRouteSource, padGeometryChanged,
    resolvedPadSource
  };
}

async function fitLandscapeObjects(stageInput: Awaited<ReturnType<typeof queueLandscapeOperations>>) {
  const {
    intent, operations, services, sources, issues, lastTerrainPlanId, initial, queue, definitions,
    allRoutes, padAreas, placement, doc, byOld, occupied, allocate, affectedObjects, records, rebuilt,
    rebuild, zones, routeGeometryChanged, changed, data, objectRaw, componentRaw, file, raw,
    routeBinding, padBinding, document, outputContext, order, originalRecords, routeBindingChanged,
    padBindingChanged, fingerprint, foundationPreparation, old, resolvedRouteSource, padGeometryChanged,
    resolvedPadSource
  } = stageInput;
  let { changedVertices } = stageInput;
      // Optional global binding uses the existing dependency-checked lighting
      // writer; all catalog/registration bytes join this same transaction.
      let lightingDependencySnapshot: string | undefined;
      if (intent.lighting) {
        if (operations.length >= 100)
          throw Error(
            "LANDSCAPE_OPERATION_LIMIT: lighting must fit the same 100-operation transaction",
          );
        const lightingPlan = await services.plan(
            { operations: [{ op: "lighting.assign", id: intent.lighting }] },
            sources,
          ),
          stored = await services.checked(lightingPlan.id);
        sources.clear();
        for (const name of TERRAIN_COMPONENTS)
          sources.set(name, Buffer.from(stored.next.get(name)!));
        operations.push({ op: "lighting.assign", id: intent.lighting });
        issues.push(...lightingPlan.issues);
        lightingDependencySnapshot = stored.waterDependencySnapshot;
      }
      // Every placement samples the complete dependency stack, not its parent's
      // intermediate surface before a later clearing/road has been generated.
      const finalState = parseState(sources),
        surface = lastTerrainPlanId ? await services.surface("", lastTerrainPlanId) : undefined;
      // Restoration/removal can change the surface even if the new definition
      // emits no height operations. Count the final map delta, not only new writes.
      for (let y = 0; y < finalState.heights.height; y++)
        for (let x = 0; x < finalState.heights.width; x++)
          if (Math.abs(finalState.heights.z(x, y) - initial.heights.z(x, y)) > 1e-12)
            changedVertices++;
      const changedTexturePixels =
        initial.masks && finalState.masks ? initial.masks.changedPixels(finalState.masks) : 0;
      if (
        queue.some(({ id }) => {
          const c = definitions.get(id)!.config;
          return c.objectCount !== 0 || c.groups.length > 0 || c.units?.length;
        }) &&
        !surface?.waterCoverageKnown
      )
        throw Error("LANDSCAPE_WATER_COVERAGE_UNAVAILABLE");
      const unitPlans = new Map<string, { plan: PlacementPlan; slots: string[] }>();
      const unitExclusions: ExclusionZone[] = [];
      for (const { id, area } of queue) {
        const config = definitions.get(id)!.config;
        const units = config.units ?? [];
        if (!units.length) continue;
        if (new Set(units.map(({ slot }) => slot)).size !== units.length)
          throw Error("LANDSCAPE_DUPLICATE_UNIT_SLOT: " + id);
        for (const unit of units) {
          unitExclusions.push(
            verifyLandscapeUnit(
              unit,
              surface!,
              area,
              allRoutes,
              [...(config.exclusionZones ?? []), ...padAreas, ...unitExclusions],
              config.maxSlope,
            ),
          );
        }
        const plan = await placement.addBatch({
          objects: units.map(({ id, owner, position }) => ({
            kind: "Unit",
            id,
            owner,
            position: { ...position, z: 0 },
          })),
          bounds: config.bounds,
        });
        unitPlans.set(id, { plan, slots: units.map(({ slot }) => "unit:" + slot) });
      }
      const plannedGroups = new Map<string, Array<{ plan: PlacementPlan; slots: string[] }>>(),
        groupExclusions: ExclusionZone[] = [];
      for (const { id, area } of queue) {
        const args = definitions.get(id)!.config;
        if (new Set(args.groups.map((g) => g.id)).size !== args.groups.length)
          throw Error("LANDSCAPE_DUPLICATE_GROUP: " + id);
        if (args.groups.reduce((n, g) => n + g.members.length, 0) > 5000)
          throw Error("LANDSCAPE_ZONE_OBJECT_LIMIT");
        const groupPlans: Array<{ plan: PlacementPlan; slots: string[] }> = [];
        for (const group of args.groups) {
          const objects = measuredObjects(group, surface!, (geometry, member) => {
            try {
              groupExclusions.push(
                checkGroupClearance(geometry, area, allRoutes, [
                  ...(args.exclusionZones ?? []),
                  ...padAreas,
                  ...unitExclusions,
                ]),
              );
            } catch (e) {
              throw Error(String(e) + " " + id + "/" + group.id + "/" + member.id, { cause: e });
            }
          });
          const plan = await placement.addBatch({ objects, bounds: args.bounds });
          groupPlans.push({ plan, slots: objects.map((_, i) => "group:" + group.id + ":" + i) });
        }
        plannedGroups.set(id, groupPlans);
      }
      for (const { id } of queue) {
        const args = definitions.get(id)!.config,
          groupPlans = plannedGroups.get(id)!;
        const batches: Array<{ plan: PlacementPlan; slots: string[]; grounded: boolean }> = [];
        if (args.objectCount !== 0) {
          const placed = await placement.createLocation(
            {
              ...args,
              reservedCorridors: allRoutes,
              exclusionZones: [
                ...(args.exclusionZones ?? []),
                ...padAreas,
                ...groupExclusions,
                ...unitExclusions,
              ],
            },
            doc,
          );
          batches.push({
            plan: placed.plan,
            slots: placed.plan.operations.map((_, i) => "scatter:" + i),
            grounded: false,
          });
        }
        batches.push(...groupPlans.map((v) => ({ ...v, grounded: true })));
        const unitPlan = unitPlans.get(id);
        if (unitPlan) batches.push({ ...unitPlan, grounded: true });
        if (batches.reduce((n, b) => n + b.slots.length, 0) > 5000)
          throw Error("LANDSCAPE_ZONE_OBJECT_LIMIT");
        const prior = byOld.get(id)?.objects ?? [],
          bySlot = new Map<string, number>();
        for (const o of prior)
          if (o.slot) {
            if (bySlot.has(o.slot)) throw Error("LANDSCAPE_DUPLICATE_SLOT: " + id);
            bySlot.set(o.slot, o.id);
          }
        const additions: Array<Extract<PlacementMutation, { op: "add" }>> = [],
          slots: string[] = [];
        let reusedObjectIds = 0;
        for (const batch of batches) {
          const start = additions.length;
          for (const [i, op] of batch.plan.operations.entries()) {
            if (op.op !== "add") throw Error("LANDSCAPE_LOCATION_OPERATION_UNSUPPORTED");
            const sample = finalState.heights.sample(op.object.position),
              gx =
                (op.object.position.x - finalState.descriptor.offset[0]) /
                finalState.descriptor.scale[0],
              gy =
                (op.object.position.y - finalState.descriptor.offset[1]) /
                finalState.descriptor.scale[1];
            if (
              sample.mask === 0 ||
              finalState.visibility?.atGrid(gx, gy) ||
              finalState.water?.at(op.object.position).length ||
              (!batch.grounded && args.maxSlope !== undefined && sample.slope > args.maxSlope)
            )
              throw Error("LANDSCAPE_OBJECT_UNSUITABLE_GROUND: " + id);
            const slot = batch.slots[i],
              previousId =
                bySlot.get(slot) ??
                (slot.startsWith("scatter:") && prior[i]?.slot === undefined
                  ? prior[i]?.id
                  : undefined),
              objectId =
                previousId && !occupied.has(previousId)
                  ? (occupied.add(previousId), previousId)
                  : allocate();
            if (objectId === previousId) reusedObjectIds++;
            additions.push({
              op: "add",
              object:
                op.object.kind === "Unit"
                  ? { ...op.object, objectId }
                  : {
                      ...op.object,
                      objectId,
                      position: {
                        ...op.object.position,
                        z: batch.grounded ? op.object.position.z : sample.height,
                      },
                      flags: { ...op.object.flags, HeightAbsolute: "1" },
                    },
            });
            slots.push(slot);
          }
          batch.plan = { ...batch.plan, operations: additions.slice(start) };
        }
        const added = doc.apply(additions).map((v) => v.objectId);
        for (const batch of batches) {
          const validation = await placement.validateDocument(doc, batch.plan);
          if (!validation.valid)
            throw Error(
              "LOCATION_PLACEMENT_VALIDATION_FAILED: " +
                id +
                " " +
                JSON.stringify(validation.issues.filter((i) => i.severity === "error")),
            );
        }
        for (const objectId of added) affectedObjects.add(objectId);
        const fingerprints = objectFingerprints(doc);
        records.set(id, {
          ...records.get(id)!,
          objects: added.map((id, i) => ({
            id,
            slot: slots[i],
            fingerprint: fingerprints.get(id)!,
          })),
        });
        rebuilt.push({ id, objects: added.length, reusedObjectIds });
      }
  return {
    rebuild, zones, routeGeometryChanged, changed, definitions, byOld, changedVertices, doc, records,
    surface, allRoutes, padAreas, affectedObjects, data, sources, objectRaw, componentRaw, file, raw,
    routeBinding, padBinding, document, outputContext, order, originalRecords, routeBindingChanged,
    padBindingChanged, issues, operations, changedTexturePixels, fingerprint, lightingDependencySnapshot,
    rebuilt, foundationPreparation, old, intent, resolvedRouteSource, padGeometryChanged,
    resolvedPadSource
  };
}

function resnapOwnedLandscape(stageInput: Awaited<ReturnType<typeof fitLandscapeObjects>>) {
  const {
    rebuild, zones, routeGeometryChanged, changed, definitions, byOld, changedVertices, doc, records,
    surface, allRoutes, padAreas, affectedObjects, data, sources, objectRaw, componentRaw, file, raw,
    routeBinding, padBinding, document, outputContext, order, originalRecords, routeBindingChanged,
    padBindingChanged, issues, operations, changedTexturePixels, fingerprint, lightingDependencySnapshot,
    rebuilt, foundationPreparation, old, intent, resolvedRouteSource, padGeometryChanged,
    resolvedPadSource
  } = stageInput;
      const resnapped: Array<{ id: string; objects: number }> = [],
        ancestorIds = new Set(
          [...rebuild]
            .flatMap((id) => [...landscapeAncestors(zones, id)])
            .filter((id) => !rebuild.has(id)),
        );
      const routesChanged =
        routeGeometryChanged ||
        [...changed].some(
          (id) =>
            landscapeHash(definitions.get(id)?.config.terrain.routes ?? []) !==
            landscapeHash(byOld.get(id)?.config.terrain.routes ?? []),
        );
      if (ancestorIds.size && (changedVertices || routesChanged)) {
        const current = new Map(
            doc.list().flatMap((o) => (o.id === undefined ? [] : [[o.id, o] as const])),
          ),
          fingerprints = objectFingerprints(doc),
          moves: Array<Extract<PlacementMutation, { op: "move" }>> = [],
          updates = new Map<string, Set<number>>();
        for (const id of ancestorIds) {
          const record = records.get(id)!,
            p = record.config.area,
            area: TerrainArea =
              p.type === "polygon"
                ? { type: "polygon", points: p.points }
                : p.type === "circle"
                  ? { type: "circle", center: { x: p.center.x, y: p.center.y }, radius: p.radius }
                  : { type: "rectangle", minX: p.minX, minY: p.minY, maxX: p.maxX, maxY: p.maxY },
            groupsToCheck = new Set<string>();
          for (const object of record.objects) {
            const placed = current.get(object.id);
            if (!placed?.position) continue;
            const [x, y, z] = placed.position.split(",").map(Number);
            if (![x, y, z].every(Number.isFinite)) throw Error("LANDSCAPE_OWNED_POSITION_INVALID");
            if (object.slot?.startsWith("unit:")) {
              const unit = record.config.units?.find(({ slot }) => "unit:" + slot === object.slot);
              if (!unit || placed.kind !== "ObjectUnit")
                throw Error("LANDSCAPE_UNIT_SLOT_MISMATCH");
              if (fingerprints.get(object.id) !== object.fingerprint)
                throw Error("LANDSCAPE_OWNED_OBJECT_CHANGED: " + id + " " + object.id);
              verifyLandscapeUnit(
                unit,
                surface!,
                area,
                allRoutes,
                [...(record.config.exclusionZones ?? []), ...padAreas],
                record.config.maxSlope,
              );
              continue;
            }
            const groupSlot = object.slot?.startsWith("group:")
                ? object.slot.split(":")
                : undefined,
              group = groupSlot
                ? record.config.groups.find((g) => g.id === groupSlot[1])
                : undefined,
              member = groupSlot ? group?.members[Number(groupSlot[2])] : undefined;
            if (groupSlot && !member) throw Error("LANDSCAPE_GROUP_SLOT_MISMATCH");
            if (routesChanged) {
              if (group) groupsToCheck.add(group.id);
              else if (
                allRoutes.some(
                  (route) =>
                    areaDistance(
                      { type: "corridor", points: route.points, width: route.width },
                      { x, y },
                    ) >= 0,
                )
              )
                throw Error(
                  "LANDSCAPE_ANCESTOR_ROUTE_CONFLICT: include " + id + " in the reviewed request",
                );
            }
            const sample = surface!.sampleGround({ x, y }),
              desired = sample.height + (member?.heightOffset ?? 0);
            if (Math.abs(desired - z) <= 1e-6) continue;
            if (fingerprints.get(object.id) !== object.fingerprint)
              throw Error("LANDSCAPE_OWNED_OBJECT_CHANGED: " + id + " " + object.id);
            if (!surface!.waterCoverageKnown) throw Error("LANDSCAPE_WATER_COVERAGE_UNAVAILABLE");
            if (
              sample.hidden ||
              sample.mask === 0 ||
              sample.protected ||
              sample.water?.length ||
              sample.slope > (group?.maxSlope ?? record.config.maxSlope ?? Infinity)
            )
              throw Error("LANDSCAPE_ANCESTOR_UNSUITABLE_GROUND: " + id + " " + object.id);
            if (group) groupsToCheck.add(group.id);
            moves.push({ op: "move", objectId: object.id, position: { x, y, z: desired } });
            const ids = updates.get(id) ?? new Set<number>();
            ids.add(object.id);
            updates.set(id, ids);
          }
          for (const group of record.config.groups.filter((g) => groupsToCheck.has(g.id)))
            measuredObjects(group, surface!, (geometry) =>
              checkGroupClearance(geometry, area, allRoutes, [
                ...(record.config.exclusionZones ?? []),
                ...padAreas,
              ]),
            );
        }
        doc.moveMany(moves);
        for (const move of moves) affectedObjects.add(move.objectId);
        const after = objectFingerprints(doc);
        for (const [id, ids] of updates) {
          const record = records.get(id)!;
          records.set(id, {
            ...record,
            objects: record.objects.map((o) =>
              ids.has(o.id) ? { ...o, fingerprint: after.get(o.id)! } : o,
            ),
          });
          resnapped.push({ id, objects: ids.size });
        }
      }
  return {
    data, sources, objectRaw, componentRaw, file, raw, routeBinding, padBinding, affectedObjects,
    document, doc, outputContext, order, records, originalRecords, rebuild, resnapped,
    routeBindingChanged, padBindingChanged, issues, operations, changedVertices, changedTexturePixels,
    fingerprint, lightingDependencySnapshot, rebuilt, foundationPreparation, old, intent,
    routeGeometryChanged, resolvedRouteSource, padGeometryChanged, resolvedPadSource
  };
}
