import {promisify} from "node:util";
import {gunzip} from "node:zlib";
import type {Snapshot} from "./sceneSnapshot.js";
import { PlanStore } from "../../core/planStore.js";

import { promises as fs } from "node:fs";
import path from "node:path";

import { safeArchivePath } from "../../archive/archiveAdapter.js";
import { Workspace } from "../../core/workspace.js";
import {worldPalette} from "./worldPalette.js";
import { prepareMissionCatalog } from "../mission/appearance.js";
import { PlacementDocument } from "../../core/formats/placementDocument.js";
import { parseState } from "./terrainAccess.js";

import { digest } from "./buildSupport.js";
import { nativeCatalogs } from "./buildFoundation.js";

import { sightAssets } from "./sceneVisibility.js";
import { verifyComponents, type Frozen } from "./planningStages.js";
import type {BuildInputs} from "./planSession.js";

export const maxBytes = 192 * 1024 * 1024;
const decompress=promisify(gunzip);
async function checkedBytes(parent: string, frozen: Frozen) {
  const file = path.join(parent, "atlas.gz");
  if ((await fs.stat(file)).size > maxBytes) throw Error("WORLD_ATLAS_SIZE_LIMIT");
  const bytes = await fs.readFile(file);
  if (digest(bytes) !== frozen.sha256) throw Error("WORLD_STALE_ATLAS");
  return bytes;
}

export async function openScene(parent: string, frozen: Frozen) {
  return decodeScene(await checkedBytes(parent, frozen), frozen);
}

async function decodeScene(bytes: Buffer, frozen: Frozen) {
  const raw = await decompress(bytes, { maxOutputLength: maxBytes });
  const data: Snapshot = JSON.parse(raw.toString("utf8"));
  const files = new Map<string, Buffer>(
    data.files.map(([name, value]) => [safeArchivePath(name), Buffer.from(value, "base64")]),
  );
  verifyComponents(
    frozen.components,
    Object.fromEntries([...files].map(([name, value]) => [name, digest(value)])),
  );
  const state = parseState(files);
  const objects = new PlacementDocument(files.get("Objects")!.toString("utf8"));
  return {
    bytes: raw.length * 3,
    hashes: frozen.components,
    state,
    objects,
    files,
    index: data.index,
    preflight: data.preflight,
    evidence: data.evidence,
  };
}

// Only read-only lookups share decoded state. Build and verify always reopen an independent copy.
export class AtlasReader {
  private readonly cache = new PlanStore<Awaited<ReturnType<typeof decodeScene>>>(
    3,
    96 * 1024 * 1024,
    "WORLD_ATLAS_CACHE_LIMIT",
    undefined,
    (scene) => scene.bytes,
  );
  async read(parent: string, frozen: Frozen) {
    const bytes = await checkedBytes(parent, frozen);
    const hit = this.cache.get(frozen.sha256);
    if (hit) {
      verifyComponents(frozen.components, hit.hashes);
      return hit;
    }
    const scene = await decodeScene(bytes, frozen);
    if (scene.bytes <= 96 * 1024 * 1024) this.cache.set(frozen.sha256, scene);
    return scene;
  }
}

export async function restoreScene(inputs: BuildInputs, frozen: Frozen) {
  const { attempt, spec, key, signal, planId } = inputs;
  const {
    files,
    state,
    objects,
    preflight,
    index: previousIndex,
    evidence: e,
  } = await openScene(path.dirname(attempt), frozen);
  const dir = path.join(attempt, "components"),
    archive = path.join(attempt, "world.SC2Map");
  for (const [name, value] of files) {
    signal?.throwIfAborted();
    const target = path.join(dir, name);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, value, { flag: "wx" });
  }
  const audit = path.join(attempt, "Architecture-Preflight.json");
  if (preflight) await fs.writeFile(audit, JSON.stringify({ ...JSON.parse(preflight), planId }));
  const providers = inputs.getProviders();
  const copy = new Workspace(dir);
  const resolvedDependencies = await providers.document.dependencies.resolve(
    spec.dependencies,
    true,
  );
  const browse = await prepareMissionCatalog(
    copy,
    providers.casc,
    { resolvedDependencies },
    await nativeCatalogs(providers, !!e.lighting || !!spec.architecture?.exposureRepair),
  );
  const palette = worldPalette(browse,copy,providers.casc);
  inputs.finishStage("restoreAtlas");
  return {
    ...e,
    previousIndex,
    description: e,
    state,
    objects,
    dir,
    archive,
    providers,
    copy,
    browse,
    palette,
    surface: { ...e.surface, files },
    decoration: e.decoration,
    decor: e.decoration.placements,
    sightModels: sightAssets(palette),
    authoredIds: new Set(e.authoredIds),
    scenicTypes: new Set(e.scenicTypes),
    architecturePreflight: preflight ? key(audit) : undefined,
  };
}
