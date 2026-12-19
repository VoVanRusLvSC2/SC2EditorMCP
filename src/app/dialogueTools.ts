import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import type { Project } from "./project.js";

const key = z.string().trim().min(1).max(256);
const source = {
  packages: z
    .array(
      z
        .string()
        .toLowerCase()
        .regex(/^(mods|campaigns)\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.sc2(mod|campaign)$/),
    )
    .max(12)
    .default([]),
  locale: z.enum(["ruRU", "enUS"]).default("enUS"),
};
const query = z.strictObject({
  ...source,
  search: z.string().max(120).default(""),
  offset: z.int().min(0).default(0),
  limit: z.int().min(1).max(100).default(25),
});
const line = z.strictObject({
  conversation: key,
  line: key,
  portrait: key.optional(),
  reaction: key.optional(),
});
const scene = z.strictObject({
  ...source,
  lines: z.array(line).min(1).max(12),
  gapMs: z.int().min(0).max(5000).default(350),
  allowSilentFace: z.boolean().default(false),
});
const file = z
  .string()
  .max(230)
  .regex(/^Base\.SC2Data\/Cutscenes\/(?:[\w -]+\/)*[\w -]+\.SC2Cutscene$/i);
const describe = (data: unknown, failed = false) => ({
  content: [{ type: "text" as const, text: JSON.stringify(data) }],
  ...(failed ? { isError: true } : {}),
});
export function registerDialogueTools(server: McpServer, project: Project) {
  const load = () => import("./dialogue.js");
  server.registerTool(
    "dialogue.catalog",
    {
      description:
        "Search local Character, Actor and portrait Model references in dependency order. Supply CASC packages explicitly.",
      inputSchema: query,
    },
    async (a) => describe(await (await load()).search(project, a, false)),
  );
  server.registerTool(
    "dialogue.lines",
    {
      description: "Find Conversation line IDs, speakers, Sound links and localized text.",
      inputSchema: query,
    },
    async (a) => describe(await (await load()).search(project, a, true)),
  );
  server.registerTool(
    "dialogue.inspect",
    {
      description: "Resolve one existing line, audio duration, portrait rig and facial clip.",
      inputSchema: scene.omit({ lines: true }).extend({ entry: line }),
    },
    async ({ entry, ...a }) =>
      describe(await (await load()).plan(project, { ...a, lines: [entry] })),
  );
  server.registerTool(
    "dialogue.plan",
    {
      description:
        "Plan a localized shot timeline. Unverified faces require explicit opt-in. No file writes.",
      inputSchema: scene,
    },
    async (a) => describe(await (await load()).plan(project, a)),
  );
  server.registerTool(
    "dialogue.validate",
    {
      description:
        "Recheck catalog, speech, facial rig, timing and native scene schema for this locale.",
      inputSchema: scene,
    },
    async (a) => {
      const value = await (await load()).validate(project, a);
      return describe(value, !value.passed);
    },
  );
  server.registerTool(
    "dialogue.compose",
    {
      description:
        "Recheck and compose a new native scene. Dry-run by default, otherwise stage a draft. Optional expectedRevision pins the inspected resources.",
      inputSchema: scene.extend({
        file,
        dryRun: z.boolean().default(true),
        expectedRevision: z
          .string()
          .regex(/^[a-f0-9]{64}$/)
          .optional(),
      }),
    },
    async (a) => {
      const value = await (await load()).compose(project, a);
      return describe(value, !value.accepted);
    },
  );
  server.registerTool(
    "dialogue.preview",
    {
      description:
        "Open the existing local cutscene preview pipeline for a composed scene with speech and facial diagnostics.",
      inputSchema: z.strictObject({ ...source, file, snapshots: z.boolean().default(false) }),
    },
    async (a) => describe(await project.cutscenePreview.preview(a)),
  );
  const trigger = z.string().regex(/^[A-Fa-f0-9]{8}$/);
  server.registerTool(
    "dialogue.bind",
    {
      description:
        "Stage playback and optional skip/finish actions on existing GUI triggers as visible Custom Script. The author supplies the mission transition trigger. No map save.",
      inputSchema: z.strictObject({
        file,
        triggerId: trigger,
        skipTriggerId: trigger.optional(),
        finishTriggerId: trigger.optional(),
        identifier: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,40}$/),
        dryRun: z.boolean().default(true),
      }),
    },
    async (a) => describe(await (await load()).bind(project, a)),
  );
}
