import type * as z from "zod/v4";
import { ReplanAccents, type RetryAccent } from "./accentTrials.js";
import { addedGroups } from "./atlasGroups.js";
import { assertCampaignRefinement, campaignRefinementInput } from "./campaignCritic.js";
import { CourtMarkingConflict, dropCourtTrial } from "./courtMarkings.js";
import {
  accentOptions,
  compositionRepair,
  exhaustedAccents,
  exhaustedSurface,
  lightRepair,
  reduceAccents,
  verticalPalette,
  verticalTrials,
} from "./gameComposition.js";
import { verifyHoldMission } from "./holdMission.js";
import { planWorld } from "./plan.js";
import { lightAdditions, readPlan } from "./planningStages.js";
import { onlyCampaignFill } from "./regionalLighting.js";
import { inspectRepairScope } from "./repairScope.js";
import { spillRepair } from "./sceneSpill.js";
import type { WorldWorkspace } from "./workspace.js";
export type CampaignRefinementContext = {
  readonly advance: WorldWorkspace["advance"];
  readonly build: WorldWorkspace["build"];
  readonly critic: WorldWorkspace["critic"];
  readonly plan: WorldWorkspace["plan"];
  readonly planSpec: WorldWorkspace["planSpec"];
  readonly reviseAtlas: WorldWorkspace["reviseAtlas"];
  readonly reviseComposition: WorldWorkspace["reviseComposition"];
  readonly root: WorldWorkspace["root"];
  readonly verify: WorldWorkspace["verify"];
  readonly workspace: WorldWorkspace["workspace"];
};

export async function refineCampaign(
  ctx: CampaignRefinementContext,
  input: z.output<typeof campaignRefinementInput>,
  signal?: AbortSignal,
) {
  const campaignReviewStage = await readCampaignReview(ctx, input, signal);
  const campaignRepairsStage = await selectCampaignRepairs(campaignReviewStage);
  const {
    stagedRepair, original, retry, source, replayPaint, frozen, reductions, confirmed, dressing,
    previousSurfaceDecision, previousDressingDecisions, baseline, additions, fill
  } = campaignRepairsStage;
  let { repair, localGroups, preparedPlan } = campaignRepairsStage;
  const construct = async () => {
    for (let attempt = 0; ; attempt++) {
      if (stagedRepair && attempt >= 3) throw Error("WORLD_REPAIR_BUDGET_EXHAUSTED");
      const groups =
        stagedRepair && repair && input.autoComposition
          ? addedGroups(original, repair.candidate)
          : undefined;
      try {
        if (groups) {
          assertCampaignRefinement(original, repair!.candidate);
          const edited = await ctx.reviseComposition(
            input.review.planId,
            groups,
            signal,
            attempt === 0 ? retry : undefined,
          );
          const built = await ctx.build(edited.planId, "terrain", signal, source.scope ?? "full");
          localGroups = true;
          return { built, planId: edited.planId };
        }
        let planId =
          preparedPlan ??
          (repair ? (await ctx.plan(repair.candidate)).planId : input.candidatePlanId!);
        preparedPlan = undefined;
        if (planId === input.review.planId)
          throw Error(
            repair ? "WORLD_REPAIR_NO_NEW_CHANGE" : "WORLD_CRITIC_REFINEMENT_REQUIRES_NEW_PLAN",
          );
        assertCampaignRefinement(original, await ctx.planSpec(planId));
        const retryAccent = attempt === 0 && input.autoComposition ? retry : undefined;
        if (stagedRepair) {
          const candidate = await readPlan(ctx.root(), planId);
          if (
            !candidate.stage?.frozen &&
            JSON.stringify(candidate.spec) === JSON.stringify(original)
          )
            throw Error("WORLD_REPAIR_NO_NEW_CHANGE");
          planId = (
            await ctx.advance(
              planId,
              { throughLevel: 3, scope: source.scope ?? "full", views: false },
              signal,
              retryAccent,
            )
          ).planId;
          if (replayPaint)
            for (const paint of frozen!.paintHistory!) {
              signal?.throwIfAborted();
              planId = (await ctx.reviseAtlas(planId, { paint }, signal)).planId;
            }
        }
        const built = await ctx.build(
          planId,
          "terrain",
          signal,
          source.scope ?? "full",
          stagedRepair ? undefined : retryAccent,
        );
        return { built, planId };
      } catch (error) {
        if (
          error instanceof CourtMarkingConflict &&
          input.autoComposition &&
          repair &&
          !signal?.aborted
        ) {
          const index = repair.changes.findIndex(
            (c) => c.site === error.site && "id" in c && c.id.startsWith("CourtMarkings"),
          );
          if (index < 0 || !dropCourtTrial(repair.candidate, original, error.site)) throw error;
          const [rejected] = repair.changes.splice(index, 1);
          reductions.push({
            site: error.site,
            id: "id" in rejected ? rejected.id : "",
            before: ["Decal"],
            after: [],
            attempt,
            reason: error.message,
          });
          if (!repair.changes.length)
            throw Error("WORLD_REPAIR_NO_NEW_CHANGE " + JSON.stringify(reductions), {
              cause: error,
            });
          continue;
        }
        if (!(error instanceof ReplanAccents) || attempt !== 0 || !repair || signal?.aborted)
          throw error;
        // All vertical placements were blocked. Keep the existing surface/detail fallback reachable.
        if (
          !repair.changes.length &&
          reductions.length &&
          reductions.every((r) => /^Spire[0-9]+$/.test(r.id))
        ) {
          repair = compositionRepair(original, confirmed, planWorld(original), false, dressing);
          continue;
        }
        if (!repair.changes.length)
          throw Error("WORLD_REPAIR_NO_NEW_CHANGE " + JSON.stringify(reductions), {
            cause: error,
          });
      }
    }
  };
  const { planId, built } = await construct();
  const verified = repair && (await ctx.verify(planId, built.revision));
  const impact =
    repair &&
    (await inspectRepairScope(
      ctx.workspace,
      source,
      verified,
      repair.changes.map((c) => c.site),
    ));
  let missionProof;
  if (
    repair?.changes.some((c) => "id" in c && /^Hold[0-9]+G[01]$/.test(c.id)) &&
    (source.scope ?? "full") === "full"
  ) {
    const [before, after] = await Promise.all([
      verifyHoldMission(ctx.workspace, source.architecture, input.review.revision),
      verifyHoldMission(ctx.workspace, verified.architecture, built.revision),
    ]);
    if (!before.objects || before.objects !== after.objects || before.sha256 !== after.sha256)
      throw Error("WORLD_HOLD_GAMEPLAY_CHANGED");
    missionProof = before;
  }
  return {
    status: "needs_review",
    planId,
    revision: built.revision,
    ...(missionProof && { missionProof }),
    ...(repair && { changes: repair.changes, impact, reductions }),
    draftArchive: built.archive,
    ...(previousSurfaceDecision && { previousSurfaceDecision }),
    ...(previousDressingDecisions.length && { previousDressingDecisions }),
    ...(stagedRepair && {
      repairPlan: baseline.repairPlan ?? [],
      localLightEdit: !!additions,
      campaignFillEdit: !!fill,
      localGroups,
    }),
    baselineReview: baseline.report,
    repairs: baseline.repairs,
  };
}


async function readCampaignReview(
  ctx: CampaignRefinementContext,
  input: z.output<typeof campaignRefinementInput>,
  signal?: AbortSignal,) {
  const baseline = await ctx.critic({ ...input.review, release: false });
  if (baseline.status !== "revise") throw Error("WORLD_CRITIC_REFINEMENT_REQUIRES_FINDINGS");
  const [source, original] = await Promise.all([
    ctx.verify(input.review.planId, input.review.revision),
    ctx.planSpec(input.review.planId),
  ]);
  const reviewedStage = (await readPlan(ctx.root(), input.review.planId)).stage;
  const frozen = reviewedStage?.frozen;
  if (frozen?.lightingRevision && original.architecture)
    original.architecture.localLights = [
      ...(original.architecture.localLights ?? []),
      ...frozen.lightingRevision.additions,
    ];
  const confirmed = baseline.gameplay?.repeat?.stable ?? baseline.gameplay?.views ?? [];
  let dressing = input.preferDressing;
  let previousSurfaceDecision:
    { planId: string; revision: string; report: string; lower: number; upper: number } | undefined;
  const clusters =
    input.autoComposition && baseline.gameplay?.repeat && !confirmed.some((v) => v.repair)
      ? (
          await (
            await import("./sceneEvidence.js")
          ).campaignIndex(original.architecture?.referenceMode)
        ).sources.flatMap((s) => s.clusters ?? [])
      : [];
  let repair = input.autoComposition
    ? compositionRepair(original, confirmed, planWorld(original), true, dressing, 0, clusters)
    : input.autoLighting
      ? baseline.spill.length && !confirmed.some((v) => v.repair)
        ? spillRepair(original, baseline.spill)
        : lightRepair(original, confirmed, baseline.gameplay?.repeat?.run.views)
      : undefined;
  let preparedPlan: string | undefined;
  const prior = input.previousSurface;
  if (
    prior &&
    baseline.gameplay?.repeat &&
    !baseline.technicalFailures.length &&
    repair &&
    repair.changes.length &&
    repair.changes.every((c) => "id" in c && /^(Wear|Verge|Hold)[0-9]+G/.test(c.id))
  ) {
    preparedPlan = (await ctx.plan(repair.candidate)).planId;
    if (preparedPlan === prior.planId) {
      const previous = await ctx.critic({
        ...prior,
        observations: [],
        keyZones: [],
        release: false,
      });
      if (
        !previous.technicalFailures.length &&
        previous.gameplay?.repeat &&
        exhaustedSurface(baseline.gameplay, previous.gameplay)
      ) {
        const impact = await inspectRepairScope(
          ctx.workspace,
          source,
          await ctx.verify(prior.planId, prior.revision),
          repair.changes.map((c) => c.site),
        );
        if (
          !impact.unrequested.length &&
          !impact.regions.length &&
          !impact.surface.length &&
          impact.materials.texels > 0
        ) {
          previousSurfaceDecision = {
            planId: prior.planId,
            revision: prior.revision,
            report: previous.report,
            lower: previous.gameplay.repeat.lower,
            upper: baseline.gameplay.repeat.upper,
          };
          const rimOnly = repair.changes.every((c) => "id" in c && /^Hold[0-9]+G0$/.test(c.id));
          dressing = rimOnly ? undefined : true;
          preparedPlan = undefined;
          repair = compositionRepair(
            original,
            confirmed,
            planWorld(original),
            true,
            dressing,
            0,
            [],
            rimOnly,
          );
        }
      }
    }
  }
  const previousDressingDecisions: {
    planId: string;
    revision: string;
    report: string;
    sites: string[];
  }[] = [];
  return {
    input, previousDressingDecisions, baseline, repair, preparedPlan, ctx, source, original, confirmed,
    dressing, clusters, signal, reviewedStage, frozen, previousSurfaceDecision
  };
}

async function selectCampaignRepairs(stageInput: Awaited<ReturnType<typeof readCampaignReview>>) {
  const {
    input, previousDressingDecisions, baseline, ctx, source, original, confirmed, dressing, clusters,
    signal, reviewedStage, frozen, previousSurfaceDecision
  } = stageInput;
  let { repair, preparedPlan } = stageInput;
  const pastDressing = input.previousDressing ?? [];
  while (
    previousDressingDecisions.length < pastDressing.length &&
    baseline.gameplay?.repeat &&
    !baseline.technicalFailures.length &&
    repair?.changes.length &&
    repair.changes.every(
      (c) => "id" in c && /^Accent[0-9]+$/.test(c.id) && "sector" in c && c.sector,
    )
  ) {
    preparedPlan ??= (await ctx.plan(repair.candidate)).planId;
    const match = pastDressing.find((r) => r.planId === preparedPlan);
    if (!match || previousDressingDecisions.some((d) => d.planId === preparedPlan)) break;
    const previous = await ctx.critic({
      ...match,
      observations: [],
      keyZones: [],
      release: false,
    });
    const sites = repair.changes.map((c) => c.site);
    if (
      previous.technicalFailures.length ||
      !previous.gameplay?.repeat ||
      !exhaustedAccents(baseline.gameplay, previous.gameplay, sites)
    )
      break;
    const impact = await inspectRepairScope(
      ctx.workspace,
      source,
      await ctx.verify(match.planId, match.revision),
      sites,
    );
    const additions = repair.changes.map((c) => ({
      site: c.site,
      count: "actors" in c ? c.actors.length : 0,
    }));
    if (
      impact.unrequested.length ||
      impact.surface.length ||
      impact.materials.texels ||
      impact.regions.length !== sites.length ||
      !additions.every(
        (c) =>
          c.count &&
          impact.regions.some(
            (r) => r.site === c.site && r.requested && r.removed === 0 && r.added === c.count,
          ),
      )
    )
      break;
    previousDressingDecisions.push({
      planId: match.planId,
      revision: match.revision,
      report: previous.report,
      sites,
    });
    preparedPlan = undefined;
    repair = compositionRepair(
      original,
      confirmed,
      planWorld(original),
      true,
      dressing,
      previousDressingDecisions.length,
      clusters,
    );
  }
  const reductions: ReturnType<typeof reduceAccents> = [];
  const options = new Map<string, ReturnType<typeof accentOptions>>();
  const retry: RetryAccent = (group, attempt) => {
    if (
      !input.autoComposition ||
      !repair ||
      signal?.aborted ||
      !/^(?:Accent|Spire)[0-9]+$/.test(group.id)
    )
      return;
    const index = repair.changes.findIndex(
      (c) => "id" in c && c.id === group.id && c.site === group.zone,
    );
    if (index < 0) return;
    const item = repair.changes[index];
    const targeted = "sector" in item && item.sector ? [group.id] : [];
    if ("sector" in item && item.sector) {
      const zone = repair.candidate.zones.find((z) => z.id === group.zone);
      const anchor = zone?.decorGroups?.find((g) => g.id === group.id && g.afterDressing);
      const view = confirmed.find((v) => v.site === group.zone);
      if (!view || !anchor || anchor.placement.kind !== "anchor")
        throw Error("WORLD_INVALID_ACCENT_RETRY");
      let choices = options.get(group.id);
      if (!choices) {
        choices =
          zone && group.id.startsWith("Spire") && "role" in item
            ? verticalTrials(view, verticalPalette(item.role, zone), zone.landmark?.offset)
            : accentOptions(view, anchor, zone?.landmark?.offset);
        if (previousDressingDecisions.length || "pair" in item) {
          const { offset, heading } = anchor.placement;
          const start = choices.findIndex(
            (o) =>
              o.placement.offset.x === offset.x &&
              o.placement.offset.y === offset.y &&
              o.placement.heading === heading,
          );
          if (start > 0) choices = [...choices.slice(start), ...choices.slice(0, start)];
        }
        options.set(group.id, choices);
      }
      const next = choices[attempt + 1];
      if (next) {
        const trial = {
          site: group.zone,
          id: group.id,
          before: anchor.members.map((m) => m.actor),
          after: next.members.map((m) => m.actor),
          reason: "insufficient clearance",
          attempt,
          rejected: anchor.placement,
          proposed: next.placement,
        };
        reductions.push(trial);
        anchor.members = next.members;
        anchor.placement = next.placement;
        item.actors = trial.after;
        item.sector = next.sector;
        item.offset = next.placement.offset;
        return { ...structuredClone(anchor), zone: group.zone };
      }
    }
    const [change] = reduceAccents(repair.candidate, [group.id], attempt, targeted);
    if (!change) return;
    reductions.push(change);
    if (!change.after.length) {
      repair.changes.splice(index, 1);
      return null;
    }
    const updated = repair.candidate.zones
      .find((z) => z.id === change.site)
      ?.decorGroups?.find((g) => g.id === change.id);
    if (!updated || !("actors" in item)) throw Error("WORLD_INVALID_ACCENT_RETRY");
    item.actors = change.after;
    if ("offset" in item && updated.placement.kind === "anchor")
      item.offset = updated.placement.offset;
    return { ...structuredClone(updated), zone: group.zone };
  };
  const stagedRepair = !!reviewedStage;
  const additions =
    frozen && input.autoLighting && repair ? lightAdditions(original, repair.candidate) : undefined;
  const fill =
    frozen && input.autoLighting && repair
      ? onlyCampaignFill(original, repair.candidate)
      : undefined;
  if (fill) preparedPlan = (await ctx.reviseComposition(input.review.planId, fill, signal)).planId;
  if (additions) {
    assertCampaignRefinement(original, repair!.candidate);
    preparedPlan = (await ctx.reviseAtlas(input.review.planId, { lights: additions }, signal))
      .planId;
  }
  // Replay the original local brush groups only after an automatic replan.
  // Explicit candidate IDs always describe exactly the author's chosen surface.
  const replayPaint = repair && !additions && !fill && frozen?.surfaceRevision;
  if (replayPaint && !frozen?.paintHistory?.length) throw Error("WORLD_MISSING_PAINT_HISTORY");
  const localGroups = false;
  return {
    stagedRepair, repair, original, retry, source, localGroups, preparedPlan, replayPaint, frozen,
    reductions, confirmed, dressing, previousSurfaceDecision, previousDressingDecisions, baseline,
    additions, fill
  };
}
