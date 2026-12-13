import type { WorldSpec } from "./plan.js";
import type { ReferenceRule } from "./sceneEvidence.js";

export function siteReference(spec: WorldSpec, id: string) {
  const scene = spec.architecture?.sites[id]?.composition;
  const zone = spec.zones.find((z) => z.id === id);
  return {
    site: id,
    tileSet: zone?.tileSet,
    biome: zone?.biome,
    role: scene?.role,
    environment: scene?.surroundings,
    source: scene?.source,
    revision: scene?.revision,
    declared: scene?.evidence ?? "unknown",
  };
}

export function matchReferences(
  spec: WorldSpec,
  rules: ReferenceRule[],
  pinned: (rules: ReferenceRule[], id: string) => string,
) {
  const catalog = spec.architecture?.referenceMode;
  const sites = spec.zones.map(({ id }) => {
    const site = siteReference(spec, id);
    if (site.declared === "author") return { ...site, status: "author" as const };
    const source =
      site.declared === "measured" &&
      rules.find((r) => r.id === site.source && r.role === site.role);
    if (!source) return { ...site, status: "unknown" as const };
    const isPinned =
      source.revision !== site.revision && pinned(rules, source.id) === site.revision;
    if (!isPinned && source.revision !== site.revision)
      return { ...site, status: "revision_mismatch" as const };
    return {
      ...site,
      status: source.tileSet === site.tileSet ? ("measured" as const) : ("other_tileset" as const),
      sourceTileSet: source.tileSet,
      samples: source.sample,
      group: source.group,
      pinned: isPinned,
    };
  });
  const matched = sites.filter((s) => s.status === "measured").length;
  return {
    catalog,
    matched,
    total: sites.length,
    complete: matched === sites.length && matched > 0,
    sites,
  };
}

export async function campaignProfile(spec: WorldSpec) {
  const policy = spec.architecture?.referenceMode;
  if (!policy) return;
  const { campaignIndex, studyRevision } = await import("./sceneEvidence.js");
  const { rules } = await campaignIndex(policy);
  return matchReferences(spec, rules, studyRevision);
}
