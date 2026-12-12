import { timingEvidence } from "../../integrations/encounter.js";
import { DataDocument } from "./document.js";
import type { DataField } from "./types.js";

// Static contract for the delayed, instant pulse produced by data.unit.with_spells.
// Timing comparison uses the 96921 research grid as a hint only. See CREDITS.md.
export function reviewPulse(xml: string, unit: string, id: string) {
  const objects = new DataDocument(xml).objects();
  const issues: string[] = [];
  function fields(ctype: string, key: string) {
    const found = objects.filter((o) => o.ctype === ctype && o.id === key);
    if (found.length !== 1) {
      issues.push("Expected exactly one local " + ctype + ":" + key);
      return [];
    }
    return found[0].fields;
  }
  function one(list: DataField[], name: string, idx?: string) {
    const matches = list.filter((f) => f.name === name && (idx === undefined || f.index === idx));
    if (matches.length !== 1) issues.push("Missing or ambiguous " + name);
    return matches.length === 1 ? matches[0] : undefined;
  }
  const owner = fields("CUnit", unit),
    abil = fields("CAbilEffectInstant", id);
  const pattern = fields("CEffectCreatePersistent", id + "Pattern");
  const cell = fields("CEffectCreatePersistent", id + "Cell");
  const area = fields("CEffectEnumArea", id + "Search");
  const hit = fields("CEffectSet", id + "Hit");
  const damage = fields("CEffectDamage", id + "Damage");
  const warning = fields("CActorModel", id + "Warning");
  if (!owner.some((f) => f.name === "AbilArray" && f.link === id))
    issues.push("Unit does not declare this ability");
  if (
    one(abil, "Effect")?.value !== id + "Pattern" ||
    one(pattern, "PeriodicEffectArray", "0")?.value !== id + "Cell" ||
    one(cell, "PeriodicEffectArray", "0")?.value !== id + "Search" ||
    one(area, "AreaArray", "0")?.attrs.Effect !== id + "Hit" ||
    one(hit, "EffectArray", "0")?.value !== id + "Damage"
  )
    issues.push("Broken pulse effect chain");
  if (
    Number(one(pattern, "PeriodicPeriodArray", "0")?.value) !== 0 ||
    [pattern, cell].some((list) => Number(one(list, "PeriodCount")?.value) !== 1)
  )
    issues.push("Unexpected repeat or lead-in");
  const radius = Number(one(area, "AreaArray", "0")?.attrs.Radius);
  const amount = Number(one(damage, "Amount")?.value);
  const delay = Number(one(cell, "PeriodicPeriodArray", "0")?.value);
  const events = warning.filter((f) => f.name === "On").map((f) => f.attrs);
  const timers = events.filter(
    (e) => e.Terms === "ActorCreation" && /^TimerSet [^ ]+ WarningEnd$/.test(e.Send ?? ""),
  );
  const duration = timers.length === 1 ? Number(timers[0].Send.split(" ")[1]) : NaN;
  const model = one(warning, "Model")?.value;
  if (
    !model ||
    !events.some((e) => e.Terms === "Effect." + id + "Cell.Start" && e.Send === "Create") ||
    !events.some((e) => e.Terms === "TimerExpired; TimerName WarningEnd" && e.Send === "Destroy")
  )
    issues.push("Warning lifecycle incomplete");
  const cooldown = one(one(abil, "Cost", "0")?.children ?? [], "Cooldown");
  const seconds = Number(cooldown?.attrs.TimeUse);
  if (![amount, radius, delay, duration, seconds].every((n) => Number.isFinite(n) && n > 0))
    issues.push("Missing or invalid pulse values");
  if (delay !== duration) issues.push("Warning timer differs from impact delay");
  if (cooldown?.link !== id || cooldown.attrs.Location !== "Unit" || seconds < delay)
    issues.push("Cooldown may allow overlapping casts or use a different key");
  return {
    unit,
    id,
    passed: !issues.length,
    issues,
    radius,
    amount,
    delay,
    duration,
    model,
    cooldown: seconds,
    comparison: Number.isFinite(delay) ? timingEvidence(delay) : undefined,
    referenceSteps: Number.isInteger(delay * 16) ? delay * 16 : null,
    scope:
      "Declared local pulse fields. Reference grid 16 steps per game second (96921 S2C). Check real visuals, damage, inherited overrides and death during cast in the target game.",
  };
}
