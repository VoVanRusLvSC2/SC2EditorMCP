import { componentHashes } from "../../archive/componentHashes.js";
import { promises as fs } from "node:fs";
import path from "node:path";
import { implicitSc2CatalogFiles } from "../../core/sc2BuiltinDependencies.js";
import { Workspace } from "../../core/workspace.js";
import {worldPalette} from "./worldPalette.js";
import { prepareMissionCatalog } from "../mission/appearance.js";
import { PlacementDocument } from "../../core/formats/placementDocument.js";
import { compareWorldArchives } from "./archiveReplay.js";
import { digest } from "./buildSupport.js";
import { openScene } from "./frozenScene.js";
import { inspectArea } from "./inspectArea.js";
import { assertMissionCirculation } from "./missionArchitectureAudit.js";
import { planWorld, resolveWorldSpec } from "./plan.js";
import { assertInputs, readPlan, summary, verifyComponents } from "./planningStages.js";
import { mergeWorldComponents } from "./rebuild.js";
import { sceneVisibility } from "./sceneVisibility.js";
import { structureLayout } from "./structures.js";
import type { WorldGeneration } from "./generation.js";
import { textureCoverage } from "./worldCoverage.js";
export type ArchiveVerificationContext = {
  readonly build: WorldGeneration["build"];
  readonly key: WorldGeneration["key"];
  readonly planSpec: WorldGeneration["planSpec"];
  readonly providers: WorldGeneration["providers"];
  readonly resources: WorldGeneration["resources"];
  readonly root: WorldGeneration["root"];
  readonly workspace: WorldGeneration["workspace"];
};

export async function replayArchive(
  ctx: ArchiveVerificationContext,
  archive: string,
  signal?: AbortSignal,
) {
  if (!/\.sc2map$/i.test(archive)) throw Error("WORLD_REPLAY_EXPECTED_MAP");
  const source = ctx.workspace.resolveUserPath(archive);
  const bytes = await fs.readFile(source);
  const sourceRevision = digest(bytes);
  const root = ctx.root();
  const plans = await fs.readdir(root, { withFileTypes: true }).catch((error) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  let planId: string | undefined;
  let scope: "full" | "landscape" | "layout" = "full";
  for (const entry of plans) {
    if (!entry.isDirectory() || !/^[a-f0-9]{64}$/.test(entry.name)) continue;
    signal?.throwIfAborted();
    const receipt = await verify(ctx, entry.name, sourceRevision, undefined, false, "generator").catch((error) => {
      if (error.message === "WORLD_REVISION_NOT_FOUND") return undefined;
      throw error;
    });
    if (!receipt) continue;
    planId = entry.name;
    if (receipt.scope === "landscape" || receipt.scope === "layout") scope = receipt.scope;
    break;
  }
  if (!planId) throw Error("WORLD_REPLAY_GENERATOR_RECEIPT_NOT_FOUND");
  const built = await ctx.build(planId, "terrain", signal, scope);
  const scratch = await fs.mkdtemp(path.join(root, "replay-"));
  try {
    const baseline = path.join(scratch, "source.SC2Map");
    await fs.writeFile(baseline, bytes);
    const { map } = ctx.providers();
    const sourceDir = path.join(scratch, "source");
    const builtDir = path.join(scratch, "generated");
    await map.import(ctx.key(baseline), ctx.key(sourceDir), false);
    await map.import(built.archive, ctx.key(builtDir), false);
    const comparison = await compareWorldArchives(sourceDir, builtDir);
    if (digest(await fs.readFile(source)) !== sourceRevision)
      throw Error("WORLD_REPLAY_SOURCE_CHANGED");
    return {
      planId,
      source: ctx.key(source),
      sourceRevision,
      archive: built.archive,
      revision: built.revision,
      archiveBytesEqual: sourceRevision === built.revision,
      ...comparison,
    };
  } finally {
    await fs.rm(scratch, { recursive: true, force: true });
  }
}

export async function rebuild(
  ctx: ArchiveVerificationContext,
  args: {
    basePlanId: string;
    baseRevision: string;
    planId: string;
    generatedRevision: string;
    editedArchive: string;
    editedSha256: string;
  },
) {
  const base = await verify(ctx, args.basePlanId, args.baseRevision, undefined, false, "rebuild-baseline");
  const generated = args.planId === args.basePlanId && args.generatedRevision === args.baseRevision
    ? base
    : await verify(ctx, args.planId, args.generatedRevision, undefined, false, "rebuild-baseline");
  if (base.mode !== "mission" || generated.mode !== "mission")
    throw Error("WORLD_REBUILD_REQUIRES_MISSION");
  const readSpec = async (id: string) =>
    resolveWorldSpec(
      JSON.parse(await fs.readFile(path.join(ctx.root(), id, "plan.json"), "utf8")).spec,
    );
  const [oldSpec, newSpec] = await Promise.all([readSpec(args.basePlanId), readSpec(args.planId)]);
  if (
    oldSpec.width !== newSpec.width ||
    oldSpec.height !== newSpec.height ||
    oldSpec.seed !== newSpec.seed
  )
    throw Error("WORLD_REBUILD_CHANGED_COORDINATE_FRAME");
  if (!/\.sc2map$/i.test(args.editedArchive)) throw Error("WORLD_REBUILD_EXPECTED_MAP");
  const source = ctx.workspace.resolveUserPath(args.editedArchive);
  const parent = path.join(ctx.root(), args.planId);
  const attempt = await fs.mkdtemp(path.join(parent, "build-"));
  try {
    const map = ctx.providers().map;
    for (const [file, label, expected] of [
      [base.archive, "base", args.baseRevision],
      [generated.archive, "generated", args.generatedRevision],
      [args.editedArchive, "edited", args.editedSha256],
    ]) {
      const snapshot = path.join(attempt, label + ".SC2Map");
      await fs.copyFile(ctx.workspace.resolveUserPath(file), snapshot);
      if (digest(await fs.readFile(snapshot)) !== expected) throw Error("WORLD_REVISION_CHANGED");
      await map.import(ctx.key(snapshot), ctx.key(path.join(attempt, label)), false);
    }
    const merged = await mergeWorldComponents(
      path.join(attempt, "base"),
      path.join(attempt, "edited"),
      path.join(attempt, "generated"),
    );
    const archive = path.join(attempt, "world.SC2Map");
    const result = await map.export(
      ctx.key(path.join(attempt, "edited")),
      ctx.key(archive),
      false,
      false,
    );
    if (!("verification" in result) || !result.verification.reopened)
      throw Error("WORLD_PACK_VERIFICATION_FAILED");
    if (digest(await fs.readFile(source)) !== args.editedSha256)
      throw Error("WORLD_EDITED_SOURCE_CHANGED");
    const receipt = {
      planId: args.planId,
      revision: digest(await fs.readFile(archive)),
      archive: ctx.key(archive),
      mode: "mission",
      archiveReopened: true,
      editorVerification: "not_run",
      gameVerification: "not_run",
      rebuild: { ...args, ...merged },
    };
    await fs.writeFile(path.join(attempt, "receipt.json"), JSON.stringify(receipt));
    return receipt;
  } catch (error) {
    await fs.rm(attempt, { recursive: true, force: true });
    throw error;
  }
}

export async function verify(
  ctx: ArchiveVerificationContext,
  planId: string,
  revision: string,
  area?: Parameters<typeof inspectArea>[0],
  sightlines = false,
  origin: "any" | "generator" | "rebuild-baseline" = "any",
) {
  if (![planId, revision].every((id) => /^[a-f0-9]{64}$/.test(id)))
    throw Error("WORLD_INVALID_REVISION");
  const root = path.join(ctx.root(), planId);
  let foundRebuild = false;
  for (const row of await fs.readdir(root, { withFileTypes: true })) {
    if (!row.isDirectory() || !row.name.startsWith("build-")) continue;
    const dir = path.join(root, row.name);
    const raw = await fs.readFile(path.join(dir, "receipt.json"), "utf8").catch((error) => {
      if (error.code === "ENOENT") return "";
      throw error;
    });
    if (!raw) continue;
    const receipt = JSON.parse(raw);
    if (receipt.revision !== revision) continue;
    // A no-op merge can have the same archive digest as the original generation.
    // Keep looking within this plan regardless of build directory order.
    if (origin !== "any" && receipt.rebuild) {
      foundRebuild = true;
      continue;
    }
    let inspection, visibility, textureProof;
    const verifiedWorkplaces: import("./workplaceAccess.js").WorkTarget[] = [];
    if (digest(await fs.readFile(path.join(dir, "world.SC2Map"))) !== revision)
      throw Error("WORLD_REVISION_CHANGED");
    const { stage } = await readPlan(ctx.root(), planId);
    const frozen = receipt.rebuild ? undefined : stage?.frozen;
    if (frozen) {
      if (receipt.planId !== planId || stage?.scope !== (receipt.scope ?? "full"))
        throw Error("WORLD_ATLAS_RECEIPT_MISMATCH");
      await openScene(root, frozen);
    }
    if (receipt.architecture?.auditSha256) {
      const bytes = await fs.readFile(ctx.workspace.resolveUserPath(receipt.architecture.audit));
      if (digest(bytes) !== receipt.architecture.auditSha256) throw Error("WORLD_AUDIT_CHANGED");
      const audit = JSON.parse(bytes.toString("utf8"));
      if (frozen)
        verifyComponents(
          { ...frozen.components, "Minimap.tga": receipt.minimap.sha256 },
          audit.components ?? {},
        );
      if (audit.archiveSha256 !== revision || !audit.archiveComponentsVerified)
        throw Error("WORLD_AUDIT_STALE");
      if (audit.compositionAudit && audit.coverage) {
        textureProof = audit.textureCoverage;
        if (!textureProof && audit.components?.t3TextureMasks) {
          const raw = await fs.readFile(path.join(dir, "components", "t3TextureMasks"));
          if (digest(raw) !== audit.components.t3TextureMasks)
            throw Error("WORLD_REPAIR_MASK_CHANGED");
          textureProof = textureCoverage(
            new (await import("../terrain/document.js")).TextureMasks(raw),
            audit.coverage.width,
            audit.coverage.height,
          );
          audit.textureCoverage = textureProof;
        }
      }
      assertMissionCirculation(audit);
      for (const c of audit.operationalCourts ?? [])
        for (const w of c.workplaces ?? []) {
          if (!w.passed || !w.target || w.target.court !== c.id || !w.path?.length)
            throw Error("WORLD_WORKPLACE_EVIDENCE_MISSING: " + c.id + "/" + w.id);
          const start = c.approaches
            .find((a: { id: string }) => a.id === w.approach)
            ?.points.at(-1);
          if (!start) throw Error("WORLD_WORKPLACE_UNKNOWN_GATE: " + c.id + "/" + w.id);
          verifiedWorkplaces.push({ ...w.target, start });
        }
      const spec = await ctx.planSpec(planId);
      if (
        spec.architecture?.referenceMode &&
        (!audit.compositionAudit ||
          !audit.coverage ||
          audit.coverage.width !== spec.width ||
          audit.coverage.height !== spec.height)
      )
        throw Error("WORLD_ARCHITECTURE_COVERAGE_GRID_MISMATCH");
      const expected = (spec.architecture?.courts ?? []).flatMap((c) =>
        (c.workplaces ?? []).map((w) => ({ ...w, court: c.id })),
      );
      if (
        expected.length !== verifiedWorkplaces.length ||
        expected.some(
          (w) =>
            !verifiedWorkplaces.some(
              (v) =>
                v.court === w.court &&
                v.id === w.id &&
                v.approach === w.approach &&
                v.group === w.group,
            ),
        )
      )
        throw Error("WORLD_WORKPLACE_EVIDENCE_MISSING");
      if (sightlines && audit.requiredViews?.length) {
        const providers = ctx.providers();
        const resolution = await providers.document.dependencies.resolve(spec.dependencies, true);
        const layout = planWorld(spec);
        const resources = await ctx.resources(
          spec,
          layout,
          structureLayout(spec, layout),
          resolution,
        );
        assertInputs(
          planId,
          { spec, resources, layout },
          (await readPlan(ctx.root(), planId)).stage,
        );
        const temp = await fs.mkdtemp(path.join(ctx.root(), "visibility-"));
        try {
          const restored = path.join(temp, "components");
          const imported = await providers.map.import(
            ctx.key(path.join(dir, "world.SC2Map")),
            ctx.key(restored),
            false,
          );
          if (!("verification" in imported)) throw Error("WORLD_VISIBILITY_COMPONENTS_CHANGED");
          const importedHashes = componentHashes(imported.verification.contentSha256);
          if (
            !audit.components ||
            !componentHashes(audit.components).get("Objects") ||
            importedHashes.size !==
              Object.keys(audit.components).length ||
            Object.entries(audit.components).some(
              ([k, v]) => importedHashes.get(k) !== v,
            )
          )
            throw Error("WORLD_VISIBILITY_COMPONENTS_CHANGED");
          const copy = new Workspace(restored);
          const native = new Set([
            ...implicitSc2CatalogFiles,
            ...(await providers.catalogFiles()),
            "actordata.xml",
            "modeldata.xml",
            "unitdata.xml",
            "abildata.xml",
            "waterdata.xml",
            "footprintdata.xml",
            "lightdata.xml",
          ]);
          const browse = await prepareMissionCatalog(
            copy,
            providers.casc,
            { resolvedDependencies: resolution },
            native,
          );
          const objects = new PlacementDocument(
            await fs.readFile(path.join(restored, "Objects"), "utf8"),
          ).list();
          const atlas = receipt.architecture.atlas;
          const source = await fs.readFile(ctx.workspace.resolveUserPath(atlas.survey));
          if (digest(source) !== atlas.surveySha256) throw Error("WORLD_VISIBILITY_SURVEY_CHANGED");
          const survey = JSON.parse(source.toString("utf8"));
          if (survey.source?.sha256 !== revision || survey.source?.planId !== planId)
            throw Error("WORLD_VISIBILITY_SURVEY_REVISION");
          // The extracted archive is private to this read-only verification.
          // Share one catalogue index within it, never across revisions.
          const views = audit.requiredViews;
          const palette = worldPalette(browse,copy,providers.casc);
          visibility = await browse.withSnapshot(() =>
            sceneVisibility(spec, views, objects, palette, survey),
          );
          if (digest(await fs.readFile(path.join(dir, "world.SC2Map"))) !== revision)
            throw Error("WORLD_REVISION_CHANGED");
        } finally {
          await fs.rm(temp, { recursive: true, force: true });
        }
      }
      if (area && audit.compositionAudit && receipt.architecture.atlas?.survey) {
        const atlas = receipt.architecture.atlas;
        const source = await fs.readFile(ctx.workspace.resolveUserPath(atlas.survey));
        if (digest(source) !== atlas.surveySha256) throw Error("WORLD_AREA_SURVEY_CHANGED");
        const survey = JSON.parse(source.toString("utf8"));
        if (
          survey.source?.planId !== planId ||
          survey.source?.sha256 !== revision ||
          survey.source.gridOrigin !== "southwest"
        )
          throw Error("WORLD_AREA_SURVEY_REVISION");
        inspection = inspectArea(area, survey, audit.compositionAudit, audit.requiredViews ?? []);
      }
    }
    if (sightlines && !visibility) throw Error("WORLD_VISIBILITY_REQUIRES_CAMERAS");
    if (area && !inspection) throw Error("WORLD_AREA_REQUIRES_COMPOSITION_AUDIT");
    return {
      ...receipt,
      verifiedWorkplaces,
      ...(stage && frozen && { stage: summary(planId, stage) }),
      ...(textureProof && { textureCoverage: textureProof }),
      ...(inspection && { inspection }),
      ...(visibility && { sightlines: visibility }),
      archive: ctx.key(path.join(dir, "world.SC2Map")),
      verifiedArchiveHash: true,
    };
  }
  if (origin === "rebuild-baseline" && foundRebuild) throw Error("WORLD_REBUILD_REQUIRES_GENERATOR_BASELINES");
  throw Error("WORLD_REVISION_NOT_FOUND");
}
