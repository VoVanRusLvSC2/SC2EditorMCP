import { build } from "esbuild";
import { copyFile } from "node:fs/promises";
import { createRequire } from "node:module";
import process from "node:process";
import path from "node:path";

const [, , source, outfile] = process.argv;
await build({
  absWorkingDir: source,
  stdin: {
    resolveDir: path.join(source, "starcraft2/modules/data"),
    contents: `
      export { analyzeStarcraft2GraphIsolation } from './services/editing/graph-isolation.js'
      export { entityCard, cardGraphOfCatalog } from './codecs/sc2data/src/entity-cards.ts'
      export { TypedCatalog } from './shared/catalog-engine/sc2-catalog/index.ts'
      export { createBuiltinRegistry } from './shared/catalog-engine/sc2-schema/index.ts'
      export { parseCatalogXml } from './shared/catalog-engine/xml/index.ts'
    `,
  },
  bundle: true,
  plugins: [
    {
      name: "codec-facts-only",
      setup(builder) {
        builder.onResolve({ filter: /^@modkit\/codec-kit$/ }, () => ({
          path: "codec-exports",
          namespace: "selected",
        }));
        builder.onLoad({ filter: /.*/, namespace: "selected" }, () => ({
          resolveDir: path.join(source, "node_modules/@modkit/codec-kit/dist"),
          contents: "export * from './subject-facts.js'; export {getLogger} from './logging.js';",
        }));
      },
    },
  ],
  minify: true,
  legalComments: "inline",
  platform: "node",
  target: "node22",
  outfile,
});
const parser = createRequire(path.join(source, "package.json")).resolve("@rgrove/parse-xml");
await copyFile(
  path.resolve(path.dirname(parser), "../LICENSE"),
  path.join(path.dirname(outfile), "licenses/parse-xml-LICENSE"),
);
