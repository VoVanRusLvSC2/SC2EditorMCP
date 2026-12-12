import { research } from "../integrations/encounter.js";
import type { SchemaRegistry } from "../schema/schemaRegistry.js";

// Targeted regression cases informed by Talv's 96921 S2C research (see CREDITS.md).
// Optional comparison only. Never change the validation schema for a different build.
const cases: [string, string[], boolean][] = [
  ["CommandButton", ["ChargeLabel", "CooldownFinishedImage", "CooldownLabel"], false],
  ["ContextMenu", ["Menu"], false],
  ["GameResultDialog", ["FlashFrame"], false],
  ["PageSelectorAdvanced", ["DecrementButton", "IncrementButton"], true],
  ["StandardDialog", ["BackgroundFrame"], false],
  ["TechTreeStructureFrame", ["UnitListContainerFrame"], true],
  ["TextListBoxItem", ["ItemLabel"], false],
  ["TextTooltipListBoxItem", ["ItemLabel"], false],
  ["TextTreeViewItem", ["ItemLabel"], false],
  [
    "UnitButton",
    ["CooldownImage", "IndicatorBackgroundImage", "IndicatorLineImage", "InfoLabel"],
    true,
  ],
  ["UnitStatusBuffDebuffElement", ["DebuffLabel"], false],
];

type Options = {
  section: "selected" | "hookups" | "properties";
  offset: number;
  limit: number;
  differencesOnly: boolean;
};
export function reviewProfile(
  schema: SchemaRegistry,
  type?: string,
  paths?: string[],
  options?: Options,
) {
  const ref = research();
  const source = { state: ref.state, revision: ref.revision, build: 96921 };
  if (options && options.section !== "selected") {
    const { section, offset, limit, differencesOnly } = options;
    const frame = type ? schema.getFrameType(type) : undefined;
    const match = (name: string) => !type || name.toLowerCase() === type.toLowerCase();
    const rows =
      section === "hookups"
        ? ref.data?.hookups
            .filter(([name]) => match(name))
            .map(([name, path, required, restricted]) => {
              const declared = schema
                .getFrameType(name)
                ?.hookups.find((h) => h.path.toLowerCase() === path.toLowerCase())?.required;
              return {
                type: name,
                path,
                restricted,
                requiredBySchema: declared,
                requiredInReference: required,
                differs:
                  declared === undefined || required === null ? undefined : declared !== required,
                presentLocally: paths?.some((p) => p.toLowerCase() === path.toLowerCase()),
              };
            })
        : ref.data?.properties
            .filter(([name]) => match(name) || name === frame?.classType)
            .map(([name, property, readonly, valueType, restricted]) => {
              const declared = schema.frameClasses
                .get(name)
                ?.properties.find((p) => p.name === property)?.readonly;
              return {
                className: name,
                property,
                restricted,
                valueType,
                schemaReadOnly: declared,
                reportedReadOnlyInReference: readonly,
                differs: declared === undefined ? undefined : declared !== readonly,
              };
            });
    const filtered = rows?.filter((r) => !differencesOnly || r.differs);
    return {
      source,
      mode: "advisory",
      section,
      total: filtered?.length,
      examined: rows?.length,
      differences: rows?.filter((r) => r.differs).length,
      unknown: rows?.filter((r) => r.differs === undefined).length,
      rows: filtered?.slice(offset, offset + limit) ?? [],
      next: filtered && offset + limit < filtered.length ? offset + limit : null,
      scope:
        "96921 S2C versus bundled schema. Own class properties only. Unknown flags are excluded from differences. Local child paths exclude templates.",
    };
  }
  return reviewHookups(schema, type, paths);
}
export function reviewHookups(schema: SchemaRegistry, type?: string, paths?: string[]) {
  const ref = research();
  const source = { state: ref.state, revision: ref.revision, build: 96921 };
  const rows = cases
    .filter(([t]) => !type || t.toLowerCase() === type.toLowerCase())
    .flatMap(([name, keys, required]) => {
      const t = schema.getFrameType(name);
      return keys.map((path) => {
        const declared = t?.hookups.find(
          (h) => h.path.toLowerCase() === path.toLowerCase(),
        )?.required;
        const observed =
          ref.data?.hookups.find(([n, p]) => n === name && p === path)?.[2] ?? required;
        return {
          type: name,
          path,
          requiredBySchema: declared,
          requiredInReference: observed,
          differs: declared === undefined ? undefined : declared !== observed,
          presentLocally: paths?.some((p) => p.toLowerCase() === path.toLowerCase()),
        };
      });
    });
  const progressProperties =
    !type || type.toLowerCase() === "progressbar"
      ? ["Value", "MaxValue", "MinValue"].map((name) => ({
          name,
          reportedReadOnlyInReference:
            ref.data?.properties.find(([c, p]) => c === "CProgressBar" && p === name)?.[2] ?? false,
          schemaReadOnly: schema.frameClasses
            .get("CProgressBar")
            ?.properties.find((p) => p.name === name)?.readonly,
        }))
      : [];
  return {
    source,
    reference: "SC2 5.0.15.96921 S2C",
    mode: "advisory",
    rows,
    progressProperties,
    scope:
      "Selected differences only. Local children exclude inherited templates. Validate the complete layout and check rendering in the target client.",
  };
}
