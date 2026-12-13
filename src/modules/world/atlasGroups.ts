import { isDeepStrictEqual } from "node:util";
import { readDecorEvidence, scenicActor } from "../placement/decorEvidence.js";
import { resolveWorldSpec, planWorld, type WorldLayout, type WorldSpec } from "./plan.js";
import { tryAccents, type RetryAccent } from "./accentTrials.js";
import { placeLinkedDecor } from "./linkedDecor.js";
import { protectCourtFloors, type CourtFloor } from "./operationalCourts.js";
import type { BuildInputs } from "./workspace.js";
import type { restoreScene } from "./frozenScene.js";

export type GroupEdit = WorldLayout["decorGroups"][number];
type Restored = Awaited<ReturnType<typeof restoreScene>>;

// Compare normalized JSON: a parsed spec can contain explicit undefined fields.
const same = (a: unknown, b: unknown) =>
  isDeepStrictEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)));
export function addedGroups(before: WorldSpec, after: WorldSpec) {
  if (!before.architecture || before.zones.length !== after.zones.length) return;
  const added: GroupEdit[] = [];
  const stripped = structuredClone(after);
  for (const [i, zone] of stripped.zones.entries()) {
    const original = before.zones[i].decorGroups ?? [];
    const groups = zone.decorGroups ?? [];
    if (!same(groups.slice(0, original.length), original)) return;
    for (const g of groups.slice(original.length)) {
      if (!g.afterDressing) return;
      added.push({ ...g, zone: zone.id });
    }
    zone.decorGroups = before.zones[i].decorGroups;
  }
  if (!added.length || !same(before, stripped)) return;
  return added;
}

export function groupLayout(base: WorldSpec, layout: WorldLayout, patch: GroupEdit[]) {
  if (!base.architecture) throw Error("WORLD_GROUPS_REQUIRE_ARCHITECTURE");
  if (!patch.length) throw Error("WORLD_EMPTY_GROUP_PATCH");
  const next = structuredClone(base);
  for (const { zone, ...g } of patch) {
    const site = next.zones.find((z) => z.id === zone);
    if (!site) throw Error("WORLD_UNKNOWN_GROUP_ZONE: " + zone);
    (site.decorGroups ??= []).push({ ...g, afterDressing: true });
  }
  const spec = resolveWorldSpec(next);
  const revised = planWorld(spec);
  const strip = ({ decorGroups, zones, ...rest }: WorldLayout) => ({
    ...rest,
    zones: zones.map(({ decorGroups, ...zone }) => zone),
  });
  if (!same(strip(revised), strip(layout)) || !addedGroups(base, spec))
    throw Error("WORLD_GROUP_LAYOUT_CHANGED");
  const ids = new Set(patch.map((g) => g.id));
  const groups = revised.decorGroups.filter((g) => ids.has(g.id));
  for (const { placement } of groups)
    if (placement.kind === "relative" && !ids.has(placement.target))
      throw Error("WORLD_GROUP_PARENT_NOT_IN_PATCH: " + placement.target);
  return { spec, layout: revised, groups };
}

export async function fitGroups(
  inputs: BuildInputs,
  s: Restored,
  groups: GroupEdit[],
  floors: CourtFloor[],
  retry?: RetryAccent,
) {
  const { spec, layout, structures, resources, signal } = inputs;
  const decoration = s.decoration;
  const used = [
    ...(decoration.reservedBeforeDecor ?? s.assembled.reserved),
    ...s.permanentFootprints,
    ...decoration.architectureFootprints,
  ];
  // Keep all existing point placements, including mobile start positions, clear of new scenery.
  for (const o of s.objects.list()) {
    if (!o.position || !["ObjectUnit", "ObjectDoodad"].includes(o.kind)) continue;
    const [x, y] = o.position.split(",").map(Number);
    if (Number.isFinite(x) && Number.isFinite(y)) used.push({ x, y, radius: 0.35 });
  }
  const first = used.length;
  const protect = protectCourtFloors(floors);
  const fit = (batch: GroupEdit[]) =>
    placeLinkedDecor(
      spec,
      { ...layout, decorGroups: batch },
      structures,
      s.state,
      async (id, variation) => {
        signal?.throwIfAborted();
        return s.palette.resolve({ id, variation, preview: false });
      },
      used,
      protect,
    );
  const parts = await s.browse.withSnapshot(() => tryAccents(groups, fit, retry));
  const objects = parts.flatMap((p) => p.objects);
  if (!objects.length || objects.length !== used.length - first)
    throw Error("WORLD_GROUP_SUPPORT_MISMATCH");
  const evidence = resources.coverage || resources.campaign ? await readDecorEvidence() : undefined;
  for (const { catalogId } of objects) {
    if (!s.scenicTypes.has(catalogId)) {
      s.scenicTypes.add(catalogId);
      s.description.scenicTypes.push(catalogId);
      decoration.scenicTypes.push(catalogId);
    }
    if (
      evidence &&
      scenicActor(evidence, catalogId) &&
      !decoration.qualifyingTypes.includes(catalogId)
    ) {
      decoration.qualifyingTypes.push(catalogId);
      const role = evidence.actors[catalogId]!.role;
      decoration.qualifyingByRole[role] = (decoration.qualifyingByRole[role] ?? 0) + 1;
    }
  }
  if (resources.campaign && s.scenicTypes.size > resources.campaign.decorBudget.max)
    throw Error("WORLD_DECOR_GROUP_BUDGET: accents exceed " + resources.campaign.decorBudget.max);
  decoration.placements.push(...objects);
  decoration.architectureFootprints.push(...used.slice(first));
  decoration.decorGroups.push(...parts.flatMap((p) => p.groups));
  s.objects.addMany(objects);
  return { count: objects.length, groups: parts.flatMap((p) => p.groups) };
}
