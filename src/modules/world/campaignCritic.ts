import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { Workspace } from "../../core/workspace.js";
import type { MissionArchitectureAudit } from "./missionArchitectureAudit.js";
import { inspectNativeFrame, nativeComparisonInput, nativeFramePair } from "./nativeComparison.js";
import { keyZoneFindings, validateKeyZoneFindings, writeKeyZoneSheet } from "./campaignKeyZones.js";
import type { WorldSpec } from "./plan.js";

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const file = z.string().min(1).max(512);
const atlasAxis = z.enum(["mission-route", "terrain", "encounters", "materials", "functional-props", "lighting", "storytelling", "map-edge"]);
const text = z.string().trim().min(12).max(1200);
const observations = z.array(z.object({
  axis: atlasAxis,
  title: z.string().trim().min(4).max(100),
  verdict: z.enum(["pass", "rework"]),
  frames: z.array(z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,31}$/)).min(1).max(12),
  observed: text,
  repair: text.optional(),
}).strict().refine(row => row.verdict === "pass" || row.repair, "Rework requires a repair instruction")).max(40);

export const campaignCriticInput = z.object({
  planId: hash,
  revision: hash,
  reference: z.object({ archive: file, revision: hash }).strict().optional(),
  frames: nativeComparisonInput.optional(),
  observations: observations.default([]),
  keyZones: keyZoneFindings.default([]),
  release: z.boolean().default(false),
}).strict().refine(input => !input.frames || input.reference, "Frame pairs require a pinned reference archive");
export const campaignRefinementInput = z.object({
  review: campaignCriticInput,
  candidatePlanId: hash,
}).strict();

type CriticInput = z.output<typeof campaignCriticInput>;
type Audit = MissionArchitectureAudit & { archiveSha256?: string; archiveComponentsVerified?: boolean };
export type CampaignCriticBuild = { archive: string; revision: string; scope?: string;
  archiveReopened?: boolean; architecture?: { audit: string } };

const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
async function readArchive(workspace: Workspace, filename: string, revision: string) {
  const resolved = workspace.resolveUserPath(filename);
  if (!/\.sc2map$/i.test(resolved)) throw Error("WORLD_CRITIC_EXPECTED_MAP");
  const bytes = await fs.readFile(resolved);
  if (digest(bytes) !== revision) throw Error("WORLD_CRITIC_ARCHIVE_CHANGED");
  return bytes;
}

type Frame = { id: string; kind: "full-map" | "matched-viewport" };
const closeViewAxes = new Set(["materials", "functional-props", "lighting", "storytelling"]);
const wideViewAxes = new Set(["mission-route", "map-edge"]);

export function campaignCriticDecision(technicalFailures: string[], frames: Frame[],
  notes: CriticInput["observations"]) {
  const byId = new Map(frames.map(frame => [frame.id, frame.kind]));
  const missing = atlasAxis.options.filter(axis => !notes.some(row => row.axis === axis));
  const insufficient = notes.filter(row => row.frames.some(id => !byId.has(id)) ||
    (closeViewAxes.has(row.axis) && !row.frames.some(id => byId.get(id) === "matched-viewport")) ||
    (wideViewAxes.has(row.axis) && !row.frames.some(id => byId.get(id) === "full-map")));
  if (insufficient.length) throw Error("WORLD_CRITIC_OBSERVATION_WITHOUT_MATCHED_VIEW: " + insufficient.map(row => row.title).join(", "));
  const rework = notes.filter(row => row.verdict === "rework");
  const missingViews = (["full-map", "matched-viewport"] as const).filter(kind => !frames.some(frame => frame.kind === kind));
  const status = technicalFailures.length || rework.length ? "revise" :
    missing.length || missingViews.length ? "needs_review" : "accepted";
  return { status, missing, missingViews, repairs: rework.map(({ axis, title, observed, repair, frames }) =>
    ({ axis, title, observed, repair: repair!, frames })) } as const;
}

export async function reviewCampaignBuild(workspace: Workspace, input: CriticInput,
  build: CampaignCriticBuild, key: (file: string) => string) {
  const archive = await readArchive(workspace, build.archive, input.revision);
  const technicalFailures: string[] = [];
  const audit: Audit | undefined = build.architecture && JSON.parse(await fs.readFile(
    workspace.resolveUserPath(build.architecture.audit), "utf8"));
  if (!audit || audit.archiveSha256 !== input.revision || !audit.archiveComponentsVerified || !build.archiveReopened)
    technicalFailures.push("Packed campaign terrain, architecture or placements were not verified on this revision.");
  else {
    for (const route of audit.journeys) for (const profile of route.options[0]?.profiles ?? [])
      if (!profile.passed && (route.required || route.requiredProfiles.includes(profile.profile)))
        technicalFailures.push(`Required journey ${route.id} failed for ${profile.profile}.`);
    for (const detour of audit.detours) if (detour.profiles.some(profile => !profile.passed))
      technicalFailures.push(`Detour ${detour.id} failed its access or shortcut check.`);
    for (const terrace of audit.terraceAccess) if (!terrace.passed)
      technicalFailures.push(`Terrace ${terrace.id} failed its ramp check.`);
    for (const court of audit.operationalCourts ?? [])
      if (!court.areaPassed || court.stations?.some(station => !station.passed) ||
          court.approaches.some(approach => approach.profiles.some(profile => !profile.passed)) ||
          court.finishes?.some(finish => !finish.passed)) technicalFailures.push(`Operational court ${court.id} failed.`);
  }
  if (input.reference) {
    if (input.reference.revision === input.revision) throw Error("WORLD_CRITIC_REFERENCE_EQUALS_CANDIDATE");
    await readArchive(workspace, input.reference.archive, input.reference.revision);
  }
  const frames = [];
  const evidenceKeys = new Set<string>();
  for (const pair of input.frames ?? []) {
    const [reference, candidate] = await Promise.all([
      inspectNativeFrame(workspace, pair.reference, input.reference!.revision),
      inspectNativeFrame(workspace, pair.candidate, input.revision),
    ]);
    if (reference.overview && (!reference.objectFilters?.units || !reference.objectFilters.doodads))
      throw Error("WORLD_CRITIC_FILTERED_OVERVIEW");
    const evidence = `${reference.sha256}:${candidate.sha256}`;
    if (evidenceKeys.has(evidence)) throw Error("WORLD_CRITIC_DUPLICATE_FRAME_PAIR");
    evidenceKeys.add(evidence);
    frames.push({ id: pair.id, title: pair.title, purpose: pair.purpose, ...nativeFramePair(reference, candidate) });
  }
  const baseDecision = campaignCriticDecision(technicalFailures, frames.map(frame => ({
    id: frame.id, kind: frame.reference.overview ? "full-map" : "matched-viewport",
  })), input.observations);
  const { zoneRepairs, missingZoneFindings } = validateKeyZoneFindings(frames, input.keyZones);
  const status = zoneRepairs.length ? "revise" :
    baseDecision.status === "accepted" && missingZoneFindings.length ? "needs_review" : baseDecision.status;
  const decision = { ...baseDecision, status } as const;
  const root = workspace.resolveUserPath(".sc2mcp-output/campaign-reviews");
  await fs.mkdir(root, { recursive: true });
  const directory = await fs.mkdtemp(path.join(root, "review-"));
  const sheet = await writeKeyZoneSheet(directory, input.frames ?? [], frames, input.keyZones,
    file => workspace.resolveUserPath(file));
  const artifact = input.release && decision.status === "accepted" ? path.join(directory, "Reviewed.SC2Map") : undefined;
  if (artifact) await fs.writeFile(artifact, archive, { flag: "wx" });
  const report = path.join(directory, "Review.json");
  await fs.writeFile(report, JSON.stringify({ schemaVersion: 1, planId: input.planId, revision: input.revision,
    reference: input.reference, ...decision, technicalFailures, frames, observations: input.observations, keyZones: input.keyZones, zoneRepairs, missingZoneFindings,
    ...(sheet && { keyZoneSheet: key(sheet) }),
    ...(artifact && { releasedArchive: key(artifact) }),
  }, null, 2));
  return { ...decision, revision: input.revision, technicalFailures, verifiedFrames: frames.length,
    zoneRepairs, missingZoneFindings, keyZoneSheet: sheet ? key(sheet) : null,
    releaseRequested: input.release, releasedArchive: artifact ? key(artifact) : null, report: key(report) };
}

export function assertCampaignRefinement(original: WorldSpec, candidate: WorldSpec) {
  const fixed = (spec: WorldSpec) => ({ mode: spec.mode, name: spec.name, seed: spec.seed, width: spec.width,
    height: spec.height, bounds: spec.playableBounds, starts: spec.starts, objective: spec.objective,
    phases: spec.architecture?.phases.map(({ id, front }) => ({ id, front })),
    assaults: spec.architecture?.firstLook?.stops.filter(stop => stop.kind === "assault").map(stop => stop.site),
    requiredJourneys: spec.architecture?.journeys.filter(journey => journey.required || journey.requiredProfiles.length)
      .map(({ id, profiles, requiredProfiles, profileRadii }) => ({ id, profiles, requiredProfiles, profileRadii })),
    detours: spec.architecture?.detours.map(({ id, profiles }) => ({ id, profiles })),
  });
  if (JSON.stringify(fixed(original)) !== JSON.stringify(fixed(candidate)))
    throw Error("WORLD_CRITIC_REFINEMENT_CHANGED_MISSION_CONTRACT");
}
