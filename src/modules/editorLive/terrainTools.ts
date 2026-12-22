// Register Live schemas and dispatch to the current workspace providers. Keep tool
// descriptions aligned with the checks enforced by the provider.

import type { McpServer } from "@modelcontextprotocol/server";
import type { EditorLiveWorkspace } from "./workspace.js";
import {
  liveTerrainCliffSchema,
  liveTerrainFlattenSchema,
  liveTerrainLayerSchema,
  liveTerrainLowerSchema,
  liveTerrainPaintBatchSchema,
  liveTerrainPaintSchema,
  liveTerrainPathingBatchSchema,
  liveTerrainPathingSchema,
  liveTerrainPointSchema,
  liveTerrainRaiseBatchSchema,
  liveTerrainRaiseSchema,
  liveTerrainSeedGenerateSchema,
  liveTerrainSeedPlanSchema,
  liveTerrainVisibilityBatchSchema,
  liveTerrainVisibilitySchema,
  liveTerrainVisionBatchSchema,
  liveTerrainVisionSchema,
  liveTerrainWaterBatchSchema,
  liveTerrainWaterSchema,
  liveTerrainWorldPointSchema,
} from "./terrain.js";
import { documentTargetSchema } from "./document.js";
import { result } from "./toolResult.js";
export function registerTerrainTools(server: McpServer, live: EditorLiveWorkspace) {
  server.registerTool(
    "live.terrain.inspect",
    {
      description:
        "Read the original Terrain viewport and visible brush controls in the exact current map. Requires the active Terrain layer. Returns a read-only panel snapshot.",
      inputSchema: documentTargetSchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.terrain.inspect(a)),
  );
  server.registerTool(
    "live.terrain.select_layer",
    {
      description:
        "Select the original Terrain or Pathing layer in the identified current Editor window on 5.0.17.98745, then read the selected layer back. This changes the editor toolbar and preserves the map and archive.",
      inputSchema: liveTerrainLayerSchema,
      annotations: { idempotentHint: true },
    },
    async (a) => result(await live.terrain.selectLayer(a)),
  );
  server.registerTool(
    "live.terrain.point",
    {
      description:
        "Resolve a client pixel in the current Terrain viewport to the original Editor's ground intersection. Pixel coordinates start at the upper left of the viewport returned by live.terrain.inspect. Requires the active Terrain or Pathing layer on qualified Editor 5.0.17.98745. Returns hit=false when the ray misses the terrain. Read-only and keeps the current camera and document.",
      inputSchema: liveTerrainPointSchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.terrain.point(a)),
  );
  server.registerTool(
    "live.terrain.world_point",
    {
      description:
        "Read original terrain height at exact world coordinates on qualified Editor 5.0.17.98745. Works inside the loaded map even when the point is off screen. Returns hit=false outside native map bounds. Regional strokes accept coordinateSpace=world and the sampled expectedWorld.",
      inputSchema: liveTerrainWorldPointSchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.terrain.worldPoint(a)),
  );
  server.registerTool(
    "live.terrain.raise_at",
    {
      description:
        "Apply one original Height > Raise stroke in a clean current map on qualified Editor 5.0.17.98745. Carry the archive SHA-256 and expectedWorld from live.terrain.point for a viewport pixel or live.terrain.world_point with coordinateSpace=world. Provide editable world-space bounds and five world units of clearance from protected areas. The stock brush uses Size 4.50 and Falloff 19. Save separately.",
      inputSchema: liveTerrainRaiseSchema,
    },
    async (a) => result(await live.terrain.raiseAt(a)),
  );
  server.registerTool(
    "live.terrain.seed_plan",
    {
      description:
        "Plan a seeded ridge or basin in the open terrain model. sampleCount selects four to sixteen world positions and defaults to four. The same seed, bounds and count reproduce the positions. Use strokeTool with its returned stroke arguments or pass the previous generation receipt to inspect an exact repeat or a changed plan.",
      inputSchema: liveTerrainSeedPlanSchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.terrain.planSeed(a)),
  );
  server.registerTool(
    "live.terrain.seed_generate",
    {
      description:
        "Generate a seeded ridge (default) or basin with landform=basin using four to sixteen grouped native height strokes in the open 98745 map. sampleCount defaults to four. Supply the saved archive SHA-256, editable bounds and protected areas. With save=true, retain the native revision and the generation receipt for exact repeat checks. A different plan on that revision requires restoring its baseline separately. Never replay an unknown result.",
      inputSchema: liveTerrainSeedGenerateSchema,
    },
    async (a) => result(await live.terrain.generateSeed(a)),
  );
  server.registerTool(
    "live.terrain.lower",
    {
      description:
        "Lower terrain at one to sixteen native world samples in a clean open 98745 map. Use world_point observations, the current archive SHA-256 and editable/protected bounds. The original Height brush groups the samples into one Undo and reports each resulting height. Save separately.",
      inputSchema: liveTerrainLowerSchema,
    },
    async (a) => result(await live.terrain.lower(a)),
  );
  server.registerTool(
    "live.terrain.raise_batch",
    {
      description:
        "Apply two to sixteen original Raise strokes at exact world samples in one native Terrain Brush Undo group on qualified Editor 5.0.17.98745. Provide the common current archive SHA-256, editable bounds and protected areas. Every point is validated before the group applies. Save separately.",
      inputSchema: liveTerrainRaiseBatchSchema,
    },
    async (a) => result(await live.terrain.raiseBatch(a)),
  );
  server.registerTool(
    "live.terrain.paint_at",
    {
      description:
        "Blend one texture into a small region of the clean open Terrain document using the original Add Texture brush on qualified Editor 5.0.17.98745. Carry the pixel, world point and saved SHA from live.terrain.point. Select the current original texture set by its display name and provide an exact zero-based slot and material name. Requires stock Size 4.50, Increment 250 and Falloff 19, with five world units inside the supplied editable bounds and clear of protected areas. Returns the native Undo action and ground readback. Save separately to verify persisted texture weights.",
      inputSchema: liveTerrainPaintSchema,
    },
    async (a) => result(await live.terrain.paintAt(a)),
  );
  server.registerTool(
    "live.terrain.paint_batch",
    {
      description:
        "Blend the selected palette texture at two to sixteen native world samples in one original Terrain Brush Undo group. Supply the verified set, slot, displayed material, current archive SHA-256, editable bounds and protected areas. The clean open 98745 map stays open. Save separately to verify the texture mask.",
      inputSchema: liveTerrainPaintBatchSchema,
    },
    async (a) => result(await live.terrain.paintBatch(a)),
  );
  server.registerTool(
    "live.terrain.cliff_at",
    {
      description:
        "Apply one original Cliff brush operation in the clean current Terrain document on qualified Editor 5.0.17.98745. Supports Raise Cliff, Lower Cliff, Add Ramp and Remove Ramp at a guarded viewport point. Provide the exact displayed cliffType, stock Size 4.50 and editable bounds with five world units of clearance from protected areas. Returns original ground and native Undo readback. Save separately to verify terrain topology and native navigation.",
      inputSchema: liveTerrainCliffSchema,
    },
    async (a) => result(await live.terrain.cliffAt(a)),
  );
  server.registerTool(
    "live.terrain.vision_at",
    {
      description:
        "Apply one original local Vision brush operation in the clean current Terrain document on qualified Editor 5.0.17.98745. Use block, shrub, unrevealable or clear at a guarded viewport point. Requires the stock Size 4.50 preset and five world units inside editable bounds and clear of protected areas. Returns original ground and native Undo readback. Save separately to verify the persisted vision masks.",
      inputSchema: liveTerrainVisionSchema,
    },
    async (a) => result(await live.terrain.visionAt(a)),
  );
  server.registerTool(
    "live.terrain.vision_batch",
    {
      description:
        "Apply the original Block Vision, Shrub Vision, Unrevealable or Clear Vision brush at two to sixteen distinct world samples in one native Undo group on Editor 5.0.17.98745. Supply native samples from live.terrain.world_point, the current archive SHA-256, editable bounds and protected areas. Uses stock Size 4.50 and five world units of clearance. Save separately to verify the vision masks.",
      inputSchema: liveTerrainVisionBatchSchema,
    },
    async (a) => result(await live.terrain.visionBatch(a)),
  );
  server.registerTool(
    "live.terrain.water_at",
    {
      description:
        "Add or remove water planes in a small region of the clean open Terrain document using the original Water brush on Editor 5.0.17.98745. Add uses the exact selected material name and height label in the original panel. Carry the expected native world point and saved SHA from live.terrain.point. The stroke requires seven world units of editable clearance to cover the brush and water grid alignment. Save separately to verify the water archive.",
      inputSchema: liveTerrainWaterSchema,
    },
    async (a) => result(await live.terrain.waterAt(a)),
  );
  server.registerTool(
    "live.terrain.water_batch",
    {
      description:
        "Apply the original Add Water or Remove Water brush at two to sixteen distinct world samples on the same clean open Terrain document in Editor 5.0.17.98745. Use live.terrain.world_point for each point and the current archive SHA-256. Add verifies the exact selected material and height. The group uses one native Undo entry. All samples require seven units of clearance from bounds and protected areas. Save separately and verify the resulting water planes in the archive.",
      inputSchema: liveTerrainWaterBatchSchema,
    },
    async (a) => result(await live.terrain.waterBatch(a)),
  );
  server.registerTool(
    "live.terrain.pathing_at",
    {
      description:
        "Use the original Painted Pathing Add or Remove brush in the active Pathing layer on Editor 5.0.17.98745. Select a pathing type, pass the point and saved SHA from live.terrain.point, and supply editable and protected bounds. Uses stock Size 1.00 and Native Undo. Save separately to verify the painted movement mask.",
      inputSchema: liveTerrainPathingSchema,
    },
    async (a) => result(await live.terrain.pathingAt(a)),
  );
  server.registerTool(
    "live.terrain.pathing_batch",
    {
      description:
        "Apply the original Painted Pathing Add or Remove brush at two to sixteen distinct world samples in the active Pathing layer on Editor 5.0.17.98745. Supply native samples from live.terrain.world_point and the current archive SHA-256. Uses stock Size 1.00 and one native Undo entry. Save separately to verify the painted movement mask.",
      inputSchema: liveTerrainPathingBatchSchema,
    },
    async (a) => result(await live.terrain.pathingBatch(a)),
  );
  server.registerTool(
    "live.terrain.visibility_at",
    {
      description:
        "Use the original Hide Terrain Cells or Show Terrain Cells brush in the active Terrain layer on Editor 5.0.17.98745. Provide the expected world point, current saved SHA, editable bounds and any protected areas. Uses stock Size 4.50 and native history. Save separately to verify the visual terrain-cell flag.",
      inputSchema: liveTerrainVisibilitySchema,
    },
    async (a) => result(await live.terrain.visibilityAt(a)),
  );
  server.registerTool(
    "live.terrain.visibility_batch",
    {
      description:
        "Apply the original Hide Terrain Cells or Show Terrain Cells brush at two to sixteen distinct world samples in one native Undo group on Editor 5.0.17.98745. Supply native samples from live.terrain.world_point, the current archive SHA-256, editable bounds and protected areas. Uses stock Size 4.50 and five world units of clearance. A hidden point can return no ground readback. Save separately to verify the saved cell flags.",
      inputSchema: liveTerrainVisibilityBatchSchema,
    },
    async (a) => result(await live.terrain.visibilityBatch(a)),
  );
  server.registerTool(
    "live.terrain.flatten_all",
    {
      description:
        "Apply the original Modify Height Field dialog directly to the entire current open map at the supplied base height, with retain-existing and random-height disabled. This replaces height across the whole map, CANNOT BE UNDONE and CLEARS ALL existing Editor Undo history; it can affect cliffs, pathing and manual terrain. Call only when the user explicitly authorizes those consequences, with entireMap=true and clearUndo=true. A matching original warning is accepted once; other dialogs remain untouched. Native dialog closure is observed but terrain readback, gameplay and rendering are not verified. No save, copy or reopen. Unknown commits are never retried.",
      inputSchema: liveTerrainFlattenSchema,
    },
    async (a) => {
      const receipt = await live.terrain.flatten(a);
      return { ...result(receipt), isError: receipt.status !== "submitted" };
    },
  );
}
