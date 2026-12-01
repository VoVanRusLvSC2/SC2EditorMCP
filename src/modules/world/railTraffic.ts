import type { GuiCall, GuiRequest, GuiValue } from "../trigger/authoring.js";
import type { Point2 } from "../terrain/types.js";
import { interchangeActor } from "./railInterchanges.js";
import type { RailRoute } from "./railways.js";

const tickSeconds = .125;
const stepsPerSegment = 4;
const spacing = 1.8;
const cars = ["TarsonisEngine", "FreightCar", "Caboose"];
const carDelay = 8;
const history = "RailTimetable";
const railPoints = "RailWaypoints";
const railCars = "RailVehicles";

const int = (value: number): GuiValue => ({ kind: "literal", type: "int", value });
const fixed = (value: number): GuiValue => ({ kind: "literal", type: "fixed", value });
const bool = (value: boolean): GuiValue => ({ kind: "literal", type: "bool", value });
const preset = (name: string): GuiValue => ({ kind: "preset", name });
const parameter = (name: string): GuiValue => ({ kind: "parameter", name });
const variable = (name: string, ...indices: GuiValue[]): GuiValue => ({ kind: "variable", name, indices });
const expression = (name: string, args: Record<string, GuiValue>): GuiValue =>
  ({ kind: "call", function: name, args });
const action = (name: string, args: Record<string, GuiValue> = {}): GuiCall =>
  ({ kind: "Action", function: name, args });
const set = (target: GuiValue, val: GuiValue) => action("SetVariable", { var: target, val });
const compare = (val1: GuiValue, op: string, val2: GuiValue): GuiCall =>
  ({ kind: "Condition", function: "Comparison", args: { val1, op: preset(op), val2 } });
const branch = (when: GuiCall[], then: GuiCall[]): GuiCall => ({
  kind: "Action", function: "IfThenElse", args: {}, children: [
    ...when.map(call => ({ role: "if" as const, call })),
    ...then.map(call => ({ role: "then" as const, call })),
  ],
});
const arithmetic = (type: "int" | "fixed", val1: GuiValue, op: string, val2: GuiValue) =>
  expression(type === "int" ? "ArithmeticInt" : "ArithmeticReal", { val1, op: preset(op), val2 });
const point = (p: Point2) => expression("Point", { x: fixed(p.x), y: fixed(p.y) });

/** Distance-uniform points on the same centerline used to grade and place hard tiles. */
export function railTravelPoints(rail: RailRoute): Point2[] {
  const count = Math.ceil(rail.length / spacing);
  const cumulative = [0];
  for (const { from, to } of rail.segments)
    cumulative.push(cumulative.at(-1)! + Math.hypot(to.x - from.x, to.y - from.y));
  let i = 0;
  return Array.from({ length: count + 1 }, (_, step) => {
    const wanted = step / count * rail.length;
    while (i + 1 < rail.segments.length && cumulative[i + 1] < wanted) i++;
    const { from, to } = rail.segments[i];
    const share = (wanted - cumulative[i]) / (cumulative[i + 1] - cumulative[i]);
    return { x: from.x + share * (to.x - from.x), y: from.y + share * (to.y - from.y) };
  });
}

export function railTrafficTriggers(routes: RailRoute[], openInterchanges = false): GuiRequest[] {
  const points = routes.map(railTravelPoints);
  const init: GuiCall[] = points.flatMap((route, row) => route.map((p, index) =>
    set(variable(railPoints, int(row), int(index)), point(p))));
  const loads = [];
  for (let i = 0; i < init.length; i += 90)
    loads.push({ name: "LoadRailCoordinates" + (i / 90), kind: "Action" as const,
      calls: init.slice(i, i + 90) });
  const row = parameter("line"), vehicle = parameter("vehicle"), time = parameter("tick"),
    end = parameter("end"), kind = parameter("kind");
  const unit = variable(railCars, row, vehicle);
  const first = variable(railPoints, row, int(0));
  const second = variable(railPoints, row, int(1));
  const index = variable("segment");
  const from = variable(railPoints, row, index);
  const to = variable(railPoints, row, arithmetic("int", index, "plus", int(1)));
  const angle = (p1: GuiValue, p2: GuiValue) => expression("AngleBetweenPoints", { p1, p2 });
  const fraction = arithmetic("fixed", expression("IntToFixed", {
    val: expression("ModI", { x: time, y: int(stepsPerSegment) }),
  }), "mult", fixed(1 / stepsPerSegment));
  const destination = expression("PointWithOffsetPolar", {
    p: from,
    dist: arithmetic("fixed", expression("DistanceBetweenPoints", { p1: from, p2: to }), "mult", fraction),
    angle: angle(from, to),
  });
  const alive = compare(expression("UnitIsAlive", { u: unit }), "eq", bool(true));
  const clock = variable(history);
  const tickCalls = points.flatMap((p, i) => {
    const last = (p.length - 1) * stepsPerSegment;
    const startDelay = 12 + i * 14;
    const ticker = expression("ModI", {
      x: arithmetic("int", clock, "minus", int(startDelay)),
      y: int(last + (cars.length - 1) * carDelay + 72),
    });
    return [branch([compare(clock, "gte", int(startDelay))], cars.map((id, j) =>
      action("custom:AdvanceRailVehicle", {
        line: int(i), vehicle: int(j), tick: arithmetic("int", ticker, "minus", int(j * carDelay)),
        end: int(last), kind: { kind: "gamelink", domain: "Unit", id },
      })))];
  });
  return [
    {
      create: { identifier: "RailTimetableInit" },
      variables: [
        { name: history, type: "int", initial: int(0) },
        { name: railPoints, type: "point", arraySizes: [routes.length - 1, Math.max(...points.map(p => p.length)) - 1] },
        { name: railCars, type: "unit", arraySizes: [routes.length - 1, cars.length - 1] },
      ],
      functions: [
        ...loads,
        {
          name: "AdvanceRailVehicle", kind: "Action",
          parameters: [
            { name: "line", type: "int" },
            { name: "vehicle", type: "int" },
            { name: "tick", type: "int" },
            { name: "end", type: "int" },
            { name: "kind", type: "gamelink", gameType: "Unit" },
          ],
          variables: [{ name: "segment", type: "int", scope: "local" }],
          calls: [
            branch([compare(time, "eq", int(0))], [
              action("UnitCreate", { count: int(1), type: kind, flags: preset("Birth"),
                player: int(0), pos: first, angle: angle(first, second) }),
              set(unit, expression("UnitLastCreated", {})),
              action("ShareVisionofUnit", { unit, shareUnshare: preset("Share"), player: int(1) }),
            ]),
            branch([compare(time, "gt", int(0)), compare(time, "lt", end), alive], [
              set(index, arithmetic("int", time, "div", int(stepsPerSegment))),
              action("UnitSetFacing", { u: unit, angle: angle(from, to), dur: fixed(tickSeconds) }),
              action("UnitSetPosition", { u: unit, p: destination, blend: preset("enable") }),
            ]),
            branch([compare(time, "eq", end), alive], [action("UnitRemove", { u: unit })]),
          ],
        },
      ],
      calls: [{ kind: "Event", function: "TriggerAddEventMapInit", args: {} },
        ...loads.map(load => action("custom:" + load.name)),
        ...(openInterchanges ? [action("PlayAnimationOnDoodadsInRegion", {
          target: expression("RegionEntireMap", {}),
          doodadType: { kind: "gamelink", domain: "Actor", id: interchangeActor },
          identifier: preset("Default"),
          animation: { kind: "literal", type: "modelanim", value: "Stand Unpowered" },
          flags: preset("PlayForever"), blendTime: preset("DefaultTime"),
        })] : [])],
    },
    {
      create: { identifier: "RailTimetableTick" },
      calls: [
        { kind: "Event", function: "TriggerAddEventTimePeriodic",
          args: { dur: fixed(tickSeconds), timeType: preset("game") } },
        set(clock, arithmetic("int", clock, "plus", int(1))),
        ...tickCalls,
      ],
    },
  ];
}
