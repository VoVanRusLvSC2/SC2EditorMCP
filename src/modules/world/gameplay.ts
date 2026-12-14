import type { GuiRequest, GuiCall, GuiValue } from "../trigger/authoring.js";
import type { WorldSpec } from "./plan.js";
import type { Point2 } from "../terrain/types.js";
import type { MissionWave } from "../../mission-sdk.js";

const int = (value: number): GuiValue => ({ kind: "literal", type: "int", value });
const fixed = (value: number): GuiValue => ({ kind: "literal", type: "fixed", value });
const bool = (value: boolean): GuiValue => ({ kind: "literal", type: "bool", value });
const preset = (name: string): GuiValue => ({ kind: "preset", name });
const variable = (name: string): GuiValue => ({ kind: "variable", name });
const call = (name: string, args: Record<string, GuiValue>): GuiValue => ({
  kind: "call",
  function: name,
  args,
});
const action = (name: string, args: Record<string, GuiValue> = {}): GuiCall => ({
  kind: "Action",
  function: name,
  args,
});
const event = (name: string, args: Record<string, GuiValue> = {}): GuiCall => ({
  kind: "Event",
  function: name,
  args,
});
const comparison = (val1: GuiValue, op: string, val2: GuiValue): GuiCall => ({
  kind: "Condition",
  function: "Comparison",
  args: { val1, op: preset(op), val2 },
});
function transferSurvivor(player: number, objectId: number): GuiCall {
  const u: GuiValue = { kind: "unit", objectId };
  return {
    kind: "Action",
    function: "IfThenElse",
    args: {},
    children: [
      { role: "if", call: comparison(call("UnitIsAlive", { u }), "eq", bool(true)) },
      { role: "then", call: action("UnitSetOwner", { u, p: int(player), cc: preset("change") }) },
    ],
  };
}

const finish = (player: number, win: boolean) =>
  action("GameOver", {
    player: int(player),
    type: preset(win ? "victory" : "defeat"),
    showDialog: preset("show"),
    showScore: preset("show"),
  });

type StageBinding = {
  title: string;
  point: Point2;
  seconds: number;
  radius: number;
  clearUnitIds?: number[];
  hostileOwner?: number;
  escort?: { id: number; points: Point2[] };
  waves?: (MissionWave & { points: Point2[] })[];
  conditions?: GuiCall[];
  onComplete?: GuiCall[];
};
type SideObjectiveBinding = {
  title: string;
  description: string;
  point: Point2;
  radius: number;
  activePhase: number;
  squad: number[];
};

export function stageTriggers(id: number, stages: StageBinding[], guide = false,
  sideObjectives: SideObjectiveBinding[] = [], markers?:ReadonlyMap<Point2,number>): GuiRequest[] {
  if (!id || !stages.length) throw Error("WORLD_GAMEPLAY_BINDINGS");
  const phase = "WorldStageIndex",
    elapsed = "WorldStageTime",
    objective = "WorldStageObjective";
  const assign = (name: string, val: GuiValue) =>
    action("SetVariable", { var: variable(name), val });
  const title = (value: string): GuiValue => ({ kind: "text", value });
  const tick = event("TriggerAddEventTimePeriodic", { dur: fixed(1), timeType: preset("game") });
  const waypoint = "WorldEscortWaypoint";
  const point = (p: Point2):GuiValue => {
    if(!markers)return call("Point", { x: fixed(p.x), y: fixed(p.y) });
    const objectId=markers.get(p);
    if(!objectId)throw Error("WORLD_STAGE_POINT_UNBOUND");
    return {kind:"point",objectId};
  };
  const distanceTo = (actor: number, p: Point2) => call("DistanceBetweenPoints", {
    p1: call("UnitGetPosition", { u: { kind: "unit", objectId: actor } }), p2: point(p),
  });
  const move = (actor: number, p: Point2) => action("UnitIssueOrder", {
    u: { kind: "unit", objectId: actor }, queue: preset("replace"),
    ord: call("OrderTargetingPoint", { abilCmd: call("AbilityCommand", {
      ability: { kind: "gamelink", domain: "Abil", id: "move" }, command: int(0),
    }), p: point(p) }),
  });
  const beginEscort = (stage?: StageBinding) => stage?.escort
    ? [assign(waypoint, int(0)), move(stage.escort.id, stage.escort.points[0])] : [];
  const protectedUntil = new Map<number, number>();
  stages.forEach((stage, index) => {
    if (!stage.escort) return;
    if (!stage.escort.points.length || stage.escort.id === id) throw Error("WORLD_ESCORT_BINDINGS");
    protectedUntil.set(stage.escort.id, index + 1);
  });
  const mark = (p: Point2) => action("MinimapPing", {
    players: call("PlayerGroupSingle", { p: int(1) }),
    pos: point(p), dur: fixed(10),
    color: call("Color", { r: fixed(85), g: fixed(88), b: fixed(42) }),
  });
  const hostile = (from: number, to: number) => action("PlayerSetAlliance", {
    inSourcePlayer: int(from), inTargetPlayer: int(to), inAllianceId: preset("Passive"), ally: preset("Off"),
  });
  const bonuses = sideObjectives.map((side, i) => ({
    ...side, objective: "WorldSideObjective" + (i + 1), resolved: "WorldSideResolved" + (i + 1),
  }));
  const announce = (index: number) => bonuses.filter(side => side.activePhase === index).flatMap(side => [
    action("ObjectiveCreate", {
      name: title(side.title), description: title(side.description),
      state: preset("Active"), primary: preset("secondary"),
    }),
    assign(side.objective, call("ObjectiveLastCreated", {})),
    mark(side.point),
  ]);
  const when = (conditions: GuiCall[], actions: GuiCall[]): GuiCall => ({
    kind: "Action", function: "IfThenElse", args: {}, children: [
      ...conditions.map(call => ({ role: "if", call })),
      ...actions.map(call => ({ role: "then", call })),
    ],
  });
  const bonusSteps = bonuses.map(side => {
    const resolve = (state: string) => [
      assign(side.resolved, bool(true)),
      action("ObjectiveSetState", { objective: variable(side.objective), state: preset(state) }),
    ];
    const unresolved = comparison(variable(side.resolved), "eq", bool(false));
    const casualties = side.squad.map(objectId =>
      comparison(call("UnitIsAlive", { u: { kind: "unit", objectId } }), "eq", bool(false)));
    return when([
      comparison(variable(phase), "gt", int(side.activePhase - 1)),
      comparison(variable(phase), "lt", int(stages.length)),
      unresolved,
    ], [
      when(casualties, resolve("Failed")),
      when([unresolved, comparison(distanceTo(id, side.point), "lt", fixed(side.radius))], [
        ...side.squad.map(objectId => transferSurvivor(1, objectId)),
        ...resolve("Completed"),
      ]),
    ]);
  });
  const attackWaves = stages.flatMap(stage => stage.waves ?? []);
  const waveState = new Map(attackWaves.map((wave, index) => [wave.id, "WorldWaveSent" + (index + 1)]));
  const waveTeam = "WorldWaveTeam";
  const waveStep = (wave: MissionWave & {points: Point2[]}) => {
    const sent = waveState.get(wave.id)!;
    const [spawn, ...route] = wave.points;
    const orders = route.map((p, index) => action("UnitGroupIssueOrder", {
      g: variable(waveTeam), queue: preset(index === 0 ? "replace" : "end"),
      o: call("OrderTargetingPoint", { abilCmd: call("AbilityCommand", {
        ability: { kind: "gamelink", domain: "Abil", id: "attack" }, command: int(0),
      }), p: point(p) }),
    }));
    return when([
      comparison(variable(sent), "eq", bool(false)),
      comparison(variable(elapsed), "gt", int(wave.afterSeconds - 1)),
    ], [
      assign(sent, bool(true)),
      assign(waveTeam, call("UnitGroupEmpty", {})),
      ...wave.units.flatMap(unit => [
        action("UnitCreate", { count: int(unit.count), type: {kind: "gamelink", domain: "Unit", id: unit.catalogId},
          flags: preset("Birth"), player: int(wave.owner), pos: point(spawn), angle: fixed(0) }),
        action("UnitGroupAddUnitGroup", {
          targetUnitGroup: variable(waveTeam), sourceUnitGroup: call("UnitLastCreatedGroup", {}),
        }),
      ]),
      ...orders,
      assign(waveTeam, call("UnitGroupEmpty", {})),
    ]);
  };
  const enemies = new Set([
    ...stages.flatMap(stage => stage.hostileOwner ? [stage.hostileOwner] : []),
    ...attackWaves.map(wave => wave.owner),
  ]);
  const requests: GuiRequest[] = [
    {
      create: { identifier: "WorldStageSetup" },
      variables: [
        { name: phase, type: "int", initial: int(0) },
        { name: elapsed, type: "int", initial: int(0) },
        { name: objective, type: "objective" },
        ...(protectedUntil.size ? [{ name: waypoint, type: "int" as const, initial: int(0) }] : []),
        ...bonuses.flatMap(side => [
          { name: side.objective, type: "objective" as const },
          { name: side.resolved, type: "bool" as const, initial: bool(false) },
        ]),
        ...[...waveState.values()].map(name => ({ name, type: "bool" as const, initial: bool(false) })),
        ...(attackWaves.length ? [{ name: waveTeam, type: "unitgroup" as const }] : []),
      ],
      calls: [
        event("TriggerAddEventMapInit"),
        ...[...enemies].flatMap(owner => [hostile(1, owner), hostile(owner, 1)]),
        ...(guide ? [action("CameraPan", { player: int(1),
          p: call("UnitGetPosition", { u: { kind: "unit", objectId: id } }), duration: fixed(0) }),
          mark(stages[0].point)] : []),
        action("ObjectiveCreate", {
          name: title(stages[0].title),
          description: title(""),
          state: preset("Active"),
          primary: preset("primary"),
        }),
        assign(objective, call("ObjectiveLastCreated", {})),
        ...beginEscort(stages[0]),
        ...announce(0),
      ],
    },
  ];
  // One timer per mission. Evaluate in reverse order so a tick can advance only once.
  const steps: GuiCall[] = stages.map((stage, index) => {
    const escort = stage.escort;
    const distance = distanceTo(escort?.id ?? id, stage.point);
    const turns: GuiCall[] = escort ? escort.points.slice(0, -1).map((p, i): GuiCall => ({
      kind: "Action", function: "IfThenElse", args: {}, children: [
        { role: "if", call: comparison(variable(waypoint), "eq", int(i)) },
        { role: "if", call: comparison(distanceTo(escort.id, p), "lt", fixed(2)) },
        { role: "then", call: assign(waypoint, int(i + 1)) },
        { role: "then", call: move(escort.id, escort.points[i + 1]) },
      ],
    })).reverse() : [];
    const advance = stages[index + 1]
      ? action("ObjectiveSetName", {
          objective: variable(objective),
          text: title(stages[index + 1].title),
        })
      : finish(1, true);
    const inside: GuiCall = {
      kind: "Action",
      function: "IfThenElse",
      args: {},
      children: [
        { role: "if", call: comparison(distance, "lt", fixed(stage.radius)) },
        ...(escort ? [
          { role: "if", call: comparison(variable(waypoint), "eq", int(escort.points.length - 1)) },
          { role: "if", call: comparison(call("UnitIsAlive", { u: { kind: "unit", objectId: escort.id } }), "eq", bool(true)) },
        ] : []),
        ...(stage.clearUnitIds ?? []).map(objectId => ({ role: "if", call:
          comparison(call("UnitIsAlive", { u: { kind: "unit", objectId } }), "eq", bool(false)) })),
        ...(stage.conditions ?? []).map((call) => ({ role: "if", call })),
        {
          role: "then",
          call: assign(
            elapsed,
            call("ArithmeticInt", { val1: variable(elapsed), op: preset("plus"), val2: int(1) }),
          ),
        },
        ...(stage.waves ?? []).map(wave => ({ role: "then", call: waveStep(wave) })),
        {
          role: "then",
          call: {
            kind: "Action",
            function: "IfThenElse",
            args: {},
            children: [
              { role: "if", call: comparison(variable(elapsed), "gt", int(stage.seconds - 1)) },
              { role: "then", call: assign(phase, int(index + 1)) },
              { role: "then", call: assign(elapsed, int(0)) },
              ...(stage.onComplete ?? []).map((call) => ({ role: "then", call })),
              ...beginEscort(stages[index + 1]).map(call => ({ role: "then", call })),
              ...announce(index + 1).map(call => ({ role: "then", call })),
              ...(guide ? [{ role: "then", call: stages[index + 1] ? mark(stages[index + 1].point) :
                action("ObjectiveSetState", { objective: variable(objective), state: preset("Completed") }) }] : []),
              { role: "then", call: advance },
            ],
          },
        },
        { role: "else", call: assign(elapsed, int(0)) },
      ],
    };
    return {
      kind: "Action",
      function: "IfThenElse",
      args: {},
      children: [
        { role: "if", call: comparison(variable(phase), "eq", int(index)) },
        ...turns.map(call => ({ role: "then", call })),
        { role: "then", call: inside },
      ],
    };
  });
  requests.push(
    { create: { identifier: "WorldStageTick" }, calls: [tick, ...bonusSteps, ...steps.reverse()] },
    {
      create: { identifier: "WorldStageDefeat" },
      calls: [
        event("TriggerAddEventUnitDied", { u: { kind: "unit", objectId: id } }),
        comparison(variable(phase), "lt", int(stages.length)),
        assign(phase, int(stages.length)),
        finish(1, false),
      ],
    },
  );
  for (const [actor, until] of protectedUntil) requests.push({
    create: { identifier: "WorldEscortDefeat" + actor },
    calls: [
      event("TriggerAddEventUnitDied", { u: { kind: "unit", objectId: actor } }),
      comparison(variable(phase), "lt", int(until)),
      assign(phase, int(stages.length)),
      finish(1, false),
    ],
  });
  return requests;
}

type PlacedUnit = Point2 & { id: number };
type MiningOrder = { worker: number; mineral: number };

export function assignMinerals(workers: PlacedUnit[], minerals: PlacedUnit[]): MiningOrder[] {
  if (!minerals.length) return [];
  const assigned = new Map<number, number>();
  return workers.map((worker) => {
    const rank = (field: PlacedUnit) => assigned.get(field.id) ?? 0;
    const distance = (field: PlacedUnit) => Math.hypot(field.x - worker.x, field.y - worker.y);
    const field = minerals.reduce((a, b) =>
      rank(b) < rank(a) || (rank(b) === rank(a) && distance(b) < distance(a)) ? b : a,
    );
    assigned.set(field.id, rank(field) + 1);
    return { worker: worker.id, mineral: field.id };
  });
}

export function miningInitialization(orders: MiningOrder[]): GuiRequest[] {
  if (!orders.length) return [];
  const unit = (objectId: number): GuiValue => ({ kind: "unit", objectId });
  return [
    {
      create: { identifier: "WorldStartMining" },
      calls: [
        event("TriggerAddEventMapInit"),
        ...orders.map(({ worker, mineral }) =>
          action("UnitIssueOrder", {
            u: unit(worker),
            ord: call("OrderTargetingUnit", { abilCmd: preset("SmartCommand"), u: unit(mineral) }),
            queue: preset("replace"),
          }),
        ),
      ],
    },
  ];
}

export function rescueMission(player: number, point: Point2, squad: number[],
  description = "Reach the stranded survey team beyond the eastern approach.",
): GuiRequest[] {
  const objective = variable("WorldRescueObjective");
  const resolved = variable("WorldRescueResolved");
  const text = (value: string): GuiValue => ({ kind: "text", value });
  const unit = (objectId: number): GuiValue => ({ kind: "unit", objectId });
  const playerGroup = call("PlayerGroupSingle", { p: int(player) });
  const count = call("UnitGroupCount", {
    g: call("UnitGroup", {
      type: preset("any"),
      player: int(player),
      count: preset("anyamount"),
      unitFilter: preset("NoUnitFilter"),
      reg: call("RegionCircle", {
        c: call("Point", { x: fixed(point.x), y: fixed(point.y) }),
        r: fixed(3.1),
      }),
    }),
    type: preset("Alive"),
  });
  const alive = (objectId: number, expected: boolean) =>
    comparison(call("UnitIsAlive", { u: unit(objectId) }), "eq", bool(expected));
  const unresolved = comparison(resolved, "eq", bool(false));
  const finish = (success: boolean): GuiCall[] => [
    action("SetVariable", { var: resolved, val: bool(true) }),
    action("ObjectiveSetName", {
      objective, text: text(success ? "Survey team recovered" : "Survey team lost"),
    }),
    action("UIDisplayMessage", {
      players: playerGroup,
      messageArea: preset("Warning"),
      message: text(
        success
          ? "Survey team secured. Survivors have joined your forces."
          : "The survey team has been lost.",
      ),
    }),
  ];
  const tick = event("TriggerAddEventTimePeriodic", { dur: fixed(0.5), timeType: preset("game") });
  return [
    {
      create: { identifier: "WorldRescueBriefing" },
      variables: [
        { name: "WorldRescueObjective", type: "objective" },
        { name: "WorldRescueResolved", type: "bool", initial: bool(false) },
      ],
      calls: [
        event("TriggerAddEventMapInit"),
        action("ObjectiveCreate", {
          name: text("Recover the survey team"),
          description: text(description),
          state: preset("Active"),
          primary: preset("secondary"),
        }),
        action("SetVariable", { var: objective, val: call("ObjectiveLastCreated", {}) }),
        action("MinimapPing", {
          players: playerGroup, pos: call("Point", { x: fixed(point.x), y: fixed(point.y) }),
          dur: fixed(9), color: call("Color", { r: fixed(80), g: fixed(85), b: fixed(32) }),
        }),
      ],
    },
    {
      create: { identifier: "WorldRescueSquad" },
      calls: [
        tick,
        unresolved,
        comparison(count, "gt", int(0)),
        ...squad.map(id => transferSurvivor(player, id)),
        ...finish(true),
      ],
    },
    {
      create: { identifier: "WorldRescueLost" },
      calls: [tick, unresolved, ...squad.map((id) => alive(id, false)), ...finish(false)],
    },
  ];
}

type CampaignRelay = {
  id: string;
  position: Point2;
  radius: number;
  holdSeconds?: number;
  captureGarrison?: true;
  guards?: { objectId: number }[];
  reinforcementUnits?: { objectId: number }[];
};

export function campaignSiteObjective(
  player: number, location: Point2, headquarters?: number, relays: CampaignRelay[] = [],
): GuiRequest[] {
  const point = (p: Point2) => call("Point", { x: fixed(p.x), y: fixed(p.y) });
  const marineCount = (center: Point2, radius: number) => call("UnitGroupCount", {
    g: call("UnitGroup", {
      type: { kind: "gamelink", domain: "Unit", id: "Marine" },
      player: int(player),
      reg: call("RegionCircle", { c: point(center), r: fixed(radius) }),
      unitFilter: preset("NoUnitFilter"), count: preset("anyamount"),
    }),
    type: preset("Alive"),
  });
  const label = (value: string): GuiValue => ({ kind: "text", value });
  const objective = variable("CampaignSitePrimary");
  const relayOnline = variable("CampaignRelayOnline");
  const holdName = (index: number) => "CampaignRelayHold" + (index + 1);
  const relayLabel = (id: string) => id.replace(/([a-z0-9])([A-Z])/g, "$1 $2");
  const hints = relays.flatMap(relay => [
    ...(relay.captureGarrison ? ["Defeat the troops and crawlers at " + relayLabel(relay.id) + "."] :
      relay.guards?.length ? ["Clear the defenders at " + relayLabel(relay.id) + "."] : []),
    ...(relay.holdSeconds ? ["Hold " + relayLabel(relay.id) + " for " + relay.holdSeconds + " seconds."] : []),
    ...(relay.reinforcementUnits?.length ? ["Rally the relief squad at " + relayLabel(relay.id) + "."] : []),
  ]);
  const hasRelays = relays.length > 0;
  const capture = relays.some(relay => relay.captureGarrison);
  const briefing = capture ? "Secure one marked relay, then reach the uplink." :
    "Activate one marked relay, then reach the uplink.";
  const tick = event("TriggerAddEventTimePeriodic", { dur: fixed(.5), timeType: preset("game") });
  const players = call("PlayerGroupSingle", { p: int(player) });
  const mark = (center: Point2) => action("MinimapPing", {
    players, pos: point(center), dur: fixed(10),
    color: call("Color", { r: fixed(85), g: fixed(88), b: fixed(42) }),
  });
  const hostile = (from: number, to: number) => action("PlayerSetAlliance", {
    inSourcePlayer: int(from), inAllianceId: preset("Passive"), inTargetPlayer: int(to), ally: preset("Off"),
  });
  const requests: GuiRequest[] = [
    {
      create: { identifier: "CampaignSiteBriefing" },
      variables: [
        { name: "CampaignSitePrimary", type: "objective" },
        ...(hasRelays ? [{ name: "CampaignRelayOnline", type: "bool" as const, initial: bool(false) }] : []),
        ...relays.flatMap((relay, index) => relay.holdSeconds
          ? [{ name: holdName(index), type: "int" as const, initial: int(0) }] : []),
      ],
      calls: [
        event("TriggerAddEventMapInit"),
        hostile(player, 15), hostile(15, player),
        action("ObjectiveCreate", {
          name: label(capture ? "Secure a field relay" : hasRelays ? "Activate a field relay" : "Secure the command relay"),
          description: label(hasRelays
            ? [briefing, "Keep the command center operational.", ...hints].join(" ")
            : "Send a Marine to the marked relay. Keep the command center operational."),
          state: preset("Active"), primary: preset("primary"),
        }),
        action("SetVariable", { var: objective, val: call("ObjectiveLastCreated", {}) }),
        ...(hasRelays ? relays.map(relay => mark(relay.position)) : [mark(location)]),
      ],
    },
    ...relays.flatMap((relay, index): GuiRequest[] => {
      const identifier = "CampaignRelay" + (index + 1);
      if (relay.captureGarrison && !relay.guards?.length)
        throw Error("WORLD_RELAY_GARRISON_DEFENDERS_MISSING: " + relay.id);
      const pending = comparison(relayOnline, "eq", bool(false));
      const present = marineCount(relay.position, relay.radius);
      const conditions = [
        tick,
        pending,
        comparison(present, "gt", int(0)),
        ...(relay.guards ?? []).map(({ objectId }) => comparison(
          call("UnitIsAlive", { u: { kind: "unit", objectId } }), "eq", bool(false),
        )),
      ];
      const activate = [
        action("SetVariable", { var: relayOnline, val: bool(true) }),
        ...(relay.reinforcementUnits ?? []).map(({ objectId }) => transferSurvivor(player, objectId)),
        action("ObjectiveSetName", { objective, text: label("Reach the uplink") }),
        action("UIDisplayMessage", {
          players, messageArea: preset("Warning"),
          message: label(relayLabel(relay.id) + " relay online. Reach the marked uplink."),
        }),
        mark(location),
      ];
      if (!relay.holdSeconds) return [{ create: { identifier }, calls: [...conditions, ...activate] }];
      const hold = variable(holdName(index));
      return [
        {
          create: { identifier },
          calls: [
            ...conditions,
            action("SetVariable", {
              var: hold, val: call("ArithmeticInt", { val1: hold, op: preset("plus"), val2: int(1) }),
            }),
            {
              kind: "Action", function: "IfThenElse", args: {},
              children: [
                // The first observed tick starts the hold time.
                { role: "if", call: comparison(hold, "gt", int(2 * relay.holdSeconds)) },
                ...activate.map(call => ({ role: "then" as const, call })),
              ],
            },
          ],
        },
        {
          create: { identifier: identifier + "Reset" },
          calls: [
            tick,
            pending,
            comparison(present, "eq", int(0)),
            comparison(hold, "gt", int(0)),
            action("SetVariable", { var: hold, val: int(0) }),
            action("UIDisplayMessage", {
              players, messageArea: preset("Warning"),
              message: label(relayLabel(relay.id) + " hold interrupted. Return to restart the relay."),
            }),
          ],
        },
      ];
    }),
    {
      create: { identifier: "CampaignSiteReached" },
      calls: [
        tick,
        ...(hasRelays ? [comparison(relayOnline, "eq", bool(true))] : []),
        comparison(marineCount(location, 5), "gt", int(0)),
        action("ObjectiveSetState", { objective, state: preset("Completed") }),
        finish(player, true),
      ],
    },
  ];
  if (headquarters)
    requests.push({
      create: { identifier: "CampaignHeadquartersLost" },
      calls: [event("TriggerAddEventUnitDied", { u: { kind: "unit", objectId: headquarters } }),
        finish(player, false)],
    });
  return requests;
}

export function freightDispatchMission(
  headquarters: number,
  sites: { route: string; position: Point2 }[],
  terraces: {route:string; console:Point2}[] = [],
): GuiRequest[] {
  const title = (value: string): GuiValue => ({ kind: "text", value });
  const group = call("PlayerGroupSingle", { p: int(1) });
  const tick = event("TriggerAddEventTimePeriodic", { dur: fixed(0.5), timeType: preset("game") });
  const objectives = sites.map((site, index) => {
    const prefix = "FreightDispatch" + (index + 1);
    const point = call("Point", { x: fixed(site.position.x), y: fixed(site.position.y) });
    const terrace=terraces.find(t=>t.route===site.route);
    const signal=terrace ? call("Point",{x:fixed(terrace.console.x),y:fixed(terrace.console.y)}) : point;
    const present = (id: string, owner: number, radius: number, center=point) =>
      comparison(
        call("UnitGroupCount", {
          g: call("UnitGroup", {
            type: { kind: "gamelink", domain: "Unit", id },
            player: int(owner),
            reg: call("RegionCircle", { c: center, r: fixed(radius) }),
            unitFilter: preset("NoUnitFilter"),
            count: preset("anyamount"),
          }),
          type: preset("Alive"),
        }),
        "gt",
        int(0),
      );
    return {
      prefix,
      signal, terrace,
      present,
      name: site.route.replace(/([a-z])([A-Z])/g, "$1 $2"),
      objective: variable(prefix + "Objective"),
      done: variable(prefix + "Done"),
    };
  });
  const hostile = (from: number, to: number) =>
    action("PlayerSetAlliance", {
      inSourcePlayer: int(from),
      inTargetPlayer: int(to),
      inAllianceId: preset("Passive"),
      ally: preset("Off"),
    });
  const requests: GuiRequest[] = [
    {
      create: { identifier: "DispatchBriefing" },
      variables: objectives.flatMap(({ prefix }) => [
        { name: prefix + "Objective", type: "objective" as const },
        { name: prefix + "Done", type: "bool" as const, initial: bool(false) },
      ]),
      calls: [
        event("TriggerAddEventMapInit"),
        hostile(1, 2),
        hostile(2, 1),
        ...[1, 2].map((player) =>
          action("PlayerSetRace", { player: int(player), race: { kind: "gamelink", domain: "Race", id: "Terr" } }),
        ),
        ...[
          [1, 2],
          [2, 1],
        ].map(([player, color]) =>
          action("PlayerSetColorIndex", {
            player: int(player),
            color: { kind: "literal", type: "playercolor", value: color },
            changeUnits: preset("Change"),
          }),
        ),
        ...objectives.flatMap((s) => [
          action("ObjectiveCreate", {
            name: title("Intercept the " + s.name + " manifest"),
            description: title(
              s.terrace ? "Take the ramp and station a Marine at the signal tower above the line while the train passes." :
                "Bring a Marine to the marked crossing as the Dominion train passes. Protect your command center.",
            ),
            state: preset("Active"),
            primary: preset("primary"),
          }),
          action("SetVariable", { var: s.objective, val: call("ObjectiveLastCreated", {}) }),
          action("MinimapPing", {
            players: group,
            pos: s.signal,
            dur: fixed(24),
            color: call("Color", { r: fixed(90), g: fixed(85), b: fixed(30) }),
          }),
        ]),
      ],
    },
  ];
  for (const s of objectives)
    requests.push({
      create: { identifier: s.prefix + "Received" },
      calls: [
        tick,
        comparison(s.done, "eq", bool(false)),
        s.present("Marine", 1, s.terrace ? 2.8 : 7, s.signal),
        s.present("TarsonisEngine", 0, 6),
        action("SetVariable", { var: s.done, val: bool(true) }),
        action("ObjectiveSetState", { objective: s.objective, state: preset("Completed") }),
        action("UIDisplayMessage", {
          players: group,
          messageArea: preset("Warning"),
          message: title(s.name + " manifest intercepted."),
        }),
      ],
    });
  requests.push(
    {
      create: { identifier: "DispatchMissionComplete" },
      calls: [tick, ...objectives.map((s) => comparison(s.done, "eq", bool(true))), finish(1, true)],
    },
    {
      create: { identifier: "DispatchHeadquartersLost" },
      calls: [
        event("TriggerAddEventUnitDied", {
          u: { kind: "unit", objectId: headquarters },
        }),
        finish(1, false),
      ],
    },
  );
  return requests;
}

export type TempleAssaultBinding = {
  headquarters: Point2 & { id: number };
  temple: Point2;
  forts: (Point2 & { id: number; zone: string; rally: Point2; reserve: boolean })[];
  holdSeconds: number;
  waveSeconds: number;
  waveCount: number;
  approach?: { road: Point2; gate: Point2; reinforcements: Point2 };
  outposts?: (Point2 & { id: number })[];
  accessRelays?: { seconds: number; sites: { position: Point2; radius: number; pylon?: number }[] };
};

export function templeAssaultTriggers(mission: TempleAssaultBinding): GuiRequest[] {
  const { headquarters, temple, forts, holdSeconds, waveSeconds, waveCount, approach, outposts = [], accessRelays } = mission;
  const phase = variable("TemplePhase");
  const time = variable("TempleHoldTime");
  const waves = variable("TempleWaveCount");
  const primary = variable("TemplePrimary");
  const bonus = variable("TempleReserve");
  const outpostObjective = variable("TempleOutposts");
  const templeMarker = variable("TempleMarker");
  const access = variable("TempleAccessReady");
  const accessObjective = variable("TempleAccess");
  const relayMarker = (i: number) => "TempleRelayMarker" + (i + 1);
  const relayClock = (i: number) => "TempleRelayTime" + (i + 1);
  const outpostMarker = (i: number) => "TemplePostMarker" + (i + 1);
  const fortMarker = (i: number) => "TempleFortMarker" + (i + 1);
  const {
    unit, point, label, assign, increment, alive, periodic, step, active,
    players, message, mark, mapMarker, clearMarker, objective, complete,
  } = templeAssaultActions(phase);
  const condition = (when: GuiCall[], then: GuiCall[], otherwise: GuiCall[] = []): GuiCall => ({
    kind: "Action", function: "IfThenElse", args: {},
    children: [
      ...when.map(call => ({ role: "if" as const, call })),
      ...then.map(call => ({ role: "then" as const, call })),
      ...otherwise.map(call => ({ role: "else" as const, call })),
    ],
  });
  const hostile = (from: number, to: number) => action("PlayerSetAlliance", {
    inSourcePlayer: int(from), inTargetPlayer: int(to), inAllianceId: preset("Passive"), ally: preset("Off"),
  });
  const unitsNear = (position: Point2, radius: number, player: number, op: string, n: number) =>
    comparison(call("UnitGroupCount", {
    g: call("UnitGroup", {
      type: preset("any"), player: int(player), reg: call("RegionCircle", { c: point(position), r: fixed(radius) }),
      unitFilter: preset("NoUnitFilter"), count: preset("anyamount"),
    }),
    type: preset("Alive"),
  }), op, int(n));
  const required = forts.filter(fort => !fort.reserve);
  const reserve = forts.find(fort => fort.reserve);
  const attack = (p: Point2, queue = "replace") => action("UnitIssueOrder", {
    u: call("UnitLastCreated", {}), queue: preset(queue),
    ord: call("OrderTargetingPoint", {
      abilCmd: call("AbilityCommand", {
        ability: { kind: "gamelink", domain: "Abil", id: "attack" }, command: int(0),
      }),
      p: point(p),
    }),
  });
  const createUnit = (id: string, owner: number, at: Point2) => action("UnitCreate", {
    count: int(1), type: { kind: "gamelink", domain: "Unit", id }, flags: preset("Birth"),
    player: int(owner), pos: point(at), angle: fixed(0),
  });
  const holdName = label("Hold the temple lock", "Удерживайте храмовый шлюз");
  const score = () => action("ObjectiveSetName", {
    objective: primary,
    text: call("CombineText", {
      text1: label("Hold the lock: ", "Удержание шлюза: "),
      text2: call("CombineText", { text1: call("IntToText", { val: time }), text2: label(" / " + holdSeconds) }),
    }),
  });
  return [
    {
      create: { identifier: "TempleBriefing", folder: "MAIN" },
      variables: [
        { name: "TemplePhase", type: "int", initial: int(0) },
        { name: "TempleHoldTime", type: "int", initial: int(0) },
        { name: "TempleWaveCount", type: "int", initial: int(0) },
        { name: "TemplePrimary", type: "objective" },
        ...(reserve ? [{ name: "TempleReserve", type: "objective" as const }] : []),
        ...(accessRelays ? [
          { name: "TempleAccessReady", type: "bool" as const, initial: bool(false) },
          { name: "TempleAccess", type: "objective" as const },
          ...accessRelays.sites.flatMap((_, i) => [
            { name: relayMarker(i), type: "ping" as const },
            { name: relayClock(i), type: "int" as const, initial: int(0) },
          ]),
        ] : []),
        ...(approach ? [
          { name: "TempleMarker", type: "ping" as const },
          ...forts.map((_, i) => ({ name: fortMarker(i), type: "ping" as const })),
        ] : []),
        ...(outposts.length ? [
          { name: "TempleOutposts", type: "objective" as const },
          { name: "TempleOutpostsCleared", type: "bool" as const, initial: bool(false) },
          ...outposts.map((_, i) => ({ name: outpostMarker(i), type: "ping" as const })),
        ] : []),
      ],
      calls: [
        event("TriggerAddEventMapInit"),
        hostile(1, 2), hostile(2, 1),
        action("PlayerSetRace", { player: int(1), race: { kind: "gamelink", domain: "Race", id: "Terr" } }),
        action("PlayerSetRace", { player: int(2), race: { kind: "gamelink", domain: "Race", id: "Prot" } }),
        action("CameraPan", { player: int(1), p: point(headquarters), duration: fixed(0) }),
        action("PlayerModifyPropertyInt", {
          p: int(1), prop: preset("Minerals"), operation: preset("Add"), val: int(450),
        }),
        action("PlayerModifyPropertyInt", {
          p: int(1), prop: preset("Vespene"), operation: preset("Add"), val: int(225),
        }),
        ...objective(label("Break the Protoss defense", "Прорвите оборону протоссов"),
          label("Destroy the " + required.length + " marked Nexus structures. Protect your command center.",
            "Уничтожьте отмеченные Нексусы (" + required.length + ") и защитите командный центр."), "primary", primary),
        ...(accessRelays ? [
          ...objective(label("Restore sluice control", "Восстановите управление шлюзом"),
            label("Hold either marked relay for " + accessRelays.seconds +
              " seconds. Reach the ruined refuge by the western trail or disable the pylon at the guarded post.",
              "Удерживайте любую из двух отмеченных станций " + accessRelays.seconds +
              " секунд. К руинам ведёт западная тропа. На охраняемом форпосте сначала уничтожьте пилон."),
            "primary", accessObjective),
          ...accessRelays.sites.flatMap((site, i) => mapMarker(site.position,
            site.pylon ? label("Guarded crossing relay", "Станция у охраняемого форпоста") :
              label("Refuge relay", "Станция в нейтральных руинах"),
            variable(relayMarker(i)), 36, 88, 100)),
        ] : []),
        ...(reserve ? objective(label("Cut off Protoss reserves", "Отрежьте резервы протоссов"),
          label("Destroy the reserve Nexus to stop its raids.",
            "Уничтожьте резервный Нексус, чтобы остановить налёты из его гарнизона."), "secondary", bonus) : []),
        ...(outposts.length ? objective(label("Disable the road outposts", "Обесточьте дорожные форпосты"),
          label("Destroy the marked outpost pylons to call in four reinforcements.",
            "Уничтожьте отмеченные пилоны форпостов, чтобы вызвать четырёх бойцов подкрепления."),
          "secondary", outpostObjective) : []),
        ...(approach ? forts.flatMap((fort, i) => mapMarker(fort,
          fort.reserve ? label("Reserve Nexus", "Резервный Нексус") : label("Target Nexus", "Цель: Нексус"),
          variable(fortMarker(i)), 98, fort.reserve ? 64 : 32, 22)) : required.map(mark)),
        ...outposts.flatMap((post, i) =>
          mapMarker(post, label("Outpost pylon", "Пилон форпоста"), variable(outpostMarker(i)), 96, 68, 23)),
        message("Build up your expedition, then attack the Protoss forts guarding the lock."),
      ],
    },
    ...(accessRelays?.sites.map((site, i): GuiRequest => {
      const progress = variable(relayClock(i));
      return {
        create: { identifier: "TempleAccessRelay" + (i + 1), folder: "OBJECTIVES" },
        calls: [
          periodic(1), step(0), comparison(access, "eq", bool(false)),
          condition([
            ...(site.pylon ? [alive(site.pylon, false)] : []),
            unitsNear(site.position, site.radius, 1, "gt", 0),
            unitsNear(site.position, site.radius, 2, "eq", 0),
          ], [
            increment(progress),
            condition([comparison(progress, "gt", int(accessRelays.seconds))], [
              assign(access, bool(true)), complete(accessObjective),
              ...accessRelays.sites.map((_, j) => clearMarker(variable(relayMarker(j)))),
              action("UIDisplayMessage", {
                players, messageArea: preset("Warning"),
                message: label("Sluice controls restored. Clear the remaining marked Nexus structures.",
                  "Управление шлюзом восстановлено. Уничтожьте оставшиеся отмеченные Нексусы."),
              }),
            ]),
          ], [assign(progress, int(0))]),
        ],
      };
    }) ?? []),
    {
      create: { identifier: "TempleFortsCleared", folder: "OBJECTIVES" },
      calls: [
        periodic(1), step(0), ...required.map(fort => alive(fort.id, false)),
        ...(accessRelays ? [comparison(access, "eq", bool(true))] : []),
        complete(primary),
        ...objective(holdName, label(
          "Keep at least two Terran units at the lock without Protoss units for " + holdSeconds +
            " seconds. The hold restarts if the lock is contested.",
          "Удерживайте шлюз " + holdSeconds +
            " секунд двумя бойцами или больше. Появление протоссов сбрасывает прогресс."), "primary", primary),
        assign(phase, int(1)),
        ...(approach ? mapMarker(temple, holdName, templeMarker, 32, 92, 94) : [mark(temple)]),
        message("The temple approach is open. Hold the lock against any remaining Protoss."),
      ],
    },
    {
      create: { identifier: "TempleHold", folder: "OBJECTIVES" },
      calls: [
        periodic(1), step(1),
        condition([unitsNear(temple, 5.5, 1, "gt", 1), unitsNear(temple, 5.5, 2, "eq", 0)], [
          increment(time),
          condition([comparison(time, "gt", int(holdSeconds))],
            [assign(phase, int(2)), complete(primary), ...(approach ? [clearMarker(templeMarker)] : []), finish(1, true)], [score()]),
        ], [condition([comparison(time, "gt", int(0))], [
          assign(time, int(0)), score(),
          message("Temple control interrupted. Clear the court and regroup."),
        ])]),
      ],
    },
    ...(reserve ? [{
      create: { identifier: "TempleReserveEliminated", folder: "OBJECTIVES" },
      calls: [
        event("TriggerAddEventUnitDied", { u: unit(reserve.id) }), active, complete(bonus),
        message("Protoss reserves disabled."),
      ],
    }] : []),
    ...(approach ? forts.map((fort, i) => ({
      create: { identifier: "TempleFortMarkerCleared" + (i + 1), folder: "OBJECTIVES" },
      calls: [event("TriggerAddEventUnitDied", { u: unit(fort.id) }), clearMarker(variable(fortMarker(i)))],
    })) : []),
    ...outposts.map((post, i) => ({
      create: { identifier: "TempleOutpostCleared" + (i + 1), folder: "OBJECTIVES" },
      calls: [event("TriggerAddEventUnitDied", { u: unit(post.id) }), clearMarker(variable(outpostMarker(i)))],
    })),
    ...(outposts.length && approach ? [{
      create: { identifier: "TempleOutpostReinforcements", folder: "OBJECTIVES" },
      calls: [
        periodic(1), active, comparison(variable("TempleOutpostsCleared"), "eq", bool(false)),
        ...outposts.map(post => alive(post.id, false)),
        assign(variable("TempleOutpostsCleared"), bool(true)), complete(outpostObjective),
        ...["Marauder", "Marauder", "Marine", "Marine"].map(id => createUnit(id, 1, approach.reinforcements)),
        message("The road outposts are down. Reinforcements have reached your base."),
      ],
    }] : []),
    {
      create: { identifier: "TempleRaids", folder: "GAMEPLAY" },
      calls: [
        periodic(waveSeconds), active, comparison(waves, "lt", int(waveCount)), increment(waves),
        ...forts.map(fort => condition([alive(fort.id, true)],
          (fort.reserve ? ["Zealot", "Stalker", "Stalker"] : ["Zealot", "Stalker"]).flatMap(id => [
            createUnit(id, 2, fort.rally),
            condition([step(0)], [attack(headquarters)], approach
              ? [attack(approach.road), attack(approach.gate, "end"), attack(temple, "end")]
              : [attack(temple)]),
          ]))),
      ],
    },
    {
      create: { identifier: "TempleHeadquartersLost", folder: "OBJECTIVES" },
      calls: [
        event("TriggerAddEventUnitDied", { u: unit(headquarters.id) }), active,
        assign(phase, int(2)), finish(1, false),
      ],
    },
  ];
}

function arcadeControl(units: number[], goal: Point2): GuiRequest[] {
  if (units.length !== 2) throw Error("WORLD_ARCADE_REQUIRES_TWO_SCOUTS");
  const label = (value: string): GuiValue => ({ kind: "text", value });
  const tick = event("TriggerAddEventTimePeriodic", { dur: fixed(1), timeType: preset("game") });
  const ended = variable("WorldControlOver");
  const active = comparison(ended, "eq", bool(false));
  const assign = (varRef: GuiValue, val: GuiValue) => action("SetVariable", { var: varRef, val });
  const increment = (v: GuiValue) =>
    assign(v, call("ArithmeticInt", { val1: v, op: preset("plus"), val2: int(1) }));
  const scoutName = (player: number) => "WorldControlScout" + player;
  const entryName = (player: number) => "WorldControlEntry" + player;
  const count = (player: number) => call("UnitGroupCount", {
    g: call("UnitGroup", {
      type: preset("any"), player: int(player), unitFilter: preset("NoUnitFilter"), count: preset("anyamount"),
      reg: call("RegionCircle", {
        c: call("Point", { x: fixed(goal.x), y: fixed(goal.y) }), r: fixed(5),
      }),
    }),
    type: preset("Alive"),
  });
  return [{
    create: { identifier: "WorldControlSetup", folder: "MAIN" },
    variables: [
      { name: "WorldControlOver", type: "bool", initial: bool(false) },
      ...units.flatMap((_, index) => [
        { name: scoutName(index + 1), type: "unit" as const },
        { name: entryName(index + 1), type: "point" as const },
      ]),
    ],
    calls: [
      event("TriggerAddEventMapInit"),
      ...units.flatMap((objectId, index) => {
        const scout = variable(scoutName(index + 1));
        return [
          assign(scout, { kind: "unit", objectId }),
          assign(variable(entryName(index + 1)), call("UnitGetPosition", { u: scout })),
        ];
      }),
      action("ObjectiveCreate", {
        name: label("Control the relay"), description: label(
          "Hold the relay uncontested for a total of 30 seconds. Lost scouts return after five seconds.",
        ),
        state: preset("Active"), primary: preset("primary"),
      }),
    ],
  }, ...units.flatMap((_, index): GuiRequest[] => {
    const player = index + 1;
    const opponent = 2 - index;
    const scoreName = "WorldControlScore" + player;
    const respawnName = "WorldControlRespawn" + player;
    const score = variable(scoreName);
    const wait = variable(respawnName);
    const scout = variable(scoutName(player));
    return [{
      create: { identifier: "WorldControl" + player, folder: "OBJECTIVES" },
      variables: [{ name: scoreName, type: "int", initial: int(0) }],
      calls: [
        tick, active, comparison(count(player), "gt", int(0)), comparison(count(opponent), "eq", int(0)),
        increment(score),
        {
          kind: "Action", function: "IfThenElse", args: {},
          children: [
            { role: "if", call: comparison(score, "gt", int(29)) },
            { role: "then", call: assign(ended, bool(true)) },
            { role: "then", call: finish(player, true) },
            { role: "then", call: finish(opponent, false) },
          ],
        },
      ],
    }, {
      create: { identifier: "WorldScoutRespawn" + player, folder: "GAMEPLAY" },
      variables: [{ name: respawnName, type: "int", initial: int(0) }],
      calls: [
        tick, active, comparison(call("UnitIsAlive", { u: scout }), "eq", bool(false)), increment(wait),
        {
          kind: "Action", function: "IfThenElse", args: {},
          children: [
            { role: "if", call: comparison(wait, "gt", int(4)) },
            { role: "then", call: action("UnitCreate", {
              count: int(1), type: { kind: "gamelink", domain: "Unit", id: "Marine" },
              flags: preset("Birth"), player: int(player), pos: variable(entryName(player)), angle: fixed(0),
            }) },
            { role: "then", call: assign(scout, call("UnitLastCreated", {})) },
            { role: "then", call: assign(wait, int(0)) },
          ],
        },
      ],
    }];
  })];
}

export function worldTriggers(
  mode: WorldSpec["mode"],
  units: number[],
  goal?: Point2,
): GuiRequest[] {
  if (mode === "ladder")
    return [
      {
        create: { identifier: "WorldMeleeInitialization" },
        calls: [
          event("TriggerAddEventMapInit"),
          ...["MeleeInitResources", "MeleeInitUnits", "MeleeInitAI", "MeleeInitOptions"].map((n) =>
            action(n),
          ),
        ],
      },
    ];
  if (!goal || !units.length) throw Error("WORLD_GAMEPLAY_BINDINGS");
  if (mode === "arcade") return arcadeControl(units, goal);
  const point = call("Point", { x: fixed(goal.x), y: fixed(goal.y) });
  return units.map((id, index) => ({
    create: { identifier: "WorldReachObjective" },
    calls: [
      event("TriggerAddEventTimePeriodic", { dur: fixed(1), timeType: preset("game") }),
      comparison(call("DistanceBetweenPoints", {
        p1: call("UnitGetPosition", { u: { kind: "unit", objectId: id } }),
        p2: point,
      }), "lt", fixed(5)),
      finish(index + 1, true),
    ],
  }));
}

function templeAssaultActions(phase: GuiValue) {
  const unit = (objectId: number): GuiValue => ({ kind: "unit", objectId });
  const point = ({ x, y }: Point2) => call("Point", { x: fixed(x), y: fixed(y) });
  const label = (value: string, russian?: string): GuiValue =>
    ({ kind: "text", value, ...(russian ? { translations: { ruRU: russian } } : {}) });
  const assign = (v: GuiValue, val: GuiValue) => action("SetVariable", { var: v, val });
  const increment = (v: GuiValue) => assign(v, call("ArithmeticInt", {
    val1: v, op: preset("plus"), val2: int(1),
  }));
  const alive = (id: number, expected: boolean) =>
    comparison(call("UnitIsAlive", { u: unit(id) }), "eq", bool(expected));
  const periodic = (seconds: number) =>
    event("TriggerAddEventTimePeriodic", { dur: fixed(seconds), timeType: preset("game") });
  const step = (index: number) => comparison(phase, "eq", int(index));
  const active = comparison(phase, "lt", int(2));
  const players = call("PlayerGroupSingle", { p: int(1) });
  const message = (s: string) => action("UIDisplayMessage", {
    players, messageArea: preset("Warning"), message: label(s),
  });
  const mark = (p: Point2) => action("MinimapPing", {
    players, pos: point(p), dur: fixed(10),
    color: call("Color", { r: fixed(85), g: fixed(88), b: fixed(42) }),
  });
  const mapMarker = (p: Point2, name: GuiValue, v: GuiValue, red: number, green: number, blue: number) => [
    action("PingCreate", {
      players, model: { kind: "gamelink", domain: "Model", id: "PingObjective" }, position: point(p),
      color: call("Color", { r: fixed(red), g: fixed(green), b: fixed(blue) }), duration: fixed(7200),
    }),
    assign(v, call("PingLastCreated", {})),
    action("PingSetTooltip", { ping: v, tooltip: name }),
    action("PingSetUsePlayerVision", { ping: v, usePlayerVision: bool(false) }),
  ];
  const clearMarker = (ping: GuiValue) => action("PingDestroy", { ping });
  const objective = (name: GuiValue, description: GuiValue, priority: string, v: GuiValue) => [
    action("ObjectiveCreate", {
      name, description,
      state: preset("Active"), primary: preset(priority),
    }),
    assign(v, call("ObjectiveLastCreated", {})),
  ];
  const complete = (objective: GuiValue) =>
    action("ObjectiveSetState", { objective, state: preset("Completed") });
  return {
    unit, point, label, assign, increment, alive, periodic, step, active,
    players, message, mark, mapMarker, clearMarker, objective, complete,
  };
}
