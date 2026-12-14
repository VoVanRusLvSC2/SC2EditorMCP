import type { AiDocumentIR, AiWave } from "./types.js";
export function waveTiming(wave: AiWave) {
  const props = wave.properties;
  const fields = Object.fromEntries(
    ["Time", "Arrival", "Duration", "EditorDelay", "FinalWait", "GatherTime"]
      .filter((k) => k in props)
      .map((k) => [k, decimal(props[k])]),
  );
  const uncertain = [
    "Step",
    "TriggerWait",
    "TurnedOff",
    "NoWait",
    "OnceOnly",
    "SkipInEditor",
  ].filter((k) => k in props);
  return {
    fields,
    explicitTime: fields.Time ?? null,
    uncertain,
    order: wave.order,
    unit: "native",
    runtime: "UNKNOWN",
  };
}
export function decimal(value?: string) {
  const token = value?.trim();
  return token &&
    /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(token) &&
    Number.isFinite(Number(token))
    ? Number(token)
    : null;
}
export function army(wave: AiWave) {
  const counts = new Map<string, number>();
  let unknown = 0;
  for (const { unit, quantity } of wave.composition) {
    const next = (counts.get(unit) ?? 0) + (quantity ?? 0);
    if (
      !unit ||
      !quantity ||
      quantity < 1 ||
      !Number.isSafeInteger(next) ||
      !Number.isSafeInteger(quantity)
    ) {
      unknown++;
      continue;
    }
    counts.set(unit, next);
  }
  return {
    counts: Object.fromEntries(counts),
    knownTotal: [...counts.values()].reduce((a, b) => a + b, 0),
    unknown,
  };
}
export function waveOwners(ir: AiDocumentIR) {
  const owners = new Map<string, string[]>();
  for (const w of ir.waves) {
    const list = owners.get(w.id) ?? [];
    list.push(w.personalityId);
    owners.set(w.id, list);
  }
  return owners;
}
