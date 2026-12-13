import { areaDistance } from "../../core/geometry.js";
import { farmBed } from "./agriaPlanting.js";
import type { prepareDecor } from "./prepareDecor.js";
import type { placeDistricts } from "./placeDistricts.js";
import type { placeMarkings } from "./placeMarkings.js";
import type { dressDetails } from "./dressDetails.js";

export async function finishDecor({
  plan,
  placements,
  qualifying,
  evidence,
  looseLights,
  spec,
  used,
  initialReservations,
  measuredActor,
  workDecks,
  marsaraDetails,
  agriaDetails,
  redstoneDetails,
  jungleDetails,
  redstoneWaysideDecor,
  roadsideDecor,
  woodlandDecor,
  landscapeVariants,
  builtPortFloors,
  builtPortApproaches,
  builtPortFrontages,
  builtPortDistricts,
  builtPortFinishing,
  frontage,
  linked,
  cliffDressing,
  shoreDressing,
  tarsonisRuins,
  tarsonisSites,
  railScenes,
  tarsonisQuarters,
  builtWorkYards,
  builtFreightBlocks,
  tarsonisBanks,
  tarsonisBlocks,
  tarsonisClearings,
  scenicTypes,
  requiredDecor,
  markings,
}: Awaited<ReturnType<typeof prepareDecor>> &
  Awaited<ReturnType<typeof placeDistricts>> &
  Awaited<ReturnType<typeof placeMarkings>> &
  Awaited<ReturnType<typeof dressDetails>>) {
  const finishDressing = () => {
    const qualifyingByRole: Record<string, number> = {};
    const farmPlots = plan.farmPlots?.map((plot) => {
      const bed = farmBed(plot);
      const crops = placements.filter(
        (prop) => prop.catalogId === "AgriaCrops" && areaDistance(bed, prop.position) >= 0,
      ).length;
      if (!crops) throw Error("WORLD_FARM_PLOT_HAS_NO_CROPS: " + plot.zone);
      return { ...plot, crops };
    });
    for (const id of qualifying) {
      const role = evidence!.actors[id]!.role;
      qualifyingByRole[role] = 1 + (qualifyingByRole[role] ?? 0);
    }
    // Finalize after layout so a removed lamp cannot reroll later groups.
    const spares: import("./sceneSpill.js").LooseLight[] = [];
    for (const light of looseLights) {
      const { site, object, support } = light;
      const { x, y, z } = object.position;
      const omit = spec.architecture?.sites[site]?.composition?.omitSpareLight;
      if (
        omit &&
        Math.hypot(x - omit.x, y - omit.y) < 0.001 &&
        looseLights.some((o) => o.site === site && o.object !== object)
      ) {
        const index = placements.indexOf(object),
          foot = used.indexOf(support);
        if (index < 0 || foot < initialReservations) throw Error("WORLD_LIGHT_SUPPORT_CHANGED");
        placements.splice(index, 1);
        used.splice(foot, 1);
      } else spares.push({ site, x, y, z: z ?? 0, rotation: object.rotation ?? 0 });
    }
    return { spares, farmPlots, qualifyingByRole };
  };
  const { spares, farmPlots, qualifyingByRole } = finishDressing();
  return {
    spares,
    placements,
    measuredActor,
    reservedBeforeDecor: plan.architecture ? used.slice(0, initialReservations) : [],
    architectureFootprints: plan.architecture ? used.slice(initialReservations) : [],
    workDecks,
    ...(farmPlots ? { farmPlots } : {}),
    marsaraDetails,
    agriaDetails,
    redstoneDetails,
    jungleDetails,
    redstoneWaysideDecor,
    roadsideDecor,
    woodlandDecor,
    landscapeVariants,
    builtPortFloors,
    builtPortApproaches,
    builtPortFrontages,
    builtPortDistricts,
    builtPortFinishing,
    frontage: frontage.decisions,
    decorGroups: linked.groups,
    cliffDressing,
    shoreDressing,
    tarsonisRuins,
    tarsonisSites,
    railScenes,
    tarsonisQuarters,
    builtWorkYards,
    builtFreightBlocks,
    tarsonisBanks,
    tarsonisBlocks,
    tarsonisClearings,
    scenicTypes: [...scenicTypes],
    requiredDecor,
    markings,
    qualifyingTypes: [...qualifying],
    qualifyingByRole,
  };
}
