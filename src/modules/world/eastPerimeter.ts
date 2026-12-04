import { z } from "zod";
import type { WorldSpec } from "./plan.js";

const id = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/);
const grid = z.number().int().multipleOf(2).min(4).max(252);
export const eastPerimeter = z.object({
  cliff: id, rockCliff: id, rock: id, floor: id, seam: id,
  sections: z.array(z.object({
    zone: id, from: grid, to: grid,
    use: z.enum(["loading", "power", "maintenance"]),
    equipment: z.array(id).min(2).max(4),
    service: id,
  }).strict().refine(row => row.to - row.from >= 22)).min(1).max(6),
}).strict();

type Contour = NonNullable<WorldSpec["siteContours"]>[number];
export function planEastPerimeter(spec: WorldSpec) {
  const design = spec.architecture?.eastPerimeter;
  const contours: Contour[] = [];
  const equipment: { actor: string; x: number; y: number; rotation: number; section: string; role: string }[] = [];
  if (!design) return { contours, equipment };
  const bounds = spec.playableBounds;
  if (!bounds || spec.width - bounds.right < 14 || bounds.right % 2)
    throw Error("WORLD_EAST_PERIMETER_NEEDS_EXTERIOR_MARGIN");
  const border = bounds.right, back = spec.width - 4;
  const sections = [...design.sections].sort((a, b) => a.from - b.from);
  for (const [i, section] of sections.entries()) {
    const { zone, from, to, use, service } = section;
    if (to > spec.height - 4 || i && from < sections[i - 1].to + 2)
      throw Error("WORLD_EAST_PERIMETER_SECTION_BOUNDS: " + use);
    const face = border + (use === "power" ? 4 : 2);
    const middle = 2 * Math.floor((from + to) / 4);
    const lowerFace = use === "loading" ? face + 2 : face;
    const upperFace = use === "maintenance" ? face + 2 : face;
    const name = "EastPerimeter" + (i + 1);
    const polygon = (points: [number, number][]) => points.map(([x, y]) => ({ x, y }));
    contours.push({ id: name + "Rock", zone, cliffLevel: 2, cliff: design.rockCliff, material: design.rock,
      edgeBlend: .8, purpose: "Подпорный скальный уступ за игровой границей",
      points: polygon([[face + 2, from], [back - 2, from], [back, from + 4], [back, to - 4],
        [back - 2, to], [face + 2, to], [face, to - 6], [face + 2, middle], [face, from + 6]]) });
    contours.push({ id: name + "Deck", zone, cliffLevel: 2, cliff: design.cliff, material: design.floor,
      edgeBlend: .68, strength: 1, purpose: "Промышленная палуба · " + use,
      points: polygon([[lowerFace + 2, from + 4], [back, from + 4], [back, to - 4], [upperFace + 2, to - 4],
        [upperFace, to - 8], [upperFace, middle + 4], [face + 2, middle], [lowerFace, middle - 4], [lowerFace, from + 8]]) });
    contours.push({ id: name + "Service", zone, material: design.seam, strength: 1,
      edgeBlend: .55, purpose: "Настил технического обслуживания вдоль фасада",
      points: polygon([[face, from + 9], [face + 3, from + 6], [face + 3, to - 6], [face + 1, to - 7],
        [face, to - 10], [face + 2, middle], [face, middle - 4]]) });
    const anchors = section.equipment.map((actor, j) => ({ actor, x: (face + back) / 2 + (j % 2 ? .5 : 0),
      y: from + 9 + j * ((to - from - 18) / Math.max(1, section.equipment.length - 1)),
      rotation: j % 2 ? Math.PI : Math.PI / 2, section: name, role: use }));
    equipment.push(...anchors);
    for (const [j, anchor] of anchors.entries()) {
      if (!j) continue;
      equipment.push({ actor: service, x: face + 3, y: (anchors[j - 1].y + anchor.y) / 2,
        rotation: Math.PI / 2, section: name, role: "service" });
    }
  }
  return { contours, equipment };
}
