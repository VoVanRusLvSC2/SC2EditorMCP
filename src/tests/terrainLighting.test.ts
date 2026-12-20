import assert from "node:assert/strict";
import {promises as fs} from "node:fs";
import os from "node:os";
import path from "node:path";
import {gunzipSync} from "node:zlib";
import test from "node:test";
import {Workspace} from "../core/workspace.js";
import {TerrainWorkspace} from "../modules/terrain/workspace.js";
import {LightingCatalog} from "../modules/terrain/lighting.js";
import {designLight} from "../modules/lighting/tools.js";
import {terrainPlanSchema} from "../modules/terrain/schemas.js";

test("lighting designs have normalized incoming rays and stage a separate native preset", async t=>{
  const f=await fixture();
  t.after(f.cleanup);
  for(const look of ["daylight","sunset","moonlight","overcast"] as const){
    const {operations,diagnostics}=designLight({look,id:"NewLook",parent:"Base"});
    const [light]=terrainPlanSchema.parse({operations}).operations;
    assert.ok(light.op==="lighting.preset");
    assert.equal(light.directional?.length,3);
    for(const l of light.directional!){
      assert.ok(l.direction![2]<0);
      assert.ok(Math.abs(Math.hypot(...l.direction!)-1)<1e-8);
    }
    assert.ok(diagnostics.lit>diagnostics.shadow);
  }
  const accent={region:1 as const,tone:"warm" as const,area:{type:"circle" as const,center:{x:12,y:12},radius:3}};
  const input={look:"moonlight" as const,id:"Moon",parent:"Base",accents:[accent]};
  assert.throws(()=>designLight({...input,accents:[accent,accent]}),/DUPLICATE_REGION/);
  const {operations}=designLight(input);
  const plan=await f.terrain.plan(terrainPlanSchema.parse({operations}));
  const {transaction}=await f.terrain.apply(plan.id,{dryRun:false,stage:true});
  await f.terrain.save(transaction!.transactionId!,{dryRun:false,backup:false});
  const xml=await fs.readFile(path.join(f.root,"Base.SC2Data/GameData/LightData.xml"),"utf8");
  assert.match(xml,/Unknown value="keep"/);
  assert.match(xml,/id="Moon" parent="Base"/);
  assert.equal((await f.terrain.lighting()).localBinding?.lighting,"Moon");
  assert.ok((await fs.stat(path.join(f.root,"LightingMap.tga"))).size>18);
});

test("freight lighting preserves native color grading and updates authored shader parameters in place", () => {
    const source = '<Catalog><CLight id="District"><ToDInfoArray Colorize="0">' +
        '<Param index="ColorizationContrast" value="0.5"/><Param index="Untouched" value="4"/>' +
        '</ToDInfoArray></CLight></Catalog>';
    const patch = { id: "District", colorize: true, parameters: { ColorizationContrast: 1.066, TerrainHDRSpecular: 3.75 } };
    const output = new LightingCatalog(source, "CLight").patch(patch);
    assert.match(output, /Colorize="1"/);
    assert.match(output, /index="ColorizationContrast" value="1.066"/);
    assert.match(output, /index="TerrainHDRSpecular" value="3.75"/);
    assert.match(output, /index="Untouched" value="4"/);
    assert.equal(new LightingCatalog(output, "CLight").patch(patch), output);
});

test("Local terrain depth haze preserves the lighting binding and neighboring tilesets", () => {
    const source = '<Catalog><CTerrain id="Redstone" FogColor="255,3,65,114"><Lighting value="WorldRedstoneRim"/><FogDensity value="0.05"/></CTerrain>' +
        '<CTerrain id="Agria" FogEnabled="0"/></Catalog>';
    const haze = { color: [255, 45, 38, 42] as [number, number, number, number],
        density: .018, falloff: .13, startHeight: -1.85 };
    const updated = new LightingCatalog(source, "CTerrain").depthFog("Redstone", haze);
    assert.match(updated, /<FogColor value="255,45,38,42"\/>/);
    assert.doesNotMatch(updated, /FogColor="255,3,65,114"/);
    assert.match(updated, /<FogDensity value="0.018"\/>/);
    assert.match(updated, /<Lighting value="WorldRedstoneRim"\/>/);
    assert.match(updated, /<CTerrain id="Agria" FogEnabled="0"\/>/);
    assert.equal(new LightingCatalog(updated, "CTerrain").depthFog("Redstone", haze), updated);
});
import {parseTerrainRecipe} from "../modules/terrain/xmlRecipe.js";
import {createFlatTerrain} from "../modules/document/codecs/flatTerrainFactory.js";
async function fixture(){const root=await fs.mkdtemp(path.join(os.tmpdir(),"sc2-lighting-"));for(const name of await fs.readdir("src/tests/fixtures/terrain-native/nydus"))await fs.writeFile(path.join(root,name.slice(0,-3)),gunzipSync(await fs.readFile(path.join("src/tests/fixtures/terrain-native/nydus",name))));await fs.mkdir(path.join(root,"Base.SC2Data/GameData"),{recursive:true});await fs.writeFile(path.join(root,"Base.SC2Data/GameData/LightData.xml"),'<Catalog><!--retain--><CLight id="Base"><ToDInfoArray AmbientColor="0.2,0.3,0.4"><Param index="HDRExposure" value="1"/><DirectionalLight index="Key"><Color value="1,1,1"/><Unknown value="keep"/></DirectionalLight></ToDInfoArray><ToDInfoArray index="1" AmbientColor="1,0,0"/></CLight></Catalog>');return {root,terrain:new TerrainWorkspace(new Workspace(root)),cleanup:()=>fs.rm(root,{recursive:true,force:true})};}
test("native City CTerrain lighting binding retains geometry and other records",async()=>{const source=await fs.readFile("src/tests/fixtures/lighting-native/City-TerrainData.xml","utf8");const catalog=new LightingCatalog(source,"CTerrain");assert.equal(catalog.list().find(n=>n.id==="Citytile")?.lighting,"Agria");assert.equal(catalog.bind("Citytile","AgriaNight"),source.replace('<Lighting value="Agria"/>','<Lighting value="AgriaNight"/>'));const light=new LightingCatalog(await fs.readFile("src/tests/fixtures/lighting-native/City-LightData.xml","utf8"),"CLight");assert.ok(light.list().find(n=>n.id==="AgriaNight"));});
test("native attribute/child encodings and implicit zero state survive lighting edits",()=>{const source='<Catalog><CLight id="A"><ToDInfoArray><AmbientColor value="0,0,0"/><DirectionalLight index="Key" Color="1,1,1"/></ToDInfoArray><ToDInfoArray index="1" AmbientColor="1,0,0"/></CLight></Catalog>';const next=new LightingCatalog(source,"CLight").patch({id:"A",ambientColor:[0.1,0.2,0.3],directional:[{index:"Key",intensity:2,color:[0.2,0.3,0.4]}]});assert.match(next,/<AmbientColor value="0.1,0.2,0.3"/);assert.match(next,/Color="0.2,0.3,0.4"/);assert.match(next,/ColorMultiplier="2"/);assert.match(next,/<ToDInfoArray index="1" AmbientColor="1,0,0"\/>/);assert.throws(()=>new LightingCatalog('<Catalog><CLight id="A"><ToDInfoArray/><ToDInfoArray index="0"/></CLight></Catalog>',"CLight").patch({id:"A",exposure:1}),/AMBIGUOUS/);});
test("isolated preset and map assignment stage/save atomically without height changes",async()=>{const f=await fixture();try{const heights=await fs.readFile(path.join(f.root,"t3HeightMap"));const p=await f.terrain.plan({operations:[{op:"lighting.preset",id:"Night",parent:"Base",ambientColor:[0.1,0.2,0.4],exposure:1.2,directional:[{index:"Key",direction:[0,0,-1],intensity:0.4}]},{op:"lighting.assign",id:"Night"}]});assert.equal(p.valid,true);const a=await f.terrain.apply(p.id,{dryRun:false,stage:true});await assert.rejects(fs.readFile(path.join(f.root,"Base.SC2Data/GameData/TerrainData.xml")),/ENOENT/);await f.terrain.save(a.transaction!.transactionId!,{dryRun:false,backup:false});assert.deepEqual(await fs.readFile(path.join(f.root,"t3HeightMap")),heights);assert.equal((await f.terrain.lighting()).localBinding?.lighting,"Night");assert.match(await fs.readFile(path.join(f.root,"Base.SC2Data/GameData.xml"),"utf8"),/LightData.xml/);assert.match(await fs.readFile(path.join(f.root,"ComponentList.SC2Components"),"utf8"),/Type="gada"/);}finally{await f.cleanup();}});
test("missing light and cyclic parents fail before writing; strict XML compiles",async()=>{const f=await fixture();try{await assert.rejects(f.terrain.plan({operations:[{op:"lighting.assign",id:"Missing"}]}),/DEPENDENCY_UNAVAILABLE/);await fs.writeFile(path.join(f.root,"Base.SC2Data/GameData/LightData.xml"),'<Catalog><CLight id="A" parent="B"/><CLight id="B" parent="A"/></Catalog>');await assert.rejects(f.terrain.plan({operations:[{op:"lighting.assign",id:"A"}]}),/PARENT_CYCLE/);const p=parseTerrainRecipe('<TerrainRecipe version="1"><LightingPreset id="Night" parent="Base" ambientColor="0.1,0.2,0.3" exposure="1.2"/><Lighting id="Night"/></TerrainRecipe>');assert.deepEqual(p.operations.map(o=>o.op),["lighting.preset","lighting.assign"]);assert.throws(()=>parseTerrainRecipe('<TerrainRecipe version="1"><Lighting id="Night" fake="1"/></TerrainRecipe>'),/UNKNOWN_RECIPE_ATTRIBUTE/);}finally{await f.cleanup();}});
test("landscape and lighting share one plan; external catalog edits invalidate a staged lighting save",async()=>{const f=await fixture();try{const {BrowseWorkspace}=await import("../modules/browse/workspace.js");const {DataWorkspace}=await import("../modules/data/workspace.js");const workspace=new Workspace(f.root);const terrain=new TerrainWorkspace(workspace,new BrowseWorkspace(workspace,new DataWorkspace(workspace)));const state=await terrain.state();const texture=state.descriptor.textures.find(t=>t.id)?.id;assert.ok(texture);const p=await terrain.landscape({style:"forest",area:{type:"rectangle",minX:8,minY:8,maxX:16,maxY:16},materials:{base:texture},lighting:"Base"});assert.ok(p.operations.some(o=>o.op==="height.noise"));assert.equal(p.operations.at(-1)?.op,"lighting.assign");const a=await terrain.apply(p.id,{dryRun:false,stage:true});const external=path.join(f.root,"Base.SC2Data/GameData/External.xml");await fs.writeFile(external,'<Catalog><CLight id="Other"/></Catalog>');await assert.rejects(terrain.save(a.transaction!.transactionId!,{dryRun:false,backup:false}),/STALE_WATER_DEPENDENCIES/);await fs.unlink(external);await terrain.save(a.transaction!.transactionId!,{dryRun:false,backup:false});assert.equal((await terrain.lighting()).localBinding?.lighting,"Base");}finally{await f.cleanup();}});

test("malformed lighting does not block height-only plans; landscape accepts omitted area",async()=>{const f=await fixture();try{await fs.writeFile(path.join(f.root,"Base.SC2Data/GameData/LightData.xml"),'<Catalog><CLight id="A" id="B"/></Catalog>');const p=await f.terrain.plan({operations:[{op:"height.set",area:{type:"rectangle",minX:8,minY:8,maxX:16,maxY:16},height:"currentMedian"}]});assert.equal(p.valid,true);await fs.writeFile(path.join(f.root,"Base.SC2Data/GameData/LightData.xml"),'<Catalog><CLight id="Base"/></Catalog>');const {BrowseWorkspace}=await import("../modules/browse/workspace.js");const {DataWorkspace}=await import("../modules/data/workspace.js");const workspace=new Workspace(f.root);const terrain=new TerrainWorkspace(workspace,new BrowseWorkspace(workspace,new DataWorkspace(workspace)));const state=await terrain.state();const texture=state.descriptor.textures.find(t=>t.id)?.id;assert.ok(texture);const landscape=await terrain.landscape({style:"forest",materials:{base:texture}});assert.equal(landscape.valid,true);}finally{await f.cleanup();}});

test("one lighting plan writes regional colors and the native four-sample terrain mask", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "sc2-region-light-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const set = { id: "Fixture", textures: ["Ground"], cliffs: ["Cliff"], sourcePaths: [] };
  for (const [file, bytes] of createFlatTerrain(64, 64, set, "Ground", 8))
    await fs.writeFile(path.join(root, file), bytes);
  const lightData = path.join(root, "Base.SC2Data/GameData/LightData.xml");
  await fs.mkdir(path.dirname(lightData), { recursive: true });
  await fs.writeFile(lightData, '<Catalog><CLight id="Base"><ToDInfoArray><Unknown value="keep"/></ToDInfoArray></CLight></Catalog>');
  const terrain = new TerrainWorkspace(new Workspace(root));
  const before = await terrain.state();
  const { width, height, offset: [x, y], scale: [scaleX, scaleY] } = before.descriptor;
  const area = { type: "rectangle" as const, minX: x, minY: y, maxX: x + scaleX, maxY: y + scaleY };
  const plan = await terrain.plan({ operations: [
    { op: "lighting.preset", id: "Base", regions: [{ index: 3, useDefault: false,
      ambientColor: [0.2, 0.4, 0.6], directional: [{ index: "Fill", color: [0.3, 0.5, 0.6], intensity: 2 }] }] },
    { op: "lighting.region_paint", area, region: 3, blend: 0, strength: 0.5 },
  ] });
  const { transaction } = await terrain.apply(plan.id, { dryRun: false, stage: true });
  await terrain.save(transaction!.transactionId!, { dryRun: false, backup: false });
  const mask = await fs.readFile(path.join(root, "LightingMap.tga"));
  const pixelWidth = (width - 1) * 4, pixelHeight = (height - 1) * 4;
  assert.equal(mask.readUInt16LE(12), pixelWidth);
  assert.equal(mask.readUInt16LE(14), pixelHeight);
  assert.deepEqual([...mask.subarray(18, 22)], [0, 0, 255, 0]);
  const lowerLeft = 18 + (pixelHeight - 1) * pixelWidth * 4;
  assert.deepEqual([...mask.subarray(lowerLeft, lowerLeft + 4)], [0, 0, 127, 128]);
  assert.deepEqual([...mask.subarray(lowerLeft + 16, lowerLeft + 20)], [0, 0, 255, 0]);
  const inspected = await terrain.lighting();
  assert.deepEqual(inspected.regionMap, {
    present: true, width: pixelWidth, height: pixelHeight, samplesPerCell: 4,
    pixelsByRegion: [pixelWidth * pixelHeight, 0, 0, 16],
  });
  const raw = await fs.readFile(lightData, "utf8");
  assert.match(raw, /<LightRegions index="3" UseDefault="0" AmbientColor="0\.2,0\.4,0\.6">/);
  assert.match(raw, /<DiffuseMultiplier index="Fill" value="2"\/>/);
  assert.match(raw, /<Unknown value="keep"\/>/);
  assert.deepEqual(await fs.readFile(path.join(root, "t3HeightMap")), before.heights.bytes);
});
