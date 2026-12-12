import test from "node:test";
import assert from "node:assert/strict";
import { firstContact, sightProbe, projectedOnly } from "../modules/world/sceneVisibility.js";
import type { ViewRequest } from "../modules/world/sceneReview.js";
type ObjectMesh = Parameters<typeof firstContact>[0];
const wall: ObjectMesh = {
  id: 1,
  actor: "Roof",
  at: [0, 0, 0],
  rotation: 0,
  scale: [1, 1, 1],
  mesh: {
    positions: [-1, 0, 0, 1, 0, 0, 1, 0, 2, -1, 0, 2],
    indices: [0, 1, 2, 2, 3, 0],
    bounds: { min: [-1, 0, 0], max: [1, 0, 2] },
  },
};
const view: ViewRequest = {
  id: "View1",
  site: "Gate",
  purpose: "focal",
  phase: "initial",
  camera: { x: 0, y: 0, z: 0, pitch: 45, yaw: 180, distance: 20, roll: 0, fov: 33 },
};
test("ray tests reject empty mesh space, hits behind the endpoint, reversed transforms and coplanar misses", () => {
  const m = { ...wall, mesh: { ...wall.mesh, indices: [0, 1, 2] } };
  assert.equal(firstContact(m, [-0.8, -1, 1.8], [-0.8, 1, 1.8]), undefined);
  assert.equal(firstContact(m, [0.8, -1, 0.3], [0.8, 1, 0.3]), 0.5);
  assert.equal(firstContact(m, [0.8, -2, 0.3], [0.8, -1, 0.3]), undefined);
  assert.equal(firstContact(wall, [0, 0, 3], [0, 0, -1]), undefined);
  const turned: ObjectMesh = { ...wall, at: [3, 3, 1], rotation: Math.PI / 2, scale: [2, 0.5, 3] };
  assert.equal(firstContact(turned, [2, 4.7, 6], [4, 4.7, 6]), 0.5);
  assert.equal(firstContact(turned, [2, 5.1, 6], [4, 5.1, 6]), undefined);
});
test("an overhead canopy crosses the camera segment without blocking a walkable target", () => {
  const crown: ObjectMesh = { ...wall, at: [0, -4, 4], actor: "Crown", scale: [2, 1, 2] };
  const target: ObjectMesh = { ...wall, id: 2, actor: "Landmark" };
  assert.equal(sightProbe(view, target, [target]).blocked, 0);
  const hit = sightProbe(view, target, [target, crown]);
  assert.equal(hit.tested, 2);
  assert.equal(hit.blocked, 2);
  assert.deepEqual(hit.blockers, [{ id: 1, actor: "Crown", rays: 2 }]);
  assert.equal(sightProbe(view, undefined, [crown]).requested, 9);
  assert.equal(sightProbe(view, target, [target, { ...crown, at: [0, 4, 4] }]).blocked, 0);
  assert.throws(
    () => sightProbe({ ...view, camera: { ...view.camera, yaw: 0 } }, target, [target, crown]),
    /ORIENTATION/,
  );
});

import { routeSightlines } from "../modules/world/sceneVisibility.js";
test("movement sweep checks endpoints, bends, canopy intersections, gaps in terrain sources and incomplete catalogues", () => {
  const survey = {
    roads: {
      Road: [
        [10, 24],
        [13, 24],
        [13, 27],
      ] as [number, number][],
    },
    heightRows: Array.from({ length: 32 }, () => Array<number>(32).fill(0)),
  };
  const clean = routeSightlines(survey, [], true)[0];
  assert.equal(clean.tested, 7);
  assert.equal(clean.status, "no_sampled_intersection");
  assert.equal(routeSightlines(survey, [], false)[0].status, "unknown");
  const hit = routeSightlines(survey, [{ ...wall, at: [13, 23, 5], scale: [1, 1, 2] }], true)[0];
  assert.equal(hit.status, "review");
  assert.ok(hit.examples.some((p) => p.x === 13 && p.y === 27));
  survey.heightRows[20][10] = 9;
  assert.ok(routeSightlines(survey, [], true)[0].examples.some((p) => p.terrain));
  survey.heightRows[20][10] = NaN;
  assert.equal(routeSightlines(survey, [], true)[0].status, "unknown");
});

import sharp from "sharp";
import { inspectFrameBorder } from "../modules/world/frameBorders.js";
test("border correction preserves the subject and camera angles and ignores interior shadows", async () => {
  const picture = (width: number, left: number) =>
    sharp({ create: { width: 400, height: 240, channels: 3, background: "#303030" } })
      .composite([
        {
          input: { create: { width, height: 240, channels: 3, background: "#000" } },
          top: 0,
          left,
        },
      ])
      .png()
      .toBuffer();
  assert.equal(await inspectFrameBorder(await picture(45, 115), view), undefined);
  assert.equal(await inspectFrameBorder(await picture(2, 0), view), undefined);
  const wide = { ...view, camera: { ...view.camera, distance: 47 } };
  for (const x of [0, 340]) {
    const frame = await inspectFrameBorder(await picture(60, x), wide);
    assert.deepEqual(frame?.camera, { ...wide.camera, distance: 29 });
  }
  assert.equal((await inspectFrameBorder(await picture(400, 0), wide))?.camera, null);
});

test("the native game view looks east, separately from the editor approach", () => {
  const road = {
    roads: {
      Walk: [
        [31, 35],
        [35, 35],
      ] as [number, number][],
    },
    heightRows: Array.from({ length: 64 }, () => Array(64).fill(0)),
  };
  const cover = {
    ...wall,
    rotation: Math.PI / 2,
    at: [30, 35, 3] as ObjectMesh["at"],
    scale: [2, 1, 3] as ObjectMesh["scale"],
  };
  assert.equal(routeSightlines(road, [cover], true)[0].flagged, 0);
  const game = routeSightlines(road, [cover], true, "game")[0];
  assert.ok(game.examples.some((e) => e.x === 34 && e.y === 35 && e.blockers[0].actor === "Roof"));
  road.heightRows[35][24] = 16;
  assert.ok(routeSightlines(road, [], true, "game")[0].examples.some((e) => e.terrain));
  assert.equal(routeSightlines(road, [], true)[0].flagged, 0);
});
test("transformed world bounds preserve all sweep results including ties and mirrored models", () => {
  const road = {
    roads: {
      Walk: [
        [21, 22],
        [36, 25],
        [44, 41],
        [39, 44],
      ] as [number, number][],
    },
    heightRows: Array.from({ length: 64 }, () => Array(64).fill(0)),
  };
  for (let seed = 1; seed <= 5; seed++) {
    let state = seed;
    const rand = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
    const models: ObjectMesh[] = Array.from({ length: 96 }, (_, id) => ({
      ...wall,
      id,
      at: [rand() * 56, rand() * 56, rand() * 9],
      rotation: rand() * Math.PI * 2,
      scale: [(id % 2 ? -1 : 1) * (0.5 + rand() * 5), 0.5 + rand(), 0.5 + rand() * 4],
    }));
    models.push(...models.map((m) => ({ ...m, id: m.id + 100 })));
    for (const mode of ["game", "editor"] as const) {
      const exhaustive = routeSightlines(road, models, true, mode, false);
      assert.deepEqual(routeSightlines(road, models, true, mode), exhaustive);
      assert.ok(exhaustive[0].flagged > 0);
    }
  }
});

test("a projected decal needs a verified MD34 vertex count of zero and a populated projection section", () => {
  const raw = Buffer.alloc(272);
  raw.write("43DM");
  raw.writeUInt32LE(240, 4);
  raw.writeUInt32LE(2, 8);
  raw.writeUInt32LE(1, 12);
  raw.write("LDOM", 240);
  raw.writeUInt32LE(32, 244);
  raw.writeUInt32LE(1, 248);
  raw.writeUInt32LE(23, 252);
  raw.write("JORP", 256);
  raw.writeUInt32LE(180, 260);
  raw.writeUInt32LE(1, 264);
  assert.equal(projectedOnly(raw), true);
  for (const [offset, value] of [
    [4, 600],
    [8, 0],
    [16, 5],
    [132, 4],
    [252, 22],
    [260, 333],
    [264, 0],
  ]) {
    const b = Buffer.from(raw);
    b.writeUInt32LE(value, offset);
    assert.equal(projectedOnly(b), false);
  }
  for (let i = 0; i < raw.length; i++) assert.equal(projectedOnly(raw.subarray(0, i)), false);
});

import { sightAssets, warmSightAssets } from "../modules/world/sceneVisibility.js";
test("model warmup shares a build-only catalogue but keeps failed models unknown and respects cancellation", async () => {
  const calls: string[] = [];
  const palette = {} as Parameters<typeof sightAssets>[0];
  const lookup = async (id: string, v: number) => {
    calls.push(id + "/" + v);
    return undefined;
  };
  const objects = ["ObjectUnit", "ObjectDoodad", "ObjectDoodad"].map((kind, nodeId) => ({
    kind,
    nodeId,
    id: nodeId,
    catalogId: "Tree",
    variation: "1",
    position: "0,1,2",
    attributes: {},
    flags: {},
  }));
  const one = sightAssets(palette, lookup);
  await warmSightAssets(objects, one);
  await assert.rejects(one("Tree", 1), /geometry unavailable/);
  assert.deepEqual(calls, ["Tree/1"]);
  await assert.rejects(one("Tree", 2), /geometry unavailable/);
  const two = sightAssets(palette, lookup);
  await warmSightAssets(objects, two);
  assert.deepEqual(calls, ["Tree/1", "Tree/2", "Tree/1"]);
  const c = new AbortController();
  c.abort();
  await assert.rejects(warmSightAssets(objects, two, c.signal), { name: "AbortError" });
});

import {gameSilhouette,silhouetteReview} from "../modules/world/gameSilhouette.js";
test("screen raster separates clipping, occlusion, adjacency, missing geometry and empty terrain",()=>{
 const subject={...wall,rotation:Math.PI/2};
 const frame=(models:ObjectMesh[],y=0)=>{
    const result=gameSilhouette([0,y,0],models,subject,true);
    assert.ok("occupied" in result);
    return result;
 };
 const full=frame([subject]);
 assert.ok(full.subject&&full.subject.visible>0);
 assert.equal(full.subject.visible,full.occupied);
 assert.equal(full.subject.visibleFraction,1);
 assert.equal(full.subject.clipped,false);
 assert.equal(full.grid!.reduce((a,b)=>a+b),full.occupied);
 const near:ObjectMesh={...subject,id:2,actor:"Closer",at:[-1,0,0],scale:[2,1,3]};
 const hidden=frame([near,subject]);
 assert.equal(hidden.subject!.visible,0);
 assert.deepEqual(silhouetteReview(full),[]);
 assert.deepEqual(silhouetteReview(hidden),["subject_occluded"]);
 assert.ok(silhouetteReview(frame([subject],12)).includes("subject_clipped"));
 assert.deepEqual(silhouetteReview(gameSilhouette([0,0,0],[],undefined,false)),["incomplete_projection"]);
 assert.equal(hidden.subject!.projected,full.subject.projected);
 assert.deepEqual(hidden.subject!.blockers,[{actor:"Closer",id:2,pixels:full.subject.projected}]);
 assert.deepEqual(frame([subject,near]),hidden);
 const far:ObjectMesh={...near,at:[1,0,-1]};
 assert.equal(frame([far,subject]).subject!.visibleFraction,1);
 assert.ok(frame([far,subject]).subject!.adjacent>0);
 assert.ok(frame([subject],12).subject!.clipped);
 assert.equal(gameSilhouette([0,0,0],[],undefined,false).status,"unknown");
 assert.equal(frame([]).occupied,0);
 assert.equal(gameSilhouette([0,0,NaN],[subject],subject,true).status,"unknown");
});

import {propFrame} from "../modules/world/gameSilhouette.js";
test("east camera measures rotated prop extents and counts visible screen edge samples",()=>{
  const box={min:[-2,-.25,0],max:[2,.25,1]};
  const pose:ObjectMesh={...wall,at:[0,11,0],scale:[1,1,1],rotation:0};
  assert.equal(propFrame([0,0,0],pose,box),"inside");
  assert.equal(propFrame([0,0,0],{...pose,rotation:Math.PI/2},box),"rim");
  assert.equal(propFrame([0,0,0],{...pose,at:[0,20,0]},box),"outside");
  assert.equal(propFrame([0,0,0],{...pose,at:[0,0,0],scale:[1,1,10]},box),"rim");
  const subject={...wall,rotation:Math.PI/2};
  const frame=gameSilhouette([0,12,0],[subject],undefined,true);
  assert.ok("border" in frame && frame.border.some(b=>b.id===subject.id && b.pixels>0));
  const whole=gameSilhouette([0,0,0],[subject],undefined,true);
  assert.ok("border" in whole);
  assert.deepEqual(whole.border,[]);
});

import {frontageReview} from "../modules/world/gameSilhouette.js";
test("critic binds actual edge contacts to each saved frontage ID and camera",()=>{
 const run={site:"Depot",id:"Frontage0Run0",status:"placed",objectIds:[8],framing:{policy:"east28"}};
 const frame={site:"Depot",status:"estimated",border:[{id:7,pixels:30},{id:8,pixels:2}]};
 assert.deepEqual(frontageReview([run],[frame]),["frontage edge Depot/Frontage0Run0 object 8 pixels 2"]);
 assert.deepEqual(frontageReview([run],[{...frame,border:[frame.border[0]]}]),[]);
 assert.deepEqual(frontageReview([run],[{...frame,site:"Store"}]),["frontage projection unavailable Depot/Frontage0Run0"]);
 assert.deepEqual(frontageReview([run],[{...frame,status:"unknown"}]),["frontage projection unavailable Depot/Frontage0Run0"]);
 assert.deepEqual(frontageReview([{...run,framing:{...run.framing,outside:1}}],[{...frame,border:[]}]),["frontage outside Depot/Frontage0Run0 count 1"]);
});
