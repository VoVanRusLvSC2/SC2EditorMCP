import * as z from "zod/v4";
import type { GuiCall, GuiRequest, GuiValue } from "../authoring.js";
import {
  action,
  call,
  condition,
  event,
  integer,
  preset,
  real,
  text,
  variable,
  boolean,
} from "../builder.js";

const ident = z
  .string()
  .regex(/^[A-Za-z_][A-Za-z0-9_]*$/)
  .max(96);
const objectId = z.number().int().positive().max(0x7fffffff);
const player = z.number().int().min(1).max(15);
export const bossTick = 0.25;
export const bossSchema = z
  .object({
    prefix: ident.max(24).default("Arena"),
    bossObjectId: objectId,
    heroObjectId: objectId,
    spawnPointId: objectId,
    player: player.default(1),
    enemy: player.default(2),
    ability: ident,
    reinforcement: ident,
    title: z.string().trim().min(1).max(96),
    titleRu: z.string().trim().min(1).max(96).optional(),
    portrait: z
      .string()
      .regex(/^[A-Za-z0-9_\\/ -]+\.(dds|tga)$/i)
      .max(220),
    barId: z.number().int().min(1).max(3).default(1),
    engageRadius: z.number().min(1).max(128).default(12),
    castRadius: z.number().min(1).max(64).default(5),
    first: z.number().int().min(2).max(99).default(60),
    second: z.number().int().min(1).max(98).default(30),
  })
  .strict()
  .refine(
    (a) =>
      a.player !== a.enemy &&
      a.first > a.second &&
      a.engageRadius >= a.castRadius &&
      new Set([a.heroObjectId, a.bossObjectId, a.spawnPointId]).size === 3,
    "Use distinct objects and players, descending thresholds and cast radius within engagement radius",
  );
const branch = (test: GuiCall, yes: GuiCall[], no: GuiCall[] = []): GuiCall => ({
  kind: "Action",
  function: "IfThenElse",
  args: {},
  children: [
    { role: "if", call: test },
    ...yes.map((call) => ({ role: "then", call })),
    ...no.map((call) => ({ role: "else", call })),
  ],
});
const cmp = (val1: GuiValue, op: string, val2: GuiValue) =>
  condition("Comparison", { val1, op: preset(op), val2 });
const link = (domain: string, id: string): GuiValue => ({ kind: "gamelink", domain, id });

// The map keeps its existing victory/defeat triggers. The encounter owns only its bar and two summons.
export function bossRecipe(input: z.input<typeof bossSchema>): GuiRequest[] {
  const a = bossSchema.parse(input);
  const boss: GuiValue = { kind: "unit", objectId: a.bossObjectId };
  const target: GuiValue = { kind: "unit", objectId: a.heroObjectId };
  const pos: GuiValue = { kind: "point", objectId: a.spawnPointId };
  const none: GuiValue = { kind: "literal", type: "unit", value: null };
  const bar = integer(a.barId),
    v = (name: string) => variable(a.prefix + name);
  const set = (name: string, val: GuiValue) => action("SetVariable", { var: v(name), val });
  const phase = v("Phase"),
    change = (n: number) => set("Phase", integer(n));
  const alive = (u: GuiValue) => cmp(call("UnitIsAlive", { u }), "eq", boolean(true));
  const life = (property: string) =>
    call("UnitGetPropertyFixed", { u: boss, prop: preset(property), current: preset("Current") });
  const distance = call("DistanceBetweenPoints", {
    p1: call("UnitGetPosition", { u: boss }),
    p2: call("UnitGetPosition", { u: target }),
  });
  const command = (ability: string) =>
    call("AbilityCommand", { ability: link("Abil", ability), command: integer(0) });
  const issue = (u: GuiValue, ord: GuiValue) =>
    action("UnitIssueOrder", { u, ord, queue: preset("replace") });
  const attack = (u: GuiValue) =>
    issue(u, call("OrderTargetingUnit", { abilCmd: command("attack"), u: target }));
  const guards = ["GuardA", "GuardB"];
  const summon = (guard: string) => [
    action("UnitCreate", {
      count: integer(1),
      type: link("Unit", a.reinforcement),
      flags: preset("Birth"),
      player: integer(a.enemy),
      pos,
      angle: real(0),
    }),
    set(guard, call("UnitLastCreated")),
    branch(cmp(v(guard), "ne", none), [attack(v(guard))]),
  ];
  const cleanup = [
    branch(cmp(phase, "gt", integer(0)), [
      change(0),
      action("ShowHideBossBar", { showHide: preset("hide"), bossBarID: bar }),
      ...guards.map((g) =>
        branch(cmp(v(g), "ne", none), [
          branch(alive(v(g)), [action("UnitRemove", { u: v(g) })]),
          set(g, none),
        ]),
      ),
    ]),
  ];
  const start = [
    change(1),
    action("DisplayBossBar", {
      bossBarID: bar,
      portrait: { kind: "literal", type: "filepath", value: a.portrait },
      title: text(a.title, a.titleRu),
      max: call("FixedToInt", { val: life("Life_Max") }),
      players: call("PlayerGroupSingle", { p: integer(a.player) }),
    }),
    action("SetBossBarBoss", { bossBarID: bar, boss, refresh: preset("do") }),
    attack(boss),
  ];
  const cooldown = call("UnitAbilityGetCooldown", {
    inUnit: boss,
    inAbil: link("Abil", a.ability),
    inCooldown: { kind: "literal", type: "cooldown", value: a.ability },
  });
  const fight = [
    // Consecutive checks allow both transitions on a single nonlethal hit.
    branch(cmp(phase, "eq", integer(1)), [
      branch(cmp(life("LifePercent"), "lte", real(a.first)), [change(2), ...summon(guards[0])]),
    ]),
    branch(cmp(phase, "eq", integer(2)), [
      branch(cmp(life("LifePercent"), "lte", real(a.second)), [change(3), ...summon(guards[1])]),
    ]),
    branch(
      cmp(distance, "lte", real(a.castRadius)),
      [
        branch(cmp(cooldown, "lte", real(0)), [
          issue(boss, call("Order", { abilCmd: command(a.ability) })),
        ]),
      ],
      [branch(cmp(call("UnitOrderCount", { unit: boss }), "eq", integer(0)), [attack(boss)])],
    ),
  ];
  return [
    {
      create: {
        identifier: a.prefix + "Encounter",
        folder: "GAMEPLAY/" + a.prefix.toUpperCase(),
        genre: "arena",
      },
      variables: [
        { name: a.prefix + "Phase", type: "int", initial: integer(0) },
        ...guards.map((g) => ({ name: a.prefix + g, type: "unit" as const })),
      ],
      calls: [
        event("TriggerAddEventTimePeriodic", { dur: real(bossTick), timeType: preset("game") }),
        branch(
          alive(boss),
          [
            branch(
              alive(target),
              [
                branch(
                  cmp(phase, "eq", integer(0)),
                  [branch(cmp(distance, "lte", real(a.engageRadius)), start)],
                  fight,
                ),
              ],
              cleanup,
            ),
          ],
          [
            ...cleanup,
            action("TriggerEnable", { t: call("TriggerGetCurrent"), state: preset("Off") }),
          ],
        ),
      ],
    },
  ];
}
