// Reproducible optional runtime. Does not run SC2, its editor, or any Galaxy converter.
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL,URL} from 'node:url';
import {existsSync,promises as fs} from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import process from 'node:process';
import console from 'node:console';
import {patchHostArtifacts,patchRampDirectionEnum} from './modkit/platform-patches.mjs';
const project=fileURLToPath(new URL('../',import.meta.url));
const home=path.join(project,'.modkit-runtime'),blizzard=path.join(home,'ModKit-Blizzard'),core=path.join(home,'ModKit');
const terrainOnly=process.argv.includes('--terrain-only');
import {registry,fullInventory,verifyComponents} from './modkit/verify-components.mjs';
const pins=registry.pins;
const local=process.env.SC2_MODKIT_SOURCE;
if(local && !path.isAbsolute(local))throw Error('MODKIT_SOURCE_MUST_BE_ABSOLUTE');
if(Number(process.versions.node.split('.')[0])<22)throw Error('ModKit requires Node.js 22+');
const run=(cmd,args,cwd)=>execFileSync(cmd,args,{cwd,stdio:'inherit',windowsHide:true});
async function clone(name,rev,destination,sparse){
  if(!existsSync(path.join(destination,'.git'))){
    const staging=await fs.mkdtemp(path.join(home,'.checkout-'));
    try{
      if(local){
        const source=path.join(local,name);
        if(!existsSync(path.join(source,'.git')))throw Error('MODKIT_LOCAL_CHECKOUT_REQUIRED: '+name);
        const id=execFileSync('git',['rev-parse','HEAD'],{cwd:source,encoding:'utf8'}).trim();
        if(id!==rev)throw Error('MODKIT_LOCAL_PIN_MISMATCH: '+name);
        run('git',['clone','--no-local','--no-checkout','--',source,staging],project);
      }else{
        run('git',['init','-q'],staging);
        run('git',['remote','add','origin',registry.upstream[name]],staging);
        run('git',['fetch','--no-tags','--depth=1','origin',rev],staging);
      }
      if(sparse)run('git',['sparse-checkout','set','--no-cone',...sparse],staging);
      run('git',['checkout','--detach',rev],staging);
      await fs.rename(staging,destination);
    }finally{
      await fs.rm(staging,{recursive:true,force:true});
    }
  }
  const actual=execFileSync('git',['rev-parse','HEAD'],{cwd:destination,encoding:'utf8'}).trim();
  if(actual!==rev)throw Error('MODKIT_PIN_MISMATCH: '+destination);
}
function pnpm(args,cwd){
  // npm run supplies npm_execpath; execute npx's JS entry, avoiding shell quoting of paths.
  const npm=process.env.npm_execpath;
  if(!npm)throw Error('Run this installer with npm run modkit:setup');
  const npx=path.join(path.dirname(npm),'npx-cli.js');
  run(process.execPath,[npx,'--yes','pnpm@10.12.1',...args],cwd);
}
await fs.mkdir(home,{recursive:true});
await clone('ModKit-Blizzard',pins.blizzard,blizzard);
if(!terrainOnly){
  await clone('ModKit',pins.core,core,['/extensions/images/','/extensions/models/','/LICENSE*','/licenses/']);
  const modified=execFileSync('git',['status','--porcelain','--untracked-files=all','--','extensions/images','extensions/models'],{cwd:core,encoding:'utf8'});
  if(modified.trim())throw Error('MODKIT_CORE_DIRTY');
}
const patch=path.join(project,'scripts','modkit','compatibility.patch');
const patchBytes=(await fs.readFile(patch,'utf8')).replaceAll('\r\n','\n');
const apply=(...args)=>execFileSync('git',['apply',...args,'-'],{cwd:blizzard,input:patchBytes,stdio:'pipe',windowsHide:true});
const applied=()=>{try{apply('--reverse','--check');return true;}catch{return false;}};
if(!applied()){apply('--check');apply();}
if(!process.argv.includes('--finalize-only')){
  // Initial install uses the upstream lock; subsequent runs retain the already verified tree.
  if(!existsSync(path.join(blizzard,'node_modules','@modkit','sdk','package.json')))
    pnpm(['install','--frozen-lockfile','--ignore-scripts'],blizzard);
  if(!existsSync(path.join(blizzard,'node_modules','@modkit','uv','package.json')))
    pnpm(['add','-Dw','@modkit/uv@file:./vendor/modkit-uv-1.0.0.tgz','--ignore-scripts'],blizzard);
  for(const name of ['build:mpq','build:casc','build:models'])pnpm(['run',name],blizzard);
  for(const config of ['tsconfig.sc2-triggers.json','tsconfig.sc2-data.json','tsconfig.sc2-map.json','tsconfig.sc2-mod.json','tsconfig.battlenet.json','tsconfig.json'])
    pnpm(['exec','tsc','-p','starcraft2/'+config],blizzard);
  pnpm(['--dir','starcraft2','exec','vite','build','--config','vite.sc2-map-portable.config.mjs'],blizzard);
}
if(!terrainOnly)for(const name of ['images','models']){
  // Only install tracked sources. Ignored build output may belong to another revision.
  const paths=execFileSync("git",["ls-files","-z","--","extensions/"+name],{cwd:core,encoding:"utf8"}).split("\0").filter(Boolean);
  if(!paths.length)throw Error("MODKIT_EXTENSION_MISSING:"+name);
  for(const tracked of paths){
    if(tracked.split("/").some(part=>["node_modules","test","tests"].includes(part)))continue;
    const dest=path.join(blizzard,".modkit-core-extensions",tracked.slice("extensions/".length));
    await fs.mkdir(path.dirname(dest),{recursive:true});
    await fs.copyFile(path.join(core,tracked),dest);
  }
}
const hostPatches=await patchHostArtifacts(blizzard);
const require=createRequire(path.join(blizzard,'package.json'));
const {build}=await import(pathToFileURL(require.resolve('esbuild')).href);
// Emit this owner after patching even for --finalize-only: patching TypeScript
// alone would leave the previously built writer with the rejected south enum.
const rampRelative='starcraft2/modules/map/shared/format/ramp-authoring.ts',rampSource=path.join(blizzard,rampRelative),rampOriginal=await fs.readFile(rampSource,'utf8'),rampPatched=patchRampDirectionEnum(rampOriginal);
if(rampPatched!==rampOriginal)await fs.writeFile(rampSource,rampPatched);
const rampOutputRelative='starcraft2/dist/modules/map/shared/format/ramp-authoring.js',rampOutput=path.join(blizzard,rampOutputRelative);
await build({entryPoints:[rampSource],outfile:rampOutput,bundle:false,format:'esm',platform:'neutral',target:'es2022',tsconfigRaw:{}});
const nativeRampPatch={source:rampRelative,sourceSha256:createHash('sha256').update(rampPatched).digest('hex'),output:rampOutputRelative,sha256:createHash('sha256').update(await fs.readFile(rampOutput)).digest('hex'),directionEnum:[0,1,2,3,4,5,6,7]};
// New image encoders are source TypeScript with type-only Host/SDK references.
// Emit their extension-owned JS while retaining Blizzard's declared vendor ABI.
const imageRoot=path.join(blizzard,'.modkit-core-extensions','images');
const imageEncoders=terrainOnly?[]:['gif/encode.ts','webp/encode.ts','jpeg/encode.ts','media-encoders.ts'].map(p=>path.join(imageRoot,'src',p)).filter(existsSync);
if(imageEncoders.length)await build({entryPoints:imageEncoders,outbase:path.join(imageRoot,'src'),outdir:path.join(imageRoot,'dist'),bundle:false,format:'esm',platform:'neutral',target:'es2022',tsconfigRaw:{}});
if(!terrainOnly)await build({entryPoints:[path.join(project,'scripts/modkit/world-viewer.mjs')],outfile:path.join(blizzard,'sc2-mcp-world-viewer.js'),
  bundle:true,format:'iife',globalName:'ModkitMapViewer',platform:'browser',target:'es2022',minify:true,
  banner:{js:'/*! ModKit world renderer, Copyright (c) 2026 Modkit contributors. MIT. '+(await fs.readFile(path.join(project,'vendor/modkit-scene/LICENSE-MIT.txt'),'utf8')).replaceAll('*/','* /')+' */'},
  nodePaths:[path.join(blizzard,'node_modules')],legalComments:'eof'});
const vendor=[];
for(const file of (await fs.readdir(path.join(blizzard,'vendor'))).filter(n=>n.endsWith('.tgz')).sort()){
  vendor.push({file,sha256:createHash('sha256').update(await fs.readFile(path.join(blizzard,'vendor',file))).digest('hex')});
}
const receipt={schemaVersion:1,pins:terrainOnly?{blizzard:pins.blizzard}:pins,scope:terrainOnly?'terrain':'full',coreRevisionScope:terrainOnly?'Core image and model extensions not installed':'Images/models extension sources; Blizzard vendor Host/SDK packages retain their declared snapshot ABI',vendor,hostPatches,nativeRampPatch,terrainApiExports:['@modkit/blizzard-starcraft2/map/format','@modkit/blizzard-starcraft2/map/navigation','@modkit/blizzard-starcraft2/map/overview'],compatibilityPatchSha256:createHash('sha256').update(patchBytes).digest('hex'),
  limitations:['Optional semantic RLE lattice overview disabled: public Core lacks its API',
    'Older public VFS hidden-path API uses recursive listing'],editorUsed:false,gameWrites:false};
if(!terrainOnly)receipt.extensions=await fullInventory(blizzard);
await verifyComponents(blizzard,receipt,terrainOnly);
await fs.writeFile(path.join(blizzard,terrainOnly?'sc2-mcp-terrain.json':'sc2-mcp-runtime.json'),JSON.stringify(receipt,null,2)+'\n');
console.log(JSON.stringify({ready:true,runtimeRoot:blizzard,scope:receipt.scope,pins:receipt.pins}));
