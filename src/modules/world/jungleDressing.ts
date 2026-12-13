import { areaDistance, valueNoise } from "../../core/geometry.js";
import type { TerrainState } from "../terrain/operations.js";
import type { Point2 } from "../terrain/types.js";
import { TERRAIN_CLIFF_HOLE_BIT, TERRAIN_HIDDEN_BIT } from "../../core/formats/terrainVisibility.js";
import { routeEdgeDistance, seedFor, zoneTerrainDistance, type WorldLayout, type WorldSpec } from "./plan.js";
import { riverDepth, type Structures } from "./structures.js";
import { jungleFringeCover, jungleGroveCover } from "./woodlandPalette.js";

type Plant = Point2 & { actor: string; role: string; scale: number; rotation: number; rank: number };

function balanceFringe(plants: Plant[], width: number, height: number) {
  const sections = new Map<string, Plant[]>();
  for (const plant of plants) {
    const { x, y } = plant;
    const edges = [x, width - x, y, height - y];
    const side = edges.indexOf(Math.min(...edges));
    const key = side + "/" + Math.floor((side < 2 ? y : x) / 15);
    const section = sections.get(key);
    if (section) section.push(plant);
    else sections.set(key, [plant]);
  }
  const bySectionRank = Array.from(sections.values()).flatMap(section =>
    section.map((plant, index) => ({ plant, index })));
  return bySectionRank.sort((a, b) => a.index - b.index).map(({ plant }) => plant);
}

export function jungleDressing(spec: WorldSpec, layout: WorldLayout, state: TerrainState, structures: Structures,
  reserved: readonly { x: number; y: number; radius: number }[], pass = 0,
) {
  const { width, height } = spec;
  const seed = seedFor(spec.seed, "rainforest dressing/" + pass);
  const massSeed = seedFor(spec.seed, "rainforest masses");
  const fringe: Plant[] = [], canopy: Plant[] = [], undergrowth: Plant[] = [], shore: Plant[] = [];
  const ledges: Plant[] = [], ruins: Plant[] = [];
  const interval = pass ? 1.05 : 1.03;

  for (let y = 1.85; y < height - 1.7; y += interval) {
    for (let x = 1.85; x < width - 1.7; x += interval) {
      const grain = valueNoise(x / 3.8, y / 3.8, seed);
      const small = valueNoise(x, y, seed + 2);
      const p = { x: x + .52 * small, y: y + .43 * valueNoise(x + 30, y, seed + 2) };
      const profile = state.heights.sample(p);
      if ((state.visibility?.raw(Math.floor(p.x), Math.floor(p.y)) ?? 0) & (TERRAIN_CLIFF_HOLE_BIT | TERRAIN_HIDDEN_BIT) ||
          (profile.mask & 255) === 0 || profile.slope > .57 ||
          riverDepth(p.x, p.y, structures) > .08 ||
          reserved.some(q => Math.hypot(q.x - p.x, q.y - p.y) < q.radius)) continue;
      const edge = Math.min(...layout.routes.map(road => routeEdgeDistance(p, road)));
      if (edge < .95) continue;
      const wetEdge = Math.max(-20, ...structures.pools.map(pool => areaDistance(pool.outline ?? pool.bounds, p)));
      const wetBank = wetEdge > -4.8;
      const grove = jungleGroveCover(x, y, massSeed);
      const border = jungleFringeCover(x, y, spec.playableBounds, massSeed);
      const mapRim = Math.min(p.x, width - p.x, p.y, height - p.y);
      const local = layout.zones.reduce((nearest, zone) =>
        zoneTerrainDistance(zone, p.x, p.y) < zoneTerrainDistance(nearest, p.x, p.y) ? zone : nearest);
      const slopeCover = .44 * Math.min(.46, profile.slope);
      const rank = .96 * grove - .32 + .17 * grain + .12 * small + .19 * Math.min(edge / 7, 1) +
        .70 * (local.density - .42) + slopeCover + .84 * border;
      if (!pass && edge > 2.25 && (border > .70 || rank > .15 || wetBank && rank > -.045) &&
          (border > .35 || grove > .27 || wetBank || local.density > .53)) {
        const atEdge = border > .50;
        (atEdge ? fringe : canopy).push({ ...p, actor: "BelShirTree",
          role: atEdge ? "jungle-canopy-fringe" : "jungle-canopy",
          scale: .78 + .44 * (1 + grain) / 2 + .28 * grove + .22 * border,
          rotation: Math.PI * (1 + small), rank: rank + (atEdge ? .48 * Math.max(0, 1 - mapRim / 16) : 0) });
      }
      if (!pass && edge > 1.65 && profile.slope < .38) {
        const face = [1.6, 2.6, 3.65].flatMap(distance =>
          [[distance, 0], [0, distance], [-distance, 0], [0, -distance]])
          .find(([dx, dy]) => {
            const cx = Math.floor(p.x + dx), cy = Math.floor(p.y + dy);
            return cx > 0 && cy > 0 && cx < width && cy < height &&
              ((state.visibility?.raw(cx, cy) ?? 0) & TERRAIN_CLIFF_HOLE_BIT) !== 0;
          });
        if (face && grain > -.12) {
          const actor = grain > .43 ? "Rock" : small > .16 ? "NewFolsomRockMedium" :
            small < -.28 ? "BelShirCliffRoots" : "RockSmall";
          ledges.push({ ...p, actor, role: "jungle-ledge",
            scale: .62 + .18 * (1 + small), rotation: Math.atan2(face[1], face[0]), rank: grain + .4 * small });
        }
        const distance = Math.hypot(p.x - local.center.x, p.y - local.center.y);
        const masonry = local.jungleSite === "garrison" || local.jungleSite === "sanctuary";
        if (edge < 6.8 && grain > .10 && (local.jungleSite === "ruins" && distance < 18 ||
            masonry && (face || wetBank))) {
          const actor = small > .49 ? "TempleGatePiece" : small > .19 ? "TempleBricksLarge" :
            small > -.16 ? "TempleDebris" : small > -.48 ? "BrokenGroundEdgingWide" : "XelNagaTornPlates";
          ruins.push({ ...p, actor, role: "jungle-ruin-verge",
            scale: .52 + .16 * (1 + grain), rotation: face ? Math.atan2(face[1], face[0]) : Math.PI * grain,
            rank: grain + .33 * small });
        }
      }
      if (edge < 2.1 && grain < .39 || rank < -.37 && !pass) continue;
      const actor = wetBank && grain > .2 ? "BelShirFoliage" :
        grain > .16 ? "PlantsJungle" : small < -.24 ? "BelShirUnderbrush" : "BelShirShrub";
      undergrowth.push({ ...p, actor, role: "jungle-understory",
        scale: .64 + .28 * (1 + small), rotation: Math.PI * (1 + grain), rank: rank + .23 * small });
      if (wetBank && edge > 2.5 && grain > -.02) {
        const bankActor = small > .41 ? "BelShirFoliage" : small > .10 ? "Vines" :
          small > -.18 ? "RockSmall" : small > -.45 ? "PlantsAlien" : "NewFolsomRockMedium";
        shore.push({ ...p, actor: bankActor, role: "jungle-bank",
          scale: .72 + .24 * (1 + small), rotation: Math.PI * (1 + grain), rank: rank + .14 * grain });
      }
    }
  }
  for (const list of [fringe, canopy, undergrowth, shore, ledges, ruins]) list.sort((a, b) => b.rank - a.rank);
  return { fringe: balanceFringe(fringe, width, height), canopy, undergrowth, shore, ledges, ruins };
}
