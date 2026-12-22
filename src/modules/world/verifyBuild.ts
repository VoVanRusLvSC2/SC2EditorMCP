import { componentHashes } from "../../archive/componentHashes.js";
import { verifyComponents } from "./planningStages.js";
import { readFrontage } from "./sceneFrontage.js";
import { readWorkplaces } from "./workplaceAccess.js";
import { sceneVisibility } from "./sceneVisibility.js";
import { materialSeams } from "./materialSeams.js";
import { verifyCampaignMarkers } from "./campaignMarkers.js";
import { renderTacticalSurvey } from "./tacticalScheme.js";
import { compiledArchitectureSurvey } from "./architectureSurface.js";
import { auditBaseScale } from "./baseScale.js";
import { promises as fs } from "node:fs";
import path from "node:path";
import { PlacementDocument } from "../../core/formats/placementDocument.js";
import { parseState } from "./terrainAccess.js";
import { verifyRailDistrict } from "./railDistrictVerification.js";
import { verifyWorkYardArchive } from "./workYardVerification.js";
import { tarsonisRailTerminals } from "./tarsonisDressing.js";
import { assertSavedAddon } from "./defenseLayout.js";
import { sceneAudit, savedRoster } from "./sceneAudit.js";
import { requiredViews } from "./sceneReview.js";
import { textureCoverage, coveragePlacements } from "./worldCoverage.js";
import { assertMissionCirculation, auditMissionArchitecture } from "./missionArchitectureAudit.js";
import { architectureCameraReview, architectureViewFiles } from "./missionArchitectureViews.js";
import {
  fieldArchiveEvidence,
  renderMissionFieldSheet,
  type FieldSheetInput,
} from "./missionFieldSheet.js";
import { missionFieldChecklist } from "./missionFieldChecklist.js";
import { describeBaseCliffs } from "./baseCliffs.js";
import { digest } from "./buildSupport.js";
import type {BuildInputs} from "./planSession.js";
import type { restoreScene } from "./frozenScene.js";

export async function verifyBuild(input: BuildInputs & Omit<Awaited<ReturnType<typeof restoreScene>>, "description" | "previousIndex">) {
  const packedComponentsStage = await verifyPackedComponents(input);
  const architectureEvidenceStage = await writeArchitectureEvidence(packedComponentsStage);
  const { sampled, finishStage, revision, architectureOutput, finished, districtVerification, workYardVerification } = architectureEvidenceStage;
  sampled("reports");
  finishStage("revalidate");
  return { revision, architectureOutput, finished, districtVerification, workYardVerification };
}

async function verifyPackedComponents({
  frozen,
  providers,
  dir,
  archive,
  finishStage,
  resolveInputs,
  resources,
  spec,
  structures,
  layout,
  surface,
  addonChecks,
  architecture,
  state,
  stageMarkers,
  sampled,
  planId,
  landscapeOnly,
  assembled,
  permanentFootprints,
  decoration,
  decor,
  lighting,
  economy,
  courts,
  browse,
  palette,
  signal,
  sightModels,
  authoredForces,
  authoredIds,
  attempt,
  key,
  beginVerification,
  workspace,
  coverageCache,
}: BuildInputs & Omit<Awaited<ReturnType<typeof restoreScene>>, "description" | "previousIndex">) {
  const packed = await providers.map.export(key(dir), key(archive), false, false);
  finishStage("packAndReopen");
  beginVerification();
  if (JSON.stringify(await resolveInputs()) !== JSON.stringify(resources))
    throw Error("WORLD_PLAN_INPUTS_CHANGED");
  if (!("verification" in packed) || !packed.verification.reopened)
    throw Error("WORLD_PACK_VERIFICATION_FAILED");
  if (frozen)
    verifyComponents(
      {
        ...frozen.components,
        "Minimap.tga": digest(await fs.readFile(path.join(dir, "Minimap.tga"))),
      },
      packed.verification.contentSha256,
    );
  const districtVerification = spec.districtDrainage
    ? await verifyRailDistrict(
        archive,
        spec.districtDrainage,
        structures.dryCuts?.length ?? 0,
        tarsonisRailTerminals(layout)
          .filter((t) => t.end === "Entry")
          .map((t) => t.props.flat().filter((p) => p.actor === "TarsonisArrow")),
        surface.signalTerraces,
        layout.freightArchitecture,
      )
    : undefined;
  const workYardVerification = layout.workYards
    ? await verifyWorkYardArchive(archive, layout.workYards)
    : undefined;
  const revision = digest(await fs.readFile(archive));
  if (addonChecks.length) {
    const xml = await fs.readFile(path.join(dir, "Objects"));
    if (packed.verification.contentSha256.Objects !== digest(xml))
      throw Error("WORLD_DEFENSE_OBJECTS_CHANGED");
    const saved = new PlacementDocument(xml.toString("utf8")).list();
    for (const { site, pad, parent, radii } of addonChecks)
      assertSavedAddon(
        site,
        pad,
        spec.zones.find((z) => z.id === site)!.barracksAddon!,
        parent,
        radii,
        saved,
      );
  }
  const needsAtlas = architecture || spec.zones.some((zone) => zone.landscapeScene);
  const finished =
    needsAtlas &&
    (await (async () => {
      const files = new Map(state.sources);
      const keys = new Set([
        ...files.keys(),
        "t3Water",
        "Base.SC2Data/GameData/WaterData.xml",
        "CellAttribute_Pnp",
        "CellAttribute_Pcl",
        "CellAttribute_Pwd",
        "t3TextureMasks",
        "t3SyncTextureInfo",
        "Objects",
      ]);
      const hashes = componentHashes(packed.verification.contentSha256);
      const revalidateArchive = Boolean(architecture);
      await Promise.all(
        [...keys].map(async (file) => {
          let bytes;
          try {
            bytes = await fs.readFile(path.join(dir, file));
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
            files.delete(file);
            return;
          }
          if (revalidateArchive && hashes.get(file) !== digest(bytes))
            throw Error("WORLD_ARCHITECTURE_ARCHIVE_COMPONENT_CHANGED: " + file);
          files.set(file, bytes);
        }),
      );
      const terrain = parseState(files);
      const savedObjects = new PlacementDocument(files.get("Objects")!.toString("utf8")).list();
      if (stageMarkers) {
        const galaxy = await fs.readFile(path.join(dir, "MapScript.galaxy"));
        if (hashes.get("MapScript.galaxy") !== digest(galaxy))
          throw Error("WORLD_MARKER_SCRIPT_CHANGED");
        verifyCampaignMarkers(stageMarkers.markers, savedObjects, galaxy.toString("utf8"));
      }
      sampled("readArchive");
      const survey = compiledArchitectureSurvey(
        spec,
        layout,
        structures,
        terrain,
        savedObjects,
        planId,
        revision,
      );
      const atlas = await renderTacticalSurvey(
        workspace,
        Buffer.from(JSON.stringify(survey)),
        true,
        "architecture",
      );
      sampled("atlas");
      return { files, terrain, survey, atlas, savedObjects, revalidateArchive };
    })());
  return {
    architecture, finished, landscapeOnly, spec, layout, structures, assembled, permanentFootprints,
    decoration, decor, lighting, economy, courts, sampled, coverageCache, revision, palette, signal,
    sightModels, frozen, browse, stageMarkers, authoredForces, authoredIds, resources, packed, attempt,
    workspace, key, finishStage, districtVerification, workYardVerification
  };
}

async function writeArchitectureEvidence(stageInput: Awaited<ReturnType<typeof verifyPackedComponents>>) {
  const {
    architecture, finished, landscapeOnly, spec, layout, structures, assembled, permanentFootprints,
    decoration, decor, lighting, economy, courts, sampled, coverageCache, revision, palette, signal,
    sightModels, frozen, browse, stageMarkers, authoredForces, authoredIds, resources, packed, attempt,
    workspace, key, finishStage, districtVerification, workYardVerification
  } = stageInput;
  const architectureOutput =
    architecture &&
    finished &&
    (await (async () => {
      const {
        files: auditFiles,
        terrain: auditState,
        survey,
        atlas,
        savedObjects,
        revalidateArchive,
      } = finished;
      const units = survey.placements.filter((unit) => unit.kind === "Unit");
      const baseScale = landscapeOnly ? [] : auditBaseScale(spec, layout, structures, units);
      const movement = auditMissionArchitecture(
        spec,
        architecture,
        auditState,
        [...assembled.reserved, ...permanentFootprints, ...decoration.architectureFootprints],
        decor,
        lighting?.id,
        economy,
        structures.facility.terraces,
        courts,
        landscapeOnly ? undefined : units,
        undefined,
        readWorkplaces(spec, decoration.decorGroups, savedObjects),
      );
      const views = spec.architecture?.referenceMode
        ? requiredViews(architecture, movement, (at) => auditState.heights.sample(at).height)
        : undefined;
      sampled("movement");
      const { coverage, work: coverageWork } = coverageCache.check(
        survey,
        revision,
        views ? coveragePlacements(savedObjects, survey.placements) : [],
        views,
      );
      sampled("coverage");
      const compositionAudit = spec.architecture?.referenceMode
        ? {
            ...sceneAudit(architecture, survey, movement, layout),
            ...(decoration.spares.length && {
              spares: decoration.spares.map((light) => {
                const matches = savedObjects.flatMap((o) => {
                  if (
                    o.kind !== "ObjectDoodad" ||
                    o.catalogId !== "Floodlight" ||
                    Number(o.variation) !== 2
                  )
                    return [];
                  const [x, y, z] = (o.position ?? "").split(",").map(Number);
                  const rotation = Number(o.rotation ?? 0),
                    delta = rotation - light.rotation;
                  return Math.hypot(x - light.x, y - light.y, z - light.z) < 0.001 &&
                    Math.abs(Math.atan2(Math.sin(delta), Math.cos(delta))) < 0.001
                    ? [{ site: light.site, x, y, z, rotation }]
                    : [];
                });
                if (matches.length !== 1) throw Error("WORLD_ARCHIVED_LIGHT_CHANGED");
                return matches[0];
              }),
            }),
            ...(decoration.frontage.length && {
              frontage: readFrontage(spec, decoration.frontage, savedObjects),
            }),
            coverageWork,
            sightlines: await (async () => {
              sampled("composition");
              // The archive is closed and the working components are read-only here.
              // Reuse the catalogue index only within this revision's sightline pass.
              const inspect = () =>
                sceneVisibility(
                  spec,
                  views ?? [],
                  savedObjects,
                  palette,
                  survey,
                  signal,
                  sightModels,
                );
              const visibility = frozen
                ? await browse.withModelDefinitions(inspect)
                : await browse.withSnapshot(inspect);
              sampled("sightlines");
              return visibility;
            })(),
            materialSeams: materialSeams(
              auditState,
              survey.playable ?? { left: 0, bottom: 0, right: survey.width, top: survey.height },
            ),
            ...(stageMarkers && { markers: stageMarkers.markers }),
            roster: savedRoster(authoredForces, authoredIds, savedObjects),
            generatorVersion: resources.generatorVersion,
            policyVersion: 1,
          }
        : undefined;
      const audit = {
        ...movement,
        ...(views && {
          requiredViews: views,
          compositionAudit,
          textureCoverage: textureCoverage(auditState.masks, survey.width, survey.height),
        }),
        coverage,
        components: packed.verification.contentSha256,
        ...(baseScale.length && { baseScale }),
        ...(revalidateArchive && { archiveComponentsVerified: true as const }),
      };
      sampled("materialsAndRoster");
      assertMissionCirculation(audit);
      const cameraReview = architectureCameraReview(
        architecture,
        (at) => auditState.heights.sample(at).height,
      );
      const reportedArchitecture = {
        ...architecture,
        cameraReview,
        ...(baseScale.length && { baseScale }),
      };
      const result = await architectureViewFiles(
        attempt,
        reportedArchitecture,
        audit,
        revision,
        workspace.resolveUserPath(atlas.conceptPreview!),
      );
      const evidence = fieldArchiveEvidence(
        savedObjects,
        spec.width,
        spec.height,
        auditFiles.get("CellAttribute_Pnp"),
      );
      const annotations: FieldSheetInput["annotations"] = architecture.sites
        .filter((site) => site.actionArea || site.view)
        .map(({ id, title, actionArea, view, center }, i) => ({
          id: String(i + 1),
          title: title ?? id,
          at: [
            actionArea?.x ?? view?.from.x ?? center.x,
            actionArea?.y ?? view?.from.y ?? center.y,
          ],
          ...(view ? { arrow: [view.target.x, view.target.y] as const } : {}),
          radius: actionArea?.radius,
        }));
      const traces: FieldSheetInput["traces"] = audit.journeys.flatMap((journey) =>
        journey.options.flatMap((option, i) => {
          const route = option.profiles.find((profile) => profile.passed);
          return route
            ? [
                {
                  title: option.title,
                  points: route.path.map(({ x, y }) => [x, y]),
                  kind: i ? ("alternative" as const) : ("measured" as const),
                },
              ]
            : [];
        }),
      );
      const fieldInput: FieldSheetInput = {
        survey: {
          ...survey,
          roads: survey.roads as FieldSheetInput["survey"]["roads"],
          ramps: survey.ramps as FieldSheetInput["survey"]["ramps"],
        },
        subtitle: "Маршруты · сцены · служебные слои",
        evidence,
        annotations,
        traces,
        cards: [
          ...architecture.sites
            .filter((site) => site.actionArea || site.view)
            .map((site, i) => ({
              title: String(i + 1) + " · " + (site.title ?? site.id),
              body: [site.action, site.scene?.focus, site.view?.landmark].filter(Boolean).join(" "),
            })),
          {
            title: "Служебные слои",
            body:
              `Камеры — ${evidence.cameras.length}. Точки — ${evidence.points.length}. ` +
              (evidence.paintedCount === null
                ? "Маска запретов Pnp недоступна."
                : `В маске Pnp закрыто ${evidence.paintedCount} клеток.`),
          },
        ],
      };
      const field = path.join(attempt, "Architecture-Field.png");
      const fieldData = path.join(attempt, "Architecture-Field.json");
      const baseCliffs = spec.architecture?.baseCliffs
        ? path.join(attempt, "Base-Cliffs.json")
        : undefined;
      if (baseCliffs)
        await fs.writeFile(
          baseCliffs,
          JSON.stringify(
            describeBaseCliffs(spec, layout, structures, auditState, revision, survey.placements),
            null,
            2,
          ),
        );
      await Promise.all([
        renderMissionFieldSheet(fieldInput).then((bytes) => fs.writeFile(field, bytes)),
        fs.writeFile(
          fieldData,
          JSON.stringify(
            {
              archiveSha256: revision,
              evidence,
              annotations,
              traces,
              cameraReview,
              cards: fieldInput.cards,
              checklist: missionFieldChecklist,
            },
            null,
            2,
          ),
        ),
      ]);
      return {
        ...Object.fromEntries(Object.entries(result).map(([id, file]) => [id, key(file)])),
        atlas,
        ...(views && { requiredViews: views }),
        coverage,
        auditSha256: digest(await fs.readFile(result.audit)),
        field: key(field),
        fieldData: key(fieldData),
        ...(baseCliffs && { baseCliffs: key(baseCliffs) }),
      };
    })());
  return { sampled, finishStage, revision, architectureOutput, finished, districtVerification, workYardVerification };
}
