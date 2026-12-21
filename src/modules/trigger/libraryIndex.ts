import {scanXml,decodeXmlValue} from '../../core/xmlScanner.js';
import type {XmlNode} from '../../core/types.js';
import {digest,encode,type Registry,type FunctionDef,type Parameter,type GuiType,inspectGuiVariables} from './authoring.js';
import {parseGuiDefinitions,emptyDefinitions,type GuiDefinitions} from './typeSystem.js';
export interface TriggerSource {file:string;xml:string;sha256?:string;strings?:Map<string,string>}
export function indexTriggerSources(sources:TriggerSource[],base?:Registry):Registry{
 const nodes:Array<{node:XmlNode;xml:string;library:string;children:XmlNode[];source:TriggerSource}> = [],byKey=new Map<string,typeof nodes[number]>();
 const key=(library:string,type:string,id:string)=>library+':'+type+':'+id;
 for(const source of sources){const p=scanXml(source.xml);if(p.diagnostics.some(d=>d.severity==='error'))throw new Error('GUI_LIBRARY_XML_INVALID: '+source.file);
  const standard = p.nodes.find(n => n.tag === 'Standard')?.attrs.Id ?? '';
  const lib = (node:XmlNode) => {
    let n = node;
    while (n.parentId !== null) {
      n = p.nodes[n.parentId];
      if (n.tag === 'Library') return n.attrs.Id ?? '';
    }
    return standard;
  };
  for(const node of p.nodes.filter(n=>n.tag==='Element'&&n.attrs.Id&&n.attrs.Type)){const item={node,xml:source.xml,library:lib(node),children:node.childIds.map(i=>p.nodes[i]),source};const k=key(item.library,node.attrs.Type,node.attrs.Id),old=byKey.get(k);if(old&&old.xml.slice(old.node.start,old.node.end)!==source.xml.slice(node.start,node.end))throw new Error('GUI_LIBRARY_DEFINITION_CONFLICT: '+k);if(!old){nodes.push(item);byKey.set(k,item);}}
 }
 const rawType=(item:typeof nodes[number],tag:string):GuiType|undefined=>{const n=item.children.find(n=>n.tag===tag);if(!n)return undefined;const p=scanXml(item.xml.slice(n.start,n.end)),children=p.nodes.filter(c=>c.parentId===p.rootIds[0]),te=children.find(c=>c.tag==='TypeElement');return {type:children.find(c=>c.tag==='Type')?.attrs.Value??'',gameType:children.find(c=>c.tag==='GameType')?.attrs.Value,typeElement:te?{id:te.attrs.Id,library:te.attrs.Library??item.library,type:te.attrs.Type as 'Preset'|'Structure'}:undefined,typeLibrary:te?.attrs.Library??item.library,presetId:te?.attrs.Type==='Preset'?te.attrs.Id:undefined,structureId:te?.attrs.Type==='Structure'?te.attrs.Id:undefined};};
 const name=(item:typeof nodes[number])=>{const n=item.children.find(n=>n.tag==='Identifier');return n?decodeXmlValue(item.xml.slice(n.startTagEnd,n.endTagStart)):item.source.strings?.get(item.node.attrs.Type+'/Name/'+(item.library?'lib_'+item.library+'_':'')+item.node.attrs.Id)??item.node.attrs.Id;};
 const parameter=(item:typeof nodes[number]):Parameter=>{const t=rawType(item,'ParameterType')??{type:'unresolved'},selector=item.children.find(c=>c.tag==='Preset'&&c.attrs.Type==='Preset'),defaultRef=item.children.find(c=>c.tag==='Default'),presetId=t.type==='preset'?t.typeElement?.id:undefined,presetLibrary=t.typeElement?.library??selector?.attrs.Library??item.library;
  const pt=item.children.find(c=>c.tag==='ParameterType'),ptTree=pt?scanXml(item.xml.slice(pt.start,pt.end)):undefined,variableType=ptTree?.nodes.find(n=>n.tag==='VariableType')?.attrs.Value;
  const preset=byKey.get(key(presetLibrary,'Preset',presetId??selector?.attrs.Id??'')),members=preset?.children.filter(c=>c.tag==='Item'&&c.attrs.Type==='PresetValue').map(ref=>{const v=byKey.get(key(ref.attrs.Library??preset.library,'PresetValue',ref.attrs.Id));return {id:ref.attrs.Id,name:v?name(v):ref.attrs.Id};});
  let defaultXml:string|undefined;if(defaultRef){const value=byKey.get(key(defaultRef.attrs.Library??item.library,'Param',defaultRef.attrs.Id));if(value){defaultXml=value.children.filter(n=>n.tag!=='ParameterDef').map(n=>{
    let fragment=value.xml.slice(n.start,n.end);const tree=scanXml(fragment),patches:Array<{start:number;text:string}>=[];for(const ref of tree.nodes.filter(n=>n.attrs.Type&&n.attrs.Id&&!n.attrs.Library))patches.push({start:ref.startTagEnd-(ref.selfClosing?2:1),text:` Library="${encode(value.library)}"`});for(const patch of patches.sort((a,b)=>b.start-a.start))fragment=fragment.slice(0,patch.start)+patch.text+fragment.slice(patch.start);return fragment;
   }).join('');}}
  return {...t,id:item.node.attrs.Id,name:name(item),library:item.library,flags:item.children.filter(c=>c.tag.startsWith('ParamFlag')).map(c=>c.tag),variableType,limits:item.children.find(c=>c.tag==='Limits')?.attrs.Value,presetId:t.type==='sameas'?t.typeElement?.id:presetId,presetLibrary,selectorPresetId:selector?.attrs.Id,presets:members,defaultXml,defaultLibrary:defaultRef?.attrs.Library??item.library};
 };
 const defs:FunctionDef[]=nodes.filter(n=>n.node.attrs.Type==='FunctionDef').map(item=>{const ret=rawType(item,'ReturnType');return {id:item.node.attrs.Id,name:name(item),library:item.library,origin:'dependency',flags:item.children.filter(c=>c.tag.startsWith('Flag')).map(c=>c.tag),returnType:ret?.type==='void'?undefined:ret?.type,returnGameType:ret?.gameType,returnGuiType:ret?.type==='void'?undefined:ret,parameters:item.children.filter(c=>c.tag==='Parameter'&&c.attrs.Type==='ParamDef').map(ref=>{const p=byKey.get(key(ref.attrs.Library??item.library,'ParamDef',ref.attrs.Id));return p?parameter(p):{id:ref.attrs.Id,name:ref.attrs.Id,type:'unresolved',flags:[]};}),xml:base?.functions.some(f=>f.id===item.node.attrs.Id&&f.library===item.library)?item.xml.slice(item.node.start,item.node.end):undefined,subFunctions:item.children.filter(c=>c.tag==='SubFunctionType').map(ref=>{const s=byKey.get(key(ref.attrs.Library??item.library,'SubFuncType',ref.attrs.Id));return {id:ref.attrs.Id,name:s?name(s):ref.attrs.Id,kind:s?.children.some(c=>c.tag==='Condition')?'Condition':s?.children.some(c=>c.tag==='Event')?'Event':'Action'};})};});
 const typeDefinitions=emptyDefinitions(),externalVariables:ReturnType<typeof inspectGuiVariables>=[];const assign=(all:GuiDefinitions,current:GuiDefinitions)=>{all.presets.push(...current.presets);all.presetValues.push(...current.presetValues);all.structures.push(...current.structures);all.variables.push(...current.variables);};
 for(const source of sources){const p=scanXml(source.xml),libraries=[...new Set([p.nodes.find(n=>n.tag==='Standard')?.attrs.Id??'',...p.nodes.filter(n=>n.tag==='Library').map(n=>n.attrs.Id??'')])];for(const library of libraries){const d=parseGuiDefinitions(source.xml,library);assign(typeDefinitions,d);externalVariables.push(...inspectGuiVariables(source.xml,library));}}
 const merge=<T extends {id:string;library?:string}>(array:T[])=>[...new Map(array.map(v=>[(v.library??'')+':'+v.id,v])).values()];
 for(const field of ['presets','presetValues','structures','variables'] as const)(typeDefinitions[field] as any)=merge(typeDefinitions[field] as any[]);
 return {...(base??{schemaVersion:2,build:0,source:'verified-trigger-documents',sha256:digest(sources.map(s=>s.sha256??digest(s.xml)).join('')),functions:[]}),definitions:defs,functions:base?.functions.map(f=>defs.find(d=>d.id===f.id&&d.library===f.library)??f)??[],typeDefinitions,externalVariables:merge(externalVariables)};
}
