import { readArchiveEntry } from "../../archive/archiveAdapter.js";
import { PlacementDocument } from "../placement/document.js";
import { PlayersDocument } from "../settings/players.js";
import { readWater } from "../terrain/surface/format/formats/water.js";

// Active units of the freight-dispatch scenario. Ambient wildlife, resources
// and scenery belong to the neutral slot. Other mission profiles own their roster.
const garrison = new Set([
  "CommandCenter",
  "SCV",
  "SupplyDepot",
  "Barracks",
  "EngineeringBay",
  "Bunker",
  "Marine",
  "Diamondback",
]);

export async function verifyRailDistrict(
  archive: string,
  drainage: "dry" | "flooded",
  dryCuts: number,
) {
  const [waterBytes, mapInfo, objectBytes] = await Promise.all(
    ["t3Water", "MapInfo", "Objects"].map((component) => readArchiveEntry(archive, component)),
  );
  const script = (await readArchiveEntry(archive, "MapScript.galaxy")).toString("utf8");
  if (
    !script.includes("PlayerSetColorIndex(1, 2, true)") ||
    !script.includes("PlayerSetColorIndex(2, 1, true)")
  )
    throw Error("WORLD_DISTRICT_RUNTIME_COLOR_MISSING");
  if (![1, 2].every((id) => script.includes('PlayerSetRace(' + id + ', "Terr")')))
    throw Error("WORLD_DISTRICT_TERRAN_RACE_MISSING");
  const water = readWater(waterBytes);
  const slots = new PlayersDocument(mapInfo).players;
  const player = slots.find((p) => p.id === 1),
    opponent = slots.find((p) => p.id === 2);
  if (
    !player ||
    player.control !== "User" ||
    player.color !== 2 ||
    player.aiName !== "Terr" ||
    !opponent ||
    opponent.control !== "Computer" ||
    opponent.aiName !== "Terr" ||
    opponent.color !== 1
  )
    throw Error("WORLD_DISTRICT_PLAYER_COLOR_READBACK");
  if (
    drainage === "dry"
      ? water.entryCount !== 0 || water.bodyCount !== 0 || dryCuts === 0
      : water.entryCount === 0
  )
    throw Error("WORLD_DISTRICT_WATER_READBACK");
  const units = new PlacementDocument(objectBytes.toString("utf8"))
    .list()
    .filter((o) => o.kind === "ObjectUnit");
  const counts = (owner: number) => {
    const roster: Record<string, number> = {};
    for (const unit of units.filter((u) => Number(u.attributes.Player ?? 0) === owner)) {
      const type = unit.catalogId ?? "";
      if (!garrison.has(type)) throw Error("WORLD_DISTRICT_UNEXPECTED_UNIT: " + type);
      roster[type] = (roster[type] ?? 0) + 1;
    }
    return roster;
  };
  if (units.some((u) => ![0, 1, 2].includes(Number(u.attributes.Player ?? 0))))
    throw Error("WORLD_DISTRICT_UNEXPECTED_OWNER");
  if (
    units.some(
      (u) =>
        !Number(u.attributes.Player ?? 0) &&
        !["MineralField", "VespeneGeyser"].includes(u.catalogId ?? ""),
    )
  )
    throw Error("WORLD_DISTRICT_UNEXPECTED_NEUTRAL_UNIT");
  const friendly = counts(1),
    hostile = counts(2);
  if (
    friendly.CommandCenter !== 1 ||
    !friendly.SCV ||
    !friendly.Barracks ||
    !friendly.Diamondback ||
    !friendly.Marine ||
    !hostile.CommandCenter ||
    !hostile.Marine
  )
    throw Error("WORLD_DISTRICT_BASE_READBACK");
  return {
    drainage,
    waterRegions: water.entryCount,
    waterBodies: water.bodyCount,
    dryCuts,
    player,
    opponent,
    friendly,
    hostile,
  };
}
