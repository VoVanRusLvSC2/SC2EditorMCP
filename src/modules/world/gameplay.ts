import type { GuiRequest, GuiCall, GuiValue } from "../trigger/authoring.js";
import type { WorldSpec } from "./plan.js";
import type { Point2 } from "../terrain/types.js";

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
  conditions?: GuiCall[];
  onComplete?: GuiCall[];
};

export function stageTriggers(id: number, stages: StageBinding[]): GuiRequest[] {
  if (!id || !stages.length) throw Error("WORLD_GAMEPLAY_BINDINGS");
  const phase = "WorldStageIndex",
    elapsed = "WorldStageTime",
    objective = "WorldStageObjective";
  const assign = (name: string, val: GuiValue) =>
    action("SetVariable", { var: variable(name), val });
  const title = (value: string): GuiValue => ({ kind: "text", value });
  const tick = event("TriggerAddEventTimePeriodic", { dur: fixed(1), timeType: preset("game") });
  const requests: GuiRequest[] = [
    {
      create: { identifier: "WorldStageSetup" },
      variables: [
        { name: phase, type: "int", initial: int(0) },
        { name: elapsed, type: "int", initial: int(0) },
        { name: objective, type: "objective" },
      ],
      calls: [
        event("TriggerAddEventMapInit"),
        action("ObjectiveCreate", {
          name: title(stages[0].title),
          description: title(""),
          state: preset("Active"),
          primary: preset("primary"),
        }),
        assign(objective, call("ObjectiveLastCreated", {})),
      ],
    },
  ];
  // One timer per mission. Evaluate in reverse order so a tick can advance only once.
  const steps: GuiCall[] = stages.map((stage, index) => {
    const distance = call("DistanceBetweenPoints", {
      p1: call("UnitGetPosition", { u: { kind: "unit", objectId: id } }),
      p2: call("Point", { x: fixed(stage.point.x), y: fixed(stage.point.y) }),
    });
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
        ...(stage.conditions ?? []).map((call) => ({ role: "if", call })),
        {
          role: "then",
          call: assign(
            elapsed,
            call("ArithmeticInt", { val1: variable(elapsed), op: preset("plus"), val2: int(1) }),
          ),
        },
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
        { role: "then", call: inside },
      ],
    };
  });
  requests.push(
    { create: { identifier: "WorldStageTick" }, calls: [tick, ...steps.reverse()] },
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

export function rescueMission(player: number, point: Point2, squad: number[]): GuiRequest[] {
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
          description: text("Reach the stranded survey team beyond the eastern approach."),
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
  const point = call("Point", { x: fixed(goal.x), y: fixed(goal.y) });
  const tick = event("TriggerAddEventTimePeriodic", { dur: fixed(1), timeType: preset("game") });
  const distance = (id: number) =>
    call("DistanceBetweenPoints", {
      p1: call("UnitGetPosition", { u: { kind: "unit", objectId: id } }),
      p2: point,
    });
  return units.map((id, i) => {
    const player = i + 1,
      opponent = units[1 - i],
      score = "WorldControlScore" + player;
    const calls: GuiCall[] = [tick, comparison(distance(id), "lt", fixed(5))];
    if (mode === "mission") {
      calls.push(finish(player, true));
      return { create: { identifier: "WorldReachObjective" }, calls };
    }
    calls.push(
      comparison(distance(opponent), "gt", fixed(5)),
      action("SetVariable", {
        var: variable(score),
        val: call("ArithmeticInt", { val1: variable(score), op: preset("plus"), val2: int(1) }),
      }),
      {
        kind: "Action",
        function: "IfThenElse",
        args: {},
        children: [
          { role: "if", call: comparison(variable(score), "gt", int(29)) },
          { role: "then", call: finish(player, true) },
          { role: "then", call: finish(2 - i, false) },
        ],
      },
    );
    return {
      create: { identifier: "WorldControl" + player },
      variables: [{ name: score, type: "int", initial: int(0) }],
      calls,
    };
  });
}
