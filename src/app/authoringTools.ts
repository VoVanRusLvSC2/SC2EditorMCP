import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import type { Project } from "./project.js";
import {
  organizeProject,
  projectOrganizationSchema,
  checkProjectOrganization,
} from "./projectOrganization.js";
import { StyleCatalog, catalogQuerySchema } from "../modules/placement/styleCatalog.js";
import {
  CompositionWorkspace,
  compositionSchema,
  stylePlanSchema,
} from "../modules/placement/compositions.js";
import { projectPreflight } from "./preflight.js";
import { projectToolkitAudit, toolkitAuditSchema } from "./toolkitAudit.js";
import { promises as fs } from "node:fs";
import {
  DecorPalette,
  decorMeasureSchema,
  decorPaletteSchema,
} from "../modules/placement/decorPalette.js";
import { DecorPrefabs, prefabSchema, assembleSchema } from "../modules/placement/decorPrefabs.js";
import { siteSchema, siteZone } from "../modules/placement/sitePlanner.js";
import {
  sceneSchema,
  designScene,
  protectSceneObjects,
} from "../modules/placement/scenePlanner.js";
import { scenePng, sceneSurfaceReview } from "../modules/placement/sceneReview.js";
import { decorFitSchema, planDecorGroup } from "../modules/placement/decorFit.js";
import { PlacementDocument } from "../modules/placement/document.js";
const result = (value: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(value) }],
});
export function registerAuthoringTools(
  server: McpServer,
  project: Project,
  enabled: { script: boolean; terrain: boolean },
) {
  server.registerTool(
    "project.history",
    {
      description:
        "List durable component revisions in this workspace. Use mode=draft to inspect the next Undo and Redo for unsaved text and binary groups in this MCP session. The revisionId identifies an entire group. Read-only.",
      inputSchema: z.union([
        z.object({ mode: z.literal("draft") }).strict(),
        z
          .object({
            mode: z.literal("saved").optional(),
            offset: z.number().int().nonnegative().default(0),
            limit: z.number().int().min(1).max(100).default(20),
          })
          .strict(),
      ]),
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      result(
        args.mode === "draft"
          ? await project.workspace.draftHistory.inspect()
          : await project.workspace.history.list(args.offset, args.limit),
      ),
  );
  for (const direction of ["undo", "redo"] as const) {
    server.registerTool(
      `project.${direction}`,
      {
        description: `${direction === "undo" ? "Undo" : "Redo"} one complete workspace revision from project.history. The default restores committed component bytes. Use mode=draft with the current draft revisionId to restore staged content without writing files. Open SC2 archives use the live document workflow.`,
        inputSchema: z
          .object({ revisionId: z.uuid(), mode: z.enum(["saved", "draft"]).optional() })
          .strict(),
      },
      async ({ revisionId, mode }) =>
        result(
          mode === "draft"
            ? await project.workspace.draftHistory.step(direction, revisionId)
            : await project.workspace.history.step(direction, revisionId),
        ),
    );
  }
  if (enabled.script) {
    server.registerTool(
      "project.toolkit.audit",
      {
        description:
          "Compare offline Galaxy and layout diagnostics, and inspect local Trigger, Data, Text and Mod metadata including staged sources. Optional exact ID/name/key queries. Literal link matches are advisory. No native execution or writes.",
        inputSchema: toolkitAuditSchema,
        annotations: { readOnlyHint: true },
      },
      async (request) => result(await projectToolkitAudit(project, request)),
    );
    server.registerTool(
      "project.organize",
      {
        description:
          "Organize a project by genre. Default target=gui creates native editor categories and preserves executable logic. Explicit target=galaxy retains legacy script scaffolding and its ownership manifest. Dry-run by default; save the complete draft group using modkit.save.",
        inputSchema: projectOrganizationSchema,
      },
      async (a) => result(await organizeProject(project.workspace, project.trigger, a)),
    );
    server.registerTool(
      "project.check",
      {
        description:
          "Check project organization and existing offline module preflight. Does not certify visuals or SC2 runtime.",
        inputSchema: z
          .object({ scope: z.enum(["organization", "all"]).default("organization") })
          .strict(),
      },
      async (a) => {
        const organization = await checkProjectOrganization(project.workspace),
          modules = a.scope === "all" ? await projectPreflight(project) : undefined;
        return result({
          valid: organization.status === "pass" && (!modules || modules.readyForEditorTest),
          organization,
          modules,
        });
      },
    );
  }
  if (enabled.terrain) {
    const catalog = new StyleCatalog(),
      compositions = new CompositionWorkspace(
        project.workspace,
        project.placement,
        project.browse,
        project.terrain,
        catalog,
      );
    const palette = new DecorPalette(project.browse, project.assets.measurements, catalog),
      prefabs = new DecorPrefabs(palette);
    const visual = async (work: () => Promise<{ pngFile?: string }>, includeImage: boolean) => {
      try {
        const value = await work();
        return {
          content: [
            ...result(value).content,
            ...(includeImage && value.pngFile
              ? [
                  {
                    type: "image" as const,
                    mimeType: "image/png",
                    data: (await fs.readFile(value.pngFile)).toString("base64"),
                  },
                ]
              : []),
          ],
        };
      } catch (e) {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({ error: e instanceof Error ? e.message : String(e) }),
            },
          ],
        };
      }
    };
    server.registerTool(
      "terrain.measure",
      {
        description:
          "Model passport: resolve exact target Actor -> Model -> CASC M3, scales, pivot/bottom, bind attachments and three geometry images. Defaults to placeable Doodads. representation=Actor also measures declared Unit/effect Actors without making them placeable Doodads. objectId still measures a placed doodad. Rest geometry does not certify animation, presentation, collision or a building footprint. Ambiguities return diagnostics.",
        inputSchema: decorMeasureSchema,
      },
      async (a) => visual(() => palette.measure(a), a.includeImage),
    );
    server.registerTool(
      "terrain.decor_group.plan",
      {
        description:
          "Plan a compact decor group on an existing map, especially loading bays, equipment groups and rooms beside traffic lanes. Survey the map and specify a worksite, reserved route strips with their full width, and slots with ordered Actor alternatives. Measures each exact M3 variation at placement scale and rotation. Rejects unmeasured assets, models that extend outside the site or over the route, unsuitable ground and intersecting group members. Use aimLight with a target point and a move allowance for spotlights; their native beam axes drive placement and rotation. Tries the next candidate for that slot. If any role lacks a fit, returns diagnostics and no plan. Use placement.apply (dryRun:false, stage:false) and map.export.",
        inputSchema: decorFitSchema,
      },
      async (input) =>
        result(await planDecorGroup(input, project.terrain, palette, project.placement)),
    );
    server.registerTool(
      "terrain.palette_preview",
      {
        description:
          "Visual page of the EXISTING terrain.catalog tileset palette. 1–12 doodads at shared scale, ruler, grid, dimensions and optional raw Marine comparison. Exact target IDs, missing assets and variations reported; geometry only. PNG image block by default, includeImage=false for compact metadata.",
        inputSchema: decorPaletteSchema,
      },
      async (a) => visual(() => palette.palette(a), a.includeImage),
    );
    server.registerTool(
      "terrain.scene.plan",
      {
        description:
          "Plan an outpost or woodland with reserved routes and measured scenery. Optional protectObjects binds exclusion circles to current instance IDs in Objects. Heights are preserved by default. Optional topology uses the existing cliff/ramp writer. preview=false skips the schematic PNG. Returns a guarded Terrain plan for apply/save, sampling diagnostics and native review viewpoints.",
        inputSchema: sceneSchema,
      },
      async (args) =>
        result(
          await project.workspace.withReadSet(() =>
            project.browse.withSnapshot(async () => {
              const source = args.protectObjects
                ? await project.workspace.readRaw("Objects")
                : undefined;
              const sceneArgs = args.protectObjects
                ? protectSceneObjects(
                    args,
                    source?.text ? new PlacementDocument(source.text) : PlacementDocument.create(),
                  )
                : args;
              const design = await designScene(
                  sceneArgs,
                  prefabs,
                  args.topology ? undefined : await project.terrain.surface(),
                ),
                plan = await project.terrain.ownedLandscape(design.intent),
                ground = sceneSurfaceReview(design, await project.terrain.state("", plan.id)),
                image = args.preview
                  ? await project.assets.measurements.writeDerived(
                      {
                        scene: "composition-v1",
                        args,
                        boxes: design.boxes,
                        routes: design.routes,
                        plaza: design.plaza,
                      },
                      "png",
                      () => scenePng(design),
                    )
                  : undefined;
              return {
                ...plan,
                ...(image ? { pngFile: image.file } : {}),
                scene: {
                  profile: args.profile,
                  zone: args.zone,
                  metrics: design.metrics,
                  groups: design.groups,
                  routes: design.routes,
                  plaza: design.plaza,
                  selection: design.selection,
                  surface: ground,
                  review: design.review,
                  performance: {
                    ...design.performance,
                    schematicCacheHit: image?.cacheHit ?? null,
                  },
                },
              };
            }),
          ),
        ),
    );
    server.registerTool(
      "terrain.site.plan",
      {
        description:
          "Plan a finished checkpoint or forest_clearing using measured asymmetric anchors, secondary groups, a reserved road and coordinated floor/accent textures. Scalar slots and textures replace member JSON. Extends the existing owned landscape transaction: terrain + Objects + ownership; manual changes and stale sources reject, height is preserved. Returns the usual terrain plan ID for apply/save and geometry previews. Native appearance, pathing and balance remain separate checks.",
        inputSchema: siteSchema,
      },
      async (args) =>
        result(
          await project.workspace.withReadSet(() =>
            project.browse.withSnapshot(async () => {
              const prefab = await prefabs.plan(
                prefabSchema.parse(
                  Object.fromEntries(
                    Object.entries(args).filter(([key]) => key in prefabSchema.shape),
                  ),
                ),
              );
              const zone = siteZone(args, prefab),
                plan = await project.terrain.ownedLandscape({ zones: [zone] });
              return {
                ...plan,
                site: {
                  zone: args.zone,
                  recipe: args.recipe,
                  purpose: zone.purpose,
                  memberCount: prefab.members.length,
                  reservedWorld: prefab.reservedWorld,
                  baseTexture: args.baseTexture,
                  pathTexture: args.pathTexture,
                  accentTexture: args.accentTexture,
                  slots: prefab.slots,
                  pngFile: prefab.pngFile,
                  topPngFile: prefab.topPngFile,
                  visualAcceptance: "not_checked",
                },
              };
            }),
          ),
        ),
    );
    server.registerTool(
      "terrain.prefab",
      {
        description:
          "Preview a measured base_entrance, service_yard, landing_pad, forest_edge, woodland_cluster, supply_cluster, checkpoint or forest_clearing. Asymmetric groups reserve an open corridor. Optional fence/light/prop/secondaryProp/tree IDs override target-verified candidates. Returns top/isometric PNGs, reserved corridor, geometric fence joins and composeArgs. terrain.site.plan combines supported finished sites with owned materials/road. No map writes.",
        inputSchema: prefabSchema,
      },
      async (a) => visual(() => prefabs.plan(a), a.includeImage),
    );
    server.registerTool(
      "terrain.assemble",
      {
        description:
          "Reconcile a named measured prefab through the normal terrain.compose transaction. Scalar recipe/anchor/clearance/slot arguments replace member JSON. Geometry keeps the reserved path clear; target terrain/water/slope, stale sources and owned IDs are checked. Dry-run by default; save returned saveFile. Engine pathing and materials still need SC2 review.",
        inputSchema: assembleSchema,
      },
      async (a) =>
        visual(
          () =>
            project.workspace.withReadSet(() =>
              project.browse.withSnapshot(async () => {
                const plan = await prefabs.plan(
                    prefabSchema.parse(
                      Object.fromEntries(
                        Object.entries(a).filter(([k]) => k in prefabSchema.shape),
                      ),
                    ),
                  ),
                  placed = await compositions.compose({
                    ...plan.composeArgs,
                    zone: a.zone,
                    maxSlope: a.maxSlope,
                    directory: a.directory,
                    dryRun: a.dryRun,
                    stage: a.stage,
                  });
                return {
                  ...placed,
                  pngFile: plan.pngFile,
                  topPngFile: plan.topPngFile,
                  reservedLocal: plan.reservedLocal,
                  reservedWorld: plan.reservedWorld,
                  prefab: a.recipe,
                  clearance: a.clearance,
                };
              }),
            ),
          a.includeImage,
        ),
    );
    server.registerTool(
      "terrain.catalog",
      {
        description:
          "Bounded lookup by tileset and section, or section=missions and optional mission ID. Includes observed Actor counts and composition guidance. Source observations and density hints are not target-map validation.",
        inputSchema: catalogQuerySchema,
        annotations: { readOnlyHint: true },
      },
      async (a) => result(await catalog.query(a)),
    );
    server.registerTool(
      "terrain.style",
      {
        description:
          "Inspect one style and bounded target-checked Actor shortlist. Optional condition excludes source-name wreckage hints for operational/abandoned defaults and includes curated utility roles; hints do not certify engine state. Returns composition guidance and review criteria. Read-only.",
        inputSchema: stylePlanSchema,
        annotations: { readOnlyHint: true },
      },
      async (a) => result(await compositions.style(a)),
    );
    server.registerTool(
      "terrain.compose",
      {
        description:
          "Plan or reconcile a named terrain composition. Forest/natural recipes use verified Actor scatter with terrain and reserved-path constraints. Constructed/ruin recipes require measured explicit anchor-relative members. Seed and owned object fingerprints prevent duplicates and overwriting manual edits. Dry-run by default; save complete group using returned saveFile.",
        inputSchema: compositionSchema,
      },
      async (a) => result(await compositions.compose(a)),
    );
  }
}
