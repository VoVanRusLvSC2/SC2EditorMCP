import { terrainTextureBrushSchema } from "../terrain/schemas.js";
import { missionArchitectureSchema } from "./missionArchitectureInputs.js";
import { campaignCatalog } from "./campaignCatalog.js";
import { studiesInput } from "./campaignStudiesInputs.js";
import { inspectionArea } from "./inspectArea.js";
import { defenseBrief } from "./defenseLayoutInputs.js";
import { referenceSchemeInput } from "./referenceScheme.js";
import { architectureBrief, tacticalSchemeInput, tacticalStyle } from "./tacticalSchemeInputs.js";
import { triggerSchemeInput } from "./triggerSchemeWorkspaceInputs.js";
import { comparePlansInput } from "./comparePlansInputs.js";
import { campaignCriticInput, campaignRefinementInput } from "./campaignCriticInputs.js";
import { archiveSurveyInput } from "./archiveSurveyInputs.js";
import { materialCatalog, materialQuery } from "../terrain/materialSemantics.js";
import { marsaraArtInput, planMarsaraArt } from "./marsaraArt.js";
import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import type { ProjectTestWorkspace } from "../testing/workspace.js";
import { intentSeed, worldIntent } from "./intentInputs.js";
import { worldPlanInput, worldSize, worldSpec,zoneSpec,courtFinish } from "./planInputs.js";
import { campaignDesign } from "./campaignDesignInputs.js";
import type { WorldWorkspace } from "./workspace.js";
import type { TerrainWorkspace } from "../terrain/workspace.js";
import { currentRouteSchema } from "./currentRouteInputs.js";
import { currentOutpostMissionSchema, planCurrentOutpostMission } from "./currentOutpostMission.js";
import type { TriggerWorkspace } from "../trigger/workspace.js";

const plugin = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/)
  .optional();
const packFile = z.string().min(1).max(512).optional();
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const planning = z.object({
  throughLevel:z.union([z.literal(1),z.literal(2),z.literal(3)]).default(3),
  scope:z.enum(["full","landscape","layout"]).optional(),
  views:z.boolean().optional(),
}).strict().optional();
async function response(task: Promise<unknown>) {
  try {
    return { content: [{ type: "text" as const, text: JSON.stringify(await task) }] };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { isError: true, content: [{ type: "text" as const, text: JSON.stringify({ error: message }) }] };
  }
}
export function registerWorldTools(
  server: McpServer,
  loadWorld: () => Promise<WorldWorkspace>,
  tests: () => ProjectTestWorkspace,
  terrain: () => TerrainWorkspace,
  triggers: () => TriggerWorkspace,
) {
  const withWorld = (run: (world: WorldWorkspace) => Promise<unknown>) => response(loadWorld().then(run));
  async function planned<T extends {planId:string}>(world:WorldWorkspace, task:Promise<T>, options:z.output<typeof planning>,signal?:AbortSignal){
    const result=await task;
    if(!options)return result;
    return {...result,...await world.advance(result.planId,options,signal)};
  }
  server.registerTool("world.materials", {
    description:"Query a tileset's surface roles, intended uses and evidence. Set landscapeScene.surfaces by semantic role or use an explicit materials ID on a zone.",
    inputSchema:materialQuery,
  }, a => response(materialCatalog(a)));
  server.registerTool("world.study_campaign", {
    description: "Set catalog to wol_main, hots_main, lotv_main or nova_main to list revision-pinned sources and optionally verify studies against local archives. Otherwise measure campaign scale, encounters, terrain, materials and density. Compare a second survey for coverage and reliefAdjustments (cell changes per tier inside the playable area and around its perimeter). Returns planning data.",
    inputSchema: z.object({catalog:campaignCatalog.optional(),studies:studiesInput.optional(),referenceSurvey:z.string().min(1).max(512).optional(),candidateSurvey:z.string().min(1).max(512).optional(),
      targetSize:z.tuple([worldSize, worldSize]).optional()}).strict().refine(a=>a.catalog?
        !a.referenceSurvey&&!a.candidateSurvey&&!a.targetSize:!!a.referenceSurvey&&!a.studies,"Choose catalog or referenceSurvey"),
  }, a => withWorld(world => a.catalog?world.studySources(a.studies??[],a.catalog):world.studyCampaign(a.referenceSurvey!, a.candidateSurvey, a.targetSize)));
  server.registerTool("world.compare_plans", {
    description: "Compare an archived reference and its architecture survey against either an archived map or a saved world plan and its world.skeleton survey. Compares normalized cliff, relief, land and water masks across eight orientations. Renders a mission overview, district layout, material pairs and force concentrations, a technical atlas, spatial trigger bindings and a portable HTML and JSON report. Reference is always left. Reviewed events and an actorPath with ordered event IDs are optional.",
    inputSchema: comparePlansInput,
  }, a => withWorld(world => world.comparePlans(a)));
  server.registerTool("world.critic", {
    description: "Review a saved campaign build against pinned native captures and an eight-axis art critique. Optional terrainOverviewId verifies a paired north-up 88-90 degree viewport against both packed height grids and four image borders for route and edge review. Filtered export remains separate. Creates a portable key-zone sheet with matched viewports and local findings. With release=true, copy a deliverable only after technical checks, all key zones and the eight art axes pass.",
    inputSchema: campaignCriticInput,
  }, a => withWorld(world => world.critic(a)));
  server.registerTool("world.critic_refine", {
    description: "Rebuild a revised campaign plan against a verified critic review. Supply candidatePlanId or autoComposition=true for low-detail scenes (preferDressing=true skips ground trials, previousSurface supplies a paired review to recheck a prior material trial before rebuilding, previousDressing accepts up to three paired accent trials) or autoLighting=true with review.gameReport for a bounded focal light repair. Preserves seed, map extent, campaign objectives and required encounters. Returns a draft for a new native review.",
    inputSchema: campaignRefinementInput,
  }, (a, context) => withWorld(world => world.refineCampaign(a, context.mcpReq.signal)));
  server.registerTool("world.survey_archive", {
    description: "Read a saved SC2 map into the same tactical survey used for generated maps. Retain the archive hash and evidence for terrain, masks and placements. Optional annotations interpret gameplay without changing the map.",
    inputSchema: archiveSurveyInput,
  }, a => withWorld(world => world.surveyArchive(a)));
  server.registerTool("world.route_current", {
    description: "Plan a seeded road on the current map, optionally with a native plateau, ramp and named defenders. Uses playable bounds, active palette and specified existing-object clearances. Returns one owned Terrain plan. Replanning the same zone can move the road, terrain and defenders together. Available inside live.refresh.call.",
    inputSchema: currentRouteSchema,
  }, (a) => response(import("./currentRoute.js").then(({planCurrentRoute}) => planCurrentRoute(terrain(), a))));
  server.registerTool("world.outpost_mission", {
    description: "Plan editable GUI for a saved outpost. Binds the existing player 1 scout and owned player 15 guard, then uses the mission recipe for capture, counterattack and victory. The wave follows the guard position read during initialization. Requires a unique trigger prefix, the exact zone request hash and a wave spawn. Apply the GUI plan and generate or adopt the runtime before publication.",
    inputSchema: currentOutpostMissionSchema,
  }, (a) => response(planCurrentOutpostMission(terrain(), triggers(), a)));
  server.registerTool(
    "world.reference_scheme",
    {
      description: "Make a full-resolution monochrome map study from a verified full-map SC2 Editor PNG. Validates the receipt and image hash. Writes a detailed PNG and JSON with source provenance and optional reviewed zone labels.",
      inputSchema: referenceSchemeInput,
    },
    (a) => withWorld(world => world.referenceScheme(a)),
  );
  server.registerTool(
    "world.tactical_scheme",
    {
      description: "Render a top-down briefing from a version-1 terrain survey JSON. Architecture style groups outputs into a concept, a 25-cell zone layout and a technical atlas with 5-cell blocks, measured routes, placements, slopes and water. Returns images, an interactive viewer and a source hash receipt.",
      inputSchema: tacticalSchemeInput,
    },
    (a) => withWorld(world => world.tacticalScheme(a)),
  );
  server.registerTool(
    "world.trigger_scheme",
    {
      description: "Draw points, regions and cameras together on one map from an SC2Map archive. A separate map shows their use by events. A matching survey can supply the terrain backdrop. Indexes literal references and source lines. Optional reviewed events add causal scene labels. Returns PNG sheets, a searchable scene catalog and JSON.",
      inputSchema: triggerSchemeInput,
    },
    (a) => withWorld(world => world.triggerScheme(a)),
  );
  server.registerTool(
    "world.skeleton",
    {
      description: "Draw the tactical skeleton of an immutable world plan before building its SC2Map. Use style=architecture for the overview, five-cell grid, terrain survey and the mission concept from spec.architecture. A brief adds narrative annotations. Pass planning.throughLevel to advance a staged plan, or cell={x,y} to inspect frozen level 3 data. addLights creates an immutable lighting revision without moving existing objects. Use campaignFill for a map-wide exposure trial on a supported campaign. Use paint for an isolated atlas revision with texture blend brushes. markCourt adds supported safety, freight or landing decals around an existing engineered court. addGroups fits measured decor groups in named zones while preserving prior placements and all terrain.",
      inputSchema: z.object({
        planId:hash,style:tacticalStyle.optional(),brief:architectureBrief.optional(),planning,
        addLights:missionArchitectureSchema.shape.localLights,
        campaignFill:z.object({exposure:z.number().min(1).max(1.8),ambientGain:z.number().min(1.05).max(1.35).optional()}).strict().optional(),
        markCourt:z.object({zone:zoneSpec.shape.id,style:courtFinish}).strict().optional(),
        addGroups:z.array(zoneSpec.shape.decorGroups.unwrap().element.extend({zone:zoneSpec.shape.id})).min(1).max(16).optional(),
        paint:z.array(terrainTextureBrushSchema.omit({directory:true})).min(1).max(32).optional(),
        cell:z.object({x:z.number().int().nonnegative(),y:z.number().int().nonnegative()}).strict().optional()
      }).strict().refine(a=>[a.planning,a.cell,a.addLights,a.paint,a.markCourt,a.addGroups,a.campaignFill,a.style||a.brief].filter(Boolean).length<=1,
        "Choose a drawing, a planning level, a cell, lighting, court markings, decor groups or surface paint")
        .refine(input=>!input.brief||input.style==="architecture","Brief requires architecture style"),
    },
    (a,c)=>withWorld(world=>{
      const signal=c?.mcpReq?.signal;
      if(a.campaignFill)return world.reviseComposition(a.planId,a.campaignFill,signal);
      if(a.markCourt)return world.reviseComposition(a.planId,a.markCourt,signal);
      if(a.addGroups)return world.reviseComposition(a.planId,a.addGroups,signal);
      if(a.addLights)return world.reviseAtlas(a.planId,{lights:a.addLights},signal);
      if(a.paint)return world.reviseAtlas(a.planId,{paint:a.paint},signal);
      if(a.cell)return world.cell(a.planId,a.cell);
      if(a.planning)return world.advance(a.planId,a.planning,signal);
      return world.skeleton(a.planId,a.style,a.brief);
    }),
  );
  server.registerTool("world.defense_layout", {
    description: "Fit raised faction bases, two Terran ramps, mineral fans and attached canyon spurs to an existing terrain skeleton. Returns ordered native cliff and ramp operations, resource positions and routed lanes. Does not edit the source.",
    inputSchema:z.object({directory:z.string().max(512).default(""),brief:defenseBrief}).strict(),
  }, a=>withWorld(world => world.defenseLayout(a.directory,a.brief)));
  server.registerTool(
    "world.marsara_art_plan",
    {
      description: "Plan shared Mar Sara campaign art for authored routes and sites. Produces weathered road texture strokes, irregular two-cell cliff rows, and role-based dressing candidates for the terrain and placement tools. Does not edit the map.",
      inputSchema: marsaraArtInput,
    },
    (a) => response(Promise.resolve().then(() => planMarsaraArt(a))),
  );
  server.registerTool(
    "world.plan",
    {
      description:
        "Plan a seeded world with zones and reserved connections. Define the gameplay idea, spatial layout and major relief before assigning decoration. Use landscapeScene for purpose, visible traces, material roles and linked decor in mission and arcade zones. Missions support unpainted passages, road markings, Tarsonis railways, sculpted shores, facilities with perimeters, gates and terraces, and decor budgets from measured references. For an original three-line Tarsonis mission from scratch, supply spec {generator: rail-interception, name, seed, width, height}. Anchors run west to east and south to north.",
      inputSchema: z.object({ spec: worldPlanInput, packFile, plugin, planning }).strict(),
    },
    (a,c) => withWorld(world => planned(world,world.plan(a.spec, a.packFile, a.plugin),a.planning,c?.mcpReq?.signal)),
  );
  server.registerTool(
    "world.port_concept",
    {
      description: "Assemble a Port Zion concept and an editable 5×5 cell sheet from the terrain, rooms and routes in a Port Zion world spec. Compound keeps three staffed bases and treats the other sites as industrial scenery. Materialize the cell sheet into the world plan and return the normal planId for world.skeleton and world.build.",
      inputSchema: z.object({ spec: worldSpec, profile: z.enum(["compound", "distributed"]).default("compound") }).strict(),
    },
    (a) => withWorld(world => world.portConcept(a.spec, a.profile)),
  );
  server.registerTool("world.plan_campaign", {
    description: "Plan an original scripted campaign mission from one design. Optional design.compositionSearch fits main campaign scene relationships from its catalog (default wol_main) and tries alternative layouts before decoration. Select composition for the decision report. Ordered beats reserve the player's actual route, local courts, guards, surfaces and sightlines before decoration. Opens no map. Returns a compact preflight and three levels of drawings by default. Optional planning={} freezes all three levels before build. Stop at throughLevel 1 or 2 and continue via world.skeleton. Pass the level 3 planId to world.build with the matching scope.",
    inputSchema:z.object({ design:campaignDesign.optional(),file:z.string().min(1).max(512).optional(),
      seed:intentSeed,planning,views:z.boolean().default(true),referenceSurvey:z.string().min(1).max(512).optional() }).strict().refine(a=>!!a.design !== !!a.file, "Supply one design or project-relative JSON file"),
  }, (a,c)=>withWorld(world => a.planning?world.planCampaignStages(a.design??a.file!,a.seed,a.referenceSurvey,{...a.planning,views:a.planning.views??a.views},c?.mcpReq?.signal):world.planCampaign(a.design??a.file!,a.seed,a.views,a.referenceSurvey)));
  server.registerTool(
    "world.plan_intent",
    {
      description:
        "Generate a seeded SC2 layout from a brief with sectors, biomes, links and room roles. Start with the gameplay idea and fit the architecture, main landforms and access together. Use landscapeScene to bind purpose and visible traces to material roles and decorGroups in the fitted spaces. Optional layoutVariants change the sectors, links or pools selected by the seed. Missions accept sector basins, Tarsonis railways, base and farm roles, decor densities, linked decor, shared natural palettes and unpainted passages. Use mirrored zones and links for ladder.",
      inputSchema: z.object({ intent: worldIntent, seed: intentSeed, packFile, plugin, planning }).strict(),
    },
    (a,c) => withWorld(world => planned(world,world.planIntent(a.intent, a.seed, a.packFile, a.plugin),a.planning,c?.mcpReq?.signal)),
  );
  server.registerTool(
    "world.build",
    {
      description:
        "Build a packed candidate from the exact resolved world plan. scope=landscape writes scenery. scope=layout also writes the forces fitted by the architecture planner and player start locations. Both scopes omit trigger scripts. An architecture brief validates required movement profiles. Use minimap=native for original Editor minimap pixels.",
      inputSchema: z.object({ planId: hash, minimap: z.enum(["terrain", "native"]).default("terrain"),
        scope: z.enum(["full", "landscape", "layout"]).default("full") }).strict(),
    },
    (a, context) => withWorld(world => world.build(a.planId, a.minimap, context.mcpReq.signal, a.scope)),
  );
  server.registerTool(
    "world.replay_archive",
    {
      description:
        "Resolve a previously generated SC2Map by its saved workspace receipt, rerun its world plan, and compare packed terrain, ramps, textures and doodads. Returns a new archive and leaves the source unchanged.",
      inputSchema: z.object({ archive: z.string().min(1).max(512) }).strict(),
    },
    (a, context) => withWorld(world => world.replayArchive(a.archive, context.mcpReq.signal)),
  );
  server.registerTool(
    "world.rebuild",
    {
      description:
        "Reconcile a manually edited mission archive with a regenerated mission. Pin both generator revisions and the edited archive hash. Disjoint edits survive, overlapping edits report a conflict. Writes a new archive.",
      inputSchema: z
        .object({
          basePlanId: hash,
          baseRevision: hash,
          planId: hash,
          generatedRevision: hash,
          editedArchive: z.string().min(1),
          editedSha256: hash,
        })
        .strict(),
    },
    (a) => withWorld(world => world.rebuild(a)),
  );
  registerWorldVerification(server,loadWorld,tests);
}

function registerWorldVerification(server:McpServer,loadWorld:()=>Promise<WorldWorkspace>, tests:()=>ProjectTestWorkspace) {
  server.registerTool(
    "world.verify",
    {
      description:
        "Check the archive hash. With inspectArea, read the primary role and overlapping intent memberships per cell, plus local vertices and objects. Optionally plan or run original Editor and ground-route tests on that revision. Use cameraReview with game to isolate initial zone views from route probes and combat. Poll project.test.status/report for native results.",
      inputSchema: z
        .object({
          planId: hash,
          revision: hash,
          inspectArea:inspectionArea.optional(),
          sightlines:z.boolean().optional(),
          editor: z.boolean().default(false),
          game: z.boolean().default(false),
          cameraReview: z.boolean().optional(),
          run: z.boolean().default(false),
          court: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/).optional(),
          probeOwner: z.number().int().min(1).max(15).default(1),
          gameBuild: z.string().min(1).max(80).optional(),
          gameRenderer: z.enum(["auto", "legacy", "vulkan"]).default("auto"),
        })
        .strict().refine(input=>!input.cameraReview || (input.game && !input.court),"Camera review requires game without a court probe")
        .refine(input => !input.court || input.game, "Court selection requires a game suite"),
    },
    (a) =>
      response(
        (async () => {
          const world = await loadWorld();
          const receipt = await world.verify(a.planId, a.revision,a.inspectArea,a.sightlines);
          if (!a.editor && !a.game) return receipt;
          const layout = await world.layout(a.planId);
          const court = a.court && layout.architecture?.courts?.find(court => court.id === a.court);
          if (a.court && !court) throw Error("WORLD_TEST_UNKNOWN_COURT: " + a.court);
          const courtPoints = Object.fromEntries((court ? court.approaches : []).flatMap(({ points }, i) =>
            points.map((point, j) => ["court" + i + "point" + j, point])));
          const approachChecks = (court ? court.approaches : []).flatMap(({ profiles, points, width }, i) =>
            points.slice(1).flatMap((point, j) => {
              const from = points[j];
              const dx = point.x - from.x, dy = point.y - from.y, length = Math.hypot(dx, dy);
              return profiles.map(profile => ({
                profile, id: "court" + i + "leg" + j + profile,
                from: "court" + i + "point" + j, to: "court" + i + "point" + (j + 1),
                mobility: "ground" as const, type: profile === "vehicle" ? "SiegeTank" : "Marine",
                owner: a.probeOwner, timeout: 60, maxDeviation: width / 2,
                offsets: [-1, 0, 1].map(offset => ({ x: dx * offset / length, y: dy * offset / length })),
              }));
            }));
          const courtRoutes = approachChecks.filter(row => row.profile !== "column")
            .map(({ profile: _profile, offsets: _offsets, ...row }) => row);
          const formations = approachChecks.filter(row => row.profile === "column").map(({ profile: _profile, ...row }) => row);
          const { workplaceProbes } = await import("./workplaceAccess.js");
          const operator = workplaceProbes(court?[court]:layout.architecture?.courts??[],receipt.verifiedWorkplaces,
            a.probeOwner, court?Object.keys(courtPoints):layout.zones.map(z=>z.id));
          if (a.game && !a.cameraReview && ((court?courtRoutes.length:layout.routes.length)+operator.routes.length>16 || formations.length>8))
            throw Error("WORLD_TEST_ROUTE_LIMIT: use project.test.plan to select up to 16 routes");
          const probe = a.game && receipt.scope === "layout" ?
            await world.prepareLayoutProbe(receipt.archive, a.revision) : undefined;
          const suite = await tests().plan({
            version: 1,
            map: probe?.archive ?? receipt.archive,
            label: "World " + receipt.mode,
            ...(a.gameBuild && { expectedGameBuild: a.gameBuild }),
            ...(a.editor ? { editor: { checks: ["load", "compile", "save_reopen"] } } : {}),
            ...(a.game
              ? {
                  game: {
                    renderBackend: a.gameRenderer,
                    ...(a.cameraReview?{}:{
                    points: { ...(court ? courtPoints : Object.fromEntries(layout.zones.map((z) => [z.id, z.center]))), ...operator.points },
                    routes: [...(court ? courtRoutes : layout.routes.map((r, i) => ({
                      id: "route" + i,
                      from: r.from,
                      to: r.to,
                      mobility: "ground" as const,
                      type: "Marine",
                      owner: a.probeOwner,
                      timeout: 60,
                    }))),...operator.routes],
                    ...(court && { formations }),
                    }),
                    views: court ? [] : layout.zones.slice(0, 8).map((z, i) => ({
                      id: "zone" + i,
                      camera: { ...z.center, pitch: 55, yaw: 0, distance: 28 },
                    })),
                  },
                }
              : {}),
          });
          if (suite.sourceSha256 !== (probe?.revision ?? a.revision)) throw Error("WORLD_REVISION_CHANGED");
          const job = a.run && suite.ready ? await tests().run(suite.planId) : undefined;
          return { receipt, ...(probe && { probe }), suite, job };
        })(),
      ),
  );
}
