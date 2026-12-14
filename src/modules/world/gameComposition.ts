import { checkOperatorRun, type WorkTarget } from "./workplaceAccess.js";
import sharp from "sharp";
import type { ClusterEvidence } from "./sceneEvidence.js";
import { supportsCampaignFill } from "./regionalLighting.js";
import {holdFloor,measureHold,weakHold} from "./holdBoundary.js";
import { courtMarkings } from "./courtMarkings.js";
import { bendVerge, vergeFinish } from "./vergeFinish.js";
import { courtWear } from "./courtWear.js";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { Workspace } from "../../core/workspace.js";
import { assessLandscapeComposition } from "../../integrations/native/landscapeAssessment.js";
import { emptyMapBootstrap } from "../document/manifest.js";
import type { WorldSpec } from "./plan.js";

const digest = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
// Mission time, explored terrain and camera order can all affect a capture.
// Keep array order, including all route probes and actions before the views.
// The archive itself is checked separately so sibling builds are comparable.
export function gameProtocol(game: unknown, checks: readonly {id:string; evidence?:unknown}[] = []) {
  const versions = checks.filter(c => c.id === "game.build");
  if (versions.length > 1) throw Error("WORLD_GAME_AMBIGUOUS_BUILD");
  const observed = z.object({observed:z.string().trim().min(1)}).safeParse(versions[0]?.evidence);
  // A legacy run without an observed version can only pair with another unversioned run.
  const protocol = { game: game ?? null, build: observed.success ? observed.data.observed : null };
  return digest(JSON.stringify(protocol, (_key,value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(k=>[k,value[k]]))
      : value));
}
const hash = z.string().regex(/^[0-9a-f]{64}$/);
const movementManifest = z
  .object({
    points: z.record(z.string(), z.object({ x: z.number(), y: z.number() })),
    routes: z.array(
      z.object({
        id: z.string(),
        from: z.string(),
        to: z.string(),
        mobility: z.string(),
        type: z.string(),
        expected: z.string(),
        tolerance: z.number(),
        bidirectional: z.boolean(),
        required: z.boolean(),
      }),
    ),
  })
  .optional();
const reportSchema = z.object({
  jobId: z.string().optional(),
  state: z.literal("completed"),
  outcome: z.literal("passed"),
  sourceSha256: hash,
  manifest: z.object({
    map: z.string(),
    game: z.unknown().optional(),
  }),
  checks: z
    .array(z.object({ id: z.string(), status: z.string(), evidence: z.unknown().optional() }))
    .max(2048),
});
const capture = z.object({
  file: z.string(),
  sha256: hash,
  includeUI: z.literal(false),
  observed: z.object({
    target: z.object({ x: z.number(), y: z.number() }),
    distance: z.number().positive(),
    pitch: z.number(),
    yaw: z.number(),
  }),
});

// Pair only views from the same native run, projection and raster size.
// Coarse tone and local edge contrasts are independent review signals.
export async function viewSignature(png: Buffer) {
  const image = sharp(png, { limitInputPixels: 32 * 1024 * 1024 });
  const { width, height } = await image.metadata();
  if (!width || !height || width < 32 || height < 18) throw Error("WORLD_GAME_VIEW_TOO_SMALL");
  const luma = await image
    .resize(32, 18, { fit: "fill" })
    .greyscale()
    .removeAlpha()
    .raw()
    .toBuffer();
  const edges = [];
  for (let i = 0; i < luma.length; i++) {
    if (i % 32) edges.push(Math.abs(luma[i] - luma[i - 1]));
    if (i >= 32) edges.push(Math.abs(luma[i] - luma[i - 32]));
  }
  return { width, height, luma, edges };
}
type ViewSignature = Awaited<ReturnType<typeof viewSignature>>;
type View = { site: string; sha256: string; camera: z.output<typeof capture>["observed"] };
export function compareNativeViews(views: View[], signals: ViewSignature[]) {
  if (views.length !== signals.length) throw Error("WORLD_GAME_SIGNATURE_COUNT");
  const pairs = [];
  let incompatible = 0;
  for (let i = 0; i < views.length; i++)
    for (let j = i + 1; j < views.length; j++) {
      const a = views[i],
        b = views[j],
        p = signals[i],
        q = signals[j];
      if (a.site === b.site) continue;
      if (
        p.width !== q.width ||
        p.height !== q.height ||
        a.camera.yaw !== b.camera.yaw ||
        a.camera.pitch !== b.camera.pitch ||
        a.camera.distance !== b.camera.distance
      ) {
        incompatible++;
        continue;
      }
      const delta = (x: ArrayLike<number>, y: ArrayLike<number>) => {
        let sum = 0;
        for (let k = 0; k < x.length; k++) sum += Math.abs(x[k] - y[k]);
        return Math.round((100 * sum) / x.length) / 100;
      };
      const tone = delta(p.luma, q.luma),
        edges = delta(p.edges, q.edges);
      pairs.push({ sites: [a.site, b.site], tone, edges, identical: a.sha256 === b.sha256 });
    }
  pairs.sort((a, b) => a.tone + a.edges - b.tone - b.edges);
  return {
    checked: pairs.length,
    incompatible,
    duplicates: pairs.filter((p) => p.identical).length,
    closest: pairs.slice(0, 8),
    scope:
      "Within-run camera comparisons. Mean absolute differences in 32x18 luminance and adjacent contrasts. Lower means closer, not a verdict on originality.",
  };
}

async function inspectSingleRun(
  workspace: Workspace,
  report: string,
  revision: string,
  components: Record<string, string> | undefined,
  sites: { id: string; center: { x: number; y: number }; holdRadius?:number }[],
  importHashes: (file: string) => Promise<Record<string, string>>,
  workplaces: WorkTarget[] = [],
) {
  const file = workspace.resolveUserPath(report);
  const bytes = await fs.readFile(file);
  if (bytes.length > 16 * 1024 * 1024) throw Error("WORLD_GAME_REPORT_TOO_LARGE");
  const data = reportSchema.parse(JSON.parse(bytes.toString("utf8")));
  if (
    !data.checks.some((c) => c.id === "source.unchanged" && c.status === "passed") ||
    data.checks.some(
      (c) => c.status === "failed" || (c.id.startsWith("route:") && c.status !== "passed"),
    )
  )
    throw Error("WORLD_GAME_UNVERIFIED_RUN");
  const archive = workspace.resolveUserPath(data.manifest.map);
  const unchanged = async () => digest(await fs.readFile(archive)) === data.sourceSha256;
  if (!(await unchanged())) throw Error("WORLD_GAME_PROBE_STALE");
  if (data.sourceSha256 !== revision) {
    // Layout tests use a private copy with exactly one additional bootstrap.
    if (!components || !Object.keys(components).length)
      throw Error("WORLD_GAME_COMPONENTS_REQUIRED");
    const actual = await importHashes(data.manifest.map);
    if (
      Object.keys(actual).length !== Object.keys(components).length + 1 ||
      actual["MapScript.galaxy"] !== digest(emptyMapBootstrap) ||
      Object.entries(components).some(([key, value]) => actual[key] !== value) ||
      !(await unchanged())
    )
      throw Error("WORLD_GAME_PROBE_MISMATCH");
  }
  const views: (View & {
    width: number;
    height: number;
    id: string;
    hold?: ReturnType<typeof measureHold>;
    median: number;
    p99Luma?: number;
    findings: string[];
    sectors?: Sector[];
    repair: string | null;
  })[] = [];
  const signals: ViewSignature[] = [];
  for (const check of data.checks) {
    if (check.status !== "passed" || !check.id.startsWith("view:")) continue;
    const evidence = capture.parse(check.evidence);
    const photo = workspace.resolveUserPath(path.relative(workspace.root, evidence.file));
    if (path.dirname(photo) !== path.dirname(file)) throw Error("WORLD_GAME_VIEW_LOCATION");
    const png = await fs.readFile(photo);
    if (digest(png) !== evidence.sha256) throw Error("WORLD_GAME_VIEW_CHANGED");
    const { target } = evidence.observed;
    const site = sites.find((s) => Math.hypot(s.center.x - target.x, s.center.y - target.y) < 0.5);
    if (!site) continue;
    if (views.some((v) => v.site === site.id)) throw Error("WORLD_GAME_DUPLICATE_SITE " + site.id);
    const metrics = await assessLandscapeComposition(png);
    const signal=await viewSignature(png);
    signals.push(signal);
    const hold=site.holdRadius===undefined?undefined:measureHold(
      await sharp(png,{limitInputPixels:32*1024*1024}).toColourspace("srgb").removeAlpha().raw().toBuffer(),
      {width:signal.width,height:signal.height,camera:evidence.observed},site.center,site.holdRadius);
    const median = metrics.regions.map((r) => r.medianLuma).sort((a, b) => a - b)[4];
    views.push({
      width: signals.at(-1)!.width,
      height: signals.at(-1)!.height,
      site: site.id,
      id: check.id,
      sha256: evidence.sha256,
      camera: evidence.observed,
      median,
      p99Luma: metrics.p99Luma,
      ...(hold && {hold}),
      findings: [...metrics.findings,...(hold?.status==="weak"?[weakHold]:[])],
      sectors: metrics.regions,
      repair: median < 32 ? "review_focal_light" : null,
    });
  }
  if (!views.length) throw Error("WORLD_GAME_NO_SITE_VIEWS");
  return {
    views,
    operatorChecks: checkOperatorRun(
      workplaces,
      workplaces.length ? movementManifest.parse(data.manifest.game) : undefined,
      data.checks,
    ),
    visualPairs: compareNativeViews(views, signals),
    missingSites: sites.filter((s) => !views.some((v) => v.site === s.id)).map((s) => s.id),
    unresolvedChecks: data.checks
      .filter((c) => c.status !== "passed")
      .map(({ id, status }) => ({ id, status })),
    jobId: data.jobId,
    reportSha256: digest(bytes),
    protocolSha256: gameProtocol(data.manifest.game, data.checks),
    testedRevision: data.sourceSha256,
    revision,
    routeChecks: data.checks.filter(c=>c.id.startsWith("route:")&&!c.id.endsWith(":cleanup")).length,
    scope: "Camera tone and visible hold boundaries. Neither art acceptance nor a route verdict.",
  };
}

type Run = Awaited<ReturnType<typeof inspectSingleRun>>;
type Observation = Pick<Run, "views" | "reportSha256" | "jobId" | "testedRevision" | "revision" | "protocolSha256">;
export function repeatEvidence(first: Observation, next: Observation) {
  if (
    !first.jobId ||
    !next.jobId ||
    first.jobId === next.jobId ||
    first.reportSha256 === next.reportSha256
  )
    throw Error("WORLD_GAME_REPEAT_SAME_RUN");
  if (first.revision !== next.revision || first.testedRevision !== next.testedRevision)
    throw Error("WORLD_GAME_REPEAT_REVISION");
  if (first.protocolSha256 !== next.protocolSha256) throw Error("WORLD_GAME_REPEAT_PROTOCOL");
  if (first.views.length !== next.views.length) throw Error("WORLD_GAME_REPEAT_SITES");
  const deficit = (v: Run["views"][number]) =>
    Math.max(0, 32 - v.median) + Number(v.findings.includes("little_spatial_detail_variation")) + Number(v.findings.includes(weakHold));
  let lower = 0,
    upper = 0;
  const stable = first.views.map((a) => {
    const b = next.views.find((v) => v.site === a.site);
    if (
      !b ||
      a.id !== b.id ||
      a.width !== b.width ||
      a.height !== b.height ||
      JSON.stringify(a.camera) !== JSON.stringify(b.camera)
    )
      throw Error("WORLD_GAME_REPEAT_CAMERA " + a.site);
    lower += Math.min(deficit(a), deficit(b));
    upper += Math.max(deficit(a), deficit(b));
    return {
      ...a,
      // Never infer highlight headroom from only the darker run.
      ...(a.p99Luma !== undefined && b.p99Luma !== undefined
        ? { p99Luma: Math.max(a.p99Luma, b.p99Luma) }
        : { p99Luma: undefined }),
      sectors: a.sectors?.flatMap((s) => {
        const other = b.sectors?.find((t) => t.row === s.row && t.column === s.column);
        return other
          ? [
              {
                ...s,
                ...(s.medianLuma !== undefined && other.medianLuma !== undefined
                  ? { medianLuma: Math.max(s.medianLuma, other.medianLuma), minimumLuma:Math.min(s.medianLuma,other.medianLuma) }
                  : { medianLuma: undefined }),
                edgeContrast: Math.max(s.edgeContrast, other.edgeContrast),
                tonalRange: Math.max(s.tonalRange, other.tonalRange),
              },
            ]
          : [];
      }),
      repair: a.repair === b.repair ? a.repair : null,
      confirmedHold: a.hold?.status==="weak" && b.hold?.status==="weak" && a.hold.radius===b.hold.radius,
      findings: a.findings.filter((f) => b.findings.includes(f)),
    };
  });
  const unstable = first.views
    .filter((a) => {
      const b = next.views.find((v) => v.site === a.site)!;
      return (
        a.repair !== b.repair ||
        [...new Set([...a.findings, ...b.findings])].some(
          (f) => a.findings.includes(f) !== b.findings.includes(f),
        )
      );
    })
    .map((a) => a.site);
  return { lower, upper, stable, unstable };
}

export async function inspectGameComposition(
  ...args: [...Parameters<typeof inspectSingleRun>, repeatReport?: string]
) {
  const [workspace, report, revision, components, sites, importHashes, workplaces, repeatReport] =
    args;
  const first = await inspectSingleRun(
    workspace,
    report,
    revision,
    components,
    sites,
    importHashes,
    workplaces,
  );
  if (!repeatReport) return { ...first, repeat: undefined };
  const next = await inspectSingleRun(
    workspace,
    repeatReport,
    revision,
    components,
    sites,
    importHashes,
    workplaces,
  );
  if (
    first.missingSites.length ||
    next.missingSites.length ||
    [...first.operatorChecks, ...next.operatorChecks].some((o) => !o.confirmed)
  )
    throw Error("WORLD_GAME_REPEAT_INCOMPLETE");
  return { ...first, repeat: { ...repeatEvidence(first, next), run: next } };
}

// Only use a prior material trial when even its best observed deficit
// cannot beat the worst original. Never trust a score from a saved summary.
type ComparedGame = Pick<Run,"views"|"protocolSha256"|"revision"|"jobId"> & {
  repeat?: {lower:number;upper:number;run:Pick<Run,"jobId">};
};
function comparableTrials(original:ComparedGame, trial:ComparedGame) {
  const a=original.repeat,b=trial.repeat;
  if (!a || !b || !original.protocolSha256 || original.protocolSha256!==trial.protocolSha256 ||
      original.revision===trial.revision || !original.views.length ||
      original.views.length!==trial.views.length) return false;
  const jobs=[original.jobId,a.run.jobId,trial.jobId,b.run.jobId];
  if (!jobs.every(Boolean) || new Set(jobs).size!==4) return false;
  return original.views.every(v=>{
    const t=trial.views.find(u=>u.site===v.site);
    return t && t.id===v.id && t.width===v.width && t.height===v.height &&
      JSON.stringify(t.camera)===JSON.stringify(v.camera);
  });
}

export function exhaustedSurface(original:ComparedGame, trial:ComparedGame) {
  return comparableTrials(original,trial) && trial.repeat!.lower >= original.repeat!.upper;
}

// Compare only the affected scenes. An unstable detail score at another
// camera must not hide an unchanged or improved accent.
type PairedGame = Awaited<ReturnType<typeof inspectGameComposition>>;
export function exhaustedAccents(original:PairedGame,trial:PairedGame,sites:string[]) {
  if (!sites.length || !original.repeat || !trial.repeat || !comparableTrials(original,trial)) return false;
  return sites.every(site=>{
    const values=[original,original.repeat!.run,trial,trial.repeat!.run]
      .map(run=>run.views.find(v=>v.site===site));
    if(!values.every(v=>v?.findings.includes("little_spatial_detail_variation")))return false;
    const [a,b,c,d]=values.map(v=>Math.max(0,32-v!.median));
    return Math.min(c,d)>=Math.max(a,b);
  });
}

type LightView = { site: string; repair: string | null; median?: number; p99Luma?: number };

export function lightRepair(spec: WorldSpec, views: LightView[], repeat?: LightView[]) {
  const candidate = structuredClone(spec);
  const architecture = candidate.architecture;
  if (!architecture?.referenceMode) throw Error("WORLD_REPAIR_NEEDS_SCENE_PLAN");
  const lights = (architecture.localLights ??= []);
  const changes = [];
  for (const { site, repair } of views) {
    const scene = architecture.sites[site];
    if (!repair || !scene?.composition || !scene.view || lights.length >= 40) continue;
    const { target, from } = scene.view;
    const at = { x: target.x * 0.75 + from.x * 0.25, y: target.y * 0.75 + from.y * 0.25 };
    if (lights.some((light) => Math.hypot(light.at.x - at.x, light.at.y - at.y) < 5)) continue;
    const purpose = "Focal light for " + site;
    lights.push({ actor: "LightOmniWhiteLarge", at, heightAboveGround: 2, purpose });
    changes.push({ site, at, purpose });
  }
  if (!changes.length) {
    // A global change needs paired evidence for every authored camera, even
    // when only one approach remains dim after the initial lighting pass.
    if (architecture.exposureRepair && !architecture.ambientRepair && repeat && supportsCampaignFill(candidate)) {
      const expected = Object.keys(architecture.sites).filter(id => architecture.sites[id].view);
      const headroom = (run: LightView[]) => run.length === expected.length &&
        expected.every(site => run.some(v => v.site === site && v.median !== undefined &&
          v.median < 80 && v.p99Luma !== undefined && v.p99Luma < 160));
      const dim = views.filter(v => v.repair === "review_focal_light" && (v.median ?? 255) < 32 &&
        repeat.some(b => b.site === v.site && b.repair === v.repair && (b.median ?? 255) < 32) &&
        lights.some(l => l.purpose === "Focal light for " + v.site));
      if (expected.length >= 2 && headroom(views) && headroom(repeat) && dim.length) {
        const floor = Math.min(...dim.map(v => Math.max(v.median!, repeat.find(b => b.site === v.site)!.median!)));
        // Aim six luma levels above the dark threshold. The response is
        // engine-dependent, so only another game pair can confirm this trial.
        const gain = Math.min(1.35, Math.ceil((32 + 6) * 100 / Math.max(1, floor)) / 100);
        architecture.ambientRepair = gain;
        changes.push({ site: "all", purpose: "Check diffuse fill across paired cameras", gain });
        return { candidate, changes };
      }
    }
    // Escalate once only when a local correction has already been tested and several views remain dark.
    const dark = views.filter((v) => v.repair);
    if (
      architecture.exposureRepair ||
      new Set(dark.map((v) => v.site)).size < 2 ||
      !supportsCampaignFill(candidate) ||
      !dark.every((v) => lights.some((light) => light.purpose === "Focal light for " + v.site))
    )
      throw Error("WORLD_REPAIR_NO_NEW_CHANGE");
    architecture.exposureRepair = 1.5;
    changes.push({ site: "all", purpose: "Review all cameras after raising ambient fill" });
  }
  architecture.localLights = lights;
  return { candidate, changes };
}

// Add a measured, role-specific foreground anchor. The normal placement solver checks the
// complete model footprint, route, court and neighbouring groups again on the rebuilt surface.
export function reduceAccents(
  candidate: WorldSpec,
  failed: string[],
  attempt: number,
  targeted: string[] = [],
) {
  const changes = [];
  for (const zone of candidate.zones) {
    const group = zone.decorGroups?.find((g) => g.afterDressing && failed.includes(g.id));
    if (!group || !/^(?:Accent|Spire)[0-9]+$/.test(group.id)) continue;
    const before = group.members.map((m) => m.actor);
    if (attempt === 0 && group.members.length > 1) {
      group.members = group.members.slice(-1);
    } else if (attempt === 1 && group.placement.kind === "anchor") {
      if (targeted.includes(group.id)) {
        group.placement.offset.y *= 0.82;
        group.placement.offset.x *= 0.82;
        group.placement.heading = (group.placement.heading + 180) % 360;
      } else {
        group.placement.offset.x *= -1;
        group.placement.offset.y *= -1;
      }
    } else {
      zone.decorGroups = zone.decorGroups!.filter((g) => g !== group);
      if (!zone.decorGroups.length) delete zone.decorGroups;
    }
    changes.push({
      site: zone.id,
      id: group.id,
      before,
      after: zone.decorGroups?.find((g) => g === group)?.members.map((m) => m.actor) ?? [],
      reason: "insufficient clearance",
      attempt,
    });
  }
  return changes;
}

type Sector = {
  row: number;
  column: number;
  edgeContrast: number;
  tonalRange: number;
  medianLuma?: number;
  minimumLuma?: number;
};
type Framing = {
  site: string;
  findings: string[];
  confirmedHold?:boolean;
  sectors?: Sector[];
  camera?: View["camera"];
  width?: number;
  height?: number;
};

// Native game yaw zero looks east (+X up and +Y left in the image). Use the inner edge of the quiet flank
// as a search preference only. Terrain relief and model extents still need
// the normal placement solver and a fresh game capture.
export function quietFlank(v: Framing, landmark?: { x: number; y: number }, rank = 0) {
  const c = v.camera;
  if (
    !c ||
    !v.width ||
    !v.height ||
    c.yaw !== 0 ||
    Math.abs(c.pitch - 55) > 1 ||
    Math.abs(c.distance - 28) > 1 ||
    Math.abs(v.width / v.height - 16 / 9) > 0.04 ||
    v.sectors?.length !== 9
  )
    return;
  const anchor = (s: Sector) => ({ x: (1 - s.row) * 4.5, y: (1 - s.column) * 7.5 });
  const cost = (s: Sector) => {
    const { x, y } = anchor(s);
    return (
      s.edgeContrast +
      s.tonalRange * 0.015 +
      (landmark ? Math.max(0, 8 - Math.hypot(x - landmark.x, y - landmark.y)) * 0.28 : 0)
    );
  };
  const choices = v.sectors
    .filter((s) => s.column !== 1)
    .sort((a, b) => cost(a) - cost(b) || a.row - b.row || a.column - b.column);
  const target = choices[rank];
  if (!target) return;
  return {
    row: target.row,
    column: target.column,
    edgeContrast: target.edgeContrast,
    tonalRange: target.tonalRange,
    offset: anchor(target),
  };
}
export function alternateFlanks(v:Framing,landmark?:{x:number;y:number}) {
  const dim=(s:{row:number;column:number})=>{
    const level=v.sectors?.find(t=>t.row===s.row && t.column===s.column)?.medianLuma;
    return level===undefined ? 2 : Number(level<32);
  };
  return Array.from({length:5},(_,i)=>quietFlank(v,landmark,i+1))
    .filter(s=>!!s).sort((a,b)=>dim(a)-dim(b));
}

export function compositionRepair(
  spec: WorldSpec,
  views: Framing[],
  layout?: import("./plan.js").WorldLayout,
  allowVertical = true,
  preferDressing = false,
  accentRank = 0,
  clusters:readonly ClusterEvidence[] = [],
  rimOnly=false,
) {
  const sceneAccentsStage = repairSceneAccents(spec, views, layout, allowVertical, preferDressing, accentRank, clusters, rimOnly);
  if (sceneAccentsStage.done) return sceneAccentsStage.result;
  const sceneSilhouettesStage = repairSceneSilhouettes(sceneAccentsStage.value);
  if (sceneSilhouettesStage.done) return sceneSilhouettesStage.result;
  const { candidate } = sceneSilhouettesStage.value;
  const changes = [];   if (layout) {
    for (const v of views) {
      const site = candidate.architecture.sites[v.site];
      const sector = quietFlank(v);
      const zone = layout.zones.find((z) => z.id === v.site);
      if (
        !v.findings.includes("little_spatial_detail_variation") ||
        !site?.composition ||
        !sector ||
        !zone ||
        !v.camera ||
        Math.hypot(zone.center.x - v.camera.target.x, zone.center.y - v.camera.target.y) > 0.5
      )
        continue;
      const marks = vergeFinish(candidate, layout, v.site, sector.offset);
      if (!marks.length) continue;
      (candidate.siteContours ??= []).push(...marks);
      changes.push({
        site: v.site,
        id: marks[0].id,
        actors: [],
        role: site.composition.role,
        marks: marks.map((m) => m.id),
      });
    }
  }
  if (!changes.length) {
    for (const v of views) {
      const zone = candidate.zones.find((z) => z.id === v.site);
      const site = candidate.architecture.sites[v.site];
      if (
        !zone ||
        zone.courtMarkings ||
        !zone.decorGroups?.some((g) => g.afterDressing) ||
        !site?.composition?.frontage ||
        !site.actionArea ||
        !v.camera ||
        !quietFlank(v) ||
        !v.findings.includes("little_spatial_detail_variation") ||
        Math.hypot(v.camera.target.x - site.actionArea.x, v.camera.target.y - site.actionArea.y) >
          0.5
      )
        continue;
      const preview = courtMarkings(candidate, v.site, () => true);
      if (!preview.length) continue;
      zone.courtMarkings = true;
      changes.push({
        site: v.site,
        id: "CourtMarkings" + candidate.zones.indexOf(zone),
        actors: ["Decal"],
        role: site.composition.role,
        purpose: "Mark " + site.composition.role + " approach",
      });
    }
  }
  if (!changes.length) {
    // After a prop pass, a confirmed dark doorway can justify one practical
    // light. Never brighten an entire scene merely to alter a contrast score.
    const lights = candidate.architecture.localLights ?? [];
    for (const v of views) {
      const zone = candidate.zones.find((z) => z.id === v.site);
      const site = candidate.architecture.sites[v.site];
      if (
        !zone?.landmark ||
        !site?.composition ||
        !site.view ||
        lights.length >= 40 ||
        !v.findings.includes("little_spatial_detail_variation") ||
        !v.camera ||
        !quietFlank(v) ||
        !zone.decorGroups?.some((g) => g.afterDressing) ||
        !/(Hut|House|Storage|Depot|Station|Bunker|Garage|Barracks|Factory|Hangar|Warehouse)/i.test(
          zone.landmark.actor,
        )
      )
        continue;
      const { x, y } = zone.landmark.offset,
        center = v.camera.target,
        target = site.view.target;
      const distance = Math.hypot(x, y);
      if (
        distance < 4 ||
        Math.abs(x) > 7.5 ||
        Math.abs(y) > 10 ||
        Math.hypot(target.x - center.x - x, target.y - center.y - y) > 0.5
      )
        continue;
      const row = x > 2.5 ? 0 : x < -2.5 ? 2 : 1,
        column = y > 4 ? 0 : y < -4 ? 2 : 1;
      const region = v.sectors?.find((s) => s.row === row && s.column === column);
      if (!region || region.medianLuma === undefined || region.medianLuma >= 32) continue;
      const at = { x: target.x - (x * 1.6) / distance, y: target.y - (y * 1.6) / distance };
      const purpose = "Entry light for " + v.site;
      if (lights.some((l) => l.purpose === purpose || Math.hypot(at.x - l.at.x, at.y - l.at.y) < 5))
        continue;
      const actor = "LightOmniYellow";
      lights.push({ actor, at, heightAboveGround: 2, purpose });
      candidate.architecture.localLights = lights;
      const offset = { x: at.x - center.x, y: at.y - center.y };
      changes.push({
        site: v.site,
        id: "EntryLight" + candidate.zones.indexOf(zone),
        actors: [actor],
        offset,
        role: site.composition.role,
        sector: { ...region, offset },
        purpose,
      });
    }
  }
  if (!changes.length) throw Error("WORLD_REPAIR_NO_NEW_CHANGE");
  return { candidate, changes };
}

// Always probe the intact measured run before sacrificing the main silhouette.
// A generated accent has at most two members and six eligible side sectors.
type Accent = NonNullable<WorldSpec["zones"][number]["decorGroups"]>[number];
export function accentOptions(view: Framing, group: Accent, landmark?: { x: number; y: number }) {
  if (!group.afterDressing || group.placement.kind !== "anchor" || group.members.length > 2)
    return [];
  const sectors = Array.from({ length: 6 }, (_, i) => quietFlank(view, landmark, i)).filter(
    (s) => !!s,
  );
  const variants = [];
  const sets =
    group.members.length === 2
      ? [group.members, ...group.members.map((m) => [m])]
      : [group.members];
  for (const members of sets) {
    for (const sector of sectors) {
      // Point the second member towards the middle of the frame, or along the flank.
      const along = sector.row === 0 ? 180 : 0;
      const inward = sector.column === 0 ? -90 : 90;
      for (const heading of members.length === 1 ? [along] : [along, inward, (along + 180) % 360]) {
        variants.push({
          sector,
          members,
          placement: { kind: "anchor" as const, offset: { ...sector.offset }, heading },
        });
      }
    }
  }
  return variants;
}

export function verticalPalette(role: string, zone: WorldSpec["zones"][number]) {
  const choices: Record<string, string[]> = {
    forest: ["AgriaTree", "RockTower", "ChiseledRock"],
    laboratory: ["WaterTankTall", "PowerLine", "Floodlight"],
    loading: ["LandingTower", "Floodlight", "PowerLine"],
    city: ["PowerLine", "Floodlight"],
    base: ["LandingTower", "PowerLine", "Floodlight"],
    transition: ["AgriaTree", "ChiseledRock"],
  };
  return (choices[role] ?? []).filter((a) => zone.actors.includes(a) && a !== zone.landmark?.actor);
}

// Keep roots on the flank and leave headroom for the crown in an east-facing view.
export function verticalTrials(
  view: Framing,
  actors: string[],
  landmark?: { x: number; y: number },
) {
  const sectors = Array.from({ length: 6 }, (_, i) => quietFlank(view, landmark, i)).filter(
    (s) => !!s,
  );
  return actors.flatMap((actor) =>
    sectors.map((s) => {
      const offset = { x: [2.5, -1, -4][s.row], y: Math.sign(s.offset.y) * 6.25 };
      return {
        sector: { ...s, offset },
        placement: { kind: "anchor" as const, offset, heading: s.column === 0 ? 270 : 90 },
        members: [{ actor, count: 1, variation: 0, rotationOffset: 0 }],
      };
    }),
  );
}


function repairSceneAccents(
  spec: WorldSpec,
  views: Framing[],
  layout?: import("./plan.js").WorldLayout,
  allowVertical = true,
  preferDressing = false,
  accentRank = 0,
  clusters:readonly ClusterEvidence[] = [],
  rimOnly=false,) {
  const copy = structuredClone(spec);
  if (!copy.architecture?.referenceMode) throw Error("WORLD_REPAIR_NEEDS_SCENE_PLAN");const candidate = {...copy,architecture:copy.architecture};
  const surfaceChanges = [];
  if(layout && !accentRank && !preferDressing){
    for(const v of views){
      if(!v.confirmedHold || !v.findings.includes(weakHold))continue;
      const zone=candidate.zones.find(z=>z.id===v.site);
      const center=layout.zones.find(z=>z.id===v.site)?.center;
      const floor=center&&holdFloor(candidate,v.site,center);
      if(!zone||zone.holdApron||!floor)continue;
      zone.holdApron=rimOnly?"rim":true;
      surfaceChanges.push({site:v.site,id:"Hold"+candidate.zones.indexOf(zone)+(rimOnly?"G1":"G0"),actors:[] as string[],...floor,
        ...(rimOnly&&{core:"unchanged",reference:{...floor.reference,innerContacts:floor.reference.outerContacts}})});
    }
    if(surfaceChanges.length)return { done: true as const, result: {candidate,changes:surfaceChanges} };
  }
  // Confirmed dim scenes need light first. Once lit, try a measured pair
  // on the quiet readable flank before changing the road material again.
  if (accentRank <= 1 && allowVertical && clusters.length) {
    for (const v of views) {
      if (!v.findings.includes("little_spatial_detail_variation")) continue;
      const c=candidate.architecture.sites[v.site]?.composition;
      const zone=candidate.zones.find(z=>z.id===v.site);
      if (!zone || c?.evidence!=="measured" || !["transition","forest"].includes(c.role) ||
          zone.decorGroups?.length) continue;
      const pair=clusters.find(p=>p.source===c.source && p.revision===c.revision &&
        zone.actors.includes(p.actor) && zone.landmark?.actor!==p.actor);
      if(!pair) continue;
      const sector=Array.from({length:6},(_,i)=>quietFlank(v,zone.landmark?.offset,i)).find(s=>
        s && (v.sectors?.find(t=>t.row===s.row&&t.column===s.column)?.minimumLuma??0)>=32);
      if(!sector)continue;
      const id="Accent"+candidate.zones.indexOf(zone);
      if(candidate.zones.some(z=>z.decorGroups?.some(g=>g.id===id)))continue;
      const actors=pair.variants.map(()=>pair.actor);
      const offset={...sector.offset};
      // After a verified unsuccessful run along the viewing direction,
      // separate the silhouettes laterally using the survey pivot spacing.
      const lateral = accentRank === 1;
      const heading = lateral ? (sector.column===0 ? -90 : 90) : (sector.row===0?180:0);
      zone.decorGroups=[{
        id,afterDressing:true,placement:{kind:"anchor",offset,heading},
        ...(lateral && {minPivotDistance:Math.max(.1,pair.distance)}),
        formation:"run",gap:Math.min(.6,Math.max(.1,pair.distance*.12)),tolerance:3,
        members:pair.variants.map((variation,i)=>({actor:pair.actor,variation,count:1,
          rotationOffset:i ? pair.turn : 0})),
      }];
      surfaceChanges.push({site:v.site,id,actors,offset,role:c.role,sector,pair});
    }
    if(surfaceChanges.length)return { done: true as const, result: {candidate,changes:surfaceChanges} };
  }
  // Keep the first intervention independent of the shared prop budget.
  // Terrain wear and new actors must be judged on separate revisions.
  for (const v of views) {
    if (!v.findings.includes("little_spatial_detail_variation")) continue;
    const site = candidate.architecture.sites[v.site];
    if (!site?.composition) continue;
    if (preferDressing) continue;
    const marks = courtWear(candidate, v.site);
    if (marks.length) {
      candidate.siteContours!.push(...marks);
      surfaceChanges.push({
        site: v.site,
        id: marks[0].id,
        actors: [],
        role: site.composition.role,
        marks: marks.map((m) => m.id),
      });
    }
  }
  if (surfaceChanges.length) return { done: true as const, result: { candidate,changes:surfaceChanges } };
  // Keep the road, clearances and distant ground unchanged. Only a
  // previously measured bend may try a contrasting contact material.
  if (!preferDressing && layout) {
    for (const v of views) {
      const c = candidate.architecture.sites[v.site]?.composition;
      if (c?.roadVerge !== "contact" || !v.findings.includes("little_spatial_detail_variation")) continue;
      const previous = bendVerge(candidate,layout,v.site);
      if (!previous) continue;
      c.roadVerge = "trim";
      const next = bendVerge(candidate,layout,v.site);
      if (!next || next.material === previous.material) {
        c.roadVerge = "contact";
        continue;
      }
      surfaceChanges.push({
        site:v.site,id:"Verge"+candidate.zones.findIndex(z=>z.id===v.site)+"G1",
        actors:[],role:c.role,source:c.source,from:previous.material,to:next.material,
        purpose:"Separate the road shoulder from the surrounding ground at the bend",
      });
    }
    if (surfaceChanges.length) return { done: true as const, result: {candidate,changes:surfaceChanges} };
  }
  return { done: false as const, value:  { views, candidate, preferDressing, accentRank, allowVertical, layout } };
}

function repairSceneSilhouettes(stageInput: Extract<ReturnType<typeof repairSceneAccents>, {done:false}>["value"]) {
  const { views, candidate, preferDressing, accentRank, allowVertical, layout } = stageInput;
  const silhouetteChanges = [];   const palettes: Record<string, string[]> = {
    forest: ["AgriaTree", "AgriaShrub", "Brambles", "AgriaUnderbrush", "RockSmall"],
    city: ["Floodlight", "PortZionBarrel", "SignsWarning", "PortZionTires"],
    loading: ["PipesStack", "BraxisAlphaBarrels", "LandingLights"],
    base: ["SupplyTanks", "SignsWarning", "PipesShort"],
    transition: ["AgriaCrops", "AgriaShrub", "RockSmall"],
    laboratory: ["WaterTank", "ValhallaCabinet", "CableLight", "SupplyTanks"],
  };
  for (const v of views) {
    if (!v.findings.includes("little_spatial_detail_variation")) continue;
    const site: NonNullable<WorldSpec["architecture"]>["sites"][string] =
      candidate.architecture.sites[v.site];
    const zone = candidate.zones.find((z) => z.id === v.site);
    if (!site?.composition || !zone) continue;
    if (
      zone.decorGroups?.length &&
      (!site.composition.frontage ||
        zone.decorGroups.length >= 16 ||
        zone.decorGroups.some((g) => g.afterDressing))
    )
      continue;
    const role = site.composition.role;
    // A material-only trial can be imperceptible. On its alternate branch
    // use props already authorized in the local palette and the measured flank.
    let sector = quietFlank(v, zone.landmark?.offset);
    const alternatives:Record<string,string[]> = {
      loading: ["ValhallaCabinet","PortZionBarrel","PipesSmallCorner","SignsWarning"],
      transition: ["ChiseledRock","BrokenRocks","RockSmall"],
    };
    const fallback=preferDressing && sector && site.composition.evidence==="measured" ?
      alternatives[role] : undefined;
    let actors = (fallback?[...new Set([...fallback,...(palettes[role]??[])])]:palettes[role])
      ?.filter((a) => zone.actors.includes(a) && a !== zone.landmark?.actor)
      .slice(0, 2);
    if (!actors?.length) continue;
    if (accentRank) {
      // Prefer a new silhouette at a readable flank. Do not spend a new
      // attempt merely reversing the same pair on the same patch.
      if (!sector || site.composition.evidence !== "measured") continue;
      const options = role === "transition"
        ? ["ChiseledRockLarge","ShearedRocksDesert","RockLarge","Spires"]
        : [...verticalPalette(role,zone),...(alternatives[role]??[]),...(palettes[role]??[])];
      const available=[...new Set(options)].filter(a=>zone.actors.includes(a) &&
        a!==zone.landmark?.actor && !actors!.includes(a));
      const actor=available[accentRank-1];
      if (!actor) continue;
      const choices=alternateFlanks(v,zone.landmark?.offset);
      sector=choices[(accentRank-1)%choices.length];
      if (!sector) continue;
      actors=[actor];
    }
    const sign = sector ? Math.sign(sector.offset.x) : (zone.landmark?.offset.x ?? -1) < 0 ? 1 : -1;
    const offset = sector ? { ...sector.offset } : { x: sign * 5, y: 2 };
    const id = "Accent" + candidate.zones.indexOf(zone);
    if (candidate.zones.some((z) => z.decorGroups?.some((g) => g.id === id))) continue;
    zone.decorGroups = [
      ...(zone.decorGroups ?? []),
      {
        id,
        afterDressing: true,
        placement: {
          kind: "anchor",
          offset,
          heading: sector ? (sector.row === 0 ? 180 : 0) : sign * 25,
        },
        formation: "run",
        gap: 0.25,
        tolerance: sector ? 3 : 8,
        members: actors.map((actor) => ({ actor, variation: 0, count: 1, rotationOffset: 0 })),
      },
    ];
    silhouetteChanges.push({ site: v.site, id, actors, offset, role, ...(sector && { sector }) });
  }
  if (accentRank && !silhouetteChanges.length) throw Error("WORLD_REPAIR_NO_NEW_CHANGE");
  if (allowVertical && !silhouetteChanges.length && layout) {
    for (const v of views) {
      const zone = candidate.zones.find((z) => z.id === v.site);
      const center = layout.zones.find((z) => z.id === v.site)?.center;
      const role = candidate.architecture.sites[v.site]?.composition?.role;
      if (
        !zone ||
        !center ||
        !role ||
        !v.camera ||
        !v.findings.includes("little_spatial_detail_variation") ||
        Math.hypot(center.x - v.camera.target.x, center.y - v.camera.target.y) > 0.5 ||
        !zone.decorGroups?.some((g) => g.afterDressing) ||
        zone.decorGroups.length >= 16
      )
        continue;
      const id = "Spire" + candidate.zones.indexOf(zone);
      if (candidate.zones.some((z) => z.decorGroups?.some((g) => g.id === id))) continue;
      const actors = verticalPalette(role, zone);
      const first = verticalTrials(v, actors, zone.landmark?.offset)[0];
      if (!first) continue;
      const { placement, sector, members } = first;
      zone.decorGroups.push({
        id,
        afterDressing: true,
        placement,
        formation: "run",
        gap: 0.25,
        tolerance: 1.75,
        members,
      });
      silhouetteChanges.push({
        site: v.site,
        id,
        actors: [members[0].actor],
        offset: placement.offset,
        role,
        sector,
      });
    }
  }
  if (silhouetteChanges.length) return { done: true as const, result: { candidate, changes: silhouetteChanges } };
  return { done: false as const, value:  { candidate } };
}
