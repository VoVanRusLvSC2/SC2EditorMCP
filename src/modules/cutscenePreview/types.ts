export interface PreviewIssue {
  code: string;
  object?: string;
  detail: string;
}
export interface SceneSourceObject {
  id: string;
  parent?: string;
  tag: string;
  name: string;
  attrs: Record<string, string>;
  children: string[];
}
export interface AnimRef {
  id: number;
  interpolation: number;
  value: number[];
  rawHeaderU16?: number;
  flags?: number;
  effectiveFlags?: number;
  effectiveInterpolation?: number;
  headerMergeSources?: Array<{
    sourceBundle?: string;
    sourceSha256?: string;
    rawHeaderU16: number;
    flags: number;
  }>;
}
export interface NativeAnimationHeader {
  id: number;
  rawHeaderU16: number;
  flags: number;
  mapped: boolean;
  sectionTag?: string;
  property?: string;
  fileOffset?: number;
}
export interface Bone {
  name: string;
  parent: number;
  flags: number;
  position: AnimRef;
  rotation: AnimRef;
  scale: AnimRef;
  batching?: AnimRef;
}
export interface NativeAnimEvent {
  time: number;
  name: string;
  id: number;
  bone: number;
  flags: number;
  payload: string;
  dataParam0?: number;
  dataParam1?: number;
  matrix: number[];
}
export interface AnimTrack {
  times: number[];
  values: number[][];
  quaternion: boolean;
  step?: boolean;
  wrap?: number;
  type?: number;
  flags?: number;
  fend?: number;
  events?: NativeAnimEvent[];
}
export interface AnimCollection {
  stcIndex: number;
  name: string;
  priority: number;
  concurrent: boolean;
  stsIndex?: number;
  stsIndexFallback?: number;
  stsAnimIds?: number[];
  stsHierarchy?: { parentIndex: number; nextIndex: number; childIndex: number; s1: number; s2: number };
  referenceCount?: number;
  animIds: number[];
  animRefs: number[];
  tracks: Record<string, AnimTrack>;
  entries: Array<{ id: number; packed: number; track: AnimTrack }>;
  sourceBundle?: string;
  sourceSha256?: string;
  sourceGuid?: string;
  sourceGuids?: string[];
}
export interface ModelClip {
  name: string;
  start: number;
  end: number;
  tracks: Record<string, AnimTrack>;
  collections?: AnimCollection[];
  movementSpeed?: number;
  looping?: boolean;
  sourceBundle?: string;
  sourceSha256?: string;
  sourceGuid?: string;
  sourceGuids?: string[];
  sequenceIndex?: number;
  sequenceId?: number;
  sequenceStoredIndex?: number;
  sequenceFlags?: number;
  blendMs?: number;
  globalLoop?: boolean;
}
export interface NativeMaterialBinding {
  material: number;
  pass?: number;
  path: string[];
  ref: AnimRef;
  target?: "standard" | "passAlpha";
}
export interface PreviewMesh {
  positions: number[];
  indices: number[];
  normals?: number[];
  tangents?: number[];
  colors?: number[];
  uvSets?: number[][];
  batches?: MeshBatch[];
  attachmentPoints?: ModelAttachment[];
  lookAtGroups?: ModelLookGroup[];
  modelCameras?: ModelCamera[];
  modelLights?: ModelLight[];
  nativeFeatures?: NativeFeatures;
  materials?: SurfaceMaterial[];
  materialBindings?: NativeMaterialBinding[];
  effects?: ModelEffects;
  weights: number[];
  joints: number[];
  bones: Bone[];
  inverseBind: number[][];
  clips: ModelClip[];
  bounds: { min: number[]; max: number[] };
  issues: PreviewIssue[];
  source: string;
  sha256: string;
  facial?: FacialController;
  pose: "native-bind-geometry";
}
export interface Window {
  start: number;
  end: number;
}
export interface ClipWindow extends Window, SceneGate {
  name: string;
  nativeAnimId?: string;
  sourceBundleGuid?: string;
  layer?: string;
  originalDuration?: number;
  offset: number;
  speed: number;
  loop: boolean;
  priority: number;
  weight: number;
  enabled: boolean;
  blendIn?: number;
  blendOut?: number;
  filter?: string;
  moveSpeed?: number;
  originalMoveSpeed?: number;
}
export interface Curve extends SceneGate {
  property: string;
  keys: Array<{
    time: number;
    value: number;
    mode: "linear" | "step" | "bezier";
    incoming?: number[];
    outgoing?: number[];
    tangentInType?: string;
    tangentOutType?: string;
  }>;
}
/** native-actor labels the shared native Object Euler/bearing contract, preserving authored degrees. */
export interface MaterialTrack extends SceneGate {
  mode: string;
  model?: string;
  resolved?: string;
  clips: Array<SceneGate & Window & { anim: string }>;
}
export interface SceneActor extends SceneGate, ConstraintOwner {
  halo?: boolean;
  materialTracks?: MaterialTrack[];
  id: string;
  name: string;
  model?: string;
  rawModel?: boolean;
  rotationConvention?: "native-actor";
  modelScale?: number[];
  animationBundles?: Array<{ file: string; guid?: string; enabled?: boolean }>;
  moveSpeed?: number;
  useAnimMoveSpeed?: boolean;
  position: number[];
  rotation: number[];
  scale: number[];
  color: number[];
  teamColorEmissive?: number[];
  opacity?: number;
  tint?: number[];
  heightOffset?: number;
  blendToTerrain?: number;
  followTerrainOffset?: number;
  visible: boolean;
  windows: Window[];
  clips: ClipWindow[];
  curves: Curve[];
}
export interface SceneCamera extends SceneGate, ConstraintOwner {
  id: string;
  name: string;
  clipRangeApproximate?: boolean;
  authoredOptics?: {
    fov?: number;
    fovUnit: "degrees" | "radians";
    nearClip?: number;
    farClip?: number;
    verticalFOV?: boolean;
  };
  optics?: {
    falloffStart?: number;
    falloffEnd?: number;
    falloffStartNear?: number;
    falloffEndNear?: number;
    doftype?: number;
    focalDepth?: number;
    fstop?: number;
    maxcoc?: number;
    depthOfField?: number;
  };
  eye: number[];
  target: number[];
  roll: number;
  fov: number;
  vertical: boolean;
  near: number;
  far: number;
  curves: Curve[];
  rigObject?: string;
  rigCamera?: number;
  rigBone?: number;
  gameOrbit?: { yaw: number; pitch: number; distance: number; heightOffset: number };
  windows?: Window[];
}
export interface SceneHalo extends SceneGate {
  values: Record<string, number>;
  windows: Array<Window & SceneGate>;
  curves: Curve[];
}
export interface PreviewTerrain {
  width: number;
  height: number;
  offset: number[];
  scale: number[];
  values: number[];
  surface: boolean;
  sha256: string;
  files: Array<{ file: string; exists: boolean; staged: boolean; sha256: string }>;
}
export interface PreviewScene {
  terrain?: PreviewTerrain;
  halos?: SceneHalo[];
  sourceObjects?: SceneSourceObject[];
  postprocess?: boolean;
  displayGain?: number;
  reflectionStrength?: number;
  file: string;
  sha256: string;
  duration: number;
  timeUnit: "native-ticks";
  ticksPerSecond?: number;
  actors: SceneActor[];
  cameras: SceneCamera[];
  shots: Array<Window & SceneGate & { camera: string; cameraIndex?: number }>;
  linkStats?: { linked: number; changed: number };
  drivers?: Array<
    SceneGate & { id: string; start: number; conversation: string; line: string; overlap: number }
  >;
  speech?: SceneSpeech[];
  audio?: Record<string, PreviewAudio>;
  texts?: SceneText[];
  paths?: ScenePath[];
  previewFilters?: string[];
  showGuides?: boolean;
  lookAtTypes?: Record<string, LookAtStyle>;
  bookmarks?: SceneBookmark[];
  endMarkers?: number[];
  endEvents?: Array<SceneGate & { time: number }>;
  fades?: SceneFade[];
  fog?: SceneFog[];
  lights?: SceneLight[];
  rtt?: RttWindow[];
  models: Record<string, PreviewMesh>;
  videos?: Record<string, { data: string; source: string; sha256: string; maxSeconds: number }>;
  textures?: Record<string, PreviewTexture>;
  lighting?: PreviewLighting;
  lightPresets?: Record<string, PreviewLighting>;
  environmentLights?: SceneEnvironmentLight[];
  activeLights?: SceneActiveLight[];
  issues: PreviewIssue[];
  references: Array<{ file: string; sha256: string; size: number }>;
}
export interface AnimatedValue {
  value: number | number[];
  ref?: AnimRef;
  sequenceTracks?: Array<{
    sequenceIndex: number;
    keyframes: Array<{ time: number; value: number | number[] }>;
    interpolation?: string;
  }>;
}
export interface MaterialLayer {
  slot: string;
  texturePath: string | null;
  rttChannel?: number;
  sourceFlags?: number;
  sourceUvRelated?: number;
  uvSource: number;
  channels: number;
  op: number;
  teamColorMode: number;
  invert: boolean;
  clampResult: boolean;
  wrapX: boolean;
  wrapY: boolean;
  constantColor?: AnimatedValue;
  colorMultiply?: AnimatedValue;
  colorAdd?: AnimatedValue;
  alphaFactor?: AnimatedValue;
  uvOffset?: AnimatedValue;
  uvTiling?: AnimatedValue;
  uvAngle?: AnimatedValue;
  flipbook?: { rows: number; cols: number; frame: AnimatedValue };
}
export interface StandardMaterial {
  specularEnergyConservation?: boolean;
  sourceFlags?: number;
  sourceAdditionalFlags?: number;
  materialClass?: number;
  lightingModel?: "m3" | "pbr-metallic-roughness";
  parallaxHeight?: AnimatedValue;
  normalBlendFactors?: AnimatedValue[];
  normalBlendPolicy?: { mode: "signed-two-detail"; secondMask: boolean };
  layers: Record<string, MaterialLayer>;
  blendMode: number;
  priority: number;
  specularity: number;
  specMode?: number;
  clampOutput?: boolean;
  specMult: number;
  emisMult: number;
  alphaTestThreshold: number;
  twoSided: boolean;
  unshaded: boolean;
  usesVertexColor: boolean;
  usesVertexAlpha: boolean;
  doubleLambert?: boolean;
  unfogged?: boolean;
}
export interface SurfaceMaterial {
  name: string;
  standard?: StandardMaterial;
  composite?: {
    passes: Array<{ material: StandardMaterial; alpha?: AnimatedValue; alphaFactor?: AnimatedValue }>;
  };
  metadata?: Record<string, unknown>;
}
export interface MeshBatch {
  start: number;
  count: number;
  material: number;
  bone?: number;
}
export interface PreviewCubeTexture {
  size: number;
  format: "bc1" | "bc2" | "bc3" | "rgba8";
  levels: Array<{ size: number; faces: string[] }>;
}
/** Original DDS subresources. firstMip is an explicit preview size selection,
 * not a reconstructed native graphics-quality setting. */
export interface PreviewTexture2D {
  sourceWidth: number;
  sourceHeight: number;
  firstMip: number;
  width: number;
  height: number;
  format: "bc1" | "bc2" | "bc3" | "rgba8";
  levels: Array<{ width: number; height: number; data: string }>;
}
export interface PreviewTexture {
  png: string;
  format?: string;
  width: number;
  height: number;
  sha256: string;
  cube?: PreviewCubeTexture;
  native2D?: PreviewTexture2D;
}
export interface EffectEmitter {
  name: string;
  boneIndex: number;
  materialIndex?: number;
  texturePath?: string;
  emissionRate?: number;
  lifeSpan?: number;
  speed?: number;
  gravity?: number;
  size?: number;
  particleScaling?: number[];
  segmentColors?: number[][];
  segmentAlphas?: number[];
  widths?: number[];
  width?: number;
  length?: number;
  rows?: number;
  columns?: number;
  blendMode?: number;
  emitAngleX?: number;
  emitAngleY?: number;
  emitSpreadX?: number;
  emitSpreadY?: number;
  emitShapeSize?: number[];
  emitShapeRadius?: number;
  emitterShape?: string;
  sequenceAnimation?: unknown;
  [key: string]: unknown;
}
export interface ModelEffects {
  particles: EffectEmitter[];
  ribbons: EffectEmitter[];
  forces?: unknown[];
  warps?: unknown[];
  projectors?: unknown[];
  trackTimeUnit?: string;
}

export type PreviewLighting = import("../lighting/types.js").GlobalLighting;

export interface ModelCamera {
  index: number;
  name: string;
  boneIndex: number;
  fieldOfView: number;
  nearClip: number;
  farClip: number;
  useVerticalFov: boolean;
  focalDepth?: number;
  fStop?: number;
  maxCoC?: number;
  depthOfField?: number;
  animated?: Record<string, NativeAnimatedValue>;
}
export interface ModelLight {
  index: number;
  name: string;
  boneIndex: number;
  type: number;
  flags: number;
  color: number[];
  intensity: number;
  specularColor: number[];
  specularIntensity: number;
  attenuationNear: number;
  attenuationFar: number;
  hotspot: number;
  falloff: number;
  animated?: Record<string, NativeAnimatedValue>;
}
export interface NativeFeatures {
  rttLayers: Array<{ material: number; slot: string; channel: number }>;
  videoLayers: number;
  unfoggedMaterials: number[];
  unsupportedMaterialFlags: string[];
}
export interface SceneFog extends SceneGate {
  id: string;
  name: string;
  enabled: boolean;
  windows: Window[];
  color: number[];
  density: number;
  falloff: number;
  startHeight: number;
  curves: Curve[];
}
export interface SceneLight extends SceneGate, ConstraintOwner {
  shadowCasting?: boolean;
  minimumLightLevel?: number;
  id: string;
  name: string;
  type: number;
  rotationConvention?: "native-actor";
  visible: boolean;
  windows: Window[];
  position: number[];
  rotation: number[];
  scale: number[];
  color: number[];
  intensity: number;
  specular: number[];
  specularIntensity: number;
  near: number;
  range: number;
  hotspot: number;
  falloff: number;
  opaque: boolean;
  transparent: boolean;
  curves: Curve[];
}
export interface RttWindow extends Window, SceneGate {
  channel: number;
  object: string;
  cameraIndex: number;
  aspect: number;
}

export interface NativeAnimatedValue {
  value: number | number[];
  ref?: AnimRef;
  sequenceTracks?: Array<{
    sequenceIndex: number;
    track: { lineType: number; keys: Array<{ frame: number; vector: number[] }> };
    concurrent?: boolean;
    wrapSeconds?: number;
  }>;
}

export interface SceneBookmark extends SceneGate {
  time: number;
  name: string;
  jump?: string;
  pause: boolean;
  addFilters?: string[];
  removeFilters?: string[];
}
export interface SceneFade extends Window, SceneGate {
  color: number[];
  faded: number;
  unfaded: number;
  fadeIn: boolean;
  hold: boolean;
  priority: number;
}

export interface SceneGate {
  sourceObjectId?: string;
  scopeEnabled?: boolean;
  filters?: string[][];
  guide?: boolean;
  activeShots?: Array<{ camera: string; index: number }>;
}
export interface ModelAttachment {
  name: string;
  boneIndex: number;
}
export interface ModelLookPart {
  boneIndex: number;
  forward: number[];
  yawLimited: boolean;
  yawMin: number;
  yawMax: number;
  yawWeight: number;
  pitchLimited: boolean;
  pitchMin: number;
  pitchMax: number;
  pitchWeight: number;
}
export interface ModelLookGroup {
  name: string;
  parts: ModelLookPart[];
}
export interface SceneAttachment extends Window, SceneGate {
  target: string;
  point: string;
  offset: number[];
  rotation: number[];
  inheritScale: boolean;
  inheritVisibility: boolean;
}
export interface SceneLookAt extends Window, SceneGate {
  target: string;
  point: string;
  style: string;
  ignoreEyes: boolean;
}
export interface ConstraintOwner {
  followPaths?: SceneFollowPath[];
  attachments?: SceneAttachment[];
  lookAts?: SceneLookAt[];
}
export interface LookAtStyle {
  start: Array<{ group: string; weight: number; time: number; rate?: number }>;
  stop: Array<{ group: string; weight: number; time: number; rate?: number }>;
}
export interface SceneSampleOptions {
  filters?: string[];
  showGuides?: boolean;
}

export interface ScenePath extends SceneGate {
  id: string;
  name: string;
  points: number[][];
}
export interface SceneFollowPath extends Window, SceneGate {
  path: string;
  alwaysUp: boolean;
  rotation: number[];
}

export interface SceneText extends SceneActor {
  text: string;
  textKeys: Array<SceneGate & { time: number; value: string }>;
  textColor: number[];
  fontSize: number;
}

export interface SceneEnvironmentLight extends SceneGate {
  id: string;
  name: string;
  windows?: Window[];
  rawValues?: Record<string, string>;
  values: Record<string, number>;
  curves: Curve[];
  environmentMap?: string;
  environmentSH?: number[][];
  environmentCube?: PreviewLighting["environmentCube"];
}
export interface SceneActiveLight extends SceneGate {
  minimumLightLevel?: number;
  maximumLightLevel?: number;
  time: number;
  guid: string;
  preset: string;
  index: number;
  blendTime: number;
}

export interface FacialController {
  version: number;
  licensee: string;
  project: string;
  sdk: number;
  bones: Array<{
    name: string;
    position: number[];
    rotation: number[];
    scale: number[];
    weight: number;
    poses: Array<{ node: number; position: number[]; rotation: number[]; scale: number[] }>;
  }>;
  nodes: Array<{
    type: number;
    name: string;
    min: number;
    max: number;
    operation: number;
    links: Array<{ node: number; function: number; parameters: number[] }>;
    parameters: Array<{ name: string; type: number; integer: number; decimal: number; value?: string }>;
  }>;
  clips: Array<{
    name: string;
    group: string;
    fadeIn: number;
    fadeOut: number;
    audio: string;
    id: string;
    curves: Array<{ name: string; keys: number[][] }>;
  }>;
  decodedBytes: number;
  totalBytes: number;
  unsupported: string[];
  parity: false;
}
export interface SceneSpeech extends Window, SceneGate {
  id: string;
  nodeGuid?: string;
  master?: boolean;
  conversationLink?: string;
  conversationLine?: string;
  actor?: string;
  soundLink: string;
  variation: number;
  offset: number;
  volume: number;
  pitch: number;
  mode: number;
  position: number[];
  curves: Curve[];
  facialAnim?: string;
  facialGroup?: string;
  facialWeight?: number;
  facialFile?: string;
  subtitle?: string;
  subtitleKey?: string;
  subtitleOrigin?: "Conversation" | "SoundData" | "Inline";
  speakerKey?: string;
  speaker?: string;
  durationOffset?: number;
  sound?: {
    gain: number;
    pitch: number;
    loop: boolean;
    near: number;
    far: number;
    fadeIn?: Array<{ time: number; volume: number }>;
    fadeOut?: Array<{ time: number; volume: number }>;
  };
  asset?: string;
}
export interface PreviewAudio {
  duration?: number;
  channels?: number;
  sampleRate?: number;
  frames?: number;
  data: string;
  sha256: string;
  source: string;
  format: string;
  gain: number;
  pitch: number;
  loop: boolean;
  near: number;
  far: number;
}
