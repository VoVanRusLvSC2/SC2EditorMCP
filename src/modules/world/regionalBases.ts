import type { Point2 } from "../terrain/types.js";

export const zergBaseProfiles = {
  stronghold: { halfWidth: 15, halfHeight: 13, minerals: 8, gates: 2, townHall: "Lair" },
  brood: { halfWidth: 12, halfHeight: 11, minerals: 6, gates: 2, townHall: "Lair" },
  satellite: { halfWidth: 10, halfHeight: 9, minerals: 5, gates: 1, townHall: "Hatchery" },
  relay: { halfWidth: 11, halfHeight: 10, minerals: 6, gates: 2, townHall: "Hatchery" },
} as const;

export type ZergBaseRole = keyof typeof zergBaseProfiles;

export function baseGateCount(faction: "terran" | "zerg", role?: ZergBaseRole) {
  return faction === "terran" ? 2 : role ? zergBaseProfiles[role].gates : 1;
}

type Site = {
  faction: "terran" | "zerg";
  center: Point2;
  gates: { top: Point2; landing: Point2 }[];
  support: { id: string; position: Point2 }[];
};

export function regionalBaseProps(tileSet: "Agria" | "Redstone", sites: Site[]) {
  const agria = tileSet === "Agria";
  const props: { catalogId: string; position: Point2; scale: number; rotation: number }[] = [];
  for (const site of sites) {
    for (const { top, landing } of site.gates) {
      const angle = Math.atan2(landing.y - top.y, landing.x - top.x);
      const along = { x: Math.cos(angle), y: Math.sin(angle) };
      const at = ({ x, y }: Point2, forward: number, lateral: number): Point2 =>
        ({ x: x + along.x * forward - along.y * lateral, y: y + along.y * forward + along.x * lateral });
      for (const side of [-1, 1]) {
        if (site.faction === "terran") {
          props.push(
            { catalogId: "Floodlight", position: at(top, -2.1, 5.1 * side), scale: .98, rotation: angle },
            { catalogId: agria ? "NewFolsomSandbags" : "SpacePlatformBarrier",
              position: at(top, -3.75, 5.3 * side), scale: .92, rotation: angle + Math.PI / 2 },
            { catalogId: agria ? "LandingLights" : "SpacePlatformCautionLights",
              position: at(landing, .6, 4.55 * side), scale: .87, rotation: angle },
          );
        } else {
          props.push({
            catalogId: agria ? "ColonistHutBurntOut" : "CharBlisterEgg",
            position: at(top, -3.6, 6.75 * side), scale: .81, rotation: angle + side * .16,
          });
        }
      }
    }
    for (const building of site.support.filter(b => b.id === "Barracks" || b.id === "EngineeringBay")) {
      const { x, y } = building.position;
      const angle = Math.atan2(y - site.center.y, x - site.center.x);
      props.push({
        catalogId: building.id === "Barracks" ? "WaterTankTall" : "PipesStack",
        position: { x: x + 4.6 * Math.cos(angle), y: y + 4.6 * Math.sin(angle) },
        scale: .83,
        rotation: angle,
      });
    }
  }
  return props;
}
