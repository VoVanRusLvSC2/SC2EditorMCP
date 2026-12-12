import { createHash } from "node:crypto";
import type { LocationType, PlacementArea } from "./types.js";
const LOCATION_TERMS: Record<LocationType, string[]> = {
  forest: ["tree", "plant", "bush", "rock", "log"],
  desert: ["desert", "dune", "rock", "dry", "debris"],
  city: ["city", "building", "street", "light", "crate", "vehicle"],
  village: ["house", "hut", "fence", "tree", "crate"],
  industrial: ["industrial", "pipe", "platform", "machine", "container"],
  militaryBase: ["bunker", "military", "barrier", "turret", "light"],
  ruins: ["ruin", "wreck", "debris", "broken", "fire"],
  swamp: ["swamp", "plant", "tree", "water", "rock"],
  cave: ["cave", "rock", "crystal", "stalagmite"],
  alien: ["alien", "organic", "crystal", "plant"],
  terran: ["terran", "crate", "light", "building", "debris"],
  protoss: ["protoss", "aiur", "crystal", "temple"],
  zerg: ["zerg", "creep", "organic", "bone"],
  mixedNature: ["tree", "plant", "rock", "grass", "log"],
  custom: [],
};

function textHash(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}
function uniqueStrings(values: string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
}
function areaMeasure(area: PlacementArea): number {
  if (area.type === "polygon")
    return (
      Math.abs(
        area.points.reduce((s, p, i) => {
          const q = area.points[(i + 1) % area.points.length];
          return s + p.x * q.y - q.x * p.y;
        }, 0),
      ) / 2
    );
  return area.type === "circle"
    ? Math.PI * area.radius * area.radius
    : Math.abs((area.maxX - area.minX) * (area.maxY - area.minY));
}

export { textHash, uniqueStrings, areaMeasure, LOCATION_TERMS };
