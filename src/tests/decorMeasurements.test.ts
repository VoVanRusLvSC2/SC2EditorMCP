import test from 'node:test';
import assert from 'node:assert/strict';
import {promises as fs} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {Workspace} from '../core/workspace.js';
import {ModelMeasurements,measureGeometry,type Geometry,type MeasuredModel} from '../modules/assets/measurement.js';
import {attachmentMeasurements} from '../modules/assets/attachmentMeasurements.js';
import {modelSheetSvg,modelSheetPng} from '../modules/assets/measurementRender.js';
import {DecorPrefabs,layoutPrefab,overlaps,prefabSchema,type Slot} from '../modules/placement/decorPrefabs.js';
import {compositionSchema} from '../modules/placement/compositions.js';
import {measuredMemberGeometry} from '../modules/placement/compositionGeometry.js';
import {DecorPalette,catalogScale,type DecorModel} from '../modules/placement/decorPalette.js';
import {BrowseWorkspace} from '../modules/browse/workspace.js';
import {DataWorkspace} from '../modules/data/workspace.js';
import {DataSchemaRegistry} from '../modules/data/schemaRegistry.js';
import type {CascWorkspace} from '../modules/casc/workspace.js';
import {compileAuthorScript} from '../app/authoringScript.js';
import {siteZone} from '../modules/placement/sitePlanner.js';
import {corridorWithinArea} from '../modules/terrain/geometry.js';
import {checkGroupClearance} from '../modules/placement/groupClearance.js';

import { m3 } from "./support/triangleModel.js";
function box(width:number,depth:number,height:number,offset=[0,0,0]):MeasuredModel{
 const positions=[];for(const x of [0,width])for(const y of [0,depth])for(const z of [0,height])positions.push(x+offset[0],y+offset[1],z+offset[2]);
 const indices=[0,2,6,0,6,4,1,5,7,1,7,3,0,1,3,0,3,2,4,6,7,4,7,5,0,4,5,0,5,1,2,3,7,2,7,6];
 const geometry={positions,indices,vertexCount:8,triangleCount:12,regions:1,stride:12,bounds:{min:offset,max:[width,depth,height]},pose:'raw-rest-geometry',materials:false,animations:false} as Geometry;
 return {file:'box.m3',sha256:createHash('sha256').update(JSON.stringify(positions)).digest('hex'),build:'test',geometry,transform:{},measurement:measureGeometry(geometry),attachmentNames:[],cacheHit:false};
}
function slots():Slot[]{return [['fence',box(4,.5,2,[3,-2,-.3])],['light',box(.5,.5,4)],['prop',box(1.5,2,2)],['tree',box(3,4,7)]] .map(([name,measured])=>({name:name as string,decor:{actor:{id:name+'Actor',key:'Actor:'+name},measured,variation:0,scales:{combined:[1,1,1]}} as DecorModel}));}

test('finished checkpoint and clearing layouts use asymmetric measured groups and a protected route',()=>{
 const roles=[...slots(),{name:'secondaryProp',decor:{actor:{id:'Rock',key:'Actor:Rock'},measured:box(1.1,.8,.7),variation:0,scales:{combined:[1,1,1]}} as DecorModel}];
 for(const recipe of ['checkpoint','forest_clearing'] as const){
  const first=layoutPrefab(recipe,roles,6,42),again=layoutPrefab(recipe,roles,6,42);
  assert.deepEqual(first.members,again.members);assert.ok(first.connections.length);
  assert.ok(first.bounds.every(b=>!overlaps(b,first.reserved[0])));
  assert.ok(first.bounds.every((b,i)=>!first.bounds.slice(i+1).some(other=>overlaps(b,other))));
  const zone=siteZone({zone:'north',tileset:'Agria',recipe,anchor:{x:50,y:50},angle:.6,baseTexture:'Soil',pathTexture:'Road',accentTexture:'Grass'}, {members:first.members,reservedLocal:first.reserved});
  assert.equal(zone.config.objectCount,0);assert.equal(zone.config.terrain.heightMode,'preserve');assert.equal(zone.config.groups[0].members.length,first.members.length);
  assert.equal(zone.config.terrain.materials?.base,'Soil');assert.equal(zone.config.terrain.materials?.patches?.[0].texture,'Grass');
  const area=zone.config.area;assert.equal(area.type,'polygon');if(area.type!=='polygon')throw Error('Expected polygon');
  const route=zone.config.terrain.routes[0];assert.equal(corridorWithinArea({type:'polygon',points:area.points},route.points,route.width),true);
  for(const member of zone.config.groups[0].members)assert.doesNotThrow(()=>checkGroupClearance(measuredMemberGeometry(zone.config.groups[0].anchor,zone.config.groups[0].angle,member),{type:'polygon',points:area.points},[route],[]));
  const script=compileAuthorScript(`terrain site.plan zone=north recipe=${recipe} tileset=Agria at=50,50 baseTexture=Soil pathTexture=Road`,'save');
  assert.deepEqual(script.map(s=>s.tool),['terrain.site.plan','terrain.apply','terrain.save']);
 }
 const trees=layoutPrefab('forest_clearing',roles,6,42).members.filter(m=>m.id==='treeActor');assert.equal(trees.filter(m=>m.offset.x<0).length,4);assert.equal(trees.filter(m=>m.offset.x>0).length,3);
 assert.notDeepEqual(layoutPrefab('forest_clearing',roles,6,43).members,layoutPrefab('forest_clearing',roles,6,42).members);
});

test('geometry dimensions use referenced vertices and full nonuniform rotated transform, preserving source',()=>{
 const g=box(2,3,4,[1,-2,-1]).geometry;g.positions.push(999,999,999);const before=JSON.stringify(g),m=measureGeometry(g,{scale:[2,3,4],rotation:Math.PI/2,position:[10,20,30]});
 assert.deepEqual(m.dimensions,{width:9,depth:4,height:16});assert.deepEqual(m.bounds,{min:[7,22,26],max:[16,26,42]});assert.deepEqual(m.pivot,[10,20,30]);assert.equal(m.groundOffset,4);assert.equal(JSON.stringify(g),before);
 assert.throws(()=>measureGeometry({positions:[0,0,0],indices:[1]}),/VERTEX_INDEX/);assert.throws(()=>measureGeometry({positions:[NaN,0,0],indices:[0]}),/NONFINITE/);
 assert.deepEqual(catalogScale('1,2,3'),[1,2,3]);assert.throws(()=>catalogScale('0,1,1'),/SCALE_UNSUPPORTED/);
});
test('authored attachment position is recovered from its actual inverse bind, not AABB endpoints',()=>{
 const b=Buffer.alloc(300);b.write('43DM');b.writeUInt32LE(240,4);b.writeUInt32LE(3,8);
 [['ATT_',32,1,1],['CHAR',60,6,0],['IREF',80,1,0]].forEach(([tag,off,n,v],i)=>{const at=240+i*16;b.write((tag as string).split('').reverse().join(''),at);b.writeUInt32LE(off as number,at+4);b.writeUInt32LE(n as number,at+8);b.writeUInt32LE(v as number,at+12);});
 b.writeUInt32LE(6,36);b.writeUInt32LE(1,40);b.write('Origin',60);[1,0,0,0,0,1,0,0,0,0,1,0,-2,-3,-4,1].forEach((v,i)=>b.writeFloatLE(v,80+i*4));
 const a=attachmentMeasurements(b,{scale:2,position:[1,0,0]});assert.deepEqual(a.issues,[]);assert.deepEqual(a.attachments[0].position,[5,6,8]);assert.equal(a.attachments[0].name,'Origin');
 b.writeUInt32LE(99,48);assert.match(attachmentMeasurements(b).issues[0],/BIND_UNAVAILABLE/);
});
test('contact sheet retains shared units, escapes labels, fits Marine reference and produces deterministic PNG',async()=>{
 const small=box(1,1,2),large=box(8,4,5),cards=[{id:'<small>',model:small},{id:'large',model:large}],r=modelSheetSvg(cards,{view:'side',reference:box(1,1,2)});
 assert.equal(r.reference,true);assert.match(r.svg,/&lt;small&gt;/);assert.equal((r.svg.match(/stroke="#f2df94"/g)??[]).length,2);assert.ok(r.pixelsPerUnit<30);
 const first=await modelSheetPng(cards),second=await modelSheetPng(cards);assert.deepEqual(first.bytes,second.bytes);assert.equal(first.bytes.readUInt32BE(16),720);assert.throws(()=>modelSheetSvg([]),/1_TO_12/);
});
test('all ready groups preserve a measured corridor and actual noncentral pivot offsets',()=>{
  for(const recipe of ['base_entrance','service_yard','landing_pad','forest_edge'] as const){const r=layoutPrefab(recipe,slots(),6,42);assert.ok(r.members.length>=5);for(const b of r.bounds)assert.equal(overlaps(b,r.reserved[0]),false);assert.deepEqual(r,layoutPrefab(recipe,slots(),6,42));
   for(const [i,m]of r.members.entries()){assert.equal(m.boundsFrame,'member');const corners=measuredMemberGeometry({x:0,y:0},0,m).corners,actual={minX:Math.min(...corners.map(p=>p.x)),maxX:Math.max(...corners.map(p=>p.x)),minY:Math.min(...corners.map(p=>p.y)),maxY:Math.max(...corners.map(p=>p.y))};for(const key of ['minX','maxX','minY','maxY'] as const)assert.ok(Math.abs(actual[key]-r.bounds[i][key])<1e-4);}
  }
 const gate=layoutPrefab('base_entrance',slots(),6,42);assert.equal(gate.members[0].heightOffset,.3);assert.notEqual(gate.members[0].offset.x,-5);assert.match(String(gate.connections[0].evidence),/not verified sockets/);
 assert.throws(()=>layoutPrefab('base_entrance',[],6,42),/SLOT_REQUIRED/);
});

test('supply cluster preserves an open service apron and real sizes with distinct asymmetric storage',()=>{
 const models=[...slots(),{name:'secondaryProp',decor:{actor:{id:'Crates',key:'Actor:Crates'},measured:box(.8,1.3,.7,[2,-3,-.2]),variation:0,scales:{combined:[1,1,1]}} as DecorModel}];
 const input=prefabSchema.parse({tileset:'Agria',recipe:'supply_cluster',prop:'SupplyTanks',secondaryProp:'Crates',clearance:3}),r=layoutPrefab(input.recipe,models,input.clearance,42);
 assert.deepEqual(r,layoutPrefab(input.recipe,models,input.clearance,42));assert.equal(r.members.length,6);assert.equal(new Set(r.members.map(m=>m.key)).size,3);
 assert.equal(r.reserved[0].minY,-3);assert.equal(r.reserved[0].maxY,0);assert.equal(r.connections[0].type,'service_apron');
 for(let i=0;i<r.bounds.length;i++){assert.equal(overlaps(r.bounds[i],r.reserved[0]),false);assert.ok(r.bounds[i].minY>0);for(let j=0;j<i;j++)assert.equal(overlaps(r.bounds[i],r.bounds[j]),false);}
 assert.equal(r.members.filter(m=>m.id==='Crates').length,3);assert.equal(r.members.find(m=>m.id==='Crates')!.heightOffset,.2);
 const primary=r.bounds[0];assert.ok(Math.abs(primary.maxX-primary.minX-1.5)<1e-8);assert.ok(Math.abs(primary.maxY-primary.minY-2)<1e-8);
 const config=compositionSchema.parse({zone:'logistics',tileset:'Agria',recipe:'measured_group',prefabRecipe:input.recipe,anchor:{x:40,y:24},members:r.members});assert.equal(config.prefabRecipe,'supply_cluster');
 const transformed=r.members.map(m=>measuredMemberGeometry({x:40,y:24},.7,m));assert.ok(transformed.every(v=>v.corners.length===4));
 assert.throws(()=>layoutPrefab('supply_cluster',slots(),3,42),/SLOT_REQUIRED/);
 const broadLight=models.map(v=>v.name==='light'?{...v,decor:{...v.decor,measured:box(2,14,3,[3,4,-1])}}:v);const broad=layoutPrefab('supply_cluster',broadLight,3,42);assert.ok(broad.bounds.every(b=>!overlaps(b,broad.reserved[0])));
});

test('automatic supply slots avoid named wreckage and require distinct available props',async()=>{
 let rows=[{id:'DestroyedContainer'},{id:'LandingLights'},{id:'SupplyTanks'},{id:'BraxisAlphaBarrels'}];const called:string[]=[];
 const fake={browse:{withSnapshot:async(fn:()=>unknown)=>fn()},catalog:{pack:async()=>({sections:{decor:rows}})},resolve:async({id}:{id:string})=>{called.push(id);assert.notEqual(id,'DestroyedContainer');return {actor:{id,key:'Actor:'+id},measured:id==='SupplyTanks'?box(3,2,1):box(.4,.6,1),scales:{combined:[1,1,1]},variation:0} as DecorModel;},image:async()=>({pngFile:'derived.png'}),summary:(model:DecorModel)=>({id:model.actor.id})} as unknown as DecorPalette;
 const prefabs=new DecorPrefabs(fake),first=await prefabs.plan({tileset:'Agria',recipe:'supply_cluster',includeImage:false});assert.equal(new Set(first.slots.map(s=>s.id)).size,3);assert.equal(first.members.length,6);assert.ok(!called.includes('DestroyedContainer'));
 rows=rows.filter(r=>r.id!=='BraxisAlphaBarrels');await assert.rejects(prefabs.plan({tileset:'Agria',recipe:'supply_cluster'}),/DISTINCT_AUTOMATIC_SLOT_REQUIRED/);
 const explicit=await prefabs.plan({tileset:'Agria',recipe:'supply_cluster',secondaryProp:'SupplyTanks'});assert.equal(new Set(explicit.slots.map(s=>s.id)).size,2);
});
test('Actor -> Model -> CASC passport composes scales; palette joins original catalog and reuses derived image cache',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'decor-measure-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));await fs.cp('src/tests/fixtures/browse-placement-map',root,{recursive:true});
 const actors=path.join(root,'Base.SC2Data/GameData/ActorData.xml'),models=path.join(root,'Base.SC2Data/GameData/ModelData.xml');
 await fs.writeFile(actors,(await fs.readFile(actors,'utf8')).replace('<Model value="AgriaTreeModel"/>','<Model value="AgriaTreeModel"/><Scale value="2,3,4"/>'));
 await fs.writeFile(models,(await fs.readFile(models,'utf8')).replace('<CModel id="AgriaTreeModel" parent="Doodad">','<CModel id="AgriaTreeModel" parent="Doodad"><ScaleMin value="1.25,1.25,1.25"/><ScaleMax value="1.25,1.25,1.25"/>'));
 const bytes=m3(),file='mods/liberty.sc2mod/base.sc2assets/assets/doodads/agria/tree/agriatree.m3';let paths=[file];
 const casc={read:async()=>({bytes,metadata:{sha256:createHash('sha256').update(bytes).digest('hex'),buildKey:'test'},cacheHit:true}),search:async(_prefix:string,query:string,_offset:number,limit:number)=>{assert.ok(query.includes('assets/doodads/agria/tree/'));assert.equal(limit,100);return {items:paths.map(path=>({path})),nextOffset:null};}} as unknown as CascWorkspace;
 const ws=new Workspace(root),browse=new BrowseWorkspace(ws,new DataWorkspace(ws,new DataSchemaRegistry())),measurements=new ModelMeasurements(ws,casc),palette=new DecorPalette(browse,measurements);
 const d=await palette.measure({id:'AgriaTree',scale:2,preview:false});assert.deepEqual(d.scales.combined,[5,7.5,10]);assert.equal(d.footprint.status,'not_evaluated');assert.equal(d.connectors.evidence.includes('candidates only'),true);
 const first=await palette.palette({tileset:'Agria',ids:['AgriaTree'],reference:false}),second=await palette.palette({tileset:'Agria',ids:['AgriaTree'],reference:false});assert.ok(first.pngFile);assert.equal(second.cacheHit,true);assert.equal(first.pngFile,second.pngFile);assert.ok((await fs.stat(first.pngFile!)).size>1000);
 const failed=await palette.palette({tileset:'Agria',ids:['DefinitelyMissing'],reference:false});assert.equal(failed.pngFile,undefined);assert.equal(failed.items[0].status,'unavailable');
 paths=[file.replace('.m3','_00.m3'),file.replace('.m3','_02.m3')];await fs.writeFile(models,(await fs.readFile(models,'utf8')).replace('<CModel id="AgriaTreeModel" parent="Doodad">','<CModel id="AgriaTreeModel" parent="Doodad"><VariationCount value="3"/>'));
 await assert.rejects(palette.measure({id:'AgriaTree',preview:false}),/VARIATION_REQUIRED/);
 const variant=await palette.measure({id:'AgriaTree',variation:2,preview:false});assert.match(variant.file,/_02\.m3$/);
 await assert.rejects(palette.measure({id:'AgriaTree',variation:1,preview:false}),/VARIATION_OUT_OF_RANGE/);
 const placed=await palette.measure({objectId:101,variation:0,preview:false});assert.deepEqual(placed.scales.placement,[1.0583,1.0583,1.0583]);
});
test('short author commands support measurement/palette and owned assembly save lifecycle',()=>{
 const result=compileAuthorScript('terrain assemble zone=gate tileset=Agria recipe=base_entrance at=40,50 clearance=6 includeImage=false','save');
 assert.equal(result[0].tool,'terrain.assemble');assert.deepEqual(result[0].args.anchor,{x:40,y:50});assert.equal(result[0].args.dryRun,false);assert.equal(result[1].tool,'modkit.save');
 const read=compileAuthorScript('terrain measure id=ChainLinkFenceStraight\nterrain palette_preview tileset=Agria limit=6','plan');assert.equal(read.length,2);
});
test('explicit Actor measurement supports Unit models while Doodad placement remains strict',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'unit-measure-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));await fs.cp('src/tests/fixtures/browse-placement-map',root,{recursive:true});
 const bytes=m3(),file='mods/liberty.sc2mod/base.sc2assets/assets/units/terran/marine/marine.m3';
 const casc={read:async()=>({bytes,metadata:{sha256:createHash('sha256').update(bytes).digest('hex'),buildKey:'test'},cacheHit:true}),search:async()=>({items:[{path:file}],nextOffset:null})}as unknown as CascWorkspace;
 const workspace=new Workspace(root),browse=new BrowseWorkspace(workspace,new DataWorkspace(workspace,new DataSchemaRegistry())),palette=new DecorPalette(browse,new ModelMeasurements(workspace,casc));
 await assert.rejects(palette.measure({id:'Marine',preview:false}),/DECOR_NOT_PLACEABLE_DOODAD/);
 const report=await palette.measure({id:'Marine',representation:'Actor',preview:false});
 assert.equal(report.model,'MarineModel');assert.equal(report.representation,'Actor');assert.equal(report.placeableAsDoodad,false);assert.ok(report.dimensions.width>0);
 await assert.rejects(palette.resolve({id:'Marine'}),/DECOR_NOT_PLACEABLE_DOODAD/);
 const failed=await palette.palette({tileset:'Agria',ids:['Marine'],reference:false});assert.equal(failed.items[0].status,'unavailable');
});
