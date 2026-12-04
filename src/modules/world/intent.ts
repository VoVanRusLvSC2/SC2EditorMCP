import * as z from "zod/v4";
import { dependencySchema } from "../document/schemas.js";
import type { TerrainSet } from "../document/codecs/flatTerrainFactory.js";
import type { Point2 } from "../terrain/types.js";
import { facilityRole } from "./facility.js";
import { planIntentFacility } from "./intentFacility.js";
import { structureLayout } from "./structures.js";
import { readWorldStyles } from "./missionLandscape.js";
import { planWorld, resolveWorldSpec, routeEdgeDistance, seedFor, worldId, worldSize, worldSpec } from "./plan.js";
import { areaDistance, valueNoise } from "../terrain/geometry.js";
import { roomPassport } from "./workstations.js";
import { resolveSharedPalette, selectSharedPalette, worldTerrainSets } from "./palettes.js";
import { campaignPoolShape, poolDepth, poolOverlaps, poolShape, type CampaignPool } from "./campaignPools.js";
import { woodlandPalette } from "./woodlandPalette.js";
import { fitRegionalBasin } from "./regionalBasins.js";
import { fitJungleSites } from "./jungleSites.js";
import { resolveLandscapeZones } from "./landscapeSemantics.js";

const cardinalSector = z.enum(["north", "south", "east", "west"]);
const sector = z.enum([...cardinalSector.options, "northeast", "northwest", "southeast", "southwest", "center"]);
const basin = z.object({
  sector,
  radiusX: z.number().min(5).max(26),
  radiusY: z.number().min(5).max(26),
  shape: poolShape.optional(),
}).strict();
const roomRole = facilityRole.exclude(["landing"]);
const roomBrief = roomPassport
  .pick({
    activity: true,
    density: true,
    condition: true,
    placement: true,
    aisleWidth: true,
  })
  .partial()
  .extend({ role: roomRole })
  .strict();
const zone = z
  .object({
    id: worldId,
    biome: z.enum(["natural", "engineered"]),
    tileSet: worldId,
    sector: sector.optional(),
    style: worldId.optional(),
    artRole: worldSpec.shape.zones.element.shape.artRole,
    jungleSite: worldSpec.shape.zones.element.shape.jungleSite,
    jungleBaseSize: worldSpec.shape.zones.element.shape.jungleBaseSize,
    zergBase: worldSpec.shape.zones.element.shape.zergBase,
    zergGarrison: worldSpec.shape.zones.element.shape.zergGarrison,
    zergEconomy: worldSpec.shape.zones.element.shape.zergEconomy,
    defensePost: worldSpec.shape.zones.element.shape.defensePost,
    farmPlot: worldSpec.shape.zones.element.shape.farmPlot,
    layout: z.enum(["open", "lab", "city", "base"]).optional(),
    condition: z.literal("operational").default("operational"),
    rooms: z
      .array(z.union([roomRole, roomBrief]))
      .min(1)
      .max(4)
      .optional(),
    raised: z.boolean().default(false),
    relief: z.number().min(0).max(1.5).optional(),
    landform: worldSpec.shape.zones.element.shape.landform,
    terrainOnly: worldSpec.shape.zones.element.shape.terrainOnly,
    materials: worldSpec.shape.zones.element.shape.materials,
    density: z.number().min(0).max(1).optional(),
    distinctActors: worldSpec.shape.zones.element.shape.distinctActors,
    decorTints: worldSpec.shape.zones.element.shape.decorTints,
    decorGroups: worldSpec.shape.zones.element.shape.decorGroups,
    landscapeScene: worldSpec.shape.zones.element.shape.landscapeScene,
    mirrorOf: worldId.optional(),
  })
  .strict();

const links = z.array(
  z.object({
    from: worldId,
    to: worldId,
    kind: z.enum(["route", "bridge", "passage"]).default("route"),
    character: z.enum(["main", "service", "trail"]).optional(),
    stoneRoad: worldSpec.shape.connections.element.shape.stoneRoad,
    markings: worldSpec.shape.connections.element.shape.markings,
  }).strict().refine(link => !link.markings || link.kind === "route", "Markings require a road link"),
).min(1).max(48);
const basins = z.array(basin).min(1).max(9);
const layoutVariant = z.object({
  id: worldId,
  sectors: z.record(worldId, sector).optional(),
  links: links.optional(),
  basins: z.array(basin).max(9).optional(),
}).strict().refine(variant => Object.keys(variant.sectors ?? {}).length > 0 ||
  variant.links !== undefined || variant.basins !== undefined, "A variant must change the layout");

export const worldIntent = z
  .object({
    version: z.literal(1),
    name: z.string().trim().min(1).max(160),
    mode: z.enum(["mission", "ladder", "arcade"]),
    architecture: worldSpec.shape.architecture,
    siteContours: worldSpec.shape.siteContours,
    fortifiedBases: worldSpec.shape.fortifiedBases,
    decorTarget: worldSpec.shape.decorTarget,
    referenceDensity: worldSpec.shape.referenceDensity,
    playableBounds: worldSpec.shape.playableBounds,
    basins: basins.optional(),
    width: worldSize,
    height: worldSize,
    zones: z.array(zone).min(2).max(16),
    links,
    railways: worldSpec.shape.railways,
    railTraffic: worldSpec.shape.railTraffic,
    railInterchanges: worldSpec.shape.railInterchanges,
    layoutVariants: z.array(layoutVariant).min(1).max(4).optional(),
    starts: z.array(worldId).min(1).max(2),
    objective: worldId.optional(),
    campaignRelays: worldSpec.shape.campaignRelays,
    templeAssault: worldSpec.shape.templeAssault,
    dependencies: dependencySchema.optional(),
    missionPack: worldSpec.shape.missionPack,
    stages: worldSpec.shape.stages,
    textureBudget: z.number().int().min(1).max(64).default(64),
    texturePolicy: z.literal("shared").optional(),
    decorBudget: worldSpec.shape.decorBudget,
    decorReference: worldSpec.shape.decorReference,
  })
  .strict()
  .superRefine((intent, context) => {
    if (!intent.layoutVariants) return;
    const zones = new Map(intent.zones.map(zone => [zone.id, zone]));
    const names = new Set(["base"]);
    for (const [index, variant] of intent.layoutVariants.entries()) {
      const issue = (field: string, message: string) =>
        context.addIssue({ code: "custom", path: ["layoutVariants", index, field], message });
      if (names.has(variant.id)) issue("id", "Layout IDs must be unique. The default layout uses base.");
      names.add(variant.id);
      for (const id of Object.keys(variant.sectors ?? {})) {
        const zone = zones.get(id);
        if (!zone || zone.mirrorOf) issue("sectors", "Expected a declared, independent zone: " + id);
      }
      const graph = new Map([...zones.keys()].map(id => [id, [] as string[]]));
      for (const link of variant.links ?? intent.links) {
        const from = graph.get(link.from), to = graph.get(link.to);
        if (!from || !to || link.from === link.to) {
          issue("links", "Invalid route: " + link.from + "/" + link.to);
          continue;
        }
        from.push(link.to);
        to.push(link.from);
      }
      const reachable = new Set([intent.starts[0]]);
      const pending = [intent.starts[0]];
      for (const id of pending) for (const next of graph.get(id) ?? []) {
        if (reachable.has(next)) continue;
        reachable.add(next);
        pending.push(next);
      }
      if ([...zones.keys()].some(id => !reachable.has(id))) issue("links", "Every zone must be reachable from the start.");
    }
  });

export const intentSeed = z.number().int().nonnegative().max(0x7fffffff);
export type WorldIntent = z.output<typeof worldIntent>;
type Zone = WorldIntent["zones"][number];
type SpecInput = z.input<typeof worldSpec>;
type Link = SpecInput["connections"][number];
const sectors = {
  north: [0.5, 0.77],
  south: [0.5, 0.23],
  east: [0.77, 0.5],
  west: [0.23, 0.5],
  northeast: [0.77, 0.77],
  northwest: [0.23, 0.77],
  southeast: [0.77, 0.23],
  southwest: [0.23, 0.23],
  center: [0.5, 0.5],
} as const;
type Sector = keyof typeof sectors;
type ShoreReservation = { sectors: Sector[]; inset: number };

export function intentChoice(seed: number, key: string, count: number) {
  return (seedFor(seed, key) >>> 0) % count;
}

export async function compileWorldIntent(intent: WorldIntent, seed: number, sets: TerrainSet[],
  validate?: (candidate: Awaited<ReturnType<typeof fitWorldIntent>>) => Promise<void>) {
  const { layoutVariants, ...base } = intent;
  if (!layoutVariants) {
    const candidate = await fitWorldIntent(base, seed, sets);
    await validate?.(candidate);
    return { ...candidate, layoutVariant: undefined, layoutRejections: [] };
  }

  const choices = [undefined, ...layoutVariants];
  const first = intentChoice(seed, "layout-variant", choices.length);
  const failures: { variant: string; reason: string }[] = [];
  for (let offset = 0; offset < choices.length; offset++) {
    const variant = choices[(first + offset) % choices.length];
    const id = variant?.id ?? "base";
    const sectors = new Map(Object.entries(variant?.sectors ?? {}));
    const basins = variant?.basins ?? base.basins;
    const layout = variant ? {
      ...base,
      zones: base.zones.map(zone => {
        const sector = sectors.get(zone.id);
        return sector ? { ...zone, sector } : zone;
      }),
      links: variant.links ?? base.links,
      basins: basins?.length ? basins : undefined,
    } : base;
    try {
      const candidate = await fitWorldIntent(layout, seed, sets);
      await validate?.(candidate);
      return { ...candidate, layoutVariant: id, layoutRejections: failures };
    } catch (error) {
      if (!(error instanceof Error) ||
          !/^WORLD_(INTENT_NO_LAYOUT|ARCHITECTURE_BASE_SCALE|ARCHITECTURE_COURT_FAILED|ARCHITECTURE_FORCE_FIT|COURT_APPROACH_ENDPOINTS|COURT_STATION_OUTSIDE|SITE_CONTOUR_BLOCKS_ACCESS|CAMPAIGN_CLIFF_CLEARANCE):/.test(error.message))
        throw error;
      failures.push({ variant: id, reason: error.message });
    }
  }
  throw Error("WORLD_INTENT_VARIANTS_NO_LAYOUT: " + JSON.stringify(failures));
}

async function fitWorldIntent(intent: Omit<WorldIntent, "layoutVariants">, seed: number, sets: TerrainSet[]) {
  const registry = await readWorldStyles();
  const selectedSets = worldTerrainSets(intent.zones.map((z) => z.tileSet), sets);
  const shared = intent.texturePolicy === "shared"
    ? selectSharedPalette(selectedSets, intent.zones, registry.tilesets, Math.min(8, intent.textureBudget))
    : undefined;
  const logical = shared ? resolveSharedPalette(selectedSets, shared.slots).logical : selectedSets;
  if(intent.zones.some(zone=>zone.landscapeScene))
    intent = {...intent, zones:await resolveLandscapeZones(intent.zones,logical)};
  const zones = new Map(intent.zones.map((z) => [z.id, z]));
  if (zones.size !== intent.zones.length) throw Error("WORLD_INTENT_DUPLICATE_ZONE");
  const textures = new Set(selectedSets.flatMap((set) => set.textures));
  if (!shared && textures.size > intent.textureBudget)
    throw Error("WORLD_INTENT_TEXTURE_BUDGET: " + textures.size + "/" + intent.textureBudget);

  const attempts = intent.fortifiedBases && intent.basins && Math.max(intent.width, intent.height) <= 88 ? 24 : 12;
  const retryable =
    /^WORLD_(INTENT_(ZONE|CROSSING|SITE|ROOM|TERRACE|BASIN)_CLEARANCE|ZONE_HAS_NO_CENTER_BLOCK|BANK_BOUNDARY_ZONE_CONFLICT|FACILITY_(TERRACE_BLOCKS_ROUTE|ORTHOGONAL_PASSAGE|PASSAGE_CROSSES_SPACE|SPACE_OVERLAP|OUTSIDE_PALETTE|BAD_GATE)|DEFENSE_(BASE_OVERLAP|GATE_CLEARANCE|NO_MINERAL_SECTOR|RAMP_OVERLAP|LANDING_OVERLAP|SUPPORT_CLEARANCE)|ZERG_((RELAY|BROOD)_REQUIRES_ROADS_ON_BOTH_GATES|GARRISON_CLEARANCE)|BROOD_SUPPORT_CLEARANCE|AGRIA_CROP_PLOTS_NO_CLEAR_LAND|POOL_OVERLAPS_(ROUTE|BASE)|PLAYABLE_(ZONE|ROUTE)_OUT_OF_BOUNDS|CAMPAIGN_RELAY_OVERLAP):/;
  const failures = new Set<string>();
  const fit = (shore?: ShoreReservation, useShoreMargin = false) => {
    for (let attempt = 0; attempt < attempts; attempt++) {
      try {
        return resolveIntentLayout(
          intent,
          seed,
          attempt ? seedFor(seed, "layout/" + attempt) : seed,
          zones,
          logical,
          registry,
          shared,
          shore,
          useShoreMargin,
        );
      } catch (error) {
        if (!(error instanceof Error) || !retryable.test(error.message) && !error.message.startsWith("WORLD_JUNGLE_SITE_CLEARANCE:")) throw error;
        failures.add(error.message);
      }
    }
  };
  // A compact base and its service road can occupy the entire shore strip.
  // Reserve that strip before fitting the same base, ramps and route roles.
  const fitReservedShore = (useShoreMargin = false) => {
    if (!intent.fortifiedBases || !intent.basins || Math.max(intent.width, intent.height) > 120) return;
    const shores = [...new Set(intent.basins.map(basin => basin.sector))].filter(sector => sector !== "center");
    const blocked = shores.filter(sector => failures.has("WORLD_INTENT_BASIN_CLEARANCE: " + sector));
    if (!blocked.length) return;
    const reservations = blocked.map(sector => [sector]);
    if (shores.length > 1) reservations.push(shores);
    for (const sides of reservations) for (const inset of [4, 6, 8, 10]) {
      const reserved = fit({ sectors: sides, inset }, useShoreMargin);
      if (reserved) return reserved;
    }
  };
  const standard = fit() ?? fitReservedShore();
  if (standard) return standard;
  if (intent.fortifiedBases && intent.basins && intent.playableBounds &&
      Math.min(intent.width, intent.height) === 80 && Math.max(intent.width, intent.height) <= 120 &&
      intent.basins.some(basin => failures.has("WORLD_INTENT_BASIN_CLEARANCE: " + basin.sector))) {
    const compact = fit(undefined, true) ?? fitReservedShore(true);
    if (compact) return compact;
  }
  throw Error("WORLD_INTENT_NO_LAYOUT: " + [...failures].join("; "));
}

function resolveIntentLayout(
  intent: WorldIntent,
  worldSeed: number,
  seed: number,
  zones: Map<string, Zone>,
  selectedSets: TerrainSet[],
  registry: Awaited<ReturnType<typeof readWorldStyles>>,
  shared?: ReturnType<typeof selectSharedPalette>,
  shore?: ShoreReservation,
  useShoreMargin = false,
) {
  const { width, height, mode } = intent;
  const locations = new Map<string, Point2>();
  const reserved = new Set<string>();
  const toAnchor = (p: Point2) => ({ x: (p.x - 10) / (width - 20), y: (p.y - 10) / (height - 20) });
  const sideOf = (fraction: number) => Math.sign(fraction - .5);
  const shoreAxes = shore?.sectors.map(name => sectors[name].map(sideOf));
  for (const [index, z] of intent.zones.entries()) {
    if (z.mirrorOf) continue;
    const [x, y] = z.sector
      ? sectors[z.sector]
      : [0.5 + 0.27 * Math.cos(index * 2.4), 0.5 + 0.27 * Math.sin(index * 2.4)];
    const next = (axis: string, size: number, fraction: number) =>
      Math.min(
        size - 10,
        Math.max(10, Math.round(size * fraction) + intentChoice(seed, z.id + "/" + axis, 13) - 6),
      );
    const point =
      mode === "ladder" && z.sector === "center"
        ? { x: width / 2, y: height / 2 }
        : { x: next("x", width, x), y: next("y", height, y) };
    if (shore && shoreAxes) {
      if (shoreAxes.some(([horizontal]) => horizontal === sideOf(x))) point.x -= shore.inset * sideOf(x);
      if (shoreAxes.some(([, vertical]) => vertical === sideOf(y))) point.y -= shore.inset * sideOf(y);
    }
    // Advance by terrain blocks when two requests compete for the same sector.
    for (let n = 0; n < 15 && reserved.has(blockKey(point)); n++) {
      point.x = 10 + ((point.x - 10 + 8) % (width - 19));
      if (n % 4 === 3) point.y = 10 + ((point.y - 10 + 8) % (height - 19));
    }
    if (reserved.has(blockKey(point))) throw Error("WORLD_INTENT_ZONE_CLEARANCE: " + z.id);
    locations.set(z.id, point);
    reserved.add(blockKey(point));
  }
  for (const z of intent.zones.filter((z) => z.mirrorOf)) {
    const peer = zones.get(z.mirrorOf!);
    const at = locations.get(z.mirrorOf!);
    if (mode !== "ladder" || !peer || !at || peer.tileSet !== z.tileSet || peer.biome !== z.biome)
      throw Error("WORLD_INTENT_BAD_MIRROR: " + z.id);
    locations.set(z.id, { x: width - at.x, y: height - at.y });
  }

  const styleOf = (z: Zone) => z.style ?? registry.tilesets[z.tileSet]?.profile;
  const layoutOf = (z: Zone) =>
    z.layout ??
    (z.biome !== "engineered"
      ? "open"
      : z.rooms || z.raised
        ? "lab"
        : styleOf(z) === "city"
          ? "city"
          : styleOf(z) === "interior" || z.tileSet === "UmojaEx3"
            ? "lab"
            : ["Aiur4City", "Slayn", "SlaynTemple"].includes(z.tileSet)
              ? "base"
              : "open");
  // Compact, single-bank sites use one aligned approach and a separate floor plan.
  const site = intent.zones.find((z) => z.id === intent.objective);
  const start = intent.zones.find((z) => z.id === intent.starts[0]);
  const compactSide = cardinalSector.safeParse(start?.sector).data ?? "south";
  const compact =
    mode === "mission" &&
    width === 64 &&
    height === 64 &&
    intent.zones.length === 2 &&
    intent.links.length === 1 &&
    intent.links[0].kind === "route" &&
    site?.biome === "engineered" &&
    start?.layout === "open" &&
    site.tileSet === start.tileSet &&
    (site.rooms?.length ?? 4) === 4 &&
    intent.links[0].character !== "trail" &&
    layoutOf(site) !== "open";
  if (compact) {
    const axis = compactSide === "north" || compactSide === "south" ? "y" : "x";
    const positive = compactSide === "north" || compactSide === "east";
    locations.set(start.id, { x: 32, y: 32, [axis]: positive ? 54 : 10 });
    locations.set(site.id, { x: 32, y: 32, [axis]: positive ? 30 : 34 });
  }

  const bridges = intent.links.filter((link) => link.kind === "bridge");
  if (bridges.length > 1 && mode === "mission")
    throw Error("WORLD_INTENT_CROSSING_LIMIT: one independent river per mission");
  const approaches: SpecInput["zones"] = [];
  const arrivals = new Map<string, { side: "north" | "south" | "east" | "west"; bank: number }>();
  const crossing = new Map<(typeof bridges)[number], Link>();
  const trails = new Map<(typeof bridges)[number], Link>();
  for (const link of intent.links) {
    if (!zones.has(link.from) || !zones.has(link.to) || link.from === link.to)
      throw Error("WORLD_INTENT_BAD_LINK: " + link.from + "/" + link.to);
    if (
      link.kind !== "bridge" ||
      mode !== "mission" ||
      zones.get(link.from)!.biome === zones.get(link.to)!.biome
    )
      continue;
    const from = zones.get(link.from)!;
    const to = zones.get(link.to)!;
    const wild = from.biome === "natural" ? from : to;
    const site = from.biome === "engineered" ? from : to;
    const a = locations.get(wild.id)!;
    const b = locations.get(site.id)!;
    const alongY = Math.abs(b.y - a.y) >= Math.abs(b.x - a.x);
    const axis = alongY ? "y" : "x",
      lateral = alongY ? "x" : "y";
    const length = alongY ? height : width,
      span = alongY ? width : height;
    const sign = b[axis] >= a[axis] ? 1 : -1;
    const bank =
      8 * Math.round((length * 0.46 + 8 * intentChoice(seed, "river/position", 3) - 8) / 8);
    const mid =
      Math.floor(span * 0.25) +
      8 * intentChoice(seed, "river/crossing", Math.max(1, Math.floor(span / 16)));
    const shift = Math.max(10, Math.round(length * 0.24));
    const land = { ...a, [axis]: bank + 4 - sign * 15, [lateral]: mid };
    a[axis] = sign > 0 ? Math.min(a[axis], land[axis] - 18) : Math.max(a[axis], land[axis] + 18);
    const clamp = (n: number) => Math.max(10, Math.min(length - 10, n));
    a[axis] = clamp(a[axis]);
    land[axis] = clamp(land[axis]);
    // Keep the bridge's authored segment cardinal. The trail leads onto it independently.
    b[axis] = clamp(bank + 4 + sign * shift);
    b[lateral] = mid;
    let approach = "CrossingApproach";
    while (zones.has(approach)) approach += "_";
    const side = alongY ? (sign > 0 ? "south" : "north") : sign > 0 ? "west" : "east";
    arrivals.set(site.id, { side, bank: sign > 0 ? bank + 8 : bank });
    approaches.push({
      id: approach,
      biome: "natural",
      tileSet: wild.tileSet,
      anchor: toAnchor(land),
      density: wild.density ?? 0.4,
      relief: wild.relief ?? 0.8,
      style: wild.style,
      influence: 0.5,
    });
    crossing.set(link, {
      from: approach,
      to: site.id,
      kind: "bridge",
      bankBoundary: true,
      bankStart: bank,
      width: 6,
    });
    const corridor = Math.abs(a[axis] - land[axis]);
    if (corridor < 4 && Math.abs(a[lateral] - mid) < 8)
      throw Error("WORLD_INTENT_CROSSING_CLEARANCE: enlarge the natural approach");
    const detour =
      (intentChoice(seed, "river/trailSide", 2) ? 1 : -1) *
      (9 + intentChoice(seed, "river/trailBend", 10));
    const weave = (progress: number, offset: number): Point2 => ({
      ...a,
      [axis]: Math.round(a[axis] + progress * (land[axis] - a[axis])),
      [lateral]: Math.max(
        10,
        Math.min(span - 10, Math.round(a[lateral] + progress * (mid - a[lateral]) + offset)),
      ),
    });
    trails.set(link, {
      from: wild.id,
      to: approach,
      kind: "road",
      width: 5,
      waypoints: [weave(0.3, detour), weave(0.68, -Math.round(detour / 2))],
      trail: trailProfile(seed, wild.id + "/approach"),
    });
  }

  const campaign = mode === "mission" && intent.zones.every((z) => styleOf(z));
  const rural = campaign && woodlandPalette(intent.zones);
  const compositionBudget =
    campaign &&
    !intent.decorReference &&
    intent.zones.some(
      ({ tileSet }) => tileSet === "BlackopsLab_A" || registry.tilesets[tileSet]?.spatial,
    )
      ? { min: 45, max: 65 }
      : undefined;
  const decorBudget = intent.decorBudget ?? compositionBudget;
  const blendNatural = shared && mode === "mission" && intent.links.some((link) => {
    const from = zones.get(link.from)!;
    const to = zones.get(link.to)!;
    return link.kind !== "bridge" && from.biome === "natural" &&
      to.biome === "natural" && from.tileSet !== to.tileSet;
  });
  const specInput: SpecInput = {
    version: 1,
    name: intent.name,
    width,
    height,
    mode,
    seed: worldSeed,
    missionPack: intent.missionPack,
    stages: intent.stages,
    dependencies: intent.dependencies,
    ...(shared ? { sharedPalette: shared.slots } : {}),
    ...(blendNatural ? { blendNaturalBoundaries: true } : {}),
    decorBudget,
    fortifiedBases: intent.fortifiedBases,
    decorTarget: intent.decorTarget,
    referenceDensity: intent.referenceDensity,
    playableBounds: intent.playableBounds,
    railways: intent.railways,
    railTraffic: intent.railTraffic,
    railInterchanges: intent.railInterchanges,
    decorReference:
      intent.decorReference ??
      (!decorBudget && intent.zones.every((zone) => !zone.distinctActors) ? "auto" : undefined),
    starts: intent.starts,
    objective: intent.objective,
    campaignRelays: intent.campaignRelays,
    zones: [
      ...intent.zones.map((z) => {
        const peer = z.mirrorOf ? zones.get(z.mirrorOf)! : z;
        const profile = styleOf(peer);
        if (profile && !registry.profiles[profile])
          throw Error("WORLD_INTENT_UNKNOWN_STYLE: " + profile);
        return {
          id: z.id,
          biome: peer.biome,
          tileSet: peer.tileSet,
          anchor: toAnchor(locations.get(z.id)!),
          style: campaign ? profile : undefined,
          artRole: peer.artRole ?? (mode === "mission" && peer.tileSet === "MarSara" && intent.starts.includes(z.id) ? "terran" as const : undefined),
          jungleSite: peer.jungleSite,
          jungleBaseSize: peer.jungleBaseSize,
          zergBase: peer.zergBase,
          ...(peer.zergGarrison ? { zergGarrison: true as const } : {}),
          ...(peer.zergEconomy ? { zergEconomy: true as const } : {}),
          defensePost: peer.defensePost,
          farmPlot: peer.farmPlot,
          density: peer.density ?? (peer.biome === "natural" ? 0.42 : 0.22),
          distinctActors: peer.distinctActors,
          decorTints: peer.decorTints,
          ...(peer.decorGroups ? { decorGroups: peer.decorGroups } : {}),
          ...(peer.landscapeScene ? { landscapeScene: peer.landscapeScene } : {}),
          materials: shared ? { ...shared.materials.get(peer.tileSet), ...peer.materials } : peer.materials,
          relief: peer.relief ?? (peer.biome === "natural" ? 0.8 : 0.15),
          landform: peer.landform,
          terrainOnly: peer.terrainOnly,
        };
      }),
      ...approaches.map((approach) => ({
        ...approach,
        ...(shared ? { materials: shared.materials.get(approach.tileSet) } : {}),
        style: campaign ? approach.style : undefined,
      })),
    ],
    connections: intent.links.flatMap((link): Link[] => {
      const river = crossing.get(link);
      if (river) return [trails.get(link)!, river];
      const natural =
        zones.get(link.from)!.biome === "natural" && zones.get(link.to)!.biome === "natural";
      const trail = mode === "mission" && link.kind === "route" && (link.character === "trail" || natural);
      const a = locations.get(link.from)!;
      const b = locations.get(link.to)!;
      const grain = (intentChoice(seed, link.from + "/" + link.to + "/bend", 15) - 7) * 2;
      const mid = {
        x: Math.max(
          10,
          Math.min(
            width - 10,
            Math.round((a.x + b.x) / 2 + ((a.y - b.y) / Math.max(width, height)) * grain),
          ),
        ),
        y: Math.max(
          10,
          Math.min(
            height - 10,
            Math.round((a.y + b.y) / 2 + ((b.x - a.x) / Math.max(width, height)) * grain),
          ),
        ),
      };
      return [
        {
          from: link.from,
          to: link.to,
          kind: link.kind === "route" ? "road" : link.kind,
          width: link.character === "service" ? 4 : trail ? 5 : 8,
          ...(rural && link.kind === "route" && link.character ? { surfaceClass: link.character } : {}),
          ...(link.stoneRoad ? { stoneRoad: true as const } : {}),
          ...(link.markings ? { markings: link.markings } : {}),
          ...(trail && link.kind !== "bridge"
            ? { waypoints: [mid], trail: trailProfile(seed, link.from + "/" + link.to) }
            : {}),
        },
      ];
    }),
  };
  specInput.landscape = campaign ? "campaign" : "custom";

  const base = planWorld(resolveWorldSpec(specInput), false);
  if (intent.basins) {
    const theme = intent.zones[0].tileSet;
    if (mode !== "mission" || !campaign || !["Agria", "Redstone", "BelShir"].includes(theme) ||
        intent.zones.some(z => z.tileSet !== theme || z.biome !== "natural") || bridges.length)
      throw Error("WORLD_INTENT_BASINS_REQUIRE_OPEN_REGIONAL_MISSION");
    specInput.pools = placeIntentBasins(intent, base, seed, useShoreMargin);
    specInput.shoreRoads = true;
  }
  for (const [index, z] of intent.zones.entries()) {
    const kind = layoutOf(z);
    if (kind === "open") {
      if (z.rooms || z.raised) throw Error("WORLD_INTENT_OPEN_SITE_WITH_ROOMS: " + z.id);
      continue;
    }
    if (z.biome !== "engineered")
      throw Error("WORLD_INTENT_SITE_REQUIRES_ENGINEERED_ZONE: " + z.id);
    if (mode !== "mission") {
      if (z.layout !== undefined || z.rooms || z.raised)
        throw Error("WORLD_INTENT_SITE_REQUIRES_MISSION: " + z.id);
      continue;
    }
    const set = selectedSets.find(({ id }) => id === z.tileSet)!;
    const entry = registry.tilesets[set.id];
    const facility = planIntentFacility({
      zone: z,
      kind,
      layout: base,
      width,
      height,
      set,
      seed,
      materials: entry?.materials ?? {},
      arrival: arrivals.get(z.id),
      ...(compact && site.id === z.id ? { compactSide, topologySeed: worldSeed } : {}),
    });
    Object.assign(specInput.zones[index], facility);
  }
  const spec = resolveWorldSpec({ ...specInput, templeAssault: intent.templeAssault,
    architecture: intent.architecture, siteContours: intent.siteContours });
  const layout = planWorld(spec);
  const structures = structureLayout(spec, layout);
  fitJungleSites(spec, layout, structures);
  return { spec, layout, structures };
}

function placeIntentBasins(intent: WorldIntent, layout: ReturnType<typeof planWorld>, seed: number, useShoreMargin: boolean) {
  const { width, height } = intent;
  const playable = intent.playableBounds ?? { left: 0, bottom: 0, right: width, top: height };
  const placed: { center: Point2; margin: number; phase: number; outline: Point2[]; bankWidth: number;
    shape?: CampaignPool["shape"];
    clearance: (point: Point2) => number }[] = [];
  const clearanceAt = (point: Point2, bounds: typeof playable) => Math.min(
    point.x - bounds.left, bounds.right - point.x, point.y - bounds.bottom, bounds.top - point.y,
    ...layout.routes.map(route => routeEdgeDistance(point, route)),
    ...layout.zones.map(zone => Math.hypot(point.x - zone.center.x, point.y - zone.center.y) - 5),
    ...(layout.defense?.bases ?? []).map(base => -areaDistance(base.bounds, point)),
    ...(layout.farmPlots ?? []).map(plot => Math.hypot(point.x - plot.center.x, point.y - plot.center.y) - plot.radius),
  );
  for (const [index, request] of intent.basins!.entries()) {
    const [sx, sy] = sectors[request.sector];
    // Let the far bank use non-playable ground on its requested side. All roads,
    // bases and dry approaches still use the original clearance requirements.
    const limits = useShoreMargin ? {
      left: sx < .5 ? Math.min(playable.left, Math.max(2, playable.left - 6)) : playable.left,
      right: sx > .5 ? Math.max(playable.right, Math.min(width - 2, playable.right + 6)) : playable.right,
      bottom: sy < .5 ? Math.min(playable.bottom, Math.max(2, playable.bottom - 6)) : playable.bottom,
      top: sy > .5 ? Math.max(playable.top, Math.min(height - 2, playable.top + 6)) : playable.top,
    } : playable;
    const clearance = (point: Point2) => clearanceAt(point, limits);
    const near = { x: playable.left + (playable.right - playable.left) * sx,
      y: playable.bottom + (playable.top - playable.bottom) * sy };
    const margin = 1.07 * Math.max(request.radiusX, request.radiusY);
    const inset = Math.ceil(margin) + 3;
    const reach = Math.min(width, height) * .24;
    const phase = (valueNoise(index, 13, seed) + 1) * Math.PI;
    const inletDepth = intent.zones[0].tileSet === "Redstone" ? .43 : .36;
    const naturalOutlineAt = (at: Point2, heading = 0) => Array.from({ length: 20 }, (_, i) => {
      const angle = i * Math.PI / 10;
      const relative = angle - phase;
      const bearing = Math.atan2(Math.sin(relative), Math.cos(relative));
      const inlet = Math.max(0, 1 - Math.abs(bearing) / .91);
      const rim = .99 + .10 * Math.cos(2 * relative) + .075 * Math.sin(3 * relative + .55);
      const variation = Math.min(1.07, rim - inletDepth * inlet +
        .045 * valueNoise(at.x / 7 + Math.cos(angle), at.y / 7 + Math.sin(angle), seed));
      const x = request.radiusX * variation * Math.cos(angle);
      const y = request.radiusY * variation * Math.sin(angle);
      return { x: at.x + x * Math.cos(heading) - y * Math.sin(heading),
        y: at.y + x * Math.sin(heading) + y * Math.cos(heading) };
    });
    const engineeredOutline = request.shape === "terraced" || request.shape === "temple"
      ? [[-.7, -1], [.65, -1], [1, -.58], [1, .66], [.68, 1], [-.62, 1], [-1, .52], [-1, -.62]]
      : request.shape === "reservoir" ? [[-1, -1], [1, -1], [1, 1], [-1, 1]] : undefined;
    const outlineAt = (at: Point2, heading = 0) => engineeredOutline?.map(([x, y]) => ({
      x: at.x + x * request.radiusX, y: at.y + y * request.radiusY,
    })) ?? naturalOutlineAt(at, heading);
    const scoreAt = (p: Point2, distance: number) =>
      distance + 3 * valueNoise(p.x / 5, p.y / 5, seed + index);
    let center: Point2 | undefined, outline: Point2[] | undefined, best = Infinity;
    for (let y = playable.bottom + inset; y <= playable.top - inset; y += 3)
      for (let x = playable.left + inset; x <= playable.right - inset; x += 3) {
        const point = { x, y };
        const distance = Math.hypot(x - near.x, y - near.y);
        const score = scoreAt(point, distance);
        if (score >= best || distance > reach ||
            clearance(point) < margin + 3 ||
            engineeredOutline && !basinFootprintFits(point, outlineAt(point), p => clearance(p) >= 4) ||
            placed.some(other => Math.hypot(x - other.center.x, y - other.center.y) < margin + other.margin + 5))
          continue;
        center = point;
        best = score;
      }
    if (!center && Math.min(width, height) <= 120 && request.radiusX !== request.radiusY) {
      const neighbors = placed.map((pool, i) => campaignPoolShape(pool, seed + i));
      const hasRoom = (p: Point2) => clearance(p) >= 3.75 &&
        neighbors.every(pool => !poolOverlaps(pool, p, 5.75));
      const insetX = useShoreMargin ? 4 : Math.ceil(1.07 * request.radiusX) + 3;
      const insetY = useShoreMargin ? 4 : Math.ceil(1.07 * request.radiusY) + 3;
      const headings = useShoreMargin ? Array.from({ length: 8 }, (_, i) => i * Math.PI / 8) : [0];
      const candidates = [];
      for (let y = playable.bottom + insetY; y <= playable.top - insetY; y += 2)
        for (let x = playable.left + insetX; x <= playable.right - insetX; x += 2) {
          const point = { x, y };
          const distance = Math.hypot(x - near.x, y - near.y);
          if (distance <= reach && hasRoom(point)) candidates.push({ point, score: scoreAt(point, distance) });
        }
      candidates.sort((a, b) => a.score - b.score);
      for (const { point } of candidates) {
        const candidate = headings.map(heading => outlineAt(point, heading))
          .find(contour => basinFootprintFits(point, contour, hasRoom));
        if (!candidate) continue;
        center = point;
        outline = candidate;
        break;
      }
    }
    if (!center) throw Error("WORLD_INTENT_BASIN_CLEARANCE: " + request.sector);
    placed.push({ center, margin, phase, outline: outline ?? outlineAt(center),
      bankWidth: request.shape === "temple" || request.shape === "terraced" ? 1.55 : request.shape === "reservoir" ? 1.35 : 3,
      ...(request.shape ? { shape: request.shape } : {}), clearance });
  }
  // Reserve room for every requested basin before widening any one of them.
  const outlines = placed.map(({ outline, bankWidth, shape }) => ({ outline, bankWidth, ...(shape ? { shape } : {}) }));
  const solved = outlines.map((pool, index) => campaignPoolShape(pool, seed + index));
  for (const [index, request] of intent.basins!.entries()) {
    if (request.shape) continue;
    const long = Math.max(request.radiusX, request.radiusY);
    const short = Math.min(request.radiusX, request.radiusY);
    const { center: at, phase, clearance } = placed[index];
    let preferred = outlines[index], bestFit = 0;
    const roomAt = (p: Point2) => solved.some((other, i) => i !== index && poolOverlaps(other, p, 4))
      ? -Infinity : clearance(p);
    const theme = intent.zones[0].tileSet === "Redstone" ? "Redstone" : "Agria";
    const regional = intent.fortifiedBases && Math.max(width, height) <= 120 && Math.min(width, height) >= 80 &&
      long / short >= 1.6 && short <= 7.5 &&
      fitRegionalBasin(theme, at, roomAt, long, short, phase, seed, index);
    if (regional) {
      preferred = regional;
    } else if (short >= 6 && Math.min(width, height) >= 96) {
      const longitudinal = index % 2 === 0;
      const count = long >= 11 ? 32 : 24;
      for (let direction = 0; direction < 12; direction++) {
        const angle = phase + direction * Math.PI / 6;
        const dx = Math.cos(angle), dy = Math.sin(angle);
        for (const stretch of longitudinal ? [2.05, 1.8, 1.55] : [1.58, 1.38, 1.21]) {
          for (const side of [1, -1]) {
            const outline = Array.from({ length: count }, (_, i) => {
              const theta = 2 * Math.PI * i / count;
              const t = Math.cos(theta), across = Math.sin(theta);
              const bow = side * short * (.62 * (t * t - .32) + .27 * t);
              const taper = longitudinal ? .84 + .28 * t : .84 + .14 * t;
              const cove = Math.exp(-((t + (longitudinal ? .12 : .4)) ** 2) * 14);
              const bite = Math.sign(across) === side ? (longitudinal ? .34 : .43) * cove : .09 * cove;
              const noise = valueNoise(at.x / 9 + 2 * t, at.y / 9 + 2 * across, seed + index);
              const normal = bow + across * short * (taper - bite + .11 * noise);
              const axis = t * long * stretch;
              return { x: at.x + dx * axis - dy * normal, y: at.y + dy * axis + dx * normal };
            });
            let lowest = Infinity;
            const fits = outline.every((p, i) => {
              const q = outline[(i + 1) % count];
              const length = Math.hypot(p.x - q.x, p.y - q.y);
              if (length < .5) return false;
              const steps = Math.ceil(length);
              for (let j = 0; j < steps; j++) {
                const f = j / steps;
                const sample = { x: p.x * (1 - f) + q.x * f, y: p.y * (1 - f) + q.y * f };
                const room = roomAt(sample);
                if (room < 3.1) return false;
                lowest = Math.min(lowest, room);
              }
              const opposite = outline[(count - i) % count];
              for (const f of [.25, .5, .75])
                if (roomAt({ x: p.x * (1 - f) + opposite.x * f, y: p.y * (1 - f) + opposite.y * f }) < 3.1)
                  return false;
              return true;
            });
            if (!fits) continue;
            const score = 8 * stretch + Math.min(7, lowest) * .36 +
              valueNoise(direction, side, seed + index) * .55;
            if (score <= bestFit) continue;
            preferred = { outline, bankWidth: longitudinal ? 2.45 : 2.85 };
            bestFit = score;
          }
        }
      }
    }
    let pool = campaignPoolShape(preferred, seed + index);
    if (useShoreMargin && !hasPlayableBasinCore(pool, playable)) {
      // A curved basin can widen toward the outside and lose its playable water.
      // Keep the reserved shore when the widened outline would hide its core.
      preferred = outlines[index];
      pool = solved[index];
      if (!hasPlayableBasinCore(pool, playable))
        throw Error("WORLD_INTENT_BASIN_CLEARANCE: " + request.sector);
    }
    outlines[index] = preferred;
    solved[index] = pool;
  }
  return outlines;
}

function hasPlayableBasinCore(pool: CampaignPool, playable: NonNullable<WorldIntent["playableBounds"]>) {
  const { minX, minY, maxX, maxY } = pool.bounds;
  let deep = 0;
  for (let y = Math.ceil(Math.max(minY, playable.bottom + 1)); y <= Math.min(maxY, playable.top - 1); y++)
    for (let x = Math.ceil(Math.max(minX, playable.left + 1)); x <= Math.min(maxX, playable.right - 1); x++)
      if (poolDepth(x, y, pool) >= 1.4 && ++deep >= 16) return true;
  return false;
}

function basinFootprintFits(center: Point2, outline: Point2[], hasRoom: (point: Point2) => boolean) {
  // Sample the interior as well as the shore, so a route between two banks cannot be flooded.
  return outline.every((p, i) => {
    const next = outline[(i + 1) % outline.length];
    const shoreSteps = Math.ceil(Math.hypot(next.x - p.x, next.y - p.y));
    const radialSteps = Math.ceil(Math.max(Math.hypot(p.x - center.x, p.y - center.y),
      Math.hypot(next.x - center.x, next.y - center.y)));
    for (let s = 0; s < shoreSteps; s++) {
      const shoreX = p.x + (next.x - p.x) * s / shoreSteps;
      const shoreY = p.y + (next.y - p.y) * s / shoreSteps;
      for (let r = radialSteps; r > 0; r--)
        if (!hasRoom({ x: center.x + (shoreX - center.x) * r / radialSteps,
          y: center.y + (shoreY - center.y) * r / radialSteps })) return false;
    }
    return true;
  });
}

function blockKey(p: Point2) {
  return Math.floor(p.x / 8) + "/" + Math.floor(p.y / 8);
}

function trailProfile(seed: number, key: string) {
  return [
    { at: 0, width: 4 },
    { at: 0.27, width: 7 + intentChoice(seed, key + "/wide", 4) },
    { at: 0.63, width: 3 + intentChoice(seed, key + "/narrow", 3) },
    { at: 1, width: 5 },
  ];
}
