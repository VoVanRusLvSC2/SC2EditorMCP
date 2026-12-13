import { campaignKey, type CampaignCatalog } from "./campaignCatalog.js";
import { sceneRole } from "./sceneEvidenceInputs.js";
export { sceneRole } from "./sceneEvidenceInputs.js";
import { rockAssociation } from "./rockFringe.js";
import { approachStudies } from "./approachStudies.js";
import { rampStudies } from "./rampStudies.js";
import { regionStudies } from "./eventSpacing.js";
import { measuredReferences } from "./referenceMeasurements.js";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import { projectPath } from "../../app/paths.js";
import { freshDecorRevision, readDecorEvidence } from "../../core/authoring/decorEvidence.js";
import { z } from "zod";
type Role = z.infer<typeof sceneRole>;
const indicators: Record<Role, string[]> = {
  base: ["near_gameplay_buildings", "perimeter_fragment"],
  loading: ["storage_fragment", "props/vehicles"],
  forest: ["grove_fragment", "nature/ground_plants"],
  laboratory: ["infrastructure/pipes_power", "infrastructure/lights"],
  city: ["buildings/structures", "infrastructure/roads_bridges"],
  transition: ["perimeter_fragment", "grove_fragment"],
};
type Group = {
  id: string;
  hints: string[];
  role_counts: Record<string, number>;
  source_bbox: { min: number[]; max: number[] };
};
// Source measurements and review locations must use the same role criteria.
// Keep the original file order for equal aspect ratios.
export function sceneGroups<T extends Group>(groups: T[], role: Role) {
  return groups.flatMap((group) => {
    if (!indicators[role].some((k) => group.hints.includes(k) || group.role_counts[k]))
      return [];
    const [x, y] = group.source_bbox.max.map((n, i) => n - group.source_bbox.min[i]);
    return x >= 2 && y >= 2
      ? [{ group, id: group.id, aspect: Math.max(x, y) / Math.min(x, y) }]
      : [];
  });
}

export type ReferenceRule = {
  rockFringe?: ReturnType<typeof rockAssociation>;
  flank?: (typeof rampStudies)[number];
  local?: (typeof measuredReferences)[number];
  id: string;
  revision: string;
  role: Role;
  tileSet: string;
  sample: number;
  aspect: number;
  relationship: string;
  group: string;
};
const opening: Record<string, Role> = {
  traynor01: "city",
  traynor02: "loading",
  traynor03: "base",
};
export const relationships: Record<Role, string> = {
  city: "Preserve a broad sightline into the square and frame both street edges.",
  loading: "Reserve a clear unloading axis and a lateral storage bay.",
  base: "Keep the resource side behind a clear gate approach.",
  forest: "Frame a clearing with uneven flanks outside the trail.",
  laboratory: "Separate service equipment from the circulation spine.",
  transition: "Continue a shared clear route across the material seam.",
};
type SurveyProp = { kind:string; Type?:string; Position?:string; Variation?:string; Rotation?:string };
export type ClusterEvidence = {
  source:string; revision:string; actor:string; samples:number; close:number;
  distance:number; turn:number; variants:[number,number];
};

// Keep only relative statistics. Each pivot votes once, so a dense patch
// cannot contribute a quadratic number of pairs. Drop coincident pivots.
export function clusterEvidence(source:string, revision:string, objects:SurveyProp[]) {
  const evidence:ClusterEvidence[]=[];
  for (const actor of ["Spires","RockLarge","ChiseledRock","AgriaTree"]) {
    const points = new Map<string,{x:number;y:number;variant:number;angle:number}>();
    for (const o of objects) {
      if (o.kind!=="ObjectDoodad" || o.Type!==actor || !o.Position) continue;
      const [x,y]=o.Position.split(",").map(Number);
      const variant=Number(o.Variation??0),angle=Number(o.Rotation??0);
      if (![x,y,angle].every(Number.isFinite) || !Number.isInteger(variant) || variant<0 || variant>127) continue;
      points.set(x+","+y,{x,y,variant,angle});
    }
    const group=[...points.values()];
    if (group.length<16) continue;
    const distance:number[]=[],turn:number[]=[];
    const pairs=new Map<string,number>();
    // A six-cell bucket and its eight neighbours cover the open search
    // radius. Equal distances keep catalogue order across bucket edges.
    const bins = new Map<string,number[]>();
    for (const [i,p] of group.entries()) {
      const key = Math.floor(p.x/6)+","+Math.floor(p.y/6);
      const bucket = bins.get(key);
      if (bucket) bucket.push(i);
      else bins.set(key,[i]);
    }
    for (const a of group) {
      let step = 6, nearest = -1;
      const col = Math.floor(a.x/6), row = Math.floor(a.y/6);
      for (let dx=-1; dx<=1; dx++) for (let dy=-1; dy<=1; dy++) {
        const bucket = bins.get((col+dx)+","+(row+dy));
        if (!bucket) continue;
        for (const index of bucket) {
          const b = group[index];
          if (a===b) continue;
          const d = Math.hypot(a.x-b.x,a.y-b.y);
          if (d<step || (d===step && index<nearest)) {
            step=d;
            nearest=index;
          }
        }
      }
      const neighbor = group[nearest];
      if(!neighbor)continue;
      distance.push(step);
      turn.push(Math.acos(Math.cos(a.angle-neighbor.angle))*180/Math.PI);
      if(a.variant===neighbor.variant)continue;
      const key=[a.variant,neighbor.variant].sort((a,b)=>a-b).join(",");
      pairs.set(key,(pairs.get(key)??0)+1);
    }
    const pair=[...pairs].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]))[0];
    if(distance.length*3<group.length*2 || !pair || pair[1]<3)continue;
    const median=(values:number[])=>{
      values.sort((a,b)=>a-b);
      return (values[Math.floor((values.length-1)/2)]+values[Math.floor(values.length/2)])/2;
    };
    const [first,second]=pair[0].split(",").map(Number);
    evidence.push({source,revision,actor,samples:group.length,close:distance.length,
      distance:Math.round(median(distance)*100)/100,turn:Math.round(median(turn)),variants:[first,second]});
  }
  return evidence.sort((a,b)=>b.close/b.samples-a.close/a.samples||b.close-a.close);
}

async function indexCampaign(catalog:CampaignCatalog) {
  const campaign=campaignKey(catalog);
  const evidence = await readDecorEvidence();
  const rules: ReferenceRule[] = [];
  const sources = [];
  const root = "resources/authoring-catalog/";
  const specialized = campaign==="wol" ? await readFile(
    projectPath(root + "style_rules/wol_opening_composition.json"),
  ) : Buffer.from('{"missions":[]}');
  const studies = JSON.parse(specialized.toString()).missions as {
    id: string;
    sourceObjectsSha256: string;
  }[];
  for (const [id, m] of Object.entries(evidence.missions)) {
    if (m?.campaign !== campaign) continue;
    if (m.mapRole !== "main" || m.status !== "measured" || !m.tileset) {
      sources.push({
        id,
        status: m.status,
        reason: m.mapRole !== "main" ? "outside_main" : "unmeasured",
      });
      continue;
    }
    if (!/^[a-z0-9_]+$/i.test(id)) throw Error("WORLD_REFERENCE_ID");
    const paths = [
      "locations/source_maps/" + campaign + "/" + id + ".json.gz",
      "locations/candidates/" + campaign + "/" + id + ".json.gz",
      "campaigns/" + campaign + "/main/" + id + ".json",
    ];
    const [objects, groups, catalog] = await Promise.all(
      paths.map((f) => readFile(projectPath(root + f))),
    );
    const source = JSON.parse(gunzipSync(objects).toString());
    const candidates = JSON.parse(gunzipSync(groups).toString());
    const mission = JSON.parse(catalog.toString());
    if (source.map !== candidates.map || mission.tileset !== m.tileset)
      throw Error("WORLD_REFERENCE_MISMATCH: " + id);
    const study = studies.find((s) => s.id === id);
    const revision = createHash("sha256")
      .update(objects)
      .update(groups)
      .update(catalog)
      .update(evidence.revision)
      .update(study ? specialized : "")
      .digest("hex");
    const rockFringe=rockAssociation(source.objects);
    const flank=rampStudies.find(p=>p.id===id);
    const local = measuredReferences.find((m) => m.id === id);
    sources.push({
      id,
      revision,
      flank,
      eventRegions: regionStudies.find((study) => study.id === id),
      local,
      approaches: approachStudies.find(m=>m.id===id && m.revision===local?.revision),
      paths,
      objects: source.objects.length,
      rockFringe,
      clusters: clusterEvidence(id,revision,source.objects),
      instances: m.instances,
      groups: candidates.groups.length,
      materials: mission.texture_slots,
      study,
      source: m.source,
      status: "measured",
    });
    for (const role of sceneRole.options) {
      const shapes = sceneGroups(candidates.groups as Group[], role).sort(
        (a, b) => a.aspect - b.aspect,
      );
      const median = shapes[Math.floor(shapes.length / 2)];
      if (!median) continue;
      rules.push({
        id,
        role,
        revision,
        local,
        flank,
        ...(role==="transition"&&rockFringe&&{rockFringe}),
        tileSet: m.tileset,
        sample: shapes.length,
        aspect: Math.round(median.aspect * 100) / 100,
        group: median.id,
        relationship: relationships[role],
      });
    }
  }
  return { sources, rules };
}
const cached = new Map<CampaignCatalog,ReturnType<typeof indexCampaign>>();
export function campaignIndex(catalog:CampaignCatalog="wol_main") {
  let index=cached.get(catalog);
  if(!index){
    index=indexCampaign(catalog).catch(error=>{cached.delete(catalog);throw error});
    cached.set(catalog,index);
  }
  return index;
}
/** Re-read source bytes before accepting a persisted decision, even on a warm MCP process. */
export async function campaignRevision(policy:CampaignCatalog) {
  const {sources}=await campaignIndex(policy);
  const root="resources/authoring-catalog/";
  try{
    const revision=await freshDecorRevision();
    const specialized=policy==="wol_main"?await readFile(projectPath(root+"style_rules/wol_opening_composition.json")):undefined;
    const studies=new Set<string>(specialized?JSON.parse(specialized.toString()).missions.map((s:{id:string})=>s.id):[]);
    for(const source of sources) {
      if(!source.paths)continue;
      const hash=createHash("sha256");
      for(const file of source.paths)hash.update(await readFile(projectPath(root+file)));
      hash.update(revision);
      if(studies.has(source.id)&&specialized)hash.update(specialized);
      if(hash.digest("hex")!==source.revision)throw Error("WORLD_REFERENCE_CHANGED: "+source.id);
    }
    return createHash("sha256").update(JSON.stringify(sources.map(s=>[s.id,s.revision]))).digest("hex");
  }catch(error){
    cached.delete(policy);
    throw error;
  }
}
export function selectSceneReference(rules: ReferenceRule[], role: Role, tileSet: string) {
  return rules
    .filter((r) => r.role === role && r.tileSet === tileSet)
    .sort(
      (a, b) =>
        Number(opening[b.id] === role) - Number(opening[a.id] === role) ||
        b.sample - a.sample ||
        a.aspect - b.aspect,
    )[0];
}

// Include derived placement measurements when an author pins a source.
// Unpinned plans retain their historical catalogue hash.
export function studyRevision(rules: readonly ReferenceRule[], mission: string) {
  const relevant=rules.filter(r=>r.id===mission).sort((a,b)=>a.role<b.role?-1:a.role>b.role?1:0);
  if(!relevant.length)throw Error("WORLD_MISSING_STUDY_RULES "+mission);
  return createHash("sha256").update(JSON.stringify(relevant)).digest("hex");
}
