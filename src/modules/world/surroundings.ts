import { supportsRockFringe } from "./rockFringe.js";
import type { CampaignDesign } from "./campaignDesign.js";
import type { ResolvedArchitecture } from "./missionArchitecture.js";
import type { MissionArchitectureAudit } from "./missionArchitectureAudit.js";
import type { ReferenceRule } from "./sceneEvidence.js";

type Site = CampaignDesign["sites"][number];
type Options = NonNullable<CampaignDesign["compositionSearch"]>["sites"][string];
type Role = Options["role"];

function rockyPass(d: CampaignDesign, s: Site) {
  const neighbors = new Set(
    d.roads.flatMap((r) => (r.to === s.id ? [r.from] : r.from === s.id ? [r.to] : [])),
  );
  return (
    s.biome === "natural" &&
    !s.yard &&
    neighbors.size >= 2 &&
    d.terrain?.some((c) => c.zone === s.id && c.cliffLevel !== undefined)
  );
}
export function defaultSiteRole(d: CampaignDesign, s: Site): Role {
  if (d.compositionSearch?.inferSurroundings && rockyPass(d, s)) return "transition";
  return s.biome === "natural" ? "forest" : "loading";
}

// These are proposals for the adjacent ground, never facts about a saved
// map. Require an applicable setting and physical local evidence as well.
export function inferSurroundings(
  d: CampaignDesign,
  s: Site,
  option: Options,
  source?: ReferenceRule,
) {
  if (
    !d.compositionSearch?.inferSurroundings ||
    option.surroundings ||
    option.rule ||
    !source ||
    source.role !== option.role ||
    source.tileSet !== (s.tileSet ?? d.tileSet) ||
    source.sample < 2
  )
    return;
  const role = option.role;
  if (role === "transition" && rockyPass(d, s))
    return {
      surroundings: "buffer",
      surroundingsBasis: "rockPass",
      ...(source.rockFringe &&
        supportsRockFringe(source.rockFringe) && { rockFringe: source.rockFringe }),
    } as const;
  if (
    role === "forest" &&
    s.biome === "natural" &&
    s.dressing?.density &&
    s.dressing.actors.some((id) => /Tree|Palm|Pine/i.test(id))
  )
    return { surroundings: "woodland", surroundingsBasis: "grove" } as const;
  if (
    s.biome === "engineered" &&
    s.yard &&
    s.groups.length &&
    ["base", "city", "loading", "laboratory"].includes(role)
  )
    return {
      surroundings: role === "city" ? "settlement" : "service",
      surroundingsBasis: "staffedCourt",
    } as const;
}

type Evidence = {
  court?: NonNullable<MissionArchitectureAudit["operationalCourts"]>[number];
  neighbors: number;
  openLinks: number;
  cliffTiles: number;
  trees: number;
};

export function surroundingsEvidence(site: ResolvedArchitecture["sites"][number], e: Evidence) {
  const c = site.composition;
  if (!c?.surroundingsBasis) return;
  const { court, neighbors, openLinks, cliffTiles, trees } = e;
  const gates = court?.approaches.flatMap((g) => g.profiles) ?? [],
    stations = court?.stations ?? [];
  const ok =
    c.evidence === "measured" &&
    (c.surroundingsBasis === "rockPass"
      ? c.surroundings === "buffer" &&
        c.role === "transition" &&
        neighbors >= 2 &&
        openLinks >= 2 &&
        cliffTiles > 0
      : c.surroundingsBasis === "grove"
        ? c.surroundings === "woodland" && c.role === "forest" && trees >= 2
        : c.surroundings === (c.role === "city" ? "settlement" : "service") &&
          ["loading", "laboratory", "base", "city"].includes(c.role) &&
          !!court?.areaPassed &&
          gates.length > 0 &&
          gates.every((p) => p.passed) &&
          stations.length > 0 &&
          stations.every((s) => s.passed && s.placements.length >= s.minimum));
  return {
    basis: c.surroundingsBasis,
    proposed: c.surroundings,
    confirmed: ok,
    neighbors,
    openLinks,
    cliffTiles,
    trees,
    gates: gates.length,
    stations: stations.length,
  };
}
