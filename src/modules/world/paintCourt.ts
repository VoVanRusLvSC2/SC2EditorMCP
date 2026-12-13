import { courtMarkings, CourtMarkingConflict } from "./courtMarkings.js";
import { riverDepth } from "./structures.js";
import { dominantMaterial } from "./linkedDecor.js";
import { scenicActor } from "../../core/authoring/decorEvidence.js";
import type { prepareDecor } from "./prepareDecor.js";
import type { placeMarkings } from "./placeMarkings.js";
type Input = Pick<
  Awaited<ReturnType<typeof prepareDecor>>,
  | "spec"
  | "structures"
  | "surface"
  | "placements"
  | "palette"
  | "campaign"
  | "scenicTypes"
  | "evidence"
  | "qualifying"
  | "respectsScene"
  | "canyonLiquid"
> &
  Awaited<ReturnType<typeof placeMarkings>> & {
    used: { x: number; y: number; radius: number }[];
    roadsideBudget: () => number;
  };

export async function paintCourt(
  zoneId: string,
  {
    spec,
    structures,
    surface,
    used,
    placements,
    markings,
    palette,
    campaign,
    scenicTypes,
    evidence,
    qualifying,
    respectsScene,
    canyonLiquid,
    roadsideBudget,
  }: Input,
) {
  const rejected: Record<string, number> = {};
  const reject = (why: string) => {
    rejected[why] = (rejected[why] ?? 0) + 1;
    return false;
  };
  const paint = courtMarkings(spec, zoneId, (p, material) => {
    const x = Math.floor(p.x),
      y = Math.floor(p.y);
    if (x < 1 || y < 1 || x >= spec.width - 1 || y >= spec.height - 1) return reject("bounds");
    if (dominantMaterial(surface, p.x, p.y) !== material) return reject("material");
    if (surface.heights.sample(p).slope > 0.24) return reject("slope");
    if ((surface.visibility?.raw(x, y) ?? 0) & 5) return reject("flags");
    if (riverDepth(p.x, p.y, structures) > 0.1 || canyonLiquid?.(p.x, p.y)) return reject("water");
    if (used.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < q.radius + 0.18))
      return reject("reserved");
    if (
      placements.some(
        (q) => q.catalogId === "Decal" && Math.hypot(q.position.x - p.x, q.position.y - p.y) < 1,
      )
    )
      return reject("overlap");
    return true;
  });
  if (!paint.length) throw new CourtMarkingConflict(zoneId, "NO_SUPPORT", rejected);
  if (paint.length > roadsideBudget()) throw new CourtMarkingConflict(zoneId, "BUDGET");
  for (const variation of new Set(paint.map((p) => p.variation))) {
    const { actor } = await palette.resolveAsset("Decal", variation);
    if (campaign && !scenicTypes.has(actor.id) && scenicTypes.size >= campaign.decorBudget.max)
      throw new CourtMarkingConflict(zoneId, "BUDGET");
    scenicTypes.add(actor.id);
    if (evidence && scenicActor(evidence, actor.id)) qualifying.add(actor.id);
    const row = paint.filter((p) => p.variation === variation);
    for (const p of row) {
      if (!respectsScene(actor.id, p)) throw new CourtMarkingConflict(zoneId, "CAP");
      placements.push({
        kind: "Doodad",
        catalogId: actor.id,
        variation,
        position: { x: p.x, y: p.y, z: surface.heights.sample(p).height + 0.015 },
        flags: { HeightAbsolute: "1" },
        rotation: p.rotation,
      });
    }
    markings.push({
      from: zoneId,
      to: zoneId,
      material: dominantMaterial(surface, row[0].x, row[0].y)!,
      variation,
      count: row.length,
    });
  }
}
