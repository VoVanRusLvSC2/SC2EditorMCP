import { promises as fs } from "node:fs";
import path from "node:path";
import { PlacementDocument } from "../placement/document.js";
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
      return {
        ramps: descriptor.ramps.map((ramp) => JSON.stringify(ordered(ramp))).sort(),
        slots: { sets: descriptor.tileSets, textures: descriptor.textures },
        doodads: new PlacementDocument(objects).list()
          .filter((object) => object.kind === "ObjectDoodad")
          .map(({ attributes, flags }) => {
            const placement = ordered(attributes).filter(([name]) => name !== "Id");
            return JSON.stringify([placement, ordered(flags)]);
          })
          .sort(),
      };
    }),
  );
  const sameFile = async (name: string) => {
    const [before, after] = await Promise.all(
      [sourceDir, generatedDir].map((dir) => fs.readFile(path.join(dir, name))),
    );
    return before.equals(after);
  };
  const [heights, cliffs, cellFlags, textureMasks, fluff] = await Promise.all(
    ["t3HeightMap", "t3SyncCliffLevel", "t3CellFlags", "t3TextureMasks", "t3FluffDoodad"].map(sameFile),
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
  };
  return {
    exact: heights && cliffs && cellFlags && result.ramps.exact && result.textures.slots &&
      textureMasks && result.doodads.exact && fluff,
    components: result,
  };
}
