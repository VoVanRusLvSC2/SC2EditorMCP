import { promises as fs } from "node:fs";
import path from "node:path";
import { PlacementDocument } from "../../core/formats/placementDocument.js";
import { TerrainDescriptor } from "../terrain/document.js";

const ordered = (attributes: Record<string, string>) =>
  Object.entries(attributes).sort(([a], [b]) => a.localeCompare(b));

export async function compareWorldArchives(sourceDir: string, generatedDir: string) {
  const [source, generated] = await Promise.all(
    [sourceDir, generatedDir].map(async (dir) => {
      const [terrain, objects] = await Promise.all(
        ["t3Terrain.xml", "Objects"].map((name) => fs.readFile(path.join(dir, name), "utf8")),
      );
      const descriptor = new TerrainDescriptor(terrain);
      const placements = new PlacementDocument(objects).list();
      const byKind = (kind: string) => placements.filter(object => object.kind === kind)
        .map(({ attributes, flags }) => JSON.stringify([ordered(attributes).filter(([name]) => name !== "Id"), ordered(flags)]))
        .sort();
      return {
        ramps: descriptor.ramps.map((ramp) => JSON.stringify(ordered(ramp))).sort(),
        slots: { sets: descriptor.tileSets, textures: descriptor.textures },
        doodads: byKind("ObjectDoodad"),
        units: byKind("ObjectUnit"),
        terrainObjects: descriptor.parsed.nodes.filter(node => node.tag === "cliffDoodad")
          .map(node => JSON.stringify(ordered(node.attrs))).sort(),
      };
    }),
  );
  const sameFile = async (name: string, optional = false) => {
    const read = async (dir: string) => fs.readFile(path.join(dir, name)).catch(error => {
      if (optional && error.code === "ENOENT") return undefined;
      throw error;
    });
    const [before, after] = await Promise.all(
      [sourceDir, generatedDir].map(read),
    );
    return before ? !!after && before.equals(after) : after === undefined;
  };
  const [heights, cliffs, cellFlags, textureMasks, fluff] = await Promise.all(
    ["t3HeightMap", "t3SyncCliffLevel", "t3CellFlags", "t3TextureMasks", "t3FluffDoodad"].map(name => sameFile(name)),
  );
  const result = {
    heights,
    cliffs,
    cellFlags,
    ramps: {
      exact: JSON.stringify(source.ramps) === JSON.stringify(generated.ramps),
      sourceCount: source.ramps.length,
      generatedCount: generated.ramps.length,
    },
    textures: {
      slots: JSON.stringify(source.slots) === JSON.stringify(generated.slots),
      masks: textureMasks,
    },
    doodads: {
      exact: JSON.stringify(source.doodads) === JSON.stringify(generated.doodads),
      sourceCount: source.doodads.length,
      generatedCount: generated.doodads.length,
      fluff,
    },
    units: {
      exact: JSON.stringify(source.units) === JSON.stringify(generated.units),
      sourceCount: source.units.length, generatedCount: generated.units.length,
    },
    terrainObjects: JSON.stringify(source.terrainObjects) === JSON.stringify(generated.terrainObjects),
    pathing: Object.fromEntries(await Promise.all(["CellAttribute_Pnp", "CellAttribute_Pcl", "CellAttribute_Pwd"]
      .map(async name => [name, await sameFile(name, true)] as const))),
    water: await sameFile("t3Water", true),
  };
  return {
    exact: heights && cliffs && cellFlags && result.ramps.exact && result.textures.slots &&
      textureMasks && result.doodads.exact && fluff && result.units.exact && result.terrainObjects &&
      result.water && Object.values(result.pathing).every(Boolean),
    components: result,
  };
}
