import { facilitySides } from "./facility.js";
import { placeArchitectureForces } from "./architectureForces.js";
import { reserveCourtApproaches, resolveOperationalCourts } from "./operationalCourts.js";
import { PlacementDocument } from "../../core/formats/placementDocument.js";
import type { Point2 } from "../terrain/types.js";
import { insidePlayableBounds, planWorld, routeEdgeDistance, type WorldSpec } from "./plan.js";
import { railClearWidth, railDistance } from "./railways.js";
import { fitNeutralRailStation } from "./railDistrictScenes.js";
import { freightPlanClearance } from "./freightArchitecture.js";
import { freightBlockClearance } from "./freightBlocks.js";
import { plannedWorkYards } from "./workYards.js";
import { tarsonisForwardPosts, tarsonisRailTerminals } from "./tarsonisDressing.js";
import { jungleSiteUnits } from "./jungleSites.js";
import { riverDepth, type Structures } from "./structures.js";
import { addonPad } from "./defenseLayout.js";
import { placePortGarrisons } from "./portGarrisons.js";
import { portMiningLanes } from "./portOutposts.js";
import { assignMinerals, type TempleAssaultBinding } from "./gameplay.js";
import type { TerrainState } from "../terrain/operations.js";
import type { compileWorldSurface } from "./surface.js";

interface ForceInputs {
  spec: WorldSpec;
  layout: ReturnType<typeof planWorld>;
  structures: Structures;
  courts: ReturnType<typeof resolveOperationalCourts>;
  surface: ReturnType<typeof compileWorldSurface>;
  state: TerrainState;
  scope: "full" | "landscape" | "layout";
  draftLayout: boolean;
  landscapeOnly: boolean;
  legacy: boolean;
}

// Reserve structures and place units before dressing. Insertion order defines object IDs.
export function buildForces(input: ForceInputs) {
  const forceFootprintsStage = reserveForceFootprints(input);
  const missionForcesStage = placeMissionForces(forceFootprintsStage);
  const regionalGarrisonsStage = placeRegionalGarrisons(missionForcesStage);
  const {
    spec, structures, railSegments, layout, defenseReserved, state, addGroundUnit, surface,
    freightBlocks, roster, pointOnGround, garrisonDefenders, objects, authoredForces,
    permanentFootprints, economy, authoredIds, starts, placedGroups, regionalMission, jungleUnits,
    templeAssault, regionalHeadquarters, goal, miningOrders, templeRescue, addonChecks, workYards,
    portUnits, tarsonisPosts
  } = regionalGarrisonsStage;
  let neutralRailStation;
  if (spec.districtDrainage) {
    const pads = structures.railScenes
      .filter((s) => !s.atCrossing && !s.architecture && s.kind !== "cut")
      .sort((a, b) => Number(!!b.neutralStation) - Number(!!a.neutralStation));
    for (const pad of pads) {
      const crew = fitNeutralRailStation(pad, (p, r) => {
        if (
          railDistance(p, railSegments) < railClearWidth + r + 1 ||
          freightPlanClearance(layout.freightArchitecture, p) < r + 1 ||
          layout.routes.some((road) => routeEdgeDistance(p, road) < r + 1) ||
          defenseReserved.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < q.radius + r + 0.5)
        )
          return false;
        const center = state.heights.sample(p);
        return [-r, 0, r].every((dx) =>
          [-r, 0, r].every((dy) => {
            const at = { x: p.x + dx, y: p.y + dy },
              sample = state.heights.sample(at);
            return (
              insidePlayableBounds(spec.playableBounds, at) &&
              (sample.mask & 255) === 1 &&
              Math.abs(sample.height - center.height) < 0.3 &&
              riverDepth(at.x, at.y, structures) < 0.05 &&
              !((state.visibility?.raw(Math.floor(at.x), Math.floor(at.y)) ?? 0) & 5)
            );
          }),
        );
      });
      if (!crew) continue;
      for (const s of structures.railScenes) s.neutralStation = s === pad;
      const units = crew.map(({ id, position, radius }) => {
        defenseReserved.push({ ...position, radius: radius + 0.5 });
        return { catalogId: id, position, objectId: addGroundUnit(id, 0, position) };
      });
      neutralRailStation = { center: pad.center, street: pad.street, owner: 0, units };
      break;
    }
    if (!neutralRailStation) throw Error("WORLD_DISTRICT_NEUTRAL_STATION_CLEARANCE");
  }
  if (spec.districtDrainage) {
    const base = surface.defense!.bases.find((b) => b.id === spec.starts[0])!;
    const yard = base.gates[0].landing;
    const spaces = [];
    for (let dy = -13; dy <= 13; dy += 2)
      for (let dx = -13; dx <= 13; dx += 2) spaces.push({ x: yard.x + dx, y: yard.y + dy });
    spaces.sort(
      (a, b) => Math.hypot(a.x - yard.x, a.y - yard.y) - Math.hypot(b.x - yard.x, b.y - yard.y),
    );
    for (const catalogId of ["Diamondback", "Marine", "Marine", "Marine"]) {
      const radius = catalogId === "Diamondback" ? 1.65 : 0.85;
      const spot = spaces.find(
        (p) =>
          insidePlayableBounds(spec.playableBounds, p) &&
          (state.heights.sample(p).mask & 255) === 1 &&
          state.heights.sample(p).slope < 0.26 &&
          riverDepth(p.x, p.y, structures) < 0.05 &&
          freightBlockClearance(freightBlocks, p) > radius + 0.5 &&
          !((state.visibility?.raw(Math.floor(p.x), Math.floor(p.y)) ?? 0) & 5) &&
          defenseReserved.every((q) => Math.hypot(p.x - q.x, p.y - q.y) > q.radius + radius + 0.5),
      );
      if (!spot) throw Error("WORLD_DISTRICT_STARTING_FORCE_CLEARANCE");
      roster.push(addGroundUnit(catalogId, 1, spot));
      defenseReserved.push({ ...spot, radius });
    }
  }

  return {
    defenseReserved,
    addGroundUnit,
    pointOnGround,
    freightBlocks,
    garrisonDefenders,
    railSegments,
    objects,
    authoredForces,
    permanentFootprints,
    economy,
    authoredIds,
    starts,
    placedGroups,
    regionalMission,
    jungleUnits,
    templeAssault,
    roster,
    regionalHeadquarters,
    goal,
    miningOrders,
    templeRescue,
    addonChecks,
    workYards,
    portUnits,
    neutralRailStation,
    tarsonisPosts,
  };
}


function reserveForceFootprints({
  layout,
  courts,
  structures,
  spec,
  state,
  surface,
  draftLayout,
  scope,
  legacy,
  landscapeOnly,
}: ForceInputs) {
  const objects = PlacementDocument.create();
  const railSegments = layout.railways?.flatMap((route) => route.segments) ?? [];
  const workYards = plannedWorkYards(layout);
  const freightBlocks = layout.freightArchitecture?.blocks ?? [];
  const addonChecks: {
    site: string;
    pad: ReturnType<typeof addonPad>;
    parent: number;
    radii: Map<number, number>;
  }[] = [];
  const defenseReserved: { x: number; y: number; radius: number; passage?: true }[] = (
    layout.railways ?? []
  ).flatMap((route) =>
    route.knots.map(({ x, y }) => ({ x, y, radius: railClearWidth, passage: true })),
  );
  defenseReserved.push(
    ...(layout.architecture?.reservations.map((area) => ({ ...area, passage: true as const })) ??
      []),
  );
  defenseReserved.push(...reserveCourtApproaches(courts));
  for (const terrace of structures.facility.terraces) {
    if (!terrace.accessProfiles?.length) continue;
    for (const stair of terrace.stairs) {
      const direction = facilitySides[stair.direction];
      for (let distance = -6; distance <= 6; distance++)
        defenseReserved.push({
          x: stair.center.x + direction.x * distance,
          y: stair.center.y + direction.y * distance,
          radius: 2,
          passage: true,
        });
    }
  }
  for (const yard of workYards) {
    const [from, to] = yard.approach.points;
    const steps = Math.ceil(Math.hypot(to.x - from.x, to.y - from.y));
    for (let i = 0; i <= steps; i++) {
      const share = i / steps;
      defenseReserved.push({
        x: from.x + share * (to.x - from.x),
        y: from.y + share * (to.y - from.y),
        radius: yard.approach.width / 2,
        passage: true,
      });
    }
  }

  const addGroundUnit = (
    catalogId: string,
    owner: number,
    point: Point2 & { rotation?: number },
  ) => {
    const { x, y } = point;
    if (railDistance(point, railSegments) < railClearWidth)
      throw Error("WORLD_UNIT_ON_RAILWAY: " + catalogId + " " + x + "," + y);
    if (!insidePlayableBounds(spec.playableBounds, point))
      throw Error("WORLD_PLAYABLE_UNIT_OUT_OF_BOUNDS: " + catalogId + " " + x + "," + y);
    const terrain = state.heights.sample(point);
    if (!terrain.mask || !Number.isFinite(terrain.height))
      throw Error("WORLD_UNIT_REQUIRES_TERRAIN: " + catalogId + " " + x + "," + y);
    // Native ObjectUnit Position.Z is a terrain-relative height offset.
    return objects.add({
      kind: "Unit",
      catalogId,
      owner,
      position: { x, y, z: 0 },
      rotation: point.rotation,
    });
  };
  const portUnits = surface.portUnits ?? placePortGarrisons(spec, layout, state);
  const authoredForces =
    draftLayout || (scope === "full" && !legacy)
      ? placeArchitectureForces(spec, layout, structures, state)
      : [];
  const buildings = portUnits.filter((unit) =>
    /^(CommandCenter|PlanetaryFortress|MercenaryFortress|SupplyDepot|MissileTurret|Factory|Barracks|GhostAcademy|Bunker|MercCompound|MineralField|VespeneGeyser|SiegeTankSieged|SiegeBreakerSieged)$/.test(
      unit.catalogId,
    ),
  );
  const bases = buildings.filter((unit) =>
    /^(CommandCenter|PlanetaryFortress)$/.test(unit.catalogId),
  );
  const economy = buildings
    .filter((unit) => unit.catalogId === "MineralField")
    .flatMap((deposit) => {
      const base = bases.find((unit) => unit.post === deposit.post && unit.site === deposit.site);
      return base ? [{ id: base.post ?? base.site, base, deposit }] : [];
    });
  const permanentFootprints = [
    ...buildings.map((unit) => ({ ...unit, halfWidth: unit.radius / Math.SQRT2 })),
    ...authoredForces.filter((unit) => unit.stationary),
  ];
  const placedGroups = new Map<string, number[]>();
  const individualCount = spec.architecture?.forces?.length ?? 0;
  const authoredIds = new Set(
    authoredForces.map((force, index) => {
      const id = addGroundUnit(force.catalogId, force.owner, force);
      if (index < individualCount) return id;
      const ids = placedGroups.get(force.group) ?? [];
      ids.push(id);
      placedGroups.set(force.group, ids);
      return id;
    }),
  );
  defenseReserved.push(...authoredForces);
  for (const unit of portUnits) {
    addGroundUnit(unit.catalogId, unit.owner, unit);
    defenseReserved.push(unit);
  }
  defenseReserved.push(...portMiningLanes(portUnits, !!layout.architecture));
  for (const site of surface.signalTerraces) {
    addGroundUnit("SensorTower", 0, site.tower);
    defenseReserved.push({ ...site.tower, radius: 2.4 });
    for (const [a, b] of [
      [site.crossing, site.landing],
      [site.landing, site.console],
    ]) {
      const steps = Math.ceil(Math.hypot(a.x - b.x, a.y - b.y) / 2);
      for (let i = 0; i <= steps; i++)
        defenseReserved.push({
          x: a.x + ((b.x - a.x) * i) / steps,
          y: a.y + ((b.y - a.y) * i) / steps,
          radius: 2,
          passage: true,
        });
    }
  }
  const pointOnGround = ({ x, y }: Point2) => ({
    x,
    y,
    z: state.heights.sample({ x, y }).height,
  });
  for (const terminal of tarsonisRailTerminals(layout))
    objects.addPoint({
      name: terminal.route + "_" + terminal.end,
      position: pointOnGround(terminal.point),
    });
  return {
    spec, layout, surface, objects, pointOnGround, defenseReserved, addGroundUnit, placedGroups,
    landscapeOnly, state, structures, addonChecks, freightBlocks, railSegments, authoredForces,
    permanentFootprints, economy, authoredIds, workYards, portUnits
  };
}

function placeMissionForces(stageInput: ReturnType<typeof reserveForceFootprints>) {
  const {
    spec, layout, surface, objects, pointOnGround, defenseReserved, addGroundUnit, placedGroups,
    landscapeOnly, state, structures, addonChecks, freightBlocks, railSegments, authoredForces,
    permanentFootprints, economy, authoredIds, workYards, portUnits
  } = stageInput;
  const starts = spec.starts.map((name) => {
    const zone = layout.zones.find((zone) => zone.id === name)!;
    const base = spec.templeAssault && surface.jungleSites.find((site) => site.zone === name);
    return objects.addPoint({
      name,
      type: "StartLoc",
      position: pointOnGround(base ? base.center : zone.center),
    });
  });
  const shrine = surface.jungleSites.find(
    (site) => site.zone === spec.objective && site.role === "sanctuary",
  );
  const templeWalk = spec.templeAssault && surface.jungleWaterworks?.complexes[0]?.walk;
  if (spec.templeAssault && !templeWalk) throw Error("WORLD_TEMPLE_ASSAULT_NO_COURT");
  const temple = templeWalk
    ? {
        x: (templeWalk[0].x + templeWalk[1].x) / 2,
        y: (templeWalk[0].y + templeWalk[1].y) / 2,
      }
    : undefined;
  const goal =
    temple ??
    (shrine
      ? { x: shrine.entrance.x + 5 * shrine.forward.x, y: shrine.entrance.y + 5 * shrine.forward.y }
      : layout.zones.find((z) => z.id === spec.objective)?.center);
  if (goal && !spec.portLandscape) {
    if (!insidePlayableBounds(spec.playableBounds, goal))
      throw Error("WORLD_PLAYABLE_OBJECTIVE_OUT_OF_BOUNDS");
    objects.addPoint({
      name: temple ? "TempleLock" : spec.objective!,
      position: pointOnGround(goal),
    });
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
      const g = surface.defense?.bases.find((b) => b.id === start)?.gates[0];
      const expedition = surface.jungleSites.find(
        (site) => site.zone === start && site.role === "expedition",
      );
      const arrival = expedition && {
        x: expedition.entrance.x + 4 * expedition.forward.x,
        y: expedition.entrance.y + 4 * expedition.forward.y,
      };
      const position = g?.top ?? arrival ?? p;
      if (spec.missionLead) {
        const leader = placedGroups.get(spec.missionLead);
        if (!landscapeOnly && leader?.length !== 1)
          throw Error("WORLD_MISSION_LEAD_PLACEMENT: " + spec.missionLead);
        if (leader?.length) roster.push(leader[0]);
      } else {
        roster.push(addGroundUnit("Marine", i + 1, position));
        defenseReserved.push({ ...position, radius: 1.25, passage: true });
      }
    }
  }
  const miningOrders: ReturnType<typeof assignMinerals> = [];
  const jungleUnits = jungleSiteUnits(surface.jungleSites);
  const junglePlacements = new Map(
    surface.jungleSites.map((site) => [
      site.zone,
      jungleSiteUnits([site]).map((unit) => {
        const { catalogId, owner, radius, x, y } = unit;
        defenseReserved.push({ x, y, radius });
        return { ...unit, id: addGroundUnit(catalogId, owner, { x, y }) };
      }),
    ]),
  );
  let templeAssault: TempleAssaultBinding | undefined;
  let templeRescue: { point: Point2; ids: number[] } | undefined;
  if (spec.templeAssault && temple) {
    const { targets, reserve, rescue, holdSeconds, waveSeconds, waveCount, gateRelays } =
      spec.templeAssault;
    const unitsAt = (zone: string) => junglePlacements.get(zone) ?? [];
    const siteAt = (zone: string) => {
      const site = surface.jungleSites.find((site) => site.zone === zone);
      if (!site) throw Error("WORLD_TEMPLE_ASSAULT_SITE_MISSING: " + zone);
      return site;
    };
    const place = (zone: string, anchor: Point2, radius: number, clearance = radius) => {
      const site = siteAt(zone);
      const { x, y } = site.forward;
      const bounds = spec.playableBounds ?? {
        left: 0,
        bottom: 0,
        right: spec.width,
        top: spec.height,
      };
      const center = state.heights.sample(anchor);
      const candidates = [0, -2.8, 2.8, -4.6, 4.6, -6.5, 6.5].flatMap((side) =>
        [0, -2.4, -4.2, -6.0, 2.2, 4.0]
          .filter((along) => along || side)
          .map((along) => ({
            x: anchor.x + x * along - y * side,
            y: anchor.y + y * along + x * side,
          })),
      );
      const position = candidates.find((p) => {
        const sample = state.heights.sample(p);
        if (
          p.x < bounds.left + 2 ||
          p.x > bounds.right - 2 ||
          p.y < bounds.bottom + 2 ||
          p.y > bounds.top - 2 ||
          (sample.mask & 255) !== 1 ||
          Math.abs(sample.height - center.height) > 1.7 ||
          sample.slope > 0.34 ||
          riverDepth(p.x, p.y, structures) >= 0.1 ||
          defenseReserved.some(
            (other) => Math.hypot(p.x - other.x, p.y - other.y) < other.radius + clearance,
          )
        )
          return false;
        return [
          p,
          { x: p.x + 0.7, y: p.y },
          { x: p.x - 0.7, y: p.y },
          { x: p.x, y: p.y + 0.7 },
          { x: p.x, y: p.y - 0.7 },
        ].every((q) => !((state.visibility?.raw(Math.floor(q.x), Math.floor(q.y)) ?? 0) & 5));
      });
      if (!position) throw Error("WORLD_TEMPLE_ASSAULT_UNIT_CLEARANCE: " + zone);
      defenseReserved.push({ ...position, radius });
      return position;
    };
    const headquarters = unitsAt(spec.starts[0]).find((unit) => unit.catalogId === "CommandCenter");
    if (!headquarters) throw Error("WORLD_TEMPLE_ASSAULT_HEADQUARTERS_MISSING");
    const start = siteAt(spec.starts[0]);
    const forces = ["SiegeTank", "Marauder", "Marauder", ...Array<string>(8).fill("Marine")];
    for (const id of forces) {
      const position = place(start.zone, start.apron, id === "SiegeTank" ? 1.45 : 0.85);
      roster.push(addGroundUnit(id, 1, position));
    }
    const forts = [...targets, ...(reserve ? [reserve] : [])].map((zone) => {
      const site = siteAt(zone);
      const nexus = unitsAt(zone).find((unit) => unit.catalogId === "Nexus");
      if (!nexus) throw Error("WORLD_TEMPLE_ASSAULT_NEXUS_MISSING: " + zone);
      const rally = place(zone, site.apron, 1.9);
      const guards =
        site.halfWidth >= 16
          ? ["Immortal", "Stalker", "Stalker", "Zealot", "Zealot"]
          : ["Stalker", "Stalker", "Zealot", "Zealot"];
      for (const id of guards)
        addGroundUnit(id, 2, place(zone, site.apron, id === "Immortal" ? 1.35 : 0.9));
      return { id: nexus.id, zone, x: nexus.x, y: nexus.y, rally, reserve: zone === reserve };
    });
    if (rescue) {
      const site = siteAt(rescue);
      const squad = ["Marine", "Marine", "Marauder"].map((id) => {
        const position = place(rescue, site.center, 0.75);
        return { position, id: addGroundUnit(id, 0, position) };
      });
      templeRescue = { point: squad[0].position, ids: squad.map((unit) => unit.id) };
    }
    for (const units of junglePlacements.values())
      miningOrders.push(
        ...assignMinerals(
          units.filter((unit) => unit.catalogId === "SCV" || unit.catalogId === "Probe"),
          units.filter((unit) => unit.catalogId === "MineralField"),
        ),
      );
    const precinct = surface.jungleWaterworks?.precinct;
    const outposts = precinct?.outposts.map((post) => {
      for (const [catalogId, position, radius] of [
        ["PhotonCannon", post.cannon, 1.45],
        ...post.guards.map(
          (position, i) => [i === 0 ? "Stalker" : "Zealot", position, 0.9] as const,
        ),
      ] as const) {
        defenseReserved.push({ ...position, radius });
        addGroundUnit(catalogId, 2, position);
      }
      defenseReserved.push({ ...post.pylon, radius: 1.35 });
      return { ...post.pylon, id: addGroundUnit("Pylon", 2, post.pylon) };
    });
    const approach = precinct && {
      road: templeWalk![2],
      gate: templeWalk![1],
      reinforcements: place(start.zone, start.apron, 1.7),
    };
    let accessRelays: TempleAssaultBinding["accessRelays"];
    if (gateRelays) {
      const { from, to } = gateRelays.guarded;
      const index =
        precinct?.outposts.findIndex(
          (post) => post.road.includes(from) && post.road.includes(to),
        ) ?? -1;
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
    templeAssault = {
      headquarters,
      temple,
      forts,
      holdSeconds,
      waveSeconds,
      waveCount,
      approach,
      outposts,
      accessRelays,
    };
  }
  return {
    surface, defenseReserved, layout, spec, starts, addGroundUnit, addonChecks, miningOrders, state,
    freightBlocks, structures, railSegments, roster, pointOnGround, objects, authoredForces,
    permanentFootprints, economy, authoredIds, placedGroups, jungleUnits, templeAssault, goal,
    templeRescue, workYards, portUnits
  };
}

function placeRegionalGarrisons(stageInput: ReturnType<typeof placeMissionForces>) {
  const {
    surface, defenseReserved, layout, spec, starts, addGroundUnit, addonChecks, miningOrders, state,
    freightBlocks, structures, railSegments, roster, pointOnGround, objects, authoredForces,
    permanentFootprints, economy, authoredIds, placedGroups, jungleUnits, templeAssault, goal,
    templeRescue, workYards, portUnits
  } = stageInput;
  if (surface.redstoneCauseway) {
    const { approach } = surface.redstoneCauseway;
    for (const [i, b] of approach.slice(1).entries()) {
      const a = approach[i];
      const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y));
      for (let step = 0; step <= steps; step++) {
        const t = step / steps;
        defenseReserved.push({
          x: a.x + (b.x - a.x) * t,
          y: a.y + (b.y - a.y) * t,
          radius: 1.6,
          passage: true,
        });
      }
    }
  }
  for (const arm of surface.redstoneLavaArms?.arms ?? []) {
    defenseReserved.push(
      ...arm.crossing.deck.map((p) => ({ ...p, radius: 1.8, passage: true as const })),
    );
  }
  const captureSites = new Set(
    layout.campaignRelays?.filter((relay) => relay.captureGarrison).map((relay) => relay.id),
  );
  const garrisonDefenders = new Map<
    string,
    { objectId: number; catalogId: string; position: Point2 }[]
  >();
  let regionalHeadquarters: number | undefined;
  const regionalMission = !!surface.defense && spec.zones[0].tileSet !== "MarSara";
  const commander = (base: string) => spec.zones.find((zone) => zone.id === base)?.commander;
  const terranOwner = (base: string) =>
    commander(base) === "opponent" ? 2 : Math.max(1, spec.starts.indexOf(base) + 1);
  for (const b of surface.defense?.bases ?? []) {
    const terran = b.faction === "terran";
    const owner = terran ? terranOwner(b.id) : regionalMission ? 15 : starts.length + 1;
    const townHall = addGroundUnit(b.townHall, owner, b.center);
    if (
      terran &&
      owner === 1 &&
      spec.zones[0].tileSet !== "MarSara" &&
      (spec.zones[0].tileSet !== "Tarsonis" || b.id === spec.starts[0])
    )
      regionalHeadquarters = townHall;
    defenseReserved.push({ ...b.center, radius: 4.2 });
    const fields = b.minerals.map((p) => ({ ...p, id: addGroundUnit("MineralField", 0, p) }));
    for (const p of fields) {
      defenseReserved.push(
        { ...p, radius: 1.6 },
        { x: (p.x + b.center.x) / 2, y: (p.y + b.center.y) / 2, radius: 2.0 },
      );
    }
    for (const gate of b.gates)
      defenseReserved.push(
        { ...gate.center, radius: 4, passage: true },
        { ...gate.landing, radius: 3, passage: true },
        { ...gate.top, radius: 3, passage: true },
      );
    const guards: { objectId: number; catalogId: string; position: Point2 }[] = [];
    const radii = new Map<number, number>();
    let parent = 0;
    for (const [index, s] of b.support.entries()) {
      const objectId = addGroundUnit(s.id, s.neutral ? 0 : owner, s.position);
      if (s.id === "Barracks") parent = objectId;
      if (b.supportRadii) radii.set(objectId, b.supportRadii[index]);
      if (captureSites.has(b.id) && (s.id === "SpineCrawler" || s.id === "SporeCrawler"))
        guards.push({ objectId, catalogId: s.id, position: s.position });
      defenseReserved.push({ ...s.position, radius: 2.5 });
      if (s.id === "VespeneGeyser") {
        defenseReserved.push({
          x: (s.position.x + b.center.x) / 2,
          y: (s.position.y + b.center.y) / 2,
          radius: 1.5,
          passage: true,
        });
      }
    }
    if (b.addon) {
      defenseReserved.push({ ...b.addon, passage: true });
      addonChecks.push({ site: b.id, pad: b.addon, parent, radii });
    }
    for (const unit of b.garrison ?? []) {
      const objectId = addGroundUnit(unit.id, owner, unit.position);
      if (captureSites.has(b.id))
        guards.push({ objectId, catalogId: unit.id, position: unit.position });
      defenseReserved.push({ ...unit.position, radius: unit.radius + 0.6 });
    }
    if (guards.length) garrisonDefenders.set(b.id, guards);
    const workers = b.workers.map((p) => ({
      ...p,
      id: addGroundUnit(terran ? "SCV" : "Drone", owner, p),
    }));
    if (terran || spec.zones[0].tileSet !== "MarSara")
      miningOrders.push(...assignMinerals(workers, fields));
  }
  const tarsonisPosts = [];
  if (spec.railInterchanges)
    for (const post of tarsonisForwardPosts(layout)) {
      const terran = post.faction === "terran";
      const isDryPad = (point: Point2, radius: number) => {
        const ground = state.heights.sample(point);
        const samples = [
          point,
          { x: point.x + radius, y: point.y + radius },
          { x: point.x - radius, y: point.y - radius },
          { x: point.x - radius, y: point.y + radius },
          { x: point.x + radius, y: point.y - radius },
        ];
        return (
          ground.slope < 0.32 &&
          freightBlockClearance(freightBlocks, point) > radius + 0.5 &&
          samples.every(
            (p) =>
              insidePlayableBounds(spec.playableBounds, p) &&
              riverDepth(p.x, p.y, structures) < 0.08 &&
              (state.heights.sample(p).mask & 255) === (ground.mask & 255) &&
              Math.abs(state.heights.sample(p).height - ground.height) < 0.58,
          ) &&
          defenseReserved.every(
            (p) => Math.hypot(p.x - point.x, p.y - point.y) >= p.radius + radius,
          )
        );
      };
      const position = post.choices.find(
        ({ anchor, guard }) =>
          isDryPad(anchor, terran ? 1.65 : 0.85) && guard.every((p) => isDryPad(p, 0.85)),
      );
      if (!position) continue;
      const owner = terran ? terranOwner(post.base) : 15;
      const squad = [
        {
          catalogId: terran ? "Bunker" : "Roach",
          position: position.anchor,
          radius: terran ? 2.3 : 1.35,
        },
        ...position.guard.map((p) => ({
          catalogId: terran ? "Marine" : "Zergling",
          position: p,
          radius: 1.1,
        })),
      ];
      const units = squad.map(({ catalogId, position: at, radius }) => {
        defenseReserved.push({ ...at, radius });
        return { catalogId, position: at, id: addGroundUnit(catalogId, owner, at) };
      });
      tarsonisPosts.push({
        base: post.base,
        faction: post.faction,
        owner,
        gate: position.gate,
        units,
      });
    }
  return {
    spec, structures, railSegments, layout, defenseReserved, state, addGroundUnit, surface,
    freightBlocks, roster, pointOnGround, garrisonDefenders, objects, authoredForces,
    permanentFootprints, economy, authoredIds, starts, placedGroups, regionalMission, jungleUnits,
    templeAssault, regionalHeadquarters, goal, miningOrders, templeRescue, addonChecks, workYards,
    portUnits, tarsonisPosts
  };
}
