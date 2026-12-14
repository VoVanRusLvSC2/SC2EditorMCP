import { areaBounds, areaDistance, polylineDistance } from "../../core/geometry.js";
import type { TerrainState } from "../terrain/operations.js";
import { readCellAttribute } from "../terrain/surface/format/formats/cell-attribute.js";
import { pathingFiles } from "../terrain/paintedCellMasks.js";
import type { Point2 } from "../terrain/types.js";
import type { PlacementObject } from "../placement/types.js";
import { sampleArchitectureCliffs, sampleArchitectureWater } from "./architectureSurface.js";
import type { ResolvedArchitecture } from "./missionArchitecture.js";
import type { WorldSpec } from "./plan.js";
import { facilitySides, type FacilityLayout } from "./facility.js";
import { parseTerrainXml } from "../terrain/surface/format/terrain-params.js";
import { connectedCourtFloor, courtStationInventory, type CourtFloor, type OperationalCourts } from "./operationalCourts.js";
import { coverageIssues } from "./worldCoverage.js";
import { dominantMaterial } from "./linkedDecor.js";

export function movementMasks(terrain: Pick<TerrainState,"sources"|"descriptor">, width:number,height:number) {
  const count=width*height;
  const cells:Uint8Array[]=[];
  const sources=[pathingFiles.noPathing,pathingFiles.cliffBlocking,pathingFiles.deepWater].map(file=>{
    const bytes=terrain.sources.get(file);
    if(!bytes)return {file,status:"absent_optional" as const};
    const observed={file,bytes:bytes.length,expectedBytes:count+4};
    if(bytes.length<count+4)return {...observed,status:"corrupt" as const,reason:"truncated cell buffer"};
    if(bytes.length!==count+4||bytes.readUInt32LE(0)!==count*8||
      ![114,115].includes(terrain.descriptor.version)||!terrain.descriptor.scale.every(x=>x===1)||
      terrain.descriptor.width!==width+1||terrain.descriptor.height!==height+1)
      return {...observed,status:"unknown" as const,reason:"unsupported header, dimensions or grid"};
    const data=readCellAttribute(bytes,{sizeX:width,sizeY:height}).cells;
    cells.push(data);
    return {...observed,status:"verified" as const,visited:data.length};
  });
  return {cells,sources};
}

export function indicesInDisc(area: Circle,width:number,height:number,spacing:number) {
    const indices: number[] = [];
    const x0 = Math.max(0, Math.floor((area.x - area.radius) / spacing));
    const x1 = Math.min(width, Math.ceil((area.x + area.radius) / spacing));
    const y0 = Math.max(0, Math.floor((area.y - area.radius) / spacing));
    const y1 = Math.min(height, Math.ceil((area.y + area.radius) / spacing));
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const i = y * width + x;
      if (Math.hypot((x+.5)*spacing-area.x,(y+.5)*spacing-area.y) <= area.radius) indices.push(i);
    }
    return indices;
  }

type Circle = Point2 & { radius: number; halfWidth?: number };
const radii = { infantry: .45, vehicle: .75, column: 1.35 };
const spacing = .5;
const distance = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y);
const round = (n: number) => Math.round(n * 10) / 10;
const adjacent = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const;

const clearanceReach = 6;
const clearanceDistance = Array.from({ length: clearanceReach + 1 }, (_, dy) =>
  Array.from({ length: clearanceReach + 1 }, (_, dx) => spacing *
    Math.hypot(Math.max(0, dx - .5), Math.max(0, dy - .5))));

/** Match the nearest occupied half-cell, including the boundary of the grid. */
export function measureMissionClearance(cells: Uint8Array, width: number, height: number) {
  const horizontal = new Uint8Array(cells.length);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let distance = 0;
    for (let x = 0; x < width; x++) {
      distance = cells[row + x] ? 0 : Math.min(clearanceReach + 1, distance + 1);
      horizontal[row + x] = distance;
    }
    distance = 0;
    for (let x = width - 1; x >= 0; x--) {
      distance = cells[row + x] ? 0 : Math.min(clearanceReach + 1, distance + 1);
      horizontal[row + x] = Math.min(horizontal[row + x], distance);
    }
  }
  const result = new Float32Array(cells.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    if (cells[i]) continue;
    let nearest = horizontal[i] <= clearanceReach ? clearanceDistance[0][horizontal[i]] : Infinity;
    for (let dy = 1; dy <= clearanceReach && clearanceDistance[dy][0] < nearest; dy++) {
      const north = y + dy < height ? horizontal[i + dy * width] : 0;
      const south = y >= dy ? horizontal[i - dy * width] : 0;
      const dx = Math.min(north, south);
      if (dx <= clearanceReach) nearest = Math.min(nearest, clearanceDistance[dy][dx]);
    }
    result[i] = nearest < Infinity ? nearest : 3;
  }
  return result;
}

export function auditMissionArchitecture(spec: WorldSpec, plan: ResolvedArchitecture, terrain: TerrainState,
  footprints: Circle[], props: Pick<PlacementObject, "catalogId" | "position">[],
  lighting: string | undefined, economy: { id: string; base: Circle; deposit: Circle }[],
  terraces: FacilityLayout["terraces"] = [], courts: OperationalCourts = [],
  units: Parameters<typeof courtStationInventory>[1] | undefined = undefined,
  reserveFloor?: (floor: CourtFloor) => void,
  workTargets?: import("./workplaceAccess.js").WorkTarget[]) {
  // Check obligations against the authored plan even if resolution lost the entire yard.
  for (const intent of spec.architecture?.courts ?? []) {
    const matches = courts.filter(c => c.id === intent.id && c.site === intent.site);
    const missing = intent.approaches.filter(a => {
      const gates = matches[0]?.approaches.filter(g => g.id === a.id) ?? [];
      const gate = gates[0];
      return gates.length !== 1 || !a.profiles.length || a.profiles.some(p => !gate.profiles.includes(p)) ||
        gate.width !== a.width || gate.points.length !== a.points.length ||
        a.points.some((p,i) => gate.points[i].x !== p.x || gate.points[i].y !== p.y);
    });
    if (matches.length !== 1 || !intent.approaches.length || missing.length)
      throw Error("WORLD_COURT_OBLIGATION_MISSING: " + JSON.stringify({
        court: intent.id, gates: missing.map(a => a.id), matches: matches.length,
      }));
  }
  const {
    width,height,coords,clearance,climb,heights,terrainClearance,maskSources,candidates,trace,probe,
    solid,waterCells,bounds,
  } = missionPathGrid(spec,plan,terrain,footprints);
  const inspectedTerraces = terraces.filter(terrace => terrace.accessProfiles?.length);
  // Check authored obligations before consulting the resolved list. Otherwise a lost
  // terrace or an empty stair list can silently turn into a successful every([]).
  for(const zone of spec.zones??[])for(const intent of zone.facility?.terraces??[]){
    if(!intent.accessProfiles?.length)continue;
    const matches=inspectedTerraces.filter(t=>t.zone===zone.id&&t.id===intent.id);
    const resolved=matches[0];
    const missing=intent.stairs.filter(s=>!resolved?.stairs.some(r=>
      r.side===s.side && r.at===s.at && r.faceAt===s.faceAt));
    if(matches.length!==1||!intent.stairs.length||missing.length||
      intent.accessProfiles.some(p=>!resolved?.accessProfiles?.includes(p)))
      throw Error("WORLD_TERRACE_OBLIGATION_MISSING: "+JSON.stringify({
        zone:zone.id,id:intent.id,required:intent.accessProfiles,
        stairs:missing.map(s=>({side:s.side,at:s.at})),matches:matches.length}));
  }
  const nativeRamps = inspectedTerraces.length ? parseTerrainXml(terrain.descriptor.source).ramps ?? [] : [];
  const tierAt = (p: Point2) => terrain.heights.sample(p).mask & 255;
  const terraceAccess = inspectedTerraces.map(terrace => {
    const approaches = terrace.stairs.map(({ center, side, direction }) => {
      const up = facilitySides[direction];
      return { center, side, up, low: { x: center.x - up.x * 4.5, y: center.y - up.y * 4.5 },
        high: { x: center.x + up.x * 4.5, y: center.y + up.y * 4.5 } };
    });
    const ramps = approaches.map(({ center, side, up, low, high },index) => {
      const native = nativeRamps.some(ramp => ramp.lo === terrace.level - 1 && ramp.hi === terrace.level &&
        ramp.frames.mid?.center[0] === center.x && ramp.frames.mid.center[1] === center.y &&
        ramp.frames.mid.up[0] === up.x && ramp.frames.mid.up[1] === up.y);
      const inside = (i: number) => {
        const p = coords(i), dx = p.x - center.x, dy = p.y - center.y;
        return Math.abs(dx * up.y - dy * up.x) <= 2 && Math.abs(dx * up.x + dy * up.y) <= 5.75;
      };
      const profiles = terrace.accessProfiles!.map(profile => {
        const radius = radii[profile];
        const path = native ? trace(candidates(low, radius, i => inside(i) && tierAt(coords(i)) === terrace.level - 1, 1.25),
          candidates(high, radius, i => inside(i) && tierAt(coords(i)) === terrace.level, 1.25), radius, inside) : null;
        return { profile, passed: path?.indices.some(i => climb[i]) ?? false,
          minimumWidth: path?.minimumWidth ?? null, path: path?.indices.map(coords) ?? [] };
      });
      return { id:terrace.zone+"/"+terrace.id+"/"+side+"/"+terrace.stairs[index].at, side, center, low, high, native, rise: round(terrain.heights.sample(high).height -
        terrain.heights.sample(low).height), profiles };
    });
    const upperConnections = approaches.slice(1).flatMap(({ high, side }) => terrace.accessProfiles!.map(profile => {
      const path = probe(approaches[0].high, high, radii[profile], i => {
        const p = coords(i);
        return areaDistance(terrace.footprint ?? terrace.area, p) >= 0 && tierAt(p) === terrace.level;
      }, 1.25, 1.25);
      return { from: approaches[0].side, to: side, profile, passed: !!path,
        minimumWidth: path?.minimumWidth ?? null, path: path?.indices.map(coords) ?? [] };
    }));
    return { id: terrace.id, site: terrace.zone, ramps, upperConnections,
      passed: ramps.length>0 && ramps.every(ramp => ramp.profiles.every(profile => profile.passed)) &&
        upperConnections.every(connection => connection.passed) };
  });
  const detours = plan.detours.map(({ id, purpose, from, to, shortcut, profiles }) => {
    const inside = (i: number) => {
      const { x, y } = coords(i);
      return x >= shortcut.min.x && x <= shortcut.max.x && y >= shortcut.min.y && y <= shortcut.max.y;
    };
    return { id, purpose, from, to, shortcut, profiles: profiles.map(profile => {
      const radius = radii[profile];
      const starts = candidates(from, radius, inside, 2.5, terrainClearance);
      const goals = candidates(to, radius, inside, 2.5, terrainClearance);
      const shortcutBlocked = starts.length > 0 && goals.length > 0 &&
        !trace(starts, goals, radius, inside, terrainClearance);
      const around = probe(from, to, radius);
      return { profile, radius, shortcutBlocked, detourLength: around && round((around.indices.length - 1) * spacing),
        detourPath: around?.indices.map(coords) ?? [],
        passed: shortcutBlocked && !!around };
    }) };
  });
  const corridor = (i: number, route: ResolvedArchitecture["routes"][number]) =>
    polylineDistance(coords(i), route.points) <= route.width / 2 + 1;
  const routes = plan.routes.map(route => {
    const path = probe(route.points[0], route.points.at(-1)!, radii.infantry, i => corridor(i, route));
    return { id: route.id, minimumWidth: path?.minimumWidth ?? null, narrowest: path?.narrowest ?? null };
  });
  const journeys = plan.journeys.map(journey => ({ id: journey.id, ...(journey.routePolicy && {routePolicy:journey.routePolicy}), required: journey.required, requiredProfiles: journey.requiredProfiles,
    options: journey.options.map(option => ({ title: option.title, profiles: journey.profiles.map(profile => {
      const radius = journey.profileRadii?.[profile] ?? radii[profile], legs: Trace[] = [];
      let endpoint: number | undefined;
      let failedLeg: number | null = null;
      for (const [leg, index] of option.legs.entries()) {
        const from = option.stops[leg], to = option.stops[leg + 1], route = plan.routes[index];
        const accept = (i: number) => corridor(i, route) || distance(coords(i), from) <= 3 ||
          distance(coords(i), to) <= 3;
        const nextRoute = plan.routes[option.legs[leg + 1]];
        const goals = candidates(to, radius, i => accept(i) && (!nextRoute || corridor(i, nextRoute) ||
          distance(coords(i), to) <= 2), 3);
        const starts = endpoint === undefined ? candidates(from, radius, accept, journey.startRadius ?? 3) : [endpoint];
        const path = trace(starts, goals, radius, accept);
        if (!path) { failedLeg = leg; break; }
        legs.push(path);
        endpoint = path.indices.at(-1);
      }
      const narrow = legs.reduce<Trace | undefined>((a, b) => !a || b.minimumWidth < a.minimumWidth ? b : a, undefined);
      return { profile, radius, passed: failedLeg === null, failedLeg,
        length: round(spacing * legs.reduce((sum, leg) => sum + leg.indices.length - 1, 0)),
        nominalSecondsAt3TilesPerSecond: failedLeg === null ? round(spacing * legs.reduce((sum, leg) => sum + leg.indices.length - 1, 0) / 3) : null,
        minimumWidth: narrow?.minimumWidth ?? null, narrowest: narrow?.narrowest ?? null,
        path: legs.flatMap((leg, i) => leg.indices.slice(i ? 1 : 0).map(coords)) };
    }) })) }));
  const sites = plan.sites.map(site => {
    const area = site.actionArea;
    const inArea = area ? indicesInDisc(area,width,height,spacing) : [];
    const counts: Record<string, number> = Object.create(null);
    if (area) for (const prop of props) if (distance(prop.position, area) <= area.radius + 3)
      counts[prop.catalogId] = (counts[prop.catalogId] ?? 0) + 1;
    const view = site.view;
    const viewSteps = view ? Math.max(2, Math.ceil(distance(view.from, view.target) * 2)) : 0;
    const terrainLineOfSight = view && Array.from({ length: viewSteps - 1 }, (_, i) => (i + 1) / viewSteps).every(t => {
      const p = { x: view.from.x + (view.target.x - view.from.x) * t, y: view.from.y + (view.target.y - view.from.y) * t };
      const a = terrain.heights.sample(view.from).height + 1.6, b = terrain.heights.sample(view.target).height + 2.2;
      return terrain.heights.sample(p).height <= a + (b - a) * t;
    });
    return { id: site.id, ...(site.minimumClearCells && {minimumClearCells:site.minimumClearCells}),
      ...(!area && Object.keys(site.scene?.actorCaps??{}).length && {missingCapArea:true}), ...(site.composition && {composition:site.composition}), ...(area ? { actionCells: inArea.length, clearCells: inArea.filter(i => !solid[i]).length,
      distinctProps: Object.keys(counts).length,
      repeated: Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 5),
      exceededCaps: Object.entries(site.scene?.actorCaps ?? {}).filter(([id, limit]) => (counts[id] ?? 0) > limit) } : {}),
      ...(view ? { terrainLineOfSight, eyeHeight: 1.6, targetHeight: 2.2 } : {}),
      ...(site.encounter ? { retreat: !!probe(site.encounter.entry, site.encounter.retreat, radii.infantry) } : {}),
      ...(site.economy ? { access: !!probe(site.economy.from, site.economy.to, radii.infantry) } : {}) };
  });
  const operationalCourts = courts.map(court => {
    let clearCells = 0;
    const access=spec.architecture?.referenceMode ? court.approaches.map(a=>a.points.at(-1)!) : undefined;
    const points = access || (reserveFloor && court.minimumClearArea !== undefined) ? [] as Point2[] : undefined;
    for (let i = 0; i < clearance.length; i++) {
      if (clearance[i] < radii.infantry) continue;
      const point = coords(i);
      if (areaDistance(court.area, point) < 0) continue;
      clearCells++;
      points?.push(point);
    }
    const address=(p:Point2)=>Math.floor(p.y/spacing)*width+Math.floor(p.x/spacing);
    const stepAllowed=(a:Point2,b:Point2)=>{
      const i=address(a),j=address(b);
      return Math.abs(heights[i]-heights[j]) <= (climb[i]||climb[j] ? .95 : .56);
    };
    const connected=access&&points?connectedCourtFloor(points,spacing,access,stepAllowed):undefined;
    const clearArea = (connected?.usable??clearCells) * spacing * spacing;
    if (reserveFloor && points && court.minimumClearArea !== undefined)
      reserveFloor({ area: court.area, points, spacing, ...(access&&{access,stepAllowed}), minimumCells: Math.ceil(court.minimumClearArea / (spacing * spacing)) });
    const approaches = court.approaches.map(({ id, points, width, profiles }) => ({
      id, points, width,
      profiles: profiles.map(profile => {
        const radius = radii[profile];
        const accept = (i: number) => polylineDistance(coords(i), points) <= width / 2 - radius;
        // A nearby exterior sample cannot stand in for the vehicle entering the yard.
        // Keep the historical endpoint tolerance for plans outside reference mode.
        const end = points.at(-1)!;
        const path = !spec.architecture?.referenceMode ? probe(points[0], end, radius, accept, 1, 1)
          : areaDistance(court.area, end) < radius ? null
          : trace(candidates(points[0], radius, accept, 1),
              candidates(end, radius, i => accept(i) && areaDistance(court.area, coords(i)) >= radius, 1),
              radius, accept);
        return { profile, passed: path !== null, minimumWidth: path ? Math.min(width, path.minimumWidth) : null,
          length: path ? round((path.indices.length - 1) * spacing) : null,
          path: path?.indices.map(coords) ?? [] };
      }),
    }));
    const workplaces=workTargets && court.workplaces?.map(w=>{
      const target=workTargets.find(t=>t.court===court.id&&t.id===w.id);
      const entry=court.approaches.find(a=>a.id===w.approach)?.points.at(-1);
      const within=(i:number)=>areaDistance(court.area,coords(i))>=radii.infantry;
      const path=target&&entry&&areaDistance(court.area,target.point)>=radii.infantry
        ? probe(entry,target.point,radii.infantry,within,1,.36):null;
      return {...w,target,passed:!!path,path:path?.indices.map(coords)??[],minimumWidth:path?.minimumWidth??null};
    });
    const stations = units && courtStationInventory(court, units);
    const finishes = court.finishes?.length && (() => {
      const { minX, minY, maxX, maxY } = areaBounds(court.area);
      const counts = new Map<string, number>();
      let samples = 0, resolved = 0;
      for (let y = Math.floor(minY); y < maxY; y++) for (let x = Math.floor(minX); x < maxX; x++) {
        const point = { x: x + .5, y: y + .5 };
        if (areaDistance(court.area, point) < 0) continue;
        samples++;
        const material = terrain.masks && terrain.syncTextures && dominantMaterial(terrain, point.x, point.y);
        if (!material) continue;
        counts.set(material, (counts.get(material) ?? 0) + 1);
        resolved++;
      }
      return court.finishes.map(finish => {
        const share = samples ? (counts.get(finish.material) ?? 0) / samples : 0;
        return { ...finish, share, samples, resolved, passed: share >= finish.minimumShare };
      });
    })();
    return { id: court.id, site: court.site, purpose: court.purpose, outline: court.area.points,
      clearArea, minimumClearArea: court.minimumClearArea,
      ...(connected&&{connected,totalFreeArea:clearCells*spacing*spacing}),
      areaPassed: clearArea >= (court.minimumClearArea ?? 0),
      approaches, ...(workplaces&&{workplaces}), stations: stations ?? null, ...(finishes && { finishes }) };
  });
  return { version: 1 as const, seed: spec.seed, resolution: spacing, source: "compiled-terrain-and-placement-reservations",
    limits: ["Estimated diameter of free space on a half-tile grid, capped at six tiles", "Movement profiles approximate clearance, not game pathing",
      "Sight line tests terrain only", "Encounter, time, colors and readability require native review"],
    ...(spec.architecture?.referenceMode||maskSources.some(m=>m.status==="unknown"||m.status==="corrupt")?{maskSources}:{}),
    lighting: lighting ?? null, editor: "pending", gameplay: "pending", routes, journeys, sites, detours, terraceAccess,
    ...(operationalCourts.length && { operationalCourts }),
    landforms: plan.landforms.map(area => {
      const tier = (p: Point2) => terrain.heights.sample(p).mask & 255;
      const cells = indicesInDisc(area,width,height,spacing).map(coords);
      return { id: area.id, cells: cells.length, wet: waterCells ?
        cells.filter(p => waterCells[Math.floor(p.y)][Math.floor(p.x)] === 1).length : null,
        tiers: [...new Set(cells.map(tier))], outsidePlayable: cells.filter(p =>
          p.x < bounds.left || p.x >= bounds.right || p.y < bounds.bottom || p.y >= bounds.top).length };
    }),
    economy: economy.map(({ id, base, deposit }) => ({ id, base, deposit,
      connected: !!probe(base, deposit, radii.infantry, i => distance(coords(i), base) + distance(coords(i), deposit) <
        distance(base, deposit) + 12, base.radius + 2, deposit.radius + 2) })),
  };
}

export type MissionArchitectureAudit = ReturnType<typeof auditMissionArchitecture>;

function courtFailures(audit: MissionArchitectureAudit) {
  return (audit.operationalCourts ?? []).flatMap(court => [
    ...(!court.areaPassed ? [{ court: court.id, clearArea: court.clearArea, minimum: court.minimumClearArea }] : []),
    ...court.approaches.flatMap(approach => approach.profiles.filter(profile => !profile.passed)
      .map(({ profile }) => ({ court: court.id, approach: approach.id, profile }))),
    ...(court.workplaces??[]).filter(w=>!w.passed).map(w=>({court:court.id,workplace:w.id,approach:w.approach,group:w.group})),
    ...(court.stations ?? []).filter(station => !station.passed)
      .map(station => ({ court: court.id, station: station.id, owner: station.owner,
        found: station.placements.length, minimum: station.minimum })),
    ...(court.finishes ?? []).filter(finish => !finish.passed)
      .map(finish => ({ court: court.id, material: finish.material, share: finish.share, minimum: finish.minimumShare })),
  ]);
}

export function assertOperationalCourts(audit: MissionArchitectureAudit) {
  const failures = courtFailures(audit);
  if (failures.length) throw Error("WORLD_ARCHITECTURE_COURT_FAILED: " + JSON.stringify(failures));
}

export function evaluateWorldPolicy(audit: MissionArchitectureAudit & {textureCoverage?:ReturnType<typeof import("./worldCoverage.js").textureCoverage>;coverage?: ReturnType<typeof import("./worldCoverage.js").worldCoverage>}) {
  const issues: string[] = [];
  for(const mask of audit.maskSources??[])if(mask.status==="corrupt"||mask.status==="unknown")
    issues.push("WORLD_ARCHITECTURE_MASK_"+mask.status.toUpperCase()+": "+mask.file+" "+mask.reason);
  const courts = courtFailures(audit);
  if (courts.length) issues.push("WORLD_ARCHITECTURE_COURT_FAILED: " + JSON.stringify(courts));
  if(audit.textureCoverage?.status==="failed")issues.push("WORLD_ARCHITECTURE_TEXTURE_WEIGHTS_FAILED: "+JSON.stringify(audit.textureCoverage.examples));
  if (audit.coverage?.status === "failed") issues.push("WORLD_ARCHITECTURE_COVERAGE_FAILED");
  else if(audit.coverage){
    const missing=coverageIssues(audit.coverage,audit.textureCoverage);
    if(missing.length)issues.push("WORLD_ARCHITECTURE_COVERAGE_INCOMPLETE: "+missing.join(","));
  }
  for (const site of audit.sites ?? []) {
    if (site.access === false || site.retreat === false || (site.access === true && site.clearCells === 0))
      issues.push("WORLD_ARCHITECTURE_SITE_BLOCKED: " + site.id);
    if (site.minimumClearCells && (site.clearCells??0)<site.minimumClearCells)
      issues.push("WORLD_ARCHITECTURE_ACTION_SPACE: "+site.id);
    if (site.missingCapArea) issues.push("WORLD_ARCHITECTURE_MISSING_CAP_AREA: "+site.id);
    if (site.exceededCaps?.length) issues.push("WORLD_ARCHITECTURE_ACTOR_CAP: " + site.id + "/" + JSON.stringify(site.exceededCaps));
  }
  for (const journey of audit.journeys) {
    const required=journey.required ? journey.options[0]?.profiles.map(row=>row.profile) : journey.requiredProfiles;
    if(journey.required && !required?.length){
      issues.push("WORLD_ARCHITECTURE_MISSING_REQUIRED_PORT: "+journey.id);
      continue;
    }
    const routes=journey.routePolicy==="all"||journey.routePolicy==="any"?journey.options:journey.options.slice(0,1);
    const outcomes=routes.map(option=>(required??[]).every(profile=>option.profiles.some(row=>row.profile===profile&&row.passed)));
    if(required?.length&&(!routes.length||!(journey.routePolicy==="any"?outcomes.some(Boolean):outcomes.every(Boolean))))
      issues.push("WORLD_ARCHITECTURE_JOURNEY_BLOCKED: "+JSON.stringify({id:journey.id,required,alternatives:outcomes,
        blocked:routes.flatMap((option,index)=>option.profiles.filter(row=>!row.passed&&required.includes(row.profile))
          .map(({profile,failedLeg})=>({index,profile,failedLeg})))}));
  }
  const failedDetours = audit.detours.flatMap(detour => detour.profiles.filter(profile => !profile.passed)
    .map(({ profile, shortcutBlocked, detourLength }) => ({ id: detour.id, profile, shortcutBlocked, detourLength })));
  if (failedDetours.length) issues.push("WORLD_ARCHITECTURE_DETOUR_FAILED: " + JSON.stringify(failedDetours));
  const failedTerraces = audit.terraceAccess.filter(terrace => !terrace.passed).map(({ id, ramps, upperConnections }) => ({
    id, ramps: ramps.map(({ id, side, native, profiles }) => ({ id,side, native, blocked: profiles.filter(p => !p.passed).map(p => p.profile) })),
    blockedConnections: upperConnections.filter(c => !c.passed).map(({ from, to, profile }) => ({ from, to, profile })),
  }));
  if (failedTerraces.length) issues.push("WORLD_ARCHITECTURE_TERRACE_ACCESS_FAILED: " + JSON.stringify(failedTerraces));
  return issues;
}

export function assertMissionCirculation(audit: MissionArchitectureAudit) {
  const failures = evaluateWorldPolicy(audit);
  if (failures.length) throw Error(failures.join("\n"));
}

function missionPathGrid(spec:WorldSpec,plan:ResolvedArchitecture,terrain:TerrainState,footprints:Circle[]) {
  const width = spec.width / spacing, height = spec.height / spacing;
  const bounds = spec.playableBounds ?? { left: 0, bottom: 0, right: spec.width, top: spec.height };
  const climb = new Uint8Array(width * height), walls = new Uint8Array(width * height);
  const solid = new Uint8Array(width * height);
  const coords = (i: number): Point2 => ({ x: (i % width + .5) * spacing, y: (Math.floor(i / width) + .5) * spacing });
  const { waterCells } = sampleArchitectureWater(terrain);
  const {cells:masks,sources:maskSources}=movementMasks(terrain,spec.width,spec.height);
  for (const tile of sampleArchitectureCliffs(terrain).cliffTiles)
    for (let dy = 0; dy < 2 / spacing; dy++) for (let dx = 0; dx < 2 / spacing; dx++)
      (tile.flags & 2 ? climb : walls)[(tile.y / spacing + dy) * width + tile.x / spacing + dx] = 1;
  for (let i = 0; i < solid.length; i++) {
    const p = coords(i), x = Math.floor(p.x), y = Math.floor(p.y);
    solid[i] = +Boolean(p.x < bounds.left || p.x >= bounds.right || p.y < bounds.bottom || p.y >= bounds.top ||
      waterCells?.[y]?.[x] || (walls[i] && !climb[i]) || ((terrain.visibility?.raw(x, y) ?? 0) & (climb[i] ? 4 : 5)) ||
      masks.some(mask => mask[y * spec.width + x] === 255));
  }
  const terrainSolid = plan.detours.length ? solid.slice() : undefined;
  for (const f of footprints) {
    for (let y = Math.max(0, Math.floor((f.y - f.radius) / spacing)); y < Math.min(height, Math.ceil((f.y + f.radius) / spacing)); y++)
      for (let x = Math.max(0, Math.floor((f.x - f.radius) / spacing)); x < Math.min(width, Math.ceil((f.x + f.radius) / spacing)); x++)
        {
          const i = y * width + x, p = coords(i);
          if (f.halfWidth === undefined ? distance(f, p) < f.radius :
            Math.max(Math.abs(f.x - p.x), Math.abs(f.y - p.y)) < f.halfWidth) solid[i] = 1;
        }
  }
  const clearance = measureMissionClearance(solid, width, height);
  const terrainClearance = terrainSolid && measureMissionClearance(terrainSolid, width, height);
  const heights = Float32Array.from(solid, (_, i) => terrain.heights.sample(coords(i)).height);

  function candidates(at: Point2, radius: number, accept: (i: number) => boolean, near = 2.5, free = clearance) {
    const indices = [];
    for (let y = Math.max(0, Math.floor((at.y - near) / spacing)); y < Math.min(height, Math.ceil((at.y + near) / spacing)); y++)
      for (let x = Math.max(0, Math.floor((at.x - near) / spacing)); x < Math.min(width, Math.ceil((at.x + near) / spacing)); x++) {
        const i = y * width + x;
        if (free[i] >= radius && distance(at, coords(i)) <= near && accept(i)) indices.push(i);
      }
    return indices.sort((a, b) => distance(at, coords(a)) - distance(at, coords(b)));
  }

  function trace(starts: number[], goals: number[], radius: number, accept: (i: number) => boolean, free = clearance): Trace | null {
    if (!starts.length || !goals.length) return null;
    const goal = new Set(goals), parent = new Int32Array(solid.length).fill(-2), queue = [...starts];
    for (const i of starts) parent[i] = -1;
    for (let j = 0; j < queue.length; j++) {
      const i = queue[j], x = i % width, y = Math.floor(i / width);
      if (goal.has(i)) {
        const indices = [i];
        for (let p = parent[i]; p >= 0; p = parent[p]) indices.push(p);
        indices.reverse();
        const narrow = indices.reduce((a, b) => free[a] <= free[b] ? a : b);
        return { indices, minimumWidth: round(2 * free[narrow]), narrowest: coords(narrow) };
      }
      for (const [dx, dy] of adjacent) {
        const nx = x + dx, ny = y + dy, n = ny * width + nx;
        if (nx < 0 || nx >= width || ny < 0 || ny >= height || parent[n] !== -2 ||
            free[n] < radius || Math.abs(heights[n] - heights[i]) > (climb[n] || climb[i] ? .95 : .56) ||
            !accept(n)) continue;
        parent[n] = i;
        queue.push(n);
      }
    }
    return null;
  }

  function probe(from: Point2, to: Point2, radius: number, accept: (i: number) => boolean = () => true, fromNear = 2.5, toNear = 2.5) {
    return trace(candidates(from, radius, accept, fromNear), candidates(to, radius, accept, toNear), radius, accept);
  }
  return {
    width,height,coords,clearance,climb,heights,terrainClearance,maskSources,candidates,trace,probe,
    solid,waterCells,bounds,
  };
}

type Trace = { indices: number[]; minimumWidth: number; narrowest: Point2 };
