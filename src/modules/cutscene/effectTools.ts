import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import type { CutsceneWorkspace } from "./workspace.js";
import type { CutsceneDocument } from "./document.js";
import { reduceCurve } from "./reduceCurve.js";
import type { CutsceneOperation } from "./types.js";

export function planReduction(doc: CutsceneDocument, tolerance: number, properties?: string[]) {
  const ops: CutsceneOperation[] = [];
  const skipped: Record<string, number> = {};
  let tracks = 0,
    original = 0;
  function skip(reason: string) {
    skipped[reason] = (skipped[reason] ?? 0) + 1;
  }
  const protect = new Set(
    doc.nodes
      .filter((n) => !n.tag.endsWith("PropertyCurve"))
      .flatMap((n) => ["start", "time"].filter((k) => k in n.attrs).map((k) => Number(n.attrs[k]))),
  );
  const refs = new Set(
    doc.nodes.flatMap((n) =>
      Object.entries(n.attrs)
        .filter(([k]) => k !== "guid")
        .map(([, v]) => v),
    ),
  );
  for (const node of doc.nodes) {
    if (node.tag !== "CCutsceneNodePropertyValue") continue;
    const property = node.attrs.propertyName;
    if (properties && !properties.includes(property)) continue;
    if (
      !/^(?:position[XYZ]|eyePosition[XYZ]|targetPosition[XYZ]|scale[XYZ]|colorMultiplier|specularColorMultiplier|color[RGB]|range|attenuationStart|opacity|fov)$/.test(
        property,
      )
    ) {
      skip("nonLinearOrUnknown");
      continue;
    }
    const points = node.childIds.map((id) => doc.nodes[id]);
    original += points.length;
    if (points.length < 3 || points.length > 8192) {
      skip("length");
      continue;
    }
    const rows = points.map((p): [number, number] => [Number(p.attrs.time), Number(p.attrs.value)]);
    if (
      points.some(
        (p, i) =>
          !p.selfClosing ||
          p.tag !== "CCutsceneElementPropertyCurve" ||
          !p.attrs.guid ||
          !p.attrs.value?.trim() ||
          !p.attrs.time?.trim() ||
          !Number.isSafeInteger(rows[i][0]) ||
          !Number.isFinite(rows[i][1]) ||
          (i > 0 && rows[i][0] <= rows[i - 1][0]) ||
          Object.keys(p.attrs).some((k) => !["time", "value", "guid"].includes(k)),
      )
    ) {
      skip("customOrLinked");
      continue;
    }
    const pins = points.flatMap((p, i) =>
      i === 0 || i === points.length - 1 || protect.has(rows[i][0]) || refs.has(p.attrs.guid)
        ? [i]
        : [],
    );
    const keep = new Set(pins);
    for (let i = 1; i < pins.length; i++) {
      const a = pins[i - 1],
        b = pins[i];
      for (const j of reduceCurve(rows.slice(a, b + 1), tolerance)) keep.add(j + a);
    }
    if (ops.length + points.length - keep.size > 250) {
      skip("operationBudget");
      continue;
    }
    tracks++;
    points.forEach((p, i) => {
      if (!keep.has(i)) ops.push({ op: "keyframe.remove", keyframe: { guid: p.attrs.guid } });
    });
  }
  return { original, removed: ops.length, tracks, skipped, tolerance, operations: ops };
}

const tags = {
  materials: /^CCutscene(?:Node|Element)ModelMaterial$/,
  lighting: /^CCutscene(?:Node|Element)(?:ActiveLight|Light|EnvironmentLight)$/,
  effects:
    /^CCutscene(?:Node|Element)(?:HaloController|RTTChannel|ModelMaterial|ActorMsg|Fog|Fade|Light|Attachment|LookAt|Conversation|Sound|SoundGroup|MasterSound)$/,
};
export function inspectFx(
  doc: CutsceneDocument,
  domain: keyof typeof tags,
  time: number,
  offset = 0,
  limit = 100,
  quality?: number,
) {
  const selected = doc.nodes.filter((n) => tags[domain].test(n.tag));
  const ids = new Set(doc.nodes.map((n) => n.attrs.guid));
  const items = selected.slice(offset, offset + limit).map((n) => {
    const a = n.attrs,
      issues: string[] = [];
    const children = n.childIds.map((id) => doc.nodes[id]);
    const windows = children.filter(
      (x) => x.tag === "CCutsceneElementObject" || x.tag === "CCutsceneElementModelMaterial",
    );
    const childTracks = children.filter((x) => x.tag === "CCutsceneNodePropertyValue");
    const enabled = (x: typeof n) =>
      !["false", "0"].includes(x.attrs.enabled) && !["false", "0"].includes(x.attrs.visible);
    let active = enabled(n),
      anc = n;
    while (anc.parentId !== null) {
      anc = doc.nodes[anc.parentId];
      active &&= enabled(anc);
    }
    function inTime(x: typeof n) {
      const t = Number(x.attrs.start ?? 0);
      return (
        time >= t &&
        (!x.attrs.duration || x.attrs.lockedToEnd === "1" || time < t + Number(x.attrs.duration))
      );
    }
    active &&= inTime(n) && (!windows.length || windows.some((w) => enabled(w) && inTime(w)));
    if (a.lightGUID && a.lightGUID !== "0" && !ids.has(a.lightGUID))
      issues.push("LIGHT_GUID_UNRESOLVED");
    if (n.tag === "CCutsceneNodeLight") {
      if (
        Number(a.type ?? 1) !== 0 &&
        !(Number(a.range ?? a.attenuationFar) > Number(a.attenuationStart ?? 0))
      )
        issues.push("CHECK_ATTENUATION");
      if (a.shadowCasting === "1") issues.push("SHADOW_PREVIEW_APPROXIMATE");
    }
    if (n.tag === "CCutsceneNodeModelMaterial") {
      if (!a.modelMaterialModel && !a.modelMaterialActor) issues.push("MATERIAL_LINK_MISSING");
      if (!["Glaze", "Replacement"].includes(a.modelMaterialType))
        issues.push("MATERIAL_MODE_UNRESOLVED");
    }
    if (
      quality !== undefined &&
      (quality < Number(a.minimumLightLevel ?? 0) || quality > Number(a.maximumLightLevel ?? 4))
    )
      active = false;
    return {
      id: a.guid,
      name: a.name,
      kind: n.tag,
      parent: n.parentId === null ? undefined : doc.nodes[n.parentId].attrs.guid,
      active,
      properties: a,
      curves: childTracks.map((t) => ({ name: t.attrs.propertyName, count: t.childIds.length })),
      issues,
    };
  });
  return {
    domain,
    time,
    quality,
    scope:
      "Authored values and visibility windows. Evaluate filters, links and animation in preview.",
    sourceSha256: doc.sha256,
    total: selected.length,
    offset,
    items,
    engineValidated: false,
  };
}

async function compareFrames(
  workspace: CutsceneWorkspace,
  first: string,
  second: string,
  threshold: number,
) {
  const { default: sharp } = await import("sharp");
  const read = async (file: string) => {
    const src = await workspace.workspace.binary.read(file);
    if (!src.bytes.length || src.bytes.length > 32 * 1024 * 1024)
      throw Error("CUTSCENE_FRAME_SIZE");
    const buf = sharp(src.bytes, { limitInputPixels: 4096 * 2160 });
    const meta = await buf.metadata();
    if (meta.format !== "png" || (meta.pages ?? 1) !== 1) throw Error("CUTSCENE_FRAME_PNG");
    return buf.toColourspace("srgb").removeAlpha().raw().toBuffer({ resolveWithObject: true });
  };
  const a = await read(first),
    b = await read(second),
    { width, height } = a.info;
  if (width !== b.info.width || height !== b.info.height) throw Error("CUTSCENE_FRAME_DIMENSIONS");
  let abs = 0,
    square = 0,
    changedPixels = 0,
    maximum = 0;
  for (let i = 0; i < a.data.length; i += 3) {
    let peak = 0;
    for (let c = 0; c < 3; c++) {
      const v = Math.abs(a.data[i + c] - b.data[i + c]);
      peak = Math.max(peak, v);
      abs += v;
      square += v * v;
    }
    maximum = Math.max(maximum, peak);
    if (peak > threshold) changedPixels++;
  }
  return {
    first,
    second,
    width,
    height,
    threshold,
    changedPixels,
    changedFraction: changedPixels / (width * height),
    maximum,
    meanAbsoluteError: abs / a.data.length,
    rmse: Math.sqrt(square / a.data.length),
    engineValidated: false,
  };
}

export function registerEffects(server: McpServer, workspace: CutsceneWorkspace) {
  const file = z.string().min(1).max(1024);
  const text = (x: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(x) }] });
  const annotations = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
  for (const domain of ["materials", "lighting", "effects"] as const) {
    server.registerTool(
      "cutscene." + domain + ".inspect",
      {
        description:
          "Inspect authored " +
          domain +
          ", windows, tracks and issues in a local or staged cutscene. Time in native ticks.",
        annotations,
        inputSchema: z.object({
          file,
          time: z.int().nonnegative().default(0),
          offset: z.int().nonnegative().default(0),
          limit: z.int().min(1).max(250).default(100),
          quality: z.int().min(0).max(4).optional(),
        }),
      },
      async (a) =>
        text(
          inspectFx(
            (await workspace.open(a.file)).document,
            domain,
            a.time,
            a.offset,
            a.limit,
            a.quality,
          ),
        ),
    );
  }
  server.registerTool(
    "cutscene.compare_frames",
    {
      description:
        "Compare two workspace PNG frames at equal resolution in sRGB. Threshold is maximum channel delta per pixel.",
      annotations,
      inputSchema: z.object({
        first: file,
        second: file,
        threshold: z.int().min(0).max(255).default(8),
      }),
    },
    async (a) => text(await compareFrames(workspace, a.first, a.second, a.threshold)),
  );
  server.registerTool(
    "cutscene.optimize",
    {
      description:
        "Reduce plain numeric linear tracks. Tolerance is in each property's native units. Review the guarded apply plan or stage with dryRun=false and expectedSourceSha256.",
      annotations: { destructiveHint: false, openWorldHint: false },
      inputSchema: z.object({
        file,
        tolerance: z.number().nonnegative().default(0.0005),
        properties: z.array(z.string()).min(1).optional(),
        dryRun: z.boolean().default(true),
        expectedSourceSha256: z.string().optional(),
      }),
    },
    async (a) => {
      const { document } = await workspace.open(a.file);
      if (
        (!a.dryRun || a.expectedSourceSha256 !== undefined) &&
        a.expectedSourceSha256 !== document.sha256
      )
        throw Error("CUTSCENE_STALE_SOURCE");
      const { operations, ...summary } = planReduction(document, a.tolerance, a.properties);
      const apply = operations.length
        ? {
            file: a.file,
            operations,
            expectedSourceSha256: document.sha256,
            stage: true,
            dryRun: false,
          }
        : undefined;
      const result =
        !a.dryRun && apply ? await workspace.apply(a.file, operations, apply) : undefined;
      return text({
        ...summary,
        dryRun: a.dryRun,
        expectedSourceSha256: document.sha256,
        apply: a.dryRun ? apply : undefined,
        accepted: result?.accepted ?? true,
        staged: result?.staged ?? false,
        validation: result?.validation,
      });
    },
  );
}
