import { valueNoise } from "../terrain/geometry.js";
import { seedFor, smoothstep, type RouteFootprint, type WorldSpec } from "./plan.js";

export type RegionalRoadFootprint = RouteFootprint & { through: boolean; fromJunction: number };

export function regionalRoadSurface(spec: WorldSpec, textures: string[]) {
  if (!spec.fortifiedBases || spec.stages || spec.sharedPalette ||
      spec.zones.some(zone => zone.materials || zone.composition)) return;
  const volcanic = spec.zones[0].tileSet === "Redstone";
  const compacted = textures.indexOf(volcanic ? "RedstoneRockyDirt" : "AgriaDirt");
  const wear = textures.indexOf(volcanic ? "RedstoneDirt" : "AgriaRock");
  const verge = textures.indexOf(volcanic ? "RedstoneRough" : "AgriaGrassYellow");
  if ([compacted, wear, verge].some(slot => slot < 0)) return;
  const seed = seedFor(spec.seed, "regional road surface");
  return {
    compacted, wear, verge,
    sample(x: number, y: number, edge: number, road: RegionalRoadFootprint) {
      const change = valueNoise(x / 5.3, y / 5.3, seed);
      const detail = valueNoise(x / 1.6, y / 1.6, seed + 1);
      const lateral = 1 + edge / road.halfWidth;
      // The worn tracks follow the route, including varying-width bends.
      const waviness = .07 * valueNoise(road.along / 6, 0, seed + 2);
      const tread = 1 - smoothstep(Math.abs(lateral - .46 - waviness) / .32);
      const worn = (volcanic ? .17 : .22) +
        (road.through ? .25 : .13) * tread * smoothstep(road.fromJunction / 5) + .07 * detail;
      const body = (.92 + .04 * change) * (1 - smoothstep((edge + .36 + .23 * change) / 1.55));
      // Loose material collects alongside the compacted surface. Noise breaks up
      // the rim before it meets the unmodified surrounding ground.
      const spread = (road.through ? 2.25 : 1.68) + .28 * change;
      const bank = smoothstep((edge + .76) / 1.18) * (1 - smoothstep((edge - .4) / spread));
      const shoulder = bank * ((volcanic ? .48 : .49) + .15 * change + .08 * detail);
      return { worn, body, shoulder };
    },
  };
}
