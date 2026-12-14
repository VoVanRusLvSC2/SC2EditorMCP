import {WorldReview} from "./worldReview.js";
import { promises as fs } from "node:fs";
import path from "node:path";

import type * as z from "zod/v4";
import { MapInfoDocument } from "../../core/mapInfo.js";

import { worldGround } from "./terrainAccess.js";

import { archiveSurveyInput, surveyWorldArchive } from "./archiveSurvey.js";

import * as campaignConcept from "./campaignConcept.js";
import { campaignRefinementInput } from "./campaignCritic.js";
import { type CampaignDesign } from "./campaignDesign.js";
import { readCampaignSurvey, studyCampaign } from "./campaignProfile.js";
import * as campaignRefinement from "./campaignRefinement.js";
import { studySources } from "./campaignStudies.js";

import { comparePlansInput, compareWorldPlans } from "./comparePlans.js";
import { planDefenseLayout, type defenseBrief } from "./defenseLayout.js";

import { type Planning } from "./planningStages.js";

import { renderReferenceScheme, type ReferenceSchemeInput } from "./referenceScheme.js";

import { renderTacticalScheme, type TacticalSchemeInput } from "./tacticalScheme.js";
import { renderTriggerScheme, triggerSchemeInput } from "./triggerSchemeWorkspace.js";

export class WorldWorkspace extends WorldReview {
  private campaignConceptContext(): campaignConcept.CampaignConceptContext {
    return {
      frameCampaignMarkers: this.frameCampaignMarkers.bind(this),
      key: this.key.bind(this),
      loadSurfaceInputs: this.loadSurfaceInputs.bind(this),
      plan: this.plan.bind(this),
      planSpec: this.planSpec.bind(this),
      prepareSkeleton: this.prepareSkeleton.bind(this),
      renderSkeleton: this.renderSkeleton.bind(this),
      root: this.root.bind(this),
      workspace: this.workspace,
    };
  }
  private campaignRefinementContext(): campaignRefinement.CampaignRefinementContext {
    return {
      advance: this.advance.bind(this),
      build: this.build.bind(this),
      critic: this.critic.bind(this),
      plan: this.plan.bind(this),
      planSpec: this.planSpec.bind(this),
      reviseAtlas: this.reviseAtlas.bind(this),
      reviseComposition: this.reviseComposition.bind(this),
      root: this.root.bind(this),
      verify: this.verify.bind(this),
      workspace: this.workspace,
    };
  }
  surveyArchive(input: z.output<typeof archiveSurveyInput>) {
    return surveyWorldArchive(this.workspace, input);
  }
  async defenseLayout(directory: string, brief: z.output<typeof defenseBrief>) {
    const [xml, bytes, mapInfo] = await Promise.all(
      ["t3Terrain.xml", "t3HeightMap", "MapInfo"].map((file) =>
        fs.readFile(this.workspace.resolveUserPath(path.join(directory, file))),
      ),
    );
    const heights=worldGround(xml.toString("utf8"),bytes);
    if (heights.width !== brief.width + 1 || heights.height !== brief.height + 1)
      throw Error("WORLD_DEFENSE_GRID_MISMATCH");
    return planDefenseLayout(
      { ...brief, playable: new MapInfoDocument(mapInfo).playableBounds },
      (x, y) => heights.mask(x, y) & 255,
    );
  }
  referenceScheme(request: ReferenceSchemeInput) {
    return renderReferenceScheme(this.workspace, request);
  }
  tacticalScheme(request: TacticalSchemeInput) {
    return renderTacticalScheme(this.workspace, request);
  }
  comparePlans(request: z.output<typeof comparePlansInput>) {
    return compareWorldPlans(this.workspace, request);
  }
  triggerScheme(request: z.output<typeof triggerSchemeInput>) {
    return renderTriggerScheme(this.workspace, request);
  }
  studySources(
    entries: Parameters<typeof studySources>[1],
    catalog?: Parameters<typeof studySources>[2],
  ) {
    return studySources(this.workspace, entries, catalog);
  }
  async studyCampaign(reference: string, candidate?: string, targetSize?: [number, number]) {
    const [baseline, proposed] = await Promise.all([
      readCampaignSurvey(this.workspace, reference),
      candidate ? readCampaignSurvey(this.workspace, candidate) : undefined,
    ]);
    return studyCampaign(baseline, proposed, targetSize);
  }
  async planCampaign(
    source: CampaignDesign | string,
    seed: number,
    views: boolean,
    referenceSurvey?: string,
  ) {
    return campaignConcept.planCampaign(
      this.campaignConceptContext(),
      source,
      seed,
      views,
      referenceSurvey,
    );
  }
  async portConcept(input: unknown, profile: "compound" | "distributed" = "compound") {
    return campaignConcept.portConcept(this.campaignConceptContext(), input, profile);
  }
  async planCampaignStages(
    source: CampaignDesign | string,
    seed: number,
    reference: string | undefined,
    options: Planning,
    signal?: AbortSignal,
  ) {
    const plan = await this.planCampaign(source, seed, false, reference);
    const candidates = plan.composition?.concepts?.length
      ? plan.composition.concepts
      : [{ planId: plan.planId, index: plan.composition?.selected }];
    // Every advertised alternative is itself a concept, including dressing variants.
    const concept = async <T extends { planId: string }>(entry: T) => {
      const first = await this.advance(
        entry.planId,
        { ...options, throughLevel: 1, views: false },
        signal,
      );
      return { ...entry, planId: first.planId, artifact: first.artifact };
    };
    const choices = [];
    for (const entry of candidates.slice(0, 3)) choices.push(await concept(entry));
    const variants = [];
    for (const entry of plan.composition?.decorationVariants ?? [])
      variants.push(await concept(entry));
    const rejected: { index: number | undefined; reason: string }[] = [];
    for (const candidate of choices) {
      try {
        const resolved = await this.advance(candidate.planId, options, signal);
        const composition = plan.composition && {
          ...plan.composition,
          selected: candidate.index,
          concepts: choices,
          decorationVariants: variants,
          spatialRejections: rejected,
        };
        if (candidate === choices[0]) return { ...plan, ...resolved, composition };
        // The primary candidate's measurements never describe a fallback.
        return {
          ...resolved,
          composition,
          name: plan.name,
          seed,
          phase: plan.phase,
          stages: plan.stages,
        };
      } catch (error) {
        if (
          !(error instanceof Error) ||
          !/^WORLD_(ATLAS_PASSAGE_BLOCKED|ARCHITECTURE_(COURT_FAILED|SITE_BLOCKED|ACTION_SPACE|JOURNEY_BLOCKED|ACTOR_CAP)):/.test(
            error.message,
          )
        )
          throw error;
        rejected.push({ index: candidate.index, reason: error.message });
      }
    }
    throw Error("WORLD_NO_ACCESSIBLE_CONCEPT: " + JSON.stringify(rejected));
  }

  async refineCampaign(input: z.output<typeof campaignRefinementInput>, signal?: AbortSignal) {
    return campaignRefinement.refineCampaign(this.campaignRefinementContext(), input, signal);
  }
}
export type {BuildInputs} from "./planSession.js";
