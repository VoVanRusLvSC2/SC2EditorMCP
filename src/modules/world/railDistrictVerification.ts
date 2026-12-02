import { parseTerrainXml } from "../terrain/surface/format/terrain-params.js";
import { HeightMap, TerrainDescriptor } from "../terrain/document.js";
import type { Point2 } from "../terrain/types.js";
import { readArchiveEntry } from "../../archive/archiveAdapter.js";
import { PlacementDocument } from "../placement/document.js";
import { PlayersDocument } from "../settings/players.js";
import { readWater } from "../terrain/surface/format/formats/water.js";
import { gridAreaRows } from "../terrain/geometry.js";
import type { planFreightArchitecture } from "./freightArchitecture.js";

// Active units of the freight-dispatch scenario. Ambient wildlife, resources
// and scenery belong to the neutral slot. Other mission profiles own their roster.
const garrison = new Set([
  "CommandCenter",
  "SCV",
  "SupplyDepot",
  "Barracks",
  "EngineeringBay",
  "Factory",
  "Bunker",
  "Marine",
  "Diamondback",
]);

export async function verifyRailDistrict(
  archive: string,
  drainage: "dry" | "flooded",
  dryCuts: number,
  expectedSigns?: { x: number; y: number; rotation: number }[][],
  terraces?: { route: string; console: Point2; landing: Point2; tower: Point2; ramp: Point2 }[],
  architecture?: ReturnType<typeof planFreightArchitecture>,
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
  if (![1, 2].every((id) => script.includes("PlayerSetRace(" + id + ', "Terr")')))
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
  const objects = new PlacementDocument(objectBytes.toString("utf8")).list();
  const directionSigns = objects.filter(
    (o) => o.kind === "ObjectDoodad" && o.catalogId === "TarsonisArrow",
  );
  if (directionSigns.length > 3) throw Error("WORLD_DISTRICT_EXCESS_DIRECTION_SIGNS");
  if (expectedSigns) {
    const unused = [...expectedSigns];
    for (const sign of directionSigns) {
      const [x, y] = (sign.position ?? "").split(",").map(Number);
      const yaw = Number(sign.attributes.Rotation ?? 0);
      const matched = unused.findIndex((group) =>
        group.some(
          (p) => Math.hypot(p.x - x, p.y - y) < 0.01 && Math.cos(yaw - p.rotation) > 0.9999,
        ),
      );
      if (matched < 0) throw Error("WORLD_DISTRICT_MISPLACED_DIRECTION_SIGN");
      unused.splice(matched, 1);
    }
  }
  const units = objects.filter((o) => o.kind === "ObjectUnit");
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
        !["MineralField", "VespeneGeyser", "SCV", "SupplyDepot", "SensorTower"].includes(u.catalogId ?? ""),
    )
  )
    throw Error("WORLD_DISTRICT_UNEXPECTED_NEUTRAL_UNIT");
  const neutral = units.filter((u) => !Number(u.attributes.Player ?? 0));
  const depots = neutral.filter((u) => u.catalogId === "SupplyDepot");
  const crew = neutral.filter((u) => u.catalogId === "SCV");
  const xy = (u: (typeof units)[number]) => (u.position ?? "").split(",").map(Number);
  if (
    depots.length !== 1 ||
    crew.length !== 2 ||
    crew.some((u) => Math.hypot(xy(u)[0] - xy(depots[0])[0], xy(u)[1] - xy(depots[0])[1]) > 16)
  )
    throw Error("WORLD_DISTRICT_NEUTRAL_STATION_READBACK");
  const signals = neutral.filter(u => u.catalogId === "SensorTower");
  let approachSamples = 0;
  let baseRamps = 0;
  let cliffCells = 0;
  const terrain = terraces || architecture
    ? await Promise.all(["t3Terrain.xml", "t3HeightMap"].map(name => readArchiveEntry(archive, name)))
    : undefined;
  const source = terrain?.[0].toString("utf8");
  const ground = source ? new HeightMap(terrain![1], new TerrainDescriptor(source)) : undefined;
  const ramps = source ? parseTerrainXml(source).ramps ?? [] : [];
  if (architecture) {
    const blocked = await readArchiveEntry(archive, "CellAttribute_Pnp");
    const width = ground!.width - 1;
    for (const base of architecture.bases) for (const { top, landing } of base.gates) {
      const midpoint = { x: (top.x + landing.x) / 2, y: (top.y + landing.y) / 2 };
      if (!ramps.some(({ frames }) => frames.mid &&
        Math.hypot(frames.mid.center[0] - midpoint.x, frames.mid.center[1] - midpoint.y) < .05))
        throw Error("WORLD_DISTRICT_BASE_RAMP_READBACK: " + base.id);
      baseRamps++;
    }
    for (const site of [...architecture.yards, ...architecture.blocks]) {
      for (const prop of site.props) {
        if (!objects.some(object => object.kind === "ObjectDoodad" && object.catalogId === prop.actor &&
          Math.hypot(xy(object)[0] - prop.x, xy(object)[1] - prop.y) < .02 &&
          Math.cos(Number(object.attributes.Rotation ?? 0) - prop.rotation) > .9999))
          throw Error("WORLD_DISTRICT_ARCHITECTURE_ASSET_READBACK: " + site.role + "/" + prop.actor);
      }
    }
    for (const block of architecture.blocks) {
      let raised = 0;
      for (const row of gridAreaRows(block.ledge, 2)) for (let x = row.minX; x < row.maxX; x += 2)
        if ((ground!.mask(x + 1, row.minY + 1) & 255) === 2) raised++;
      if (!raised) throw Error("WORLD_DISTRICT_BLOCK_CLIFF_READBACK: " + block.role);
      cliffCells += raised;
    }
    for (const yard of architecture.yards) {
      const [from, to] = yard.approach.points;
      const dx = to.x - from.x, dy = to.y - from.y, length = Math.hypot(dx, dy), steps = Math.ceil(2 * length);
      for (let i = 0; i <= steps; i++) for (const side of [-1, 0, 1]) {
        const x = from.x + dx * i / steps - side * dy / length;
        const y = from.y + dy * i / steps + side * dx / length;
        const sample = ground!.sample({ x, y });
        if ((sample.mask & 255) !== 1 || sample.slope > .65 || blocked[4 + Math.floor(y) * width + Math.floor(x)] !== 0)
          throw Error("WORLD_DISTRICT_YARD_APPROACH_READBACK: " + yard.role);
        approachSamples++;
      }
    }
  }
  if (terraces) {
    if (signals.length !== terraces.length) throw Error("WORLD_DISTRICT_SIGNAL_COUNT");
    for (const site of terraces) {
      const near=(xy:number[]|undefined,p:Point2)=>!!xy && Math.hypot(xy[0]-p.x,xy[1]-p.y)<.05;
      if (!signals.some(u=>near(xy(u),site.tower)) ||
          !ramps.some(r=>near(r.frames.mid?.center,site.ramp)) ||
          (ground!.sample(site.console).mask&255)!==2 || (ground!.sample(site.landing).mask&255)!==1)
        throw Error("WORLD_DISTRICT_SIGNAL_READBACK: "+site.route);
    }
  }
  const friendly = counts(1),
    hostile = counts(2);
  if (
    friendly.CommandCenter !== 1 ||
    !friendly.SCV ||
    !friendly.Barracks ||
    !friendly.Factory ||
    !friendly.Diamondback ||
    !friendly.Marine ||
    !hostile.CommandCenter ||
    !hostile.Marine
  )
    throw Error("WORLD_DISTRICT_BASE_READBACK");
  return {
    drainage,
    ...(architecture ? { architecture: { yards: architecture.yards.length, blocks: architecture.blocks.length,
      approachSamples, baseRamps, cliffCells } } : {}),
    neutralStation: {
      owner: 0,
      depots: depots.length,
      workers: crew.length,
      position: xy(depots[0]).slice(0, 2),
    },
    signalTowers: signals.length,
    directionSigns: directionSigns.length,
    waterRegions: water.entryCount,
    waterBodies: water.bodyCount,
    dryCuts,
    player,
    opponent,
    friendly,
    hostile,
  };
}
