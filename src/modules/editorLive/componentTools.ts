// Register Live schemas and dispatch to the current workspace providers. Keep tool
// descriptions aligned with the checks enforced by the provider.

import type { McpServer } from "@modelcontextprotocol/server";
import type { EditorLiveWorkspace } from "./workspace.js";
import {
  cutsceneActorFlagSchema,
  cutsceneAddModelSchema,
  cutsceneAddNodeSchema,
  cutsceneAnimationLayerSchema,
  cutscenePropertyLayerSchema,
  cutsceneCurveOpenSchema,
  cutsceneCreateSchema,
  cutsceneExportSchema,
  cutscenePreviewSchema,
  cutsceneRenameSchema,
  cutsceneAddSoundSchema,
  cutsceneRemoveNodeSchema,
  cutsceneRotateNodeSchema,
  cutsceneMoveNodeSchema,
  cutsceneHeightOffsetSchema,
} from "./cutscenes.js";
import {
  importPrepareSchema,
  importApplySchema,
  importRemoveSchema,
  importVerifySchema,
} from "./imports.js";
import { result } from "./toolResult.js";
export function registerComponentTools(server: McpServer, live: EditorLiveWorkspace) {
  server.registerTool(
    "live.import.prepare",
    {
      description:
        "Stage up to 16 resource files for the current Import window. Supply workspace source paths, flat names and prefix=Assets/<folder>/. The default adds new paths. replaceExisting=true requires a clean map and each destination must match one exact saved file in the original Document Files tree. Up to 16 MiB per file and 64 MiB total.",
      inputSchema: importPrepareSchema,
    },
    async (a) => result(await live.imports.prepare(a)),
  );
  server.registerTool(
    "live.import.apply",
    {
      description:
        "Apply a fresh live.import.prepare snapshot once through original Import Files and folder picker. Native source handles pin the staged resources, prefix and checked files are guarded. In replacement mode the original warning must list exactly the requested destinations. Returns pendingId; request native same-file Save separately, then live.import.verify to compare exact bytes. Unknown submissions never replay. No archive replacement/copy/reopen/automatic save.",
      inputSchema: importApplySchema,
    },
    async (a) => result(await live.imports.apply(a)),
  );
  server.registerTool(
    "live.import.remove",
    {
      description:
        "Remove one exact saved Assets file with the original Import module. Pin the current archive SHA-256 and exact resource path. After remove_submitted, pass pendingId as pendingImportRemovalId to live.document.save, then use pendingId with live.import.verify. Map references are left as authored.",
      inputSchema: importRemoveSchema,
    },
    async (a) => result(await live.imports.remove(a)),
  );
  server.registerTool(
    "live.import.verify",
    {
      description:
        "After native same-file Save, verify exact saved bytes of a pending resource import or the absence of a removed path. Requires pendingId and the same current Import window. Returns the result from the saved archive without replaying the edit.",
      inputSchema: importVerifySchema,
    },
    async (a) => result(await live.imports.verify(a)),
  );
  server.registerTool(
    "live.import.release",
    {
      description:
        "Release an unused resource-import snapshot; never clears a pending native submission.",
      inputSchema: importApplySchema,
    },
    async (a) => result(live.imports.release(a.snapshotId)),
  );
  server.registerTool(
    "live.cutscene.preview",
    {
      description:
        "Read the current scene, camera, preview time, playback speed and bounded scene and timeline trees in the original Cutscenes editor. Open or activate a scene from Document Files. Play and pause use expectedScene. Next frame, previous frame, restart and seek also use expectedTimeMs. Seek requires paused playback. For action=speed, pass expectedScene, expectedSha256, expectedSpeed and speedCommand (increase, decrease, slower, slow, normal, fast or faster). Inspect unknown results before continuing. Preview controls leave the map archive untouched.",
      inputSchema: cutscenePreviewSchema,
    },
    async (a) => result(await live.cutscenes.preview(a)),
  );
  server.registerTool(
    "live.cutscene.export",
    {
      description:
        "Read the current native XML of an active paused document scene, including unsaved edits and property keys. Pass expectedScene, expectedTimelineFingerprint and expectedSha256 from live.cutscene.preview. Uses the original Export Cutscene dialog and a private copy of the scene file with the same basename. Optionally inspect materials, lighting or effects from this same XML snapshot. The map is kept open without Save.",
      inputSchema: cutsceneExportSchema,
    },
    async (a) => result(await live.cutscenes.exportScene(a)),
  );
  server.registerTool(
    "live.cutscene.actor_flag",
    {
      description:
        "Read or set enabled, locked or followTerrain on one exact model actor in the open Cutscenes document scene. Pass expectedScene, expectedTimelineFingerprint and expectedSha256 from live.cutscene.preview. Omit value to read or pass a boolean to set. Lock inspection requires the visible Properties pane. Follow Terrain can require setting the previous value explicitly to restore it. Save is separate.",
      inputSchema: cutsceneActorFlagSchema,
    },
    async (a) => result(await live.cutscenes.actorFlag(a)),
  );
  server.registerTool(
    "live.cutscene.animation_layer_add",
    {
      description:
        "Create and name one animation layer under an exact top-level model actor in the open document scene. Use expectedScene, expectedTimelineFingerprint and expectedSha256 from live.cutscene.preview. Verifies the new native tree branch. Save is separate. Inspect a layer_created or unknown result before another mutation.",
      inputSchema: cutsceneAnimationLayerSchema,
    },
    async (a) => result(await live.cutscenes.addAnimationLayer(a)),
  );
  server.registerTool(
    "live.cutscene.property_layer_add",
    {
      description:
        "Create a property track under an exact top-level model actor. Pass the original Add Property Layer menu label, such as Object - Blend To Terrain, as property, and the scene, timeline fingerprint and archive hash from live.cutscene.preview. Verifies the insertion. Save separately.",
      inputSchema: cutscenePropertyLayerSchema,
    },
    async (a) => result(await live.cutscenes.addPropertyLayer(a)),
  );
  server.registerTool(
    "live.cutscene.curve_open",
    {
      description:
        "Open the stock Curve Editor for an exact property track under a top-level actor in the active document scene. Pass actor, the displayed layer, and the scene, timeline fingerprint and archive hash from live.cutscene.preview. Keep the Properties pane visible so MCP can verify the track type. The tool selects the track and opens its graph without editing keys.",
      inputSchema: cutsceneCurveOpenSchema,
    },
    async (a) => result(await live.cutscenes.openCurve(a)),
  );
  server.registerTool(
    "live.cutscene.create",
    {
      description:
        "Create and name one empty document scene through the original Cutscenes editor. Pass expectedSceneTreeFingerprint and expectedSha256 from live.cutscene.preview. Activates the new timeline and leaves native Save separate. Inspect a draft_created or unknown result before issuing another command.",
      inputSchema: cutsceneCreateSchema,
    },
    async (a) => result(await live.cutscenes.create(a)),
  );
  server.registerTool(
    "live.cutscene.node_add",
    {
      description:
        "Add one stock node directly under the root of the active map-owned Cutscenes timeline. Pass expectedScene, expectedTimelineFingerprint and expectedSha256 from live.cutscene.preview and a node kind. Uses the original Object > Add Node command and verifies the entire bounded timeline. Native Undo and Save are separate. Inspect an unknown result before taking another action.",
      inputSchema: cutsceneAddNodeSchema,
    },
    async (a) => result(await live.cutscenes.addNode(a)),
  );
  server.registerTool(
    "live.cutscene.model_add",
    {
      description:
        "Insert one model from the original visible Models palette under the root of the active map-owned Cutscenes timeline. Pass model as the exact display label with expectedScene, expectedTimelineFingerprint and expectedSha256 from live.cutscene.preview. Filters the palette by model and verifies the inserted subtree. If model_choices is returned, pass one of its exact catalogPaths as catalogPath on a new call. Save separately. Inspect an unknown result before taking another action.",
      inputSchema: cutsceneAddModelSchema,
    },
    async (a) => result(await live.cutscenes.addModel(a)),
  );
  server.registerTool(
    "live.cutscene.sound_add",
    {
      description:
        "Insert one sound from the original Sounds palette at the root of the active map-owned Cutscenes timeline. Pass the exact sound label with expectedScene, expectedTimelineFingerprint and expectedSha256 from live.cutscene.preview. Opens and filters the stock Sounds tab, then verifies one inserted timeline node. If sound_choices is returned, pass one of its exact catalogPaths as catalogPath on a new call. Save separately. Inspect an unknown result before taking another action.",
      inputSchema: cutsceneAddSoundSchema,
    },
    async (a) => result(await live.cutscenes.addSound(a)),
  );
  server.registerTool(
    "live.cutscene.node_remove",
    {
      description:
        "Remove one uniquely named top-level node and its nested rows from an active map-owned Cutscenes timeline. Pass node, expectedScene, expectedTimelineFingerprint and expectedSha256 from live.cutscene.preview. Uses the original Object > Remove Object and verifies the remaining timeline. Native Undo and Save are separate. Inspect an unknown result before taking another action.",
      inputSchema: cutsceneRemoveNodeSchema,
    },
    async (a) => result(await live.cutscenes.removeNode(a)),
  );
  server.registerTool(
    "live.cutscene.node_rotate",
    {
      description:
        "Read or turn a uniquely named top-level model in the active map-owned Cutscenes timeline. Pass node, expectedScene, expectedTimelineFingerprint and expectedSha256 from live.cutscene.preview. Set direction to inspect for the native Facing display, or left/right for one native 45-degree step. The Properties pane must be visible. Save separately and inspect an unknown result before taking another action.",
      inputSchema: cutsceneRotateNodeSchema,
    },
    async (a) => result(await live.cutscenes.rotateNode(a)),
  );
  server.registerTool(
    "live.cutscene.node_height_offset",
    {
      description:
        "Read or adjust Height Offset of a uniquely named top-level model in the open map-owned Cutscenes timeline. Pass node, expectedScene, expectedTimelineFingerprint and expectedSha256 from live.cutscene.preview. Set direction to inspect, raise or lower. Each native Raise or Lower changes the offset by 0.2 and creates two 0.1 native undo steps. The Properties pane must be visible. Save separately.",
      inputSchema: cutsceneHeightOffsetSchema,
    },
    async (a) => result(await live.cutscenes.heightOffset(a)),
  );

  server.registerTool(
    "live.cutscene.node_move",
    {
      description:
        "Move one uniquely named top-level node and its whole branch up or down by one position in an open map-owned Cutscenes timeline. Pass the exact expectedNeighbor and the expectedScene, expectedTimelineFingerprint and expectedSha256 from live.cutscene.preview. Verifies the complete timeline after the original Object menu command. Native Undo and Save are separate.",
      inputSchema: cutsceneMoveNodeSchema,
    },
    async (a) => result(await live.cutscenes.moveNode(a)),
  );

  server.registerTool(
    "live.cutscene.rename",
    {
      description:
        "Rename one uniquely named non-root node in the active map-owned Cutscenes timeline under Document Files. Pass expectedScene, expectedTimelineFingerprint and expectedSha256 from live.cutscene.preview, plus the exact from and to labels. Uses the original inline editor, verifies the entire visible timeline and leaves native Undo and Save separate.",
      inputSchema: cutsceneRenameSchema,
    },
    async (a) => result(await live.cutscenes.rename(a)),
  );
}
