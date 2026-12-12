import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { extractArchive, packArchive } from "../../archive/archiveAdapter.js";
import { readSnapshot, assertSnapshots } from "../../core/fileTransactions.js";
import { Workspace } from "../../core/workspace.js";
import {
  inspectSchema,
  inspectTables,
  translationSchema,
  planTranslation,
  type Request,
} from "./tables.js";
import { localizerRuntime, providers, translate } from "./runtime.js";

async function withArchive<T>(
  ws: Workspace,
  file: string,
  work: (map: Workspace, verify: () => Promise<void>) => Promise<T>,
) {
  if (path.isAbsolute(file) || !/\.(sc2map|sc2mod)$/i.test(file))
    throw Error("Expected workspace-relative SC2Map or SC2Mod");
  const source = ws.resolveUserPath(file);
  const snapshots = new Map([[source, await readSnapshot(source)]]);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sc2-localize-map-"));
  try {
    const root = path.join(dir, "components");
    await extractArchive(source, root);
    return await work(new Workspace(root), () => assertSnapshots((file) => file, snapshots));
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

export async function inspectLocalization(
  ws: Workspace,
  { archive, page }: z.infer<typeof inspectSchema> = {},
) {
  const inspect = (map: Workspace) => inspectTables(map, page);
  return archive ? withArchive(ws, archive, inspect) : inspect(ws);
}

type TranslationResult = Awaited<ReturnType<typeof planTranslation>>["report"] & {
  staged: boolean;
  saved: boolean;
  output?: string;
  reopened?: boolean;
  entryCount?: number;
};
export async function translateMap(
  ws: Workspace,
  args: Request,
  engine = translate,
): Promise<TranslationResult> {
  const { archive, dryRun, stage } = args;
  if (archive)
    return withArchive(ws, archive, async (map, verify) => {
      const { changes, report } = await planTranslation(map, args, engine);
      if (dryRun || !changes.size) return { ...report, staged: false, saved: false };
      for (const [file, value] of changes) {
        const target = map.resolveUserPath(file);
        await fs.mkdir(path.dirname(target), { recursive: true });
        await fs.writeFile(target, value, "utf8");
      }
      const original = path.parse(archive);
      const output =
        ".sc2mcp-output/localization-" +
        randomUUID() +
        "/" +
        original.name +
        "." +
        args.targetLocale +
        original.ext;
      const packed = await packArchive(map.root, ws.resolveUserPath(output), {
        backup: false,
        beforePublish: verify,
      });
      const { reopened, entryCount } = packed.verification;
      return { ...report, output, reopened, entryCount, staged: false, saved: true };
    });
  return ws.withReadSet(async () => {
    const { changes, created, report } = await planTranslation(ws, args, engine);
    if (changes.size)
      await ws.applyRawTransaction([...changes.keys()], () => changes, {
        dryRun,
        stage,
        backup: true,
        requireMissing: created,
        includePreview: false,
        summary: "Translate SC2 strings from " + args.sourceLocale + " to " + args.targetLocale,
      });
    const applied = !dryRun && changes.size > 0;
    return { ...report, staged: applied && stage, saved: applied && !stage };
  });
}

function result(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value) }] };
}

export function registerLocalizationTools(server: McpServer, ws: Workspace) {
  server.registerTool(
    "text.localizer_status",
    {
      description:
        "Install or check Localization Editor SC2 KSP. Checks GitHub daily. refresh=true forces a check. Requires Git, JDK 17+ and Maven on PATH.",
      inputSchema: z.object({ refresh: z.boolean().default(false) }).strict(),
    },
    async ({ refresh }) => {
      const { channel, version, updated, warning } = await localizerRuntime(refresh);
      return result({ channel, version, updated, warning, providers });
    },
  );
  server.registerTool(
    "text.localization_inspect",
    {
      description:
        "List SC2 map or mod locales and table sizes, or read a page of keys and source values without loading the translator. Omit archive for an unpacked workspace.",
      inputSchema: inspectSchema,
    },
    async (args) => result(await inspectLocalization(ws, args)),
  );
  server.registerTool(
    "text.translate_map",
    {
      description:
        "Translate SC2 map/mod tables via Localization Editor. Offline glossary by default. Explicit external providers send text even during preview. Preserves title, tags, hotkeys and existing translations. dryRun=false stages unpacked files (stage=false saves with backup) or writes a verified new archive copy. Reports unresolved keys. Use overrides for custom translations.",
      inputSchema: translationSchema,
    },
    async (args) => result(await translateMap(ws, args)),
  );
}
