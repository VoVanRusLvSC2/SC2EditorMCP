import { planOwnedLandscape } from "./planOwnedLandscape.js";
import { PlanStore, componentPlanBytes } from "../../core/planStore.js";
import { terrainCapabilityManifest } from "./capabilities.js";
import {
  planTerrainLocation,
  type TerrainLocationRequest,
  type LocationPlacementPort,
} from "./locationPlanner.js";
import {
  landscapeZonePlanSchema,
  landscapeInspectSchema,
  editLandscapeZone,
  inspectLandscapeState,
} from "./landscapeEditing.js";
import type { LightingWorkspace, LightingResolveOptions } from "../lighting/workspace.js";
import { resolveGlobalLighting } from "../lighting/catalog.js";
import { LightingCatalog } from "./lighting.js";
import { inspectLightingMap, lightingMapFile } from "./lightingMap.js";
import path from "node:path";
import { Workspace } from "../../core/workspace.js";
import { bytesHash, type ByteOptions } from "../../core/binaryTransactions.js";
import type { BrowseWorkspace } from "../browse/workspace.js";
import { PlacementDocument } from "../placement/document.js";
import type {
  Point2,
  HeightSetResult,
  TerrainArea,
  TerrainIssue,
  TerrainPlanRequest,
  TerrainPlanSummary,
  TerrainVisibilityRequest,
} from "./types.js";
import {
  applyOperations,
  parseState,
  TERRAIN_COMPONENTS,
  type TerrainState,
  type TerrainTouches,
} from "./operations.js";
import {
  featureRecipe,
  generateRecipe,
  TERRAIN_STYLES,
  type FeatureArgs,
  type GenerateArgs,
} from "./recipes.js";
import { renderTerrainPng, type PreviewMode } from "./preview.js";
import {
  terrainPlanSchema,
  terrainGenerateSchema,
  terrainLandscapeSchema,
  terrainVisibilitySchema,
  terrainFeatureSchema,
} from "./schemas.js";
import { areaWeight } from "../../core/geometry.js";
import { inspectNativeIntegrity } from "./nativeIntegrity.js";
import { inspectTerrainLoadContract } from "./loadContract.js";
import { modkitAvailable } from "../../integrations/modkit/runtime.js";
import {
  creepFiles,
  inspectPaintedCreep,
  inspectPaintedPathing,
  inspectPaintedVision,
  pathingFiles,
  supportsPaintedCreep,
  supportsPaintedPathing,
  supportsPaintedVision,
  visionFiles,
} from "./paintedCellMasks.js";
import { inspectFoliage, supportsFoliageBrush, supportsFoliageGeneration } from "./foliage.js";
import { supportsWaterCopy, waterCopyBounds } from "./waterCopy.js";
import { geometryCopyComponents, supportsGeometryCopy } from "./geometryCopy.js";
import { supportsTerrainTextures } from "./textureCopy.js";
import { anchorTerrainObjects } from "./objectAnchors.js";
import { readDocumentHeader } from "../../core/documentMetadata.js";
import {
  landscapeIntentSchema,
  landscapeStateSchema,
  landscapeHash,
  type LandscapeState,
} from "./landscapeOwnership.js";
import type * as z from "zod/v4";
interface StoredPlan {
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
export class TerrainWorkspace {
  private readonly plans = new PlanStore<StoredPlan>(
    8,
    512 * 1024 * 1024,
    "TERRAIN_PLAN_BYTE_LIMIT",
    undefined,
    ({ before, next, ...metadata }) => componentPlanBytes(metadata, before, next),
  );
  constructor(
    readonly workspace: Workspace,
    readonly browse?: BrowseWorkspace,
    readonly placement?: LocationPlacementPort,
    readonly globalLighting?: LightingWorkspace,
  ) {}
  private file(directory: string, name: string): string {
    return this.workspace.binary.key(path.join(directory, name));
  }
  private async load(directory = "", actualNames?: ReadonlyMap<string, string>) {
    const sources = new Map<string, Buffer>();
    const sourceSha256: Record<string, string> = {},
      diskSha256: Record<string, string> = {};
    for (const name of TERRAIN_COMPONENTS) {
      const file = this.file(directory, actualNames?.get(name.toLowerCase()) ?? name),
        { current: raw, disk } = await this.workspace.binary.readPair(file);
      sources.set(name, raw.bytes);
      sourceSha256[file] = bytesHash(raw.bytes);
      diskSha256[file] = bytesHash(disk.bytes);
    }
    return { sources, sourceSha256, diskSha256 };
  }
  async state(directory = "", planId?: string): Promise<TerrainState> {
    if (planId) {
      const plan = await this.checked(planId);
      return parseState(
        new Map(
          TERRAIN_COMPONENTS.map((name) => [
            name,
            Buffer.from(plan.next.get(this.file(plan.summary.directory, name)) ?? Buffer.alloc(0)),
          ]),
        ),
      );
    }
    return parseState((await this.load(directory)).sources);
  }
  async inspect(directory = "", actualNames?: ReadonlyMap<string, string>) {
    const data = await this.load(directory, actualNames);
    const components = [...data.sources].map(([name, bytes]) => ({
      name,
      file: this.file(directory, actualNames?.get(name.toLowerCase()) ?? name),
      exists: bytes.length > 0,
      bytes: bytes.length,
      sha256: bytesHash(bytes),
    }));
    try {
      const state = parseState(data.sources),
        d = state.descriptor;
      return {
        directory,
        components,
        version: d.version,
        dimensions: {
          vertices: [d.width, d.height],
          cells: [d.width - 1, d.height - 1],
        },
        bounds: {
          minX: d.offset[0],
          minY: d.offset[1],
          maxX: d.offset[0] + (d.width - 1) * d.scale[0],
          maxY: d.offset[1] + (d.height - 1) * d.scale[1],
        },
        tileSet: d.heightMap.attrs.tileSet,
        transform: { offset: d.offset, scale: d.scale },
        quantization: { bias: d.quantizeBias, scale: d.quantizeScale },
        textures: d.textures,
        syncTextureVersion: state.syncTextures?.version,
        textureBankCount: state.syncTextures?.setCount,
        tileSets: d.tileSets,
        cliffSets: d.cliffSets,
        ramps: d.ramps.length,
        water: state.water?.list(),
        surfaceVisibility: state.visibility?.inspect(),
        waterMaterials: state.waterCatalog?.list(),
        nativeIntegrity: inspectNativeIntegrity(data.sources, d.width - 1, d.height - 1),
        nativeLoad: inspectTerrainLoadContract(data.sources),
        capabilities: this.support(state),
        nativeEditorVerified: false,
      };
    } catch (error) {
      return {
        directory,
        components,
        capabilities: { read: false, write: false },
        error: (error as Error).message,
        nativeEditorVerified: false,
      };
    }
  }
  private support(state: TerrainState) {
    const textureEditing = supportsTerrainTextures(state);
    return {
      read: true,
      heightBrush:
        !!state.sync &&
        state.descriptor.scale.every((v) => v === 1) &&
        [114, 115].includes(state.descriptor.version),
      textureBrush: textureEditing,
      textureRegionCopy: textureEditing,
      paletteUpdate:
        !!state.syncTextures && ([114, 115].includes(state.descriptor.version) || textureEditing),
      hideTerrain:
        !!state.visibility &&
        state.descriptor.scale.every((v) => v === 1) &&
        [114, 115].includes(state.descriptor.version),
      showTerrain:
        !!state.visibility &&
        state.descriptor.scale.every((v) => v === 1) &&
        [114, 115].includes(state.descriptor.version),
      paintedVisionEditing: supportsPaintedVision(state),
      paintedCreepEditing: supportsPaintedCreep(state),
      foliagePermissionEditing: supportsFoliageBrush(state),
      foliageGeneration: supportsFoliageGeneration(state),
      waterTableRead: state.water?.simple ?? false,
      waterEntries: state.water?.coverageKnown ?? false,
      waterBodyEditing: false,
      flatWaterRectangleEditing: state.water?.coverageKnown ?? false,
      waterRegionCopy: supportsWaterCopy(state),
      waterMaterialEditing: true,
      lightingPresetAssignment: true,
      lightingAmbientHDRDirectionalEditing: true,
      lightingCycleEditing: true,
      engineLightingPreview: false,
      waterCoverageKnown: state.water?.coverageKnown ?? false,
      proceduralStyles: Object.keys(TERRAIN_STYLES),
      wholeMapStamp: true,
      structuralCliffEditing:
        state.descriptor.version === 115 && !!state.sync && !!state.visibility,
      geometryRegionCopy: supportsGeometryCopy(state),
      nativeGeometryProfile:
        "v115 identity; rectangular two-cell lattice; adjacent cliff levels 0..15, including measured level 0/1 non-saddle edges and corners; saddles at positive levels; cardinal width-4 ramps from 1/2 through 14/15",
      nativeRampEditing: state.descriptor.version === 115 && !!state.sync && !!state.visibility,
      nativeSyncLevelLabels:
        "SMAP low-byte levels follow HMAP; saddle height correction is independent; upper SMAP bits are preserved",
      pathingPainting: supportsPaintedPathing(state),
      modkitTerrainToolsAvailable: modkitAvailable(),
      pathingPaintingTool:
        "terrain.pathing.brush/fill_region/copy_region; native CellAttribute masks. terrain.pathing.paint/fill remain raw ModKit tools.",
      nativeScalarColorEditingTool:
        "terrain.modkit.plan vertexColor.set; existing stroke bytes, not arbitrary RGBA",
      arbitraryWaterLevel: true,
      vertexColorPainting: false,
      syncStrategy: "preserve native residuals + quantized delta; dominant texture rule",
      editorOracle: "not run",
      runtimePathingProof: "unavailable",
    };
  }
  async capabilities(directory = "") {
    const inspected = await this.inspect(directory);
    return {
      directory,
      ...inspected.capabilities,
      authoring: terrainCapabilityManifest,
      reason:
        "Writers are format-specific. ModKit adds native CellAttribute masks, scalar color/fluff/road records and template ramps through terrain.modkit tools. Engine navigation acceptance remains separate.",
    };
  }
  async inspectComponents(directory = "") {
    const data = await this.load(directory),
      state = parseState(data.sources);
    return inspectNativeIntegrity(
      data.sources,
      state.descriptor.width - 1,
      state.descriptor.height - 1,
    );
  }
  /** One immutable operation snapshot; repeated sampling performs no file reads or XML parses. */
  async surface(directory = "", planId?: string) {
    const loaded = planId ? undefined : await this.load(directory);
    const s = loaded ? parseState(loaded.sources) : await this.state(directory, planId);
    const textureIds = new Map(s.descriptor.textures.map((t) => [t.slot, t.id]));
    const protection = new Uint8Array(s.heights.width * s.heights.height);
    const sampleGround = (p: Point2) => {
      const sample = s.heights.sample(p),
        gx = (p.x - s.descriptor.offset[0]) / s.descriptor.scale[0],
        gy = (p.y - s.descriptor.offset[1]) / s.descriptor.scale[1];
      const x = Math.round(gx),
        y = Math.round(gy),
        i = y * s.heights.width + x;
      if (!protection[i])
        protection[i] =
          s.heights.protected(x, y) || s.visibility?.touchesHiddenVertex(x, y) ? 2 : 1;
      return {
        ...p,
        ...sample,
        hidden: s.visibility?.atGrid(gx, gy) ?? false,
        nativeMeshHole: !!(
          (s.visibility?.raw(
            Math.max(0, Math.min(s.heights.width - 2, Math.floor(gx))),
            Math.max(0, Math.min(s.heights.height - 2, Math.floor(gy))),
          ) ?? 0) & 1
        ),
        protected: protection[i] === 2,
        textures: undefined as Array<{ id: string; weight: number }> | undefined,
        water: s.water?.coverageKnown ? s.water.at(p) : undefined,
        heightEvidence: "reference-supported dequantization; native geometry sampling unverified",
        pathing: "unknown",
      };
    };
    return {
      sourceSha256: loaded?.sourceSha256,
      diskSha256: loaded?.diskSha256,
      bounds: {
        minX: s.descriptor.offset[0],
        minY: s.descriptor.offset[1],
        maxX: s.descriptor.offset[0] + (s.heights.width - 1) * s.descriptor.scale[0],
        maxY: s.descriptor.offset[1] + (s.heights.height - 1) * s.descriptor.scale[1],
      },
      waterCoverageKnown: s.water?.coverageKnown ?? false,
      texturesKnown: !!s.masks,
      sampleGround,
      sample: (p: Point2) => {
        const gx = (p.x - s.descriptor.offset[0]) / s.descriptor.scale[0],
          gy = (p.y - s.descriptor.offset[1]) / s.descriptor.scale[1];
        const point = sampleGround(p),
          px = s.masks ? Math.min(s.masks.width - 1, Math.floor(gx * 8)) : 0,
          py = s.masks ? Math.min(s.masks.height - 1, Math.floor(gy * 8)) : 0,
          set = s.descriptor.blockSet(
            Math.min(s.heights.width - 1 - 1e-9, gx),
            Math.min(s.heights.height - 1 - 1e-9, gy),
          );
        return {
          ...point,
          textures: s.masks
            ?.weights(px, py)
            .map((weight, layer) => ({
              id: textureIds.get(set * 8 + layer) ?? "",
              weight,
            }))
            .filter((t) => t.weight > 0),
        };
      },
    };
  }

  async sample(points: Point2[], directory = "", planId?: string) {
    const surface = await this.surface(directory, planId);
    return {
      sourceSha256: surface.sourceSha256,
      diskSha256: surface.diskSha256,
      samples: points.map(surface.sample),
    };
  }
  async analyze(directory = "", area?: TerrainArea, planId?: string) {
    const s = await this.state(directory, planId);
    let min = Infinity,
      max = -Infinity,
      sum = 0,
      maxSlope = 0,
      count = 0,
      protectedVertices = 0,
      editableVertices = 0,
      commonMin = -Infinity,
      commonMax = Infinity;
    for (let y = 0; y < s.heights.height; y++)
      for (let x = 0; x < s.heights.width; x++) {
        const p = s.heights.point(x, y);
        if (area && areaWeight(area, p) === 0) continue;
        const z = s.heights.z(x, y);
        min = Math.min(min, z);
        max = Math.max(max, z);
        sum += z;
        count++;
        if (s.heights.protected(x, y) || s.visibility?.touchesHiddenVertex(x, y))
          protectedVertices++;
        else {
          const range = s.heights.editableRange(x, y);
          commonMin = Math.max(commonMin, range.min);
          commonMax = Math.min(commonMax, range.max);
          editableVertices++;
        }
        if (x < s.heights.width - 1 && y < s.heights.height - 1)
          maxSlope = Math.max(maxSlope, s.heights.sample(p).slope);
      }
    return {
      count,
      height: count ? { min, max, mean: sum / count } : null,
      maxSlope,
      protectedVertices,
      heightEditing: {
        editableVertices,
        commonRange:
          editableVertices && commonMin <= commonMax ? { min: commonMin, max: commonMax } : null,
        scope:
          "Intersection of fine-height ranges on selected unprotected visible vertices; stored coarse/base channel preserved",
        nativeRequantization: "unsupported",
      },
      pathing: "unavailable",
      water: s.water?.list(),
    };
  }
  async palette(directory = "") {
    const s = await this.state(directory);
    return {
      textures: s.descriptor.textures,
      tileSets: s.descriptor.tileSets,
      cliffSets: s.descriptor.cliffSets,
      blockTextureSets: s.descriptor.parsed.nodes
        .filter((n) => n.tag === "blockTextureSet")
        .map((n) => n.attrs),
    };
  }
  styles() {
    return {
      styles: TERRAIN_STYLES,
      notes: [
        "Style recipes generate relief and use existing active-palette textures; they do not invent assets.",
        "Vegetation/buildings are delegated to placement.createLocation with terrain snapping.",
      ],
    };
  }
  async visibility(directory = "", cells: Point2[] = [], planId?: string) {
    const state = await this.state(directory, planId);
    if (!state.visibility) throw new Error("VISIBILITY_COMPONENT_UNSUPPORTED: requires LFCT v102");
    return { directory, ...state.visibility.inspect(cells), nativeEditorVerified: false };
  }
  async paintedVision(directory = "", cells: Point2[] = [], planId?: string) {
    const state = await this.state(directory, planId);
    return { directory, ...inspectPaintedVision(state, cells) };
  }
  async paintedCreep(directory = "", cells: Point2[] = [], planId?: string) {
    const state = await this.state(directory, planId);
    return { directory, ...inspectPaintedCreep(state, cells) };
  }
  async paintedPathing(directory = "", cells: Point2[] = [], planId?: string) {
    const state = await this.state(directory, planId);
    return { directory, ...inspectPaintedPathing(state, cells) };
  }
  async foliage(directory = "", cells: Point2[] = [], planId?: string) {
    const state = await this.state(directory, planId);
    return { directory, ...inspectFoliage(state, cells) };
  }
  async visibilityPlan(hidden: boolean, request: TerrainVisibilityRequest) {
    const parsed = terrainVisibilitySchema.parse(request);
    return this.plan({
      directory: parsed.directory,
      operations: [
        {
          op: hidden ? "surface.hide" : "surface.show",
          ...(parsed.area ? { area: parsed.area } : { cells: parsed.cells }),
        },
      ],
    });
  }
  async assets(
    query = "",
    kind: "texture" | "tileset" | "cliff" | "water" | "lighting" = "texture",
  ) {
    if (!this.browse) throw new Error("BROWSE_CONTEXT_UNAVAILABLE");
    const catalogType =
      kind === "texture"
        ? "TerrainTex"
        : kind === "cliff"
          ? "Cliff"
          : kind === "lighting"
            ? "Light"
            : kind === "water"
              ? "Water"
              : "Terrain";
    return this.browse.search({ query, catalogType, limit: 50 });
  }
  private async readyTexture(id: string, current: TerrainState) {
    if (current.descriptor.textures.some((t) => t.id === id)) return;
    if (!this.browse) throw new Error(`TEXTURE_NOT_RESOLVED: ${id}`);
    const result = await this.browse
      .resolve({ id, catalogType: "TerrainTex" })
      .catch(() => ({ resolved: false, dependencyReady: false }));
    if (!result.resolved || !result.dependencyReady)
      throw new Error(`TEXTURE_DEPENDENCY_UNAVAILABLE: ${id}`);
  }
  private async waterDependencySnapshot(directory: string) {
    if (!this.browse) return undefined;
    const owned = new Set(
      TERRAIN_COMPONENTS.map((n) => path.resolve(this.workspace.root, this.file(directory, n))),
    );
    const catalogs = await this.browse.data.catalog(),
      records = [];
    for (const catalog of catalogs.filter((c) => !owned.has(path.resolve(c.absolute)))) {
      records.push({
        file: catalog.absolute,
        source: bytesHash(Buffer.from(catalog.document.source)),
        layer: catalog.layer,
        order: catalog.declarationOrder,
      });
    }
    return bytesHash(Buffer.from(JSON.stringify(records)));
  }
  private async readyWater(
    id: string,
    state: TerrainState,
    ready: Set<string>,
    visiting = new Set<string>(),
  ) {
    if (ready.has(id)) return;
    if (visiting.has(id)) throw new Error(`WATER_TEMPLATE_PARENT_CYCLE: ${id}`);
    const local = state.waterCatalog?.list().find((w) => w.id === id);
    if (local) {
      visiting.add(id);
      if (local.parent) await this.readyWater(local.parent, state, ready, visiting);
      visiting.delete(id);
      ready.add(id);
      return;
    }
    if (state.water?.list().entries.some((w) => w.template === id)) {
      ready.add(id);
      return;
    }
    const resolved = await this.browse?.data.metadataEntry("Water", id);
    if (!resolved?.available) throw new Error(`WATER_DEPENDENCY_UNAVAILABLE: ${id}`);
    ready.add(id);
  }
  async plan(
    request: TerrainPlanRequest,
    foundation?: Map<string, Buffer>,
    touches?: TerrainTouches,
  ): Promise<TerrainPlanSummary> {
    return this.workspace.withReadSet(() =>
      this.browse
        ? this.browse.withSnapshot(() => this.planTracked(request, foundation, touches))
        : this.planTracked(request, foundation, touches),
    );
  }
  private async planTracked(
    request: TerrainPlanRequest,
    foundation?: Map<string, Buffer>,
    touches?: TerrainTouches,
  ): Promise<TerrainPlanSummary> {
    request = terrainPlanSchema.parse(request) as TerrainPlanRequest;
    if (request.operations.length > 100)
      throw new Error("Terrain plan accepts at most 100 operations");
    if (request.operations.some((op) => op.op === "load.repair") && request.operations.length !== 1)
      throw Error("TERRAIN_LOAD_REPAIR_MUST_BE_STANDALONE");
    const directory = request.directory ?? "",
      data = await this.load(directory);
    const before = new Map(
      [...data.sources].map(([n, b]) => [this.file(directory, n), Buffer.from(b)]),
    );
    let sources: Map<string, Buffer> = new Map(
      [...(foundation ?? data.sources)].map(([n, b]) => [n, Buffer.from(b)]),
    );
    const initial = parseState(sources);
    const integrity = inspectNativeIntegrity(
      sources,
      initial.descriptor.width - 1,
      initial.descriptor.height - 1,
    );
    if (!integrity.valid)
      throw new Error("INVALID_TERRAIN_NATIVE_COMPONENTS: " + JSON.stringify(integrity.issues));
    const load = inspectTerrainLoadContract(sources);
    if (
      load.issues.some((i) => i.severity === "error") &&
      !(
        request.operations.length === 1 &&
        ["load.repair", "stamp.apply"].includes(request.operations[0].op)
      )
    )
      throw Error(
        "INVALID_TERRAIN_LOAD_CONTRACT: " +
          JSON.stringify(load.issues) +
          "; inspect terrain.load.repair before ordinary terrain edits",
      );
    if (
      !request.operations.every((op) => op.op === "stamp.apply") &&
      initial.descriptor.scale.some((v) => v !== 1)
    )
      throw new Error("NONUNIT_TERRAIN_WRITE_TRANSFORM_UNVERIFIED");
    const legacyTextureOnly =
      initial.descriptor.version === 113 &&
      supportsTerrainTextures(initial) &&
      request.operations.every((op) => op.op.startsWith("texture.") || op.op === "palette.update");
    if (![114, 115].includes(initial.descriptor.version) && !legacyTextureOnly)
      throw new Error(`TERRAIN_XML_WRITER_VERSION_UNSUPPORTED: ${initial.descriptor.version}`);
    const dependencyHashes: Record<string, string> = {};
    if (request.operations.some((op) => op.op === "cliff_doodad.place")) {
      const file = this.file(directory, "DocumentHeader");
      const { bytes } = await this.workspace.binary.read(file);
      const { dependencies } = readDocumentHeader(bytes);
      if (
        !dependencies.some((value) =>
          /(?:^|,)\s*file:campaigns[\\/]liberty\.sc2campaign$/i.test(value.trim()),
        )
      )
        throw Error("CLIFF_DOODAD_REQUIRES_LIBERTY_CAMPAIGN");
      dependencyHashes[file] = bytesHash(bytes);
    }
    let issues: TerrainIssue[] = [];
    let result: Pick<
      TerrainPlanSummary,
      "changedVertices" | "changedTexturePixels" | "heightResults"
    > = {
      changedVertices: 0,
      changedTexturePixels: 0,
    };
    const stamps = request.operations.filter((o) => o.op === "stamp.apply");
    if (stamps.length) {
      if (request.operations.length !== 1) throw new Error("WHOLE_MAP_STAMP_MUST_BE_STANDALONE");
      const op = stamps[0] as Extract<(typeof request.operations)[number], { op: "stamp.apply" }>;
      const donor = await this.load(op.donorDirectory);
      const donorState = parseState(donor.sources);
      if (![114, 115].includes(donorState.descriptor.version))
        throw new Error("STAMP_TERRAIN_XML_VERSION_UNSUPPORTED");
      if (
        initial.descriptor.width !== donorState.descriptor.width ||
        initial.descriptor.height !== donorState.descriptor.height ||
        JSON.stringify(initial.descriptor.offset) !==
          JSON.stringify(donorState.descriptor.offset) ||
        JSON.stringify(initial.descriptor.scale) !== JSON.stringify(donorState.descriptor.scale)
      )
        throw new Error("STAMP_DIMENSIONS_OR_TRANSFORM_MISMATCH");
      if (
        initial.descriptor.heightMap.attrs.tileSet !==
          donorState.descriptor.heightMap.attrs.tileSet ||
        JSON.stringify(initial.descriptor.tileSets) !==
          JSON.stringify(donorState.descriptor.tileSets) ||
        JSON.stringify(initial.descriptor.cliffSets) !==
          JSON.stringify(donorState.descriptor.cliffSets)
      )
        throw new Error("STAMP_TILESET_OR_CLIFF_DEPENDENCY_UNVERIFIED");
      const authoringFiles = [
        "Base.SC2Data/GameData/LightData.xml",
        "Base.SC2Data/GameData/TerrainData.xml",
        "Base.SC2Data/GameData/WaterData.xml",
        "Base.SC2Data/GameData.xml",
        "ComponentList.SC2Components",
      ];
      for (const [name, bytes] of donor.sources) {
        if (authoringFiles.includes(name)) continue;
        if (!bytes.length && sources.get(name)?.length)
          throw new Error(`STAMP_COMPONENT_REMOVAL_UNSUPPORTED: ${name}`);
        dependencyHashes[this.file(op.donorDirectory, name)] =
          donor.sourceSha256[this.file(op.donorDirectory, name)];
      }
      for (const t of donorState.descriptor.textures.filter((t) => t.id))
        await this.readyTexture(t.id, initial);
      for (const donorWater of donorState.water?.list().entries ?? [])
        if (!initial.water?.list().entries.some((w) => w.template === donorWater.template))
          throw new Error(`STAMP_WATER_DEPENDENCY_UNVERIFIED: ${donorWater.template}`);
      sources = new Map([
        ...donor.sources,
        ...authoringFiles.map((name) => [name, data.sources.get(name)!] as [string, Buffer]),
      ]);
      issues.push({
        severity: "warning",
        code: "WHOLE_MAP_STAMP",
        message:
          "Replaces the entire terrain bundle; existing Objects and triggers are preserved and may require repositioning.",
      });
    } else {
      // Resolve new palette assets before the isolated transformation.
      for (const op of request.operations)
        if (op.op === "palette.update")
          for (const r of op.replacements) await this.readyTexture(r.texture, initial);
      const lightReady = new Set<string>();
      const lightSource = initial.sources.get("Base.SC2Data/GameData/LightData.xml");
      const lights = request.operations.some(
        (o) => o.op === "lighting.assign" || o.op === "lighting.preset",
      )
        ? new LightingCatalog(
            lightSource?.length ? lightSource.toString("utf8") : "<Catalog/>",
            "CLight",
          )
        : undefined;
      const resolveLight = async (id: string, visiting = new Set<string>()): Promise<void> => {
        if (lightReady.has(id)) return;
        if (visiting.has(id)) throw new Error(`LIGHTING_PARENT_CYCLE: ${id}`);
        const local = lights?.list().find((l) => l.id === id);
        if (local) {
          visiting.add(id);
          if (local.parent) await resolveLight(local.parent, visiting);
          visiting.delete(id);
        } else {
          const resolved = await this.browse?.data.metadataEntry("Light", id);
          if (!resolved?.available) throw new Error(`LIGHTING_DEPENDENCY_UNAVAILABLE: ${id}`);
        }
        lightReady.add(id);
      };
      for (const op of request.operations) {
        if (op.op === "lighting.preset") {
          await resolveLight(op.parent ?? op.id);
          lightReady.add(op.id);
        }
        if (op.op === "lighting.assign") await resolveLight(op.id);
      }
      const ready = new Set<string>();
      for (const op of request.operations) {
        if (op.op === "water.material") {
          if (op.parent) await this.readyWater(op.parent, initial, ready);
          else await this.readyWater(op.id, initial, ready);
          ready.add(op.id);
        } else if ((op.op === "water.create" || op.op === "water.update") && op.template)
          await this.readyWater(op.template, initial, ready);
      }
      const donorFiles = new Map<string, Set<string>>();
      for (const op of request.operations) {
        if (
          (op.op !== "texture.copy_region" &&
            op.op !== "vision.copy_region" &&
            op.op !== "creep.copy_region" &&
            op.op !== "pathing.copy_region" &&
            op.op !== "water.copy_region" &&
            op.op !== "geometry.copy_region") ||
          !op.donorDirectory
        )
          continue;
        const names = donorFiles.get(op.donorDirectory) ?? new Set(["t3Terrain.xml"]);
        const files = {
          "texture.copy_region": ["t3TextureMasks", "t3SyncTextureInfo"],
          "vision.copy_region": Object.values(visionFiles),
          "creep.copy_region": Object.values(creepFiles),
          "pathing.copy_region": Object.values(pathingFiles),
          "water.copy_region": ["t3Water"],
          "geometry.copy_region": geometryCopyComponents,
        }[op.op];
        for (const name of files) names.add(name);
        donorFiles.set(op.donorDirectory, names);
      }
      const regionDonors = new Map<string, TerrainState>();
      for (const [directory, names] of donorFiles) {
        const donor = await this.load(directory);
        regionDonors.set(directory, parseState(donor.sources));
        for (const name of names) {
          const file = this.file(directory, name);
          dependencyHashes[file] = donor.sourceSha256[file];
        }
      }
      for (const op of request.operations) {
        if (op.op !== "water.copy_region" || !op.donorDirectory) continue;
        const donor = regionDonors.get(op.donorDirectory)!;
        const selection = waterCopyBounds(donor, op.source, op.width, op.height);
        for (const template of donor.water!.templatesWithin(selection))
          await this.readyWater(template, initial, ready);
      }
      const applied = applyOperations(
        initial,
        request.operations,
        request.maxSlope,
        touches,
        regionDonors,
      );
      issues = applied.issues;
      result = applied;
    }
    const nextLoad = inspectTerrainLoadContract(sources);
    if (nextLoad.issues.some((i) => i.severity === "error"))
      throw Error("INVALID_PLANNED_TERRAIN_LOAD_CONTRACT: " + JSON.stringify(nextLoad.issues));
    const waterDependencies = request.operations.some(
      (op) => op.op.startsWith("water.") || op.op.startsWith("lighting."),
    )
      ? await this.waterDependencySnapshot(directory)
      : undefined;
    const next = new Map([...sources].map(([n, b]) => [this.file(directory, n), Buffer.from(b)]));
    let objectAnchors: TerrainPlanSummary["objectAnchors"];
    if (request.objectAnchors) {
      const file = this.file(directory, "Objects");
      const { current, disk } = await this.workspace.binary.readPair(file);
      const document = new PlacementDocument(current.bytes.toString("utf8"), file);
      objectAnchors = anchorTerrainObjects(
        document,
        request.objectAnchors.objectIds,
        parseState(data.sources),
        parseState(sources),
      );
      before.set(file, Buffer.from(current.bytes));
      next.set(file, Buffer.from(document.source));
      data.sourceSha256[file] = bytesHash(current.bytes);
      data.diskSha256[file] = bytesHash(disk.bytes);
    }
    const summary = this.remember(
      directory,
      request.operations,
      before,
      next,
      data.sourceSha256,
      data.diskSha256,
      dependencyHashes,
      issues,
      result.changedVertices,
      result.changedTexturePixels,
      result.heightResults,
      objectAnchors,
    );
    if (
      this.browse &&
      !request.operations.some((op) => op.op === "water.material") &&
      request.operations.some((op) => op.op === "palette.update" || op.op === "stamp.apply")
    )
      this.plans.get(summary.id)!.browseFingerprint = (await this.browse.index()).fingerprint;
    this.plans.get(summary.id)!.waterDependencySnapshot = waterDependencies;
    return summary;
  }
  private remember(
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
  ): TerrainPlanSummary {
    const files = [...next].map(([file, bytes]) => {
      const old = before.get(file) ?? Buffer.alloc(0);
      let changedBytes = Math.abs(old.length - bytes.length);
      for (let i = 0; i < Math.min(old.length, bytes.length); i++)
        if (old[i] !== bytes[i]) changedBytes++;
      return {
        file,
        beforeSha256: bytesHash(old),
        afterSha256: bytesHash(bytes),
        changedBytes,
        beforeBytes: old.length,
        afterBytes: bytes.length,
      };
    });
    const identity = {
      directory,
      operations,
      sourceSha256,
      after: files.map((f) => f.afterSha256),
      ...(objectAnchors ? { objectAnchors } : {}),
      ...(Object.keys(dependencyHashes).length ? { dependencyHashes } : {}),
    };
    const id = `terrain_${bytesHash(Buffer.from(JSON.stringify(identity))).slice(0, 24)}`;
    const summary: TerrainPlanSummary = {
      id,
      directory,
      operations,
      files,
      issues,
      valid: !issues.some((i) => i.severity === "error"),
      changedVertices,
      changedTexturePixels,
      ...(heightResults?.length ? { heightResults } : {}),
      ...(objectAnchors ? { objectAnchors } : {}),
      changedVisibilityCells: (() => {
        const file = this.file(directory, "t3CellFlags"),
          old = before.get(file),
          current = next.get(file);
        if (!old || !current || old.length !== current.length) return 0;
        let count = 0;
        for (let i = 32; i < current.length; i++) if ((old[i] ^ current[i]) & 4) count++;
        return count;
      })(),
      sourceSha256,
      diskSha256,
      evidence: [
        "OBSERVED_REAL_MAP_COMPONENTS",
        "EXE_STRING_EVIDENCE",
        "REFERENCE_SUPPORTED_WRITERS",
      ],
      nativeEditorVerified: false,
    };
    if (!this.plans.has(id)) this.plans.set(id, { summary, before, next, dependencyHashes });
    return this.plans.get(id)!.summary;
  }
  private async assertRouteSource(p: StoredPlan) {
    if (
      p.routeSourceSnapshot &&
      bytesHash(Buffer.from((await this.workspace.readRaw(p.routeSourceSnapshot.file)).text)) !==
        p.routeSourceSnapshot.sha256
    )
      throw Error("STALE_LANDSCAPE_ROUTE_SOURCE: " + p.routeSourceSnapshot.file);
    if (
      p.padSourceSnapshot &&
      bytesHash(Buffer.from((await this.workspace.readRaw(p.padSourceSnapshot.file)).text)) !==
        p.padSourceSnapshot.sha256
    )
      throw Error("STALE_LANDSCAPE_PAD_SOURCE: " + p.padSourceSnapshot.file);
  }
  private async checked(id: string) {
    const p = this.plans.get(id);
    if (!p) throw new Error(`TERRAIN_PLAN_NOT_FOUND: ${id}`);
    await this.assertRouteSource(p);
    if (p.applied) return p;
    if (
      p.waterDependencySnapshot &&
      (await this.waterDependencySnapshot(p.summary.directory)) !== p.waterDependencySnapshot
    )
      throw new Error("STALE_WATER_DEPENDENCIES");
    if (
      p.browseFingerprint &&
      this.browse &&
      (await this.browse.index()).fingerprint !== p.browseFingerprint
    )
      throw new Error("STALE_TERRAIN_ASSET_INDEX");
    for (const [file, expected] of Object.entries(p.summary.sourceSha256))
      if (bytesHash((await this.workspace.binary.read(file)).bytes) !== expected)
        throw new Error(`STALE_TERRAIN_PLAN: ${file}`);
    for (const [file, expected] of Object.entries(p.summary.diskSha256))
      if (bytesHash((await this.workspace.binary.read(file, false)).bytes) !== expected)
        throw new Error(`STALE_TERRAIN_PLAN: ${file}`);
    for (const [file, expected] of Object.entries(p.dependencyHashes))
      if (bytesHash((await this.workspace.binary.read(file)).bytes) !== expected)
        throw new Error(`STALE_TERRAIN_DONOR: ${file}`);
    return p;
  }
  async preview(
    id?: string,
    directory = "",
    mode: PreviewMode = "height",
    size = 128,
    lightOptions: LightingResolveOptions = {},
  ) {
    const p = id ? await this.checked(id) : undefined;
    const s = await this.state(directory, id);
    let lighting: Awaited<ReturnType<LightingWorkspace["resolve"]>> | undefined;
    if (mode === "lit") {
      const tileSet = s.descriptor.heightMap.attrs.tileSet,
        localTerrain = new LightingCatalog(
          s.sources.get("Base.SC2Data/GameData/TerrainData.xml")?.toString("utf8") || "<Catalog/>",
          "CTerrain",
        )
          .list()
          .find((t) => t.id === tileSet);
      const dependency =
        lightOptions.preset || localTerrain?.lighting
          ? undefined
          : await this.browse
              ?.resolve({ id: tileSet, catalogType: "Terrain" })
              .catch(() => undefined);
      const preset =
        lightOptions.preset ??
        localTerrain?.lighting ??
        dependency?.object?.effective?.fields?.Lighting?.value ??
        "DefaultLight";
      const localTexts = [
        s.sources.get("Base.SC2Data/GameData/LightData.xml")?.toString("utf8") || "<Catalog/>",
      ];
      lighting = this.globalLighting
        ? await this.globalLighting.resolve({ ...lightOptions, preset, directory, localTexts })
        : {
            lighting: resolveGlobalLighting(localTexts, preset, lightOptions.stateIndex),
            issues: [
              { code: "LIGHTING_CASC_UNAVAILABLE", detail: "Only local catalog was resolved" },
            ],
            references: [],
            build: undefined,
            stateIndex: lightOptions.stateIndex ?? 0,
            engineValidated: false,
          };
    }
    const image = renderTerrainPng(s, mode, size, lighting?.lighting);
    return {
      plan: p?.summary,
      lighting: lighting
        ? {
            preset: lighting.lighting.preset,
            found: lighting.lighting.found,
            stateIndex: lighting.stateIndex,
            issues: lighting.issues,
            references: lighting.references,
            sharedModule: true,
            engineValidated: false,
          }
        : undefined,
      mode,
      orientation: "north up; positive Y",
      imageMimeType: "image/png",
      imageBase64: image.toString("base64"),
      legend: mode === "texture" ? s.descriptor.textures.filter((t) => t.id) : undefined,
      notice:
        mode === "lit"
          ? "Shared SC2 global lighting over diagnostic terrain colors/normals; native terrain materials, shadows and regions remain partial."
          : "Diagnostic terrain preview; this does not render SC2 materials or models.",
    };
  }
  async validate(id?: string, directory = "") {
    if (id) {
      const p = await this.checked(id);
      return {
        valid: p.summary.valid,
        issues: p.summary.issues,
        sourceHashes: "pass",
        serialization: "supported formats reparsed",
        editor: "not run",
        runtime: "not run",
      };
    }
    const inspection = await this.inspect(directory);
    return {
      valid: !("error" in inspection) && !!inspection.nativeIntegrity?.valid,
      inspection,
      visual: "NOT_VERIFIED",
      cliffJunctionClosure: "NOT_VERIFIED",
      cliffJunctionRisk:
        "Structural terrain validation does not prove that adjoining cliff cells form a closed wall. Concave or acute joins can leave open ground holes; compare an editor-saved before/after sample before treating such joins as repaired.",
      rampVisualRisk: inspection.ramps
        ? "Native ramp components pass structural checks, but cliff side caps and rotated joins are not certified by a game render. Inspect ramps in SC2 before treating the terrain as visually complete."
        : undefined,
      editor: "not run",
      runtime: "not run",
    };
  }
  async apply(id: string, options: ByteOptions = {}) {
    const p = await this.checked(id);
    const changed = p.summary.files.some((file) => file.changedBytes > 0);
    const report = {
      changed,
      changedVertices: p.summary.changedVertices,
      heightResults: p.summary.heightResults,
    };
    if (p.applied)
      return {
        ...report,
        changed: false,
        accepted: !p.summary.heightResults || changed,
        outcome: changed ? "already_applied" : "no_change",
        alreadyApplied: true,
        planId: id,
        transaction: undefined,
        transactionId: p.transactionId,
      };
    if (!p.summary.valid)
      return {
        ...report,
        changed: false,
        accepted: false,
        outcome: "invalid_plan",
        planId: id,
        transaction: undefined,
        transactionId: undefined,
        issues: p.summary.issues,
      };
    const transaction = await this.workspace.binary.apply(
      [...p.next.keys()],
      (sources) => {
        for (const [file, bytes] of sources)
          if (bytesHash(bytes) !== p.summary.sourceSha256[file])
            throw new Error(`STALE_TERRAIN_PLAN: ${file}`);
        return new Map([...p.next].map(([f, b]) => [f, Buffer.from(b)]));
      },
      {
        ...options,
        expectedSha256: { ...options.expectedSha256, ...p.summary.diskSha256 },
        verify: async () => {
          await options.verify?.();
          await this.assertRouteSource(p);
          if (
            p.waterDependencySnapshot &&
            (await this.waterDependencySnapshot(p.summary.directory)) !== p.waterDependencySnapshot
          )
            throw new Error("STALE_WATER_DEPENDENCIES");
          for (const [file, hash] of Object.entries(p.dependencyHashes))
            if (bytesHash((await this.workspace.binary.read(file)).bytes) !== hash)
              throw new Error(`STALE_TERRAIN_DONOR: ${file}`);
        },
      },
    );
    if (transaction.accepted && !(options.dryRun ?? true)) {
      p.applied = true;
      p.transactionId = transaction.transactionId;
    }
    return {
      ...report,
      changed: transaction.accepted && changed,
      accepted: transaction.accepted && (!p.summary.heightResults || changed),
      outcome: !transaction.accepted
        ? "rejected"
        : !changed
          ? "no_change"
          : transaction.dryRun
            ? "preview"
            : transaction.staged
              ? "staged"
              : "applied",
      planId: id,
      transactionId: transaction.transactionId,
      transaction,
      issues: p.summary.issues,
    };
  }
  async save(transactionId: string, options: Omit<ByteOptions, "stage"> = {}) {
    return this.workspace.binary.save(transactionId, options);
  }
  async savePlan(planId: string, options: Omit<ByteOptions, "stage"> = {}) {
    const p = await this.checked(planId);
    if (!p.applied) throw Error("TERRAIN_PLAN_NOT_APPLIED: " + planId);
    if (p.transactionId) return this.save(p.transactionId, options);
    // A truly unchanged apply creates no binary group. Recheck every source
    // instead of inventing a transaction or failing a repeatable author command.
    for (const [file, hash] of Object.entries(p.summary.sourceSha256))
      if (bytesHash((await this.workspace.binary.read(file)).bytes) !== hash)
        throw Error("STALE_TERRAIN_PLAN: " + file);
    return { saved: false, unchanged: true, planId };
  }
  async rollback(transactionId: string, dryRun = true) {
    const result = await this.workspace.binary.rollback(transactionId, dryRun);
    if ("discarded" in result && result.discarded)
      for (const p of this.plans.values())
        if (p.transactionId === transactionId) {
          p.applied = false;
          p.transactionId = undefined;
        }
    return result;
  }
  async lighting(directory = "") {
    const state = await this.state(directory);
    const read = (file: string, tag: "CLight" | "CTerrain") =>
      new LightingCatalog(
        state.sources.get(`Base.SC2Data/GameData/${file}`)?.toString("utf8") || "<Catalog/>",
        tag,
      ).list();
    const tileSet = state.descriptor.heightMap.attrs.tileSet;
    const map = state.sources.get(lightingMapFile);
    const regionMap = (() => {
      try {
        return inspectLightingMap(state.descriptor, map);
      } catch (error) {
        return { present: !!map?.length, error: (error as Error).message };
      }
    })();
    return {
      tileSet,
      localBinding: read("TerrainData.xml", "CTerrain").find((t) => t.id === tileSet),
      presets: read("LightData.xml", "CLight"),
      dependencyBinding: await this.browse
        ?.resolve({ id: tileSet, catalogType: "Terrain" })
        .catch(() => undefined),
      regionMap,
      editorVerified: false,
    };
  }
  async landscape(
    args: Omit<GenerateArgs, "area"> & { area?: GenerateArgs["area"]; lighting?: string },
  ) {
    args = terrainLandscapeSchema.parse(args);
    const { lighting, ...options } = args;
    const state = await this.state(args.directory);
    const d = state.descriptor;
    const generate = {
      ...options,
      area: options.area ?? {
        type: "rectangle" as const,
        minX: d.offset[0],
        minY: d.offset[1],
        maxX: d.offset[0] + (d.width - 1) * d.scale[0],
        maxY: d.offset[1] + (d.height - 1) * d.scale[1],
      },
    };
    return this.plan({
      directory: generate.directory,
      operations: [
        ...this.generateOperations(generate, state),
        ...(lighting ? [{ op: "lighting.assign" as const, id: lighting }] : []),
      ],
    });
  }
  /** Extend the existing location generator with persistent regional ownership. */
  async inspectLandscape(input: z.input<typeof landscapeInspectSchema> = {}) {
    const args = landscapeInspectSchema.parse(input),
      raw = await this.workspace.readRaw(".sc2mcp/locations.json");
    if (Buffer.byteLength(raw.text) > 64 * 1024 * 1024) throw Error("LANDSCAPE_STATE_TOO_LARGE");
    return {
      ...inspectLandscapeState(
        raw.text ? landscapeStateSchema.parse(JSON.parse(raw.text)) : undefined,
        args,
      ),
      staged: raw.staged,
    };
  }
  async landscapeZonePlan(input: z.input<typeof landscapeZonePlanSchema>) {
    const edit = landscapeZonePlanSchema.parse(input);
    return this.ownedLandscapePlan((old) => ({ zones: [editLandscapeZone(old, edit)] }));
  }
  async ownedLandscape(
    input: z.input<typeof landscapeIntentSchema>,
    expectedZones?: ReadonlyMap<string, string | null>,
  ) {
    const intent = landscapeIntentSchema.parse(input);
    return this.ownedLandscapePlan((old) => {
      for (const zone of intent.zones) {
        if (!expectedZones?.has(zone.id)) continue;
        const current = old.zones.find((record) => record.id === zone.id);
        const expected = expectedZones.get(zone.id);
        if (current) {
          const { id, dependsOn, purpose, condition, config, requestHash } = current;
          if (landscapeHash({ id, dependsOn, purpose, condition, config }) !== requestHash)
            throw Error("LANDSCAPE_DEFINITION_HASH_MISMATCH: " + id);
        }
        if ((current?.requestHash ?? null) === expected) continue;
        if (expected === null && current?.requestHash === landscapeHash(zone)) continue;
        throw Error("LANDSCAPE_REQUEST_STALE: " + zone.id);
      }
      return intent;
    });
  }
  private async ownedLandscapePlan(
    selectIntent: (old: LandscapeState) => z.input<typeof landscapeIntentSchema>,
  ) {
    return planOwnedLandscape(
      {
        placement: this.placement,
        browse: this.browse,
        workspace: this.workspace,
        load: this.load.bind(this),
        generateOperations: this.generateOperations.bind(this),
        plan: this.plan.bind(this),
        checked: this.checked.bind(this),
        surface: this.surface.bind(this),
        remember: this.remember.bind(this),
        plans: this.plans,
      },
      selectIntent,
    );
  }
  async generate(args: GenerateArgs) {
    args = terrainGenerateSchema.parse(args);
    const s = await this.state(args.directory);
    return this.plan({ directory: args.directory, operations: this.generateOperations(args, s) });
  }
  private generateOperations(args: GenerateArgs, s: TerrainState) {
    if (args.textureMode === "preserve") return generateRecipe(args);
    for (const patch of args.materials?.patches ?? [])
      if (!s.descriptor.textures.some((t) => t.id === patch.texture))
        throw Error("TEXTURE_NOT_IN_ACTIVE_PALETTE: " + patch.texture);
    if (args.materials?.patches?.length && !args.materials.base) return generateRecipe(args);
    let texture = args.materials?.base;
    const style = TERRAIN_STYLES[args.style];
    if (!texture)
      texture = s.descriptor.textures.find(
        (t) => t.id && style.terms.some((term) => t.id.toLowerCase().includes(term)),
      )?.id;
    if (!texture)
      throw new Error(
        `STYLE_MATERIAL_UNRESOLVED: ${args.style}; use terrain.assets and palette.update, or supply an existing materials.base texture`,
      );
    return generateRecipe(args, texture);
  }
  async feature(name: string, args: FeatureArgs) {
    args = terrainFeatureSchema.parse(args);
    return this.plan({
      directory: args.directory,
      operations: featureRecipe(name, args),
    });
  }
  async createLocation(args: TerrainLocationRequest) {
    return planTerrainLocation(
      {
        workspace: this.workspace,
        browse: this.browse,
        placement: this.placement,
        state: this.state.bind(this),
        plan: this.plan.bind(this),
        checked: this.checked.bind(this),
        generateOperations: this.generateOperations.bind(this),
        remember: this.remember.bind(this),
        pinBrowseFingerprint: (id, fingerprint) => {
          this.plans.get(id)!.browseFingerprint = fingerprint;
        },
      },
      args,
    );
  }
}
