import {editBinding} from "./bindingEdits.js";
import {addDirectorFades,editController,planActorTint,planFocus} from "./controllerEdits.js";
import {editSequence} from "./sequenceEdits.js";
import type {Bake} from "./bakeLight.js";
import {aimAngles,localProperties} from "./lightShapes.js";
import { clipLayer, type ModelBinding } from "./customModels.js";
import { randomBytes } from "node:crypto";
import type { XmlNode } from "../../core/types.js";
import { CutsceneDocument } from "./document.js";
import { CutsceneSchemaRegistry } from "./schemaRegistry.js";
import { parseCutsceneTime } from "./time.js";
import type { CutsceneNodeSelector, CutsceneOperation, NativeNodeSpec } from "./types.js";

function guid(): string {
  return BigInt(`0x${randomBytes(8).toString("hex")}`).toString(10);
}

function stableSpec(spec: NativeNodeSpec): NativeNodeSpec {
  const needsGuid = /^CCutscene(?:Node|Element)/.test(spec.nativeType);
  return {
    ...spec,
    attrs: { ...(needsGuid && spec.attrs?.guid === undefined ? { guid: guid() } : {}), ...(spec.attrs ?? {}) },
    children: spec.children?.map(stableSpec),
  };
}

function resolveAlias(selector: CutsceneNodeSelector | string, aliases: Record<string, string>): CutsceneNodeSelector | string {
  if (typeof selector === "string" && selector.startsWith("@")) {
    const found = aliases[selector.slice(1)];
    if (!found) throw new Error(`Unknown transaction alias '${selector}'`);
    return found;
  }
  return selector;
}

function childByTag(doc: CutsceneDocument, parent: XmlNode, tag: string): XmlNode {
  const child = parent.childIds.map((id) => doc.nodes[id]).find((candidate) => candidate.tag === tag);
  if (!child) throw new Error(`Child '${tag}' was not found under ${parent.tag}`);
  return child;
}

function propertyTarget(doc: CutsceneDocument, object: CutsceneNodeSelector | string, path: string): { node: XmlNode; attribute: string } {
  const parts = path.split("/").filter(Boolean);
  const attr = parts.pop();
  if (!attr?.startsWith("@") || attr.length === 1) throw new Error(`Property path '${path}' must end with /@attribute or be @attribute`);
  let node = doc.resolve(object);
  for (const part of parts) node = childByTag(doc, node, part);
  return { node, attribute: attr.slice(1) };
}

function nativeTime(value: string): string {
  const parsed = parseCutsceneTime(value);
  if (parsed.nativeValue !== undefined) return parsed.nativeValue;
  throw new Error(`Cannot convert '${value}' to native Cutscene ticks until discovery determines this Editor build's time base. Pass an exact native integer value.`);
}

function nativeTimeInput(value: string | number): string {
  if (typeof value === "number") {
    if (!Number.isInteger(value) || value < 0) throw new Error(`Native Cutscene time '${value}' must be a non-negative integer tick value`);
    return String(value);
  }
  return nativeTime(value);
}

function setKnownProperties(
  doc: CutsceneDocument,
  schema: CutsceneSchemaRegistry,
  selector: CutsceneNodeSelector | string,
  values: Record<string, string | number | boolean>,
): void {
  const node = doc.resolve(selector);
  for (const [name, value] of Object.entries(values)) {
    if (!schema.getProperty(node.tag, name)) throw new Error(`Unknown native property '${node.tag}.${name}'; inspect cutscene.schema.inspect first`);
    doc.setAttribute({ nodeId: node.id }, name, nativeTypedScalar(schema, node.tag, name, value));
  }
}

function nativeTypedScalar(
  schema: CutsceneSchemaRegistry,
  nativeType: string,
  name: string,
  value: string | number | boolean,
): string | number | boolean {
  const definition = schema.getProperty(nativeType, name);
  if (typeof value === "number" && definition && ["Decimal", "Fixed", "Angle"].includes(definition.valueType)) {
    if (!Number.isFinite(value)) throw new Error(`${nativeType}.${name} must be finite`);
    return value.toFixed(6);
  }
  return value;
}

function locateCategory(doc: CutsceneDocument, schema: CutsceneSchemaRegistry, category: string): XmlNode | undefined {
  return doc.nodes.find((node) => schema.category(node.tag) === category);
}

function nativeVector(value: string | [number, number, number]): string {
  if (typeof value === "string") return value;
  if (value.some((entry) => !Number.isFinite(entry))) throw new Error("Cutscene vector components must be finite numbers");
  return value.map((entry) => entry.toFixed(6)).join(",");
}

export function applyCutsceneOperations(
  doc: CutsceneDocument,
  schema: CutsceneSchemaRegistry,
  operations: CutsceneOperation[],
  bindings?: ReadonlyMap<CutsceneOperation, ModelBinding>,
  bake?:Bake,
): { aliases: Record<string, string>; applied: Array<{ index: number; op: string; target?: string; alias?: string }> } {
  const aliases: Record<string, string> = {};
  const applied: Array<{ index: number; op: string; target?: string; alias?: string }> = [];
  operations.forEach((operation, index) => {
    const edit = {doc, schema, operation, aliases, binding: bindings?.get(operation)};
    const target = (
      editEffects(edit,bake) ??
      editTimeline(edit) ??
      editObjectProperties(edit) ??
      editActors(edit) ??
      editAnimation(edit) ??
      editLighting(edit) ??
      editCamera(edit)
    )?.target;
    const alias = "as" in operation ? operation.as : undefined;
    if (alias) {
      if (!target) throw new Error(`Operation ${operation.op} cannot assign alias '${alias}' without creating a target`);
      aliases[alias] = target;
    }
    applied.push({ index, op: operation.op, target, alias });
  });
  return { aliases, applied };
}

interface SceneEdit {
  binding?: ModelBinding;
  doc: CutsceneDocument;
  schema: CutsceneSchemaRegistry;
  operation: CutsceneOperation;
  aliases: Record<string,string>;
}

function editTimeline({doc,operation,aliases}:SceneEdit) {
    let target: string | undefined;
    switch (operation.op) {
      case 'speech.add': {
        const object=doc.resolve(resolveAlias(operation.object,aliases));if(object.tag!=='CCutsceneNodeActor'||!object.attrs.guid)throw new Error('Speech requires an Actor GUID');if(!operation.soundLink&&!operation.facialAnim)throw new Error('Speech requires a sound or facial animation');const existing=object.childIds.map(id=>doc.nodes[id]).find(n=>n.tag==='CCutsceneNodeConversation'),track=existing?.attrs.guid?'guid:'+existing.attrs.guid:doc.addNode({guid:object.attrs.guid},stableSpec({nativeType:'CCutsceneNodeConversation',attrs:{name:'Conversation'}}));const attrs:Record<string,string|number|boolean>={start:nativeTimeInput(operation.start??0),...(operation.duration===undefined?{lockedToEnd:true}:{duration:nativeTimeInput(operation.duration)})};if(operation.soundLink)attrs.soundLink=operation.soundLink;
        if (operation.conversationLink && operation.conversationLine) {
          attrs.conversationLink = operation.conversationLink;
          attrs.conversationLine = operation.conversationLine;
        }
        if (operation.facialAnim) attrs.facialAnim = operation.facialAnim;
        if (operation.facialGroup) attrs.facialGroup = operation.facialGroup;
        if (operation.filter) attrs.filter = operation.filter;
        target = doc.addNode(track, stableSpec({ nativeType: "CCutsceneElementConversation", attrs }));
        break;
      }
      case 'sound.add': {
        const attrs = {
          name: operation.name,
          soundLink: operation.soundLink,
          soundIndex: String(operation.variation ?? 0),
          ...(operation.assetDuration === undefined ? {} : { assetDuration: operation.assetDuration }),
          startOffset: nativeTimeInput(operation.offset ?? 0),
          volumeScale: (operation.volume ?? 1).toFixed(6),
          pitch: (operation.pitch ?? 1).toFixed(6),
          mode: operation.mode ?? 0,
          position: nativeVector(operation.position ?? [0, 0, 0]),
        };
        const clip = {
          start: nativeTimeInput(operation.start ?? 0),
          ...(operation.duration === undefined ? { lockedToEnd: true } : { duration: nativeTimeInput(operation.duration) }),
        };
        const parent = operation.parent ? resolveAlias(operation.parent, aliases) : undefined;
        target = doc.addNode(parent, stableSpec({
          nativeType: "CCutsceneNodeSound", attrs,
          children: [{ nativeType: "CCutsceneElementObject", attrs: clip }],
        }));
        break;
      }
      case "path.add": {
        const parent=operation.parent?resolveAlias(operation.parent,aliases):doc.addNode(undefined,stableSpec({nativeType:'CCutsceneNodeFolder',attrs:{name:'Movement Paths'}}));
        target=doc.addNode(parent,stableSpec({nativeType:'CCutsceneNodePath',attrs:{name:operation.name},children:operation.points.map((point,i)=>({nativeType:'CCutsceneNodePathMarker',attrs:{name:'Point '+(i+1),position:nativeVector(point),sortIndex:i}}))}));break;
      }
      case "followPath.add": {
        const object=doc.resolve(resolveAlias(operation.object,aliases)),pathNode=doc.resolve(resolveAlias(operation.path,aliases));if(!object.attrs.guid||!pathNode.attrs.guid||pathNode.tag!=='CCutsceneNodePath')throw new Error('Follow Path requires native object/path GUIDs');
        const track=doc.addNode({guid:object.attrs.guid},stableSpec({nativeType:'CCutsceneNodeFollowPath',attrs:{name:'Movement'}}));
        if(operation.objectSpeed!==undefined){doc.setAttribute({guid:object.attrs.guid},'movespeed',operation.objectSpeed.toFixed(6));doc.setAttribute({guid:object.attrs.guid},'useAnimMovespeed',false);}
        const attrs:Record<string,string|number|boolean>={pathGuid:pathNode.attrs.guid,start:nativeTimeInput(operation.start??0),alwaysPointUp:operation.alwaysPointUp??true,...(operation.duration===undefined?{lockedToEnd:true}:{duration:nativeTimeInput(operation.duration)}),...(operation.lockedToEnd===undefined?{}:{lockedToEnd:operation.lockedToEnd})};for(const [i,c]of ['X','Y','Z'].entries())attrs['pathRotationOffset'+c]=(operation.rotation??[0,0,0])[i].toFixed(6);target=doc.addNode(track,stableSpec({nativeType:'CCutsceneElementFollowPath',attrs}));break;
      }
      case "attachment.add":
      case "lookAt.add": {
        const object=doc.resolve(resolveAlias(operation.object,aliases)),host=doc.resolve(resolveAlias(operation.target,aliases));
        if(!object.attrs.guid||!host.attrs.guid)throw new Error("Constraint requires native GUIDs");
        if(operation.op==="attachment.add"&&object.attrs.guid===host.attrs.guid)throw new Error("Self attachment is invalid");
        const nodeType=operation.op==="attachment.add"?"CCutsceneNodeAttachment":"CCutsceneNodeLookAt",elementType=operation.op==="attachment.add"?"CCutsceneElementAttachment":"CCutsceneElementLookAt";
        const existing=object.childIds.map(id=>doc.nodes[id]).find(n=>n.tag===nodeType),track=existing?.attrs.guid?`guid:${existing.attrs.guid}`:doc.addNode({guid:object.attrs.guid},stableSpec({nativeType:nodeType,attrs:{name:operation.op==="attachment.add"?"Attachments":"Look At"}}));
        const attrs:Record<string,string|number|boolean>={start:nativeTimeInput(operation.start??0),...(operation.duration===undefined?{lockedToEnd:true}:{duration:nativeTimeInput(operation.duration)}),...(operation.lockedToEnd===undefined?{}:{lockedToEnd:operation.lockedToEnd})};
        if(operation.op==="attachment.add"){Object.assign(attrs,{attachGuid:host.attrs.guid,attachName:operation.point,inheritScale:operation.inheritScale??true,inheritVisibility:operation.inheritVisibility??true});for(const [i,c]of ['X','Y','Z'].entries()){attrs['offset'+c]=(operation.offset??[0,0,0])[i].toFixed(6);attrs['rotation'+c]=(operation.rotation??[0,0,0])[i].toFixed(6);}}
        else Object.assign(attrs,{lookAtGUID:host.attrs.guid,lookAtAttachId:operation.point??'Head',lookAtType:operation.type??'FastHeadOnly',ignoreEyes:operation.ignoreEyes??false});
        target=doc.addNode(track,stableSpec({nativeType:elementType,attrs}));break;
      }
      case "object.filter":
        doc.setAttribute(resolveAlias(operation.object,aliases),'filter',operation.filter);break;
      case "activeShot.set": {
        const object=doc.resolve(resolveAlias(operation.object,aliases));if(!object.attrs.guid)throw new Error("Active Shot requires native GUID");
        for(const n of object.childIds.map(id=>doc.nodes[id]).filter(n=>n.tag==='CCutsceneNodeActiveShot').sort((a,b)=>b.id-a.id))doc.removeNode({nodeId:n.id});
        for(const shot of operation.shots){const camera=doc.resolve(resolveAlias(shot.camera,aliases));if(!camera.attrs.guid)throw new Error("Shot camera requires native GUID");target=doc.addNode({guid:object.attrs.guid},stableSpec({nativeType:'CCutsceneNodeActiveShot',attrs:{cameraGUID:camera.attrs.guid,cameraIndex:shot.index??0}}));}break;
      }
      default: return undefined;
    }
    return {target};
}

function editObjectProperties({doc,schema,operation,aliases}:SceneEdit) {
    let target: string | undefined;
    switch (operation.op) {
      case "object.add":
        target = doc.addNode(operation.parent ? resolveAlias(operation.parent, aliases) : undefined, stableSpec(operation.object));
        break;
      case "object.remove":
        doc.removeNode(resolveAlias(operation.object, aliases));
        break;
      case "object.rename":
        doc.setAttribute(resolveAlias(operation.object, aliases), "name", operation.name);
        target = typeof operation.object === "string" ? operation.object : undefined;
        break;
      case "object.clone":
        target = doc.cloneNode(resolveAlias(operation.object, aliases), operation.parent ? resolveAlias(operation.parent, aliases) : undefined, operation.name);
        break;
      case "property.set": {
        const object = resolveAlias(operation.object, aliases);
        const { node, attribute } = propertyTarget(doc, object, operation.path);
        const definition = schema.getProperty(node.tag, attribute);
        if (!definition && !operation.allowUnknown) throw new Error(`Unknown native property '${node.tag}.${attribute}'. Set allowUnknown=true to use the lossless escape hatch.`);
        doc.setAttribute({ nodeId: node.id }, attribute, operation.value);
        target = doc.resolve(object).attrs.guid ? `guid:${doc.resolve(object).attrs.guid}` : undefined;
        break;
      }
      case "property.reset": {
        const { node, attribute } = propertyTarget(doc, resolveAlias(operation.object, aliases), operation.path);
        doc.removeAttribute({ nodeId: node.id }, attribute);
        break;
      }
      case "timeline.add":
        target = doc.addNode(resolveAlias(operation.parent, aliases), stableSpec(operation.node));
        break;
      case "timeline.remove":
        doc.removeNode(resolveAlias(operation.node, aliases));
        break;
      case "keyframe.add":
        target = doc.addNode(resolveAlias(operation.track, aliases), stableSpec(operation.keyframe));
        break;
      case "keyframe.update": {
        const keyframe = resolveAlias(operation.keyframe, aliases);
        for (const [name, value] of Object.entries(operation.values)) doc.setAttribute(keyframe, name, value);
        break;
      }
      case "keyframe.remove":
        doc.removeNode(resolveAlias(operation.keyframe, aliases));
        break;
      default: return undefined;
    }
    return {target};
}

function editActors({doc,schema,operation,aliases,binding}:SceneEdit) {
    let target: string | undefined;
    switch (operation.op) {
      case "bookmark.add": {
        let track = doc.nodes.find(node => node.tag === "CCutsceneNodeBookmark");
        if (!track) {
          const directors = doc.nodes.filter(node => node.tag === "CCutsceneNodeDirector");
          const directorSchema = schema.getNode("CCutsceneNodeDirector");
          const trackSchema = schema.getNode("CCutsceneNodeBookmark");
          if (directors.length !== 1 || !directorSchema?.childTypes.includes("CCutsceneNodeBookmark") ||
              !trackSchema?.childTypes.includes("CCutsceneElementBookmark"))
            throw Error("A native bookmark track or a unique schema-confirmed Director is required");
          const director = directors[0];
          const sortIndex = director.childIds.reduce((next, id) =>
            Math.max(next, (Number.parseInt(doc.nodes[id].attrs.sortIndex ?? "0", 10) || 0) + 1), 0);
          const added = doc.addNode({ nodeId: director.id }, stableSpec({
            nativeType: "CCutsceneNodeBookmark", attrs: { name: "Bookmarks", sortIndex },
          }));
          track = doc.resolve(added);
        }
        const attrs: Record<string, string> = { guid: guid(), bookmarkName: operation.name };
        if (operation.time !== undefined) attrs.start = nativeTime(operation.time);
        if (operation.jumpToBookmarkWhenHit) attrs.jumpToBookmarkWhenHit = operation.jumpToBookmarkWhenHit;
        target = doc.addNode({ nodeId: track.id }, { nativeType: "CCutsceneElementBookmark", attrs });
        break;
      }
      case "bookmark.remove":
        doc.removeNode(resolveAlias(operation.bookmark, aliases));
        break;
      case "filter.add":
        target = doc.addNode(operation.parent ? resolveAlias(operation.parent, aliases) : undefined, stableSpec(operation.filter));
        break;
      case "filter.remove":
        doc.removeNode(resolveAlias(operation.filter, aliases));
        break;
      case "actor.add": {
        const modelLink = operation.modelLink ?? operation.asset?.id;
        if(operation.blendToTerrain!==undefined){
          if(!Number.isFinite(operation.blendToTerrain)||operation.blendToTerrain<0||operation.blendToTerrain>1)
            throw new Error("CUTSCENE_TERRAIN_BLEND_RANGE");
          if(operation.properties && Object.hasOwn(operation.properties,"blendToTerrain"))
            throw new Error("CUTSCENE_TERRAIN_BLEND_CONFLICT");
        }
        if (operation.localModel && !binding) throw new Error("CUTSCENE_LOCAL_MODEL_REQUIRES_WORKSPACE");
        const modelPath = binding && modelLink ? undefined : binding?.path.replaceAll("/", "\\") ?? operation.modelPath ?? operation.asset?.path;
        if (!modelLink && !modelPath) throw new Error("actor.add requires modelLink, modelPath, or asset.id/path from cutscene.assets.search");
        if (modelLink && modelPath) throw new Error("actor.add received both a catalog modelLink and a raw modelPath; choose the cutsceneUse returned by the asset index");
        const attrs: Record<string, string | number | boolean> = {
          ...(operation.properties ?? {}),
          ...(operation.blendToTerrain===undefined?{}:{blendToTerrain:operation.blendToTerrain}),
          name: operation.name ?? modelLink ?? modelPath ?? "Actor",
          ...(modelLink ? { modelLink } : { modelPath: modelPath! }),
          ...(binding ? { hitTest: binding.role === "subject", locked: binding.role !== "subject" } : {}),
          ...(operation.position === undefined ? {} : { position: nativeVector(operation.position) }),
          ...(operation.rotation === undefined ? {} : { rotation: nativeVector(operation.rotation) }),
          ...(operation.scale === undefined ? {} : { scale: nativeVector(operation.scale) }),
        };
        for (const name of Object.keys(attrs)) {
          if (!schema.getProperty("CCutsceneNodeActor", name)) throw new Error(`Unknown CCutsceneNodeActor property '${name}'; inspect cutscene.schema.inspect first`);
          attrs[name] = nativeTypedScalar(schema, "CCutsceneNodeActor", name, attrs[name]);
        }
        const children = operation.duration === undefined ? undefined : [{
          nativeType: "CCutsceneElementObject",
          attrs: { duration: nativeTimeInput(operation.duration), ...(operation.lockedToEnd === undefined ? {} : { lockedToEnd: operation.lockedToEnd }) },
        }];
        const nodes: NativeNodeSpec[] = children ?? [];
        if (binding?.sequence) nodes.push(clipLayer(binding, operation.duration === undefined ? undefined : nativeTimeInput(operation.duration)));
        target = doc.addNode(operation.parent ? resolveAlias(operation.parent, aliases) : undefined, stableSpec({ nativeType: "CCutsceneNodeActor", attrs, children: nodes }));
        break;
      }
      case "actor.face": {
        if (!operation.actors.length) throw new Error("actor.face requires at least one actor");
        const [targetX, targetY] = operation.target;
        for (const selector of operation.actors) {
          const actor = doc.resolve(resolveAlias(selector, aliases));
          if (actor.tag !== "CCutsceneNodeActor") throw new Error(`${actor.tag} is not CCutsceneNodeActor`);
          const position = actor.attrs.position?.split(",").map(Number);
          if (!position || position.length !== 3 || position.some((value) => !Number.isFinite(value))) throw new Error(`Actor '${actor.attrs.name ?? actor.attrs.guid}' has no valid native position`);
          const priorRotation = actor.attrs.rotation?.split(",").map(Number) ?? [0, 0, 0];
          if (priorRotation.length !== 3 || priorRotation.some((value) => !Number.isFinite(value))) throw new Error(`Actor '${actor.attrs.name ?? actor.attrs.guid}' has no valid native rotation`);
          const yaw = ((Math.atan2(targetY - position[1], targetX - position[0]) * 180 / Math.PI + (operation.axisOffsetDegrees ?? 0)) % 360 + 360) % 360;
          doc.setAttribute({ nodeId: actor.id }, "rotation", nativeVector([priorRotation[0], priorRotation[1], yaw]));
        }
        break;
      }
      case "text.add": {
        const nativeType = "CCutsceneNodeText";
        if (!schema.getNode(nativeType)) throw new Error(`${nativeType} is unavailable in the discovered Editor schema`);
        const attrs: Record<string, string | number | boolean> = {
          name: operation.name,
          text: operation.text,
          ...(operation.position === undefined ? {} : { position: nativeVector(operation.position) }),
          ...(operation.enabled === undefined ? {} : { enabled: operation.enabled }),
          ...(operation.sortIndex === undefined ? {} : { sortIndex: operation.sortIndex }),
        };
        for (const name of Object.keys(attrs)) if (!schema.getProperty(nativeType, name)) throw new Error(`Unknown ${nativeType} property '${name}'`);
        const children = operation.duration === undefined ? undefined : [{
          nativeType: "CCutsceneElementObject",
          attrs: { duration: nativeTimeInput(operation.duration), ...(operation.lockedToEnd === undefined ? {} : { lockedToEnd: operation.lockedToEnd }) },
        }];
        target = doc.addNode(operation.parent ? resolveAlias(operation.parent, aliases) : undefined, stableSpec({ nativeType, attrs, children }));
        break;
      }
      default: return undefined;
    }
    return {target};
}

function editAnimation({doc,schema,operation,aliases}:SceneEdit) {
    let target: string | undefined;
    switch (operation.op) {
      case "text.animate": {
        const object = resolveAlias(operation.object, aliases);
        const node = doc.resolve(object);
        if (node.tag !== "CCutsceneNodeText") throw new Error(`text.animate requires CCutsceneNodeText, received ${node.tag}`);
        const attrs: Record<string, string | number | boolean> = {
          name: "Property - Text",
          propertyName: "text",
          ...(operation.enabled === undefined ? {} : { enabled: operation.enabled }),
          ...(operation.sortIndex === undefined ? {} : { sortIndex: operation.sortIndex }),
        };
        const children = operation.keyframes.map((keyframe) => ({
          nativeType: "CCutsceneElementPropertyValue",
          attrs: { ...(keyframe.start === undefined ? {} : { start: nativeTimeInput(keyframe.start) }), value: keyframe.value },
        }));
        target = doc.addNode({ nodeId: node.id }, stableSpec({ nativeType: "CCutsceneNodePropertyValue", attrs, children }));
        break;
      }
      case "animation.layer.add": {
        const object = resolveAlias(operation.object, aliases);
        const attrs: Record<string, string | number | boolean> = {
          name: operation.name ?? "Animation Layer",
          ...(operation.enabled === undefined ? {} : { enabled: operation.enabled }),
          ...(operation.filter === undefined ? {} : { filter: operation.filter }),
          ...(operation.sortIndex === undefined ? {} : { sortIndex: operation.sortIndex }),
        };
        const owner = doc.resolve(object);
        const emptyDefault = owner.childIds.map(id => doc.nodes[id]).find(child =>
          child.tag === "CCutsceneNodeAnimLayer" && child.attrs.name === "Animation Layer" &&
          child.childIds.length === 0 && Object.keys(child.attrs).every(key => ["guid", "name", "enabled"].includes(key)));
        if (emptyDefault) {
          target = `guid:${emptyDefault.attrs.guid}`;
          for (const [name, value] of Object.entries(attrs)) doc.setAttribute(target, name, value);
        } else {
          target = doc.addNode(object, stableSpec({ nativeType: "CCutsceneNodeAnimLayer", attrs }));
        }
        break;
      }
      case "animation.add": {
        const attrs: Record<string, string | number | boolean> = {
          ...(operation.properties ?? {}),
          anim: operation.anim,
          ...(operation.animId === undefined ? {} : { animId: operation.animId }),
          ...(operation.start === undefined ? {} : { start: nativeTimeInput(operation.start) }),
          ...(operation.duration === undefined ? {} : { duration: nativeTimeInput(operation.duration) }),
          ...(operation.originalDuration === undefined ? {} : { originalDuration: nativeTimeInput(operation.originalDuration) }),
          ...(operation.priority === undefined ? {} : { priority: operation.priority }),
          ...(operation.looping === undefined ? {} : { looping: operation.looping }),
          ...(operation.blendTime === undefined ? {} : { blendTime: nativeTimeInput(operation.blendTime) }),
          ...(operation.blendOutTime === undefined ? {} : { blendOutTime: nativeTimeInput(operation.blendOutTime) }),
          ...(operation.startOffset === undefined ? {} : { startOffset: nativeTimeInput(operation.startOffset) }),
          ...(operation.timeScale === undefined ? {} : { timeScale: operation.timeScale }),
          ...(operation.weight === undefined ? {} : { weight: operation.weight }),
          ...(operation.rightAligned === undefined ? {} : { rightAligned: operation.rightAligned }),
          ...(operation.lockedToEnd === undefined ? {} : { lockedToEnd: operation.lockedToEnd }),
          ...(operation.playOnce === undefined ? {} : { playOnce: operation.playOnce }),
          ...(operation.playForever === undefined ? {} : { playForever: operation.playForever }),
          ...(operation.fullMatchLegacy === undefined ? {} : { fullMatchLegacy: operation.fullMatchLegacy }),
          ...(operation.movespeed === undefined ? {} : { movespeed: operation.movespeed }),
          ...(operation.originalMoveSpeed === undefined ? {} : { originalMoveSpeed: operation.originalMoveSpeed }),
        };
        for (const name of Object.keys(attrs)) {
          if (!schema.getProperty("CCutsceneElementAnim", name)) throw new Error(`Unknown CCutsceneElementAnim property '${name}'; inspect cutscene.schema.inspect before using properties`);
          attrs[name] = nativeTypedScalar(schema, "CCutsceneElementAnim", name, attrs[name]);
        }
        target = doc.addNode(resolveAlias(operation.layer, aliases), stableSpec({ nativeType: "CCutsceneElementAnim", attrs }));
        break;
      }
      case "animation.update":
        setKnownProperties(doc, schema, resolveAlias(operation.animation, aliases), operation.values);
        break;
      case "animation.remove":
        doc.removeNode(resolveAlias(operation.animation, aliases));
        break;
      case "property.animate": {
        const object = resolveAlias(operation.object, aliases);
        const parent = doc.resolve(object);
        if (!schema.getProperty(parent.tag, operation.property) && !schema.isObservedTrackProperty(operation.property) && !operation.allowUnknown) {
          throw new Error(`Property track '${parent.tag}.${operation.property}' was not observed. Set allowUnknown=true only with native evidence.`);
        }
        const trackAttrs: Record<string, string | number | boolean> = {
          name: operation.name ?? `Property - ${operation.property}`,
          propertyName: operation.property,
          ...(operation.enabled === undefined ? {} : { enabled: operation.enabled }),
          ...(operation.filter === undefined ? {} : { filter: operation.filter }),
          ...(operation.sortIndex === undefined ? {} : { sortIndex: operation.sortIndex }),
        };
        const children: NativeNodeSpec[] = operation.keyframes.map((keyframe) => ({
          nativeType: "CCutsceneElementPropertyCurve",
          attrs: {
            ...(keyframe.start === undefined ? {} : { start: nativeTimeInput(keyframe.start) }),
            value: keyframe.value,
            time: nativeTimeInput(keyframe.time ?? keyframe.start ?? 0),
            ...(keyframe.curveInValue === undefined ? {} : { curveInValue: keyframe.curveInValue }),
            ...(keyframe.curveOutValue === undefined ? {} : { curveOutValue: keyframe.curveOutValue }),
            ...(keyframe.curveInType === undefined ? {} : { curveInType: keyframe.curveInType }),
            ...(keyframe.curveOutType === undefined ? {} : { curveOutType: keyframe.curveOutType }),
          },
        }));
        target = doc.addNode({ nodeId: parent.id }, stableSpec({ nativeType: "CCutsceneNodePropertyValue", attrs: trackAttrs, children }));
        break;
      }
      default: return undefined;
    }
    return {target};
}

function editLighting({doc,schema,operation,aliases}:SceneEdit) {
    let target: string | undefined;
    switch (operation.op) {
      case "light.add": {
        const nativeType = operation.nativeType ?? "CCutsceneNodeLight";
        const point=localProperties(operation);
        const attrs: Record<string, string | number | boolean> = { name: operation.name, ...operation.properties, ...point };
        for (const name of Object.keys(attrs)) {
          if (!schema.getProperty(nativeType, name)) throw new Error(`Unknown ${nativeType} property '${name}'; inspect cutscene.schema.inspect first`);
          attrs[name] = nativeTypedScalar(schema, nativeType, name, attrs[name]);
        }
        const children = operation.duration === undefined ? undefined : [{
          nativeType: "CCutsceneElementObject",
          attrs: {
            duration: nativeTimeInput(operation.duration),
            ...(operation.lockedToEnd === undefined ? {} : { lockedToEnd: operation.lockedToEnd }),
          },
        }];
        target = doc.addNode(operation.parent ? resolveAlias(operation.parent, aliases) : undefined, stableSpec({ nativeType, attrs, children }));
        break;
      }
      case "light.update": {
        const light = resolveAlias(operation.light, aliases);
        const node = doc.resolve(light);
        if (!/^(?:CCutsceneNodeLight|CCutsceneNodeEnvironmentLight)$/.test(node.tag)) throw new Error(`${node.tag} is not a discovered editable light type`);
        const point=localProperties({...operation,nativeType:node.tag});
        if(!point&&!operation.properties)throw Error("CUTSCENE_LIGHT_UPDATE_EMPTY");
        setKnownProperties(doc,schema,light,{...operation.properties,...point});
        break;
      }
      case "light.remove":
        doc.removeNode(resolveAlias(operation.light, aliases));
        break;
      case "light.activate": {
        let track = locateCategory(doc, schema, "director-light-track");
        if(!track){const director=doc.nodes.find(n=>n.tag==='CCutsceneNodeDirector');if(!director)throw new Error('Active Light requires Director');track=doc.resolve(doc.addNode({nodeId:director.id},stableSpec({nativeType:'CCutsceneNodeActiveLight',attrs:{name:'Environment Lights'}})));}
        const light = operation.light ? doc.resolve(resolveAlias(operation.light, aliases)) : undefined;
        if (light && light.tag !== "CCutsceneNodeEnvironmentLight") throw new Error(`${light.tag} is not an EnvironmentLight; Director Active Light controls scene lighting presets`);
        if (light && !light.attrs.guid) throw new Error("Cutscene light has no native guid");
        const attrs: Record<string, string | number> = {
          lightGUID: light?.attrs.guid ?? "0",
          ...(operation.lightID === undefined ? {} : { lightID: operation.lightID }),
          ...(operation.lightIndex === undefined ? {} : { lightIndex: operation.lightIndex }),
          ...(operation.blendTime === undefined ? {} : { blendTime: nativeTimeInput(operation.blendTime) }),
          ...(operation.start === undefined ? {} : { start: nativeTimeInput(operation.start) }),
        };
        if (!light && !operation.lightID) throw new Error("light.activate requires either a Cutscene light object or a lighting catalog lightID");
        target = doc.addNode({ nodeId: track.id }, stableSpec({ nativeType: "CCutsceneElementActiveLight", attrs }));
        break;
      }
      case "fog.upsert": {
        const nativeType = "CCutsceneNodeFog";
        if (!schema.getNode(nativeType)) throw new Error(`${nativeType} is unavailable in the discovered Editor schema`);
        let fog: XmlNode | undefined;
        if (operation.fog) fog = doc.resolve(resolveAlias(operation.fog, aliases));
        else {
          const candidates = doc.nodes.filter((node) => node.tag === nativeType);
          if (candidates.length > 1) throw new Error("fog.upsert found multiple fog nodes; provide fog selector");
          fog = candidates[0];
        }
        const properties: Record<string, string | number | boolean> = {
          ...(operation.name === undefined ? {} : { name: operation.name }),
          fogColor: nativeVector(operation.color),
          ...(operation.falloff === undefined ? {} : { fogFalloff: operation.falloff }),
          ...(operation.density === undefined ? {} : { fogDensity: operation.density }),
          ...(operation.startHeight === undefined ? {} : { fogStartHeight: operation.startHeight }),
        };
        for (const name of Object.keys(properties)) {
          if (!schema.getProperty(nativeType, name)) throw new Error(`Unknown ${nativeType} property '${name}'; inspect cutscene.schema.inspect first`);
          properties[name] = nativeTypedScalar(schema, nativeType, name, properties[name]);
        }
        if (fog) {
          if (fog.tag !== nativeType) throw new Error(`${fog.tag} is not ${nativeType}`);
          for (const [name, value] of Object.entries(properties)) doc.setAttribute({ nodeId: fog.id }, name, value);
          target = fog.attrs.guid ? `guid:${fog.attrs.guid}` : undefined;
          if (operation.duration !== undefined) {
            const block = fog.childIds.map((id) => doc.nodes[id]).find((node) => node.tag === "CCutsceneElementObject");
            if (!block) {
              doc.addNode({ nodeId: fog.id }, stableSpec({ nativeType: "CCutsceneElementObject", attrs: { duration: nativeTimeInput(operation.duration), ...(operation.lockedToEnd === undefined ? {} : { lockedToEnd: operation.lockedToEnd }) } }));
            } else {
              doc.setAttribute({ nodeId: block.id }, "duration", nativeTimeInput(operation.duration));
              if (operation.lockedToEnd !== undefined) doc.setAttribute({ nodeId: block.id }, "lockedToEnd", operation.lockedToEnd);
            }
          }
        } else {
          const children = operation.duration === undefined ? undefined : [{ nativeType: "CCutsceneElementObject", attrs: { duration: nativeTimeInput(operation.duration), ...(operation.lockedToEnd === undefined ? {} : { lockedToEnd: operation.lockedToEnd }) } }];
          target = doc.addNode(undefined, stableSpec({ nativeType, attrs: properties, children }));
        }
        break;
      }
      default: return undefined;
    }
    return {target};
}

function editCamera({doc,schema,operation,aliases}:SceneEdit) {
    let target: string | undefined;
    switch (operation.op) {
      case "camera.focus": {
        const camera = resolveAlias(operation.camera, aliases);
        const properties = planFocus(doc, camera, operation);
        const context = {doc, schema, aliases};
        editCamera({...context, operation: {op: "camera.pose", camera: operation.camera, properties}});
        if (operation.keys.length > 1) {
          const keyframes = operation.keys.map(({time, distance}) => ({time, value: distance}));
          editAnimation({...context, operation: {op: "property.animate", object: operation.camera, property: "focalDepth", keyframes}});
        }
        break;
      }
      case "camera.create": {
        const discovered = operation.nativeType
          ? schema.getNode(operation.nativeType)
          : schema.data.nodes.find((entry) => entry.category === "camera" && entry.coverage === "SUPPORTED");
        if (!discovered) throw new Error("camera.create is unavailable until discovery observes the native Camera node type for this Editor build. Supply a schema-confirmed nativeType or use object.add.");
        const properties = operation.properties ?? {};
        const cameraAttrs: Record<string, string | number | boolean> = { name: operation.id };
        for (const [name, value] of Object.entries(properties)) {
          if (!schema.getProperty(discovered.nativeType, name)) throw new Error(`Unknown camera property '${name}' for ${discovered.nativeType}; inspect cutscene.schema.inspect first`);
          cameraAttrs[name] = nativeTypedScalar(schema, discovered.nativeType, name, value);
        }
        const children = operation.duration === undefined ? undefined : [{
          nativeType: "CCutsceneElementObject",
          attrs: { duration: nativeTimeInput(operation.duration), ...(operation.lockedToEnd === undefined ? {} : { lockedToEnd: operation.lockedToEnd }) },
        }];
        if (operation.start !== undefined && !children) throw new Error("CUTSCENE_CAMERA_START_REQUIRES_DURATION");
        if (operation.start !== undefined && children) Object.assign(children[0].attrs, { start: nativeTimeInput(operation.start) });
        target = doc.addNode(undefined, stableSpec({ nativeType: discovered.nativeType, attrs: cameraAttrs, children }));
        break;
      }
      case "camera.pose": {
        const camera = resolveAlias(operation.camera, aliases);
        const node = doc.resolve(camera);
        if (schema.category(node.tag) !== "camera") throw new Error(`${node.tag} is not a discovered Camera node`);
        for (const [name, value] of Object.entries(operation.properties)) {
          if (!schema.getProperty(node.tag, name)) throw new Error(`Unknown camera property '${name}' for ${node.tag}; inspect cutscene.schema.inspect first`);
          doc.setAttribute(camera, name, nativeTypedScalar(schema, node.tag, name, value));
        }
        break;
      }
      case "shot.add": {
        const track = locateCategory(doc, schema, "director-camera-track");
        if (!track) throw new Error("No Director active-camera track exists");
        const camera = doc.resolve(resolveAlias(operation.camera, aliases));
        if (!camera.attrs.guid) throw new Error("Camera target has no native guid");
        const shotType = "CCutsceneElementActiveCamera";
        if (!schema.getProperty(shotType, "start") && operation.start !== "0" && operation.start !== "0s") {
          throw new Error("The native start-time field for Director shots has not been confirmed by discovery for this schema. Use timeline.add with observed native attributes.");
        }
        const attrs: Record<string, string | number> = { guid: guid(), cameraIndex: 0, objectGuid: camera.attrs.guid };
        if (operation.start !== "0" && operation.start !== "0s") attrs.start = nativeTime(operation.start);
        if (operation.end !== undefined) {
          if (!schema.getProperty(shotType, "end")) throw new Error("The native end-time field for Director shots has not been confirmed; use the next shot/block representation observed by discovery.");
          attrs.end = nativeTime(operation.end);
        }
        target = doc.addNode({ nodeId: track.id }, { nativeType: shotType, attrs, children: operation.transition ? [operation.transition] : undefined });
        break;
      }
      case "raw.patch":
        doc.rawPatch(operation.start, operation.end, operation.text);
        break;
      default: return undefined;
    }
    return {target};
}

function editEffects(edit:SceneEdit,bake?:Bake) {
 const {operation:op,doc,aliases}=edit;
 const requireNode=(ref:CutsceneNodeSelector|string,type:string)=>{
   const n=doc.resolve(resolveAlias(ref,aliases));
   if(n.tag!=='CCutsceneNode'+type||!n.attrs.guid)throw Error('CUTSCENE_EXPECTED_'+type.toUpperCase());
   return n;
 };
 const children=(node:XmlNode)=>node.childIds.map(id=>doc.nodes[id]);
 switch(op.op){
  case 'sound.update':case 'speech.update':case 'attachment.update':case 'lookAt.update':
    return editBinding(doc,op,r=>resolveAlias(r,aliases));
  case 'director.fades':
    return addDirectorFades(doc,op,r=>resolveAlias(r,aliases),stableSpec);
  case 'actor.tint':{
    const actor=resolveAlias(op.actor,aliases);
    const object={guid:doc.resolve(actor).attrs.guid};
    for(const {property,base,keyframes} of planActorTint(doc,op,actor)){
      doc.setAttribute(object,property,base);
      if(keyframes.length>1)editAnimation({...edit,operation:{op:'property.animate',object,property,keyframes}});
    }
    return {};
  }
  case 'halo.add':case 'halo.update':case 'halo.target':case 'rtt.retarget':
    return editController(doc,op,r=>resolveAlias(r,aliases),stableSpec);
  case 'curve.autokey': case 'timeline.split': case 'timeline.place': case 'timeline.splice':return editSequence(doc,op,r=>resolveAlias(r,aliases),stableSpec);
  case 'material.add':{
   const actor=requireNode(op.actor,'Actor');
   return {target:doc.addNode({guid:actor.attrs.guid},stableSpec({nativeType:'CCutsceneNodeModelMaterial',attrs:{name:op.name,modelMaterialType:op.mode,modelMaterialModel:op.model}}))};
  }
  case 'material.remove':
  case 'material.update':
  case 'material.animate':{
   const track=requireNode(op.track,'ModelMaterial'),ref={guid:track.attrs.guid};
   if(op.op==='material.remove'){doc.removeNode(ref);return {};}
   if(op.op==='material.update'){
    const values={name:op.name,modelMaterialModel:op.model,modelMaterialType:op.mode};
    for(const [key,value] of Object.entries(values))if(value!==undefined)doc.setAttribute(ref,key,value);
    return {};
   }
   const {start,duration,anim}=op;
   if(!Number.isSafeInteger(start+duration)||start<0||duration<=0)throw Error('CUTSCENE_MATERIAL_TIME');
   for(const c of children(track).filter(n=>n.tag==='CCutsceneElementModelMaterial')){
     const t=Number(c.attrs.start??0),end=['1','true'].includes(c.attrs.lockedToEnd)?Infinity:t+Number(c.attrs.duration);
     if(!Number.isFinite(t)||Number.isNaN(end)||start<end&&t<start+duration)throw Error('CUTSCENE_MATERIAL_OVERLAP');
   }
   return {target:doc.addNode(ref,stableSpec({nativeType:'CCutsceneElementModelMaterial',attrs:{start,duration,anim}}))};
  }
  case 'lighting.rig':{
   const target=doc.addNode(undefined,stableSpec({nativeType:'CCutsceneNodeFolder',attrs:{name:op.name}}));
   for(const source of op.sources){
     if(!source.point&&!source.spot)throw Error('CUTSCENE_RIG_SOURCE_MISSING');
     const node=editLighting({...edit,operation:{...source,op:'light.add',duration:op.duration,parent:target}})!.target!;
     if(source.as){
       if(aliases[source.as]||op.as===source.as)throw Error('CUTSCENE_DUPLICATE_ALIAS');
       aliases[source.as]=node;
     }
   }
   return {target};
  }
  case 'light.pulse':
  case 'light.aim':
  case 'light.attach':{
   const light=requireNode(op.light,'Light');
   const object={guid:light.attrs.guid};
   const tracks=children(light).filter(n=>n.tag==='CCutsceneNodePropertyValue');
   function unique(name:string){
    if(tracks.some(n=>n.attrs.propertyName===name))throw Error('CUTSCENE_LIGHT_TRACK_CONFLICT: '+name);
   }
   function animate(property:string,keyframes:{time:number;value:number}[]){
    unique(property);
    editAnimation({...edit,operation:{op:'property.animate',object,property,keyframes}});
   }
   if(op.op==='light.aim'){
    if(light.attrs.type!=='2')throw Error('CUTSCENE_AIM_REQUIRES_SPOT');
    for(const key of ['rotation','position'])for(const axis of 'XYZ')unique(key+axis);
    doc.setAttribute(object,'rotation',aimAngles((light.attrs.position??'0,0,0').split(',').map(Number),op.target));
   }else if(op.op==='light.attach'){
    const actor=requireNode(op.actor,'Actor');
    if(!bake)throw Error('CUTSCENE_BAKE_REQUIRES_WORKSPACE');
    for(const {axis,keys} of bake(doc,actor.attrs.guid,op))animate('position'+axis,keys);
   }else{
    const base=op.base??Number(light.attrs.colorMultiplier??1);
    const top=op.start+op.rise, release=top+(op.hold??0);
    const frames=[{time:op.start,value:base},{time:top,value:op.peak}];
    if(release>top)frames.push({time:release,value:op.peak});
    frames.push({time:release+op.fall,value:base});
    animate('colorMultiplier',frames);
   }
   return {};
  }
 }
}
