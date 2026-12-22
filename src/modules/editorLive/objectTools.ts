// Register Live schemas and dispatch to the current workspace providers. Keep tool
// descriptions aligned with the checks enforced by the provider.

import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import type { EditorLiveWorkspace } from "./workspace.js";
import { createPlacementGroup, placementGroupSchema } from "./placementGroup.js";
import { placementJobStartSchema } from "./placementJobs.js";
import {
  documentAttachUnitAbilitySchema,
  documentCreateDamageEffectSchema,
  documentCreateDataUnitSchema,
  documentCreateTypedDataSchema,
  documentMapCameraSchema,
  documentMapCamerasSchema,
  documentRegionCircleSchema,
  documentRegionCreateSchema,
  documentRegionDiamondSchema,
  documentRegionListSchema,
  documentRegionRectangleSchema,
  documentRegionRenameSchema,
  documentRegionShapesSchema,
  documentRemoveDataUnitSchema,
} from "./document.js";
import {
  placementWriteSchema,
  placementInspectSchema,
  placementPrepareSchema,
  placementCatalogSchema,
  placementCreateSchema,
  placementPointCreateSchema,
  placementDeleteSchema,
  placementObjectKeySchema,
} from "./placement.js";
import {
  dataListSchema,
  dataReadSchema,
  dataAuthorSchema,
  dataGroupSchema,
  dataGroupRecoverSchema,
} from "./dataXml.js";
import { dataShortcutsSchema } from "./dataShortcuts.js";
import { triggerTargetSchema, triggerPrepareSchema, triggerVerifySchema } from "./triggers.js";
import { result } from "./toolResult.js";
function placementWriteResult(receipt: { status: string }) {
  const response = result(receipt);
  return receipt.status === "applied" || receipt.status === "unchanged"
    ? response
    : { ...response, isError: true };
}

export function registerObjectTools(server: McpServer, live: EditorLiveWorkspace) {
  server.registerTool(
    "live.trigger.inspect",
    {
      description:
        "Read bounded native trigger-library/map root labels from the exact current Triggers window. No map copy/save/reopen. Native handles are transient UI identities; this is not a full graph snapshot.",
      inputSchema: triggerTargetSchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.triggers.inspect(a)),
  );
  server.registerTool(
    "live.trigger.prepare",
    {
      description:
        "Reuse the existing typed GUI generator on either an inline plan or a saved workspace planFile (exactly one; one trigger.plan request or batch) to prepare one new self-contained native library. Includes real folders, events, variables, functions and actions; no Custom Script. Core references and embedded English names only; translated/non-name text and map-instance references refuse before import. Tool-owned component files only, no map copy. Returns a 10-minute single-use planId; does not apply or save.",
      inputSchema: triggerPrepareSchema,
    },
    async (a) => result(await live.triggers.prepare(a)),
  );
  server.registerTool(
    "live.trigger.apply",
    {
      description:
        "Import a prepared new GUI library once through original Import Library in the current document. Checks the same window/process, saved archive and root labels, then re-exports the selected new library for graph readback. Never overwrites existing map-root triggers or reopens/copies/saves the map. Unknown outcomes consume the plan and never replay. Native graph readback, compilation and gameplay are separate.",
      inputSchema: z.object({ planId: z.string().uuid() }).strict(),
    },
    async (a) => result(await live.triggers.apply(a.planId)),
  );
  server.registerTool(
    "live.trigger.release",
    {
      description:
        "Release an unused prepared GUI library without changing the current map; local preparation artifacts remain.",
      inputSchema: z.object({ planId: z.string().uuid() }).strict(),
    },
    async (a) => result(live.triggers.release(a.planId)),
  );
  server.registerTool(
    "live.trigger.verify",
    {
      description:
        "Recover verification without replaying import: select the uniquely named current GUI library, export it with the original Editor and compare the complete graph with a saved expected SC2Lib component file. May change UI selection/open its owned export dialog, but no map content, archive copy, save or reopen. Returns graph readback separately from compilation/gameplay.",
      inputSchema: triggerVerifySchema,
    },
    async (a) => result(await live.triggers.verify(a)),
  );
  server.registerTool(
    "live.placement.catalog",
    {
      description:
        "Read a bounded page of the original catalog palette for a fresh placement snapshot. Selects List palette style; does not change map content. Returns exact display types/rows and a stale guard hash for live.placement.create. Current UI filters apply; this is not a complete dependency catalog.",
      inputSchema: placementCatalogSchema,
    },
    async (a) => result(await live.placement.catalog(a)),
  );
  server.registerTool(
    "live.placement.create",
    {
      description:
        "Create one new Doodad or Unit from the original palette in the current open document, without an existing instance of its type. Use a fresh inspect snapshot and exact catalog row/display type/hash. Optional expectedId checks the original brush's catalog ID before creation. Units require an explicit available owner. Native properties verify name/coordinates/owner; footprint/grid adjustments retain failed exact verification. Creation submits once; unknown/partial results never replay. No map copy/reopen/save. Current scene/group bounds apply.",
      inputSchema: placementCreateSchema,
    },
    async (a) => placementWriteResult(await live.placement.create(a)),
  );
  server.registerTool(
    "live.placement.create_point",
    {
      description:
        "Create one named Normal Point in the original current 98745 map at a half-unit position. Selects the Points layer, verifies native count, type, name and coordinates, and preserves an existing exact match. Use the current archive SHA-256. Save separately for a durable archive revision. An uncertain addition is never replayed.",
      inputSchema: placementPointCreateSchema,
    },
    async (a) => placementWriteResult(await live.placement.createPoint(a)),
  );
  server.registerTool(
    "live.placement.region_rectangle",
    {
      description:
        "Inspect one uniquely named map region with a single positive rectangle in original 98745 Region Properties. Apply patch.bounds with half-unit coordinates and the current clean archive SHA-256. Verifies the complete native rectangle before OK. Save separately for exact saved-revision Undo and Redo.",
      inputSchema: documentRegionRectangleSchema,
    },
    async (a) => result(await live.document.regionRectangle(a)),
  );
  server.registerTool(
    "live.placement.region_circle",
    {
      description:
        "Inspect one uniquely named map region with a single positive circle in original 98745 Region Properties. Apply patch.geometry with half-unit x, y and radius and the current clean archive SHA-256. Verifies the original center and diameter before OK. Save separately for exact saved-revision Undo and Redo.",
      inputSchema: documentRegionCircleSchema,
    },
    async (a) => result(await live.document.regionCircle(a)),
  );
  server.registerTool(
    "live.placement.region_diamond",
    {
      description:
        "Inspect one uniquely named map region with a single positive diamond in original 98745 Region Properties. Apply patch.geometry with half-unit x, y, width and height and the current clean archive SHA-256. Save separately.",
      inputSchema: documentRegionDiamondSchema,
    },
    async (a) => result(await live.document.regionDiamond(a)),
  );
  server.registerTool(
    "live.placement.regions",
    {
      description:
        "Inspect the current 98745 Regions palette. Returns its names, visibility, archive SHA-256 and list fingerprint for a guarded native region creation.",
      inputSchema: documentRegionListSchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.document.listRegions(a)),
  );
  server.registerTool(
    "live.placement.region_create",
    {
      description:
        "Create one positive circle, rectangle or diamond directly in the current 98745 document. Supply the archive hash and expectedFingerprint from live.placement.regions. The Editor chooses the name. The tool verifies a single addition and exact native geometry. The original Add and geometry edit can be two native history steps. Save separately for a single exact archived revision. Never replay an uncertain addition.",
      inputSchema: documentRegionCreateSchema,
    },
    async (a) => result(await live.document.createRegion(a)),
  );
  server.registerTool(
    "live.placement.region_shapes",
    {
      description:
        "Inspect the ordered shapes of a named region in original 98745 Region Properties. All edits require the current archive SHA-256 and latest patch.expectedFingerprint. Add a circle, rectangle or diamond, or update a one-based index with its new polarity and optional geometry. Remove one positive shape or cutout with patch.action=remove and patch.index, leaving at least one shape. The original OK commits the verified draft once. Save separately.",
      inputSchema: documentRegionShapesSchema,
    },
    async (a) => result(await live.document.regionShapes(a)),
  );
  server.registerTool(
    "live.placement.region_rename",
    {
      description:
        "Rename one uniquely named region through the original 98745 Region Properties General tab. Provide the current archive SHA-256, the fingerprint from live.placement.regions, the exact old name and the new name. Rejects duplicates and verifies the updated palette. Save separately.",
      inputSchema: documentRegionRenameSchema,
    },
    async (a) => result(await live.document.renameRegion(a)),
  );
  server.registerTool(
    "live.data.create_unit",
    {
      description:
        "Create a regular map-local CUnit through original 98745 Data Add Unit. Supply a new ID, display name, playable race or Neutral and the current archive SHA-256. Checks All Data for a duplicate and verifies the new entry's native local source. Save separately. Never replay an uncertain addition.",
      inputSchema: documentCreateDataUnitSchema,
    },
    async (a) => result(await live.document.addDataUnit(a)),
  );
  server.registerTool(
    "live.data.remove_unit",
    {
      description:
        "Remove one exact map-local Unit through original 98745 Remove Unit. Supply the Terrain window ID, Unit ID and current archive SHA-256. Verifies that the local entry was removed. Use the returned dataWindowId with mode=native for the original Edit history. Save separately. Never replay an uncertain removal.",
      inputSchema: documentRemoveDataUnitSchema,
    },
    async (a) => result(await live.document.removeDataUnit(a)),
  );
  server.registerTool(
    "live.data.attach_unit_ability",
    {
      description:
        "Append a loaded Ability to an exact map-local Unit's ability list through original 98745 Modify Value. Preserves existing links and their order. Supply the Terrain window ID, current archive SHA-256, Unit ID and Ability ID. Save separately. Use dataWindowId with mode=native for Edit history.",
      inputSchema: documentAttachUnitAbilitySchema,
    },
    async (a) => result(await live.document.changeUnitAbility(a, "attach")),
  );
  server.registerTool(
    "live.data.detach_unit_ability",
    {
      description:
        "Remove a single exact Ability ID from a map-local Unit's ability list through original 98745 Modify Value. Preserves the order of the remaining links. Supply the Terrain window ID, current archive SHA-256, Unit ID and Ability ID. Save separately. Use dataWindowId with mode=native for Edit history.",
      inputSchema: documentAttachUnitAbilitySchema,
    },
    async (a) => result(await live.document.changeUnitAbility(a, "detach")),
  );
  server.registerTool(
    "live.data.create_damage_effect",
    {
      description:
        "Create a map-local CEffectDamage through original 98745 Data Add Effect. Supply a new ID, display name and the clean current archive SHA-256. Checks All Data for a duplicate and verifies the new entry's native local source. Save separately. Never replay an uncertain addition.",
      inputSchema: documentCreateDamageEffectSchema,
    },
    async (a) => result(await live.document.addDamageEffect(a)),
  );
  server.registerTool(
    "live.data.create_entry",
    {
      description:
        "Use the original 98745 Add dialog to create a map-local CAbilEffectTarget or CActorModel, including the first entry in its catalog. Supply entry.type, entry.id, entry.name and the current archive SHA-256. Checks All Data for a duplicate and verifies the new local entry. Use dataWindowId for native history. unsavedAnchor=true allows author_group to use the new entry before Save.",
      inputSchema: documentCreateTypedDataSchema,
    },
    async (a) => result(await live.document.addTypedData(a)),
  );
  registerCameraJobsAndObjectEdits(server,live);
}

function registerCameraJobsAndObjectEdits(server: McpServer, live: EditorLiveWorkspace) {
  server.registerTool(
    "live.placement.cameras",
    {
      description:
        "List cameras from the current 98745 map's original Cameras palette. Capture the current native view as one camera with patch.captureView=true, the returned expectedFingerprint and the archive SHA-256. Checks the complete palette before the original Create Camera action. Save separately.",
      inputSchema: documentMapCamerasSchema,
    },
    async (a) => result(await live.document.mapCameras(a)),
  );
  server.registerTool(
    "live.placement.camera",
    {
      description:
        "Read one uniquely named camera's original 98745 target x/y, distance, pitch and yaw. Set includeOptics=true to also read field of view, roll, clipping, target Z offset, depth-of-field values, DoF Type and Bokeh controls. Patch supported fields using the current archive SHA-256. depthOfFieldType accepts native values 0 or 1. Save separately for exact saved-revision history.",
      inputSchema: documentMapCameraSchema,
    },
    async (a) => result(await live.document.mapCamera(a)),
  );
  server.registerTool(
    "live.placement.create_group",
    {
      description:
        "Place up to eight Doodads or Units directly in the current open map in one call, using exact palette display types and half-unit coordinates. Selects the layer and refreshes scene/palette guards for every object. Units require owner. Stops at the first ambiguous palette, failure, partial or unknown result and never replays placement. Earlier objects remain in the open document; no save, map copy or reopen. Uses the original editor controls and existing placement limits; visual appearance and pathing are not verified.",
      inputSchema: placementGroupSchema,
    },
    async (a) => result(await createPlacementGroup(live.placement, a)),
  );
  server.registerTool(
    "live.placement.job_start",
    {
      description:
        "Start one process-local background series of up to 50 direct native palette placements in the open map. Returns jobId immediately; poll job_status. Stops on first failure or uncertain outcome and never retries or reopens. saveOnComplete=true invokes native Save in the same file once, only after all placements succeed and the user requested saving; includes their other unsaved changes. Cancellation and MCP shutdown stop at the next object boundary. Other live edits are blocked during this job. Existing 8192-object scene and 64-per-type bounds still apply.",
      inputSchema: placementJobStartSchema,
    },
    async (a) => result(live.placementJobs.start(a)),
  );
  server.registerTool(
    "live.placement.job_status",
    {
      description:
        "Poll a process-local live placement job. Running, applied, stopped and cancelled are distinct; earlier completed objects remain in the open map. The job ID is invalid after MCP restart. Save separately after the job has stopped and the user requested it.",
      inputSchema: z.object({ jobId: z.string().uuid() }).strict(),
      annotations: { readOnlyHint: true },
    },
    async (a) => result(live.placementJobs.status(a.jobId)),
  );
  server.registerTool(
    "live.placement.job_cancel",
    {
      description:
        "Request cancellation at the next object boundary; the current submitted placement is allowed to finish and is never replayed. A native Save already submitted cannot be cancelled. Poll job_status until terminal. Does not undo earlier objects.",
      inputSchema: z.object({ jobId: z.string().uuid() }).strict(),
    },
    async (a) => result(live.placementJobs.cancel(a.jobId)),
  );
  server.registerTool(
    "live.data.list",
    {
      description:
        "Discover map-local Data records by dataspace without knowing an object ID. English x64 Editor 98745. Reads the current committed XML including unsaved edits. May select the original map source and XML view. Optional text matches ID, XML type or parent. Use fingerprint as expectedFingerprint on a grouped edit. Continue with nextOffset as offset and catalogRevision as expectedRevision. Manual uncommitted input is protected.",
      inputSchema: dataListSchema,
    },
    async (a) => result(await live.data.list(a)),
  );
  server.registerTool(
    "live.data.read",
    {
      description:
        "Snapshot one map-local XML dataspace in the current document. Accepts its Terrain or Data window. Use unit for an existing local Unit, or domain and object for an existing local catalog anchor. To read a record found in another dataspace, pass dataspace from live.data.list with the record domain and object. This works before Save. Optional fields returns exact XML for up to 12 declared field paths in that record, including pending typed edits. A null XML value means the field is absent from the local declaration. Use indexed or [#ordinal] selectors for arrays. See live.capabilities for Data domains. Unit supports English x64 Editor 5.0.17.98310 and 5.0.17.98745. Other domains use 5.0.17.98745.",
      inputSchema: dataReadSchema,
    },
    async (a) => result(await live.data.read(a)),
  );
  server.registerTool(
    "live.data.author",
    {
      description:
        "Reuse existing compact MCP Data recipes against a live.data.read snapshot. All data commands target its current XML dataspace; omit file=. Stages a validated catalog in an internal component workspace; no map archive copy. apply=false previews, apply=true commits once through original Commit XML Changes and verifies full native XML. When a typed link needs native lookup, a clean buffer and the same exact domain, ID and source are required before commit. On 98745, verifyModel=true checks each changed identity and adds a confirmed catalog file to the same MCP Undo and Redo history as author_group. Snapshots read by dataspace enable this check by default. Other component changes, anchor removal, stale buffers and cross-document writes refuse. No native Save. Native XML verification alone does not prove animation/model playback.",
      inputSchema: dataAuthorSchema,
    },
    async (a) => result(await live.data.author(a)),
  );
  server.registerTool(
    "live.data.author_group",
    {
      description:
        "Prepare or apply one group across distinct native XML dataspaces in the same open map. Use a local anchor plus a Data script or add-only Catalog XML. For a record returned by live.data.list, its domain/object identify the record and dataspace selects its XML file. Edits naming the same dataspace run in request order and commit that file once. Set expectedFingerprint per edit from the list, read or group preview to reject intervening changes. To create first entries, use catalog=true with add-only XML and omit object. See live.capabilities for firstEntryCatalogs. Supply unitAbility to attach an Ability created in the group. Supply createUnit with the same Unit ID, name and race to include native Unit creation in the group. One MCP Undo or Redo covers the entire group. Use group recovery after an uncertain commit. Save separately.",
      inputSchema: dataGroupSchema,
    },
    async (a) => result(await live.data.authorGroup(a)),
  );
  server.registerTool(
    "live.data.group_recover",
    {
      description:
        "Recover an interrupted Live Data group in the exact original Data window. Supply its groupId and choose restore=before or after. Reads every current XML dataspace before submitting only the verified changes still needed. Unrecognized or pending manual XML refuses.",
      inputSchema: dataGroupRecoverSchema,
    },
    async (a) => result(await live.data.groupRecover(a)),
  );
  server.registerTool(
    "live.data.shortcuts",
    {
      description:
        "Start, inspect, or stop Ctrl+Z and Ctrl+Y routing for verified MCP Data group history in this exact open Data window on 98745. Start requires an available MCP history step. Text fields, pending manual XML and other windows retain their original shortcuts. The binding requires this MCP connection and stops on a stale or uncertain history step. Save separately.",
      inputSchema: dataShortcutsSchema,
    },
    async (a) => result(await live.dataShortcuts.configure(a)),
  );
  server.registerTool(
    "live.data.release",
    {
      description:
        "Release an unused live Data snapshot without changing the open map; retained preparation artifacts remain available.",
      inputSchema: z.object({ snapshotId: z.string().uuid() }).strict(),
    },
    async (a) => result(live.data.release(a.snapshotId)),
  );
  server.registerTool(
    "live.placement.prepare",
    {
      description:
        "Select the original Terrain Doodads (default), Units or qualified 98745 Points layer in the exact current document before placement inspection. Changes only the active UI layer. Existing user dialogs are preserved.",
      inputSchema: placementPrepareSchema,
    },
    async (a) => result(await live.placement.prepare(a)),
  );
  server.registerTool(
    "live.placement.inspect",
    {
      description:
        "Inspect the active original Terrain layer and issue a 90-second snapshot with row keys. Use exact type or name to filter large scenes. Page the matches with offset and limit while expectedSceneHash pins the full scene. details=true reads native properties for up to 32 selected rows. Keys belong to the snapshot and expire after scene edits.",
      inputSchema: placementInspectSchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.placement.inspect(a)),
  );
  server.registerTool(
    "live.placement.inspect_object",
    {
      description:
        "Read the native properties of one Doodad or Unit selected by objectKey from a fresh live.placement.inspect snapshot. Guards the full current scene before and after opening the original properties dialog; changes selection only. Returns coordinates, name and Unit owner. Does not consume the snapshot, mutate, save or reopen the map.",
      inputSchema: placementObjectKeySchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.placement.inspectObject(a)),
  );
  server.registerTool(
    "live.placement.delete",
    {
      description:
        "Delete exactly one current Doodad/Unit from a fresh scene snapshot through original Clear. Saved GUI and Galaxy literal references block deletion. Review unsaved edits, dynamic IDs and uncertain matches manually before setting acknowledgeUncheckedReferences=true. Row keys are not persistent IDs. At most 32 listed objects: visible native property fingerprints of every remaining instance must match despite row reindexing. Native selection, scene, archive and process guards apply. Unknown deletions consume the snapshot and never replay. No copy/reopen/save; confirmation dialogs stay untouched. Whole-document native Save can serialize other loaded object fields and needs separate comparison.",
      inputSchema: placementDeleteSchema,
    },
    async (a) => placementWriteResult(await live.placement.delete(a)),
  );
  server.registerTool(
    "live.placement.duplicate",
    {
      description:
        "On Editor 98310, duplicate one Doodad or Unit from a fresh live.placement.inspect snapshot using the original clipboard, then set exact half-unit x/y and optional name. Native instance/count/coordinate readback is required. Save separately. Unknown or partial creation never replays.",
      inputSchema: placementWriteSchema,
    },
    async (a) => placementWriteResult(await live.placement.duplicate(a)),
  );
  server.registerTool(
    "live.placement.move",
    {
      description:
        "Move one existing Doodad, Unit or named Normal Point in the current open Terrain document using a fresh live.placement.inspect snapshot and instance key. A Point keeps its name; Doodads and Units accept an optional new name. Exact native half-unit coordinate readback. No archive write/reopen/copy. Manual dialog edits are preserved; unknown commits never replay.",
      inputSchema: placementWriteSchema,
    },
    async (a) => placementWriteResult(await live.placement.move(a)),
  );
}
