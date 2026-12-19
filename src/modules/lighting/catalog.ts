import { XmlParseCache } from "../../core/xmlParseCache.js";
const preparedXml = new XmlParseCache(8, 8 * 1024 * 1024);
const scanXml = (source: string) => preparedXml.read(source);
import type {GlobalLighting,ColorVariation} from './types.js';
/** SC2 LightData colors/multipliers. Direction is ray travel; shaders need surface-to-light. */
export function resolveGlobalLighting(texts:string[],preset='DefaultLight',timeIndex=0,quality?:number):GlobalLighting{
 type Node=ReturnType<typeof scanXml>['nodes'][number];type VariationPatch=Partial<ColorVariation>&{index?:number;removed?:boolean;reset?:boolean};type Info={environmentMap?:string;operatorHDR?:number;colorize?:boolean;variations:VariationPatch[];ambient?:number[];ambientEnvironmentMultiplier?:number;lights:Record<string,Record<string,string>>;params:Record<string,number>};
 type LightRecord={parent?:string;environmentMap?:string;patches:Array<{index?:number;time?:number;remove:boolean;clear:boolean;value:Info}>};
 const blank=():Info=>({lights:{},params:{},variations:[]}),catalog=new Map<string,LightRecord>();let defaults=blank();
 const vector=(v:string|undefined)=>{const a=v?.split(/[,\s]+/).map(Number);return a?.length===3&&a.every(Number.isFinite)?a:undefined;};
 const merge=(a:Info,b:Info):Info=>({environmentMap:b.environmentMap??a.environmentMap,operatorHDR:b.operatorHDR??a.operatorHDR,colorize:b.colorize??a.colorize,variations:[...a.variations,...b.variations],ambient:b.ambient??a.ambient,ambientEnvironmentMultiplier:b.ambientEnvironmentMultiplier??a.ambientEnvironmentMultiplier,params:{...a.params,...b.params},lights:Object.fromEntries([...new Set([...Object.keys(a.lights),...Object.keys(b.lights)])].map(k=>[k,{...a.lights[k],...b.lights[k]}]))});
 for(const text of texts){const p=scanXml(text);if(p.diagnostics.some(d=>d.severity==='error'))throw new Error('CUTSCENE_LIGHT_XML');const field=(n:Node,key:string)=>n.attrs[key]??n.childIds.map(i=>p.nodes[i]).find(c=>c.tag===key)?.attrs.value;
 const info=(n:Node):Info=>{const r=blank();r.ambient=vector(field(n,'AmbientColor'));const multiplier=field(n,'AmbientEnvironmentMultiplier');if(multiplier!==undefined&&Number.isFinite(Number(multiplier)))r.ambientEnvironmentMultiplier=Number(multiplier);const operator=field(n,'OperatorHDR');if(operator!==undefined&&Number.isFinite(Number(operator)))r.operatorHDR=Number(operator);const colorize=field(n,'Colorize');if(colorize!==undefined)r.colorize=colorize!=='0'&&colorize.toLowerCase()!=='false';for(const id of n.childIds){const c=p.nodes[id];if(c.tag==='Param'&&c.attrs.index&&Number.isFinite(Number(c.attrs.value)))r.params[c.attrs.index]=Number(c.attrs.value);if(c.tag==='Variations'){
  const entry:VariationPatch={},command=field(c,'Command'),sensitivity=field(c,'Sensitivity'),region=field(c,'Region'),commands=['MoreGreen','MoreYellow','MoreCyan','MoreRed','MoreBlue','MoreMagenta','Lighter','Darker','LessSaturation','MoreSaturation'],regions=['Dark','Midtone','Highlight'];
  if(command!==undefined)entry.command=commands.includes(command)?commands.indexOf(command):Number(command);if(sensitivity!==undefined)entry.sensitivity=Number(sensitivity);if(region!==undefined)entry.region=regions.includes(region)?regions.indexOf(region):Number(region);if(c.attrs.index!==undefined)entry.index=Number(c.attrs.index);entry.removed=c.attrs.removed==='1';entry.reset=c.attrs.reset==='1';r.variations.push(entry);
 }if(c.tag==='DirectionalLight'){const light:Record<string,string>={};for(const k of ['Direction','Color','ColorMultiplier','SpecularColor','SpecColorMultiplier']){const v=field(c,k);if(v!==undefined)light[k]=v;}r.lights[c.attrs.index??'Key']=light;}}return r;};
 for(const n of p.nodes){
  if(n.tag==='SLightInfo')defaults=merge(defaults,info(n));
  if(n.tag!=='CLight'||!n.attrs.id)continue;
  const old=catalog.get(n.attrs.id);
  const patches=old?.patches??[];
  let slot=0;
  for(const nodeId of n.childIds){
   const item=p.nodes[nodeId];
   if(item.tag!=='ToDInfoArray')continue;
   const at=field(item,'TimeOfDay');
   const index=item.attrs.index===undefined?undefined:Number(item.attrs.index);
   if(index!==undefined&&(!Number.isSafeInteger(index)||index<0||index>=4096))throw Error("CUTSCENE_LIGHT_INDEX");
   slot=(index??slot)+1;
   patches.push({index:index??slot-1,time:at!==undefined&&Number.isFinite(Number(at))?Number(at):undefined,
     remove:item.attrs.removed==="1",clear:item.attrs.reset==="1",value:info(item)});
  }
  catalog.set(n.attrs.id,{parent:n.attrs.parent??old?.parent,patches,environmentMap:field(n,'AmbientEnvironmentMap')??old?.environmentMap});
 }
 }
 const low=quality!==undefined&&quality<=1&&catalog.has(preset+'_Low');
 const found=low||catalog.has(preset),id=low?preset+'_Low':found?preset:catalog.has('DefaultLight')?'DefaultLight':'fallback';
 const chain:LightRecord[]=[],seen=new Set<string>();
 for(let current:string|undefined=id;current;){
  if(seen.has(current))throw Error("CUTSCENE_LIGHT_INHERITANCE_CYCLE");
  seen.add(current);
  const record:LightRecord|undefined=catalog.get(current);
  if(!record)break;
  chain.unshift(record);current=record.parent;
 }
 const keys=new Map<number,{value:Info;time?:number;index:number}>();
 let environmentMap:string|undefined;
 for(const entry of chain){
  environmentMap=entry.environmentMap??environmentMap;
  for(const patch of entry.patches){
   const index=patch.index!;
   if(patch.remove){keys.delete(index);continue;}
   const prior=patch.clear?undefined:keys.get(index);
   keys.set(index,{index,time:patch.time??prior?.time,value:merge(prior?.value??defaults,patch.value)});
  }
 }
 const ordered=[...keys.values()].sort((a,b)=>(a.time??a.index)-(b.time??b.index));
 const chosen=ordered.length===1?ordered[0]:keys.get(timeIndex)??ordered[timeIndex];
 const info={...(chosen?.value??defaults),environmentMap};
 const selection={variant:low?'low':found?'requested':catalog.has('DefaultLight')?'default':'synthetic',empty:catalog.has(id)&&!ordered.length,
  orderedKeys:ordered.map(k=>({index:k.index,time:k.time})),selectedIndex:chosen?.index} as const;
 const ambient=(info.ambient??[.22,.24,.28]).map(v=>v*(info.params.HDRAmbientMultiplier??1));
 // Ordered append for unindexed inherited entries is a preview policy; actual
 // audited presets inherit an empty list. Indexed patches retain missing fields.
 const variations:Array<ColorVariation|undefined>=[];for(const patch of info.variations){const index=patch.index??variations.length;if(!Number.isInteger(index)||index<0||index>4095)continue;if(patch.removed){variations[index]=undefined;continue;}const prior=patch.reset?undefined:variations[index];variations[index]={command:patch.command??prior?.command??-1,sensitivity:patch.sensitivity??prior?.sensitivity??0,region:patch.region??prior?.region??0};}
 const colorization=catalog.has(id)?{colorize:info.colorize??false,variations:variations.filter((v):v is ColorVariation=>v!==undefined)}:undefined;
 const directional=['Key','Fill','Back'].map(name=>{const l=info.lights[name]??{},raw=vector(l.Direction)??[.3,-.4,-.866],length=Math.hypot(...raw)||1,color=vector(l.Color)??(name==='Key'?[1,1,1]:[0,0,0]),specular=vector(l.SpecularColor)??[1,1,1];return {name,direction:raw.map(v=>v===0?0:-v/length),color:color.map(v=>v*Number(l.ColorMultiplier??1)*(info.params.HDRDiffuseMultiplier??1)),specular:specular.map(v=>v*Number(l.SpecColorMultiplier??1)*(info.params.HDRSpecMultiplier??1))};});
 return {selection,environmentMap:info.environmentMap,ambientEnvironmentMultiplier:info.ambientEnvironmentMultiplier??(catalog.has(id)?1:undefined),operatorHDR:info.operatorHDR,colorization,preset:id,requested:preset,found,ambient,directional,fogDensity:0,source:'SC2 LightData: resolved ToDInfoArray; resolved cube selects the native independent environment scalar (schema default1), missing cube uses RGB. RGB includes the existing HDRAmbientMultiplier preview policy; its native HDR graph, shadows and GPU postprocess remain unvalidated',parameters:info.params};
}
