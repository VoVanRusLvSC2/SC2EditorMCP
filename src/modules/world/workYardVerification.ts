import { readArchiveEntry } from "../../archive/archiveAdapter.js";
import { PlacementDocument } from "../../core/formats/placementDocument.js";
import { parseState } from "../terrain/operations.js";
import type { HeightMap } from "../terrain/document.js";
import type { TerrainVisibility } from "../../core/formats/terrainVisibility.js";
import type { WorkYard } from "./workYards.js";

type Props = WorkYard["props"];
type Objects = ReturnType<PlacementDocument["list"]>;

export function verifyWorkYardObjects(objects: Objects, props: Props, site: string) {
  for (const prop of props) {
    if (!objects.some(object => {
      if (object.kind !== "ObjectDoodad" || object.catalogId !== prop.actor) return false;
      const [x, y] = (object.position ?? "").split(",").map(Number);
      return Math.hypot(x - prop.x, y - prop.y) < .02 &&
        Math.cos(Number(object.attributes.Rotation ?? 0) - prop.rotation) > .9999;
    })) throw Error("WORLD_WORK_YARD_ASSET_READBACK: " + site + "/" + prop.actor);
  }
}

export function verifyWorkYardApproach(
  yard: WorkYard, ground: HeightMap, blocked: Buffer, visibility?: TerrainVisibility,
) {
  const width = ground.width - 1;
  const [from, to] = yard.approach.points;
  const dx = to.x - from.x, dy = to.y - from.y, length = Math.hypot(dx, dy), steps = Math.ceil(2 * length);
  let samples = 0;
  for (let i = 0; i <= steps; i++) for (const side of [-1, 0, 1]) {
    const x = from.x + dx * i / steps - side * dy / length;
    const y = from.y + dy * i / steps + side * dx / length;
    const sample = ground.sample({ x, y });
    const cx = Math.floor(x), cy = Math.floor(y);
    if ((sample.mask & 255) !== 1 || sample.slope > .65 || blocked[4 + cy * width + cx] !== 0 ||
      ((visibility?.raw(cx, cy) ?? 0) & 5))
      throw Error("WORLD_WORK_YARD_APPROACH_READBACK: " + yard.role + "/" + yard.street);
    samples++;
  }
  return samples;
}

export async function verifyWorkYardArchive(archive: string, yards: readonly WorkYard[]) {
  const names = ["t3Terrain.xml", "t3HeightMap", "t3CellFlags", "CellAttribute_Pnp", "Objects"];
  const files = new Map(await Promise.all(names.map(async name => [name, await readArchiveEntry(archive, name)] as const)));
  const { heights, visibility } = parseState(files);
  const objects = new PlacementDocument(files.get("Objects")!.toString("utf8")).list();
  return yards.map(yard => {
    verifyWorkYardObjects(objects, yard.props, yard.role);
    return { street: yard.street, approachSamples: verifyWorkYardApproach(yard, heights, files.get("CellAttribute_Pnp")!, visibility) };
  });
}
