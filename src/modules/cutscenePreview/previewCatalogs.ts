import { promises as fs } from "node:fs";
import { scanXml } from "../../core/xmlScanner.js";
import { modelTokens, modelScaleValue, type ModelEntry } from "./modelCatalog.js";

import { sha, type PreviewResources } from "./previewResources.js";

export async function collectPreviewCatalogs({
  workspace,
  scene,
  packages,
  readGame,
}: PreviewResources) {
  const lightTexts: string[] = [],
    gameUiTexts: string[] = [];
  for (const pack of packages)
    try {
      gameUiTexts.push(
        (await readGame(pack + "/base.sc2data/gamedata/gameuidata.xml")).toString("utf8"),
      );
    } catch (e) {
      if (String(e).includes("BUILD_CHANGED")) throw e;
      scene.issues.push({ code: "LOOKAT_CATALOG_UNAVAILABLE", detail: pack });
    }
  for (const pack of packages)
    try {
      lightTexts.push(
        (await readGame(pack + "/base.sc2data/gamedata/lightdata.xml")).toString("utf8"),
      );
    } catch (e) {
      if (String(e).includes("BUILD_CHANGED")) throw e;
      scene.issues.push({ code: "LIGHT_CATALOG_UNAVAILABLE", detail: pack });
    }
  const catalogRefs: Array<{ file: string; sha256: string }> = [];
  const catalogs = new Map<string, ModelEntry>();
  const addCatalog = (text: string) => addModelCatalog(catalogs, text);
  for (const pack of packages)
    try {
      addCatalog((await readGame(pack + "/base.sc2data/gamedata/modeldata.xml")).toString("utf8"));
    } catch (e) {
      if (String(e).includes("BUILD_CHANGED")) throw e;
      scene.issues.push({ code: "MODEL_CATALOG_UNAVAILABLE", detail: pack + ": " + String(e) });
    }
  try {
    const files = await localCatalogFiles(workspace);
    if (files.length > 96) throw new Error("CUTSCENE_PREVIEW_CATALOG_BUDGET");
    for (const name of files) {
      const file = "Base.SC2Data/GameData/" + name,
        r = await workspace.readRaw(file);
      if (Buffer.byteLength(r.text) > 4 * 1024 * 1024)
        throw new Error("CUTSCENE_PREVIEW_CATALOG_BUDGET");
      addCatalog(r.text);
      if (r.text.includes("<CLight")) lightTexts.push(r.text);
      if (r.text.includes("<LookAtTypes")) gameUiTexts.push(r.text);
      catalogRefs.push({ file, sha256: sha(r.text) });
      scene.references.push({ file, sha256: sha(r.text), size: Buffer.byteLength(r.text) });
    }
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }

  return { catalogRefs, catalogs, gameUiTexts, lightTexts };
}

export function addModelCatalog(catalogs: Map<string, ModelEntry>, text: string) {
  const parsed = scanXml(text);
  if (parsed.diagnostics.some((d) => d.severity === "error"))
    throw new Error("CUTSCENE_PREVIEW_CATALOG_XML");
  for (const n of parsed.nodes.filter((n) => n.tag === "CModel" && n.attrs.id)) {
    const own = n.childIds.map((id) => parsed.nodes[id]).find((c) => c.tag === "Model"),
      previous = catalogs.get(n.attrs.id);
    catalogs.set(n.attrs.id, {
      scaleMin:
        modelScaleValue(
          n.childIds.map((id) => parsed.nodes[id]).find((c) => c.tag === "ScaleMin")?.attrs.value,
        ) ?? previous?.scaleMin,
      scaleMax:
        modelScaleValue(
          n.childIds.map((id) => parsed.nodes[id]).find((c) => c.tag === "ScaleMax")?.attrs.value,
        ) ?? previous?.scaleMax,
      tokens: { ...previous?.tokens, ...modelTokens(text, n) },
      parent: n.attrs.parent ?? previous?.parent,
      model: own?.attrs.value ?? previous?.model,
      facial:
        n.childIds.map((id) => parsed.nodes[id]).find((c) => c.tag === "FacialController")?.attrs
          .value ?? previous?.facial,
      required: [
        ...(previous?.required ?? []),
        ...n.childIds
          .map((id) => parsed.nodes[id])
          .filter((c) => c.tag === "RequiredAnims")
          .flatMap((c) => (c.attrs.value ? [c.attrs.value] : [])),
      ],
      optional: [
        ...(previous?.optional ?? []),
        ...n.childIds
          .map((id) => parsed.nodes[id])
          .filter((c) => c.tag === "OptionalAnims")
          .flatMap((c) => (c.attrs.value ? [c.attrs.value] : [])),
      ],
    });
  }
}

// Read the same component set in catalogue queries, dialogue validation and preview.
// A newly staged catalog does not yet have a directory entry on disk.
export async function localCatalogFiles(workspace: PreviewResources["workspace"]) {
  const dir = workspace.resolveUserPath("Base.SC2Data/GameData");
  const names = await fs.readdir(dir).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  const local = names.filter((name) => name.toLowerCase().endsWith(".xml"));
  const paths = new Map(local.map((name) => [name.toLowerCase(), name]));
  for (const file of workspace.draftFiles()) {
    const name = /^Base\.SC2Data[\\/]GameData[\\/]([^\\/]+\.xml)$/i.exec(file)?.[1];
    if (name) paths.set(name.toLowerCase(), name);
  }
  return [...paths.values()].sort();
}
