import { createHash } from "node:crypto";
import { applyOperations, parseState } from "../terrain/operations.js";
import { type WorldSpec } from "./plan.js";
import { compileWorldSurface } from "./surface.js";
import { type DecorCoverage } from "./decorCoverage.js";
import { type Structures, waterOperations } from "./structures.js";

export const digest = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");
export const generatorVersion = 200;
export const previousVersionFor = (spec: WorldSpec) =>
  spec.architecture?.eastPerimeter ||
  spec.architecture?.forceGroups?.some((group) => group.resourceLine)
    ? 211
    : spec.architecture?.baseCliffs
      ? 210
      : spec.architecture?.localLights
        ? 209
        : spec.architecture?.playerColors
          ? 208
          : spec.zones.some((zone) => zone.facility?.terraces?.some((t) => t.cornerCut))
            ? 207
            : spec.architecture?.courts
              ? 206
              : spec.architecture?.firstLook?.stops.some((stop) => stop.scaleTarget)
                ? 204
                : spec.siteContours
                  ? 203
                  : spec.architecture
                    ? 202
                    : generatorVersion;
export const hasCampaignStages = (spec: WorldSpec) =>
  !!spec.missionLead || spec.stages?.some((s) => s.via || s.clearGroup || s.waves);
export const versionFor = (spec: WorldSpec) =>
  spec.zones.some((zone) => zone.composition?.pockets.some((p) => p.understory))
    ? 224
    : priorCompositionVersion(spec);
const priorCompositionVersion = (spec: WorldSpec) =>
  spec.architecture &&
  Object.values(spec.architecture.sites).some((s) => s.composition?.interfaceFrame)
    ? 221
    : spec.architecture &&
        Object.values(spec.architecture.sites).some((s) => s.composition?.rockFringe)
      ? 220
      : spec.architecture &&
          Object.values(spec.architecture.sites).some((s) => s.composition?.surroundingsBasis)
        ? 219
        : spec.zones.some((z) => z.holdApron)
          ? 218
          : spec.architecture &&
              Object.values(spec.architecture.sites).some((s) => s.composition?.fitRelief)
            ? 217
            : spec.architecture?.courts?.some((c) => c.workplaces?.length)
              ? 216
              : spec.architecture &&
                  Object.values(spec.architecture.sites).some((s) => s.composition?.frontage)
                ? 215
                : spec.architecture?.placedMarkers
                  ? 214
                  : spec.architecture?.referenceMode
                    ? 213
                    : hasCampaignStages(spec) ||
                        spec.architecture?.forces?.length ||
                        spec.architecture?.forceGroups?.length ||
                        spec.architecture?.playerColors?.length
                      ? 212
                      : previousVersionFor(spec);
export const legacyRoster = (spec: WorldSpec, version: number) =>
  !hasCampaignStages(spec) && version !== versionFor(spec) && version === previousVersionFor(spec);
export const geometryKeys = ["t3HeightMap", "t3SyncCliffLevel", "t3CellFlags"];
export type CompiledWorldSurface = ReturnType<typeof compileWorldSurface>;
export type CaptureSurface = (
  surface: CompiledWorldSurface,
  inputs: Parameters<typeof compileWorldSurface>,
) => void;
export const geometrySha = (files: ReadonlyMap<string, Buffer>) =>
  digest(JSON.stringify(geometryKeys.map((name) => [name, digest(files.get(name)!)])));
export function plannedTerrain(
  spec: WorldSpec,
  structures: Structures,
  files: ReadonlyMap<string, Buffer>,
) {
  const terrain = parseState(new Map(files));
  const water = waterOperations(spec, structures);
  if (water.length) applyOperations(terrain, water);
  return terrain;
}
export const summarizeCoverage = (coverage: DecorCoverage) => ({
  minimum: coverage.minimum,
  zones: coverage.zones.map(({ id, reference, trainingSources, composition }) => ({
    id,
    reference: reference ?? null,
    ...(composition ? { composition: composition.composition } : {}),
    ...(trainingSources.length ? { trainingSources } : {}),
  })),
});
/** Builds campaign and mission plans from map surveys and exposes their build and verification steps. */
