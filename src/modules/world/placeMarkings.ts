import { riverDepth } from "./structures.js";
import { scenicActor } from "../../core/authoring/decorEvidence.js";
import { dominantMaterial } from "./linkedDecor.js";
import type { prepareDecor } from "./prepareDecor.js";

export async function placeMarkings({
  plan,
  palette,
  placements,
  spec,
  surface,
  structures,
  canyonLiquid,
  used,
  scenicTypes,
  evidence,
  qualifying,
}: Awaited<ReturnType<typeof prepareDecor>>) {
  const markings = [];
  for (const route of plan.routes) {
    for (const run of route.markings ?? []) {
      const { actor } = await palette.resolveAsset("Decal", run.variation);
      const first = placements.length;
      for (
        let distance = route.length * run.start;
        distance <= route.length * run.end;
        distance += run.spacing
      ) {
        const segment = route.segments.find((s) => distance < s.offset + s.length)!;
        const { dx, dy, length, from, offset } = segment;
        const along = (distance - offset) / length;
        const x = from.x + along * dx - (run.offset * dy) / length;
        const y = from.y + along * dy + (run.offset * dx) / length;
        const cellX = Math.floor(x),
          cellY = Math.floor(y);
        if (cellX < 0 || cellY < 0 || cellX >= spec.width || cellY >= spec.height) continue;
        if (dominantMaterial(surface, x, y) !== run.material) continue;
        const floor = surface.heights.sample({ x, y });
        if (
          surface.visibility?.hidden(cellX, cellY) ||
          riverDepth(x, y, structures) > 0.1 ||
          canyonLiquid?.(x, y) ||
          floor.slope > 0.28 ||
          used.some((p) => Math.hypot(x - p.x, y - p.y) < p.radius)
        )
          continue;
        placements.push({
          kind: "Doodad",
          catalogId: actor.id,
          variation: run.variation,
          position: { x, y, z: floor.height + 0.015 },
          flags: { HeightAbsolute: "1" },
          rotation:
            (Math.atan2(dy, dx) + (run.rotationOffset * Math.PI) / 180 + Math.PI * 4) %
            (Math.PI * 2),
        });
      }
      const count = placements.length - first;
      if (!count)
        throw Error(
          "WORLD_MARKING_RUN_HAS_NO_SUPPORT: " + route.from + "/" + route.to + "/" + run.material,
        );
      scenicTypes.add(actor.id);
      if (evidence && scenicActor(evidence, actor.id)) qualifying.add(actor.id);
      markings.push({
        from: route.from,
        to: route.to,
        material: run.material,
        variation: run.variation,
        count,
      });
    }
  }
  return { markings };
}
