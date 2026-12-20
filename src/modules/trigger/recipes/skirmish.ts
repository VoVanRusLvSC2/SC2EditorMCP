import { triggerPlanSchema } from "../schemas.js";
import { readFileSync } from "node:fs";
import { projectPath } from "../../../app/paths.js";
import type { GuiRequest } from "../authoring.js";
export interface SkirmishOptions {
  prefix?: string;
  heroObjectId: number;
  bossObjectId: number;
  baseObjectId: number;
  player: number;
  enemy: number;
  waveSeconds: number;
  spawn: { x: number; y: number };
  target: { x: number; y: number };
  heroSpawn: { x: number; y: number };
  dropAbility: string;
  uiTemplate: string;
}
export function skirmishRecipe(a: SkirmishOptions): GuiRequest[] {
  const requests = triggerPlanSchema
      .array()
      .parse(
        JSON.parse(readFileSync(projectPath("generated/trigger-skirmish-recipe.json"), "utf8")),
      ),
    prefix = a.prefix ?? "Demo";
  const declared = requests[0],
    globals = new Set(declared.variables?.map((v) => v.name)),
    records = new Set(declared.structures?.map((v) => v.name)),
    presets = new Set(declared.presets?.map((v) => v.name));
  const visit = (v: any) => {
    if (!v || typeof v !== "object") return;
    if (Array.isArray(v)) {
      v.forEach(visit);
      return;
    }
    if (v.kind === "unit")
      v.objectId =
        v.objectId === 300
          ? a.heroObjectId
          : v.objectId === 400
            ? a.bossObjectId
            : v.objectId === 100
              ? a.baseObjectId
              : v.objectId;
    if (v.kind === "gamelink" && v.domain === "Abil" && v.id === "VasyaDropPod")
      v.id = a.dropAbility;
    if (v.kind === "variable" && globals.has(v.name)) v.name = prefix + v.name;
    if (v.kind === "preset" && v.preset && presets.has(v.preset)) v.preset = prefix + v.preset;
    if (v.typeElement?.name && (records.has(v.typeElement.name) || presets.has(v.typeElement.name)))
      v.typeElement.name = prefix + v.typeElement.name;
    if (typeof v.function === "string" && v.function.startsWith("custom:"))
      v.function = "custom:" + prefix + v.function.slice(7);
    if (v.function === "TimerStart" && v.args?.dur) v.args.dur.value = a.waveSeconds;
    if (v.function === "UnitCreate") v.args.player.value = a.enemy;
    if (
      v.function === "PlayerGroupSingle" ||
      v.function === "PlayerModifyPropertyInt" ||
      v.function === "GameOver"
    ) {
      const field = v.args?.p ?? v.args?.player;
      if (field?.value === 1) field.value = a.player;
    }
    if (v.type === "layoutframe") v.value = a.uiTemplate;
    for (const x of Object.values(v)) visit(x);
  };
  for (const request of requests) visit(request);
  for (const v of declared.variables ?? []) v.name = prefix + v.name;
  for (const v of declared.functions ?? []) v.name = prefix + v.name;
  for (const v of declared.structures ?? []) v.name = prefix + v.name;
  for (const v of declared.presets ?? []) v.name = prefix + v.name;
  for (const request of requests) {
    if (request.create) request.create.identifier = prefix + request.create.identifier;
    for (const call of request.calls) {
      if (call.function === "SetVariable") {
        const target = call.args.var as any,
          index = target.indices?.[0]?.value;
        if (target.name === prefix + "SpawnPoints" && index !== undefined) {
          const p = [a.spawn, a.target, a.heroSpawn][index];
          (call.args.val as any).args = {
            x: { kind: "literal", type: "fixed", value: p.x },
            y: { kind: "literal", type: "fixed", value: p.y },
          };
        }
      }
    }
  }
  return requests;
}
