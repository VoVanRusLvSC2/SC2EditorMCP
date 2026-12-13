import type {Workspace} from "../../core/workspace.js";
import {StringTableDocument} from "../text/stringTable.js";
export async function localizedNames(workspace: Workspace, files: string[]) {
    const table = new Map<string, string>();
    for (const file of files) {
      const raw = await workspace.readRaw(file);
      for (const entry of new StringTableDocument(raw.text).list(undefined, 100000))
        if (!table.has(entry.key)) table.set(entry.key, entry.value);
    }
    return table;
  }
export async function labelTables(workspace:Workspace,files:string[]) {
    const localized = new Map<string, Map<string, string>>();
    for (const file of files) {
      const locale = file.slice(0, 4).toLowerCase(),
        entries = new Map<string, string>();
      const raw = await workspace.readRaw(file);
      for (const item of new StringTableDocument(raw.text).list(undefined, 100000))
        entries.set(item.key, item.value);
      localized.set(locale, entries);
    }
return localized;
}
