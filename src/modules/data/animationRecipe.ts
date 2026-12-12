import path from "node:path";
import type { Workspace } from "../../core/workspace.js";
import type { CatalogRecords } from "./catalogTypes.js";
import type { DataOperation } from "./types.js";
import type { DataDocument } from "./document.js";
import { resolveEffectiveData } from "./effectiveData.js";
import { unitAbilityAnimationRecipe } from "./unitAnimations.js";
import type {
  AnimationAssetSource,
  AnimationModelInventory,
} from "../assets/animationInventory.js";

export type AnimationReader = (
  resources: string[],
  sources: AnimationAssetSource[],
) => Promise<AnimationModelInventory>;

interface AnimationRecipeInput {
  workspace: Pick<Workspace, "root" | "resolveUserPath">;
  records: CatalogRecords;
  document: DataDocument;
  targetFile: string;
  operation: Extract<DataOperation, { op: "recipe.unitAbilityAnimation" }>;
  extraRoots: readonly string[];
  nativePackageProfile(root: string): string | undefined;
  readModels?: AnimationReader;
}

// Resolve the actor and model against the candidate before modifying its animation events.
export async function applyAnimationRecipe({
  workspace,
  records,
  document,
  targetFile,
  operation,
  extraRoots,
  nativePackageProfile,
  readModels,
}: AnimationRecipeInput) {
  if (!readModels) throw Error("UNIT_ANIMATION_ASSET_RESOLVER_UNAVAILABLE");
  const absolute = workspace.resolveUserPath(targetFile);
  const active = [
    ...records
      .filter(
        (r) => r.engineActive !== false && !(r.layer === "workspace" && r.absolute === absolute),
      )
      .flatMap((r) =>
        r.document.objects().map((o) => ({
          ...o,
          file: r.absolute,
          layer: r.layer,
          engineActive: r.engineActive,
        })),
      ),
    ...document
      .objects()
      .map((o) => ({ ...o, file: absolute, layer: "workspace", engineActive: true })),
  ];
  const unique = (domain: string, id: string) => {
    const matches = active.filter((o) => o.domain === domain && o.id === id);
    if (matches.length !== 1)
      throw Error("UNIT_ANIMATION_DECLARATION_UNRESOLVED: " + domain + ":" + id);
    return matches[0];
  };
  const actor = unique("Actor", operation.actor),
    actorState = resolveEffectiveData(actor, active),
    actorModel = actorState.fields.Model;
  if (actorState.unresolvedParents.length || actorModel?.status !== "resolved" || !actorModel.value)
    throw Error("UNIT_ANIMATION_ACTOR_MODEL_UNRESOLVED");
  const model = unique("Model", actorModel.value),
    modelState = resolveEffectiveData(model, active),
    resource = modelState.fields.Model;
  if (modelState.unresolvedParents.length || resource?.status !== "resolved" || !resource.value)
    throw Error("UNIT_ANIMATION_MODEL_RESOURCE_UNRESOLVED");
  const required = Object.values(modelState.fields).filter((f) =>
      /^RequiredAnims(?:\[|$)/.test(f.path),
    ),
    unresolved = required.filter((f) => f.status === "unknown");
  const resources = [
    ...new Set([
      resource.value,
      ...required.filter((f) => f.status === "resolved" && f.value).map((f) => f.value!),
    ]),
  ];
  const roots = extraRoots
    .map((root) => ({
      root,
      order: Math.max(
        -1,
        ...records
          .filter(
            (r) =>
              r.layer === "dependency" &&
              r.dependencyAvailability === "DECLARED_AVAILABLE" &&
              (r.absolute === root || r.absolute.startsWith(root + path.sep)),
          )
          .map((r) => r.declarationOrder ?? -1),
      ),
    }))
    .filter((r) => r.order >= 0)
    .sort((a, b) => b.order - a.order);
  const inventory = await readModels(resources, [
    { root: workspace.root },
    ...roots.map((r) => ({
      root: r.root,
      package: nativePackageProfile(r.root),
    })),
  ]);
  if (
    operation.expectedAssetRevision !== undefined &&
    operation.expectedAssetRevision !== inventory.revision
  )
    throw Error("UNIT_ANIMATION_STALE_ASSET_REVISION");
  const written = unitAbilityAnimationRecipe(document, active, operation, {
    actor: operation.actor,
    unit: operation.unit,
    actorModel: actorModel.value,
    file: inventory.file,
    sha256: inventory.sha256,
    animations: inventory.animations,
  });
  return {
    ...written,
    assetRevision: inventory.revision,
    assets: inventory.assets.map(({ resource, sha256, build }) => ({
      resource,
      sha256,
      ...(build ? { build } : {}),
    })),
    supplementalCoverage: unresolved.length ? "partial" : inventory.supplementalCoverage,
    warnings: [
      ...inventory.warnings,
      ...unresolved.map((f) => "Unresolved supplemental animation field: " + f.path),
    ].slice(0, 8),
  };
}
