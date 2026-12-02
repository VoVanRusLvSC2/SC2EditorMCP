import { valueNoise } from "../terrain/geometry.js";
import { seedFor, smoothstep, type RouteFootprint, type WorldSpec } from "./plan.js";

import { ruralWoodlandPalette } from "./woodlandPalette.js";

export type RegionalRoadFootprint = RouteFootprint & { through: boolean; fromJunction: number; rural?: boolean };

export function regionalRoadSurface(spec: WorldSpec, textures: string[]) {
  const woodland = ruralWoodlandPalette(spec);
  const jungle = spec.zones[0].tileSet === "BelShir";
  if ((!spec.fortifiedBases && !woodland) || spec.stages || spec.sharedPalette ||
      spec.zones.some(zone => zone.composition || (zone.materials && (!jungle || zone.materials.road)))) return;
  const volcanic = spec.zones[0].tileSet === "Redstone";
  const compacted = textures.indexOf(woodland?.track ?? (volcanic ? "RedstoneRockyDirt" : "AgriaDirt"));
  const wear = textures.indexOf(woodland?.wear ?? (volcanic ? "RedstoneDirt" : "AgriaRock"));
  const verge = textures.indexOf(woodland?.verge ?? (volcanic ? "RedstoneRough" : "AgriaGrassYellow"));
  if ([compacted, wear, verge].some(slot => slot < 0)) return;
  const grass = volcanic ? -1 : textures.indexOf(woodland?.grass ?? "AgriaGrassGreen");
  const seed = seedFor(spec.seed, "regional road surface");
  return {
    compacted, wear, verge, grass,
    sample(x: number, y: number, edge: number, road: RegionalRoadFootprint) {
      const change = valueNoise(x / 5.3, y / 5.3, seed);
      const detail = valueNoise(x / 1.6, y / 1.6, seed + 1);
      const lateral = 1 + edge / road.halfWidth;
      // The worn tracks follow the route, including varying-width bends.
      const waviness = .07 * valueNoise(road.along / 6, 0, seed + 2);
      const tread = 1 - smoothstep(Math.abs(lateral - .46 - waviness) / .32);
      const worn = (volcanic ? .17 : .22) +
        (road.through ? .25 : .13) * tread * smoothstep(road.fromJunction / 5) + .07 * detail;
      const lane = volcanic || road.through;
      const fade = jungle ? smoothstep(.68 + .52 * valueNoise(x / 7, y / 7, seed + 3)) : 1;
      const body = (jungle ? (lane ? .54 + .33 * fade : .18 + .24 * fade) :
        lane ? .92 + .04 * change : .67 + .08 * change) *
        (1 - smoothstep((edge + .36 + .23 * change) / (lane ? 1.55 : 1.2)));
      // Loose material collects alongside the compacted surface. Noise breaks up
      // the rim before it meets the unmodified surrounding ground.
      const spread = (road.through ? 2.25 : volcanic ? 1.68 : 1.08) + .28 * change;
      const bank = smoothstep((edge + .76) / 1.18) * (1 - smoothstep((edge - .4) / spread));
      const shoulder = bank * ((volcanic ? .48 : .49) + .15 * change + .08 * detail);
      const vegetation = road.rural && grass >= 0
        ? Math.min(1, (jungle && !lane ? 1.35 : 1) * ruralVerge(edge, lateral, road, change, detail)) : 0;
      return { worn, body, shoulder, vegetation };
    },
  };
}

function ruralVerge(edge: number, lateral: number, road: RegionalRoadFootprint, change: number, detail: number) {
  const reach = road.through ? 3.4 : 2.7;
  const rim = edge + .27 * change;
  const edgeGrowth = smoothstep((rim + .38) / 1.24) * (1 - smoothstep((rim - .95) / reach));
  const wheelGap = !road.through
    ? (1 - smoothstep(Math.abs(lateral - .04 * detail) / .34)) * smoothstep(road.fromJunction / 4.2) : 0;
  return edgeGrowth * (.66 + .18 * change + .09 * detail) + wheelGap * (.4 + .13 * change);
}
