import {WorldGeneration} from "./generation.js";
import { promises as fs } from "node:fs";
import path from "node:path";

import type * as z from "zod/v4";

import * as archiveVerification from "./archiveVerification.js";

import { campaignCriticInput, reviewCampaignBuild } from "./campaignCritic.js";

import { inspectGameComposition } from "./gameComposition.js";
import { holdFloor } from "./holdBoundary.js";
import { inspectArea } from "./inspectArea.js";

export class WorldReview extends WorldGeneration {
  protected archiveVerificationContext(): archiveVerification.ArchiveVerificationContext {
    return {
      build: this.build.bind(this),
      key: this.key.bind(this),
      planSpec: this.planSpec.bind(this),
      providers: this.providers,
      resources: this.resources.bind(this),
      root: this.root.bind(this),
      verify: this.verify.bind(this),
      workspace: this.workspace,
    };
  }
  async replayArchive(archive: string, signal?: AbortSignal) {
    return archiveVerification.replayArchive(this.archiveVerificationContext(), archive, signal);
  }
  async rebuild(args: {
    basePlanId: string;
    baseRevision: string;
    planId: string;
    generatedRevision: string;
    editedArchive: string;
    editedSha256: string;
  }) {
    return archiveVerification.rebuild(this.archiveVerificationContext(), args);
  }

  async verify(
    planId: string,
    revision: string,
    area?: Parameters<typeof inspectArea>[0],
    sightlines = false,
  ) {
    return archiveVerification.verify(
      this.archiveVerificationContext(),
      planId,
      revision,
      area,
      sightlines,
    );
  }
  async critic(input: z.output<typeof campaignCriticInput>) {
    const build = await this.verify(input.planId, input.revision, undefined, input.sightlines);
    const spec = await this.planSpec(input.planId);
    const gameplay =
      input.gameReport &&
      (await inspectGameComposition(
        this.workspace,
        input.gameReport,
        input.revision,
        build.architecture?.auditSha256
          ? JSON.parse(
              await fs.readFile(this.workspace.resolveUserPath(build.architecture.audit), "utf8"),
            ).components
          : undefined,
        (await this.layout(input.planId)).zones.map((z) => ({
          ...z,
          holdRadius: holdFloor(spec, z.id, z.center)?.radius,
        })),
        async (file) => {
          const dir = await fs.mkdtemp(path.join(this.root(), "check-probe-"));
          try {
            const result = await this.providers().map.import(
              file,
              this.key(path.join(dir, "components")),
              false,
            );
            if (!("verification" in result)) throw Error("WORLD_PROBE_IMPORT_UNVERIFIED");
            return result.verification.contentSha256;
          } finally {
            await fs.rm(dir, { recursive: true, force: true });
          }
        },
        build.verifiedWorkplaces,
        input.repeatGameReport,
      ));
    const requestedFrontages = spec.zones
      .filter((z) => spec.architecture?.sites[z.id]?.composition?.frontage)
      .map((z) => z.id);
    return reviewCampaignBuild(
      this.workspace,
      input,
      { ...build, requestedFrontages },
      (file) => this.key(file),
      gameplay || undefined,
    );
  }
}
