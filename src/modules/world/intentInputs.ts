import * as z from "zod/v4";
import { dependencySchema } from "../../core/formats/documentSchemas.js";
import { facilityRole } from "./facility.js";
import { worldId, worldSize, worldSpec } from "./planInputs.js";
import { roomPassport } from "./workstations.js";
import { poolShape } from "./campaignPools.js";
const cardinalSector = z.enum(["north", "south", "east", "west"]);
const sector = z.enum([
  ...cardinalSector.options,
  "northeast",
  "northwest",
  "southeast",
  "southwest",
  "center",
]);
const basin = z
  .object({
    sector,
    radiusX: z.number().min(5).max(26),
    radiusY: z.number().min(5).max(26),
    shape: poolShape.optional(),
  })
  .strict();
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
const links = z
  .array(
    z
      .object({
        from: worldId,
        to: worldId,
        kind: z.enum(["route", "bridge", "passage"]).default("route"),
        character: z.enum(["main", "service", "trail"]).optional(),
        stoneRoad: worldSpec.shape.connections.element.shape.stoneRoad,
        markings: worldSpec.shape.connections.element.shape.markings,
      })
      .strict()
      .refine((link) => !link.markings || link.kind === "route", "Markings require a road link"),
  )
  .min(1)
  .max(48);
const basins = z.array(basin).min(1).max(9);
const layoutVariant = z
  .object({
    id: worldId,
    sectors: z.record(worldId, sector).optional(),
    links: links.optional(),
    basins: z.array(basin).max(9).optional(),
  })
  .strict()
  .refine(
    (variant) =>
      Object.keys(variant.sectors ?? {}).length > 0 ||
      variant.links !== undefined ||
      variant.basins !== undefined,
    "A variant must change the layout",
  );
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
    const zones = new Map(intent.zones.map((zone) => [zone.id, zone]));
    const names = new Set(["base"]);
    for (const [index, variant] of intent.layoutVariants.entries()) {
      const issue = (field: string, message: string) =>
        context.addIssue({ code: "custom", path: ["layoutVariants", index, field], message });
      if (names.has(variant.id))
        issue("id", "Layout IDs must be unique. The default layout uses base.");
      names.add(variant.id);
      for (const id of Object.keys(variant.sectors ?? {})) {
        const zone = zones.get(id);
        if (!zone || zone.mirrorOf)
          issue("sectors", "Expected a declared, independent zone: " + id);
      }
      const graph = new Map([...zones.keys()].map((id) => [id, [] as string[]]));
      for (const link of variant.links ?? intent.links) {
        const from = graph.get(link.from),
          to = graph.get(link.to);
        if (!from || !to || link.from === link.to) {
          issue("links", "Invalid route: " + link.from + "/" + link.to);
          continue;
        }
        from.push(link.to);
        to.push(link.from);
      }
      const reachable = new Set([intent.starts[0]]);
      const pending = [intent.starts[0]];
      for (const id of pending)
        for (const next of graph.get(id) ?? []) {
          if (reachable.has(next)) continue;
          reachable.add(next);
          pending.push(next);
        }
      if ([...zones.keys()].some((id) => !reachable.has(id)))
        issue("links", "Every zone must be reachable from the start.");
    }
  });
export const intentSeed = z.number().int().nonnegative().max(0x7fffffff);
export { cardinalSector, sector, basin, zone, links, basins, layoutVariant };

export type WorldIntent = z.output<typeof worldIntent>;
