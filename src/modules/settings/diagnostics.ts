import path from "node:path";
import { scanXml } from "../../core/xmlScanner.js";
import { PlayersDocument } from "./players.js";
import { AttributesDocument } from "./attributes.js";
import type { SettingsWorkspace } from "./workspace.js";
import type { SettingsOperation } from "./schemas.js";

interface Diagnostic {
  component: string;
  code: string;
  detail: string;
  severity: "error" | "warning" | "unknown";
}
type Reference = {
  component: "CustomAI" | "Objects";
  id?: string;
  field: string;
  playerId: number | null;
  value: string;
};
type PlayerChange = Extract<SettingsOperation, { op: "player.set" }>;
type Filter = { directory?: string; playerId?: number; offset?: number; limit?: number };
function page<T>(items: T[], { offset = 0, limit = 50 }: Filter) {
  return {
    items: items.slice(offset, offset + limit),
    offset,
    total: items.length,
    nextOffset: offset + limit < items.length ? offset + limit : null,
  };
}
export function checkAttributes(doc: AttributesDocument) {
  const issues: Diagnostic[] = [];
  const report = (code: string, detail: string, severity: Diagnostic["severity"] = "error") =>
    issues.push({ component: "Attributes", code, detail, severity });
  const summary = doc.inspect();
  const definitions = new Map(
    summary.attributes.map((a) => [String(a.id), doc.attributeDetails(a.id)]),
  );
  function checkDefaults(
    label: string,
    rows: ReturnType<AttributesDocument["defaults"]>,
    type?: string,
    values?: Set<string | undefined>,
  ) {
    const slots = new Set<string>();
    for (const row of rows) {
      const slot = row.slot;
      if (slots.has(slot)) report("DUPLICATE_DEFAULT_SLOT", label + "/" + slot);
      slots.add(slot);
      if (slot !== "Global" && !/^(?:\d|1[0-5])$/.test(slot))
        report("UNKNOWN_DEFAULT_SLOT", label + "/" + slot, "unknown");
      if ((type === "Global" && slot !== "Global") || (type === "Player" && slot === "Global"))
        report("DEFAULT_SCOPE_MISMATCH", label + "/" + slot);
      if (values && !values.has(row.valueId))
        report("DEFAULT_VALUE_MISSING", label + "/" + row.valueId);
    }
  }
  for (const [id, d] of definitions) {
    const values = new Set(d.values.map((v) => v.id));
    if (values.size !== d.values.length) report("DUPLICATE_VALUE", id);
    checkDefaults("Attribute " + id, d.defaults, d.type, values);
  }
  for (const v of summary.variants) {
    const variant = doc.variantDetails(v.id);
    const seen = new Set<string>();
    for (const binding of variant.attributes) {
      const key = binding.namespace + "/" + binding.id,
        label = "Variant " + v.id + "/" + key;
      if (seen.has(key)) report("DUPLICATE_VARIANT_BINDING", label, "warning");
      seen.add(key);
      // An external attribute ID can coincide with a map-defined ID. Never join on ID alone.
      checkDefaults(label, binding.defaults);
      if (!binding.namespace || !binding.id) report("UNKNOWN_VARIANT_BINDING", label, "unknown");
    }
  }
  return issues;
}

function readReferences(
  component: Reference["component"],
  text: string,
  issues: Diagnostic[],
  refs: Reference[],
  starts: Map<number, number>,
) {
  const tree = scanXml(text);
  if (tree.rootIds.length !== 1 || tree.diagnostics.some((d) => d.severity === "error")) {
    issues.push({
      component,
      code: "INVALID_COMPONENT_XML",
      detail: "Cannot reliably read references",
      severity: "error",
    });
    return false;
  }
  const root = tree.nodes[tree.rootIds[0]];
  if (root.tag !== (component === "Objects" ? "PlacedObjects" : "AIData")) {
    issues.push({
      component,
      code: "UNKNOWN_COMPONENT_ROOT",
      detail: root.tag,
      severity: "unknown",
    });
    return false;
  }
  for (const n of tree.nodes) {
    if (component === "Objects") {
      if (n.tag === "ObjectPoint" && n.attrs.Type === "StartLoc") {
        const id = Number(n.attrs.Id);
        starts.set(id, (starts.get(id) ?? 0) + 1);
      }
      if (n.tag !== "ObjectUnit" || n.attrs.Player === undefined) continue;
    } else if (!["SourcePlayer", "TargetPlayer"].includes(n.tag)) continue;
    const parent = n.parentId === null ? undefined : tree.nodes[n.parentId];
    const value =
      component === "Objects"
        ? n.attrs.Player
        : (n.attrs.Value ?? n.attrs.value ?? text.slice(n.startTagEnd, n.endTagStart).trim());
    refs.push({
      component,
      field: component === "Objects" ? "Player" : n.tag,
      id: component === "Objects" ? n.attrs.Id : parent?.attrs.Id,
      value,
      playerId: /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : null,
    });
  }
  return true;
}
export async function inspectSettings(
  settings: SettingsWorkspace,
  mode: "validate" | "references" | "impact",
  args: Filter,
  change?: PlayerChange,
) {
  const directory = args.directory ?? "";
  const issues: Diagnostic[] = [],
    refs: Reference[] = [],
    starts = new Map<number, number>();
  const components: Record<string, string> = {};
  let original: PlayersDocument | undefined;
  try {
    original = await settings.players(directory);
    components.MapInfo = "v39";
  } catch (error) {
    const detail = String(error);
    const unknown = /UNSUPPORTED|VERSION/.test(detail);
    components.MapInfo = unknown ? "unsupported" : "unreadable";
    issues.push({
      component: "MapInfo",
      severity: unknown ? "unknown" : "error",
      code: "MAPINFO_UNAVAILABLE",
      detail,
    });
  }
  let players = original;
  if (change && original) players = new PlayersDocument(original.patch(change));
  const slots = new Map(players?.players.map((p) => [p.id, p]));
  for (const file of ["Objects", "CustomAI", "Attributes"] as const) {
    try {
      const raw = await settings.workspace.readRaw(path.join(directory, file));
      components[file] = raw.staged ? "draft" : raw.exists ? "saved" : "absent";
      if (!raw.exists && !raw.staged) continue;
      if (file === "Attributes") issues.push(...checkAttributes(new AttributesDocument(raw.text)));
      else if (!readReferences(file, raw.text, issues, refs, starts))
        components[file] = "unreadable";
    } catch (e) {
      components[file] = "unreadable";
      issues.push({
        component: file,
        severity: "unknown",
        code: "COMPONENT_UNREADABLE",
        detail: String(e),
      });
    }
  }
  if (players) {
    const ids = new Set(players.startLocationIds);
    for (const id of ids) {
      if (["absent", "unreadable"].includes(components.Objects))
        issues.push({
          component: "Objects",
          code: "START_LOCATION_UNCHECKED",
          detail: String(id),
          severity: "unknown",
        });
      else if (starts.get(id) !== 1)
        issues.push({
          component: "Objects",
          code: starts.has(id) ? "START_LOCATION_AMBIGUOUS" : "START_LOCATION_MISSING",
          detail: String(id),
          severity: "error",
        });
    }
    for (const p of players.players)
      if (p.startLocation && !ids.has(p.startLocation))
        issues.push({
          component: "MapInfo",
          code: "START_NOT_REGISTERED",
          detail: p.id + " -> " + p.startLocation,
          severity: "warning",
        });
  }
  const links = refs.map((ref) => {
    const id = ref.playerId;
    const control = id === null ? undefined : slots.get(id)?.control;
    const status =
      id === null || !players
        ? "unknown"
        : id > 16
          ? "invalid"
          : !control
            ? "missing"
            : control === "None"
              ? "disabled"
              : "resolved";
    if (status !== "resolved")
      issues.push({
        component: ref.component,
        code: "PLAYER_" + status.toUpperCase(),
        detail: (ref.id ?? "?") + "." + ref.field + " -> " + ref.value,
        severity:
          status === "unknown"
            ? "unknown"
            : status === "disabled" || (status === "missing" && ref.component === "Objects")
              ? "warning"
              : "error",
      });
    return { ...ref, control, status };
  });
  const target = change?.playerId ?? args.playerId;
  const selected = links.filter((link) => target === undefined || link.playerId === target);
  const errors = issues.filter((d) => d.severity === "error").length;
  const pending = issues.filter((d) => d.severity === "unknown").length;
  const before = original?.players.find((p) => p.id === target),
    after = target === undefined ? undefined : slots.get(target);
  return {
    directory,
    components,
    scope:
      "MapInfo v39, ObjectUnit.Player, StartLoc, literal CustomAI slots and local defaults. External namespaces, scripts and alliances are not resolved.",
    errors,
    unknown: pending,
    ...(mode === "validate"
      ? {
          valid: errors ? false : pending ? null : true,
          passed: errors ? false : pending ? null : true,
          players: players?.players.length,
          startLocationIds: players?.startLocationIds,
        }
      : {}),
    ...(mode === "impact"
      ? {
          dryRun: true,
          before,
          after,
          affected: selected.length,
          requiresReview:
            !after ||
            Boolean(errors || pending || (before?.control !== after.control && selected.length)),
        }
      : {}),
    ...(mode === "validate" ? {} : { references: page(selected, args) }),
    diagnostics: page(issues, args),
  };
}
