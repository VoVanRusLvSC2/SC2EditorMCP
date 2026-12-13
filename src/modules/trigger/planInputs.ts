import type { Workspace } from "../../core/workspace.js";
import { StringTableDocument } from "../../core/formats/stringTable.js";
import { inspectRegionXml } from "../placement/regions.js";
import { PlacementDocument } from "../../core/formats/placementDocument.js";
import { collectGuiValues, digest, type GuiText, type GuiRequest } from "./authoring.js";

export async function planLinks(workspace: Workspace, request: GuiRequest) {
  const values = collectGuiValues(request);
  const gamelinks = values.filter((v) => v.kind === "gamelink") as Array<{
    kind: "gamelink";
    domain: string;
    id: string;
  }>;
  const placed = values.filter((v) => v.kind === "unit" || v.kind === "point");
  const regions = values.filter((v) => v.kind === "region");
  let objectsRevision: string | undefined;
  let regionsRevision: string | undefined;
  if (placed.length) {
    const raw = (await workspace.readRaw("Objects")).text,
      objects = new PlacementDocument(raw);
    if (objects.validate().some((d) => d.severity === "error"))
      throw new Error("GUI_OBJECTS_INVALID");
    const byId = new Map(objects.list().map((object) => [object.id, object.kind]));
    for (const value of placed) {
      const kind = value.kind === "unit" ? "ObjectUnit" : "ObjectPoint";
      if (byId.get(value.objectId) !== kind)
        throw new Error(
          "GUI_PLACED_" + value.kind.toUpperCase() + "_UNRESOLVED: " + value.objectId,
        );
    }
    objectsRevision = digest(raw);
  }
  if (regions.length) {
    const source = await workspace.readRaw("Regions");
    const ids = new Set(
      source.exists || source.staged
        ? inspectRegionXml(source.text).map((region) => region.id)
        : [],
    );
    for (const region of regions)
      if (!ids.has(region.regionId)) throw Error("GUI_REGION_UNRESOLVED: " + region.regionId);
    regionsRevision = digest(source.text);
  }

  return { gamelinks, objectsRevision, regionsRevision };
}

export async function planLocalizedText(
  workspace: Workspace,
  files: string[],
  names: GuiText[],
  texts: GuiText[],
) {
  const strings = new Map<string, string>(),
    stringRevisions = new Map<string, string>();
  const stringFiles = [...files];
  if ((names.length || texts.length) && !stringFiles.length)
    stringFiles.push("enUS.SC2Data/LocalizedData/TriggerStrings.txt");
  const requestedLocales = new Set(
    [...names, ...texts].flatMap((n) => Object.keys(n.translations ?? {})),
  );
  for (const locale of requestedLocales)
    if (!stringFiles.some((f) => f.startsWith(locale + ".SC2Data/")))
      stringFiles.push(locale + ".SC2Data/LocalizedData/TriggerStrings.txt");
  for (const file of [...new Set(stringFiles)]) {
    if (
      /^Base\.SC2Data\//i.test(file) ||
      !/^[a-z]{4}\.SC2Data\/LocalizedData\/TriggerStrings\.txt$/i.test(file)
    )
      throw new Error("GUI_STRING_FILE_SCOPE_INVALID");
    const source = (await workspace.readRaw(file)).text,
      table = new StringTableDocument(source);
    stringRevisions.set(file, digest(source));
    const locale = file.slice(0, 4);
    table.setMany(
      [...names, ...texts].map((entry) => ({
        key: entry.key,
        value: entry.translations?.[locale] ?? entry.value,
      })),
    );
    strings.set(file, table.source);
    if (texts.length) {
      const gameFile = file.replace(/TriggerStrings\.txt$/, "GameStrings.txt"),
        gameSource = (await workspace.readRaw(gameFile)).text,
        gameTable = new StringTableDocument(gameSource);
      stringRevisions.set(gameFile, digest(gameSource));
      for (const entry of texts)
        gameTable.set(entry.key, entry.translations?.[locale] ?? entry.value);
      strings.set(gameFile, gameTable.source);
    }
  }

  return { strings, stringRevisions };
}
