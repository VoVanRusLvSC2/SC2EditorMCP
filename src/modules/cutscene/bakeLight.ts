import type { CutsceneOperation } from "./types.js";
import type { CutsceneDocument } from "./document.js";
import { reduceCurve } from "./reduceCurve.js";
import { localModelIndex } from "./localModelLookup.js";
import { modelPath } from "./customModels.js";

type Attach = Extract<CutsceneOperation, { op: "light.attach" }>;
export type Bake = (
  doc: CutsceneDocument,
  actor: string,
  operation: Attach,
) => { axis: string; keys: { time: number; value: number }[] }[];
/** Read local rigs once before entering the synchronous XML transaction. */
export async function prepareBaking(
  operations: CutsceneOperation[],
  read: (file: string) => Promise<{ bytes: Buffer }>,
  catalog?: Parameters<typeof localModelIndex>[0],
) {
  const attachments = operations.filter((x): x is Attach => x.op === "light.attach");
  if (!attachments.length) return;
  const [{ readM3Rig }, { createPreviewKernel }, { parsePreviewScene }] = await Promise.all([
    import("../cutscenePreview/m3Rig.js"),
    import("../cutscenePreview/kernel.js"),
    import("../cutscenePreview/scene.js"),
  ]);
  const k = createPreviewKernel();
  const rigs = new Map<string, ReturnType<typeof readM3Rig>>();
  let cost = 0;
  for (const op of attachments) {
    cost += Math.ceil(op.duration / (op.interval ?? 40)) + 1;
    if (cost > 16000) throw Error("CUTSCENE_BAKE_BUDGET");
    if (op.bone) {
      const path = modelPath(op.modelPath);
      if (!rigs.has(path)) {
        if (rigs.size >= 8) throw Error("CUTSCENE_BAKE_RIG_LIMIT");
        const { bytes } = await read("Base.SC2Assets/" + path);
        if (!bytes.length || bytes.length > 32 * 1024 * 1024) throw Error("CUTSCENE_BAKE_MODEL");
        rigs.set(path, readM3Rig(bytes));
      }
    }
  }
  const linked =
    catalog && rigs.size ? await localModelIndex(catalog).catch(() => undefined) : undefined;
  const bake: Bake = (doc, actor, op) => {
    const scene = parsePreviewScene(doc.source, "light-attachment", { scaleMode: "factor" });
    const selected = scene.actors.find((a) => a.id === actor);
    if (!selected || selected.attachments?.length || selected.followPaths?.length)
      throw Error("CUTSCENE_BAKE_UNSUPPORTED_TRANSFORM");
    let joint = -1;
    if (op.bone) {
      const path = modelPath(op.modelPath),
        rig = rigs.get(path)!;
      const resolved = selected.rawModel ? selected.model : linked?.get(selected.model ?? "");
      if (!resolved || modelPath(resolved) !== path) throw Error("CUTSCENE_BAKE_MODEL_MISMATCH");
      joint = rig.bones.findIndex((b) => b.name === op.bone);
      if (joint < 0 || rig.bones.filter((b) => b.name === op.bone).length !== 1)
        throw Error("CUTSCENE_BONE_UNRESOLVED");
      selected.model = path;
      scene.models[path] = { ...rig, source: path, sha256: "" };
    }
    const times = new Set([0, op.duration]);
    for (let t = 0; t < op.duration; t += op.interval ?? 40) times.add(t);
    // Animation and actor windows are half-open. Sample the last live
    // millisecond at a terminal edge, retaining the requested key time.
    const terminal =
      joint >= 0 && [...selected.windows, ...selected.clips].some((c) => c.end === op.duration);
    if (terminal) times.add(op.duration - 1);
    for (const c of selected.curves)
      for (const key of c.keys) if (key.time > 0 && key.time < op.duration) times.add(key.time);
    if (times.size > 16000) throw Error("CUTSCENE_BAKE_BUDGET");
    const samples = [...times]
      .sort((a, b) => a - b)
      .map((time) => {
        const frame = k
          .sample(
            scene,
            terminal && time === op.duration ? time - 1 : time,
            "director",
            undefined,
            false,
          )
          .actors.find((e) => e.actor.id === actor)!;
        if (joint >= 0 && !frame.pose?.globals[joint])
          throw Error("CUTSCENE_BONE_POSE_MISSING: " + time);
        const m = joint < 0 ? frame.matrix : k.multiply(frame.matrix, frame.pose!.globals[joint]);
        return { time, xyz: k.transform(m, op.offset) };
      });
    return ["X", "Y", "Z"].map((axis, i) => {
      const rows = samples.map(({ time, xyz }): [number, number] => [time, +xyz[i].toFixed(6)]);
      const keys = reduceCurve(rows, (op.tolerance ?? 0.001) / Math.sqrt(3)).map((j) => ({
        time: rows[j][0],
        value: rows[j][1],
      }));
      return { axis, keys };
    });
  };
  return bake;
}
