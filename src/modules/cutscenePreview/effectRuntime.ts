import { readFileSync } from "node:fs";
/** Self-contained audited simulation source supplied in models.zip. No imports/network in player. */
export const effectFactorySource = (() => {
  const text = readFileSync(
    new URL("../../../vendor/blizzard-models/browser/effects-sim.js", import.meta.url),
    "utf8",
  );
  if (/^import /m.test(text)) throw new Error("CUTSCENE_EFFECT_EXTERNAL_IMPORT");
  const at = text.lastIndexOf("\nexport {");
  if (at < 0) throw new Error("CUTSCENE_EFFECT_EXPORT");
  return (
    "(function(){" +
    text.slice(0, at) +
    ";return {ModelEffectSimulation,writeEffectParticleRenderPosition,writeEffectRibbonRingPositions,effectRibbonRingVertexCount};})"
  );
})();
export interface EffectState {
  types: Uint8Array;
  alphas: Float32Array;
  activeCount: number;
  activeSlots: Int32Array;
  emitterIndices: Uint32Array;
  ages: Float32Array;
  lifeSpans: Float32Array;
  positions: Float32Array;
  spaces: Uint8Array;
  velocities: Float32Array;
  nextSlots: Int32Array;
  previousSlots: Int32Array;
  facings: Float32Array;
  sizeRandomFactors: Float32Array;
  colorRandomFactors: Float32Array;
  alphaRandomFactors: Float32Array;
}
export interface EffectAnchor {
  position: Float32Array;
  xAxis: Float32Array;
  yAxis: Float32Array;
  zAxis: Float32Array;
}
export interface EffectFrame {
  sequenceId: number;
  sequenceTimeSeconds: number;
  animationTime: number;
  allowSpawn: boolean;
  anchorProvider: (
    kind: string,
    index: number,
    bone: number,
    time: number,
    out: EffectAnchor,
  ) => void;
}
export interface EffectSimulation {
  particles: EffectState;
  ribbons: EffectState;
  timeSeconds: number;
  sequenceId: number;
  stats: { seekClamped: boolean; droppedParticles: number; droppedRibbons: number };
  seek: (
    time: number,
    sampler: (time: number, frame: EffectFrame) => void,
    sequence: number,
  ) => void;
  update: (dt: number, frame: EffectFrame) => void;
}
export interface EffectLibrary {
  ModelEffectSimulation: new (effects: unknown, options: unknown) => EffectSimulation;
  writeEffectParticleRenderPosition: (
    out: Float32Array,
    offset: number,
    state: EffectState,
    slot: number,
    anchor: EffectAnchor,
  ) => void;
  writeEffectRibbonRingPositions: (
    out: Float32Array,
    offset: number,
    stride: number,
    center: number[],
    tangent: number[],
    up: number[],
    camera: number[],
    width: number,
    type: string,
    sides: number,
    ratio: number,
  ) => number;
  effectRibbonRingVertexCount: (type: string, sides: number) => number;
}
