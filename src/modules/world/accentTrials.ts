import type { WorldLayout } from "./plan.js";
type Group = WorldLayout["decorGroups"][number];
export type RetryAccent = (group: Group, attempt: number) => Group | null | undefined;
export class ReplanAccents extends Error {
  constructor() {
    super("WORLD_ACCENT_TRIAL_REPLAN");
  }
}

// Rejected single anchors leave both the court and reservations untouched.
// Probe all reductions against the current floor before paying for another
// complete plan. Never emit an archive under the obsolete plan hash.
export async function tryAccents<T>(
  groups: Group[],
  fit: (batch: Group[]) => Promise<T>,
  retry?: RetryAccent,
) {
  if (groups.some((g) => g.placement.kind !== "anchor")) return [await fit(groups)];
  const results: T[] = [],
    failed: string[] = [];
  let changed = false;
  for (const original of groups) {
    let group = original;
    for (let attempt = 0; ; attempt++) {
      try {
        results.push(await fit([group]));
        break;
      } catch (e) {
        if (
          !(e instanceof Error) ||
          !e.message.startsWith("WORLD_DECOR_GROUP_NO_CLEARANCE: " + group.id + "/")
        )
          throw e;
        const next = attempt < 36 && group.afterDressing ? retry?.(group, attempt) : undefined;
        if (next === undefined) {
          failed.push(group.id);
          break;
        }
        changed = true;
        if (!next) break;
        if (
          next.id !== group.id ||
          next.zone !== group.zone ||
          !next.afterDressing ||
          next.placement.kind !== "anchor"
        )
          throw Error("WORLD_INVALID_ACCENT_RETRY", { cause: e });
        group = next;
      }
    }
  }
  if (failed.length) throw Error("WORLD_DECOR_GROUP_NO_CLEARANCE: " + failed.join(","));
  if (changed) throw new ReplanAccents();
  return results;
}
