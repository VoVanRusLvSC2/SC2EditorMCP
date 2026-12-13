import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { campaignDesign, compileCampaignDesign } from "../modules/world/campaignDesign.js";
import { planWorld, resolveWorldSpec } from "../modules/world/plan.js";
import { structureLayout } from "../modules/world/structures.js";
import { resolveOperationalCourts } from "../modules/world/operationalCourts.js";
import { areaDistance } from "../modules/terrain/geometry.js";
import { stageTriggers } from "../modules/world/gameplay.js";
import { escortWaypoints } from "../modules/world/stages.js";
import { roadFlank, roadFlankContour } from "../modules/world/roadRelief.js";
import { edgeStations } from "../modules/world/edgeDressing.js";
import { campaignPool, campaignPoolShape, poolShorePaint } from "../modules/world/campaignPools.js";
import { architectureStoryLayers } from "../modules/world/architectureSurface.js";

import { fitsUnderstory } from "../modules/world/decorGeometry.js";
import { versionFor } from "../modules/world/buildSupport.js";

const original = campaignDesign.parse(
  JSON.parse(
    readFileSync(
      new URL("../../examples/mission-sdk/last-shift.campaign.json", import.meta.url),
      "utf8",
    ),
  ),
);

test("a yard finish and a dedicated service cluster survive compilation", () => {
  const design = structuredClone(original);
  const lift = design.sites.find((site) => site.id === "Lift")!;
  lift.yard!.markings = "landing";
  lift.dressing = {
    actors: ["PipesShort"],
    density: 0.9,
    clusters: [
      { at: [-8, 6], radius: 5 },
      { at: [9, 8], radius: 6, actors: ["LandingLights"] },
    ],
  };
  const spec = resolveWorldSpec(compileCampaignDesign(campaignDesign.parse(design), 49073));
  const result = spec.zones.find((z) => z.id === "Lift")!;
  assert.equal(result.courtMarkings, "landing");
  assert.deepEqual(result.composition?.pockets?.map((p) => p.actors), [undefined, ["LandingLights"]]);
  lift.dressing.clusters[1].actors = [];
  assert.equal(campaignDesign.safeParse(design).success, false);
});

test("low foliage around a natural action respects its full radius and the measured model", () => {
  const centre = { x: 25, y: 62, radius: 4 };
  assert.ok(fitsUnderstory(centre, 31.5, 62, 1.5, 2));
  assert.equal(fitsUnderstory(centre, 31.49, 62, 1.5, 2), false);
  assert.equal(fitsUnderstory(centre, 31.5, 62, 1.5, 2.01), false);
  assert.equal(fitsUnderstory(centre, 33, 62, 1.51, 2), false);
  assert.equal(fitsUnderstory(undefined, 34, 62, 1, 1), false);
  const design = campaignDesign.parse(
    JSON.parse(
      readFileSync(new URL("../../examples/mission-sdk/glass-orchard.campaign.json", import.meta.url), "utf8"),
    ),
  );
  const refuge = design.sites.find((site) => site.id === "Refuge")!;
  refuge.dressing = {
    actors: ["Bush"],
    density: 0.8,
    clusters: [{ at: [0, 0], radius: 10, actors: ["Bush"], understory: true }],
  };
  const make = () => resolveWorldSpec(compileCampaignDesign(campaignDesign.parse(design), 49073));
  const spec = make();
  assert.equal(versionFor(spec), 224);
  planWorld(spec);
  spec.zones.find((z) => z.id === "Refuge")!.biome = "engineered";
  assert.throws(() => planWorld(spec), /WORLD_UNDERSTORY_REQUIRES_NATURAL_ACTION/);
  const cluster = refuge.dressing.clusters[0];
  delete cluster.actors;
  assert.equal(campaignDesign.safeParse(design).success, false);
  cluster.actors = Array.from({ length: 33 }, (_, i) => "Plant" + i);
  assert.equal(campaignDesign.safeParse(design).success, false);
  cluster.actors = ["Bush"];
  delete cluster.understory;
  assert.ok(versionFor(make()) < 222);
});

test("shore equipment and pavement follow the dry side for either contour direction", () => {
  const outline = [{x:20,y:20},{x:36,y:20},{x:36,y:36},{x:20,y:36}];
  const shore = {id:"Intake",segment:0,purpose:"Mark the service edge",
    pattern:{actors:["PipesShort","SignsWarning"],spacing:4,inset:3},
    pavement:{material:"AgriaConcrete",width:2}};
  const first = campaignPoolShape(campaignPool.parse({outline,shore:[shore]}),1);
  const second = campaignPoolShape(campaignPool.parse({outline:[...outline].reverse(),shore:[{...shore,segment:2}]}),1);
  for (const pool of [first,second]) {
    const stations = edgeStations(pool.shore![0]);
    assert.equal(stations.length,4);
    assert.ok(stations.flat().every(p => p.y < 20));
    const [paint] = poolShorePaint([pool]);
    assert.equal(paint.op,"texture.blend");
    if (paint.op === "texture.blend" && paint.area.type === "corridor")
      assert.deepEqual(paint.area.points.map(p => p.y),[17,17]);
  }
  assert.equal(campaignPool.safeParse({outline,shore:[{...shore,segment:4}]}).success,false);
});

test("a haul-road cutting follows the declared direction, survives a span starting near a bend and preserves the road", () => {
  const flank = roadFlank.parse({ id: "HaulCut", purpose: "Excavated shoulder",
    form: "cut", side: "right", span: [0.26, 0.70], setback: 5, depth: 7, material: "Valhalla1",
    dressing: {actors: ["SpacePlatformBarrier", "Floodlight"], spacing: 4, inset: 2.1} });
  const design = campaignDesign.parse({ ...original,
    roads: original.roads.map(r => r.from === "Busbar" ? {...r, flanks: [flank]} : r) });
  const spec = resolveWorldSpec(compileCampaignDesign(design, 49073));
  const layout = planWorld(spec);
  const cut = structureLayout(spec, layout).contours.find(c => c.id === flank.id)!;
  assert.equal(cut.cliffLevel, 0);
  assert.ok(cut.rows.length >= 5);
  const stations = edgeStations(cut.dressing!);
  assert.equal(stations.length, 4);
  assert.deepEqual(stations.map(([p]) => p.actor),
    ["SpacePlatformBarrier", "Floodlight", "SpacePlatformBarrier", "Floodlight"]);
  assert.ok(stations.flat().every(p => areaDistance(cut.area, p) < 0));
  assert.throws(() => compileCampaignDesign(campaignDesign.parse({...design, terrain: [
    ...(design.terrain ?? []), {id: "OccupiedPad", zone: "Busbar", purpose: "Maintenance pad",
      material: "Valhalla1", points: cut.points},
  ]}), 49073), /RELIEF_OVERLAP: HaulCut\/OccupiedPad/);
  const road = layout.routes.find(r => r.from === "Busbar" && r.to === "Lift")!;
  const reverse = roadFlankContour("Lift", [...road.points].reverse(), road.width, {
    ...flank, side: "left", span: [1-flank.span[1], 1-flank.span[0]],
  });
  assert.deepEqual(new Set(reverse.points.map(p => p.x + "," + p.y)), new Set(cut.points.map(p => p.x + "," + p.y)));
  assert.throws(() => roadFlankContour("Lift", [{x: 10,y: 10},{x: 30,y: 10},{x: 12,y: 10}], 4,
    {...flank, span: [0,1]}), /RELIEF_HAIRPIN/);
});

test("escort binds a distinct participant and the ordered bends of the resolved road", () => {
  const design = campaignDesign.parse({
    ...original,
    sites: original.sites.map(s => s.id !== "Intake" ? s : { ...s, groups: [...s.groups, {
      id: "Rig", owner: 1, purpose: "Carry the spare transformer", role: "reserve",
      at: [3, 3], radius: 3, members: [{catalogId: "SCV", count: 1, radius: 0.5}],
    }] }),
    beats: original.beats.map((b, i) => i === 1 ? {...b, task: {kind: "escort", group: "Rig"}} : b),
  });
  const spec = resolveWorldSpec(compileCampaignDesign(design, 49073));
  assert.equal(spec.stages?.[1].escortGroup, "Rig");
  const roads = planWorld(spec).routes;
  const path = escortWaypoints(["Intake", "Gallery", "Busbar"], roads);
  assert.deepEqual(escortWaypoints(["Busbar", "Gallery", "Intake"], roads), [...path].reverse());
  assert.deepEqual(path.at(-1), { x: 82, y: 78 });
  const stage = { title: "Deliver", seconds: 1, radius: 4, point: path.at(-1)! };
  const gui = stageTriggers(91, [{...stage, escort: {id: 177, points: path}}, stage]);
  const tick = JSON.stringify(gui[1]);
  assert.match(tick, /WorldEscortWaypoint/);
  assert.equal((tick.match(/UnitIssueOrder/g) ?? []).length, path.length - 1);
  assert.deepEqual(gui.at(-1)?.calls[0].args.u, {kind: "unit", objectId: 177});
  assert.deepEqual(gui.at(-1)?.calls[1].args.val2, {kind: "literal", type: "int", value: 1});
  assert.throws(() => resolveWorldSpec({...spec, stages: spec.stages!.map((s, i) =>
    i === 2 ? {...s, escortGroup: "Foreman"} : s)}), /DISTINCT_SINGLE_MOBILE_GROUP/);
  assert.throws(() => resolveWorldSpec({...spec, stages: spec.stages!.map((s, i) =>
    i === 0 ? {...s, clearGroup: undefined, escortGroup: "Rig"} : s)}), /ESCORT_DEPARTURE/);
});

test("a rescue branch gives a neutral squad without adding a required scenario stage", () => {
  const design = campaignDesign.parse({
    ...original,
    sites: [...original.sites, {
      id: "Shelter", title: "Shelter", at: [16, 81], biome: "engineered",
      purpose: "Shelter for the reserve team", trace: "A lamp marks the door",
      groups: [{id: "Team", owner: 0, role: "reserve", at: [2, 1], radius: 3,
        purpose: "Two stranded marines", members: [{catalogId: "Marine", count: 2, radius: .5}]}],
    }],
    sideObjectives: [{ id: "Rescue", after: "OpenIntake", site: "Shelter", title: "Rescue the team",
      description: "Reach the shelter after the yard is clear", rescueGroup: "Team", reward: "Recruit two marines" }],
  });
  const spec = resolveWorldSpec(compileCampaignDesign(design, 49073));
  assert.deepEqual(spec.stages?.map(stage => stage.id), original.beats.map(beat => beat.id));
  assert.deepEqual(spec.architecture?.journeys.find(j => j.id === "Side1")?.via, ["Intake", "Shelter"]);
  assert.equal(spec.architecture?.scenes?.at(-1)?.role, "reward");
  assert.ok(!spec.architecture?.actorJourney?.events.includes("B1"));
  const layout = planWorld(spec);
  assert.ok(layout.routes.some(route => route.from === "Intake" && route.to === "Shelter"));
  const concept = architectureStoryLayers(spec, layout, structureLayout(spec, layout)).firstLook;
  assert.equal(concept?.stops.find(stop => stop.title === "Shelter")?.kind, "bonus");
  assert.equal(concept?.routes.filter(route => route.kind === "service").length, 1);
  assert.throws(() => resolveWorldSpec({...spec, sideObjectives: spec.sideObjectives?.map(side =>
    ({...side, after: original.beats.at(-1)?.id}))}), /SIDE_OBJECTIVE_ACTIVATION/);
  assert.throws(() => resolveWorldSpec({...spec, sideObjectives: spec.sideObjectives?.map(side =>
    ({...side, rescueGroup:"Foreman"}))}), /REQUIRES_NEUTRAL_SQUAD_AT_SITE/);

  const phase = {title:"Advance", point:{x:40,y:40}, radius:4, seconds:1};
  const gui = stageTriggers(91, [phase, phase], false, [
    { title:"Rescue", description:"Recruit the team", point:{x:16,y:81}, radius:4, activePhase:1, squad:[21, 22] },
  ]);
  assert.doesNotMatch(JSON.stringify(gui[0].calls), /Recruit the team/);
  const tick = JSON.stringify(gui[1]);
  assert.match(tick, /Recruit the team/);
  assert.match(tick, /secondary/);
  assert.match(tick, /WorldSideResolved1/);
  assert.match(tick, /Failed/);
  assert.equal((tick.match(/UnitSetOwner/g) ?? []).length, 2);
  assert.equal((tick.match(/GameOver/g) ?? []).length, 1);
});

test("hold waves reserve a hostile approach and dispatch the whole squad once at their threshold", () => {
  const design = campaignDesign.parse({...original, sites: original.sites.map(s => s.id !== "Gallery" ? s : {
    ...s, lights: [{actor: "LightOmniYellow", purpose: "Mark the launch ramp", at:[0,0]}],
  }), beats: original.beats.map(beat =>
    beat.id !== "SwitchPower" ? beat : {...beat, task: {kind: "hold", seconds: 16, waves: [
      {id: "Patrol", title:"Eastern patrol", from: "Gallery", afterSeconds: 4, owner:3, minimumPassage:3,
        units:[{catalogId:"Marine",count:3},{catalogId:"Marauder",count:2}]},
    ]}})});
  const spec = resolveWorldSpec(compileCampaignDesign(design,49073));
  const wave = spec.stages![1].waves![0];
  assert.deepEqual(spec.architecture?.journeys.find(j => j.id === "Wave1")?.via, ["Gallery","Busbar"]);
  assert.deepEqual(spec.architecture?.journeys.find(j => j.id === "Wave1")?.profileRadii, {infantry: 1.5});
  assert.deepEqual(spec.architecture?.localLights?.[0]?.at, {x: 52, y: 84});
  const layout = planWorld(spec);
  const route = escortWaypoints(["Gallery","Busbar"], layout.routes);
  const scene = architectureStoryLayers(spec,layout,structureLayout(spec,layout));
  assert.equal(scene.designedScenes?.at(-1)?.role, "attack");
  assert.equal(scene.firstLook?.routes.find(r => r.kind === "attack")?.points.length, route.length);
  const gui = stageTriggers(91,[{title:"Hold",point:route.at(-1)!,seconds:16,radius:4,waves:[{...wave,points:route}]}]);
  const tick = JSON.stringify(gui[1]);
  assert.equal((tick.match(/UnitCreate/g) ?? []).length, 2);
  assert.equal((tick.match(/UnitGroupIssueOrder/g) ?? []).length, route.length - 1);
  assert.match(tick, /WorldWaveSent1/);
  assert.match(tick, /UnitLastCreatedGroup/);
  assert.match(JSON.stringify(gui[0]), /PlayerSetAlliance/);
  assert.throws(() => resolveWorldSpec({...spec, stages: spec.stages!.map((stage,i) => i !== 1 ? stage :
    {...stage, waves: [{...wave,afterSeconds:16}]})}), /WAVE_REQUIRES_HOLD_WINDOW/);
});

test("a support site can be marked on the operation map without becoming an assault or a mandatory objective", () => {
  const design = campaignDesign.parse({
    ...original,
    sites: original.sites.map((s) => (s.id === "Gallery" ? { ...s, operationRole: "base" } : s)),
  });
  const spec = compileCampaignDesign(design, 49073);
  const support = spec.architecture?.firstLook?.stops.find((stop) => stop.site === "Gallery");
  assert.equal(support?.kind, "base");
  assert.deepEqual(
    spec.stages?.map((s) => s.id),
    compileCampaignDesign(original, 49073).stages?.map((s) => s.id),
  );
});

test("campaign construction preserves the actual road bends inside working courts", () => {
  const spec = resolveWorldSpec(compileCampaignDesign(original, 49073));
  const layout = planWorld(spec);
  const structures = structureLayout(spec, layout);
  const courts = resolveOperationalCourts(layout.architecture, structures);
  const bus = courts.find((court) => court.id === "Busbar")!;
  const [approach] = bus.approaches;
  assert.equal(bus.approaches.length, 2);
  assert.ok(bus.approaches[1].points[0].x > 82);
  assert.ok(areaDistance(bus.area, bus.approaches[1].points[0]) <= -bus.approaches[1].width / 2);
  assert.ok(areaDistance(bus.area, approach.points[0]) <= -approach.width / 2);
  assert.deepEqual(approach.points.at(-1), { x: 82, y: 78 });
  assert.deepEqual(approach.points.at(-2), { x: 72, y: 80 });
  assert.deepEqual(
    structures.contours.filter((c) => c.cliffLevel !== undefined).map((c) => c.cliffLevel),
    [0, 2],
  );
  assert.equal(courts.length, 4);
  assert.equal(spec.missionLead, "Foreman");
  assert.equal(spec.stages?.[0].clearGroup, "GateWatch");
  assert.deepEqual(spec.stages?.[1].via, ["Gallery"]);
  const story = architectureStoryLayers(spec, layout, structures);
  assert.ok(story.directions?.every((item) => item.title.length <= 80));
  assert.equal(spec.architecture?.goal, original.goal);
});

test("a service branch that splits beyond the yard reuses its physical gate", () => {
  const design = campaignDesign.parse({
    ...original,
    roads: [
      ...original.roads,
      {
        from: "Busbar",
        to: "NightGate",
        why: "Return service after the loading lane.",
        role: "service",
        bends: [
          [90, 65],
          [94, 51],
          [34, 30],
        ],
      },
    ],
  });
  const spec = compileCampaignDesign(design, 49073);
  const court = spec.architecture?.courts?.find((c) => c.site === "Busbar");
  assert.equal(court?.approaches.length, 2);
});

test("a second design fits sector coordinates deterministically and supports consecutive tasks at one site", () => {
  const sample = campaignDesign.parse({
    version: 1,
    name: "Signal Return",
    goal: "Bring the survey team to the uplink.",
    size: [112, 112],
    tileSet: "MarSara",
    start: "Camp",
    sites: [
      {
        id: "Camp",
        title: "Camp",
        at: "southwest",
        biome: "natural",
        purpose: "Arrival camp",
        trace: "Parked survey trailers",
      },
      {
        id: "Relay",
        title: "Relay",
        at: "northeast",
        biome: "natural",
        purpose: "Transmit the log",
        trace: "The mast rises over the pass",
      },
    ],
    beats: [
      {
        id: "Find",
        title: "Find the relay",
        site: "Relay",
        why: "Reach the mast",
        outcome: "Begin transmission",
        task: { kind: "reach" },
      },
      {
        id: "Send",
        title: "Transmit the log",
        site: "Relay",
        why: "Hold the uplink",
        outcome: "Transmission complete",
        task: { kind: "hold", seconds: 15 },
      },
    ],
  });
  const layoutAt = (seed: number) =>
    planWorld(resolveWorldSpec(compileCampaignDesign(sample, seed)));
  const one = layoutAt(17);
  assert.deepEqual(
    one.zones.map((z) => z.center),
    layoutAt(17).zones.map((z) => z.center),
  );
  assert.notDeepEqual(
    one.zones.map((z) => z.center),
    layoutAt(41).zones.map((z) => z.center),
  );
  assert.deepEqual(
    one.architecture?.scenes?.map((scene) => scene.site),
    ["Relay", "Relay"],
  );
  assert.equal(one.routes.length, 1);
});

test("a required detour stays on the authored links when a shorter service road exists", () => {
  const sample = structuredClone(original);
  sample.roads.push({
    from: "Intake",
    to: "Busbar",
    why: "Service vehicles only",
    role: "service",
    kind: "road",
    risk: 0,
    width: 3,
  });
  sample.beats[1].width = 9;
  const layout = planWorld(resolveWorldSpec(compileCampaignDesign(sample, 49073)));
  const width = (from: string, to: string) =>
    layout.routes.find((r) => r.from === from && r.to === to)?.width;
  assert.equal(width("Intake", "Gallery"), 9);
  assert.equal(width("Gallery", "Busbar"), 9);
  assert.equal(width("Intake", "Busbar"), 3);
});

test("the compiler rejects guards at another site and leaders without a unique mobile unit", () => {
  const spec = compileCampaignDesign(original, 17);
  assert.throws(() => resolveWorldSpec({ ...spec, missionLead: "Crew" }), /SINGLE_START_UNIT/);
  spec.stages![0].clearGroup = "LiftCrew";
  assert.throws(() => resolveWorldSpec(spec), /ENEMY_GROUP_AT_SITE/);
});

test("main pavement and local scenery clusters follow the road frame and stay on the intended tileset", () => {
  const design = structuredClone(original);
  design.roads[1].role = "service";
  design.sites.at(-1)!.tileSet = "MarSara";
  const spec = compileCampaignDesign(design, 49073);
  const road = (from: string, to: string) =>
    spec.connections.find((r) => r.from === from && r.to === to)!;
  assert.deepEqual(road("NightGate", "Intake").pavement, design.mainPavement);
  assert.equal(road("Intake", "Gallery").pavement, undefined);
  assert.equal(road("Busbar", "Lift").pavement, undefined);
  assert.equal(spec.zones.at(-1)!.materials, undefined);
  const receiving = spec.zones.find((z) => z.id === "Intake")!;
  assert.deepEqual(receiving.materials, design.material);
  assert.ok(receiving.actors?.includes("ValhallaCamera"));
  assert.deepEqual(receiving.composition!.pockets[0].center, { x: 38, y: 52 });
  const bad = structuredClone(original);
  bad.sites[0].landmark!.faceZone = "Intake";
  assert.throws(() => compileCampaignDesign(bad, 49073), /FACING_UNRESOLVED: WreckedCargoTruck/);
  bad.facings.push({
    actor: "WreckedCargoTruck",
    variation: 0,
    frontDegrees: 90,
    standOff: 2,
    height: 0,
    source: "synthetic test rule",
  });
  assert.equal(compileCampaignDesign(bad, 49073).missionPack?.facings.length, 1);
});

test("runtime clearance binds each guard to its native object and sets the hostile relationship once per direction", () => {
  const triggers = stageTriggers(
    23,
    [
      {
        title: "Open the gate",
        point: { x: 29, y: 56 },
        radius: 4,
        seconds: 1,
        clearUnitIds: [41, 42],
        hostileOwner: 2,
      },
      { title: "Board the lift", point: { x: 84, y: 28 }, radius: 4, seconds: 3 },
    ],
    true,
  );
  const calls = triggers.flatMap((t) => t.calls ?? []);
  assert.equal(calls.filter((c) => c.function === "PlayerSetAlliance").length, 2);
  const tick = JSON.stringify(triggers[1].calls);
  assert.match(tick, /"objectId":41/);
  assert.match(tick, /"objectId":42/);
  assert.equal(tick.match(/"function":"UnitIsAlive"/g)?.length, 2);
  assert.equal(tick.match(/"function":"TriggerAddEventTimePeriodic"/g)?.length, 1);
  assert.match(tick, /ObjectiveSetState/);
  assert.match(JSON.stringify(triggers[2].calls), /"objectId":23/);
});
