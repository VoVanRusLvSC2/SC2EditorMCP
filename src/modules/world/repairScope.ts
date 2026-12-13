import path from "node:path";
import { PlacementDocument } from "../../core/formats/placementDocument.js";
import { coveragePlacements } from "./worldCoverage.js";
import { TextureMasks, SyncTextureInfo } from "../terrain/document.js";
import type { compiledArchitectureSurvey } from "./architectureSurface.js";
import type { sceneAudit } from "./sceneAudit.js";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import type { Workspace } from "../../core/workspace.js";

type Survey = ReturnType<typeof compiledArchitectureSurvey>;
type Mask = ReturnType<typeof sceneAudit>["purpose"];
type Archive = {
  planId: string;
  revision: string;
  architecture?: {
    audit: string;
    auditSha256: string;
    atlas?: { survey: string; surveySha256: string };
  };
};
async function read(workspace: Workspace, record: Archive) {
  const a = record.architecture;
  if (!a?.atlas) throw Error("WORLD_REPAIR_SURVEY_MISSING");
  const verified = async (file: string, hash: string) => {
    const bytes = await fs.readFile(workspace.resolveUserPath(file));
    if (createHash("sha256").update(bytes).digest("hex") !== hash)
      throw Error("WORLD_REPAIR_EVIDENCE_CHANGED");
    return JSON.parse(bytes.toString("utf8"));
  };
  const survey = await verified(a.atlas.survey, a.atlas.surveySha256),
    audit = await verified(a.audit, a.auditSha256);
  if (
    survey.source?.sha256 !== record.revision ||
    survey.source?.planId !== record.planId ||
    audit.archiveSha256 !== record.revision ||
    !audit.archiveComponentsVerified ||
    !audit.compositionAudit?.purpose
  )
    throw Error("WORLD_REPAIR_EVIDENCE_STALE");
  const components: Record<string, string> = audit.components;
  if (!components?.t3TextureMasks) throw Error("WORLD_REPAIR_MASK_MISSING");
  const masks = async () => {
    const bytes = await fs.readFile(
      path.join(path.dirname(workspace.resolveUserPath(a.audit)), "components", "t3TextureMasks"),
    );
    if (createHash("sha256").update(bytes).digest("hex") !== components.t3TextureMasks)
      throw Error("WORLD_REPAIR_MASK_CHANGED");
    return new TextureMasks(bytes);
  };
  const xml = await fs.readFile(
    path.join(path.dirname(workspace.resolveUserPath(a.audit)), "components", "Objects"),
  );
  if (createHash("sha256").update(xml).digest("hex") !== components.Objects)
    throw Error("WORLD_REPAIR_OBJECTS_CHANGED");
  const detailed = repairPlacements(xml.toString("utf8"), survey.placements);
  return {
    components,
    masks,
    sync: async () => {
      const bytes = await fs.readFile(
        path.join(
          path.dirname(workspace.resolveUserPath(a.audit)),
          "components",
          "t3SyncTextureInfo",
        ),
      );
      if (createHash("sha256").update(bytes).digest("hex") !== components.t3SyncTextureInfo)
        throw Error("WORLD_REPAIR_SYNC_CHANGED");
      return new SyncTextureInfo(bytes);
    },
    survey: {
      width: survey.width as number,
      height: survey.height as number,
      placements: detailed,
    },
    mask: audit.compositionAudit.purpose as Mask,
  };
}

// Appending equipment may renumber unrelated doodads. Preserve unit IDs
// for Galaxy bindings and every visual attribute of both kinds.
export function repairPlacements(xml: string, survey: Survey["placements"]) {
  const objects = new PlacementDocument(xml).list().map((o) => {
    if (o.kind !== "ObjectDoodad") return o;
    const attributes = { ...o.attributes };
    delete attributes.Id;
    return { ...o, id: undefined, attributes };
  });
  return coveragePlacements(objects, survey);
}
type RegionInput = Pick<Survey, "width" | "height"> & {
  placements: readonly (ReturnType<typeof coveragePlacements>[number] & { extent?: unknown })[];
};
export function changedRegions(
  before: RegionInput,
  after: RegionInput,
  mask: Pick<Mask, "regionMaskOneBased" | "regionIds">,
  sites: string[],
) {
  const w = before.width,
    h = before.height;
  const owner = Buffer.from(mask.regionMaskOneBased, "base64");
  if (w !== after.width || h !== after.height || owner.length !== w * h)
    throw Error("WORLD_REPAIR_INCOMPATIBLE_GRID");
  const byRegion = new Map<
    string,
    { site: string; added: number; removed: number; requested: boolean }
  >();
  const decals: { site: string; x: number; y: number }[] = [];
  const counts = new Map<string, number>();
  function record(s: typeof before, sign: number) {
    for (const p of s.placements) {
      const key = JSON.stringify([
        p.x,
        p.y,
        p.kind,
        p.id,
        p.kind === "TerrainObject" ? p.extent : [p.owner, p.rotation, p.scale, p.appearance],
      ]);
      counts.set(key, (counts.get(key) ?? 0) + sign);
    }
  }
  record(before, -1);
  record(after, 1);
  for (const [key, n] of counts) {
    if (!n) continue;
    const [x, y, kind, catalog] = JSON.parse(key);
    const id =
      x >= 0 && y >= 0 && x < w && y < h
        ? mask.regionIds[owner[Math.floor(y) * w + Math.floor(x)] - 1]
        : undefined;
    const site = id ?? "(unassigned)";
    if (n > 0 && kind === "ObjectDoodad" && catalog === "Decal" && sites.includes(site))
      decals.push({ site, x, y });
    const row = byRegion.get(site) ?? {
      site,
      added: 0,
      removed: 0,
      requested: !!id && sites.includes(id),
    };
    if (n < 0) row.removed -= n;
    else row.added += n;
    byRegion.set(site, row);
  }
  const regions = [...byRegion.values()];
  return {
    regions,
    ...(decals.length && { decals }),
    unrequested: regions.filter((r) => !r.requested).map((r) => r.site),
    scope:
      "Archived units and doodads including transform, variation, flags, unit IDs and terrain extents against the previous region mask",
  };
}
// Only the dominant-layer byte may follow a mask edit. Compare every
// other byte, including version, names, bank selector and native padding.
export function derivedLayerChanges(
  a: SyncTextureInfo,
  b: SyncTextureInfo,
  old: TextureMasks,
  next: TextureMasks,
  changed: readonly { x: number; y: number }[],
) {
  if (
    a.width !== b.width ||
    a.height !== b.height ||
    a.version !== b.version ||
    a.dataOffset !== b.dataOffset ||
    a.bytes.length !== b.bytes.length ||
    [old, next].some((m) => m.width !== a.width * 8 || m.height !== a.height * 8)
  )
    return;
  const expected = Buffer.from(a.bytes);
  const dominant = (m: TextureMasks, x: number, y: number) => {
    const sums = new Uint16Array(8);
    for (let dy = 0; dy < 8; dy++)
      for (let dx = 0; dx < 8; dx++)
        for (let i = 0; i < 8; i++) sums[i] += m.get(8 * x + dx, 8 * y + dy, i);
    return sums.indexOf(Math.max(...sums));
  };
  let updates = 0;
  for (const p of changed) {
    const x = Math.floor(p.x),
      y = Math.floor(p.y);
    if (
      !Number.isSafeInteger(x) ||
      !Number.isSafeInteger(y) ||
      x < 0 ||
      y < 0 ||
      x >= a.width ||
      y >= a.height
    )
      return;
    const i = a.cellOffset(x, y);
    if (a.bytes[i] !== dominant(old, x, y) || b.bytes[i] !== dominant(next, x, y)) return;
    if (expected[i] !== b.bytes[i]) updates++;
    expected[i] = b.bytes[i];
  }
  return expected.equals(b.bytes) ? { visited: changed.length, updates } : undefined;
}

export async function inspectRepairScope(
  workspace: Workspace,
  source: Archive,
  candidate: Archive,
  sites: string[],
) {
  const before = await read(workspace, source),
    after = await read(workspace, candidate);
  const placements = changedRegions(before.survey, after.survey, before.mask, sites);
  const surface = protectedSurfaceChanges(before.components, after.components);
  const same = before.components.t3TextureMasks === after.components.t3TextureMasks;
  const masks = same ? undefined : await Promise.all([before.masks(), after.masks()]);
  const materials = !masks
    ? { cells: 0, texels: 0, regions: [], unrequested: [] }
    : changedMaterialRegions(
        masks[0],
        masks[1],
        before.mask,
        sites,
        before.survey.width,
        before.survey.height,
      );
  const sync =
    masks &&
    materials.changed?.length &&
    !materials.unrequested.length &&
    before.components.t3SyncTextureInfo &&
    after.components.t3SyncTextureInfo
      ? derivedLayerChanges(
          await before.sync(),
          await after.sync(),
          masks[0],
          masks[1],
          materials.changed,
        )
      : undefined;
  if (sync && surface.includes("t3SyncTextureInfo"))
    surface.splice(surface.indexOf("t3SyncTextureInfo"), 1);
  if (masks) {
    if (!masks[0].bytes.subarray(0, 64).equals(masks[1].bytes.subarray(0, 64)))
      surface.push("t3TextureMasks");
    if (materials.cells && !sync && !surface.includes("t3SyncTextureInfo"))
      surface.push("t3SyncTextureInfo");
    // All cells contribute to the proofs above. Only compact repairs return
    // individual positions for the optional gameplay projection.
    if (materials.cells > 1024) delete materials.changed;
  }
  return {
    ...(sync && { sync }),
    ...placements,
    materials,
    surface,
    unrequested: [
      ...new Set([
        ...placements.unrequested,
        ...materials.unrequested,
        ...surface.map((name) => "component:" + name),
      ]),
    ],
    scope:
      placements.scope +
      "; all 8x8 texture weights per cell and protected terrain component hashes",
  };
}

// Automatic light, equipment and wear edits cannot change heights, pathing,
// banks or water. Unknown terrain data is kept protected as well.
export function protectedSurfaceChanges(
  before: Record<string, string>,
  after: Record<string, string>,
) {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter(
      (k) =>
        /^(t3|CellAttribute_|Base\.SC2Data\/GameData\/WaterData\.xml$)/.test(k) &&
        k !== "t3Terrain.version" &&
        k !== "t3TextureMasks" &&
        before[k] !== after[k],
    )
    .sort();
}

export function changedMaterialRegions(
  a: TextureMasks,
  b: TextureMasks,
  mask: Pick<Mask, "regionMaskOneBased" | "regionIds">,
  sites: string[],
  width: number,
  height: number,
) {
  const owner = Buffer.from(mask.regionMaskOneBased, "base64");
  if (
    owner.length !== width * height ||
    [a, b].some((m) => m.width !== width * 8 || m.height !== height * 8)
  )
    throw Error("WORLD_REPAIR_INCOMPATIBLE_GRID");
  const bySite = new Map<
    string,
    { site: string; cells: number; texels: number; requested: boolean }
  >();
  const changed: { site: string; x: number; y: number }[] = [];
  let cells = 0,
    texels = 0;
  const stride = (a.width * a.height) / 2;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      let n = 0;
      for (let dy = 0; dy < 8; dy++) {
        const start = a.byteIndex(x * 8, y * 8 + dy, 0);
        for (let k = start; k < start + 4; k++) {
          let diff = 0;
          for (let layer = 0, i = k; layer < 8; layer++, i += stride)
            diff |= a.bytes[i] ^ b.bytes[i];
          n += Number(!!(diff & 240)) + Number(!!(diff & 15));
        }
      }
      if (!n) continue;
      cells++;
      texels += n;
      const site = mask.regionIds[owner[y * width + x] - 1] ?? "(unassigned)";
      const row = bySite.get(site) ?? {
        site,
        cells: 0,
        texels: 0,
        requested: sites.includes(site),
      };
      changed.push({ site, x: x + 0.5, y: y + 0.5 });
      row.cells++;
      row.texels += n;
      bySite.set(site, row);
    }
  const regions = [...bySite.values()];
  return {
    cells,
    texels,
    ...(cells > 0 && { changed }),
    regions,
    unrequested: regions.filter((r) => !r.requested).map((r) => r.site),
  };
}
