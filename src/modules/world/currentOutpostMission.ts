import * as z from "zod/v4";
import { gameplayRequests, gameplaySchema } from "../mission/gameplay.js";
import { PlacementDocument } from "../../core/formats/placementDocument.js";
import { definitionHash } from "../terrain/landscapeEditing.js";
import {
  landscapeStateSchema,
  landscapeZoneSchema,
  objectFingerprint,
} from "../terrain/landscapeOwnership.js";
import type { TerrainWorkspace } from "../terrain/workspace.js";
import type { TriggerWorkspace } from "../trigger/workspace.js";

export const currentOutpostMissionSchema = z.object({
  zone: landscapeZoneSchema.shape.id,
  expectedRequestHash: z.string().regex(/^[a-f0-9]{64}$/),
  prefix: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,23}$/).default("Outpost"),
  scoutObjectId: z.number().int().positive(),
  guardSlot: landscapeZoneSchema.shape.id,
  captureTitle: gameplaySchema.shape.capture.shape.title,
  wave: gameplaySchema.shape.wave.omit({ route: true }),
  waveSpawn: z.object({ x: z.number().finite(), y: z.number().finite() }).strict(),
}).strict();

type Request = z.output<typeof currentOutpostMissionSchema>;

/** Bind the existing mission recipe to a generated guard's stable preplaced ID. */
export function planCurrentOutpostMission(
  terrain: TerrainWorkspace,
  triggers: TriggerWorkspace,
  request: Request,
) {
  const workspace = terrain.workspace;
  return workspace.withReadSet(async () => {
    const [ledger, objects, surface] = await Promise.all([
      workspace.readRaw(".sc2mcp/locations.json"),
      workspace.readRaw("Objects"),
      terrain.surface(),
    ]);
    if (ledger.staged || objects.staged)
      throw Error("WORLD_OUTPOST_MISSION_REQUIRES_SAVED_PLACEMENTS");
    if (!ledger.exists || !objects.exists ||
        Buffer.byteLength(ledger.text) > 64 * 1024 * 1024)
      throw Error("WORLD_OUTPOST_MISSION_OWNERSHIP_UNAVAILABLE");
    const zones = landscapeStateSchema.parse(JSON.parse(ledger.text)).zones
      .filter(({ id }) => id === request.zone);
    const [zone] = zones;
    if (zones.length !== 1 || zone.requestHash !== request.expectedRequestHash ||
        zone.requestHash !== definitionHash(zone))
      throw Error("WORLD_OUTPOST_MISSION_ZONE_STALE: " + request.zone);
    const ownedGuards = zone.objects.filter(({ slot }) => slot === "unit:" + request.guardSlot);
    const expectedGuards = zone.config.units?.filter(({ slot }) => slot === request.guardSlot) ?? [];
    const [owned] = ownedGuards, [expected] = expectedGuards;
    const document = new PlacementDocument(objects.text);
    if (ownedGuards.length !== 1 || expectedGuards.length !== 1 || expected.owner !== 15 ||
        objectFingerprint(document, owned.id) !== owned.fingerprint)
      throw Error("WORLD_OUTPOST_MISSION_GUARD_CHANGED: " + request.guardSlot);

    const placements = document.list();
    const [guard, scout] = [owned.id, request.scoutObjectId].map((id, index) => {
      const matches = placements.filter((row) => row.id === id);
      const row = matches[0];
      const [rawX, rawY] = row?.position?.split(",") ?? [];
      const x = Number(rawX?.trim() || NaN), y = Number(rawY?.trim() || NaN);
      if (matches.length !== 1 || row.kind !== "ObjectUnit" || !row.catalogId ||
          row.attributes.Player !== (index === 0 ? "15" : "1") ||
          !Number.isFinite(x) || !Number.isFinite(y))
        throw Error("WORLD_OUTPOST_MISSION_UNIT_BINDING_INVALID: " + id);
      return { id, type: row.catalogId, position: { x, y } };
    });
    if (guard.position.x !== expected.position.x || guard.position.y !== expected.position.y)
      throw Error("WORLD_OUTPOST_MISSION_GUARD_CHANGED: " + request.guardSlot);
    const spawn = request.waveSpawn;
    const ground = surface.sampleGround(spawn);
    if (!surface.waterCoverageKnown || !Number.isFinite(ground.height) ||
        !ground.mask || ground.hidden || ground.protected || ground.water?.length ||
        Math.hypot(spawn.x - guard.position.x, spawn.y - guard.position.y) < 6)
      throw Error("WORLD_OUTPOST_MISSION_SPAWN_INVALID");

    const spec = gameplaySchema.parse({
      scout: scout.type,
      capture: { guard: guard.type, title: request.captureTitle },
      wave: request.wave,
    });
    const requests = gameplayRequests(
      spec, { scout: scout.id, guard: guard.id }, scout.position, guard.position, spawn,
      { prefix: request.prefix, followPlacedGuard: true },
    );
    const graph = await triggers.inspect(request.prefix, 0, 100000);
    const reserved = new Set(requests.flatMap(({ create, variables, functions }) => [
      ...(create ? [create.identifier, ...Object.values(create.translations ?? {})] : []),
      ...(variables ?? []).map(({ name }) => name),
      ...(functions ?? []).map(({ name }) => name),
    ]).map((name) => name.toLowerCase()));
    const conflicts = [
      ...graph.triggers.filter((element) => !element.library)
        .flatMap(({ identifier, displayName }) => [identifier, displayName]),
      ...(graph.variables ?? []).map(({ name }) => name),
      ...(graph.functions ?? []).filter((element) => !element.library).map(({ name }) => name),
    ];
    if (conflicts.some((name) => reserved.has(name.toLowerCase())))
      throw Error("WORLD_OUTPOST_MISSION_PREFIX_EXISTS: " + request.prefix);
    const gui = await triggers.planBatch(requests);
    return {
      ...gui,
      outpostMission: {
        zone: zone.id, requestHash: zone.requestHash, scout, guard, spawn, wave: request.wave,
        runtimeTarget: "Guard position captured during Map Initialization",
        contextLabel: "INITIALIZATION",
      },
    };
  });
}
