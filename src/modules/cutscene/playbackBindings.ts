import type { Workspace } from "../../core/workspace.js";
import { GalaxyDocument, decodeGalaxyString } from "../../core/formats/galaxyDocument.js";
import {
  cutsceneComponentFile, cutsceneVersionFile, registerCutsceneComponent, requireNativeCutsceneVersion,
} from "./documentRegistration.js";

const logical = (file:string) => file.replaceAll("\\","/").replace(/^base\.sc2data\//i,"").toLowerCase();

export async function inspectCutscenePlayback(workspace:Workspace,file:string,scriptFile="MapScript.galaxy"){
  const [scene,script,manifest,version]=await Promise.all([
    workspace.readRaw(file),workspace.readRaw(scriptFile),workspace.readRaw(cutsceneComponentFile),
    workspace.binary.read(cutsceneVersionFile),
  ]);
  if(!/^Base\.SC2Data\/Cutscenes\/.+\.SC2Cutscene$/i.test(scene.file))throw Error("CUTSCENE_DOCUMENT_SCENE_REQUIRED");
  let registered:boolean,registrationIssue:string|undefined;
  try{
    registered=!registerCutsceneComponent(manifest.text).changed;
    if(registered)requireNativeCutsceneVersion(version.bytes);
  }catch(error){registered=false;registrationIssue=String(error).slice(0,512);}
  const document=new GalaxyDocument(script.text),target=logical(scene.file);
  const calls:Array<{offset:number;autoplay:"yes"|"no"|"dynamic"}>=[];
  let dynamicPaths=0;
  for(const {token,index} of document.referencesByName.get("CutsceneCreate")??[]){
    if(token.kind!=="identifier"||document.tokens[index+1]?.value!=="(")continue;
    const end=document.pairs.get(index+1);
    if(end===undefined)continue;
    const value=document.tokens[index+2];
    if(value?.kind!=="string"||document.tokens[index+3]?.value!==","){dynamicPaths++;continue;}
    if(logical(decodeGalaxyString(value.value))!==target)continue;
    const flag=document.tokens[end-1]?.value;
    const autoplay=document.tokens[end-2]?.value!==","?"dynamic":flag==="true"?"yes":flag==="false"?"no":"dynamic";
    calls.push({offset:token.start,autoplay});
  }
  return {
    file:scene.file,sceneExists:scene.exists||scene.staged,scriptFile:script.file,registered,registrationIssue,
    total:calls.length,calls:calls.slice(0,40),dynamicPaths,
    scope:"Local scene registration and literal calls in the selected Galaxy file. Trigger execution, CutscenePlay handle flow and native playback are not verified.",
  };
}
