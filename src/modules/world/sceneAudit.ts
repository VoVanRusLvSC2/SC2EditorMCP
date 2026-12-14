import {surroundingsEvidence} from "./surroundings.js";
import type { ResolvedArchitecture } from "./missionArchitecture.js";
import type { MissionArchitectureAudit } from "./missionArchitectureAudit.js";
import type { compiledArchitectureSurvey } from "./architectureSurface.js";
import { areaBounds, areaDistance, polylineDistance } from "../../core/geometry.js";
import type { PlacedObjectRecord } from "../../core/formats/placementDocument.js";

type Survey = ReturnType<typeof compiledArchitectureSurvey>;
type Force = {
  x: number;
  y: number;
  site: string;
  catalogId: string;
  owner: number;
  radius: number;
  stationary: boolean;
};
export function savedRoster(
  forces: Force[],
  ids: Set<number>,
  objects: Pick<PlacedObjectRecord, "id" | "kind" | "position" | "attributes" | "catalogId">[],
) {
  const byId = new Map(objects.map((o) => [o.id, o]));
  const keys = [...ids];
  if (keys.length !== forces.length) throw Error("WORLD_ARCHITECTURE_FORCE_ID_COUNT");
  return forces.map((force, i) => {
    const id = keys[i],
      object = byId.get(id);
    const [x, y] = object?.position?.split(",").map(Number) ?? [];
    if (
      !object ||
      object.kind !== "ObjectUnit" ||
      object.catalogId !== force.catalogId ||
      Number(object.attributes.Player ?? 0) !== force.owner ||
      !(Math.hypot(force.x - x, force.y - y) < 0.01)
    )
      throw Error("WORLD_ARCHITECTURE_FORCE_READBACK: " + force.site + "/" + id);
    return { id, ...force, x, y };
  });
}

export function sceneAudit(
  plan: ResolvedArchitecture,
  survey: Survey,
  audit: MissionArchitectureAudit,
  layout: Pick<import("./plan.js").WorldLayout, "blocks" | "zones">,
) {
  const { width: w, height: h } = survey;
  const counts: Record<string, number> = {};
  const primary = new Uint8Array(w * h),
    depth = new Uint16Array(w * h);
  const owners: { role: string; id: string; cells: number }[] = [];
  const roles=sceneRoles;
  // Every membership is a horizontal run. The primary byte remains useful
  // for quick previews but cannot represent coincident obligations.
  const runs: number[] = [];
  function mark(
    role: string,
    id: string,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    test: (x: number, y: number) => boolean,
  ) {
    const owner = { role, id, cells: 0 };
    owners.push(owner);
    const rank = roles.indexOf(role);
    const source = owners.length - 1;
    if (source > 65535 || rank < 1) throw Error("WORLD_PURPOSE_SOURCE_INVALID");
    const end = Math.min(w, Math.ceil(x1));
    for (let y = Math.max(0, Math.floor(y0)); y < Math.min(h, Math.ceil(y1)); y++) {
      let start = -1;
      for (let x = Math.max(0, Math.floor(x0)); x <= end; x++) {
        if (x === end || !test(x + 0.5, y + 0.5)) {
          if (start >= 0) runs.push(y * w + start, x - start, source);
          start = -1;
          continue;
        }
        if (start < 0) start = x;
        const i = y * w + x;
        primary[i] = Math.max(primary[i], rank);
        depth[i]++;
        owner.cells++;
      }
    }
  }
  // The layout determines repair boundaries even without a surroundings brief.
  // Only an explicit use can resolve the semantic role of an otherwise empty cell.
  const ownership = new Uint8Array(w * h);
  const inferred = new Map<string,NonNullable<ReturnType<typeof surroundingsEvidence>>>();
  const sitesById=new Map(plan.sites.map(s=>[s.id,s]));
  const cliffCounts=new Uint32Array(layout.zones.length), treeCounts=new Uint32Array(layout.zones.length);
  if(plan.sites.some(s=>s.composition?.surroundingsBasis)){
    const ownerOf=(x:number,y:number)=>x>=0&&y>=0&&x<w&&y<h?
      layout.blocks[Math.floor(y/8)*Math.ceil(w/8)+Math.floor(x/8)]:-1;
    for(const t of survey.cliffTiles){const i=ownerOf(t.x+1,t.y+1);if(i>=0)cliffCounts[i]++;}
    for(const p of survey.placements){
      const i=ownerOf(p.x,p.y);
      if(i>=0&&p.kind==="Doodad"&&/Tree|Palm|Pine/i.test(p.id))treeCounts[i]++;
    }
  }
  const uses = layout.zones.map((z,i)=>{
    const site=sitesById.get(z.id);
    const c=site?.composition;
    if(!site||!c?.surroundingsBasis)return c?.surroundings;
    const adjacent=plan.routes.filter(r=>r.from===z.id||r.to===z.id);
    const other=(r:typeof adjacent[number])=>r.from===z.id?r.to:r.from;
    const linked=adjacent.filter(r=>(audit.routes.find(a=>a.id===r.id)?.minimumWidth??0)>0);
    const evidence=surroundingsEvidence(site,{court:audit.operationalCourts?.find(a=>a.site===z.id),
      neighbors:new Set(adjacent.map(other)).size,openLinks:new Set(linked.map(other)).size,
      cliffTiles:cliffCounts[i],trees:treeCounts[i]})!;
    inferred.set(z.id,evidence);
    return evidence.confirmed?c.surroundings:undefined;
  });
  for (let y = 0; y < h; y += 8)
    for (let x = 0; x < w; x += 8) {
      const owner = layout.blocks[(y / 8) * Math.ceil(w / 8) + x / 8];
      const role = uses[owner];
      if (!Number.isInteger(owner) || owner < 0 || !layout.zones[owner]) continue;
      if (owner >= 255) throw Error("WORLD_REGION_MASK_OVERFLOW");
      for (let row = y; row < Math.min(h, y + 8); row++)
        ownership.fill(owner + 1, row * w + x, row * w + Math.min(w, x + 8));
      if (role) mark(role, layout.zones[owner].id, x, y, x + 8, y + 8, () => true);
    }
  // A pocket records the intended dressing envelope, not proof that
  // a prop was placed. Its influence ends at the neighbouring owner.
  for (const [index, zone] of layout.zones.entries()) {
    for (const [i, pocket] of (zone.composition?.pockets ?? []).entries()) {
      const {center, radius} = pocket;
      mark("dressing", zone.id + "/" + i,
        center.x - radius, center.y - radius, center.x + radius, center.y + radius,
        (x, y) => ownership[Math.floor(y) * w + Math.floor(x)] === index + 1 &&
          Math.hypot(x - center.x, y - center.y) <= radius);
    }
  }
  const b = survey.playable;
  if (b)
    mark(
      "background",
      "exterior",
      0,
      0,
      w,
      h,
      (x, y) => x < b.left || x >= b.right || y < b.bottom || y >= b.top,
    );
  for (const a of plan.landforms)
    mark(
      "landform",
      a.id,
      a.x - a.radius,
      a.y - a.radius,
      a.x + a.radius,
      a.y + a.radius,
      (x, y) => Math.hypot(x - a.x, y - a.y) <= a.radius,
    );
  if (survey.waterCells)
    mark(
      "water",
      "water",
      0,
      0,
      w,
      h,
      (x, y) => survey.waterCells![Math.floor(y)][Math.floor(x)] === 1,
    );
  for (const tile of survey.cliffTiles)
    mark(
      "cliff",
      String(tile.x) + "," + tile.y,
      tile.x,
      tile.y,
      tile.x + 2,
      tile.y + 2,
      () => true,
    );
  for (const c of audit.operationalCourts ?? []) {
    const area = { type: "polygon" as const, points: c.outline };
    const box = areaBounds(area);
    mark(
      "court",
      c.site,
      box.minX,
      box.minY,
      box.maxX,
      box.maxY,
      (x, y) => areaDistance(area, { x, y }) >= 0,
    );
  }
  function corridor(role: string, id: string, r: {points:{x:number;y:number}[];width:number}) {
    const area = { type: "corridor" as const, points: r.points, width: r.width };
    const box = areaBounds(area);
    mark(role, id, box.minX, box.minY, box.maxX, box.maxY,
      (x, y) => polylineDistance({ x, y }, r.points) <= r.width / 2);
  }
  for (const r of plan.routes) corridor("route", r.id, r);
  for (const c of plan.courts ?? []) {
    for (const gate of c.approaches) corridor("approach", c.id + "/" + gate.id, gate);
    for (const station of c.stations) {
      const a = station.area;
      mark("station", c.id + "/" + station.id, a.x - a.radius, a.y - a.radius, a.x + a.radius, a.y + a.radius,
        (x, y) => Math.hypot(x - a.x, y - a.y) <= a.radius);
    }
  }
  for (const s of plan.sites) {
    const a = s.actionArea;
    if (a)
      mark(
        "action",
        s.id,
        a.x - a.radius,
        a.y - a.radius,
        a.x + a.radius,
        a.y + a.radius,
        (x, y) => Math.hypot(x - a.x, y - a.y) <= a.radius,
      );
  }
  for (const [i, pair] of survey.ramps.entries()) {
    const points = pair.map(([x, y]) => ({ x, y }));
    const box = areaBounds({ type: "corridor", points, width: 4 });
    mark(
      "ramp",
      String(i),
      box.minX,
      box.minY,
      box.maxX,
      box.maxY,
      (x, y) => polylineDistance({ x, y }, points) <= 2,
    );
  }
  const {bytes,overlaps}=packOwnership(runs,primary,counts,depth);
  const scenes = plan.sites
    .filter((s) => s.composition)
    .map((s) => {
      const court = audit.operationalCourts?.find((c) => c.site === s.id);
      const widths = court?.approaches.flatMap((a) => a.profiles.map((p) => p.minimumWidth)) ?? [];
      const site = audit.sites.find((a) => a.id === s.id);
      return {
        id: s.id,
        source: s.composition,
        ...(inferred.has(s.id)&&{surroundings:inferred.get(s.id)}),
        observed: {
          vegetation:survey.placements.filter(p=>p.kind==="Doodad" &&
            /Tree|Palm|Shrub|Bush|Fern|Underbrush|Brambles|Foliage/i.test(p.id) &&
            layout.zones[ownership[Math.floor(p.y)*w+Math.floor(p.x)]-1]?.id===s.id).length,
          clearArea: court?.clearArea,
          minimumWidth: widths.length ? Math.min(...widths.map((v) => v ?? 0)) : null,
          terrainSightline: site?.terrainLineOfSight,
          actionCells: site?.actionCells,
          clearCells: site?.clearCells,
        },
        access: !widths.length ? "unknown" : widths.every((v) => v !== null) ? "passed" : "failed",
        visibility: "unknown",
      };
    });
  return {
    scenes,
    purpose: {
      expected: w * h,
      visited: primary.length,
      counts,
      overlaps,
      layers: { version: 1, encoding: "row-start-u32 span-u16 source-u16 LE",
        sources: owners, runs: bytes.toString("base64") },
      owners: owners.filter((o) => o.role !== "cliff"),
      status: counts.unresolved || [...inferred.values()].some(e=>!e.confirmed) ? "unknown" : "passed",
      encoding: "southwest row-major uint8",
      roles,
      regionIds: layout.zones.map((z) => z.id),
      regionMaskOneBased: Buffer.from(ownership).toString("base64"),
      mask: Buffer.from(primary).toString("base64"),
    },
  };
}

  const sceneRoles = [
    "unresolved",
    "dressing",
    "woodland",
    "buffer",
    "service",
    "settlement",
    "pasture",
    "background",
    "landform",
    "water",
    "cliff",
    "approach",
    "station",
    "court",
    "route",
    "action",
    "ramp",
  ];
function packOwnership(runs:number[],primary:Uint8Array,counts:Record<string,number>,depth:Uint16Array){
  const bytes = Buffer.alloc((runs.length / 3) * 8);
  for (let i = 0, offset = 0; i < runs.length; i += 3, offset += 8) {
    bytes.writeUInt32LE(runs[i], offset);
    bytes.writeUInt16LE(runs[i + 1], offset + 4);
    bytes.writeUInt16LE(runs[i + 2], offset + 6);
  }
  let overlaps = 0;
  for (let i = 0; i < primary.length; i++) {
    const role = sceneRoles[primary[i]];
    counts[role] = (counts[role] ?? 0) + 1;
    if (depth[i] > 1) overlaps++;
  }
  return {bytes,overlaps};
}
