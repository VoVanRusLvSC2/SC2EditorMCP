import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import { compileAuthorScript } from "../app/authoringScript.js";
import { createFlatTerrain } from "../modules/document/codecs/flatTerrainFactory.js";
import { createMapInfo } from "../modules/document/codecs/mapInfoFactory.js";
import { documentInfo } from "../modules/document/codecs/metadata.js";
import { refreshAuthoringAllowed } from "../modules/editorLive/refreshPolicy.js";
import { currentRouteSchema, planCurrentRoute } from "../modules/world/currentRoute.js";
import { PlacementDocument } from "../modules/placement/document.js";
import { ownedFixture } from "./support/ownedZoneFixture.js";

test("the existing-map road uses live source geometry and regenerates one owned zone", async (t) => {
  const fixture = await ownedFixture(t);
  const { root, terrain } = fixture;
  const dependencies = ["file:Mods/Liberty.SC2Mod"];
  const textures = ["BelShirDirtLight", "BelShirDirtDark"];
  const flat = createFlatTerrain(
    64, 64, { id: "BelShir", textures, cliffs: ["AgriaCliff0"], sourcePaths: [] }, textures[0], 8,
  );
  for (const [file, bytes] of flat) await fs.writeFile(path.join(root, file), bytes);
  await fs.writeFile(path.join(root, "MapInfo"), createMapInfo(64, 64, "Live Route", 8, 0));
  await fs.writeFile(path.join(root, "DocumentInfo"), documentInfo(dependencies, false));
  const originalObjects = await fs.readFile(path.join(root, "Objects"));
  const request = currentRouteSchema.parse({
    zone: "approach",
    points: [{ x: 14, y: 35 }, { x: 50, y: 35 }],
    texture: textures[1],
    protect: [{ id: 100, radius: 4 }],
    seed: 17,
  });

  await fs.unlink(path.join(root, "Objects"));
  const noObjects = await planCurrentRoute(terrain, { ...request, protect: [] });
  assert.ok(noObjects.files.every((file) =>
    !["Objects", "ComponentList.SC2Components"].includes(file.file) || file.changedBytes === 0,
  ));
  await fs.writeFile(path.join(root, "Objects"), originalObjects);

  const before = await terrain.state();
  const plan = await planCurrentRoute(terrain, request);
  assert.equal(plan.valid, true);
  assert.deepEqual(plan.dependencies, dependencies);
  assert.deepEqual(plan.playableBounds, { left: 8, bottom: 8, right: 56, top: 56 });
  assert.deepEqual(plan.protectedObjects, [{ id: 100, x: 10, y: 20, radius: 4 }]);
  assert.deepEqual((await planCurrentRoute(terrain, request)).route, plan.route);
  assert.equal(before.masks!.get(14 * 8, 35 * 8, 1), 0);
  await fixture.commit(plan);
  assert.equal((await terrain.state()).masks!.get(14 * 8, 35 * 8, 1), 15);

  const relocated = await ownedFixture(t);
  await fs.cp(root, relocated.root, { recursive: true });
  const relocatedPlan = await planCurrentRoute(relocated.terrain, request);
  assert.equal(relocatedPlan.ownership.rebuilt.length, 0);
  assert.ok(relocatedPlan.files.every((file) => file.changedBytes === 0));

  const [record] = (await fixture.ledger()).zones;
  const repeat = await planCurrentRoute(terrain, request);
  assert.equal(repeat.ownership.rebuilt.length, 0);
  const moved = { ...request, points: [{ x: 14, y: 46 }, { x: 50, y: 46 }] };
  await assert.rejects(planCurrentRoute(terrain, moved), /LANDSCAPE_REQUEST_STALE/);
  await fixture.commit(await planCurrentRoute(terrain, {
    ...moved, expectedRequestHash: record.requestHash,
  }));
  const after = await terrain.state();
  assert.equal(after.masks!.get(14 * 8, 35 * 8, 1), 0);
  assert.equal(after.masks!.get(14 * 8, 46 * 8, 1), 15);
  assert.equal((await fixture.ledger()).zones.length, 1);
  assert.deepEqual(await fs.readFile(path.join(root, "Objects")), originalObjects);

  await assert.rejects(planCurrentRoute(terrain, {
    ...request, points: [{ x: 11, y: 20 }, { x: 50, y: 20 }],
  }), /WORLD_ROUTE_CONFLICT/);
  await assert.rejects(planCurrentRoute(terrain, {
    ...request, texture: "AbsentFromMap",
  }), /WORLD_ROUTE_TEXTURE_NOT_IN_MAP_PALETTE/);

  const [road] = (await fixture.ledger()).zones;
  const outpost = currentRouteSchema.parse({
    ...request,
    expectedRequestHash: road.requestHash,
    width: 4,
    points: [{ x: 14, y: 33 }, { x: 32, y: 33 }, { x: 40, y: 33 }],
    outpost: {
      plateau: { area: { type: "rectangle", minX: 34, minY: 24, maxX: 46, maxY: 46 }, level: 2 },
      ramp: { id: "entrance", center: { x: 32, y: 33 }, direction: "east" },
      defenders: [{ slot: "guard", id: "Marine", owner: 1, position: { x: 39, y: 40 }, clearance: 0.5 }],
    },
  });
  await fixture.commit(await planCurrentRoute(terrain, outpost));
  const [outpostRecord] = (await fixture.ledger()).zones;
  const [{ id: unitId, slot }] = outpostRecord.objects;
  assert.equal(slot, "unit:guard");
  assert.equal((await terrain.state()).heights.mask(39, 40) & 255, 2);
  const readObjects = async () => new PlacementDocument(await fs.readFile(path.join(root, "Objects"), "utf8"));
  const guard = (await readObjects()).list().find(({ id }) => id === unitId)!;
  assert.equal(guard.position, "39,40,0");
  assert.equal(guard.flags.HeightAbsolute, undefined);
  assert.equal(guard.attributes.Player, "1");
  const withManual = await readObjects();
  withManual.apply([{ op: "add", object: {
    kind: "Unit", catalogId: "Marine", owner: 1, position: { x: 19, y: 23, z: 0 },
  } }]);
  await fs.writeFile(path.join(root, "Objects"), withManual.source);
  withManual.moveMany([{ objectId: unitId, position: { x: 41, y: 40, z: 0 } }]);
  const movedOutpost = structuredClone(outpost);
  movedOutpost.expectedRequestHash = outpostRecord.requestHash;
  for (const point of movedOutpost.points) point.y = 29;
  movedOutpost.outpost!.ramp.center.y = 29;
  movedOutpost.outpost!.defenders[0].position.x = 41;
  const rebuilt = await planCurrentRoute(terrain, movedOutpost);
  assert.equal(rebuilt.ownership.rebuilt[0].reusedObjectIds, 1);
  await fixture.commit(rebuilt);
  const current = await readObjects();
  assert.equal(current.list().find(({ id }) => id === unitId)?.position, "41,40,0");
  assert.equal(current.source, withManual.source);
  const [updatedRecord] = (await fixture.ledger()).zones;
  const unchanged = await planCurrentRoute(terrain, {
    ...movedOutpost, expectedRequestHash: updatedRecord.requestHash,
  });
  assert.equal(unchanged.ownership.rebuilt.length, 0);
  await fs.appendFile(path.join(root, "DocumentInfo"), "\n<!-- Catalog fingerprint changed -->\n");
  const rechecked = await planCurrentRoute(terrain, {
    ...movedOutpost, expectedRequestHash: updatedRecord.requestHash,
  });
  assert.equal(rechecked.ownership.rebuilt[0].reusedObjectIds, 1);
  assert.equal(rechecked.changedTexturePixels, 0);
  assert.equal(rechecked.changedVertices, 0);
  assert.ok(rechecked.files.every(({ file, changedBytes }) => file !== "Objects" || changedBytes === 0));
  const inspection = await terrain.inspectLandscape({ zone: "approach" });
  assert.deepEqual(inspection.zones[0]?.unitSlots, [{ slot: "guard", objectId: unitId }]);
  current.moveMany([{ objectId: unitId, position: { x: 42, y: 40, z: 0 } }]);
  await fs.writeFile(path.join(root, "Objects"), current.source);
  await assert.rejects(planCurrentRoute(terrain, {
    ...outpost, expectedRequestHash: updatedRecord.requestHash,
  }), /LANDSCAPE_OWNED_OBJECT_CHANGED/);
});

test("compact current-map roads can preview or save inside a refresh session", () => {
  const command = "world route_current zone=approach points='[{\"x\":14,\"y\":35},{\"x\":50,\"y\":35}]' texture=BelShirDirtDark seed=17";
  assert.equal(refreshAuthoringAllowed("world.route_current"), true);
  assert.equal(refreshAuthoringAllowed("world.build"), false);
  const preview = compileAuthorScript(command, "plan");
  assert.deepEqual(preview.map((s) => s.tool), ["world.route_current"]);
  assert.equal(currentRouteSchema.parse(preview[0].args).points[1].x, 50);
  const save = compileAuthorScript(command, "save");
  assert.deepEqual(save.map((s) => s.tool), ["world.route_current", "terrain.apply", "terrain.save"]);
});
