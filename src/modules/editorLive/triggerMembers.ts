// Edit members of the selected definition. Snapshot the owning pane so duplicate names
// elsewhere in the map cannot select the wrong row.

import * as z from "zod/v4";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { PendingComponent } from "./pendingComponent.js";
import { readTriggerTreePages } from "./triggerTreePages.js";
import { changedLibraryCaption, projectLibraryCaptions, structuralTree, verifyTriggerInsertion, type TriggerTreeItem } from "./triggerPaths.js";
import { declarationPath, triggerDeclarationSchema, triggerMemberPanes as panes, type DeclarationContext } from "./triggerDeclaration.js";
import { liveFileDigest } from "./identity.js";

const target = z.object({
  archive: z.string().min(1).max(4096),
  windowId: z.string().regex(/^\d+$/),
});
const name = z
  .string()
  .trim()
  .min(1)
  .max(63)
  .refine((v) => [...v].every((c) => c.charCodeAt(0) >= 32 && c !== "/" && c !== "*"));
const memberKind = z.enum(["local", "parameter", "preset_value", "record_field"]);
type MemberKind = z.infer<typeof memberKind>;

export const triggerMemberListSchema = target
  .extend({
    path: z.string().min(1).max(2048),
    kind: memberKind,
  })
  .strict();
export const triggerMemberCreateSchema = triggerMemberListSchema
  .extend({
    name,
    expectedDetailHash: z.string().regex(/^\d+$/),
  })
  .strict();
export const triggerMemberDeleteSchema = triggerMemberCreateSchema.extend({
  name: triggerDeclarationSchema.shape.member.unwrap(),
  expectedTreeHash: z.string().regex(/^\d+$/),
}).strict();
export const triggerMemberVerifySchema = target.extend({ pendingId: z.string().uuid() }).strict();
const tree = z.object({
  id: z.number().int(),
  fingerprint: z.string().regex(/^\d+$/),
  items: z
    .array(
      z.object({
        handle: z.string(),
        parent: z.string(),
        depth: z.number().int().min(0).max(16),
        text: z.string().max(512),
        stateImage: z.number().int().min(0).max(15).optional(),
      }),
    )
    .max(8192),
});
const recordSchema = z.object({
  id: z.string().uuid(),
  archive: z.string(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  processId: z.number().int().positive(),
  processStart: z.string().regex(/^\d+$/),
  path: z.string(),
  kind: memberKind,
  name,
  group: z.string(),
  left: tree,
  detail: tree,
});
const pending = new PendingComponent(
  "trigger-members",
  recordSchema,
  "LIVE_TRIGGER_MEMBER",
  32 * 1024 * 1024,
);
const nameOf = (text: string) => text.replace(/\s+<[^<>]+>$/, "").split(" = ")[0];
const flags = { copiesCreated: 0, reopensMap: false, saved: false, retryMutation: false };

/** A parameter's original generated grammar gains its new argument. Custom grammar must stay unchanged. */
function insertedMember(
  before: z.infer<typeof tree>,
  after: z.infer<typeof tree>,
  group: string,
  kind: MemberKind,
  name: string,
) {
  const original = before.items.map((x) => ({ ...x }));
  if (kind === "parameter") {
    const oldNames = original.filter((x) => x.parent === group).map((x) => nameOf(x.text));
    const owner = original.find((x) => x.parent === "0");
    const grammar = original.find(
      (x) =>
        x.parent === owner?.handle &&
        x.text === `Grammar Text: ${owner.text}(${oldNames.join(",")})`,
    );
    if (grammar) grammar.text = `Grammar Text: ${owner!.text}(${[...oldNames, name].join(",")})`;
  }
  const added = verifyTriggerInsertion(original, after.items, group);
  return added && nameOf(added.text) === name && !after.items.some((x) => x.parent === added.handle)
    ? added
    : undefined;
}
export function verifyMemberInsertion(
  before: z.infer<typeof tree>, after: z.infer<typeof tree>, group: string, kind: MemberKind, name: string,
) {
  return insertedMember(before, after, group, kind, name) !== undefined;
}

export function expectedMemberRemoval(items: readonly TriggerTreeItem[], member: TriggerTreeItem, kind: MemberKind) {
  const retained = items.filter(row => row.handle !== member.handle);
  if (kind !== "parameter") return structuralTree(retained);
  const group = items.find(row => row.handle === member.parent);
  const owner = items.find(row => row.handle === group?.parent);
  if (!owner) throw Error("LIVE_TRIGGER_MEMBER_GROUP_REQUIRED");
  const before = items.filter(row => row.parent === member.parent).map(row => nameOf(row.text));
  const after = retained.filter(row => row.parent === member.parent).map(row => nameOf(row.text));
  const prefix = `Grammar Text: ${owner.text}(`;
  return structuralTree(retained.map(row => row.parent === owner.handle && row.text === prefix + before.join(",") + ")"
    ? { ...row, text: prefix + after.join(",") + ")" } : row));
}

async function finish(c: DeclarationContext, record: z.infer<typeof recordSchema>) {
  await c.guardArchive();
  if ((c.archiveSha256 ?? (await liveFileDigest(record.archive))) !== record.sha256)
    throw Error("LIVE_TRIGGER_MEMBER_ARCHIVE_CHANGED");
  let completed: {
    status: "created";
    nameSubmitted: boolean;
    name?: string;
    initialLabel?: string;
    initialGrammar?: string;
  } | undefined;
  for (let i = 0; i < 50; i++) {
    try {
      const raw = await c.desktop.command(c.window, 52, { token: record.id });
      const value = z
        .object({
          status: z.literal("created"),
          nameSubmitted: z.boolean(),
          name: z.string().optional(),
          initialLabel: z.string().max(511).optional(),
          initialGrammar: z.string().max(511).optional(),
        })
        .safeParse(raw);
      if (value.success) {
        completed = value.data;
        break;
      }
      // An alternate native modal is retained for inspection, not blindly accepted.
      return {
        status: "pending_native",
        pendingId: record.id,
        recovery:
          "Inspect the owned native declaration dialog and verify this same pendingId; never repeat New.",
        ...flags,
      };
    } catch (error) {
      if (!String(error).includes("DIALOG_NOT_READY")) throw error;
    }
    await c.pause(100);
  }
  if (!completed) return { status: "pending_native", pendingId: record.id, ...flags };
  c.window = await c.currentWindow();
  const left = await readTriggerTreePages(c.desktop, c.window, 28),
    owner = declarationPath(left.items, record.path);
  // Recovery reselects the recorded owner only after checking the complete root
  // graph. It does not repeat creation, edit a field or commit a dialog.
  const beforeRoot = structuralTree(record.left.items);
  const currentRoot = structuralTree(left.items);
  const dirtyOwner = changedLibraryCaption(beforeRoot, currentRoot, record.path);
  const comparable = dirtyOwner ? projectLibraryCaptions(currentRoot, new Set([dirtyOwner])) : currentRoot;
  if (JSON.stringify(comparable) !== JSON.stringify(beforeRoot))
    throw Error("LIVE_TRIGGER_MEMBER_ROOT_CHANGED");
  await c.desktop.command(c.window, 69, { field: "preflight" });
  await c.desktop.command(c.window, 55, {
    unit: "28",
    field: owner.handle,
    expected: left.fingerprint,
  });
  const detail = await readTriggerTreePages(c.desktop, c.window, record.detail.id);
  const member = completed.nameSubmitted && (!completed.name || completed.name === record.name)
    ? insertedMember(record.detail, detail, record.group, record.kind, record.name)
    : undefined;
  const verified = member !== undefined;
  const grammar = record.kind === "parameter" && completed.initialGrammar
    ? detail.items.filter((row) => row.depth === 1 && row.text.startsWith("Grammar Text:"))
    : [];
  if (verified) {
    await pending.release(c.window, record.archive, record.id);
    try {
      await c.desktop.command(c.window, 59, { field: "member_verified", token: record.id });
    } catch {
      /* The graph is verified and the journal released. Native flags expire with their window. */
    }
  }
  return {
    status: verified ? "needs_parameters" : "verification_failed",
    path: record.path,
    kind: record.kind,
    member: record.name,
    nativeTreeVerified: verified,
    detailFingerprint: detail.fingerprint,
    ...(member && completed.initialLabel && { nativeCreation: {
      initialLabel: completed.initialLabel, finalLabel: member.text, detailIndex: detail.items.indexOf(member),
      ...(completed.initialGrammar && grammar.length === 1 && { grammar: {
        initialLabel: completed.initialGrammar,
        finalLabel: grammar[0].text,
        detailIndex: detail.items.indexOf(grammar[0]),
      } }),
    } }),
    ...(!verified ? { pendingId: record.id } : {}),
    ...flags,
  };
}

/** One original New command with a shared recovery record, including lost acknowledgements. */
export async function selectMemberGroup(c: DeclarationContext, a: z.infer<typeof triggerMemberListSchema>) {
  await c.guardArchive();
  await c.desktop.command(c.window, 69, { field: "preflight" });
  const left = await readTriggerTreePages(c.desktop, c.window, 28),
    owner = declarationPath(left.items, a.path);
  await c.desktop.command(c.window, 55, {
    unit: "28",
    field: owner.handle,
    expected: left.fingerprint,
  });
  const pane = panes[a.kind];
  const detail = await readTriggerTreePages(c.desktop, c.window, pane.id);
  const roots = detail.items.filter(
    (x) => x.parent === "0" && nameOf(x.text) === nameOf(owner.text),
  );
  const groups = detail.items.filter(
    (x) =>
      roots.length === 1 &&
      x.parent === roots[0].handle &&
      x.text === pane.group,
  );
  if (groups.length !== 1) throw Error("LIVE_TRIGGER_MEMBER_GROUP_REQUIRED");
  return { left, owner, detail, root: roots[0], group: groups[0] };
}

export async function listTriggerMembers(c: DeclarationContext, input: z.input<typeof triggerMemberListSchema>) {
  const a = triggerMemberListSchema.parse(input);
  const { detail, group } = await selectMemberGroup(c, a);
  await c.guardArchive();
  return {
    path: a.path, kind: a.kind, detailFingerprint: detail.fingerprint,
    items: detail.items.filter((item) => item.parent === group.handle).map((item) => item.text),
    mapMutation: false,
  };
}

/** One original New command with a shared recovery record, including lost acknowledgements. */
export async function createTriggerMember(
  c: DeclarationContext,
  input: z.input<typeof triggerMemberCreateSchema>,
) {
  const a = triggerMemberCreateSchema.parse(input), archive = c.archive ?? path.resolve(a.archive);
  if (await pending.read(c.window, archive))
    throw Error("LIVE_TRIGGER_MEMBER_PENDING_VERIFY_REQUIRED");
  const { left, owner, detail, root, group } = await selectMemberGroup(c, a);
  if (detail.fingerprint !== a.expectedDetailHash)
    throw Error("LIVE_TRIGGER_MEMBER_DETAIL_CHANGED");
  const labels = panes[a.kind].id === 134 ? ["Local Variables", "Parameters"] : [group.text];
  const scopes = new Set(
    detail.items
      .filter(
        (x) => x.parent === root.handle && labels.includes(x.text),
      )
      .map((x) => x.handle),
  );
  if (detail.items.some((x) => scopes.has(x.parent) && nameOf(x.text) === a.name))
    throw Error("LIVE_TRIGGER_MEMBER_NAME_EXISTS");
  const insertion = detail.items.filter((x) => x.parent === group.handle).at(-1) ?? group;
  await c.desktop.command(c.window, 55, {
    unit: String(detail.id),
    field: insertion.handle,
    expected: detail.fingerprint,
  });
  const record = recordSchema.parse({
    id: randomUUID(),
    archive,
    sha256: c.archiveSha256 ?? (await liveFileDigest(archive)),
    processId: c.window.processId,
    processStart: c.window.processStart,
    path: a.path,
    kind: a.kind,
    name: a.name,
    group: group.handle,
    left,
    detail,
  });
  await pending.reserve(c.window, record);
  try {
    await c.guardArchive();
    await c.desktop.command(c.window, 51, {
      unit: randomUUID(),
      field: `trigger.${a.kind}`,
      token: record.id,
      expected: `${left.fingerprint}:${detail.fingerprint}`,
      value: `${owner.handle}:${insertion.handle}:${a.name}`,
    });
    return await finish(c, record);
  } catch (error) {
    return { status: "unknown", pendingId: record.id, error: String(error), ...flags };
  }
}

export async function verifyTriggerMember(
  c: DeclarationContext,
  input: z.input<typeof triggerMemberVerifySchema>,
) {
  const a = triggerMemberVerifySchema.parse(input),
    archive = c.archive ?? path.resolve(a.archive);
  const record = await pending.read(c.window, archive);
  if (!record || record.id !== a.pendingId) throw Error("LIVE_TRIGGER_MEMBER_PENDING_ID_REQUIRED");
  try {
    return await finish(c, record);
  } catch (error) {
    return { status: "unknown", pendingId: record.id, error: String(error), ...flags };
  }
}
