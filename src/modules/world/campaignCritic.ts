import {weakHold} from "./holdBoundary.js";
import {compareTerrainExtent} from "./terrainOverview.js";
import {reviewSpill,type LooseLight} from "./sceneSpill.js";
import {silhouetteReview,frontageReview} from "./gameSilhouette.js";
import {inspectFrameBorder} from "./frameBorders.js";
import {materialSeams} from "./materialSeams.js";
import {parseState} from "../terrain/operations.js";
import {inspectPlaythrough} from "./playthroughReview.js";
import { assessRequiredViews,type ViewRequest } from "./sceneReview.js";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { Workspace } from "../../core/workspace.js";
import { evaluateWorldPolicy, type MissionArchitectureAudit } from "./missionArchitectureAudit.js";
import { inspectNativeFrame, nativeComparisonInput, nativeFramePair } from "./nativeComparison.js";
import { keyZoneFindings, validateKeyZoneFindings, writeKeyZoneSheet } from "./campaignKeyZones.js";
import type { WorldSpec } from "./plan.js";

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const file = z.string().min(1).max(512);
const atlasAxis = z.enum(["mission-route", "terrain", "encounters", "materials", "functional-props", "lighting", "storytelling", "map-edge"]);
const text = z.string().trim().min(12).max(1200);
const observations = z.array(z.object({
  axis: atlasAxis,
  title: z.string().trim().min(4).max(100),
  verdict: z.enum(["pass", "rework"]),
  frames: z.array(z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,31}$/)).min(1).max(12),
  observed: text,
  repair: text.optional(),
}).strict().refine(row => row.verdict === "pass" || row.repair, "Rework requires a repair instruction")).max(40);

export const campaignCriticInput = z.object({
  planId: hash,
  revision: hash,
  reference: z.object({ archive: file, revision: hash }).strict().optional(),
  gameReport:file.optional(),repeatGameReport:file.optional(),
  sightlines:z.boolean().optional(),
  playthrough:file.optional(),
  frames: nativeComparisonInput.optional(),
  terrainOverviewId:z.string().min(1).max(32).optional(),
  reframed:z.array(z.object({id:z.string().regex(/^View[1-9][0-9]*$/),photo:file,receipt:file}).strict()).max(256).optional(),
  views:z.array(z.object({id:z.string().regex(/^View[1-9][0-9]*$/),photo:file,receipt:file}).strict()).max(256).optional(),
  observations: observations.default([]),
  keyZones: keyZoneFindings.default([]),
  release: z.boolean().default(false),
}).strict().refine(input=>!input.terrainOverviewId||input.frames?.some(f=>f.id===input.terrainOverviewId),"Terrain overview requires a pinned pair").refine(input => !input.repeatGameReport || !!input.gameReport,"A repeated game requires the first game report").refine(input => !input.frames || input.reference, "Frame pairs require a pinned reference archive");
const pastTrial=z.object({planId:hash,revision:hash,gameReport:file,repeatGameReport:file}).strict();
export const campaignRefinementInput = z.object({
  review: campaignCriticInput,
  candidatePlanId: hash.optional(),
  autoLighting:z.literal(true).optional(),
  autoComposition:z.literal(true).optional(),
  preferDressing:z.literal(true).optional(),
  previousSurface:pastTrial.optional(),
  previousDressing:z.array(pastTrial).min(1).max(3).optional(),
}).strict().refine(a=>!a.previousSurface || (a.autoComposition && !a.preferDressing &&
  a.review.repeatGameReport && a.previousSurface.revision!==a.review.revision &&
  a.previousSurface.gameReport!==a.previousSurface.repeatGameReport),
  "A surface comparison requires distinct repeated reviews and automatic composition")
  .refine(a=>!a.previousDressing || (a.autoComposition && a.review.repeatGameReport &&
    new Set(a.previousDressing.map(x=>x.planId)).size===a.previousDressing.length &&
    a.previousDressing.every(x=>x.revision!==a.review.revision && x.gameReport!==x.repeatGameReport)),
    "Dressing history needs distinct plans and repeated game reports")
  .refine(a=>!a.preferDressing||!!a.autoComposition,"Dressing requires automatic composition").refine(a=>[a.candidatePlanId,a.autoLighting,a.autoComposition].filter(Boolean).length===1,"Choose one refinement method");

type CriticInput = z.output<typeof campaignCriticInput>;
type Sightlines=Awaited<ReturnType<typeof import("./sceneVisibility.js").sceneVisibility>>;
type Audit = MissionArchitectureAudit & {
  compositionAudit?: {spares?:LooseLight[];frontage?:ReturnType<typeof import("./sceneFrontage.js").readFrontage>;sightlines?:Sightlines;purpose?:{status:string};materialSeams?:{status:string};
    scenes?:ReturnType<typeof import("./sceneAudit.js").sceneAudit>["scenes"]};
  components?:Record<string,string>;
  coverage?:ReturnType<typeof import("./worldCoverage.js").worldCoverage>;
  requiredViews?: ViewRequest[]; archiveSha256?: string; archiveComponentsVerified?: boolean };
export type CampaignCriticBuild = Parameters<typeof inspectPlaythrough>[4] & { textureCoverage?:ReturnType<typeof import('./worldCoverage.js').textureCoverage>;requestedFrontages?:string[];sightlines?:Sightlines;archive: string; revision: string; scope?: string;
  archiveReopened?: boolean; architecture?: { audit: string;atlas?:{survey:string;surveySha256:string} } };

const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
async function readArchive(workspace: Workspace, filename: string, revision: string) {
  const resolved = workspace.resolveUserPath(filename);
  if (!/\.sc2map$/i.test(resolved)) throw Error("WORLD_CRITIC_EXPECTED_MAP");
  const bytes = await fs.readFile(resolved);
  if (digest(bytes) !== revision) throw Error("WORLD_CRITIC_ARCHIVE_CHANGED");
  return bytes;
}

type Frame = { id: string; kind: "full-map" | "matched-viewport" | "terrain-overview" };
const closeViewAxes = new Set(["materials", "functional-props", "lighting", "storytelling"]);
const wideViewAxes = new Set(["mission-route", "map-edge"]);

export function campaignCriticDecision(technicalFailures: string[], frames: Frame[],
  notes: CriticInput["observations"]) {
  const byId = new Map(frames.map(frame => [frame.id, frame.kind]));
  const missing = atlasAxis.options.filter(axis => !notes.some(row => row.axis === axis));
  const insufficient = notes.filter(row => row.frames.some(id => !byId.has(id)) ||
    (closeViewAxes.has(row.axis) && !row.frames.some(id => byId.get(id) === "matched-viewport")) ||
    (wideViewAxes.has(row.axis) && !row.frames.some(id => byId.get(id) === "full-map" || byId.get(id)==="terrain-overview")));
  if (insufficient.length) throw Error("WORLD_CRITIC_OBSERVATION_WITHOUT_MATCHED_VIEW: " + insufficient.map(row => row.title).join(", "));
  const rework = notes.filter(row => row.verdict === "rework");
  const missingViews = (["full-map", "matched-viewport"] as const).filter(kind => !frames.some(frame => frame.kind === kind));
  const status = technicalFailures.length || rework.length ? "revise" :
    missing.length || missingViews.length ? "needs_review" : "accepted";
  return { status, missing, missingViews, repairs: rework.map(({ axis, title, observed, repair, frames }) =>
    ({ axis, title, observed, repair: repair!, frames })) } as const;
}

export async function reviewCampaignBuild(workspace: Workspace, input: CriticInput,
  build: CampaignCriticBuild, key: (file: string) => string,
  gameplay?:Awaited<ReturnType<typeof import("./gameComposition.js").inspectGameComposition>>) {
  const archive = await readArchive(workspace, build.archive, input.revision);
  const technicalFailures: string[] = [];
  const audit: Audit | undefined = build.architecture && JSON.parse(await fs.readFile(
    workspace.resolveUserPath(build.architecture.audit), "utf8"));
  if (!audit || audit.archiveSha256 !== input.revision || !audit.archiveComponentsVerified || !build.archiveReopened)
    technicalFailures.push("Packed campaign terrain, architecture or placements were not verified on this revision.");
  else technicalFailures.push(...evaluateWorldPolicy(audit));
  if (input.reference) {
    if (input.reference.revision === input.revision) throw Error("WORLD_CRITIC_REFERENCE_EQUALS_CANDIDATE");
    await readArchive(workspace, input.reference.archive, input.reference.revision);
  }
  const verifiedViews:{id:string;frame:Awaited<ReturnType<typeof inspectNativeFrame>>}[]=[];
  const viewHashes=new Set<string>();
  for(const view of input.views??[]){
    if(!audit?.requiredViews?.some(v=>v.id===view.id)||verifiedViews.some(v=>v.id===view.id))
      throw Error("WORLD_CRITIC_UNEXPECTED_VIEW: "+view.id);
    const frame=await inspectNativeFrame(workspace,view,input.revision);
    if(viewHashes.has(frame.sha256))throw Error("WORLD_CRITIC_DUPLICATE_VIEW: "+view.id);
    viewHashes.add(frame.sha256);
    verifiedViews.push({id:view.id,frame});
  }
  const frames = [];
  const evidenceKeys = new Set<string>();
  for (const pair of input.frames ?? []) {
    const [reference, candidate] = await Promise.all([
      inspectNativeFrame(workspace, pair.reference, input.reference!.revision),
      inspectNativeFrame(workspace, pair.candidate, input.revision),
    ]);
    if (reference.overview && (!reference.objectFilters?.units || !reference.objectFilters.doodads))
      throw Error("WORLD_CRITIC_FILTERED_OVERVIEW");
    const evidence = `${reference.sha256}:${candidate.sha256}`;
    if (evidenceKeys.has(evidence)) throw Error("WORLD_CRITIC_DUPLICATE_FRAME_PAIR");
    evidenceKeys.add(evidence);
    if(audit?.requiredViews?.some(view=>view.id===pair.id)){
      if(verifiedViews.some(v=>v.id===pair.id)||viewHashes.has(candidate.sha256))throw Error("WORLD_CRITIC_DUPLICATE_VIEW: "+pair.id);
      verifiedViews.push({id:pair.id,frame:candidate});
      viewHashes.add(candidate.sha256);
    }
    const matched=nativeFramePair(reference,candidate);
    const info={id:pair.id,title:pair.title,purpose:pair.purpose,...matched};
    if(input.terrainOverviewId===pair.id){
      if(audit?.requiredViews?.some(v=>v.id===pair.id))throw Error("WORLD_TERRAIN_OVERVIEW_RESERVED_VIEW");
      const extent=await compareTerrainExtent(workspace.resolveUserPath(input.reference!.archive),
        workspace.resolveUserPath(build.archive),reference,candidate);
      await readArchive(workspace,input.reference!.archive,input.reference!.revision);
      await readArchive(workspace,build.archive,input.revision);
      frames.push({...info,kind:"terrain-overview" as const,extent});
    }else frames.push(info);
  }
  const baseDecision = campaignCriticDecision(technicalFailures, frames.map(frame => ({
    id: frame.id, kind: frame.kind,
  })), input.observations);
  const { zoneRepairs, missingZoneFindings } = validateKeyZoneFindings(frames, input.keyZones);
  const required=audit?.requiredViews??[];
  const sightlines=build.sightlines??audit?.compositionAudit?.sightlines;
  const playthrough=input.playthrough?await inspectPlaythrough(workspace,input.playthrough,input.planId,input.revision,build,required,sightlines?.gameFrames):undefined;
  if(playthrough?.diagnostics==="errors")technicalFailures.push("Runtime errors in playthrough");
  const phaseIds=new Set(playthrough?.observations.map(o=>o.id));
  const initialReview=assessRequiredViews(required.filter(v=>v.phase==="initial"||!phaseIds.has(v.id)),verifiedViews);
  const spill=await reviewSpill(audit?.compositionAudit?.spares??[],required,verifiedViews,
    new Set(initialReview.verified.map(v=>v.id)));
  const borders=[];
  for(const entry of initialReview.verified){
    const original=verifiedViews.find(v=>v.id===entry.id)!.frame as Awaited<ReturnType<typeof inspectNativeFrame>>;
    const view=required.find(v=>v.id===entry.id)!;
    const edge=await inspectFrameBorder(original.bytes,view);
    if(!edge)continue;
    const correction=input.reframed?.find(v=>v.id===entry.id);
    if(!correction){borders.push({...edge,status:"review"});continue;}
    if(!edge.camera)throw Error("WORLD_VIEW_REFRAME_UNAVAILABLE");
    const revised=await inspectNativeFrame(workspace,correction,input.revision);
    const target={...view,camera:edge.camera};
    const confirmation=assessRequiredViews([target],[{id:view.id,frame:revised}]);
    if(viewHashes.has(revised.sha256)||confirmation.missing.length||original.width!==revised.width||
       original.height!==revised.height||original.backend!==revised.backend)throw Error("WORLD_INVALID_REFRAME "+entry.id);
    viewHashes.add(revised.sha256);
    const remaining=await inspectFrameBorder(revised.bytes,target);
    borders.push({...edge,sha256:revised.sha256,remaining,status:remaining||confirmation.repairs.length?"review":"reframed"});
  }
  if((input.reframed?.length??0)!==borders.filter(b=>"sha256" in b).length)throw Error("WORLD_UNEXPECTED_REFRAME");
  const viewReview={...initialReview,borders};
  const missingPhases=required.filter(v=>v.phase!=="initial"&&!phaseIds.has(v.id));

  let seams=audit?.compositionAudit?.materialSeams;
  // Early composition audits predate the seam scan. Replay only on retained
  // component bytes with matching digests and the original playable rectangle.
  const atlas=build.architecture?.atlas;
  if(!seams&&audit?.compositionAudit&&audit.components&&atlas){
    const files=new Map<string,Buffer>();
    try{
      const data=await fs.readFile(workspace.resolveUserPath(atlas.survey));
      if(digest(data)!==atlas.surveySha256)throw Error("WORLD_CRITIC_SURVEY_CHANGED");
      const survey=JSON.parse(data.toString("utf8"));
      if(survey.source?.sha256!==input.revision||survey.source?.planId!==input.planId)throw Error("WORLD_CRITIC_SURVEY_REVISION");
      for(const [name,sha] of Object.entries(audit.components)){
        if(!/^t3[A-Za-z0-9.]+$/.test(name))continue;
        const component=await fs.readFile(workspace.resolveUserPath(path.join(path.dirname(build.archive),"components",name)));
        if(digest(component)!==sha)throw Error("WORLD_CRITIC_COMPONENT_CHANGED "+name);
        files.set(name,component);
      }
      if(files.has("t3TextureMasks")&&survey.playable)seams=materialSeams(parseState(files),survey.playable);
    }catch(error){
      if((error as NodeJS.ErrnoException).code!=="ENOENT")throw error;
    }
  }
  const projections=sightlines?.gameFrames?.map(f=>({...f,review:silhouetteReview(f)}));
  const meshReview=sightlines?.checks.filter(v=>v.status!=="no_mesh_intersection")??[];
  const sceneChecks=audit?.compositionAudit?.scenes?.map(scene=>{
    const cameras=required.filter(v=>v.site===scene.id).map(v=>{
      const editor=viewReview.verified.find(f=>f.id===v.id);
      const live=playthrough?.observations.filter(f=>f.id===v.id)??[];
      return {id:v.id,phase:v.phase,purpose:v.purpose,editor:editor?.sha256,
        mesh:sightlines?.checks.find(c=>c.id===v.id),game:live.map(f=>f.sha256),captured:v.phase==="initial"?!!editor:live.length>0};
    });
    const game=gameplay?.views.find(v=>v.site===scene.id);
    return {...scene,revision:input.revision,cameras,projection:projections?.find(p=>p.site===scene.id),gameplay:game&&{sha256:game.sha256,findings:game.findings},
      evidence:cameras.length&&cameras.every(c=>c.captured)?"captured":"missing"};
  });
  const pendingEvidence=audit?.compositionAudit ? [
    ...(sightlines?.motion??[]).filter(r=>r.status!=="no_sampled_intersection").map(r=>"travel visibility "+r.id),
    ...(sightlines?.gameMotion??[]).filter(r=>r.status!=="no_sampled_intersection").map(r=>"game travel visibility "+r.id),
    ...meshReview.map(v=>"visibility "+v.id),
    ...frontageReview(audit.compositionAudit.frontage??[],projections??[]),
    ...(projections??[]).flatMap(p=>p.review.map(reason=>"game projection "+p.site+" "+reason)),
    ...(seams?.status!=="clear"?["material seams"]:[]),
    ...(sceneChecks??[]).filter(s=>s.evidence==="missing").map(s=>"scene "+s.id),
    ...(build.textureCoverage?.status!=="passed"?["texture weights"]:[]),
    ...(audit.coverage?.status!=="passed"?["coverage"]:[]),
    ...(audit.compositionAudit.purpose?.status!=="passed"?["cell purpose"]:[]),
    ...(!audit.requiredViews?.length?["camera manifest"]:[]),
    ...(!gameplay?["game report"]:[]),
    ...(gameplay && gameplay.routeChecks===0?["ground routes not tested in camera report"]:[]),
    ...(gameplay?.views??[]).filter(v=>v.hold?.status==="insufficient").map(v=>"hold visibility "+v.site),
    ...(build.requestedFrontages??[]).filter(site=>!audit.compositionAudit?.frontage?.some(d=>d.site===site)).map(site=>"missing frontage readback "+site),
    ...(audit.compositionAudit.frontage??[]).filter(f=>f.status==="unresolved").map(f=>"unresolved "+f.site+"/"+f.purpose+" "+f.reason),
    ...(gameplay?.operatorChecks??[]).filter(o=>!o.confirmed).map(o=>"unconfirmed work side "+o.court+"/"+o.workplace),
    ...(gameplay?.repeat?.unstable??[]).map(site=>"unstable game findings "+site),
    ...(gameplay?.repeat?.stable ?? gameplay?.views ?? [])
      .filter(v => v.findings.includes("inspect_near_white_highlights"))
      .map(v => "inspect highlights " + v.site),
    ...(gameplay?.repeat?.run.unresolvedChecks??[]).map(c=>"repeat "+c.id+" "+c.status),
    ...(gameplay?.repeat?.run.visualPairs.duplicates?["identical images at distinct repeat sites"]:[]),
    ...(gameplay?.missingSites??[]).map(id=>"game camera "+id),
    ...(gameplay?.unresolvedChecks??[]).map(c=>c.id+" "+c.status),
    ...(gameplay?.visualPairs.duplicates?["identical images at distinct game sites"]:[]),
    ...(playthrough?.diagnostics==="inconclusive"?["playthrough diagnostics"]:[]),
    ...missingPhases.map(v=>"playthrough "+v.id),
  ]:[];
  const status = spill.length||borders.some(b=>b.status==="review")||technicalFailures.length || zoneRepairs.length || viewReview.repairs.length || gameplay?.views.some(v=>v.repair||v.findings.includes(weakHold)||v.findings.includes("little_spatial_detail_variation")) ? "revise" :
    baseDecision.status==="accepted"&&(viewReview.missing.length||pendingEvidence.length)?"needs_review":
    baseDecision.status === "accepted" && missingZoneFindings.length ? "needs_review" : baseDecision.status;
  const decision = { ...baseDecision, status, spill,...(build.textureCoverage&&{textureCoverage:build.textureCoverage}), ...(sightlines&&{sightlines}),...(seams&&{materialSeams:seams}), ...(sceneChecks&&{sceneChecks}), ...(playthrough && {playthrough}), ...(pendingEvidence.length&&{pendingEvidence}), ...(gameplay && {gameplay}), ...(audit?.requiredViews && {viewReview}) } as const;
  const root = workspace.resolveUserPath(".sc2mcp-output/campaign-reviews");
  await fs.mkdir(root, { recursive: true });
  const directory = await fs.mkdtemp(path.join(root, "review-"));
  const sheet = await writeKeyZoneSheet(directory, input.frames ?? [], frames, input.keyZones,
    file => workspace.resolveUserPath(file));
  const artifact = input.release && decision.status === "accepted" ? path.join(directory, "Reviewed.SC2Map") : undefined;
  if (artifact) await fs.writeFile(artifact, archive, { flag: "wx" });
  const report = path.join(directory, "Review.json");
  await fs.writeFile(report, JSON.stringify({ schemaVersion: 1, planId: input.planId, revision: input.revision,
    reference: input.reference, ...decision, technicalFailures, frames, observations: input.observations, keyZones: input.keyZones, zoneRepairs, missingZoneFindings,
    ...(sheet && { keyZoneSheet: key(sheet) }),
    ...(artifact && { releasedArchive: key(artifact) }),
  }, null, 2));
  return { ...decision, revision: input.revision, technicalFailures, verifiedFrames: frames.length,
    zoneRepairs, missingZoneFindings, keyZoneSheet: sheet ? key(sheet) : null,
    releaseRequested: input.release, releasedArchive: artifact ? key(artifact) : null, report: key(report) };
}

export function assertCampaignRefinement(original: WorldSpec, candidate: WorldSpec) {
  const fixed = (spec: WorldSpec) => ({ mode: spec.mode, name: spec.name, seed: spec.seed, width: spec.width,
    height: spec.height, bounds: spec.playableBounds, starts: spec.starts, objective: spec.objective,
    phases: spec.architecture?.phases.map(({ id, front }) => ({ id, front })),
    assaults: spec.architecture?.firstLook?.stops.filter(stop => stop.kind === "assault").map(stop => stop.site),
    requiredJourneys: spec.architecture?.journeys.filter(journey => journey.required || journey.requiredProfiles.length)
      .map(({ id, profiles, requiredProfiles, profileRadii, routePolicy, required }) => ({ id, profiles, requiredProfiles, profileRadii, routePolicy, required })),
    detours: spec.architecture?.detours.map(({ id, profiles }) => ({ id, profiles })),
  });
  if (JSON.stringify(fixed(original)) !== JSON.stringify(fixed(candidate)))
    throw Error("WORLD_CRITIC_REFINEMENT_CHANGED_MISSION_CONTRACT");
}
