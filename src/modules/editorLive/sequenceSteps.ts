import * as z from "zod/v4";
import { createHash } from "node:crypto";
import { dataGroupSchema, editsByDataspace } from "./dataContracts.js";
import { documentTargetSchema } from "./documentIdentity.js";
import { placementWriteSchema, type LivePlacement } from "./placement.js";
import {
  triggerPatchSchema,
  compileTriggerPatch,
  editedRowStatePaths,
} from "./triggerPatchPlan.js";
import type { LiveDocument } from "./document.js";
import type { LiveDataXml } from "./dataXml.js";
import type { LiveTriggers } from "./triggers.js";
import type { LiveTriggerPatches } from "./triggerPatch.js";

export class UnconfirmedMove extends Error {
  readonly providerReason?: string;
  constructor(detail: unknown) {
    super("LIVE_SEQUENCE_MOVE_UNCONFIRMED");
    this.providerReason = String(detail).match(/\bLIVE_[A-Z0-9_]{1,96}\b/)?.[0];
  }
}

export interface Providers {
  document: Pick<LiveDocument, "status" | "save">;
  data: Pick<LiveDataXml, "authorGroup">;
  placement: Pick<LivePlacement, "inspect" | "move">;
  triggers: Pick<LiveTriggers, "snapshot">;
  triggerPatches: Pick<LiveTriggerPatches, "start">;
}
const frame = documentTargetSchema.shape.windowId;
const step = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("data"),
    windowId: frame,
    edits: dataGroupSchema.shape.edits,
  }),
  z.strictObject({
    kind: z.literal("trigger"),
    windowId: frame,
    path: triggerPatchSchema.shape.path,
    script: triggerPatchSchema.shape.script,
  }),
  placementWriteSchema.omit({ snapshotId: true }).extend({ kind: z.literal("move") }),
]);
export const seriesSchema = documentTargetSchema.extend({
  operations: z.array(step).min(1).max(50),
  save: z.boolean().default(false),
});
export type Series = z.output<typeof seriesSchema>;
type Target = z.output<typeof documentTargetSchema>;
type Step = Series["operations"][number];
export type Prepared =
  | Extract<Step, { kind: "move" }>
  | (Extract<Step, { kind: "data" }> & { components: string[] })
  | (Extract<Step, { kind: "trigger" }> & { graphHash: string });
export type State = Awaited<ReturnType<Providers["document"]["status"]>>;
export function checkState(current: State, previous?: State, checkDirty = false) {
  if (
    !current.stateComplete ||
    current.pendingXmlBuffers ||
    current.pendingInput ||
    current.dialogPresent
  )
    throw Error("LIVE_SEQUENCE_INPUT_BLOCKED");
  if (
    previous &&
    (previous.processId !== current.processId ||
      previous.processStart !== current.processStart ||
      previous.archive !== current.archive ||
      previous.windowId !== current.windowId ||
      previous.sha256 !== current.sha256 ||
      (checkDirty && previous.documentDirty !== current.documentDirty))
  )
    throw Error("LIVE_SEQUENCE_DOCUMENT_CHANGED");
}

async function prepareData(p: Providers, state: State, op: Extract<Step, { kind: "data" }>) {
  const value = await p.data.authorGroup(
    {
      archive: state.archive,
      windowId: op.windowId,
      edits: op.edits,
      apply: false,
    },
    state.sha256,
  );
  if (value.status !== "prepared" || !("dataspaces" in value))
    throw Error("LIVE_SEQUENCE_DATA_NOT_PREPARED");
  const groups = editsByDataspace(op.edits);
  if (groups.length !== value.dataspaces.length) throw Error("LIVE_SEQUENCE_DATA_BINDING_CHANGED");
  const pinned = new Map(
    groups.flatMap((group, i) =>
      group.map((edit) => [edit, value.dataspaces[i].fingerprint] as const),
    ),
  );
  return {
    ...op,
    components: value.dataspaces.map((row) => row.component),
    edits: op.edits.map((edit) => ({ ...edit, expectedFingerprint: pinned.get(edit)! })),
  };
}
async function prepareTrigger(p: Providers, state: State, op: Extract<Step, { kind: "trigger" }>) {
  const { kind, ...args } = op;
  const plan = compileTriggerPatch({ ...args, archive: state.archive });
  const snapshot = await p.triggers.snapshot(
    { archive: state.archive, windowId: args.windowId, paths: plan.paths },
    false,
    editedRowStatePaths(plan.steps),
  );
  if (
    snapshot.sha256 !== state.sha256 ||
    snapshot.window.processId !== state.processId ||
    snapshot.window.processStart !== state.processStart ||
    snapshot.graph.missing.some((path) => !plan.future.includes(path))
  )
    throw Error("LIVE_SEQUENCE_TRIGGER_TARGET_CHANGED");
  return {
    ...args,
    kind,
    graphHash: createHash("sha256").update(JSON.stringify(snapshot.graph)).digest("hex"),
  };
}

export async function prepare(p: Providers, state: State, operations: Step[]) {
  const steps: Prepared[] = [];
  let sceneHash: string | undefined;
  const target = { archive: state.archive, windowId: state.windowId };
  const keys = new Set(operations.flatMap((op) => (op.kind === "move" ? [op.objectKey] : [])));
  if (keys.size) {
    const page = await p.placement.inspect({ ...target, limit: 50 }, state.sha256, keys);
    sceneHash = page.sceneHash;
    for (const item of page.objects) keys.delete(item.key);
    if (keys.size) throw Error("LIVE_SEQUENCE_OBJECT_MISSING");
  }
  const files = new Set<string>();
  let dataFrame: string | undefined;
  for (const op of operations) {
    if (op.kind === "trigger" && steps.some((s) => s.kind === op.kind))
      throw Error("LIVE_SEQUENCE_USE_ONE_TRIGGER_SCRIPT");
    if (op.kind === "data") {
      dataFrame ??= op.windowId;
      if (dataFrame !== op.windowId) throw Error("LIVE_SEQUENCE_DATA_FRAME_CHANGED");
      const prepared = await prepareData(p, state, op);
      for (const file of prepared.components) {
        const key = file.replaceAll("\\", "/").toLowerCase();
        if (files.has(key)) throw Error("LIVE_SEQUENCE_MERGE_SAME_COMPONENT: " + file);
        files.add(key);
      }
      steps.push(prepared);
    } else if (op.kind === "trigger") steps.push(await prepareTrigger(p, state, op));
    else steps.push(op);
  }
  return { steps, sceneHash };
}

export async function executeStep(
  p: Providers,
  target: Target,
  op: Prepared,
  expectedSha256: string,
  sceneHash: string | undefined,
  cursor: { snapshotId?: string; remaining: number },
) {
  if (op.kind === "data") {
    const receipt = await p.data.authorGroup(
      {
        archive: target.archive,
        windowId: op.windowId,
        edits: op.edits,
        apply: true,
      },
      expectedSha256,
      op.components,
    );
    return {
      status: receipt.status,
      groupId: "groupId" in receipt ? receipt.groupId : undefined,
      sceneHash,
    };
  }
  if (op.kind === "trigger") {
    const receipt = await p.triggerPatches.start(
      {
        archive: target.archive,
        windowId: op.windowId,
        path: op.path,
        script: op.script,
        saveOnComplete: false,
        groupHistory: false,
      },
      op.graphHash,
      expectedSha256,
    );
    return {
      status: receipt.status,
      patchId: "patchId" in receipt ? receipt.patchId : undefined,
      sceneHash,
    };
  }
  if (!sceneHash) throw Error("LIVE_SEQUENCE_SCENE_UNCONFIRMED");
  const snapshotId =
    cursor.snapshotId ??
    (
      await p.placement.inspect(
        {
          ...target,
          expectedSceneHash: sceneHash,
          limit: 1,
        },
        expectedSha256,
      )
    ).snapshotId;
  cursor.snapshotId = undefined;
  const receipt = await p.placement.move(
    {
      snapshotId,
      objectKey: op.objectKey,
      x: op.x,
      y: op.y,
      name: op.name,
    },
    --cursor.remaining > 0
      ? (id) => {
          cursor.snapshotId = id;
        }
      : undefined,
  );
  if (!("scene" in receipt) || !receipt.scene || !receipt.verified)
    throw new UnconfirmedMove("error" in receipt ? receipt.error : "LIVE_PLACEMENT_VERIFICATION_FAILED");
  return {
    status: receipt.status,
    sceneHash: receipt.scene.sceneHash,
    objectKey: receipt.objectKey,
  };
}
