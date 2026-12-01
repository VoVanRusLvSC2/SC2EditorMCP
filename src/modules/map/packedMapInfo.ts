import { Reader } from "../document/codecs/metadata.js";
import { PlayersDocument } from "../settings/players.js";
import { legacyMapInfoPrefix } from "./mapInfo.js";

/** Read the serialized v39 tail after the existing player and start-location reader. */
export function inspectPackedMapInfo(bytes: Buffer) {
  const legacy = legacyMapInfoPrefix(bytes);
  if (legacy) return { status: "partial" as const, ...legacy, reason: "LEGACY_MAPINFO_PREFIX_ONLY" };
  if (bytes.length < 8) return { status: "invalid" as const, reason: "TRUNCATED_MAPINFO" };
  if (bytes.readUInt32LE(0) !== 0x4d617049)
    return { status: "invalid" as const, reason: "INVALID_MAPINFO_MAGIC" };
  const version = bytes.readUInt32LE(4);
  if (version !== 39)
    return { status: "unsupported" as const, version, reason: "UNSUPPORTED_MAPINFO_VERSION_OR_PREFIX" };
  if (bytes.length < 28) return { status: "invalid" as const, version, reason: "TRUNCATED_MAPINFO" };
  try {
    const players = new PlayersDocument(bytes);
    const reader = new Reader(bytes);
    reader.offset = players.tableEnd + 4 + 4 * players.startLocationIds.length;

    const readWords = (max: number, signed: boolean) => {
      const count = reader.u32();
      if (count > max) throw new Error("INVALID_MAPINFO_TEAM_DATA_COUNT");
      const words = reader.take(count * 4);
      return Array.from({ length: count }, (_, index) =>
        signed ? words.readInt32LE(index * 4) : words.readUInt32LE(index * 4));
    };
    const readBitCount = () => {
      const count = reader.u32();
      const storedBits = reader.u32();
      if (count > 256 || storedBits > 256) throw new Error("INVALID_MAPINFO_TEAM_BIT_COUNT");
      reader.take(Math.ceil(storedBits / 8));
      return count;
    };

    const allianceBitCount = readBitCount();
    const teamSlotIds = readWords(256, false);
    const teamTypes = readWords(255, true);
    const enemyBitCount = readBitCount();
    const lightingType = reader.u32();
    if (lightingType > 3) throw new Error("INVALID_MAPINFO_LIGHTING_TYPE");
    reader.take([0, 8, 4, 8][lightingType]);
    const cameraType = reader.u32();
    if (cameraType > 2) throw new Error("INVALID_MAPINFO_CAMERA_TYPE");
    const cameraRect = {
      left: reader.take(4).readInt32LE(),
      bottom: reader.take(4).readInt32LE(),
      right: reader.take(4).readInt32LE(),
      top: reader.take(4).readInt32LE(),
    };
    reader.end();

    return {
      status: "checked" as const,
      version: players.core.version,
      cells: [players.core.width, players.core.height],
      playableBounds: players.core.playableBounds,
      camera: { type: cameraType, storedBounds: cameraRect },
      players: players.players.map(({ id, control, team, startLocation }) => ({ id, control, team, startLocation })),
      startLocationIds: players.startLocationIds,
      teams: { slotIds: teamSlotIds, types: teamTypes, allianceBitCount, enemyBitCount },
      integrityHash: players.core.integrityHash.toString(),
    };
  } catch (error) {
    return { status: "invalid" as const, version, reason: error instanceof Error ? error.message : String(error) };
  }
}
