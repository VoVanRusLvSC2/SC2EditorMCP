import { areaDistance, valueNoise } from "../../core/geometry.js";
import { seedFor, smoothstep } from "./worldGeometry.js";
import type {WorldSpec, GroundLayout as WorldLayout} from "./layoutContracts.js";

import type { CampaignPool } from "./campaignPools.js";

export function agriaHabitat(spec: WorldSpec, plan: WorldLayout, structures: {crossings: readonly unknown[];pools:CampaignPool[]}) {
  if (spec.landscape !== "campaign" || spec.mode !== "mission" || spec.stages || spec.sharedPalette ||
      structures.crossings.length || spec.zones.some(zone => zone.materials) ||
      plan.zones.some(zone => zone.tileSet !== "Agria" || zone.biome !== "natural" || zone.composition)) return;

  return agriaHabitatSampler(spec, structures.pools);
}

export function agriaHabitatSampler(spec: WorldSpec, pools: CampaignPool[]) {
  const seed = seedFor(spec.seed, "Agria/ground");
  const dampBankWidth = 14;
  return (x: number, y: number) => {
    let moisture = 0;
    for (const pool of pools) {
      const { minX, minY, maxX, maxY } = pool.bounds;
      if (x < minX - dampBankWidth || x > maxX + dampBankWidth ||
          y < minY - dampBankWidth || y > maxY + dampBankWidth) continue;
      const shoreDistance = pool.outline ? -areaDistance(pool.outline, { x, y }) :
        (Math.hypot((x - pool.x) / pool.radiusX, (y - pool.y) / pool.radiusY) - 1) *
          Math.min(pool.radiusX, pool.radiusY);
      moisture = Math.max(moisture, 1 - smoothstep(shoreDistance / dampBankWidth));
    }
    // Broad openings alternate with dense stands. The smaller field breaks up
    // their edges, while damp banks retain a corridor of vegetation.
    const weather = .72 * valueNoise(x / 31, y / 31, seed + 11) +
      .28 * valueNoise(x / 12, y / 12, seed + 16);
    const clearing = .95 * smoothstep((weather + .38) / .49) * (1 - .92 * moisture);
    return { clearing, roughness: .57 + .26 * valueNoise(x / 16, y / 16, seed + 17) };
  };
}

export type AgriaHabitat = NonNullable<ReturnType<typeof agriaHabitat>>;
