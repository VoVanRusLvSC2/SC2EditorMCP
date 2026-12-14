import type {DataWorkspace} from "../data/workspace.js";
import {inspectCatalog} from "../data/encounterCatalog.js";
import {checkPlacementGeometry} from './geometryCheck.js';
import {editorVisibility} from './editorVisibility.js';
import {PointWorkspace,pointPlanSchema} from "./points.js";
import {RegionWorkspace,regionApplyInput} from "./regions.js";
import { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { PlacementWorkspace } from "./workspace.js";
import {position, bounds, area, exclusion, commonFiles, location, createLocationSchema} from "./locationSchemas.js";
export {createLocationSchema} from "./locationSchemas.js";
import {
  doodadTintSchema,
  scatterDoodadsSchema,
  snapObjectsSchema,
} from "./decorationSchemas.js";
import { compactPlacementPlan } from "./summary.js";
import { inspectObjectReferences } from "./objectReferences.js";
import type {
  PlacementBounds,
  PlacementLayout,
  Position3,
  Scale3,
} from "./types.js";

function textResult(value: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
  };
}

const scale3 = z.object({
  x: z.number().positive(),
  y: z.number().positive(),
  z: z.number().positive(),
});
const scale = z.union([z.number().positive(), scale3]);
const layout = z.discriminatedUnion("type", [
  z.object({ type: z.literal("single") }),
  z.object({
    type: z.literal("line"),
    spacing: z.number().positive(),
    angle: z.number().optional(),
  }),
  z.object({
    type: z.literal("grid"),
    columns: z.number().int().positive(),
    spacingX: z.number().positive(),
    spacingY: z.number().positive(),
  }),
  z.object({
    type: z.literal("circle"),
    radius: z.number().positive(),
    startAngle: z.number().optional(),
  }),
  z.object({
    type: z.literal("scatter"),
    area,
    minimumDistance: z.number().nonnegative().optional(),
    seed: z.number().int().optional(),
    exclusionZones: z.array(exclusion).max(100).optional(),
  }),
]);
const selector = {
  query: z.string().optional(),
  id: z.string().optional(),
  key: z.string().optional(),
  catalogType: z.string().optional(),
};
const addCommon = {
  ...commonFiles,
  ...selector,
  position,
  snapToTerrain: z.boolean().default(false),
  terrainDirectory: z.string().optional(),
  maxSlope: z.number().finite().nonnegative().optional(),
  rotation: z.number().optional(),
  scale: scale.optional(),
  owner: z.number().int().min(0).max(15).optional(),
  variation: z.number().int().nonnegative().optional(),
  flags: z.record(z.string(), z.string()).optional(),
  count: z.number().int().min(1).max(5000).default(1),
  layout: layout.optional(),
  bounds: bounds.optional(),
};
export interface PlacementToolContext {
  data?:DataWorkspace;
  workspace: PlacementWorkspace;
}
export const addPlacementSchema = z.object(addCommon);
export function registerPlacementTools(server: McpServer, context: PlacementToolContext): void {
  const placement = context.workspace;
  server.registerTool(
    "placement.editor_visibility",
    {
      description:
        "Inspect the Windows SC2 Editor global TerrainLayersVisible mask. enableAll=true,dryRun=false backs up this exact preference and enables all layer bits. Does not launch/control Editor or certify model rendering; running instances may cache the preference.",
      inputSchema: z
        .object({ enableAll: z.boolean().default(false), dryRun: z.boolean().default(true) })
        .strict(),
    },
    async (a) => textResult(await editorVisibility(placement.workspace, a.enableAll, a.dryRun)),
  );
  server.registerTool(
    "placement.geometry_check",
    {
      description:
        "Check all object XML forms, bounds, unit ground offsets, absolute doodad heights and catalog radius overlap candidates. Optional CLIF/LFCT route candidate; actual footprints/engine pathing are not simulated.",
      inputSchema: z
        .object({
          objectIds: z.array(z.number().int().positive()).max(5000).default([]),
          tolerance: z.number().min(0).max(1).default(0.01),
          route: z
            .object({
              from: z.object({ x: z.number(), y: z.number() }),
              to: z.object({ x: z.number(), y: z.number() }),
            })
            .optional(),
        })
        .strict(),
    },
    async (a) =>
      textResult(await checkPlacementGeometry(placement, a.objectIds, a.tolerance, a.route)),
  );

  let pointContext: PointWorkspace | undefined;
  const points = () => (pointContext ??= new PointWorkspace(placement.workspace));
  server.registerTool(
    "placement.points.inspect",
    {
      description: "Inspect native ObjectPoint entries, preserving all other Objects data.",
      inputSchema: z.object({ directory: z.string().default("") }).strict(),
    },
    async (a) => textResult(await points().inspect(a.directory)),
  );
  server.registerTool(
    "placement.points.plan",
    {
      description:
        "Plan v27 native points create/update/remove. StartLoc is a point marker; assigning it to a player is separate metadata work.",
      inputSchema: pointPlanSchema,
    },
    async (a) => textResult(await points().plan(a)),
  );
  server.registerTool(
    "placement.points.apply",
    {
      description:
        "Stage a point plan and component manifest together; defaults to dry run. Commit with ui.save on the returned Objects file; discard with ui.discard.",
      inputSchema: z
        .object({ planId: z.string().min(1), dryRun: z.boolean().default(true) })
        .strict(),
    },
    async (a) => textResult(await points().apply(a.planId, a.dryRun)),
  );

  server.registerTool(
    "placement.regions.inspect",
    {
      description: "Inspect native Regions XML and return the revision required for a guarded edit.",
      inputSchema: z.object({ directory: z.string().default("") }).strict(),
      annotations: { readOnlyHint: true },
    },
    async (a) => textResult(await new RegionWorkspace(placement.workspace).inspect(a.directory)),
  );
  server.registerTool(
    "placement.regions.apply",
    {
      description: "Create, edit or delete map regions by exact revision. Deletion checks literal RegionFromId and RegionFromName references. Stages or saves the native XML and its component registration together. Defaults to dry run.",
      inputSchema: regionApplyInput,
      annotations: { destructiveHint: true },
    },
    async (a) => textResult(await new RegionWorkspace(placement.workspace).apply(a)),
  );

  server.registerTool(
    "placement.scatterDoodads",
    {
      description:
        "Plan a seeded weighted mix of real Doodads on sampled Terrain, with height/slope/texture filters, water/native-geometry exclusions and minimum distance from planned and existing object centers. Does not claim model collision/pathing.",
      inputSchema: scatterDoodadsSchema,
    },
    async (args) => {
      const result = await placement.scatterDoodads(args);
      return textResult({ ...result, plan: compactPlacementPlan(result.plan) });
    },
  );
  server.registerTool(
    "placement.snapToTerrain",
    {
      description:
        "Plan ground-height updates for selected existing Unit/Doodad IDs while preserving XY and unknown XML; sets observed Doodad HeightAbsolute=1. Rejects holes, water and excessive slope; never writes until placement.apply.",
      inputSchema: snapObjectsSchema,
    },
    async (args) => {
      const result = await placement.snapObjects(args);
      return textResult({ ...result, plan: compactPlacementPlan(result.plan) });
    },
  );
  server.registerTool(
    "placement.scan",
    {
      description:
        "Parse the real plain-XML Objects component losslessly and report ObjectUnit/ObjectDoodad/generic placed objects, ids and validation. Supply offset and limit for a bounded page; component IDs are distinct from live Editor object keys.",
      inputSchema: z.object({ objectFile: z.string().default("Objects"), offset: z.number().int().min(0).optional(), limit: z.number().int().min(1).max(5000).optional() }),
    },
    async ({ objectFile, offset, limit }) => {
      const result = await placement.scan(objectFile);
      if (offset === undefined && limit === undefined) return textResult(result);
      const start = offset ?? 0, objects = result.objects.slice(start, start + (limit ?? 8)), next = start + objects.length;
      return textResult({ ...result, objects, offset: start, total: result.objects.length, nextOffset: next < result.objects.length ? next : null });
    },
  );
  server.registerTool(
    "placement.addUnit",
    {
      description:
        "Resolve one real dependency-ready Unit through browse.*, then create a safe previewable placement plan. Supports single/line/grid/circle/scatter.",
      inputSchema: z.object(addCommon),
    },
    async (args) =>
      textResult(
        await placement.addUnit({
          ...args,
          position: args.position as Position3,
          scale: args.scale as number | Scale3 | undefined,
          layout: args.layout as PlacementLayout | undefined,
          bounds: args.bounds as PlacementBounds | undefined,
        }),
      ),
  );
  server.registerTool(
    "placement.addDoodad",
    {
      description:
        "Resolve one real dependency-ready Doodad through browse.*, then create a safe previewable placement plan with optional instance RGB and HDR tint.",
      inputSchema: z.object({...addCommon,tint:doodadTintSchema.optional()}),
    },
    async (args) =>
      textResult(
        await placement.addDoodad({
          ...args,
          position: args.position as Position3,
          scale: args.scale as number | Scale3 | undefined,
          layout: args.layout as PlacementLayout | undefined,
          bounds: args.bounds as PlacementBounds | undefined,
        }),
      ),
  );
  server.registerTool(
    "placement.addBatch",
    {
      description:
        "Resolve and plan up to 5000 mixed Unit/Doodad placements as one atomic transaction.",
      inputSchema: z.object({
        ...commonFiles,
        bounds: bounds.optional(),
        objects: z
          .array(
            z.object({
              kind: z.enum(["Unit", "Doodad"]),
              ...selector,
              position,
              snapToTerrain: z.boolean().default(false),
              terrainDirectory: z.string().optional(),
              maxSlope: z.number().finite().nonnegative().optional(),
              rotation: z.number().optional(),
              scale: scale.optional(),
              owner: z.number().int().min(0).max(15).optional(),
              variation: z.number().int().nonnegative().optional(),
              tint: doodadTintSchema.optional(),
              flags: z.record(z.string(), z.string()).optional(),
            }),
          )
          .min(1)
          .max(5000),
      }),
    },
    async (args) =>
      textResult(await placement.addBatch(args as Parameters<PlacementWorkspace["addBatch"]>[0])),
  );
  registerPlacementEdits(server,context);
}

function registerPlacementEdits(server:McpServer,context:PlacementToolContext) {
  const placement = context.workspace;
  server.registerTool(
    "placement.move",
    {
      description: "Create a minimal-diff plan to move one placed object by numeric object Id.",
      inputSchema: z.object({
        ...commonFiles,
        objectId: z.number().int().positive(),
        position,
        bounds: bounds.optional(),
      }),
    },
    async (args) =>
      textResult(
        await placement.mutate({ ...args, op: "move" } as Parameters<
          PlacementWorkspace["mutate"]
        >[0]),
      ),
  );
  server.registerTool(
    "placement.rotate",
    {
      description:
        "Create a minimal-diff plan to rotate one placed object. Rotation is written in the real map's numeric field; real maps demonstrate radian values.",
      inputSchema: z.object({
        ...commonFiles,
        objectId: z.number().int().positive(),
        rotation: z.number(),
      }),
    },
    async (args) =>
      textResult(
        await placement.mutate({ ...args, op: "rotate" } as Parameters<
          PlacementWorkspace["mutate"]
        >[0]),
      ),
  );
  server.registerTool("placement.retype_unit",{
    description:"Plan a guarded Objects v27 UnitType replacement. Match original Unit ID and owner, resolve the new catalog Unit and preserve the placed ID used by triggers. Apply through placement.apply.",
    inputSchema:z.object({...commonFiles,objectId:z.number().int().positive(),owner:z.number().int().min(0).max(15),
      includeEntityCard:z.boolean().default(false),from:z.string().min(1).max(128),to:z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/).max(128)}).strict()
  }, async ({includeEntityCard,...args})=>{
      const plan=await placement.retypeUnit(args);
      if(!includeEntityCard)return textResult(plan);
      return textResult({...plan,entity:context.data?await inspectCatalog(context.data,"Unit",args.to):{state:"data_profile_disabled"}});
    });
  server.registerTool(
    "placement.scale",
    {
      description: "Create a minimal-diff plan to set the real three-component Scale attribute.",
      inputSchema: z.object({
        ...commonFiles,
        objectId: z.number().int().positive(),
        scale,
      }),
    },
    async (args) =>
      textResult(
        await placement.mutate({ ...args, op: "scale" } as Parameters<
          PlacementWorkspace["mutate"]
        >[0]),
      ),
  );
  server.registerTool(
    "placement.remove",
    {
      description:
        "Create a minimal source-span removal plan. Known literal GUI/Galaxy references block removal. Dynamic IDs and external includes remain unchecked.",
      inputSchema: z.object({
        ...commonFiles,
        objectId: z.number().int().positive(),
      }),
    },
    async (args) => textResult(await placement.mutate({ ...args, op: "remove" })),
  );
  server.registerTool("placement.gui_unit_references", {
    description: "Find known literal map-object references by ID in placed-unit, point and camera Galaxy calls, map-local Custom Script and typed GUI parameters. Report dynamic or external coverage limits.",
    inputSchema: z.object({objectIds:z.array(z.number().int().positive().max(0xffffffff)).min(1).max(5000),objectFile:z.string().optional()}).strict(),
    annotations: {readOnlyHint:true},
  },async args=>textResult(await inspectObjectReferences(placement.workspace,args.objectIds,args.objectFile)));
  server.registerTool(
    "placement.removeBatch",
    {
      description:
        "Plan atomic removal of 1–5000 exact IDs. Known literal GUI/Galaxy references block planning and apply. Does not rewrite references.",
      inputSchema: z
        .object({
          ...commonFiles,
          objectIds: z.array(z.number().int().positive()).min(1).max(5000),
        })
        .strict(),
    },
    async (args) => textResult(compactPlacementPlan(await placement.removeBatch(args))),
  );
  server.registerTool(
    "placement.setVariations",
    {
      description:
        "Plan 1–5000 explicit model-variation assignments on existing Unit/Doodad IDs without recreating objects. Changes only observed Variation attributes; duplicate/missing IDs and invalid integers reject the whole batch. Source-span edits retain position, owner, flags, custom XML and references; one guarded placement transaction applies/saves it. Measure actual available variants separately. XML serialization does not prove a different visible model, unchanged visual bounds or collision. For generated owned groups prefer their member variation in the original intent.",
      inputSchema: z
        .object({
          ...commonFiles,
          assignments: z
            .array(
              z
                .object({
                  objectId: z.number().int().positive(),
                  variation: z.number().int().nonnegative(),
                })
                .strict(),
            )
            .min(1)
            .max(5000),
        })
        .strict(),
    },
    async (args) => textResult(compactPlacementPlan(await placement.setVariations(args))),
  );
  server.registerTool(
    "placement.setTints",
    {
      description: "Plan instance tint changes on existing Doodad IDs. An RGB byte tuple sets the custom color. RGB null applies HDR alone. Tint null removes the override. The plan changes only TintColor in Objects.",
      inputSchema: z.object({
        ...commonFiles,
        assignments: z.array(z.object({
          objectId: z.number().int().positive(),
          tint: doodadTintSchema.nullable(),
        }).strict()).min(1).max(5000),
      }).strict(),
    },
    async (args) => textResult(compactPlacementPlan(await placement.setTints(args))),
  );
  server.registerTool(
    "placement.decorate",
    {
      description:
        "Build one deterministic custom object-decoration batch from browse-resolved real Doodads. Terrain composition uses placement.createLocation.",
      inputSchema: z.object(location),
    },
    async (args) => {
      if (args.terrain)
        throw new Error("Use placement.createLocation to combine terrain and objects");
      return textResult(
        await placement.decorate(args as Parameters<PlacementWorkspace["decorate"]>[0]),
      );
    },
  );
  server.registerTool(
    "placement.createLocation",
    {
      description:
        "Create one complete object-based forest/desert/city/village/industrial/base/ruins/swamp/cave/alien/Terran/Protoss/Zerg/custom location plan. Uses browse.*, deterministic seed, spacing and exclusions; one plan becomes one atomic transaction.",
      inputSchema: createLocationSchema,
    },
    async (args) => {
      if (args.terrain) {
        if (!placement.terrain) throw new Error("Terrain context is unavailable");
        return textResult(
          await placement.terrain.createLocation({
            ...args,
            terrain: args.terrain,
          }),
        );
      }
      return textResult(
        await placement.createLocation(args as Parameters<PlacementWorkspace["createLocation"]>[0]),
      );
    },
  );
  server.registerTool(
    "placement.preview",
    {
      description:
        "Render a structured dry-run and minimal source diff for an existing placement plan without changing disk or staged state.",
      inputSchema: z.object({ planId: z.string().min(1) }),
    },
    async ({ planId }) => textResult(await placement.preview(planId)),
  );
  server.registerTool(
    "placement.validate",
    {
      description:
        "Validate Objects XML, required ids/types, duplicate ids, plan dependencies, explicit bounds and minimum distance. Pathing/runtime collision remain explicitly unavailable.",
      inputSchema: z.object({
        planId: z.string().optional(),
        objectFile: z.string().default("Objects"),
      }),
    },
    async ({ planId, objectFile }) => textResult(await placement.validate(planId, objectFile)),
  );
  server.registerTool(
    "placement.apply",
    {
      description:
        "Apply one validated placement plan. Defaults to dry-run and staging. For a staged result, pass its transactionId to map.save. Use dryRun:false and stage:false on the first apply to commit immediately. Repeating apply does not save a staged transaction.",
      inputSchema: z.object({
        planId: z.string().min(1),
        dryRun: z.boolean().default(true),
        stage: z.boolean().default(true),
        backup: z.boolean().default(true),
        expectedSha256: z.record(z.string(), z.string()).optional(),
      }),
    },
    async ({ planId, ...options }) => textResult(await placement.apply(planId, options)),
  );
  server.registerTool(
    "placement.rollback",
    {
      description:
        "Discard staged Objects/ComponentList changes or restore Objects from the shared transaction backup. Backup restore defaults to dry-run.",
      inputSchema: z.object({
        ...commonFiles,
        dryRun: z.boolean().default(true),
      }),
    },
    async ({ objectFile, componentListFile, dryRun }) =>
      textResult(await placement.rollback(objectFile, componentListFile, dryRun)),
  );
}
