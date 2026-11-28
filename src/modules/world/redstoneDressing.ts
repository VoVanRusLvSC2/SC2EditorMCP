import { valueNoise } from "../terrain/geometry.js";
import { nearPoolShore, type CampaignPool } from "./campaignPools.js";
import type { WorldSpec } from "./plan.js";

export function redstoneDressing(spec: WorldSpec, pools: CampaignPool[], seed: number) {
  const sites = [];
  for (let y = 4; y < spec.height - 4; y += 1.85)
    for (let x = 4; x < spec.width - 4; x += 1.85) {
      const rock = valueNoise(x / 9, y / 9, seed);
      const jitter = valueNoise(x, y, seed + 11);
      const basinBand = pools.some(pool => nearPoolShore(pool, x, y));
      if (!basinBand && rock < -.41) continue;
      const actor = basinBand ? (jitter > .45 ? "RedstoneRockSpiresNoBase" : "RockSmall") :
        rock > .48 ? "BrokenGroundEdging" :
        jitter > .31 ? "RedstonePlant" : jitter < -.45 ? "RedstoneTree" : "RockSmall";
      const scale = .62 + .30 * (jitter + 1);
      sites.push({
        rank: .60 * rock + .37 * jitter + (basinBand ? .55 : 0),
        prop: { x: x + .76 * jitter, y: y + .76 * rock,
          actor, scale, rotation: Math.PI * (rock + 1), role: basinBand ? "redstone-shore" : "redstone-talus" },
      });
    }
  const ordered = sites.sort((a, b) => b.rank - a.rank).map(site => site.prop);
  return [...ordered.filter(prop => prop.actor === "RedstoneTree"),
    ...ordered.filter(prop => prop.actor !== "RedstoneTree")];
}
