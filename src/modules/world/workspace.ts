import {verifyHoldMission} from "./holdMission.js";
import {holdFloor} from "./holdBoundary.js";
import {CourtMarkingConflict,dropCourtTrial} from "./courtMarkings.js";
import {ReplanAccents,type RetryAccent} from "./accentTrials.js";
import { readFrontage } from "./sceneFrontage.js";
import { readWorkplaces } from "./workplaceAccess.js";
import {sceneVisibility,sightAssets,warmSightAssets} from "./sceneVisibility.js";
import {inspectRepairScope} from "./repairScope.js";
import {inspectArea} from "./inspectArea.js";
import {materialSeams} from "./materialSeams.js";
import {placeCampaignMarkers,verifyCampaignMarkers} from "./campaignMarkers.js";
import { renderReferenceScheme, type ReferenceSchemeInput } from "./referenceScheme.js";
import { parseTacticalSurvey, renderTacticalScheme, renderTacticalSurvey, type ArchitectureBrief, type TacticalSchemeInput, type TacticalStyle } from "./tacticalScheme.js";
import { readCampaignSurvey, studyCampaign } from "./campaignProfile.js";
import { planEquipment } from "./equipmentPlan.js";
import { escortWaypoints } from "./stages.js";
import { edgeStations } from "./edgeDressing.js";
import { campaignPool, campaignPoolShape } from "./campaignPools.js";
import { facilitySides, partitionSpans } from "./facility.js";
import { architecturePlacements, architectureStoryLayers, architectureTerrainObjects, compiledArchitectureSurvey, sampleArchitectureCliffs, sampleArchitectureSurface, sampleArchitectureWater } from "./architectureSurface.js";
import { placeArchitectureForces } from "./architectureForces.js";
import { auditBaseScale } from "./baseScale.js";
import { surveyWorldArchive, archiveSurveyInput } from "./archiveSurvey.js";
import { protectCourtFloors, reserveCourtApproaches, resolveOperationalCourts, type CourtFloor } from "./operationalCourts.js";
import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";
import { promises as fs } from "node:fs";
import path from "node:path";
import { Workspace } from "../../core/workspace.js";
import { implicitSc2CatalogFiles } from "../../core/sc2BuiltinDependencies.js";
import type { DependencyResolution } from "../document/dependencies.js";
import { componentListWithGameData, gameDataIndexWithCatalog } from "../data/catalogRegistration.js";
import type { MissionBuildProviders } from "../mission/buildMap.js";
import { prepareMissionCatalog } from "../mission/appearance.js";
import { ModelMeasurements } from "../assets/measurement.js";
import { PlacementDocument, componentListWithObjects } from "../placement/document.js";
import type { Point2 } from "../terrain/types.js";
import { SettingsWorkspace } from "../settings/workspace.js";
import type { SettingsOperation } from "../settings/schemas.js";
import { TriggerWorkspace } from "../trigger/workspace.js";
import { applyOperations, parseState } from "../terrain/operations.js";
import { pathingFiles } from "../terrain/paintedCellMasks.js";
import { compileWorldIntent, type WorldIntent } from "./intent.js";
import { resolveSharedPalette, sharedTerrainCatalog, worldTerrainSets } from "./palettes.js";
import { insidePlayableBounds, planWorld, resolveWorldSpec, routeEdgeDistance, worldDependencies, type WorldSpec } from "./plan.js";
import { campaignLandscapeEnabled, loadCampaignLandscape } from "./missionLandscape.js";
import { compileWorldSurface } from "./surface.js";
import { railClearWidth, railDistance } from "./railways.js";
import { interchangeActor, railInterchangeScene } from "./railInterchanges.js";
import { verifyRailDistrict } from "./railDistrictVerification.js";
import { interceptionAccess } from "./interceptionAccess.js";
import { railTrafficTriggers } from "./railTraffic.js";
import { fitNeutralRailStation } from "./railDistrictScenes.js";
import { freightPlanClearance } from "./freightArchitecture.js";
import { freightBlockClearance } from "./freightBlocks.js";
import { plannedWorkYards } from "./workYards.js";
import { verifyWorkYardArchive } from "./workYardVerification.js";
import { tarsonisForwardPosts, tarsonisRailTerminals } from "./tarsonisDressing.js";
import { farmBed } from "./agriaPlanting.js";
import { traceFacilityFloorJoints } from "./floorJoints.js";
import { worldDecor } from "./decor.js";
import { fitJungleSites, jungleSiteUnits } from "./jungleSites.js";
import { templeWallBlocks } from "./jungleTempleComplex.js";
import { selectDecorCoverage, type DecorCoverage } from "./decorCoverage.js";
import { loadRoomRecipes } from "./roomDressing.js";
import {documentInfo} from "../document/codecs/metadata.js";
import {spillRepair} from "./sceneSpill.js";
import {fitSceneMarkers,type MarkerSize} from "./frameMarker.js";
import { DecorPalette } from "../placement/decorPalette.js";
import { TerrainWorkspace } from "../terrain/workspace.js";
import {
  structureLayout,
  riverDepth,
  type Structures,
  worldPathing,
  structureObjects,
  gateRequests,
  waterOperations,
} from "./structures.js";
import { loadMissionPlugin } from "./plugin.js";
import { compareWorldArchives } from "./archiveReplay.js";
import { mergeWorldComponents } from "./rebuild.js";
import { defineMissionPack, type MissionPack } from "../../mission-sdk.js";
import { addonPad, assertSavedAddon, planDefenseLayout, type defenseBrief } from "./defenseLayout.js";
import type * as z from "zod/v4";
import { MapInfoDocument } from "../map/mapInfo.js";
import { portDistrictLights, regionalDepthFog, regionalLighting } from "./regionalLighting.js";
import { placePortGarrisons } from "./portGarrisons.js";
import { portMiningLanes } from "./portOutposts.js";
import { inspectGameComposition,exhaustedSurface,exhaustedAccents,lightRepair,compositionRepair,reduceAccents,accentOptions,verticalPalette,verticalTrials } from "./gameComposition.js";
import {sceneAudit,savedRoster} from "./sceneAudit.js";
import { requiredViews } from "./sceneReview.js";
import {seedFor} from "./plan.js";
import {editableRelief} from "./editableRelief.js";
import {layoutProfile,compareLayouts} from "./layoutSimilarity.js";
import { studySources } from "./campaignStudies.js";
import { campaignCandidates, planningDeadline } from "./campaignSearch.js";
import { CoverageCache,textureCoverage,coveragePlacements } from "./worldCoverage.js";
import { assertMissionCirculation, assertOperationalCourts, auditMissionArchitecture } from "./missionArchitectureAudit.js";
import { architectureCameraReview, architectureViewFiles } from "./missionArchitectureViews.js";
import { emptyMapBootstrap } from "../document/manifest.js";
import { comparePlansInput, compareWorldPlans } from "./comparePlans.js";
import { assertCampaignRefinement, campaignCriticInput, campaignRefinementInput, reviewCampaignBuild } from "./campaignCritic.js";
import { fieldArchiveEvidence, renderMissionFieldSheet, type FieldSheetInput } from "./missionFieldSheet.js";
import { missionFieldChecklist } from "./missionFieldChecklist.js";
import { landscapeBrief, resolveLandscapeZones, landscapeStories } from "./landscapeSemantics.js";
import { renderTriggerScheme, triggerSchemeInput } from "./triggerSchemeWorkspace.js";
import { designPortCells } from "./portCells.js";
import { portSurfaceWorkBlocks } from "./portSurfaceWorks.js";
import { resolvePortFinishing } from "./portFinishing.js";
import { portSceneryBlockers } from "./portLandscape.js";
import { LightingCatalog } from "../terrain/lighting.js";
import type { NativeMinimapWorkspace } from "../map/nativeMinimap.js";
import { worldTerrainMinimap } from "./minimap.js";
import { HeightMap, TerrainDescriptor } from "../terrain/document.js";
import { regionalBaseProps } from "./regionalBases.js";
import { redstoneWaysideAisles } from "./redstoneWaysides.js";
import { roadsideAisles } from "./roadside.js";
import { planCanyonLava } from "./redstoneLava.js";
import { placeRegionalBaseScenes } from "./regionalBaseScenes.js";
import { paintRegionalBaseYards, paintRegionalRouteYard, placeRegionalYardMarkings } from "./regionalYards.js";
import { freightDispatchMission, assignMinerals, campaignSiteObjective, miningInitialization, rescueMission, stageTriggers, templeAssaultTriggers, worldTriggers, type TempleAssaultBinding } from "./gameplay.js";

import { describeBaseCliffs } from "./baseCliffs.js";
import { campaignDesign, compileCampaignDesign, type CampaignDesign } from "./campaignDesign.js";

const digest = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");
const generatorVersion = 200;
const previousVersionFor = (spec: WorldSpec) => spec.architecture?.eastPerimeter ||
  spec.architecture?.forceGroups?.some(group => group.resourceLine) ? 211 :
  spec.architecture?.baseCliffs ? 210 :
  spec.architecture?.localLights ? 209 :
  spec.architecture?.playerColors ? 208 :
  spec.zones.some(zone => zone.facility?.terraces?.some(t => t.cornerCut)) ? 207 :
  spec.architecture?.courts ? 206 :
  spec.architecture?.firstLook?.stops.some(stop => stop.scaleTarget) ? 204 :
  spec.siteContours ? 203 : spec.architecture ? 202 : generatorVersion;
const hasCampaignStages = (spec: WorldSpec) => !!spec.missionLead || spec.stages?.some(s => s.via || s.clearGroup || s.waves);
const versionFor = (spec: WorldSpec) => spec.architecture && Object.values(spec.architecture.sites).some(s=>s.composition?.interfaceFrame) ? 221 :
  spec.architecture && Object.values(spec.architecture.sites).some(s=>s.composition?.rockFringe) ? 220 :
  spec.architecture && Object.values(spec.architecture.sites).some(s=>s.composition?.surroundingsBasis) ? 219 :
  spec.zones.some(z=>z.holdApron) ? 218 : spec.architecture && Object.values(spec.architecture.sites).some(s=>s.composition?.fitRelief) ? 217 :
  spec.architecture?.courts?.some(c=>c.workplaces?.length) ? 216 : spec.architecture && Object.values(spec.architecture.sites).some(s=>s.composition?.frontage) ? 215 :
  spec.architecture?.placedMarkers ? 214 : spec.architecture?.referenceMode ? 213 : hasCampaignStages(spec) || spec.architecture?.forces?.length ||
  spec.architecture?.forceGroups?.length || spec.architecture?.playerColors?.length ? 212 : previousVersionFor(spec);
const legacyRoster = (spec: WorldSpec, version: number) => !hasCampaignStages(spec) &&
  version !== versionFor(spec) && version === previousVersionFor(spec);
const geometryKeys = ["t3HeightMap", "t3SyncCliffLevel", "t3CellFlags"];
type CompiledWorldSurface = ReturnType<typeof compileWorldSurface>;
type CaptureSurface = (surface: CompiledWorldSurface, inputs: Parameters<typeof compileWorldSurface>) => void;
const geometrySha = (files: ReadonlyMap<string, Buffer>) => digest(JSON.stringify(geometryKeys.map(name => [name, digest(files.get(name)!)])));
function plannedTerrain(spec: WorldSpec, structures: Structures, files: ReadonlyMap<string, Buffer>) {
  const terrain = parseState(new Map(files));
  const water = waterOperations(spec, structures);
  if (water.length) applyOperations(terrain, water);
  return terrain;
}
const summarizeCoverage = (coverage: DecorCoverage) => ({
  minimum: coverage.minimum,
  zones: coverage.zones.map(({ id, reference, trainingSources, composition }) => ({
    id,
    reference: reference ?? null,
    ...(composition ? { composition: composition.composition } : {}),
    ...(trainingSources.length ? { trainingSources } : {}),
  })),
});
/** Builds campaign and mission plans from map surveys and exposes their build and verification steps. */
export class WorldWorkspace {
  private readonly coverageCache = new CoverageCache();
  constructor(
    private workspace: Workspace,
    private providers: () => MissionBuildProviders,
    private nativeMinimap?: () => NativeMinimapWorkspace | undefined,
  ) {}
  surveyArchive(input: z.output<typeof archiveSurveyInput>) {
    return surveyWorldArchive(this.workspace, input);
  }
  async defenseLayout(directory: string, brief: z.output<typeof defenseBrief>) {
    const [xml,bytes,mapInfo]=await Promise.all(["t3Terrain.xml","t3HeightMap","MapInfo"].map(file=>
      fs.readFile(this.workspace.resolveUserPath(path.join(directory,file)))));
    const descriptor=new TerrainDescriptor(xml.toString("utf8"));
    const heights=new HeightMap(bytes,descriptor);
    if(heights.width!==brief.width+1 || heights.height!==brief.height+1) throw Error("WORLD_DEFENSE_GRID_MISMATCH");
    return planDefenseLayout({...brief,playable:new MapInfoDocument(mapInfo).playableBounds},(x,y)=>heights.mask(x,y)&255);
  }
  referenceScheme(request: ReferenceSchemeInput) {
    return renderReferenceScheme(this.workspace, request);
  }
  tacticalScheme(request: TacticalSchemeInput) {
    return renderTacticalScheme(this.workspace, request);
  }
  comparePlans(request: z.output<typeof comparePlansInput>) {
    return compareWorldPlans(this.workspace, request);
  }
  triggerScheme(request: z.output<typeof triggerSchemeInput>) {
    return renderTriggerScheme(this.workspace, request);
  }
  studySources(entries:Parameters<typeof studySources>[1]) {
    return studySources(this.workspace,entries);
  }
  async studyCampaign(reference: string, candidate?: string, targetSize?: [number, number]) {
    const [baseline, proposed] = await Promise.all([readCampaignSurvey(this.workspace, reference),
      candidate ? readCampaignSurvey(this.workspace, candidate) : undefined]);
    return studyCampaign(baseline, proposed, targetSize);
  }
  async planCampaign(source: CampaignDesign | string, seed: number, views: boolean, referenceSurvey?: string) {
    let design: CampaignDesign;
    if (typeof source === "string") {
      const file = this.workspace.resolveUserPath(source);
      if (path.extname(file).toLowerCase() !== ".json" || (await fs.stat(file)).size > 512 * 1024)
        throw Error("WORLD_INVALID_CAMPAIGN_DESIGN_FILE");
      design = campaignDesign.parse(JSON.parse((await fs.readFile(file,"utf8")).replace(/^\uFEFF/, "")));
    } else design = source;
    const reference = referenceSurvey ? await readCampaignSurvey(this.workspace, referenceSurvey) : undefined;
    const started = performance.now();
    let surface: CompiledWorldSurface | undefined;
    const deadline=planningDeadline(design.compositionSearch?.budgetMs);
    const search=design.compositionSearch ? await campaignCandidates(design,seed,reference,deadline) : undefined;
    const alternatives=search?.variants.map(({spec,...details})=>details);
    const candidates=search?.variants??[{spec:compileCampaignDesign(design,seed),index:0}];
    const options=design.compositionSearch;
    const editable=new Set(Object.entries(options?.sites??{}).filter(([,s])=>s.vary.includes("landmark")).map(([id])=>id));
    // All candidates in one search share the same declared packages and site actors.
    const flexible=new Set([...editable].filter(id=>options?.sites[id].vary.includes("landmarkSide")));
    const markerSizes=new Map<string,MarkerSize>();
    const markerTrials:{index:number;decisions:ReturnType<typeof fitSceneMarkers>}[]=[];
    const requested=options?.concepts??1;
    const useDiversity=!!(options?.concepts||options?.previousPlanIds?.length);
    const threshold=options?.minimumDifference??.15;
    const measureRelief=useDiversity&&design.sites.some(s=>s.biome==="natural"&&options?.sites[s.id]?.vary.includes("landform"));
    const history:{planId:string;profile:ReturnType<typeof layoutProfile>}[]=[];
    for(const planId of new Set(options?.previousPlanIds??[])){
      deadline.check("history");
      const saved=measureRelief?await this.loadSurfaceInputs(planId):undefined;
      const previous=saved?.spec??await this.planSpec(planId);
      if(!previous.architecture?.referenceMode)throw Error("WORLD_SIMILARITY_REQUIRES_CAMPAIGN "+planId);
      const profile=layoutProfile(previous,design);
      if(saved){
        const {spec,layout,sets,campaign,structures,zonePalettes}=saved;
        profile.relief=editableRelief(profile.editableSites,[spec,layout,sets,campaign,structures,zonePalettes]);
        deadline.check("history relief");
      }
      history.push({planId,profile});
    }
    const decorationVariants:{index:number;planId:string;artifact:string}[]=[];
    const concepts:{index:number;planId:string;artifact:string;summary:ReturnType<typeof layoutProfile>["summary"];nearest?:ReturnType<typeof compareLayouts>&{planId:string}}[]=[];
    const select=async()=>{
      let primary;
      const measured=new Map<number,{result:Awaited<ReturnType<WorldWorkspace["plan"]>>;surface?:CompiledWorldSurface}>();
      const ranked=candidates.map(c=>({...c,profile:useDiversity?layoutProfile(c.spec,design):undefined,
        nearest:undefined as (typeof concepts)[number]["nearest"],
        cost:search?.variants.find(v=>v.index===c.index)?.cost??0}));
      const compareTo=(h:(typeof history)[number],list=ranked)=>{
        for(const candidate of list){
          const profile=candidate.profile;
          if(!profile || !Object.values(profile.permission).some(Boolean))continue;
          const distance=compareLayouts(profile,h.profile);
          if(!candidate.nearest||distance.difference<candidate.nearest.difference)
            candidate.nearest={planId:h.planId,...distance};
        }
      };
      for(const previous of history) compareTo(previous);
      while(ranked.length){
        deadline.check("ranking");
        const minCost=Math.min(...ranked.map(v=>v.cost));
        // Preserve the best fit. Within a narrow tolerance choose reproducibly
        // among different families, favouring distance from every accepted plan.
        if(useDiversity)ranked.sort((a,b)=>Number(a.cost>minCost+.15)-Number(b.cost>minCost+.15)||
          // An unmeasured relief can still reach distance 1. Its label only orders probes.
          (measureRelief ? (b.profile?.relief?b.nearest?.difference??1:1)-(a.profile?.relief?a.nearest?.difference??1:1)
            || Number(!!b.profile?.relief)-Number(!!a.profile?.relief) : 0)||
          (b.nearest?.difference??1)-(a.nearest?.difference??1)||
          (seedFor(seed,"concept/"+a.index)>>>0)-(seedFor(seed,"concept/"+b.index)>>>0)||a.index-b.index);
        const candidate=ranked.shift()!;
        const {spec,index,profile,nearest}=candidate;
        const cached=measured.get(index);
        measured.delete(index);
        const decorationOnly=profile && concepts.length>0 && !Object.values(profile.permission).some(Boolean);
        if(decorationOnly && decorationVariants.length+1>=requested)break;
        if(nearest&&(!measureRelief||cached)&&nearest.difference<threshold){
          search!.rejected.push({index,reason:"similar to "+nearest.planId+" "+JSON.stringify(nearest)});
          continue;
        }
        try {
          if(!cached&&editable.size&&spec.zones.some(z=>z.landmark&&editable.has(z.id))){
            const resolved=resolveWorldSpec(spec);
            const decisions=await this.frameCampaignMarkers(resolved,editable,markerSizes,flexible);
            markerTrials.push({index,decisions});
            for(const trial of decisions){
              const composition=spec.architecture!.sites[trial.site].composition;
              if(composition)composition.landmarkFrame="east28";
              if(composition && flexible.has(trial.site))composition.interfaceFrame="standard16x9";
              if(!trial.changed)continue;
              const zone=spec.zones.find(z=>z.id===trial.site)!;
              zone.landmark!.offset=trial.selected;
              spec.architecture!.sites[trial.site].view!.target=resolved.architecture!.sites[trial.site].view!.target;
            }
            deadline.check("landmarks");
          }
          let captured=cached?.surface;
          let inputs:Parameters<typeof compileWorldSurface>|undefined;
          const render:boolean=!primary&&(views || !!reference);
          const result:Awaited<ReturnType<WorldWorkspace["plan"]>> = cached?.result ?? await this.plan(spec, undefined, undefined,
            render||measureRelief ? (compiled,args) => { captured=compiled;inputs=args; } : undefined);
          deadline.check("preflight");
          if(measureRelief && profile && !cached){
            if(!inputs||!captured)throw Error("WORLD_TERRAIN_RELIEF_PREFLIGHT");
            profile.relief=editableRelief(profile.editableSites,inputs,captured);
            profile.summary.reliefCells=profile.relief.counts;
            const change=inputs[3]?.features.find(f=>f.fit && profile.editableSites.has(f.zone));
            if(change&&!Object.values(profile.relief.counts).some(Boolean))
              throw Error("WORLD_LANDFORM_NO_VISIBLE_RELIEF: "+change.zone+"/"+change.form);
            deadline.check("relief");
            // Discard provisional scores and re-rank against all accepted plans.
            // Retain only the surface needed for a possible primary preview.
            if(history.length){
              candidate.nearest=undefined;
              for(const previous of history) compareTo(previous,[candidate]);
              measured.set(index,{result,surface:render?captured:undefined});
              ranked.push(candidate);
              continue;
            }
          }
          if(render)surface=captured;
          if(decorationOnly){
            if(!concepts.some(c=>c.planId===result.planId)&&!decorationVariants.some(c=>c.planId===result.planId))
              decorationVariants.push({index,planId:result.planId,artifact:this.key(path.join(this.root(),result.planId,"plan.json"))});
            continue;
          }
          primary??={specification:spec,result,index};
          if(profile){
            if(concepts.length+1<requested){
              const accepted={planId:result.planId,profile};
              history.push(accepted);
              compareTo(accepted);
            }
            concepts.push({index,planId:result.planId,artifact:this.key(path.join(this.root(),result.planId,"plan.json")),summary:profile.summary,nearest});
          }
          if(!profile||concepts.length>=requested)return primary;
        } catch(error) {
          if(!search || !(error instanceof Error) ||
            !/^WORLD_(ARCHITECTURE|COURT|SITE|ZONE|ROUTE|CONTOUR|FORCE|LANDFORM|CAMPAIGN|TERRAIN|ROAD|LAYOUT|DECOR|STAGE)/.test(error.message))throw error;
          search.rejected.push({index,reason:error.message.slice(0,600)});
          if(!primary)surface=undefined;
        }
      }
      deadline.check("selection");
      if(primary)return primary;
      throw Error("WORLD_COMPOSITION_SEARCH_FAILED: "+JSON.stringify(search?.rejected));
    };
    const {specification,result,index}=await select();
    const stations = (edge: Parameters<typeof edgeStations>[0]) => edgeStations(edge).map(([{actor, x, y}]) =>
      ({ actor, x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 }));
    const cliffDressing = (specification.siteContours ?? []).flatMap(contour => contour.dressing
      ? [{ id: contour.id, stations: stations(contour.dressing) }] : []);
    const shoreDressing = (specification.pools ?? []).flatMap((pool, i) =>
      (campaignPoolShape(campaignPool.parse(pool), seed).shore ?? []).map(shore => ({
        pool: i, id: shore.id, purpose: shore.purpose, stations: stations(shore),
      })));

    const plannedMs = Math.round(performance.now()-started);
    const artifact = this.key(path.join(this.root(), result.planId, "plan.json"));
    const prepared = views || reference ? await this.prepareSkeleton(result.planId, "architecture", undefined, surface) : undefined;
    const sketch = views && prepared ? await this.renderSkeleton(prepared, "architecture") : undefined;
    const renderMs = sketch ? Math.round(performance.now()-started)-plannedMs : undefined;
    const benchmark = reference && prepared ? studyCampaign(reference, parseTacticalSurvey(prepared.source)) : undefined;
    return { planId:result.planId, name:design.name, seed, stages:design.beats.length,
      ...(search && {composition:{selected:index,...(markerTrials.length&&{markerTrials}),...(useDiversity&&{concepts,decorationVariants,requested,threshold,scope:"preflight plans, normalized editable features, eight orientations",
          ...(measureRelief&&{reliefScope:"Compiled editable feature delta against identical terrain without those features. Cell mean +/-1 or changed cliff. Pooled Jaccard at the layout orientation."})}),referenceSurvey:search.referenceSurvey,
        structuralFamilies:useDiversity?concepts.length:new Set(alternatives?.map(a=>a.fingerprint.structure)).size,
        ...(useDiversity&&{candidateFamilies:new Set(alternatives?.map(a=>a.fingerprint.structure)).size,
          ...(concepts.length<requested&&{shortfall:requested-concepts.length,reason:decorationVariants.length?"Fixed layout. Alternatives vary only in dressing or stations.":"No more eligible candidates within the search budget. See rejected candidates."})}),
        alternatives,rejected:search.rejected,policy:"wol_main"}}),
      phase:"planned", artifact, plannedMs, ...(benchmark && {benchmark}),
      ...(cliffDressing.length ? {cliffDressing} : {}),
      ...(shoreDressing.length ? {shoreDressing} : {}),
      ...(specification.sideObjectives ? {sideObjectives: specification.sideObjectives} : {}),
      ...(specification.stages?.some(stage => stage.waves) ? {
        waves: specification.stages.flatMap(stage => (stage.waves ?? []).map(wave => ({...wave, stage: stage.id, site: stage.zone}))),
      } : {}),
      ...(result.campaignPreflight && {preflight:result.campaignPreflight}),
      ...(sketch && {geometrySha256:sketch.geometrySha256, renderMs,
        levels:{concept:sketch.conceptPreview, districts:[sketch.layoutPreview,sketch.districtMaterials,sketch.districtForces],
          technical:[sketch.gridPreview,sketch.materialsPreview,sketch.sectorPreview,sketch.reliefPreview,sketch.atlas,
            ...(sketch.equipment ? [sketch.equipment] : [])]},
        survey:sketch.survey}) };
  }
  async portConcept(input: unknown, profile: "compound" | "distributed" = "compound") {
    const source = resolveWorldSpec(input);
    if (!source.portLandscape) throw Error("WORLD_PORT_CONCEPT_REQUIRES_PORT_LANDSCAPE");
    const spec = resolveWorldSpec({ ...source, portLandscape: {
      ...source.portLandscape,
      style: source.portLandscape.style ?? "covert-industrial",
      garrisons: { ...source.portLandscape.garrisons, profile,
        colors: source.portLandscape.garrisons?.colors ?? { player: 2, fort: 6, exchange: 15 } },
    } });
    const sketch = planWorld(spec);
    const cells = sketch.portCells ?? designPortCells(spec, sketch.portFloors!, sketch.routes, sketch.portShorePassages);
    const detailed = { ...spec, portLandscape: { ...spec.portLandscape!, cellPlan: cells } };
    const plan = await this.plan(detailed);
    const folder = path.join(this.root(), plan.planId);
    const concept = {
      version: 1, title: spec.name, seed: spec.seed, width: spec.width, height: spec.height,
      style: detailed.portLandscape.style, baseProfile: profile, playableBounds: spec.playableBounds,
      sites: sketch.portFloors!.filter(floor => floor.zone).map(floor => ({
        zone: floor.zone,
        role: floor.role,
        level: floor.level,
        center: sketch.zones.find(zone => zone.id === floor.zone)!.center,
        base: profile === "distributed" || ["arrival", "customs", "exchange"].includes(floor.role),
      })),
      routes: spec.connections.map(({ from, to, width }) => ({ from, to, width })),
      ...(sketch.architecture ? { missionArchitecture: sketch.architecture } : {}),
      ...(detailed.portLandscape.frontages ? { frontages: detailed.portLandscape.frontages } : {}),
      ...(detailed.portLandscape.districts ? { districts: detailed.portLandscape.districts } : {}),
      ...(detailed.portLandscape.finishing ? { finishing: resolvePortFinishing(spec, sketch.portFloors!) } : {}),
      ...(detailed.portLandscape.shoreRoutes ? { shoreRoutes: detailed.portLandscape.shoreRoutes } : {}),
      ...(sketch.portShorePassages ? { shorePassages: sketch.portShorePassages } : {}),
      ...(detailed.portLandscape.surfaceWorks ? { surfaceWorks: detailed.portLandscape.surfaceWorks } : {}),
      ...(detailed.portLandscape.approaches ? { baseApproaches: detailed.portLandscape.approaches } : {}),
      approaches: spec.portLandscape?.approachScenes ?? [],
      scrappingAreas: sketch.portFloors!.filter(floor => floor.role === "scrap").map(floor => ({
        center: floor.props[0], machinery: floor.machinery,
      })),
      runoffBasins: sketch.portDrains?.map(({ basin, bank, cellCount, id, purpose }) => ({ basin, bank, cellCount, id, purpose })) ?? [],
    };
    const files = { concept: "Port-Concept.json", grid: "Port-Grid-5x5.json", input: "Port-WorldSpec.json" };
    for (const [file, value] of [[files.concept, concept], [files.grid, cells], [files.input, detailed]] as const)
      await fs.writeFile(path.join(folder, file), JSON.stringify(value, null, 2));
    return { ...plan, concept: this.key(path.join(folder, files.concept)),
      grid: this.key(path.join(folder, files.grid)), input: this.key(path.join(folder, files.input)),
      cellPlanSha256: digest(JSON.stringify(cells)), gridSize: [cells.columns, cells.rows], step: cells.step };
  }
  async skeleton(planId: string, style?: TacticalStyle, brief?: ArchitectureBrief) {
    return this.drawSkeleton(planId, style, brief);
  }
  private async drawSkeleton(planId: string, style?: TacticalStyle, brief?: ArchitectureBrief, compiled?: CompiledWorldSurface) {
    return this.renderSkeleton(await this.prepareSkeleton(planId, style, brief, compiled), style);
  }
  private async renderSkeleton(prepared: Awaited<ReturnType<WorldWorkspace["prepareSkeleton"]>>, style?: TacticalStyle) {
    const rendered = await renderTacticalSurvey(this.workspace, prepared.source, true, style, undefined, prepared.equipment);
    return { ...rendered, ...prepared.metadata,
      ...(prepared.metadata.missionArchitecture && {conceptPng: rendered.conceptPreview}) };
  }
  private async loadSurfaceInputs(planId:string) {
    if (!/^[a-f0-9]{64}$/.test(planId)) throw Error("WORLD_INVALID_PLAN_ID");
    const payload = await fs.readFile(path.join(this.root(), planId, "plan.json"), "utf8");
    if (digest(payload) !== planId) throw Error("WORLD_STALE_PLAN");
    const saved = JSON.parse(payload) as { spec: unknown; resources: Awaited<ReturnType<WorldWorkspace["resources"]>> };
    const spec = resolveWorldSpec(saved.spec);
    if (saved.resources.generatorVersion !== versionFor(spec) && !legacyRoster(spec, saved.resources.generatorVersion))
      throw Error("WORLD_PLAN_INPUTS_CHANGED");
    const layout = planWorld(spec);
    const structures = structureLayout(spec, layout);
    const { sets, campaign, zonePalettes } = saved.resources;
    if (digest(JSON.stringify({ spec, resources: saved.resources, layout })) !== planId) throw Error("WORLD_PLAN_INPUTS_CHANGED");
    return {spec,layout,sets,campaign,structures,zonePalettes};
  }
  private async prepareSkeleton(planId: string, style?: TacticalStyle, brief?: ArchitectureBrief, compiled?: CompiledWorldSurface) {
    const {spec,layout,sets,campaign,structures,zonePalettes}=await this.loadSurfaceInputs(planId);
    const { files, defense, ridges, regionalMassif, regionalRanges, regionalUplands, regionalOutcrops, valleyWall, regionalHills, hillTerraces, naturalEscarpments, regionalDryFloors, volcanicLowlands, volcanicRims, objectivePad, redstoneTalus, redstoneWaysides, redstoneCliffFinish, redstoneCanyons, agriaForestCrests, ruralWoodland, roadsideYards, redstoneDrainage, redstoneCauseway, redstoneLavaArms, regionalBaseContours, reliefSelection, jungleSites, portUnits } =
      compiled ?? compileWorldSurface(spec, layout, sets, campaign, structures, zonePalettes);
    const terrainState = plannedTerrain(spec, structures, files);
    const { heights, visibility } = terrainState;
    const { width, height } = spec;
    const architecture = style === "architecture";
    const plannedForces = architecture ? placeArchitectureForces(spec, layout, structures, terrainState).map(
      ({ catalogId, owner, x, y, rotation }) => ({ kind: "Unit" as const, id: catalogId, owner, x, y, rotation })) : [];
    const grid = <T>(w: number, h: number, sample: (x: number, y: number) => T) =>
      Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => sample(x, y)));
    const relays = new Map(layout.campaignRelays?.map(relay => [relay.id, relay]));
    const portFloors = layout.portFloors ?? [];
    const priorities = new Set([...spec.starts, spec.objective, ...relays.keys(),
      ...jungleSites.map(site => site.zone), ...portFloors.map(floor => floor.zone)]);
    const baseIds = new Set(defense?.bases.map(base => base.id));
    const rank = (id: string) => priorities.has(id) ? 0 : baseIds.has(id) ? 1 : 2;
    const zones = [...layout.zones].sort((a, b) => rank(a.id) - rank(b.id));
    const features = zones.map(zone => {
      const portFloor = portFloors.find(floor => floor.zone === zone.id);
      if (portFloor) return { title: zone.id, xy: [zone.center.x, zone.center.y],
        outline: portFloor.outline.map(p => [p.x, p.y]) };
      const jungleSite = jungleSites.find(site => site.zone === zone.id);
      if (jungleSite) {
        const { minX, minY, maxX, maxY } = jungleSite.bounds;
        return { title: (zone.id + " / " + jungleSite.role).slice(0, 60),
          xy: [jungleSite.center.x, jungleSite.center.y],
          outline: [[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY]] };
      }
      const deck=defense?.bases.find(b=>b.id===zone.id);
      const relay = relays.get(zone.id);
      if (deck) {
        const rows=deck.strokes.filter(s=>s.parameters.level===2).map(s=>s.area);
        const outline=[...rows.flatMap(r=>[[r.minX,r.minY],[r.minX,r.maxY]]),
          ...rows.slice().reverse().flatMap(r=>[[r.maxX,r.maxY],[r.maxX,r.minY]])];
        const title = relay?.captureGarrison ? zone.id + " / capture relay" :
          deck.garrison ? zone.id + " / " + deck.garrison.length + " defenders" :
          deck.zergBase ? zone.id + " / " + deck.townHall : zone.id;
        return {title:title.slice(0,60),xy:[zone.center.x,zone.center.y],outline};
      }
      if (objectivePad && zone.id === spec.objective) {
        const { center, radius } = objectivePad;
        const outline = Array.from({ length: 16 }, (_, i) => [
          center.x + radius * Math.cos(i * Math.PI / 8),
          center.y + radius * Math.sin(i * Math.PI / 8),
        ]);
        return { title: (zone.id + " / service yard").slice(0, 60),
          xy: [zone.center.x, zone.center.y], outline };
      }
      const terrace = (architecture ? structures.facility.grounds.find(ground => ground.zone === zone.id)?.area : undefined) ??
        structures.facility.terraces.find(deck => deck.zone === zone.id)?.area;
      const title = relay ? zone.id + (relay.holdSeconds ? " / hold " + relay.holdSeconds + "s"
        : relay.defenders?.length ? " / guarded relay"
          : relay.reinforcements?.length ? " / aid post" : " / relay") : zone.id;
      return { title: title.slice(0, 60), xy: [zone.center.x, zone.center.y], ...(terrace ? { outline: [
        [terrace.minX, terrace.minY], [terrace.maxX, terrace.minY], [terrace.maxX, terrace.maxY], [terrace.minX, terrace.maxY],
      ] } : {}) };
    });
    const liquid = spec.portLandscape ? "Runoff basin" : spec.zones[0].tileSet === "Redstone" ? "Lava" : "Wetland";
    const shorelines = structures.pools.flatMap((pool, index) => pool.outline ? [{
      title: liquid + " " + (index + 1), xy: [pool.x, pool.y], outline: pool.outline.points.map(p => [p.x, p.y]),
    }] : []);
    if (spec.portLandscape) {
      const scrap = portFloors.filter(floor => floor.role === "scrap");
      features.splice(portFloors.filter(floor => floor.zone).length, 0,
        ...scrap.map((floor, index) => ({ title: "Scrap yard " + (index + 1),
          xy: [floor.props[0].x, floor.props[0].y], outline: floor.outline.map(p => [p.x, p.y]) })),
        ...shorelines.slice(0, 2));
    } else features.splice(spec.starts.length + (spec.objective ? 1 : 0), 0, ...shorelines);
    for (const b of defense?.bases ?? []) for(const [i,g] of b.gates.entries())
      features.push({title:b.id.slice(0,45)+" / ramp "+(i+1),xy:[g.center.x,g.center.y]});
    for (const site of jungleSites.filter(site => site.elevated))
      features.splice(2, 0, { title: (site.zone + " / ramp").slice(0, 60), xy: [site.entrance.x, site.entrance.y] });
    for (const terrace of architecture ? [] : structures.facility.terraces) {
      for (const [i, stair] of terrace.stairs.entries()) {
        features.push({ title: terrace.id.slice(0, 48) + " / ramp " + (i + 1), xy: [stair.center.x, stair.center.y] });
      }
    }
    const cropPlots = [
      ...(layout.farmPlots ?? []),
      ...layout.zones.flatMap(zone => zone.composition?.pockets.filter(p => p.material === "AgriaCrops") ?? []),
    ];
    const xy = ({ x, y }: Point2) => [x, y];
    const facilities = structures.facility;
    const campaignArchitecture = layout.architecture;
    const { directions, firstLook, designedScenes, designedActorRoute } = architectureStoryLayers(spec, layout, structures);
    const architectureLayers = architecture ? {
      playable: spec.playableBounds,
      brief: brief ?? landscapeBrief(spec),
      ...(directions?.length && { directions }),
      ...(firstLook && { firstLook }),
      ...(designedScenes && { designedScenes }),
      ...(designedActorRoute && { designedActorRoute }),
      ...sampleArchitectureSurface(terrainState),
      ...sampleArchitectureWater(terrainState),
      ...sampleArchitectureCliffs(terrainState),
      zones: layout.zones.map(zone => {
        const feature = features.find(row => row.title.split(" / ")[0] === zone.id);
        const title = campaignArchitecture?.sites.find(site => site.id === zone.id)?.title ?? zone.id.replace(/([a-z])([A-Z])/g, "$1 $2");
        return { id: zone.id, title: title.slice(0, 64),
          xy: xy(zone.center), ...(feature && "outline" in feature ? { outline: feature.outline } : {}) };
      }),
      roadWidths: Object.fromEntries([
        ...layout.routes.map((route, i) => [route.from + "-" + route.to + "-" + i, route.width]),
        ...facilities.passages.map(passage => ["facility-" + passage.zone + "-" + passage.id, passage.width]),
      ]),
      walls: [
        ...structures.perimeter.flatMap(edge => edge.spans.map(({ from, to }) =>
          edge.vertical ? [[edge.fixed, from], [edge.fixed, to]] : [[from, edge.fixed], [to, edge.fixed]])),
        ...facilities.spaces.flatMap(space => space.partitions.flatMap(part => {
          const vertical = part.from.x === part.to.x;
          return partitionSpans(part).map(([from, to]) => vertical ?
            [[part.from.x, from], [part.from.x, to]] : [[from, part.from.y], [to, part.from.y]]);
        })),
      ],
      interiors: facilities.spaces.flatMap(space => space.purpose ? [{
        id: space.id, zone: space.zone, title: space.title ?? space.id, purpose: space.purpose,
        at: xy(space.center), floor: space.floor,
        size: [space.width, space.height],
        aisles: (space.aisles ?? []).map(aisle => ({ from: xy(aisle.from), to: xy(aisle.to), width: aisle.width })),
      }] : []),
      platforms: [
        ...structures.workDecks.map(deck => deck.area.points.map(xy)),
        ...structures.contours.filter(contour => contour.cliffLevel === undefined).map(contour => contour.points.map(xy)),
        ...facilities.spaces.map(space => {
          const { center: { x, y }, width, height } = space;
          if (space.shape === "ellipse") return Array.from({ length: 24 }, (_, i) => {
            const phase = i * Math.PI / 12;
            return [x + width / 2 * Math.cos(phase), y + height / 2 * Math.sin(phase)];
          });
          return [[x - width / 2, y - height / 2], [x + width / 2, y - height / 2],
            [x + width / 2, y + height / 2], [x - width / 2, y + height / 2]];
        }),
        ...facilities.terraces.map(({ area: { minX, minY, maxX, maxY } }) =>
          [[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY]]),
      ],
      ramps: [
        ...portFloors.flatMap(floor => floor.ramps),
        ...facilities.terraces.flatMap(terrace => terrace.stairs),
      ].flatMap(ramp => {
        const { x, y } = ramp.center, normal = facilitySides[ramp.direction];
        const trace = [{ x: x - normal.x * 2.5, y: y - normal.y * 2.5 },
          { x: x + normal.x * 2.5, y: y + normal.y * 2.5 }];
        return trace.every(p => p.x >= 0 && p.y >= 0 && p.x <= width && p.y <= height) ? [trace.map(xy)] : [];
      }),
    } : {};
    const survey = {
      version: 1, name: spec.name.slice(0, 64), source: { gridOrigin: "southwest", planId }, width, height,
      heightRows: grid(width + 1, height + 1, (x, y) => heights.z(x, y)),
      cliffLevels: grid(width + 1, height + 1, (x, y) => heights.mask(x, y)),
      cliffMeshCells: grid(width, height, (x, y) => (visibility?.raw(x, y) ?? 0) & 1),
      ...(cropPlots.length ? { cropPlots: cropPlots.map(plot => {
        const bed = farmBed(plot);
        return { center: [plot.center.x, plot.center.y], radius: plot.radius,
          ...(bed.type === "polygon" ? { outline: bed.points.map(({ x, y }) => [x, y]) } : {}) };
      }) } : {}),
      ...(architecture || defense ? { placements: [
        ...(defense?.bases ?? []).flatMap(base => [
        { kind: "Unit", id: base.townHall, ...base.center },
        ...base.minerals.map(point => ({ kind: "Unit", id: "MineralField", ...point })),
        ...base.support.map(({ id, position }) => ({ kind: "Unit", id, ...position })),
        ...(base.garrison ?? []).map(({ id, position }) => ({ kind: "Unit", id, ...position })),
        ]),
        ...(architecture ? [
          ...(portUnits ?? placePortGarrisons(spec, layout, terrainState)).map(unit => ({
            kind: "Unit", id: unit.catalogId, x: unit.x, y: unit.y, owner: unit.owner,
          })),
          ...plannedForces,
          ...architectureTerrainObjects(terrainState),
        ] : []),
      ] } : {}),
      roads: Object.fromEntries([
        ...layout.routes.map((route, i) => [route.from + "-" + route.to + "-" + i, route.points.map(p => [p.x, p.y])]),
        ...(layout.railways ?? []).map(rail => [rail.id, rail.knots.map(p => [p.x, p.y])]),
        ...jungleSites.map(site => [site.zone + "-approach", [
          layout.zones.find(zone => zone.id === site.zone)!.center, site.apron, site.entrance, site.center,
        ].map(p => [p.x, p.y])]),
        ...(architecture ? facilities.passages.map(passage =>
          ["facility-" + passage.zone + "-" + passage.id, passage.points.map(xy)]) : []),
      ]),
      features: features.slice(0, 12).map(row => {
        if (!architecture) return row;
        const id = row.title.split(" / ")[0];
        const role = spec.starts.includes(id) ? "entry" : id === spec.objective ? "objective" :
          /gate|checkpoint/i.test(id) ? "checkpoint" : priorities.has(id) ? "base" : "terrain";
        const title = row.title.replace(/([a-z])([A-Z])/g, "$1 $2");
        return { ...row, role, title: title.slice(0, 60) };
      }),
      ...architectureLayers,
    };
    const missionArchitecture = style === "architecture" && layout.architecture ? layout.architecture : undefined;
    return { source: Buffer.from(JSON.stringify(survey) + "\n"),
      equipment: missionArchitecture && layout.decorGroups.length ? planEquipment(layout, structures) : undefined, metadata: {
      ...(missionArchitecture && {missionArchitecture}), planId, ...(reliefSelection ? { reliefSelection } : {}), zoneCount: layout.zones.length, geometrySha256: geometrySha(files),
      ...(objectivePad ? { regionalObjectivePad: objectivePad } : {}),
      ...(layout.farmPlots ? { farmPlots: layout.farmPlots } : {}),
      ...(layout.shoreRoad ? { shoreRoad: layout.shoreRoad } : {}),
      ...(regionalMassif ? { regionalMassif } : {}),
      ...(valleyWall ? { valleyWall } : {}),
      ...(naturalEscarpments ? { naturalEscarpments } : {}),
      ...(regionalDryFloors.length ? { regionalDryFloors } : {}),
      ...(volcanicLowlands ? { volcanicLowlands } : {}),
      ...(volcanicRims ? { volcanicRims } : {}),
      ...(redstoneTalus.length ? { redstoneTalus } : {}),
      ...(redstoneWaysides.length ? { redstoneWaysides } : {}),
      ...(redstoneCliffFinish ? { redstoneCliffFinish } : {}),
      ...(redstoneCanyons.length ? { redstoneCanyons } : {}),
      ...(agriaForestCrests.length ? { agriaForestCrests } : {}),
      ...(ruralWoodland.length ? { ruralWoodland,
        ...(spec.zones[0].tileSet === "Agria" ? { agriaCenter: ruralWoodland } : {}),
      } : {}),
      ...(roadsideYards.length ? { roadsideYards } : {}),
      ...(layout.ruralMeanders ? { ruralMeanders: layout.ruralMeanders } : {}),
      ...(jungleSites.length ? { jungleSites } : {}),
      ...(layout.agriaMeanders ? { agriaMeanders: layout.agriaMeanders } : {}),
      ...(redstoneDrainage ? { redstoneDrainage } : {}),
      ...(redstoneCauseway ? { redstoneCauseway } : {}),
      ...(redstoneLavaArms ? { redstoneLavaArms: {
        arms: redstoneLavaArms.arms, centralCells: redstoneLavaArms.centralCells,
        islands: redstoneLavaArms.shoreline.islands, bankVertices: redstoneLavaArms.shoreline.bankVertices,
        sharpBanks: redstoneLavaArms.sharpBanks,
      } } : {}),
      ...(regionalBaseContours.length ? { regionalBaseContours } : {}),
      ...(ridges.length ? { regionalRidges: ridges.map(({ rows, ...ridge }) => ridge) } : {}),
      ...(regionalRanges.length ? { regionalRanges: regionalRanges.map(({ rows, ...range }) => range) } : {}),
      ...(regionalUplands.length ? { regionalUplands: regionalUplands.map(({ anchor, cells }) => ({ anchor, cells })) } : {}),
      ...(regionalOutcrops.length ? { regionalOutcrops: regionalOutcrops.map(({ rows, ...form }) => form) } : {}),
      ...(regionalHills?.length ? { regionalHills, hillTerraces } : {}), phase: "before-build" } };
  }
  private root() {
    return this.workspace.resolveUserPath(".sc2mcp-output/world");
  }
  private key(file: string) {
    return path.relative(this.workspace.root, file).replaceAll("\\", "/");
  }
  private async resources(
    spec: WorldSpec,
    layout: ReturnType<typeof planWorld>,
    structures: Structures,
    resolved?: DependencyResolution,
    version = versionFor(spec),
  ) {
    const resolution =
      resolved ?? (await this.providers().document.dependencies.resolve(spec.dependencies, true));
    const sourceSets = worldTerrainSets(layout.zones.map((zone) => zone.tileSet), resolution.terrainSets);
    const shared = spec.sharedPalette ? resolveSharedPalette(sourceSets, spec.sharedPalette) : undefined;
    const sets = shared?.physical ?? sourceSets;
    const sharedCatalog = shared ? sharedTerrainCatalog(sets[0], sourceSets[0]) : undefined;
    if (shared && resolution.terrainSets.some((set) => set.id === sets[0].id))
      throw Error("WORLD_SHARED_TERRAIN_ID_CONFLICT: " + sets[0].id);
    for (const zone of layout.zones) {
      const materials = zone.materials;
      if (zone.landform && (!campaignLandscapeEnabled(spec) || zone.biome !== "natural"))
        throw Error("WORLD_LANDFORM_REQUIRES_NATURAL_CAMPAIGN_ZONE: " + zone.id);
      if (zone.room && zone.biome !== "engineered")
        throw Error("WORLD_ROOM_REQUIRES_ENGINEERED_ZONE: " + zone.id);
      const required = [
        materials?.ground,
        materials?.road,
        materials?.roadEdge,
        materials?.trim,
        zone.composition?.pavingTexture,
        ...(zone.composition?.pockets.flatMap(pocket => pocket.paint ? [pocket.material] : []) ?? []),
        ...(materials?.scatter ?? []),
        zone.room?.floor,
        zone.room?.trim,
        ...(zone.decorGroups?.map(group => group.material) ?? []),
        ...(zone.facility?.spaces.flatMap((part) => [
          part.floor,
          part.trim,
          ...part.inlays.map((inlay) => inlay.floor),
        ]) ?? []),
        ...(zone.facility?.passages.flatMap((part) => [part.floor, part.trim]) ?? []),
        zone.facility?.grounds?.floor,
        zone.facility?.grounds?.trim,
        zone.facility?.grounds?.exterior,
        ...(zone.facility?.terraces.flatMap((terrace) => (terrace.floor ? [terrace.floor] : [])) ??
          []),
      ];
      for (const id of required)
        if (id && !sets[zone.bank].textures.includes(id))
          throw Error("WORLD_MATERIAL_UNAVAILABLE: " + zone.id + "/" + id);
    }
    const campaign = await loadCampaignLandscape(spec, layout, sets, structures, shared?.logical);
    if (spec.decorBudget && spec.decorReference)
      throw Error("WORLD_DECOR_BUDGET_REFERENCE_CONFLICT");
    const reference = spec.decorReference ?? (campaign && !spec.decorBudget ? "auto" : undefined);
    const coverage = reference ? await selectDecorCoverage(layout, reference, spec.architecture?.referenceMode) : undefined;
    if (coverage && campaign)
      coverage.minimum = Math.max(coverage.minimum, campaign.decorBudget.min);
    return {
      sets,
      ...(shared ? { zonePalettes: shared.logical, sharedCatalog } : {}),
      generatorVersion: version,
      ...(structures.facility.spaces.some(
        ({ roomComposition }) => roomComposition && "activity" in roomComposition,
      )
        ? { roomRecipeRevision: (await loadRoomRecipes()).revision }
        : {}),
      campaign,
      coverage,
      localDependencies: resolution.source.localTrees.map((t) => ({
        root: t.root,
        sha256: digest(JSON.stringify(t.manifest)),
      })),
      build: resolution.source.build,
      dependencies: resolution.ordered.map((d) => d.file),
    };
  }
  private async loadPack(file: string, embedded?: MissionPack) {
    if (embedded) throw Error("WORLD_PACK_SPECIFY_FILE_OR_INLINE");
    const name = this.workspace.resolveUserPath(file);
    if (!name.toLowerCase().endsWith(".json") || (await fs.stat(name)).size > 512 * 1024)
      throw Error("WORLD_INVALID_PACK_FILE");
    return defineMissionPack(JSON.parse(await fs.readFile(name, "utf8")));
  }
  async planIntent(intent: WorldIntent, seed: number, packFile?: string, plugin?: string) {
    if (plugin) {
      if (packFile || intent.missionPack) throw Error("WORLD_MULTIPLE_PACK_SOURCES");
      intent = {
        ...intent,
        missionPack: await loadMissionPlugin(plugin, {
          seed,
          width: intent.width,
          height: intent.height,
          zones: intent.zones.map((z) => z.id),
        }),
      };
    }
    if (packFile)
      intent = { ...intent, missionPack: await this.loadPack(packFile, intent.missionPack) };
    const resolution = await this.providers().document.dependencies.resolve(
      worldDependencies(intent.mode, intent.dependencies, intent.railTraffic),
      true,
    );
    let prepared: {
      resources: Awaited<ReturnType<WorldWorkspace["resources"]>>;
      preflight: ReturnType<WorldWorkspace["preflightArchitecture"]>;
    } | undefined;
    const { spec, layout, structures, layoutVariant, layoutRejections } = await compileWorldIntent(
      intent,
      seed,
      resolution.terrainSets,
      intent.architecture && (intent.architecture.courts || intent.architecture.firstLook?.stops.some(stop => stop.scaleTarget))
        ? async ({ spec, layout, structures }) => {
          const resources = await this.resources(spec, layout, structures, resolution);
          const preflight = this.preflightArchitecture(spec, layout, structures, resources);
          prepared = { resources, preflight };
        } : undefined,
    );
    return { ...(await this.savePlan(spec, layout, structures, resolution, prepared?.resources, prepared?.preflight)), seed,
      ...(layoutVariant ? { layoutVariant, layoutRejections } : {}) };
  }
  async plan(input: unknown, packFile?: string, plugin?: string, captureSurface?: CaptureSurface) {
    let spec = resolveWorldSpec(input);
    if (plugin) {
      if (packFile || spec.missionPack) throw Error("WORLD_MULTIPLE_PACK_SOURCES");
      spec.missionPack = await loadMissionPlugin(plugin, {
        seed: spec.seed,
        width: spec.width,
        height: spec.height,
        zones: spec.zones.map((z) => z.id),
      });
    }
    if (packFile) spec.missionPack = await this.loadPack(packFile, spec.missionPack);
    spec = resolveWorldSpec(spec);
    let resolution;
    if (spec.zones.some(zone => zone.landscapeScene)) {
      resolution = await this.providers().document.dependencies.resolve(spec.dependencies, true);
      const sets = worldTerrainSets(spec.zones.map(zone => zone.tileSet), resolution.terrainSets);
      const palettes = spec.sharedPalette ? resolveSharedPalette(sets, spec.sharedPalette).logical : sets;
      spec = resolveWorldSpec({...spec, zones: await resolveLandscapeZones(spec.zones, palettes)});
    }
    if (spec.templeAssault && !spec.missionPack && !plugin)
      return this.planTempleAssault(spec,resolution);
    const layout = planWorld(spec);
    const structures = structureLayout(spec, layout);
    fitJungleSites(spec, layout, structures);
    return this.savePlan(spec, layout, structures,resolution, undefined, undefined, captureSurface);
  }
  private async frameCampaignMarkers(spec:WorldSpec,editable:Set<string>,sizes:Map<string,MarkerSize>,flexible:Set<string>){
    const providers=this.providers();
    const resolution=await providers.document.dependencies.resolve(spec.dependencies,true);
    const layout=planWorld(spec), structures=structureLayout(spec,layout);
    const {sets,campaign,zonePalettes}=await this.resources(spec,layout,structures,resolution);
    const surface=compileWorldSurface(spec,layout,sets,campaign,structures,zonePalettes);
    const terrain=plannedTerrain(spec,structures,surface.files);
    const forces=placeArchitectureForces(spec,layout,structures,terrain);
    if(spec.zones.every(z=>!z.landmark||sizes.has(z.id)))
      return fitSceneMarkers(spec,layout,structures,terrain,forces,sizes,editable,flexible);
    await fs.mkdir(this.root(),{recursive:true});
    const tmp=await fs.mkdtemp(path.join(this.root(),"marker-"));
    try{
      const declared=resolution.direct.map(e=>e.specification);
      await fs.writeFile(path.join(tmp,"DocumentInfo"),documentInfo(declared,false));
      const copy=new Workspace(tmp);
      const native=new Set([...implicitSc2CatalogFiles,...await providers.catalogFiles(),"actordata.xml","modeldata.xml"]);
      const browse=await prepareMissionCatalog(copy,providers.casc,{resolvedDependencies:resolution},native);
      const palette=new DecorPalette(browse,new ModelMeasurements(copy,providers.casc),undefined,true);
      await browse.withSnapshot(async()=>{
        for(const z of spec.zones){
          const m=z.landmark;
          if(!m)continue;
          const asset=await palette.resolve({id:m.actor,variation:m.variation??0,preview:false});
          const {min,max}=asset.measured.measurement.bounds;
          sizes.set(z.id,{radius:Math.hypot(Math.max(Math.abs(min[0]),Math.abs(max[0])),
            Math.max(Math.abs(min[1]),Math.abs(max[1]))),roof:max[2]});
        }
      });
      return fitSceneMarkers(spec,layout,structures,terrain,forces,sizes,editable,flexible);
    }finally{await fs.rm(tmp,{recursive:true,force:true});}
  }
  private async planTempleAssault(spec: WorldSpec, resolved?: DependencyResolution) {
    const resolution = resolved ?? await this.providers().document.dependencies.resolve(spec.dependencies, true);
    const failures: { seed: number; issue: string }[] = [];
    // Preserve authored coordinates. Try nearby terrain seeds only when the native
    // relief intersects the otherwise valid temple court or its route to the road.
    for (let attempt = 0; attempt < 5; attempt++) {
      const seed = (spec.seed + attempt) & 0x7fffffff;
      const candidate = { ...spec, seed };
      const layout = planWorld(candidate);
      const structures = structureLayout(candidate, layout);
      fitJungleSites(candidate, layout, structures);
      const resources = await this.resources(candidate, layout, structures, resolution);
      try {
        compileWorldSurface(candidate, layout, resources.sets, resources.campaign, structures, resources.zonePalettes);
      } catch (error) {
        if (!(error instanceof Error) ||
            !/^(WORLD_TEMPLE_COMPLEX_CLEARANCE|WORLD_TEMPLE_OUTPOST_CLEARANCE|HEIGHT_QUANTIZATION_RANGE):/.test(error.message)) throw error;
        failures.push({ seed, issue: error.message });
        continue;
      }
      return { ...(await this.savePlan(candidate, layout, structures, resolution, resources)), seed,
        templeTerrainSelection: { requestedSeed: spec.seed, failures } };
    }
    throw Error("WORLD_TEMPLE_TERRAIN_NO_CANDIDATE: " + JSON.stringify(failures));
  }
  private preflightArchitecture(spec: WorldSpec, layout: ReturnType<typeof planWorld>, structures: Structures,
    resources: Awaited<ReturnType<WorldWorkspace["resources"]>>, captureSurface?: CaptureSurface) {
    const architecture = layout.architecture;
    const courts = resolveOperationalCourts(architecture, structures);
    const hasBaseTargets = spec.architecture?.firstLook?.stops.some(stop => stop.scaleTarget);
    const stagePlan = hasCampaignStages(spec);
    if (architecture && (hasBaseTargets || courts.length || stagePlan)) {
      const { sets, campaign, zonePalettes } = resources;
      const surface = compileWorldSurface(spec, layout, sets, campaign, structures, zonePalettes);
      // The audit adds a pathing mask. Keep the reusable render inputs pristine.
      const terrain = plannedTerrain(spec, structures, surface.files);
      captureSurface?.(surface,[spec,layout,sets,campaign,structures,zonePalettes]);
      const authored = placeArchitectureForces(spec, layout, structures, terrain);
      const baseScale = hasBaseTargets ? auditBaseScale(spec, layout, structures, authored) : undefined;
      if (!courts.length && !stagePlan) return { baseScale, operationalCourts:undefined, campaignPreflight:undefined };
      terrain.sources.set("CellAttribute_Pnp", worldPathing(spec, structures));
      const units = authored.map(unit => ({ ...unit, id: unit.catalogId }));
      const movement = auditMissionArchitecture(spec, architecture, terrain,
        authored.filter(unit => unit.stationary), [], undefined, [], structures.facility.terraces, courts, units);
      if (stagePlan) assertMissionCirculation(movement);
      else assertOperationalCourts(movement);
      return { baseScale, operationalCourts: movement.operationalCourts,
        ...(stagePlan && { campaignPreflight: { forces:authored.length,courts:courts.length,
          journeys:movement.journeys.map(j=>({id:j.id,profiles:j.options[0].profiles.map(
            ({profile,passed,length,minimumWidth})=>({profile,passed,length,minimumWidth}))})),
          evidence:"compiled terrain and stationary roster before decoration" } }) };
    }
  }
  private async savePlan(
    spec: WorldSpec,
    layout: ReturnType<typeof planWorld>,
    structures: Structures,
    resolved?: DependencyResolution,
    prepared?: Awaited<ReturnType<WorldWorkspace["resources"]>>,
    preparedPreflight?: ReturnType<WorldWorkspace["preflightArchitecture"]>,
    captureSurface?: CaptureSurface,
  ) {
    const resources = prepared ?? await this.resources(spec, layout, structures, resolved);
    if (
      !resources.campaign &&
      (spec.landscape === "campaign" ||
        spec.decorBudget ||
        spec.zones.some((z) => z.style) ||
        structures.embankments.length ||
        structures.edges.some((edge) => edge.area) ||
        structures.facility.terraces.length)
    )
      throw Error("WORLD_CAMPAIGN_LANDSCAPE_REQUIRED");
    const preflight = preparedPreflight ?? this.preflightArchitecture(spec, layout, structures, resources, captureSurface);
    const payload = JSON.stringify({ spec, resources, layout });
    const planId = digest(payload),
      root = this.root();
    await fs.mkdir(root, { recursive: true });
    const draft = await fs.mkdtemp(path.join(root, "pending-"));
    try {
      await fs.writeFile(path.join(draft, "plan.json"), payload);
      await fs.rename(draft, path.join(root, planId)).catch(async (error) => {
        if (
          !["EEXIST", "ENOTEMPTY", "EPERM"].includes(error.code) ||
          (await fs.readFile(path.join(root, planId, "plan.json"), "utf8")) !== payload
        )
          throw error;
      });
    } finally {
      await fs.rm(draft, { recursive: true, force: true });
    }
    return {
      planId,
      mode: spec.mode,
      landscapeStories: await landscapeStories(spec),
      ...(spec.referenceDensity ? { referenceDensity: spec.referenceDensity, decorTarget: spec.decorTarget } : {}),
      zones: layout.zones.map((z, i) => ({
        id: z.id,
        center: z.center,
        tileSet: z.tileSet,
        blocks: layout.counts[i],
        ...(z.composition ? { composition: z.composition } : {}),
      })),
      routes: layout.routes,
      ...(layout.architecture ? { architecture: layout.architecture } : {}),
      ...(preflight || {}),
      ...(layout.freightArchitecture ? { freightArchitecture: layout.freightArchitecture } : {}),
      ...(layout.railways ? { railways: layout.railways.map(({ id, knots, length }) => ({ id, knots, length })) } : {}),
      ...(layout.railways?.some(rail => rail.interception) ? {interceptions:interceptionAccess(layout,spec.starts[0])} : {}),
      ...(spec.stages ? { stages: spec.stages } : {}),
      ...(layout.shoreRoad ? { shoreRoad: layout.shoreRoad } : {}),
      ...(layout.regionalMassif ? { regionalMassif: layout.regionalMassif } : {}),
      ...(layout.farmPlots ? { farmPlots: layout.farmPlots } : {}),
      ...(layout.decorGroups.length ? { decorGroups: layout.decorGroups } : {}),
      structures,
      ...(resources.campaign
        ? {
            landscape: {
              ...(resources.coverage ? {} : { decorBudget: resources.campaign.decorBudget }),
              zones: resources.campaign.zones.map(({ id, profile, style, materials, roles }) => ({
                id,
                profile,
                style,
                materials,
                requiredRoles: roles.map((r) => r.label),
              })),
              cliffs: resources.campaign.features.filter(f => f.strokes.length)
                .map(({ strokes, peak, rotation, ...feature }) => feature),
              ...(layout.zones.some(zone => zone.landform) ? {
                landforms: [
                  ...layout.zones.filter(zone => zone.landform === "plain")
                    .map(zone => ({ zone: zone.id, form: zone.landform })),
                  ...resources.campaign.features.filter(feature => feature.form)
                    .map(({ strokes, peak, rotation, ...feature }) => feature),
                ],
              } : {}),
            },
          }
        : {}),
      palettes: resources.sets.map((s) => ({ id: s.id, textures: s.textures })),
      ...(spec.sharedPalette ? { sharedPalette: spec.sharedPalette } : {}),
      ...(spec.blendNaturalBoundaries ? { blendNaturalBoundaries: true } : {}),
      ...(resources.coverage ? { decorCoverage: summarizeCoverage(resources.coverage) } : {}),
      gameBuild: resources.build,
    };
  }
  async layout(planId: string) {
    if (!/^[a-f0-9]{64}$/.test(planId)) throw Error("WORLD_INVALID_PLAN_ID");
    const payload = await fs.readFile(path.join(this.root(), planId, "plan.json"), "utf8");
    if (digest(payload) !== planId) throw Error("WORLD_STALE_PLAN");
    return planWorld(resolveWorldSpec(JSON.parse(payload).spec));
  }
  async build(planId: string, minimapMode: "terrain" | "native" = "terrain", signal?: AbortSignal,
    scope: "full" | "landscape" | "layout" = "full",retryAccent?:RetryAccent) {
    const landscapeOnly = scope === "landscape";
    const draftLayout = scope === "layout";
    const elapsedMs: Record<string, number> = {};
    const revalidationMs:Record<string,number>={};
    let priorCheck=0;
    const sampled=(key:string)=>{
      const now=performance.now();
      revalidationMs[key]=Math.round(now-priorCheck);
      priorCheck=now;
    };
    let started = performance.now();
    const finishStage = (stage: string) => {
      const now = performance.now();
      elapsedMs[stage] = Math.round(now - started);
      started = now;
    };
    if (!/^[a-f0-9]{64}$/.test(planId)) throw Error("WORLD_INVALID_PLAN_ID");
    signal?.throwIfAborted();
    const nativeMinimap = minimapMode === "native" ? this.nativeMinimap?.() : undefined;
    if (minimapMode === "native" && !nativeMinimap?.editor.configuration().available)
      throw Error("WORLD_NATIVE_MINIMAP_EDITOR_UNAVAILABLE");
    const parent = path.join(this.root(), planId);
    const payload = await fs.readFile(path.join(parent, "plan.json"), "utf8");
    if (digest(payload) !== planId) throw Error("WORLD_STALE_PLAN");
    const saved = JSON.parse(payload);
    const spec = resolveWorldSpec(saved.spec),
      layout = planWorld(spec);
    const structures = structureLayout(spec, layout);
    const architecture = layout.architecture;
    const courts = resolveOperationalCourts(architecture, structures);
    finishStage("layout");
    const legacy = legacyRoster(spec, saved.resources.generatorVersion);
    const resolveInputs = () => this.resources(spec, layout, structures, undefined,
      legacy ? saved.resources.generatorVersion : versionFor(spec));
    const resources = await resolveInputs();
    finishStage("resolveDependencies");
    if (digest(JSON.stringify({ spec, resources, layout })) !== planId)
      throw Error("WORLD_PLAN_INPUTS_CHANGED");
    const attempt = await fs.mkdtemp(path.join(parent, "build-"));
    try {
      const dir = path.join(attempt, "components"),
        archive = path.join(attempt, "world.SC2Map"),
        providers = this.providers();
      const foundation = await providers.document.plan({
        kind: "map",
        name: spec.name,
        destination: this.key(dir),
        dependencies: spec.dependencies,
        map: { width: spec.width, height: spec.height },
        terrain: { enabled: true, tileSet: spec.zones[0].tileSet, baseHeight: 4 },
      });
      await providers.document.create(foundation.id, false);
      finishStage("document");
      const surface = compileWorldSurface(
        spec,
        layout,
        resources.sets,
        resources.campaign,
        structures,
        resources.zonePalettes,
      );
      for (const [name, bytes] of surface.files) await fs.writeFile(path.join(dir, name), bytes);
      if (resources.sharedCatalog) {
        const catalogPath = "GameData/TerrainData.xml";
        const catalog = path.join(dir, "Base.SC2Data", catalogPath);
        const index = path.join(dir, "Base.SC2Data/GameData.xml");
        const components = path.join(dir, "ComponentList.SC2Components");
        await fs.mkdir(path.dirname(catalog), { recursive: true });
        await fs.writeFile(catalog, resources.sharedCatalog, { flag: "wx" });
        await fs.writeFile(index, gameDataIndexWithCatalog(await fs.readFile(index, "utf8"), catalogPath));
        await fs.writeFile(components, componentListWithGameData(await fs.readFile(components, "utf8")));
      }
      const copy = new Workspace(dir),
        state = parseState(surface.files);
      finishStage("surface");
      const lighting = regionalLighting(spec);
      const depthFog = lighting && regionalDepthFog(spec.zones[0].tileSet, spec.portLandscape?.lighting === "campaign");
      const nativeCatalogs = new Set([...implicitSc2CatalogFiles, ...await providers.catalogFiles()]);
      if (lighting) nativeCatalogs.add("lightdata.xml");
      // These stock catalogs are loaded implicitly from declared Blizzard packages.
      for (const file of [
        "actordata.xml",
        "modeldata.xml",
        "unitdata.xml",
        "abildata.xml",
        "waterdata.xml",
        "footprintdata.xml",
      ])
        nativeCatalogs.add(file);
      const browse = await prepareMissionCatalog(copy, providers.casc, foundation, nativeCatalogs);
      finishStage("catalog");
      const objects = PlacementDocument.create();
      const railSegments = layout.railways?.flatMap(route => route.segments) ?? [];
      const workYards = plannedWorkYards(layout);
      const freightBlocks = layout.freightArchitecture?.blocks ?? [];
      const addonChecks: {site:string; pad:ReturnType<typeof addonPad>; parent:number; radii:Map<number,number>}[]=[];
      const defenseReserved: { x: number; y: number; radius: number; passage?: true }[] =
        (layout.railways ?? []).flatMap(route => route.knots.map(({ x, y }) =>
          ({ x, y, radius: railClearWidth, passage: true })));
      defenseReserved.push(...(layout.architecture?.reservations.map(area => ({ ...area, passage: true as const })) ?? []));
      defenseReserved.push(...reserveCourtApproaches(courts));
      for (const terrace of structures.facility.terraces) {
        if (!terrace.accessProfiles?.length) continue;
        for (const stair of terrace.stairs) {
          const direction = facilitySides[stair.direction];
          for (let distance = -6; distance <= 6; distance++)
            defenseReserved.push({ x: stair.center.x + direction.x * distance,
              y: stair.center.y + direction.y * distance, radius: 2, passage: true });
        }
      }
      for (const yard of workYards) {
        const [from, to] = yard.approach.points;
        const steps = Math.ceil(Math.hypot(to.x-from.x,to.y-from.y));
        for (let i=0; i<=steps; i++) {
          const share = i/steps;
          defenseReserved.push({ x: from.x + share*(to.x-from.x), y: from.y + share*(to.y-from.y),
            radius:yard.approach.width/2, passage:true });
        }
      }

      const addGroundUnit = (catalogId: string, owner: number, point: Point2 & { rotation?: number }) => {
        const { x, y } = point;
        if (railDistance(point, railSegments) < railClearWidth)
          throw Error("WORLD_UNIT_ON_RAILWAY: " + catalogId + " " + x + "," + y);
        if (!insidePlayableBounds(spec.playableBounds, point))
          throw Error("WORLD_PLAYABLE_UNIT_OUT_OF_BOUNDS: " + catalogId + " " + x + "," + y);
        const terrain = state.heights.sample(point);
        if (!terrain.mask || !Number.isFinite(terrain.height))
          throw Error("WORLD_UNIT_REQUIRES_TERRAIN: " + catalogId + " " + x + "," + y);
        // Native ObjectUnit Position.Z is a terrain-relative height offset.
        return objects.add({ kind: "Unit", catalogId, owner, position: { x, y, z: 0 }, rotation: point.rotation });
      };
      const portUnits = surface.portUnits ?? placePortGarrisons(spec, layout, state);
      const authoredForces = (draftLayout || (scope === "full" && !legacy))
        ? placeArchitectureForces(spec, layout, structures, state) : [];
      const buildings = portUnits.filter(unit =>
        /^(CommandCenter|PlanetaryFortress|MercenaryFortress|SupplyDepot|MissileTurret|Factory|Barracks|GhostAcademy|Bunker|MercCompound|MineralField|VespeneGeyser|SiegeTankSieged|SiegeBreakerSieged)$/.test(unit.catalogId));
      const bases = buildings.filter(unit => /^(CommandCenter|PlanetaryFortress)$/.test(unit.catalogId));
      const economy = buildings.filter(unit => unit.catalogId === "MineralField").flatMap(deposit => {
        const base = bases.find(unit => unit.post === deposit.post && unit.site === deposit.site);
        return base ? [{ id: base.post ?? base.site, base, deposit }] : [];
      });
      const permanentFootprints = [
        ...buildings.map(unit => ({ ...unit, halfWidth: unit.radius / Math.SQRT2 })),
        ...authoredForces.filter(unit => unit.stationary),
      ];
      const placedGroups = new Map<string, number[]>();
      const individualCount = spec.architecture?.forces?.length ?? 0;
      const authoredIds = new Set(authoredForces.map((force, index) => {
        const id = addGroundUnit(force.catalogId, force.owner, force);
        if (index < individualCount) return id;
        const ids = placedGroups.get(force.group) ?? [];
        ids.push(id);
        placedGroups.set(force.group, ids);
        return id;
      }));
      defenseReserved.push(...authoredForces);
      for (const unit of portUnits) {
        addGroundUnit(unit.catalogId, unit.owner, unit);
        defenseReserved.push(unit);
      }
      defenseReserved.push(...portMiningLanes(portUnits, !!layout.architecture));
      for(const site of surface.signalTerraces) {
        addGroundUnit("SensorTower",0,site.tower);
        defenseReserved.push({...site.tower,radius:2.4});
        for(const [a,b] of [[site.crossing,site.landing],[site.landing,site.console]]) {
          const steps=Math.ceil(Math.hypot(a.x-b.x,a.y-b.y)/2);
          for(let i=0;i<=steps;i++)defenseReserved.push({x:a.x+(b.x-a.x)*i/steps,
            y:a.y+(b.y-a.y)*i/steps,radius:2,passage:true});
        }
      }
      const pointOnGround = ({ x, y }: Point2) => ({
        x,
        y,
        z: state.heights.sample({ x, y }).height,
      });
      for (const terminal of tarsonisRailTerminals(layout))
        objects.addPoint({ name: terminal.route + "_" + terminal.end, position: pointOnGround(terminal.point) });
      const starts = spec.starts.map((name) => {
        const zone = layout.zones.find(zone => zone.id === name)!;
        const base = spec.templeAssault && surface.jungleSites.find(site => site.zone === name);
        return objects.addPoint({ name, type: "StartLoc", position: pointOnGround(base ? base.center : zone.center) });
      });
      const shrine = surface.jungleSites.find(site => site.zone === spec.objective && site.role === "sanctuary");
      const templeWalk = spec.templeAssault && surface.jungleWaterworks?.complexes[0]?.walk;
      if (spec.templeAssault && !templeWalk) throw Error("WORLD_TEMPLE_ASSAULT_NO_COURT");
      const temple = templeWalk ? {
        x: (templeWalk[0].x + templeWalk[1].x) / 2,
        y: (templeWalk[0].y + templeWalk[1].y) / 2,
      } : undefined;
      const goal = temple ?? (shrine ? { x: shrine.entrance.x + 5 * shrine.forward.x,
        y: shrine.entrance.y + 5 * shrine.forward.y } : layout.zones.find((z) => z.id === spec.objective)?.center);
      if (goal && !spec.portLandscape) {
        if (!insidePlayableBounds(spec.playableBounds, goal)) throw Error("WORLD_PLAYABLE_OBJECTIVE_OUT_OF_BOUNDS");
        objects.addPoint({ name: temple ? "TempleLock" : spec.objective!, position: pointOnGround(goal) });
        defenseReserved.push({ ...goal, radius: temple ? 5.5 : 3, passage: true });
      }
      const roster: number[] = [];
      for (const [i, start] of spec.starts.entries()) {
        const p = layout.zones.find((z) => z.id === start)!.center;
        if (spec.mode === "ladder") {
          const sign = i === 0 ? 1 : -1;
          for (const site of [p, layout.expansions[i]])
            for (const offset of [
              [-5, 5],
              [-3, 6],
              [-1, 7],
              [1, 7],
              [3, 6],
              [5, 5],
              [-6, 3],
              [6, 3],
              [-7, -4],
              [7, -4],
            ]) {
              const x = site.x + offset[0] * sign,
                y = site.y + offset[1] * sign;
              addGroundUnit(offset[1] < 0 ? "VespeneGeyser" : "MineralField", 0, { x, y });
              defenseReserved.push({ x, y, radius: offset[1] < 0 ? 2 : 1.25 });
            }
        } else if (!spec.templeAssault && !spec.portLandscape) {
          const g=surface.defense?.bases.find(b=>b.id===start)?.gates[0];
          const expedition = surface.jungleSites.find(site => site.zone === start && site.role === "expedition");
          const arrival = expedition && { x: expedition.entrance.x + 4 * expedition.forward.x,
            y: expedition.entrance.y + 4 * expedition.forward.y };
          const position = g?.top ?? arrival ?? p;
          if (spec.missionLead) {
            const leader = placedGroups.get(spec.missionLead);
            if (!landscapeOnly && leader?.length !== 1) throw Error("WORLD_MISSION_LEAD_PLACEMENT: " + spec.missionLead);
            if (leader?.length) roster.push(leader[0]);
          } else {
            roster.push(addGroundUnit("Marine", i + 1, position));
            defenseReserved.push({ ...position, radius: 1.25, passage: true });
          }
        }
      }
      const miningOrders: ReturnType<typeof assignMinerals> = [];
      const jungleUnits = jungleSiteUnits(surface.jungleSites);
      const junglePlacements = new Map(surface.jungleSites.map(site => [site.zone, jungleSiteUnits([site]).map(unit => {
        const { catalogId, owner, radius, x, y } = unit;
        defenseReserved.push({ x, y, radius });
        return { ...unit, id: addGroundUnit(catalogId, owner, { x, y }) };
      })]));
      let templeAssault: TempleAssaultBinding | undefined;
      let templeRescue: { point: Point2; ids: number[] } | undefined;
      if (spec.templeAssault && temple) {
        const { targets, reserve, rescue, holdSeconds, waveSeconds, waveCount, gateRelays } = spec.templeAssault;
        const unitsAt = (zone: string) => junglePlacements.get(zone) ?? [];
        const siteAt = (zone: string) => {
          const site = surface.jungleSites.find(site => site.zone === zone);
          if (!site) throw Error("WORLD_TEMPLE_ASSAULT_SITE_MISSING: " + zone);
          return site;
        };
        const place = (zone: string, anchor: Point2, radius: number, clearance = radius) => {
          const site = siteAt(zone);
          const { x, y } = site.forward;
          const bounds = spec.playableBounds ?? { left: 0, bottom: 0, right: spec.width, top: spec.height };
          const center = state.heights.sample(anchor);
          const candidates = [0, -2.8, 2.8, -4.6, 4.6, -6.5, 6.5].flatMap(side =>
            [0, -2.4, -4.2, -6.0, 2.2, 4.0].filter(along => along || side).map(along => ({
              x: anchor.x + x * along - y * side,
              y: anchor.y + y * along + x * side,
            })));
          const position = candidates.find(p => {
            const sample = state.heights.sample(p);
            if (p.x < bounds.left + 2 || p.x > bounds.right - 2 ||
                p.y < bounds.bottom + 2 || p.y > bounds.top - 2 ||
                (sample.mask & 255) !== 1 || Math.abs(sample.height - center.height) > 1.7 || sample.slope > .34 ||
                riverDepth(p.x, p.y, structures) >= .1 ||
                defenseReserved.some(other => Math.hypot(p.x - other.x, p.y - other.y) < other.radius + clearance))
              return false;
            return [p, { x: p.x + .7, y: p.y }, { x: p.x - .7, y: p.y },
              { x: p.x, y: p.y + .7 }, { x: p.x, y: p.y - .7 }].every(q =>
              !((state.visibility?.raw(Math.floor(q.x), Math.floor(q.y)) ?? 0) & 5));
          });
          if (!position) throw Error("WORLD_TEMPLE_ASSAULT_UNIT_CLEARANCE: " + zone);
          defenseReserved.push({ ...position, radius });
          return position;
        };
        const headquarters = unitsAt(spec.starts[0]).find(unit => unit.catalogId === "CommandCenter");
        if (!headquarters) throw Error("WORLD_TEMPLE_ASSAULT_HEADQUARTERS_MISSING");
        const start = siteAt(spec.starts[0]);
        const forces = ["SiegeTank", "Marauder", "Marauder", ...Array<string>(8).fill("Marine")];
        for (const id of forces) {
          const position = place(start.zone, start.apron, id === "SiegeTank" ? 1.45 : .85);
          roster.push(addGroundUnit(id, 1, position));
        }
        const forts = [...targets, ...(reserve ? [reserve] : [])].map(zone => {
          const site = siteAt(zone);
          const nexus = unitsAt(zone).find(unit => unit.catalogId === "Nexus");
          if (!nexus) throw Error("WORLD_TEMPLE_ASSAULT_NEXUS_MISSING: " + zone);
          const rally = place(zone, site.apron, 1.9);
          const guards = site.halfWidth >= 16 ? ["Immortal", "Stalker", "Stalker", "Zealot", "Zealot"] :
            ["Stalker", "Stalker", "Zealot", "Zealot"];
          for (const id of guards) addGroundUnit(id, 2, place(zone, site.apron, id === "Immortal" ? 1.35 : .9));
          return { id: nexus.id, zone, x: nexus.x, y: nexus.y, rally, reserve: zone === reserve };
        });
        if (rescue) {
          const site = siteAt(rescue);
          const squad = ["Marine", "Marine", "Marauder"].map(id => {
            const position = place(rescue, site.center, .75);
            return { position, id: addGroundUnit(id, 0, position) };
          });
          templeRescue = { point: squad[0].position, ids: squad.map(unit => unit.id) };
        }
        for (const units of junglePlacements.values()) miningOrders.push(...assignMinerals(
          units.filter(unit => unit.catalogId === "SCV" || unit.catalogId === "Probe"),
          units.filter(unit => unit.catalogId === "MineralField"),
        ));
        const precinct = surface.jungleWaterworks?.precinct;
        const outposts = precinct?.outposts.map(post => {
          for (const [catalogId, position, radius] of [
            ["PhotonCannon", post.cannon, 1.45],
            ...post.guards.map((position, i) => [i === 0 ? "Stalker" : "Zealot", position, .9] as const),
          ] as const) {
            defenseReserved.push({ ...position, radius });
            addGroundUnit(catalogId, 2, position);
          }
          defenseReserved.push({ ...post.pylon, radius: 1.35 });
          return { ...post.pylon, id: addGroundUnit("Pylon", 2, post.pylon) };
        });
        const approach = precinct && {
          road: templeWalk![2], gate: templeWalk![1],
          reinforcements: place(start.zone, start.apron, 1.7),
        };
        let accessRelays: TempleAssaultBinding["accessRelays"];
        if (gateRelays) {
          const { from, to } = gateRelays.guarded;
          const index = precinct?.outposts.findIndex(post => post.road.includes(from) && post.road.includes(to)) ?? -1;
          const outpost = precinct?.outposts[index];
          const pylon = outposts?.[index];
          if (!outpost || !pylon) throw Error("WORLD_TEMPLE_ACCESS_OUTPOST_MISSING");
          const refuge = siteAt(gateRelays.refuge);
          accessRelays = {
            seconds: gateRelays.seconds,
            sites: [
              { position: refuge.center, radius: 4.5 },
              { position: outpost.center, radius: 4.5, pylon: pylon.id },
            ],
          };
          for (const site of accessRelays.sites)
            defenseReserved.push({ ...site.position, radius: site.radius, passage: true });
        }
        templeAssault = { headquarters, temple, forts, holdSeconds, waveSeconds, waveCount, approach, outposts, accessRelays };
      }
      if (surface.redstoneCauseway) {
        const { approach } = surface.redstoneCauseway;
        for (const [i, b] of approach.slice(1).entries()) {
          const a = approach[i];
          const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y));
          for (let step = 0; step <= steps; step++) {
            const t = step / steps;
            defenseReserved.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t,
              radius: 1.6, passage: true });
          }
        }
      }
      for (const arm of surface.redstoneLavaArms?.arms ?? []) {
        defenseReserved.push(...arm.crossing.deck.map(p => ({ ...p, radius: 1.8, passage: true as const })));
      }
      const captureSites = new Set(layout.campaignRelays?.filter(relay => relay.captureGarrison).map(relay => relay.id));
      const garrisonDefenders = new Map<string, { objectId: number; catalogId: string; position: Point2 }[]>();
      let regionalHeadquarters: number | undefined;
      const regionalMission = !!surface.defense && spec.zones[0].tileSet !== "MarSara";
      const commander = (base:string) => spec.zones.find(zone=>zone.id===base)?.commander;
      const terranOwner = (base:string) => commander(base)==="opponent" ? 2 : Math.max(1,spec.starts.indexOf(base)+1);
      for (const b of surface.defense?.bases ?? []) {
        const terran = b.faction === "terran";
        const owner = terran ? terranOwner(b.id) :
          regionalMission ? 15 : starts.length + 1;
        const townHall = addGroundUnit(b.townHall, owner, b.center);
        if (terran && owner === 1 && spec.zones[0].tileSet !== "MarSara" &&
            (spec.zones[0].tileSet !== "Tarsonis" || b.id === spec.starts[0])) regionalHeadquarters = townHall;
        defenseReserved.push({...b.center,radius:4.2});
        const fields = b.minerals.map(p => ({ ...p, id: addGroundUnit("MineralField", 0, p) }));
        for (const p of fields) {
          defenseReserved.push({...p,radius:1.6},{x:(p.x+b.center.x)/2,y:(p.y+b.center.y)/2,radius:2.0});
        }
        for (const gate of b.gates) defenseReserved.push(
          { ...gate.center, radius: 4, passage: true },
          { ...gate.landing, radius: 3, passage: true },
          { ...gate.top, radius: 3, passage: true },
        );
        const guards: { objectId: number; catalogId: string; position: Point2 }[] = [];
        const radii = new Map<number,number>();
        let parent=0;
        for (const [index,s] of b.support.entries()) {
          const objectId = addGroundUnit(s.id, s.neutral ? 0 : owner, s.position);
          if (s.id==="Barracks") parent=objectId;
          if (b.supportRadii) radii.set(objectId,b.supportRadii[index]);
          if (captureSites.has(b.id) && (s.id === "SpineCrawler" || s.id === "SporeCrawler"))
            guards.push({ objectId, catalogId: s.id, position: s.position });
          defenseReserved.push({...s.position,radius:2.5});
          if (s.id === "VespeneGeyser") {
            defenseReserved.push({ x: (s.position.x + b.center.x) / 2, y: (s.position.y + b.center.y) / 2,
              radius: 1.5, passage: true });
          }
        }
        if (b.addon) {
          defenseReserved.push({...b.addon,passage:true});
          addonChecks.push({site:b.id,pad:b.addon,parent,radii});
        }
        for (const unit of b.garrison ?? []) {
          const objectId = addGroundUnit(unit.id, owner, unit.position);
          if (captureSites.has(b.id)) guards.push({ objectId, catalogId: unit.id, position: unit.position });
          defenseReserved.push({ ...unit.position, radius: unit.radius + .6 });
        }
        if (guards.length) garrisonDefenders.set(b.id, guards);
        const workers = b.workers.map(p => ({ ...p, id: addGroundUnit(terran ? "SCV" : "Drone", owner, p) }));
        if (terran || spec.zones[0].tileSet !== "MarSara")
          miningOrders.push(...assignMinerals(workers, fields));
      }
      const tarsonisPosts = [];
      if (spec.railInterchanges) for (const post of tarsonisForwardPosts(layout)) {
        const terran = post.faction === "terran";
        const isDryPad = (point: Point2, radius: number) => {
          const ground = state.heights.sample(point);
          const samples = [point, { x: point.x + radius, y: point.y + radius },
            { x: point.x - radius, y: point.y - radius }, { x: point.x - radius, y: point.y + radius },
            { x: point.x + radius, y: point.y - radius }];
          return ground.slope < .32 && freightBlockClearance(freightBlocks, point) > radius + .5 &&
            samples.every(p => insidePlayableBounds(spec.playableBounds, p) &&
            riverDepth(p.x, p.y, structures) < .08 && (state.heights.sample(p).mask & 255) === (ground.mask & 255) &&
            Math.abs(state.heights.sample(p).height - ground.height) < .58) &&
            defenseReserved.every(p => Math.hypot(p.x - point.x, p.y - point.y) >= p.radius + radius);
        };
        const position = post.choices.find(({ anchor, guard }) =>
          isDryPad(anchor, terran ? 1.65 : .85) && guard.every(p => isDryPad(p, .85)));
        if (!position) continue;
        const owner = terran ? terranOwner(post.base) : 15;
        const squad = [
          { catalogId: terran ? "Bunker" : "Roach", position: position.anchor, radius: terran ? 2.3 : 1.35 },
          ...position.guard.map(p => ({ catalogId: terran ? "Marine" : "Zergling", position: p, radius: 1.1 })),
        ];
        const units = squad.map(({ catalogId, position: at, radius }) => {
          defenseReserved.push({ ...at, radius });
          return { catalogId, position: at, id: addGroundUnit(catalogId, owner, at) };
        });
        tarsonisPosts.push({ base: post.base, faction: post.faction, owner, gate: position.gate, units });
      }
      let neutralRailStation;
      if (spec.districtDrainage) {
        const pads = structures.railScenes.filter(s=>!s.atCrossing && !s.architecture && s.kind!=="cut")
          .sort((a,b)=>Number(!!b.neutralStation)-Number(!!a.neutralStation));
        for (const pad of pads) {
          const crew=fitNeutralRailStation(pad,(p,r)=>{
            if (railDistance(p,railSegments)<railClearWidth+r+1 || freightPlanClearance(layout.freightArchitecture,p) < r + 1 ||
              layout.routes.some(road=>routeEdgeDistance(p,road)<r+1) ||
              defenseReserved.some(q=>Math.hypot(q.x-p.x,q.y-p.y)<q.radius+r+.5)) return false;
            const center=state.heights.sample(p);
            return [-r,0,r].every(dx=>[-r,0,r].every(dy=>{
              const at={x:p.x+dx,y:p.y+dy},sample=state.heights.sample(at);
              return insidePlayableBounds(spec.playableBounds,at) && (sample.mask&255)===1 &&
                Math.abs(sample.height-center.height)<.3 && riverDepth(at.x,at.y,structures)<.05 &&
                !((state.visibility?.raw(Math.floor(at.x),Math.floor(at.y))??0)&5);
            }));
          });
          if (!crew) continue;
          for(const s of structures.railScenes) s.neutralStation=s===pad;
          const units=crew.map(({id,position,radius})=>{
            defenseReserved.push({...position,radius:radius+.5});
            return {catalogId:id,position,objectId:addGroundUnit(id,0,position)};
          });
          neutralRailStation={center:pad.center,street:pad.street,owner:0,units};
          break;
        }
        if (!neutralRailStation) throw Error("WORLD_DISTRICT_NEUTRAL_STATION_CLEARANCE");
      }
      if (spec.districtDrainage) {
        const base=surface.defense!.bases.find(b=>b.id===spec.starts[0])!;
        const yard=base.gates[0].landing;
        const spaces=[];
        for (let dy=-13;dy<=13;dy+=2) for (let dx=-13;dx<=13;dx+=2)
          spaces.push({x:yard.x+dx,y:yard.y+dy});
        spaces.sort((a,b)=>Math.hypot(a.x-yard.x,a.y-yard.y)-Math.hypot(b.x-yard.x,b.y-yard.y));
        for (const catalogId of ["Diamondback","Marine","Marine","Marine"]) {
          const radius=catalogId==="Diamondback" ? 1.65 : .85;
          const spot=spaces.find(p=>insidePlayableBounds(spec.playableBounds,p) && (state.heights.sample(p).mask & 255)===1 &&
              state.heights.sample(p).slope<.26 && riverDepth(p.x,p.y,structures)<.05 &&
              freightBlockClearance(freightBlocks, p)>radius+.5 &&
              !((state.visibility?.raw(Math.floor(p.x),Math.floor(p.y)) ?? 0) & 5) &&
              defenseReserved.every(q=>Math.hypot(p.x-q.x,p.y-q.y)>q.radius+radius+.5));
          if (!spot) throw Error("WORLD_DISTRICT_STARTING_FORCE_CLEARANCE");
          roster.push(addGroundUnit(catalogId,1,spot));
          defenseReserved.push({...spot,radius});
        }
      }
      const measurements = new ModelMeasurements(copy, providers.casc);
      const palette = new DecorPalette(browse, measurements, undefined, true);
      const localLights = spec.architecture?.localLights ?? [];
      const placedLocalLights: { actor: string; asset: string; x: number; y: number; z: number; purpose: string }[] = [];
      const access = surface.defense?.access;
      const rescueUnits = access?.rescue.map(({ catalogId, position }) => {
        defenseReserved.push({ ...position, radius: 2 });
        return addGroundUnit(catalogId, 0, position);
      });
      const outposts: { zone: string; position: { x: number; y: number } }[] = [];
      const { assembled, decoration, sightModels, gates, relays, baseScenes, baseYards, yardMarkings, routeYard, canyonLava, architecturePreflight } = await browse.withSnapshot(async () => {
        const assembled = await structureObjects(
          structures,
          palette,
          pointOnGround,
          traceFacilityFloorJoints(structures, state),
        );
        const perimeterProps = new Map(await Promise.all([...new Set(structures.eastPerimeter.map(prop => prop.actor))]
          .map(async id => [id, await palette.resolve({ id, variation: 0, preview: false })] as const)));
        for (const prop of structures.eastPerimeter) {
          const actor = perimeterProps.get(prop.actor)!;
          const { width, depth } = actor.measured.measurement.dimensions;
          const scale = Math.min(1, 7.5 / Math.max(width, depth));
          assembled.objects.push({ kind: "Doodad", catalogId: actor.actor.id, position: pointOnGround(prop),
            rotation: prop.rotation, variation: 0, scale: { x: scale, y: scale, z: scale }, flags: { HeightAbsolute: "1" } });
          defenseReserved.push({ ...prop, radius: Math.max(1.1, scale * Math.max(width, depth) / 2) });
        }
        const nativeLights = new Map(await Promise.all([...new Set(localLights.map(light => light.actor))]
          .map(async id => [id, await palette.resolveOmniLight(id)] as const)));
        for (const { actor, at, heightAboveGround, purpose } of localLights) {
          const light = nativeLights.get(actor)!;
          const ground = pointOnGround(at);
          const position = { ...ground, z: ground.z + heightAboveGround };
          assembled.objects.push({ kind: "Doodad", catalogId: light.id, position,
            variation: 0, rotation: 0, flags: { HeightAbsolute: "1" } });
          placedLocalLights.push({ actor: light.id, asset: light.asset, ...position, purpose });
        }
        if (access) {
          for (const prop of access.props) {
            await palette.resolve({ id: prop.catalogId, variation: 0, preview: false });
            const { position, rotation, scale, catalogId } = prop;
            assembled.objects.push({ kind: "Doodad", catalogId,
              position: pointOnGround(position), rotation, scale: { x: scale, y: scale, z: scale }, variation: 0 });
            defenseReserved.push({ ...position, radius: 1.5 });
          }
        }
        const tileSet = spec.zones[0].tileSet;
        if (surface.defense && (tileSet === "Agria" || tileSet === "Redstone")) {
          for (const prop of regionalBaseProps(tileSet, surface.defense.bases)) {
            const { position, catalogId, rotation, scale } = prop;
            const cell = state.heights.sample(position);
            if (!cell.mask || cell.slope > .32 ||
                layout.routes.some(route => routeEdgeDistance(position, route) < 1.1)) continue;
            const actor = await palette.resolve({ id: catalogId, variation: 0, preview: false });
            const { width, depth } = actor.measured.measurement.dimensions;
            const radius = Math.max(.55, Math.hypot(width, depth) * scale * .38);
            if ([...assembled.reserved, ...defenseReserved].some(p =>
              Math.hypot(position.x - p.x, position.y - p.y) < radius + p.radius)) continue;
            assembled.objects.push({ kind: "Doodad", catalogId, position: pointOnGround(position),
              rotation, scale: { x: scale, y: scale, z: scale }, variation: 0 });
            defenseReserved.push({ ...position, radius });
          }
        }
        for (const zone of layout.zones.filter(zone => zone.defensePost)) {
          const candidates = [5.75, 7.75, 9.75].flatMap(distance => Array.from({ length: 16 }, (_, i) => {
            const angle = i * Math.PI / 8;
            const snap = (v: number) => Math.floor(v) + .5;
            return { x: snap(zone.center.x + Math.cos(angle) * distance),
              y: snap(zone.center.y + Math.sin(angle) * distance) };
          }));
          const bounds = spec.playableBounds ?? { left: 0, bottom: 0, right: spec.width, top: spec.height };
          const occupied = [...assembled.reserved, ...defenseReserved];
          const position = candidates.find(p => {
            if (p.x < bounds.left + 4 || p.x > bounds.right - 4 || p.y < bounds.bottom + 4 || p.y > bounds.top - 4)
              return false;
            const cell = state.heights.sample(p);
            return cell.mask && cell.slope < .23 && riverDepth(p.x, p.y, structures) < .1 &&
              layout.routes.every(route => routeEdgeDistance(p, route) > 2.4) &&
              occupied.every(q => Math.hypot(p.x - q.x, p.y - q.y) >= q.radius + 2.5);
          });
          if (!position) throw Error("WORLD_DEFENSE_POST_NO_FOOTING: " + zone.id);
          addGroundUnit("Bunker", 1, position);
          defenseReserved.push({ ...position, radius: 2.7 });
          outposts.push({ zone: zone.id, position });
        }
        const bounds = spec.playableBounds ?? { left: 0, bottom: 0, right: spec.width, top: spec.height };
        const startCenter = layout.zones.find(zone => zone.id === spec.starts[0])!.center;
        const relays = layout.campaignRelays?.map(relay => {
          const { x, y } = relay.position;
          const facing = Math.atan2(startCenter.y - y, startCenter.x - x);
          const candidates = [4.5, 6, 7.5].flatMap(distance => Array.from({ length: 16 }, (_, i) => {
            const side = i % 2 ? -(i + 1) / 2 : i / 2;
            const angle = facing + side * Math.PI / 8;
            return { x: x + distance * Math.cos(angle), y: y + distance * Math.sin(angle) };
          }));
          const placeRoster = (roster: string[] | undefined, player: number) => roster?.map(catalogId => {
            const position = candidates.find(point => {
              if (point.x < bounds.left + 1 || point.x > bounds.right - 1 ||
                point.y < bounds.bottom + 1 || point.y > bounds.top - 1) return false;
              const cell = state.heights.sample(point);
              const flags = state.visibility?.raw(Math.floor(point.x), Math.floor(point.y)) ?? 0;
              return cell.mask && !(flags & 5) && cell.slope <= .34 &&
                freightBlockClearance(freightBlocks, point) > 1.6 &&
                riverDepth(point.x, point.y, structures) < .1 &&
                [...assembled.reserved, ...defenseReserved].every(other =>
                  Math.hypot(point.x - other.x, point.y - other.y) >= other.radius + 1.1);
            });
            if (!position) throw Error("WORLD_RELAY_UNIT_NO_FOOTING: " + relay.id + "/" + catalogId);
            defenseReserved.push({ ...position, radius: 1.1 });
            return { objectId: addGroundUnit(catalogId, player, position), catalogId, position };
          });
          const guards = relay.captureGarrison ? garrisonDefenders.get(relay.id) : placeRoster(relay.defenders, 15);
          const reinforcementUnits = placeRoster(relay.reinforcements, 0);
          return { ...relay, ...(guards ? { guards } : {}), ...(reinforcementUnits ? { reinforcementUnits } : {}) };
        });
        const baseScenes = resources.campaign && surface.defense
          ? await placeRegionalBaseScenes(surface.defense.bases, spec, layout, state, structures,
            palette, [...assembled.reserved, ...defenseReserved, ...redstoneWaysideAisles(surface.redstoneWaysides),
              ...roadsideAisles(surface.roadsideYards, surface.redstoneDrainage).map(p => ({ ...p, passage: true as const }))], true)
          : undefined;
        if (baseScenes) {
          const objective = baseScenes.objective;
          for (const scene of [...baseScenes.scenes,
            objective?.status === "placed" ? objective : undefined, baseScenes.routeLandmark]) {
            if (!scene) continue;
            for (const { catalogId, position, rotation, scale, variation } of scene.members)
              assembled.objects.push({ kind: "Doodad", catalogId, position: pointOnGround(position), rotation,
                scale: { x: scale, y: scale, z: scale }, variation, flags: { HeightAbsolute: "1" } });
          }
          defenseReserved.push(...baseScenes.reservations);
        }
        const baseYards = resources.campaign && surface.defense
          ? paintRegionalBaseYards(surface.defense.bases, baseScenes?.scenes ?? [], spec, layout, state,
            structures, surface.textureBanks)
          : [];
        const yardMarkings = await placeRegionalYardMarkings(baseYards, state, palette,
          [...assembled.reserved, ...defenseReserved]);
        const routeYard = baseScenes?.routeLandmark
          ? paintRegionalRouteYard(baseScenes.routeLandmark, spec, layout, state, structures, surface.textureBanks)
          : undefined;
        if (baseYards.length || routeYard) {
          for (const key of ["t3TextureMasks", "t3SyncTextureInfo"])
            await fs.writeFile(path.join(dir, key), state.sources.get(key)!);
        }
        assembled.objects.push(...yardMarkings.map(mark => mark.object));
        const onRailway = assembled.objects.find(({ position }) => railDistance(position, railSegments) < railClearWidth);
        if (onRailway) throw Error("WORLD_STRUCTURE_ON_RAILWAY: " + onRailway.catalogId);
        if (layout.interchanges?.length) {
          await palette.resolve({ id: interchangeActor, variation: 0, preview: false });
          for (const interchange of layout.interchanges) {
            const scene = railInterchangeScene(interchange, pointOnGround);
            assembled.objects.push(scene.object);
            assembled.reserved.push(...scene.reserved);
          }
        }
        objects.addMany(assembled.objects);
        const gates = assembled.doors.map((p) => ({
          position: p,
          id: addGroundUnit("SupplyDepot", 1, p),
        }));
        const arms = surface.redstoneLavaArms;
        const canyonLava = planCanyonLava(spec, layout, state, structures, surface.redstoneWaysides, arms?.covers);
        const liquid = arms || canyonLava
          ? (x: number, y: number) => arms?.contains(x, y) === true || canyonLava?.contains(x, y) === true
          : undefined;
        const templeWalls = surface.jungleWaterworks?.complexes.flatMap(complex => complex.walls) ?? [];
        const sceneryBlocked = portSceneryBlockers(layout);
        const pathBlocked = templeWalls.length || sceneryBlocked || surface.portSurfaceWorks.length ? (x: number, y: number) =>
          templeWallBlocks({ x, y }, templeWalls) || sceneryBlocked?.(x, y) === true ||
          portSurfaceWorkBlocks({ x, y }, surface.portSurfaceWorks) || liquid?.(x, y) === true : liquid;
        const pathing = worldPathing(spec, structures, pathBlocked);
        await fs.writeFile(path.join(dir, pathingFiles.noPathing), pathing);
        const water = [...waterOperations(spec, structures), ...(arms?.operations ?? []), ...(canyonLava?.operations ?? [])];
        if (water.length || lighting) {
          const terrain = new TerrainWorkspace(copy, browse);
          const planned = await terrain.plan({ operations: [
            ...water,
            ...(lighting?.op === "lighting.preset" ? [lighting, { op: "lighting.assign" as const, id: lighting.id }] :
              lighting ? [lighting] : []),
            ...portDistrictLights(spec, layout),
          ] });
          if (!planned.valid) throw Error((lighting ? "WORLD_LANDSCAPE_INVALID: " : "WORLD_WATER_INVALID: ") + JSON.stringify(planned.issues));
          const result = await terrain.apply(planned.id, {
            dryRun: false,
            stage: false,
            backup: false,
          });
          if (!result.accepted) throw Error(lighting ? "WORLD_LANDSCAPE_APPLY_FAILED" : "WORLD_WATER_APPLY_FAILED");
          if (depthFog) {
            const terrainData = path.join(dir, "Base.SC2Data/GameData/TerrainData.xml");
            const catalog = new LightingCatalog(await fs.readFile(terrainData, "utf8"), "CTerrain");
            await fs.writeFile(terrainData, catalog.depthFog(spec.zones[0].tileSet, depthFog), "utf8");
          }
        }
        finishStage("structuresAndWater");
        let architecturePreflight;
        const hasShoreDressing = structures.pools.some(pool => pool.shore?.length);
        let shoreWater: ReturnType<typeof sampleArchitectureWater>["waterCells"];
        if (hasShoreDressing && !architecture)
          shoreWater = sampleArchitectureWater(plannedTerrain(spec, structures, state.sources)).waterCells;
        const courtFloors: CourtFloor[] = [];
        if (architecture) {
          signal?.throwIfAborted();
          const files = new Map(state.sources);
          files.set(pathingFiles.noPathing, pathing);
          const changedComponents = [
            ...(baseYards.length || routeYard ? ["t3TextureMasks", "t3SyncTextureInfo"] : []),
            ...(water.length ? ["t3Water", "Base.SC2Data/GameData/WaterData.xml", pathingFiles.cliffBlocking,
              pathingFiles.deepWater] : []),
          ];
          await Promise.all(changedComponents.map(async file => {
            try { files.set(file, await fs.readFile(path.join(dir, file))); }
            catch (error) {
              if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
              files.delete(file);
            }
          }));
          // Scope filtering later removes supplemental units in scenery and layout builds.
          const units = scope === "full"
            ? architecturePlacements(objects.list(), spec.width, spec.height).filter(unit => unit.kind === "Unit")
            : authoredForces.map(unit => ({ ...unit, id: unit.catalogId }));
          const baseScale = landscapeOnly ? [] : auditBaseScale(spec, layout, structures, units);
          const terrain = parseState(files);
          if (hasShoreDressing) shoreWater = sampleArchitectureWater(terrain).waterCells;
          const movement = auditMissionArchitecture(spec, architecture, terrain,
            [...assembled.reserved, ...permanentFootprints], [], lighting?.id, economy, structures.facility.terraces,
            courts, landscapeOnly ? undefined : units, floor => courtFloors.push(floor));
          assertMissionCirculation(movement);
          const file = path.join(attempt, "Architecture-Preflight.json");
          await fs.writeFile(file, JSON.stringify({ ...movement, stage: "beforeDecoration", planId, baseScale }));
          architecturePreflight = this.key(file);
          finishStage("architecturePreflight");
        }
        const decoration = await worldDecor(
          spec,
          layout,
          structures,
          palette,
          state,
          resources.campaign,
          assembled.objects.map((o) => o.catalogId),
          [...assembled.reserved,...defenseReserved],
          resources.coverage,
          surface.ridges,
          baseYards.length > 0,
          surface.redstoneTalus,
          surface.redstoneCanyons,
          surface.agriaForestCrests,
          surface.redstoneWaysides,
          surface.ruralWoodland,
          surface.roadsideYards,
          surface.redstoneDrainage,
          liquid,
          arms?.shoreline,
          surface.jungleSites,
          surface.jungleStonework,
          surface.jungleWaterworks,
          surface.jungleExpedition,
          protectCourtFloors(courtFloors),
          shoreWater,retryAccent,
        );
        objects.addMany(decoration.placements);
        const sightModels=sightAssets(palette,decoration.measuredActor);
        if(spec.architecture?.referenceMode)await warmSightAssets(objects.list(),sightModels,signal);
        return { assembled, decoration, sightModels, gates, relays, baseScenes, baseYards, yardMarkings, routeYard, canyonLava, architecturePreflight };
      });
      const decor = decoration.placements;

      const scenicTypes = new Set(decoration.scenicTypes);
      if (resources.coverage) {
        const placed = decoration.qualifyingTypes.length;
        if (placed < resources.coverage.minimum)
          throw Error(
            "WORLD_DECOR_REFERENCE_SHORTFALL: " +
              JSON.stringify({
                ...summarizeCoverage(resources.coverage),
                placed,
              }),
          );
      } else if (resources.campaign) {
        const { min, max } = resources.campaign.decorBudget;
        if (scenicTypes.size < min || scenicTypes.size > max)
          throw Error(
            "WORLD_CAMPAIGN_DECOR_BUDGET: " + scenicTypes.size + " expected " + min + ".." + max,
          );
      }
      if (scope !== "full") for (const object of objects.list()) {
        if (object.id === undefined || object.kind === "ObjectDoodad" ||
            (draftLayout && (authoredIds.has(object.id) || starts.includes(object.id)))) continue;
        objects.remove(object.id);
      }
      const stages = spec.stages?.map((stage, index, stages) => {
        let escort;
        if (scope === "full" && stage.escortGroup) {
          const ids = placedGroups.get(stage.escortGroup);
          if (ids?.length !== 1) throw Error("WORLD_ESCORT_NOT_PLACED: " + stage.escortGroup);
          const from = index ? stages[index - 1].zone : spec.starts[0];
          escort = { id: ids[0], points: escortWaypoints([from, ...(stage.via ?? []), stage.zone], layout.routes) };
        }
        const ids = stage.clearGroup && scope === "full" ? placedGroups.get(stage.clearGroup) : undefined;
        if (scope === "full" && stage.clearGroup && !ids?.length)
          throw Error("WORLD_STAGE_GROUP_NOT_PLACED: " + stage.clearGroup);
        const waves = scope === "full" ? stage.waves?.map(wave => ({
          ...wave, points: escortWaypoints([wave.from, ...wave.through, stage.zone], layout.routes),
        })) : undefined;
        return { ...spec.missionPack!.mechanics.find(m => m.id === stage.mechanic)!, ...stage, escort, waves,
          point: layout.zones.find(z => z.id === stage.zone)!.center, ...(ids && { clearUnitIds: ids,
            hostileOwner:spec.architecture!.forceGroups!.find(group => group.id === stage.clearGroup)!.owner }) };
      });
      const sideObjectives = scope === "full" ? spec.sideObjectives?.map(objective => {
        const squad = placedGroups.get(objective.rescueGroup);
        if (!squad?.length) throw Error("WORLD_SIDE_SQUAD_NOT_PLACED: " + objective.rescueGroup);
        return { ...objective, squad,
          point: layout.zones.find(zone => zone.id === objective.zone)!.center,
          activePhase: objective.after ? stages!.findIndex(stage => stage.id === objective.after) + 1 : 0 };
      }) : undefined;
      const stageMarkers=scope==="full" && stages && spec.architecture?.placedMarkers
        ? placeCampaignMarkers(objects,stages,sideObjectives??[]) : undefined;
      await fs.writeFile(path.join(dir, "Objects"), objects.source);
      const manifest = path.join(dir, "ComponentList.SC2Components");
      let components = componentListWithObjects(await fs.readFile(manifest, "utf8"));
      if (scope !== "full") {
        components = components.replace(/^[\t ]*<DataComponent Type="trig">Triggers<\/DataComponent>\r?\n/m, "");
        await Promise.all(["Triggers", "Triggers.version", "MapScript.galaxy"].map(file =>
          fs.rm(path.join(dir, file), { force: true })));
      }
      await fs.writeFile(manifest, components);
      finishStage("decoration");
      const settings = new SettingsWorkspace(copy);
      const computer = !!spec.districtDrainage || surface.defense && !regionalMission || jungleUnits.some(unit => unit.owner === 2);
      const colors = spec.portLandscape?.garrisons?.colors;
      const nativeSlots = colors ? 3 : starts.length + Number(computer);
      const waveOwners = scope === "full" ? (spec.stages ?? []).flatMap(stage => (stage.waves ?? []).map(wave => wave.owner)) : [];
      const authoredSlots = Math.max(draftLayout ? starts.length : nativeSlots, ...authoredForces.map(force => force.owner), ...waveOwners);
      const architectureColors = spec.architecture?.playerColors ?? [];
      if ((draftLayout || (scope === "full" && !legacy)) && architectureColors.some(({ player }) => player > authoredSlots))
        throw Error("WORLD_ARCHITECTURE_COLOR_UNKNOWN_PLAYER");
      const operations: SettingsOperation[] = draftLayout ? [
        { op: "player.slots", count: authoredSlots, disableComputerPlayers: false },
        { op: "starts.register", objectIds: starts },
        ...[...new Set(authoredForces.filter(force => force.owner > starts.length).map(force => force.owner))]
          .map(playerId => ({ op: "player.set" as const, playerId, patch: { control: "Computer" as const, aiName: "Terr" } })),
        ...architectureColors.map(({ player, color }) => ({ op: "player.set" as const, playerId: player, patch: { color } })),
      ] : colors ? [
        { op: "player.slots", count: authoredSlots, disableComputerPlayers: false },
        { op: "starts.register", objectIds: starts },
        { op: "player.set", playerId: 1, patch: { startLocation: starts[0], color: colors.player, aiName: "Terr" } },
        { op: "player.set", playerId: 2, patch: { control: "Computer", color: colors.fort, aiName: "Terr" } },
        { op: "player.set", playerId: 3, patch: { control: "Neutral", color: colors.exchange, aiName: "Terr" } },
      ] : [
        { op: "player.slots", count: authoredSlots, disableComputerPlayers: false },
        { op: "starts.register", objectIds: starts },
        ...(computer ? [{op:"player.set" as const,playerId:starts.length+1,patch:{control:"Computer" as const,...(spec.districtDrainage ? {color:1, aiName:"Terr"} : {})}}] : []),
        ...starts.map((id, i) => ({
          op: "player.set" as const,
          playerId: i + 1,
          patch: { startLocation: id, ...(spec.districtDrainage ? {color:2, aiName:"Terr"} : {}) },
        })),
      ];
      if (scope === "full" && !legacy) {
        for (const owner of new Set([...authoredForces.map(force => force.owner), ...waveOwners]))
          if (owner > nativeSlots) operations.push({ op: "player.set", playerId: owner, patch: { control: "Computer" } });
        for (const { player, color } of architectureColors)
          operations.push({ op: "player.set", playerId: player, patch: { color } });
      }
      if (!landscapeOnly) {
        const settingsPlan = await settings.plan({ operations });
        await settings.apply(settingsPlan.id, { dryRun: false, stage: false, backup: false });
      }
      if (scope === "full" && !spec.portLandscape) {
        const triggers = new TriggerWorkspace(copy, undefined, browse.data, providers.casc);
        const gui = await triggers.planBatch([
          ...(templeAssault
            ? templeAssaultTriggers(templeAssault)
            : stages
            ? stageTriggers(roster[0], stages, !!hasCampaignStages(spec), sideObjectives,stageMarkers?.bindings)
            : spec.districtDrainage && regionalHeadquarters
              ? freightDispatchMission(regionalHeadquarters,interceptionAccess(layout,spec.starts[0]),surface.signalTerraces)
            : regionalHeadquarters && goal
              ? campaignSiteObjective(1, goal, regionalHeadquarters, relays)
              : worldTriggers(spec.mode, roster, goal)),
          ...(spec.railTraffic ? railTrafficTriggers(layout.railways!, !!layout.interchanges?.length) : []),
          ...miningInitialization(miningOrders),
          ...(templeRescue ? rescueMission(1, templeRescue.point, templeRescue.ids,
            "Reach the stranded survey team in the marked ruins.") : []),
          ...(access && rescueUnits ? rescueMission(1, access.rescuePoint, rescueUnits) : []),
          ...gateRequests(gates, roster),
        ]);
        await triggers.applyPlan(gui.planId, false, true);
        await triggers.generateRuntime(false, true);
        await copy.save("Triggers", { backup: false });
      }
      if (spec.playableBounds) {
        const file = path.join(dir, "MapInfo");
        const metadata = new MapInfoDocument(await fs.readFile(file));
        await fs.writeFile(file, metadata.patch({ playableBounds: spec.playableBounds }));
      }
      finishStage("settingsAndTriggers");
      const previews: Record<string, string> = {};
      const previewTerrain = new TerrainWorkspace(copy, browse);
      for (const mode of ["height", "texture"] as const) {
        const image = await previewTerrain.preview(undefined, "", mode, 256);
        const target = path.join(attempt, mode + ".png");
        await fs.writeFile(target, Buffer.from(image.imageBase64, "base64"));
        previews[mode] = this.key(target);
      }
      finishStage("preview");
      signal?.throwIfAborted();
      const minimapSize = 256;
      const minimapFile = path.join(dir, "Minimap.tga");
      const frame = await nativeMinimap?.renderFinishedWithReview(this.key(dir), minimapSize, signal);
      const minimapBytes = frame?.bytes ?? worldTerrainMinimap(state, structures, spec.zones[0].tileSet === "Redstone", minimapSize);
      await fs.writeFile(minimapFile, minimapBytes);
      const minimap = { backend: minimapMode, width: minimapSize, height: minimapSize,
        sha256: digest(await fs.readFile(minimapFile)) };
      finishStage("minimap");
      signal?.throwIfAborted();
      const packed = await providers.map.export(this.key(dir), this.key(archive), false, false);
      finishStage("packAndReopen");
      priorCheck=started;
      if (
        JSON.stringify(await resolveInputs()) !== JSON.stringify(resources)
      )
        throw Error("WORLD_PLAN_INPUTS_CHANGED");
      if (!("verification" in packed) || !packed.verification.reopened)
        throw Error("WORLD_PACK_VERIFICATION_FAILED");
      const districtVerification = spec.districtDrainage
        ? await verifyRailDistrict(archive,spec.districtDrainage,structures.dryCuts?.length ?? 0,
          tarsonisRailTerminals(layout).filter(t=>t.end==="Entry").map(t=>t.props.flat().filter(p=>p.actor==="TarsonisArrow")),surface.signalTerraces,
          layout.freightArchitecture) : undefined;
      const workYardVerification = layout.workYards ? await verifyWorkYardArchive(archive, layout.workYards) : undefined;
      const revision = digest(await fs.readFile(archive));
      if(addonChecks.length){
        const xml=await fs.readFile(path.join(dir,"Objects"));
        if(packed.verification.contentSha256.Objects!==digest(xml))throw Error("WORLD_DEFENSE_OBJECTS_CHANGED");
        const saved = new PlacementDocument(xml.toString("utf8")).list();
        for (const {site,pad,parent,radii} of addonChecks)
          assertSavedAddon(site,pad,spec.zones.find(z=>z.id===site)!.barracksAddon!,parent,radii,saved);
      }
      const needsAtlas = architecture || spec.zones.some(zone => zone.landscapeScene);
      const finished = needsAtlas && await (async () => {
        const files = new Map(state.sources);
        const keys = new Set([...files.keys(), "t3Water", "Base.SC2Data/GameData/WaterData.xml", "CellAttribute_Pnp",
          "CellAttribute_Pcl", "CellAttribute_Pwd", "t3TextureMasks", "t3SyncTextureInfo", "Objects"]);
        const revalidateArchive = Boolean(architecture);
        await Promise.all([...keys].map(async file => {
          let bytes;
          try { bytes = await fs.readFile(path.join(dir, file)); }
          catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
            files.delete(file);
            return;
          }
          if (revalidateArchive && packed.verification.contentSha256[file] !== digest(bytes))
            throw Error("WORLD_ARCHITECTURE_ARCHIVE_COMPONENT_CHANGED: " + file);
          files.set(file, bytes);
        }));
        const terrain = parseState(files);
        const savedObjects = new PlacementDocument(files.get("Objects")!.toString("utf8")).list();
        if(stageMarkers){
          const galaxy=await fs.readFile(path.join(dir,"MapScript.galaxy"));
          if(packed.verification.contentSha256["MapScript.galaxy"]!==digest(galaxy))throw Error("WORLD_MARKER_SCRIPT_CHANGED");
          verifyCampaignMarkers(stageMarkers.markers,savedObjects,galaxy.toString("utf8"));
        }
        sampled("readArchive");
        const survey = compiledArchitectureSurvey(spec, layout, structures, terrain, savedObjects, planId, revision);
        const atlas = await renderTacticalSurvey(this.workspace, Buffer.from(JSON.stringify(survey)), true, "architecture");
        sampled("atlas");
        return {files,terrain,survey,atlas,savedObjects,revalidateArchive};
      })();
      const architectureOutput = architecture && finished && await (async () => {
        const {files:auditFiles, terrain:auditState, survey, atlas, savedObjects, revalidateArchive} = finished;
        const units = survey.placements.filter(unit => unit.kind === "Unit");
        const baseScale = landscapeOnly ? [] : auditBaseScale(spec, layout, structures, units);
        const movement = auditMissionArchitecture(spec, architecture, auditState,
          [...assembled.reserved, ...permanentFootprints, ...decoration.architectureFootprints], decor, lighting?.id, economy, structures.facility.terraces,
          courts, landscapeOnly ? undefined : units,undefined,readWorkplaces(spec,decoration.decorGroups,savedObjects));
        const views = spec.architecture?.referenceMode ? requiredViews(architecture,movement,at=>auditState.heights.sample(at).height) : undefined;
        sampled("movement");
        const {coverage,work:coverageWork} = this.coverageCache.check(survey,revision,views?coveragePlacements(savedObjects,survey.placements):[],views);
        sampled("coverage");
        const compositionAudit=spec.architecture?.referenceMode ? {
          ...sceneAudit(architecture,survey,movement,layout),
          ...(decoration.spares.length && {spares:decoration.spares.map(light=>{
            const matches=savedObjects.flatMap(o=>{
              if(o.kind!=="ObjectDoodad"||o.catalogId!=="Floodlight"||Number(o.variation)!==2)return [];
              const [x,y,z]=(o.position??"").split(",").map(Number);
              const rotation=Number(o.rotation??0),delta=rotation-light.rotation;
              return Math.hypot(x-light.x,y-light.y,z-light.z)<0.001 &&
                Math.abs(Math.atan2(Math.sin(delta),Math.cos(delta)))<0.001
                ? [{site:light.site,x,y,z,rotation}]:[];
            });
            if(matches.length!==1)throw Error("WORLD_ARCHIVED_LIGHT_CHANGED");
            return matches[0];
          })}),
          ...(decoration.frontage.length&&{frontage: readFrontage(spec,decoration.frontage,savedObjects)}),
          coverageWork,
          sightlines: await (async()=>{
            sampled("composition");
            // The archive is closed and the working components are read-only here.
            // Reuse the catalogue index only within this revision's sightline pass.
            const visibility=await browse.withSnapshot(()=>sceneVisibility(spec,views??[],savedObjects,palette,survey,signal,sightModels));
            sampled("sightlines");
            return visibility;
          })(),
          materialSeams:materialSeams(auditState,survey.playable??{left:0,bottom:0,right:survey.width,top:survey.height}),
          ...(stageMarkers&&{markers:stageMarkers.markers}),
          roster:savedRoster(authoredForces,authoredIds,savedObjects),
          generatorVersion:resources.generatorVersion,
          policyVersion:1,
        } : undefined;
        const audit = { ...movement, ...(views && {requiredViews:views,compositionAudit,
          textureCoverage:textureCoverage(auditState.masks,survey.width,survey.height)}), coverage, components: packed.verification.contentSha256, ...(baseScale.length && { baseScale }),
          ...(revalidateArchive && { archiveComponentsVerified: true as const }) };
        sampled("materialsAndRoster");
        assertMissionCirculation(audit);
        const cameraReview = architectureCameraReview(architecture, at => auditState.heights.sample(at).height);
        const reportedArchitecture = { ...architecture, cameraReview, ...(baseScale.length && { baseScale }) };
        const result = await architectureViewFiles(attempt, reportedArchitecture, audit, revision, this.workspace.resolveUserPath(atlas.conceptPreview!));
        const evidence = fieldArchiveEvidence(savedObjects, spec.width, spec.height, auditFiles.get("CellAttribute_Pnp"));
        const annotations: FieldSheetInput["annotations"] = architecture.sites.filter(site => site.actionArea || site.view)
          .map(({ id, title, actionArea, view, center }, i) => ({
            id: String(i + 1), title: title ?? id, at: [actionArea?.x ?? view?.from.x ?? center.x, actionArea?.y ?? view?.from.y ?? center.y],
            ...(view ? { arrow: [view.target.x, view.target.y] as const } : {}), radius: actionArea?.radius,
          }));
        const traces: FieldSheetInput["traces"] = audit.journeys.flatMap(journey => journey.options.flatMap((option, i) => {
          const route = option.profiles.find(profile => profile.passed);
          return route ? [{ title: option.title, points: route.path.map(({ x, y }) => [x, y]),
            kind: i ? "alternative" as const : "measured" as const }] : [];
        }));
        const fieldInput: FieldSheetInput = { survey: { ...survey,
          roads: survey.roads as FieldSheetInput["survey"]["roads"], ramps: survey.ramps as FieldSheetInput["survey"]["ramps"] },
          subtitle: "Маршруты · сцены · служебные слои", evidence, annotations, traces,
          cards: [
            ...architecture.sites.filter(site => site.actionArea || site.view).map((site, i) => ({
              title: String(i + 1) + " · " + (site.title ?? site.id),
              body: [site.action, site.scene?.focus, site.view?.landmark].filter(Boolean).join(" "),
            })),
            { title: "Служебные слои", body: `Камеры — ${evidence.cameras.length}. Точки — ${evidence.points.length}. ` +
              (evidence.paintedCount === null ? "Маска запретов Pnp недоступна." :
                `В маске Pnp закрыто ${evidence.paintedCount} клеток.`) },
          ] };
        const field = path.join(attempt, "Architecture-Field.png");
        const fieldData = path.join(attempt, "Architecture-Field.json");
        const baseCliffs = spec.architecture?.baseCliffs ? path.join(attempt, "Base-Cliffs.json") : undefined;
        if (baseCliffs) await fs.writeFile(baseCliffs, JSON.stringify(
          describeBaseCliffs(spec, layout, structures, auditState, revision, survey.placements), null, 2));
        await Promise.all([
          renderMissionFieldSheet(fieldInput).then(bytes => fs.writeFile(field, bytes)),
          fs.writeFile(fieldData, JSON.stringify({ archiveSha256: revision, evidence, annotations, traces,
            cameraReview, cards: fieldInput.cards, checklist: missionFieldChecklist }, null, 2)),
        ]);
        return { ...Object.fromEntries(Object.entries(result).map(([id, file]) => [id, this.key(file)])), atlas,
          ...(views && {requiredViews:views}), coverage, auditSha256: digest(await fs.readFile(result.audit)),
          field: this.key(field), fieldData: this.key(fieldData), ...(baseCliffs && { baseCliffs: this.key(baseCliffs) }) };
      })();
      sampled("reports");
      finishStage("revalidate");
      const receipt = {
        planId,
        revision,
        ...(scope !== "full" ? { scope } : {}),
        ...(draftLayout || (scope === "full" && !legacy && (authoredForces.length || architectureColors.length))
          ? { authoredForces, ...(architectureColors.length && { playerColors: architectureColors }) } : {}),
        landscapeStories: await landscapeStories(spec),
        archive: this.key(archive),
        ...(architecturePreflight ? { architecturePreflight } : {}),
        ...(architectureOutput ? { architecture: architectureOutput, campaignReview: { status: "draft", tool: "world.critic" } } : {}),
        ...(surface.valhallaFloorObjects.length ? { valhallaFloorObjects: surface.valhallaFloorObjects } : {}),
        ...(finished && !architecture ? {landscapeAtlas:finished.atlas} : {}),
        ...(districtVerification ? {districtVerification} : {}),
        ...(layout.freightArchitecture ? { freightArchitecture: {
          ...layout.freightArchitecture, builtYards: decoration.builtWorkYards, builtBlocks: decoration.builtFreightBlocks,
        } } : {}),
        ...(workYards.length ? { workYards, builtWorkYards: decoration.builtWorkYards } : {}),
        ...(workYardVerification ? { workYardVerification } : {}),
        mode: spec.mode,
        ...(spec.portLandscape ? { portLandscape: { sceneryOnly: !colors, floors: decoration.builtPortFloors,
          ...(decoration.builtPortApproaches.length ? { approaches: decoration.builtPortApproaches } : {}),
          ...(decoration.builtPortFrontages.length ? { frontages: decoration.builtPortFrontages } : {}),
          ...(decoration.builtPortDistricts.length ? { districts: decoration.builtPortDistricts } : {}),
          ...(layout.portShorePassages ? { shorePassages: layout.portShorePassages } : {}),
          ...(surface.portSurfaceWorks.length ? { surfaceWorks: surface.portSurfaceWorks } : {}),
          ...(decoration.builtPortFinishing.length ? { finishing: decoration.builtPortFinishing } : {}),
          ...(layout.portCells ? { cellPlan: { step: layout.portCells.step, columns: layout.portCells.columns,
            rows: layout.portCells.rows, cells: layout.portCells.cells.length,
            sha256: digest(JSON.stringify(layout.portCells)) } } : {}),
          ...(layout.portDrains ? { drains: layout.portDrains.map(({ basin, bank, cellCount }) => ({ basin, bank, cellCount })) } : {}),
          ...(colors ? { colors, units: portUnits } : {}) } } : {}),
        ...(spec.playableBounds ? { playableBounds: spec.playableBounds } : {}),
        minimap,
        visualQuality: frame?.visualReview ?? {status:"native_frame_not_requested"},
        ...(decoration.workDecks.length ? { workDecks: decoration.workDecks } : {}),
        paintedTextures: baseYards.length || routeYard ? [...new Set(surface.textureBanks.flatMap(bank =>
          bank.layers.filter(layer => layer.maskWeight > 0).map(layer => layer.id)))].sort() : surface.paintedTextures,
        ...(stages ? { missionStages: stages } : {}),
        ...(sideObjectives ? { sideObjectives } : {}),
        geometrySha256: geometrySha(surface.files),
        ...(layout.railways?.some(rail => rail.interception) ? {interceptions:interceptionAccess(layout,spec.starts[0])} : {}),
        ...(layout.interchanges ? { railInterchanges: layout.interchanges,
          tarsonisQuarters: { ...(decoration.railScenes.length ? {railScenes:decoration.railScenes}:{}), lots: decoration.tarsonisQuarters, banks: decoration.tarsonisBanks,
            blocks: decoration.tarsonisBlocks, pools: structures.pools.map(({ x, y, outline, channelPoints }) =>
            ({ x, y, outline, ...(channelPoints ? { channelPoints } : {}) })) },
          tarsonisControl: { signalTerraces:surface.signalTerraces, ...(neutralRailStation ? {neutralStation:neutralRailStation}:{}), posts: tarsonisPosts, clearings: decoration.tarsonisClearings,
            borderWoodland: decoration.marsaraDetails["tarsonis-rim-woodland"] ?? 0,
            borderFrontages: decoration.marsaraDetails["tarsonis-frontage"] ?? 0 } } : {}),
        ...(layout.railways ? { tarsonisRuins: decoration.tarsonisRuins, tarsonisSites: decoration.tarsonisSites, railways: {
          sha256: digest(surface.files.get("t3HardTile")!),
          routes: layout.railways.map(({ id, length, knots }) => ({ id, length, placements: knots.length })),
        } } : {}),
        ...(surface.reliefSelection ? { reliefSelection: surface.reliefSelection } : {}),
        ...(layout.shoreRoad ? { shoreRoad: layout.shoreRoad } : {}),
        ...(surface.regionalMassif ? { regionalMassif: surface.regionalMassif } : {}),
        ...(surface.valleyWall ? { valleyWall: surface.valleyWall } : {}),
        ...(surface.naturalEscarpments ? { naturalEscarpments: surface.naturalEscarpments } : {}),
        ...(surface.regionalDryFloors.length ? { regionalDryFloors: surface.regionalDryFloors } : {}),
        ...(surface.volcanicLowlands ? { volcanicLowlands: surface.volcanicLowlands } : {}),
        ...(surface.volcanicRims ? { volcanicRims: surface.volcanicRims } : {}),
        ...(surface.redstoneTalus.length ? { redstoneTalus: surface.redstoneTalus } : {}),
        ...(surface.redstoneCliffFinish ? { redstoneCliffFinish: surface.redstoneCliffFinish } : {}),
        ...(surface.redstoneWaysides.length ? { redstoneWaysides: surface.redstoneWaysides,
          redstoneWaysideDecor: decoration.redstoneWaysideDecor } : {}),
        ...(surface.redstoneCanyons.length ? { redstoneCanyons: surface.redstoneCanyons } : {}),
        ...(surface.agriaForestCrests.length ? { agriaForestCrests: surface.agriaForestCrests } : {}),
        ...(surface.ruralWoodland.length ? { ruralWoodland: surface.ruralWoodland, woodlandDecor: decoration.woodlandDecor,
          ...(spec.zones[0].tileSet === "Agria" ? { agriaCenter: surface.ruralWoodland } : {}),
        } : {}),
        ...(surface.roadsideYards.length ? { roadsideYards: surface.roadsideYards } : {}),
        ...(layout.ruralMeanders ? { ruralMeanders: layout.ruralMeanders } : {}),
        ...(surface.jungleSites.length ? { jungleSites: surface.jungleSites, jungleUnits } : {}),
        ...(surface.jungleExpedition ? { jungleExpedition: {
          workYard: surface.jungleExpedition.workYard, depotLane: surface.jungleExpedition.depotLane,
          waysides: surface.jungleExpedition.waysides,
        } } : {}),
        ...(templeAssault ? { templeAssault, templeRescue } : {}),
        ...(surface.jungleStonework ? { jungleStonework: {
          pads: surface.jungleStonework.pads,
          roads: surface.jungleStonework.roads,
        } } : {}),
        ...(surface.jungleWaterworks ? { jungleWaterworks: {
          banks: surface.jungleWaterworks.banks, approaches: surface.jungleWaterworks.approaches,
          islets: surface.jungleWaterworks.islets,
          ...(surface.jungleWaterworks.precinct ? { precinct: surface.jungleWaterworks.precinct } : {}),
          ...(surface.jungleWaterworks.complexes.length ? { complexes: surface.jungleWaterworks.complexes.map(
            ({ pool, area, courts, walls, entrance, quay, waterline, gradeCourt, height, roadHeight }) =>
              ({ pool, area, courts, walls, entrance, quay, waterline,
                ...(gradeCourt ? { gradedFoundation: { height, roadHeight } } : {}) }),
          ) } : {}),
        } } : {}),
        ...(layout.agriaMeanders ? { agriaMeanders: layout.agriaMeanders } : {}),
        ...(surface.redstoneCauseway ? { redstoneCauseway: surface.redstoneCauseway } : {}),
        ...(surface.redstoneLavaArms ? { redstoneLavaArms: {
          arms: surface.redstoneLavaArms.arms, centralCells: surface.redstoneLavaArms.centralCells,
          islands: surface.redstoneLavaArms.shoreline.islands,
          bankVertices: surface.redstoneLavaArms.shoreline.bankVertices,
          sharpBanks: surface.redstoneLavaArms.sharpBanks,
        } } : {}),
        ...(surface.redstoneDrainage ? { redstoneDrainage: surface.redstoneDrainage } : {}),
        ...(canyonLava ? { redstoneCanyonLava: {
          blocks: canyonLava.blocks, level: canyonLava.level, floodedCells: canyonLava.floodedCells,
          centralCells: canyonLava.centralCells,
        } } : {}),
        ...(decoration.roadsideDecor.length ? { roadsideDecor: decoration.roadsideDecor } : {}),
        ...(surface.regionalBaseContours.length ? { regionalBaseContours: surface.regionalBaseContours } : {}),
        textureBanks: surface.textureBanks,
        ...(placedLocalLights.length ? { localLights: placedLocalLights } : {}),
        ...(structures.eastPerimeter.length ? { eastPerimeter: structures.eastPerimeter } : {}),
        ...(spec.architecture?.forceGroups?.some(group => group.resourceLine) ? { resourceLines:
          spec.architecture.forceGroups.filter(group => group.resourceLine).map(group => ({ site: group.site, group: group.id,
            deposits: authoredForces.filter(force => force.group === group.id).map(({ x, y, catalogId }) => ({ x, y, catalogId })) })) } : {}),
        ...(lighting ? { terrainLighting: { preset: lighting.id, parent: lighting.parent,
          ...(depthFog ? { depthFog } : {}) } } : {}),
        ...(outposts.length ? { outposts } : {}),
        ...(baseScenes?.scenes.length ? { regionalBaseScenes: baseScenes.scenes } : {}),
        ...(baseScenes?.objective ? { regionalObjectiveLandmark: baseScenes.objective } : {}),
        ...(baseScenes?.routeLandmark ? { regionalRouteLandmark: baseScenes.routeLandmark } : {}),
        ...(routeYard ? { regionalRouteYard: routeYard } : {}),
        ...(surface.objectivePad ? { regionalObjectivePad: surface.objectivePad } : {}),
        ...(baseYards.length ? { regionalBaseYards: baseYards.map(yard => ({
          ...yard, markings: yardMarkings.filter(mark => mark.base === yard.base).map(mark => mark.object),
        })) } : {}),
        ...(relays ? { campaignRelays: relays } : {}),
        ...(surface.defense ? { fortifiedBases: surface.defense.bases.map(
          ({ id, townHall, zergBase, zergGarrison, center, gates, minerals, support, garrison }) =>
            ({ id, townHall, zergBase, center, gates, minerals, support,
              ...(zergGarrison ? { zergGarrison, garrison } : {}) })),
          canyonSpurs: surface.defense.spurs.length } : {}),
        ...(surface.ridges.length ? { regionalRidges: surface.ridges.map(({ rows, ...ridge }) => ridge) } : {}),
        ...(surface.regionalRanges.length ? { regionalRanges: surface.regionalRanges.map(({ rows, ...range }) => range) } : {}),
        ...(surface.regionalUplands.length ? { regionalUplands: surface.regionalUplands.map(({ anchor, cells }) => ({ anchor, cells })) } : {}),
        ...(surface.regionalOutcrops.length ? { regionalOutcrops: surface.regionalOutcrops.map(({ rows, ...form }) => form) } : {}),
        ...(surface.regionalHills?.length ? { regionalHills: surface.regionalHills, hillTerraces: surface.hillTerraces } : {}),
        ...(surface.transitionTexels !== undefined ? { transitionTexels: surface.transitionTexels } : {}),
        ...(surface.agriaGroundTexels !== undefined ? { agriaGroundTexels: surface.agriaGroundTexels } : {}),
        ...(surface.redstoneGroundTexels !== undefined ? { redstoneGroundTexels: surface.redstoneGroundTexels } : {}),
        ...(assembled.edgeObjects.length ? { edgeObjects: assembled.edgeObjects } : {}),
        ...(assembled.rampFlanks.length ? { rampFlanks: assembled.rampFlanks } : {}),
        ...(assembled.floorJointObjects.length
          ? { facilityFloorJoints: assembled.floorJointObjects }
          : {}),
        ...(assembled.facilityObjects.length ? { facilityObjects: assembled.facilityObjects } : {}),
        ...(assembled.roomCompositions.length
          ? { roomCompositions: assembled.roomCompositions }
          : {}),
        ...(assembled.perimeterObjects.length
          ? { facilityPerimeter: assembled.perimeterObjects }
          : {}),
        ...(structures.facility.terraces.length
          ? {
              facilityTerraces: structures.facility.terraces.map((t) => ({
                id: t.id,
                stairs: t.stairs.length,
              })),
            }
          : {}),
        previews,
        elapsedMs,
        ...(architecture&&{revalidationMs}),
        zones: layout.zones.map((zone, i) => {
          const placed = decor.filter(d =>
            layout.blocks[
              (Math.floor(d.position.y / 8) * spec.width) / 8 + Math.floor(d.position.x / 8)
            ] === i,
          );
          return {
            id: zone.id,
            distinctActors: new Set(placed.map(d => d.catalogId)).size,
            ...(zone.decorTints ? {
              decorTintCounts: Object.fromEntries(Object.keys(zone.decorTints).map(actor => [
                actor, placed.filter(d => d.catalogId === actor && d.tint !== undefined).length,
              ])),
            } : {}),
          };
        }),
        decorTypes: [...new Set(decor.map((d) => d.catalogId))],
        ...(Object.keys(decoration.marsaraDetails).length ? { marsaraDetails: decoration.marsaraDetails } : {}),
        ...(Object.keys(decoration.agriaDetails).length ? { agriaDetails: decoration.agriaDetails } : {}),
        ...(decoration.farmPlots ? { farmPlots: decoration.farmPlots } : {}),
        ...(Object.keys(decoration.redstoneDetails).length ? { redstoneDetails: decoration.redstoneDetails } : {}),
        ...(Object.keys(decoration.jungleDetails).length ? { jungleDetails: decoration.jungleDetails } : {}),
        ...(Object.keys(decoration.landscapeVariants).length ? { landscapeVariants: decoration.landscapeVariants } : {}),
        ...(spec.decorTarget === undefined ? {} : { decorTarget: spec.decorTarget,
          doodads: objects.list().filter(row => row.kind === "ObjectDoodad").length }),
        ...(decoration.markings.length ? { markings: decoration.markings } : {}),
        ...(decoration.frontage.length ? {frontage:decoration.frontage} : {}),
        ...(decoration.decorGroups.length ? { decorGroups: decoration.decorGroups } : {}),
        ...(decoration.cliffDressing.length ? { cliffDressing: decoration.cliffDressing } : {}),
        ...(decoration.shoreDressing.length ? { shoreDressing: decoration.shoreDressing } : {}),
        ...(resources.coverage
          ? {
              decorCoverage: {
                ...summarizeCoverage(resources.coverage),
                placedTypes: decoration.qualifyingTypes.length,
                placedByRole: decoration.qualifyingByRole,
                types: decoration.qualifyingTypes,
              },
            }
          : {}),
        ...(resources.campaign
          ? {
              landscape: {
                distinctScenicTypes: scenicTypes.size,
                ...(resources.coverage ? {} : { decorBudget: resources.campaign.decorBudget }),
                requiredDecor: decoration.requiredDecor,
                nativeCliffCells: state.descriptor.parsed.nodes.filter((n) => n.tag === "cc")
                  .length,
                nativeCliffFeatures: resources.campaign.features.filter(f => f.strokes.length)
                  .map(({ strokes, peak, rotation, ...feature }) => feature),
              },
            }
          : {}),
        objects: objects.list().length,
        archiveReopened: true,
        editorVerification: "not_run",
        gameVerification: "not_run",
      };
      await fs.writeFile(path.join(attempt, "receipt.json"), JSON.stringify(receipt));
      return receipt;
    } catch (error) {
      await fs.rm(attempt, { recursive: true, force: true });
      throw error;
    }
  }
  async replayArchive(archive: string, signal?: AbortSignal) {
    if (!/\.sc2map$/i.test(archive)) throw Error("WORLD_REPLAY_EXPECTED_MAP");
    const source = this.workspace.resolveUserPath(archive);
    const bytes = await fs.readFile(source);
    const sourceRevision = digest(bytes);
    const root = this.root();
    const plans = await fs.readdir(root, { withFileTypes: true }).catch((error) => {
      if (error.code === "ENOENT") return [];
      throw error;
    });
    let planId: string | undefined;
    let scope: "full" | "landscape" | "layout" = "full";
    for (const entry of plans) {
      if (!entry.isDirectory() || !/^[a-f0-9]{64}$/.test(entry.name)) continue;
      signal?.throwIfAborted();
      const receipt = await this.verify(entry.name, sourceRevision).catch((error) => {
        if (error.message === "WORLD_REVISION_NOT_FOUND") return undefined;
        throw error;
      });
      if (!receipt || receipt.rebuild) continue;
      planId = entry.name;
      if (receipt.scope === "landscape" || receipt.scope === "layout") scope = receipt.scope;
      break;
    }
    if (!planId) throw Error("WORLD_REPLAY_GENERATOR_RECEIPT_NOT_FOUND");
    const built = await this.build(planId, "terrain", signal, scope);
    const scratch = await fs.mkdtemp(path.join(root, "replay-"));
    try {
      const baseline = path.join(scratch, "source.SC2Map");
      await fs.writeFile(baseline, bytes);
      const { map } = this.providers();
      const sourceDir = path.join(scratch, "source");
      const builtDir = path.join(scratch, "generated");
      await map.import(this.key(baseline), this.key(sourceDir), false);
      await map.import(built.archive, this.key(builtDir), false);
      const comparison = await compareWorldArchives(sourceDir, builtDir);
      if (digest(await fs.readFile(source)) !== sourceRevision)
        throw Error("WORLD_REPLAY_SOURCE_CHANGED");
      return {
        planId,
        source: this.key(source),
        sourceRevision,
        archive: built.archive,
        revision: built.revision,
        archiveBytesEqual: sourceRevision === built.revision,
        ...comparison,
      };
    } finally {
      await fs.rm(scratch, { recursive: true, force: true });
    }
  }
  async rebuild(args: {
    basePlanId: string;
    baseRevision: string;
    planId: string;
    generatedRevision: string;
    editedArchive: string;
    editedSha256: string;
  }) {
    const base = await this.verify(args.basePlanId, args.baseRevision);
    const generated = await this.verify(args.planId, args.generatedRevision);
    if (base.mode !== "mission" || generated.mode !== "mission")
      throw Error("WORLD_REBUILD_REQUIRES_MISSION");
    if (base.rebuild || generated.rebuild)
      throw Error("WORLD_REBUILD_REQUIRES_GENERATOR_BASELINES");
    const readSpec = async (id: string) =>
      resolveWorldSpec(
        JSON.parse(await fs.readFile(path.join(this.root(), id, "plan.json"), "utf8")).spec,
      );
    const [oldSpec, newSpec] = await Promise.all([
      readSpec(args.basePlanId),
      readSpec(args.planId),
    ]);
    if (
      oldSpec.width !== newSpec.width ||
      oldSpec.height !== newSpec.height ||
      oldSpec.seed !== newSpec.seed
    )
      throw Error("WORLD_REBUILD_CHANGED_COORDINATE_FRAME");
    if (!/\.sc2map$/i.test(args.editedArchive)) throw Error("WORLD_REBUILD_EXPECTED_MAP");
    const source = this.workspace.resolveUserPath(args.editedArchive);
    const parent = path.join(this.root(), args.planId);
    const attempt = await fs.mkdtemp(path.join(parent, "build-"));
    try {
      const map = this.providers().map;
      for (const [file, label, expected] of [
        [base.archive, "base", args.baseRevision],
        [generated.archive, "generated", args.generatedRevision],
        [args.editedArchive, "edited", args.editedSha256],
      ]) {
        const snapshot = path.join(attempt, label + ".SC2Map");
        await fs.copyFile(this.workspace.resolveUserPath(file), snapshot);
        if (digest(await fs.readFile(snapshot)) !== expected) throw Error("WORLD_REVISION_CHANGED");
        await map.import(this.key(snapshot), this.key(path.join(attempt, label)), false);
      }
      const merged = await mergeWorldComponents(
        path.join(attempt, "base"),
        path.join(attempt, "edited"),
        path.join(attempt, "generated"),
      );
      const archive = path.join(attempt, "world.SC2Map");
      const result = await map.export(
        this.key(path.join(attempt, "edited")),
        this.key(archive),
        false,
        false,
      );
      if (!("verification" in result) || !result.verification.reopened)
        throw Error("WORLD_PACK_VERIFICATION_FAILED");
      if (digest(await fs.readFile(source)) !== args.editedSha256)
        throw Error("WORLD_EDITED_SOURCE_CHANGED");
      const receipt = {
        planId: args.planId,
        revision: digest(await fs.readFile(archive)),
        archive: this.key(archive),
        mode: "mission",
        archiveReopened: true,
        editorVerification: "not_run",
        gameVerification: "not_run",
        rebuild: { ...args, ...merged },
      };
      await fs.writeFile(path.join(attempt, "receipt.json"), JSON.stringify(receipt));
      return receipt;
    } catch (error) {
      await fs.rm(attempt, { recursive: true, force: true });
      throw error;
    }
  }

  async verify(planId: string, revision: string, area?:Parameters<typeof inspectArea>[0], sightlines=false) {
    if (![planId, revision].every((id) => /^[a-f0-9]{64}$/.test(id)))
      throw Error("WORLD_INVALID_REVISION");
    const root = path.join(this.root(), planId);
    for (const row of await fs.readdir(root, { withFileTypes: true })) {
      if (!row.isDirectory() || !row.name.startsWith("build-")) continue;
      const dir = path.join(root, row.name);
      const raw = await fs.readFile(path.join(dir, "receipt.json"), "utf8").catch((error) => {
        if (error.code === "ENOENT") return "";
        throw error;
      });
      if (!raw) continue;
      const receipt = JSON.parse(raw);
      if (receipt.revision !== revision) continue;
      let inspection,visibility,textureProof;
      const verifiedWorkplaces:import("./workplaceAccess.js").WorkTarget[]=[];
      if (digest(await fs.readFile(path.join(dir, "world.SC2Map"))) !== revision)
        throw Error("WORLD_REVISION_CHANGED");
      if (receipt.architecture?.auditSha256) {
        const bytes = await fs.readFile(this.workspace.resolveUserPath(receipt.architecture.audit));
        if (digest(bytes) !== receipt.architecture.auditSha256) throw Error("WORLD_AUDIT_CHANGED");
        const audit = JSON.parse(bytes.toString("utf8"));
        if (audit.archiveSha256 !== revision || !audit.archiveComponentsVerified) throw Error("WORLD_AUDIT_STALE");
        if(audit.compositionAudit&&audit.coverage){
          textureProof=audit.textureCoverage;
          if(!textureProof&&audit.components?.t3TextureMasks){
            const raw=await fs.readFile(path.join(dir,"components","t3TextureMasks"));
            if(digest(raw)!==audit.components.t3TextureMasks)throw Error("WORLD_REPAIR_MASK_CHANGED");
            textureProof=textureCoverage(new (await import("../terrain/document.js")).TextureMasks(raw),audit.coverage.width,audit.coverage.height);
            audit.textureCoverage=textureProof;
          }
        }
        assertMissionCirculation(audit);
        for(const c of audit.operationalCourts??[])for(const w of c.workplaces??[]){
          if(!w.passed||!w.target||w.target.court!==c.id||!w.path?.length)throw Error("WORLD_WORKPLACE_EVIDENCE_MISSING: "+c.id+"/"+w.id);
          const start=c.approaches.find((a:{id:string})=>a.id===w.approach)?.points.at(-1);
          if(!start)throw Error("WORLD_WORKPLACE_UNKNOWN_GATE: "+c.id+"/"+w.id);
          verifiedWorkplaces.push({...w.target,start});
        }
        const spec=await this.planSpec(planId);
        if(spec.architecture?.referenceMode&&(!audit.compositionAudit||!audit.coverage||
          audit.coverage.width!==spec.width||audit.coverage.height!==spec.height))
          throw Error("WORLD_ARCHITECTURE_COVERAGE_GRID_MISMATCH");
        const expected=(spec.architecture?.courts??[]).flatMap(c=>(c.workplaces??[]).map(w=>({...w,court:c.id})));
        if(expected.length!==verifiedWorkplaces.length||expected.some(w=>!verifiedWorkplaces.some(v=>
          v.court===w.court&&v.id===w.id&&v.approach===w.approach&&v.group===w.group)))
          throw Error("WORLD_WORKPLACE_EVIDENCE_MISSING");
        if(sightlines&&audit.requiredViews?.length){
          const providers=this.providers();
          const resolution=await providers.document.dependencies.resolve(spec.dependencies,true);
          const layout=planWorld(spec);
          const resources=await this.resources(spec,layout,structureLayout(spec,layout),resolution);
          if(digest(JSON.stringify({spec,resources,layout}))!==planId)throw Error("WORLD_PLAN_INPUTS_CHANGED");
          const temp=await fs.mkdtemp(path.join(this.root(),"visibility-"));
          try{
            const restored=path.join(temp,"components");
            const imported=await providers.map.import(this.key(path.join(dir,"world.SC2Map")),this.key(restored),false);
            if(!("verification" in imported)||!audit.components||!audit.components.Objects||
               Object.keys(imported.verification.contentSha256).length!==Object.keys(audit.components).length||
               Object.entries(audit.components).some(([k,v])=>imported.verification.contentSha256[k]!==v))
              throw Error("WORLD_VISIBILITY_COMPONENTS_CHANGED");
            const copy=new Workspace(restored);
            const native=new Set([...implicitSc2CatalogFiles,...await providers.catalogFiles(),"actordata.xml","modeldata.xml","unitdata.xml","abildata.xml","waterdata.xml","footprintdata.xml","lightdata.xml"]);
            const browse=await prepareMissionCatalog(copy,providers.casc,{resolvedDependencies:resolution},native);
            const objects=new PlacementDocument(await fs.readFile(path.join(restored,"Objects"),"utf8")).list();
            const atlas=receipt.architecture.atlas;
            const source=await fs.readFile(this.workspace.resolveUserPath(atlas.survey));
            if(digest(source)!==atlas.surveySha256)throw Error("WORLD_VISIBILITY_SURVEY_CHANGED");
            const survey=JSON.parse(source.toString("utf8"));
            if(survey.source?.sha256!==revision||survey.source?.planId!==planId)throw Error("WORLD_VISIBILITY_SURVEY_REVISION");
            // The extracted archive is private to this read-only verification.
            // Share one catalogue index within it, never across revisions.
            const views=audit.requiredViews;
            const palette=new DecorPalette(browse,new ModelMeasurements(copy,providers.casc),undefined,true);
            visibility=await browse.withSnapshot(()=>sceneVisibility(spec,views,objects,palette,survey));
            if(digest(await fs.readFile(path.join(dir,"world.SC2Map")))!==revision)throw Error("WORLD_REVISION_CHANGED");
          }finally{await fs.rm(temp,{recursive:true,force:true});}
        }
        if(area&&audit.compositionAudit&&receipt.architecture.atlas?.survey){
          const atlas=receipt.architecture.atlas;
          const source=await fs.readFile(this.workspace.resolveUserPath(atlas.survey));
          if(digest(source)!==atlas.surveySha256)throw Error("WORLD_AREA_SURVEY_CHANGED");
          const survey=JSON.parse(source.toString("utf8"));
          if(survey.source?.planId!==planId||survey.source?.sha256!==revision||survey.source.gridOrigin!=="southwest")throw Error("WORLD_AREA_SURVEY_REVISION");
          inspection=inspectArea(area,survey,audit.compositionAudit,audit.requiredViews??[]);
        }
      }
      if(sightlines&&!visibility)throw Error("WORLD_VISIBILITY_REQUIRES_CAMERAS");
      if(area&&!inspection)throw Error("WORLD_AREA_REQUIRES_COMPOSITION_AUDIT");
      return {
        ...receipt,verifiedWorkplaces,...(textureProof&&{textureCoverage:textureProof}),...(inspection&&{inspection}),...(visibility&&{sightlines:visibility}),
        archive: this.key(path.join(dir, "world.SC2Map")),
        verifiedArchiveHash: true,
      };
    }
    throw Error("WORLD_REVISION_NOT_FOUND");
  }
  async critic(input: z.output<typeof campaignCriticInput>) {
    const build = await this.verify(input.planId, input.revision,undefined,input.sightlines);
    const spec=await this.planSpec(input.planId);
    const gameplay=input.gameReport && await inspectGameComposition(this.workspace,input.gameReport,input.revision,
      build.architecture?.auditSha256 ? JSON.parse(await fs.readFile(this.workspace.resolveUserPath(build.architecture.audit),"utf8")).components : undefined,
      (await this.layout(input.planId)).zones.map(z=>({...z,holdRadius:holdFloor(spec,z.id,z.center)?.radius})),async file=>{
        const dir=await fs.mkdtemp(path.join(this.root(),"check-probe-"));
        try{
          const result=await this.providers().map.import(file,this.key(path.join(dir,"components")),false);
          if(!("verification" in result))throw Error("WORLD_PROBE_IMPORT_UNVERIFIED");
          return result.verification.contentSha256;
        }finally{await fs.rm(dir,{recursive:true,force:true});}
      },build.verifiedWorkplaces,input.repeatGameReport);
    const requestedFrontages=spec.zones.filter(z=>spec.architecture?.sites[z.id]?.composition?.frontage).map(z=>z.id);
    return reviewCampaignBuild(this.workspace, input, {...build,requestedFrontages}, file => this.key(file),gameplay||undefined);
  }

  async refineCampaign(input: z.output<typeof campaignRefinementInput>, signal?: AbortSignal) {
    const baseline = await this.critic({ ...input.review, release: false });
    if (baseline.status !== "revise") throw Error("WORLD_CRITIC_REFINEMENT_REQUIRES_FINDINGS");
    const [source,original]=await Promise.all([this.verify(input.review.planId,input.review.revision),this.planSpec(input.review.planId)]);
    const confirmed=baseline.gameplay?.repeat?.stable??baseline.gameplay?.views??[];
    let dressing=input.preferDressing;
    let previousSurfaceDecision: {planId:string;revision:string;report:string;lower:number;upper:number}|undefined;
    const clusters=input.autoComposition && baseline.gameplay?.repeat && !confirmed.some(v=>v.repair)
      ? (await (await import("./sceneEvidence.js")).campaignIndex()).sources.flatMap(s=>s.clusters??[]) : [];
    let repair=input.autoComposition ? compositionRepair(original,confirmed,planWorld(original),true,dressing,0,clusters) : input.autoLighting ?
      (baseline.spill.length&&!confirmed.some(v=>v.repair)
        ? spillRepair(original,baseline.spill) : lightRepair(original,confirmed,baseline.gameplay?.repeat?.run.views)) : undefined;
    let preparedPlan:string|undefined;
    const prior=input.previousSurface;
    if (prior && baseline.gameplay?.repeat && !baseline.technicalFailures.length && repair &&
        repair.changes.length && repair.changes.every(c=>"id" in c && /^(Wear|Verge|Hold)[0-9]+G/.test(c.id))){
      preparedPlan=(await this.plan(repair.candidate)).planId;
      if (preparedPlan===prior.planId) {
        const previous=await this.critic({...prior,observations:[],keyZones:[],release:false});
        if (!previous.technicalFailures.length && previous.gameplay?.repeat &&
            exhaustedSurface(baseline.gameplay,previous.gameplay)) {
          const impact=await inspectRepairScope(this.workspace,source,await this.verify(prior.planId,prior.revision),
            repair.changes.map(c=>c.site));
          if (!impact.unrequested.length && !impact.regions.length && !impact.surface.length && impact.materials.texels>0) {
            previousSurfaceDecision={planId:prior.planId,revision:prior.revision,report:previous.report,
              lower:previous.gameplay.repeat.lower,upper:baseline.gameplay.repeat.upper};
            const rimOnly=repair.changes.every(c=>"id" in c && /^Hold[0-9]+G0$/.test(c.id));
            dressing=rimOnly?undefined:true;
            preparedPlan=undefined;
            repair=compositionRepair(original,confirmed,planWorld(original),true,dressing,0,[],rimOnly);
          }
        }
      }
    }
    const previousDressingDecisions:{planId:string;revision:string;report:string;sites:string[]}[]=[];
    const pastDressing=input.previousDressing??[];
    while (previousDressingDecisions.length<pastDressing.length && baseline.gameplay?.repeat &&
        !baseline.technicalFailures.length && repair?.changes.length &&
        repair.changes.every(c=>"id" in c && /^Accent[0-9]+$/.test(c.id) && "sector" in c && c.sector)) {
      preparedPlan??=(await this.plan(repair.candidate)).planId;
      const match=pastDressing.find(r=>r.planId===preparedPlan);
      if(!match || previousDressingDecisions.some(d=>d.planId===preparedPlan))break;
      const previous=await this.critic({...match,observations:[],keyZones:[],release:false});
      const sites=repair.changes.map(c=>c.site);
      if(previous.technicalFailures.length || !previous.gameplay?.repeat ||
         !exhaustedAccents(baseline.gameplay,previous.gameplay,sites))break;
      const impact=await inspectRepairScope(this.workspace,source,await this.verify(match.planId,match.revision),sites);
      const additions=repair.changes.map(c=>({site:c.site,count:"actors" in c?c.actors.length:0}));
      if(impact.unrequested.length || impact.surface.length || impact.materials.texels ||
         impact.regions.length!==sites.length ||
         !additions.every(c=>c.count && impact.regions.some(r=>r.site===c.site && r.requested &&
             r.removed===0 && r.added===c.count)))break;
      previousDressingDecisions.push({planId:match.planId,revision:match.revision,report:previous.report,sites});
      preparedPlan=undefined;
      repair=compositionRepair(original,confirmed,planWorld(original),true,dressing,previousDressingDecisions.length,clusters);
    }
    const reductions:ReturnType<typeof reduceAccents>=[];
    const options=new Map<string,ReturnType<typeof accentOptions>>();
    const retry:RetryAccent=(group,attempt)=>{
      if(!input.autoComposition||!repair||signal?.aborted||!/^(?:Accent|Spire)[0-9]+$/.test(group.id))return;
      const index=repair.changes.findIndex(c=>"id" in c && c.id===group.id && c.site===group.zone);
      if(index<0)return;
      const item=repair.changes[index];
      const targeted="sector" in item && item.sector?[group.id]:[];
      if("sector" in item && item.sector){
        const zone=repair.candidate.zones.find(z=>z.id===group.zone);
        const anchor=zone?.decorGroups?.find(g=>g.id===group.id && g.afterDressing);
        const view=confirmed.find(v=>v.site===group.zone);
        if(!view||!anchor||anchor.placement.kind!=="anchor")throw Error("WORLD_INVALID_ACCENT_RETRY");
        let choices=options.get(group.id);
        if(!choices){
          choices=zone && group.id.startsWith("Spire") && "role" in item
            ? verticalTrials(view,verticalPalette(item.role,zone),zone.landmark?.offset)
            : accentOptions(view,anchor,zone?.landmark?.offset);
          if (previousDressingDecisions.length || "pair" in item) {
            const {offset,heading}=anchor.placement;
            const start=choices.findIndex(o=>o.placement.offset.x===offset.x &&
              o.placement.offset.y===offset.y && o.placement.heading===heading);
            if(start>0)choices=[...choices.slice(start),...choices.slice(0,start)];
          }
          options.set(group.id,choices);
        }
        const next=choices[attempt+1];
        if(next){
          const trial={site:group.zone,id:group.id,before:anchor.members.map(m=>m.actor),
            after:next.members.map(m=>m.actor),reason:"insufficient clearance",attempt,
            rejected:anchor.placement,proposed:next.placement};
          reductions.push(trial);
          anchor.members=next.members;
          anchor.placement=next.placement;
          item.actors=trial.after;
          item.sector=next.sector;
          item.offset=next.placement.offset;
          return {...structuredClone(anchor),zone:group.zone};
        }
      }
      const [change]=reduceAccents(repair.candidate,[group.id],attempt,targeted);
      if(!change)return;
      reductions.push(change);
      if(!change.after.length){
        repair.changes.splice(index,1);
        return null;
      }
      const updated=repair.candidate.zones.find(z=>z.id===change.site)?.decorGroups?.find(g=>g.id===change.id);
      if(!updated||!("actors" in item))throw Error("WORLD_INVALID_ACCENT_RETRY");
      item.actors=change.after;
      if("offset" in item&&updated.placement.kind==="anchor")item.offset=updated.placement.offset;
      return {...structuredClone(updated),zone:group.zone};
    };
    const construct=async()=>{
      for(let attempt=0;;attempt++){
        const planId=preparedPlan ?? (repair ? (await this.plan(repair.candidate)).planId : input.candidatePlanId!);
        preparedPlan=undefined;
        if(planId===input.review.planId)throw Error(repair?"WORLD_REPAIR_NO_NEW_CHANGE":"WORLD_CRITIC_REFINEMENT_REQUIRES_NEW_PLAN");
        assertCampaignRefinement(original,await this.planSpec(planId));
        try{
          const built=await this.build(planId,"terrain",signal,source.scope??"full",
            attempt===0&&input.autoComposition?retry:undefined);
          return {built,planId};
        }catch(error){
          if(error instanceof CourtMarkingConflict && input.autoComposition && repair && !signal?.aborted){
            const index=repair.changes.findIndex(c=>c.site===error.site && "id" in c && c.id.startsWith("CourtMarkings"));
            if(index<0||!dropCourtTrial(repair.candidate,original,error.site))throw error;
            const [rejected]=repair.changes.splice(index,1);
            reductions.push({site:error.site,id:"id" in rejected?rejected.id:"",before:["Decal"],after:[],attempt,reason:error.message});
            if(!repair.changes.length)throw Error("WORLD_REPAIR_NO_NEW_CHANGE "+JSON.stringify(reductions), { cause: error });
            continue;
          }
          if(!(error instanceof ReplanAccents)||attempt!==0||!repair||signal?.aborted)throw error;
          // All vertical placements were blocked. Keep the existing surface/detail fallback reachable.
          if(!repair.changes.length && reductions.length && reductions.every(r=>/^Spire[0-9]+$/.test(r.id))){
            repair=compositionRepair(original,confirmed,planWorld(original),false,dressing);
            continue;
          }
          if(!repair.changes.length)throw Error("WORLD_REPAIR_NO_NEW_CHANGE "+JSON.stringify(reductions), { cause: error });
        }
      }
    };
    const {planId,built}=await construct();
    const verified=repair&&await this.verify(planId,built.revision);
    const impact=repair&&await inspectRepairScope(this.workspace,source,verified,repair.changes.map(c=>c.site));
    let missionProof;
    if(repair?.changes.some(c=>"id" in c && /^Hold[0-9]+G[01]$/.test(c.id)) && (source.scope??"full")==="full"){
      const [before,after]=await Promise.all([
        verifyHoldMission(this.workspace,source.architecture,input.review.revision),
        verifyHoldMission(this.workspace,verified.architecture,built.revision),
      ]);
      if(!before.objects||before.objects!==after.objects||before.sha256!==after.sha256)
        throw Error("WORLD_HOLD_GAMEPLAY_CHANGED");
      missionProof=before;
    }
    return { status: "needs_review", planId, revision: built.revision, ...(missionProof&&{missionProof}), ...(repair&&{changes:repair.changes,impact,reductions}),
      draftArchive: built.archive, ...(previousSurfaceDecision && {previousSurfaceDecision}), ...(previousDressingDecisions.length && {previousDressingDecisions}), baselineReview: baseline.report, repairs: baseline.repairs };
  }

  private async planSpec(planId: string) {
    const payload = await fs.readFile(path.join(this.root(), planId, "plan.json"), "utf8");
    if (digest(payload) !== planId) throw Error("WORLD_STALE_PLAN");
    return resolveWorldSpec(JSON.parse(payload).spec);
  }

  async prepareLayoutProbe(source: string, revision: string) {
    const root = path.join(this.root(), "layout-probes");
    await fs.mkdir(root, { recursive: true });
    const scratch = await fs.mkdtemp(path.join(root, "probe-"));
    const components = path.join(scratch, "components");
    const output = path.join(scratch, "Movement.SC2Map");
    const { map } = this.providers();
    try {
      const sourceFile = this.workspace.resolveUserPath(source);
      if (digest(await fs.readFile(sourceFile)) !== revision) throw Error("WORLD_PROBE_SOURCE_CHANGED");
      const before = await map.import(source, this.key(components), false);
      if (!("verification" in before)) throw Error("WORLD_PROBE_IMPORT_UNVERIFIED");
      await fs.writeFile(path.join(components, "MapScript.galaxy"), emptyMapBootstrap, { flag: "wx" });
      const after = await map.export(this.key(components), this.key(output), false, false);
      if (!("verification" in after) || !after.verification.reopened)
        throw Error("WORLD_PROBE_EXPORT_UNVERIFIED");
      const verified = before.verification.contentSha256;
      const hashes = after.verification.contentSha256;
      if (Object.keys(hashes).length !== Object.keys(verified).length + 1 ||
          hashes["MapScript.galaxy"] !== digest(emptyMapBootstrap) ||
          Object.entries(verified).some(([entry, sha]) => hashes[entry] !== sha))
        throw Error("WORLD_PROBE_ARCHIVE_COMPONENT_CHANGED");
      if (digest(await fs.readFile(sourceFile)) !== revision) throw Error("WORLD_PROBE_SOURCE_CHANGED");
      return { kind: "private-layout-probe", archive: this.key(output), sourceRevision: revision,
        revision: digest(await fs.readFile(output)), addedComponent: "MapScript.galaxy",
        verifiedComponents: Object.keys(verified).length };
    } finally {
      await fs.rm(components, { recursive: true, force: true });
    }
  }
}
