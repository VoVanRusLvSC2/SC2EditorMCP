import { placeCampaignMarkers } from "./campaignMarkers.js";
import { escortWaypoints } from "./stages.js";
import { promises as fs } from "node:fs";
import path from "node:path";
import { componentListWithObjects } from "../placement/document.js";
import { SettingsWorkspace } from "../settings/workspace.js";
import type { SettingsOperation } from "../settings/schemas.js";
import { TriggerWorkspace } from "../trigger/workspace.js";
import { interceptionAccess } from "./interceptionAccess.js";
import { railTrafficTriggers } from "./railTraffic.js";
import { gateRequests } from "./structures.js";
import type * as z from "zod/v4";
import { MapInfoDocument } from "../../core/mapInfo.js";
import {
  freightDispatchMission,
  campaignSiteObjective,
  miningInitialization,
  rescueMission,
  stageTriggers,
  templeAssaultTriggers,
  worldTriggers,
} from "./gameplay.js";
import { hasCampaignStages } from "./buildSupport.js";
import type { BuildInputs } from "./workspace.js";
import type { buildFoundation } from "./buildFoundation.js";
import type { assembleScene } from "./assembleScene.js";

export async function buildMission({
  spec,
  scope,
  placedGroups,
  layout,
  objects,
  dir,
  finishStage,
  copy,
  surface,
  regionalMission,
  jungleUnits,
  starts,
  draftLayout,
  authoredForces,
  legacy,
  landscapeOnly,
  browse,
  providers,
  templeAssault,
  roster,
  regionalHeadquarters,
  goal,
  relays,
  miningOrders,
  templeRescue,
  access,
  rescueUnits,
  gates,
}: BuildInputs &
  Awaited<ReturnType<typeof buildFoundation>> &
  Awaited<ReturnType<typeof assembleScene>>) {
  const stages = spec.stages?.map((stage, index, stages) => {
    let escort;
    if (scope === "full" && stage.escortGroup) {
      const ids = placedGroups.get(stage.escortGroup);
      if (ids?.length !== 1) throw Error("WORLD_ESCORT_NOT_PLACED: " + stage.escortGroup);
      const from = index ? stages[index - 1].zone : spec.starts[0];
      escort = {
        id: ids[0],
        points: escortWaypoints([from, ...(stage.via ?? []), stage.zone], layout.routes),
      };
    }
    const ids =
      stage.clearGroup && scope === "full" ? placedGroups.get(stage.clearGroup) : undefined;
    if (scope === "full" && stage.clearGroup && !ids?.length)
      throw Error("WORLD_STAGE_GROUP_NOT_PLACED: " + stage.clearGroup);
    const waves =
      scope === "full"
        ? stage.waves?.map((wave) => ({
            ...wave,
            points: escortWaypoints([wave.from, ...wave.through, stage.zone], layout.routes),
          }))
        : undefined;
    return {
      ...spec.missionPack!.mechanics.find((m) => m.id === stage.mechanic)!,
      ...stage,
      escort,
      waves,
      point: layout.zones.find((z) => z.id === stage.zone)!.center,
      ...(ids && {
        clearUnitIds: ids,
        hostileOwner: spec.architecture!.forceGroups!.find(
          (group) => group.id === stage.clearGroup,
        )!.owner,
      }),
    };
  });
  const sideObjectives =
    scope === "full"
      ? spec.sideObjectives?.map((objective) => {
          const squad = placedGroups.get(objective.rescueGroup);
          if (!squad?.length) throw Error("WORLD_SIDE_SQUAD_NOT_PLACED: " + objective.rescueGroup);
          return {
            ...objective,
            squad,
            point: layout.zones.find((zone) => zone.id === objective.zone)!.center,
            activePhase: objective.after
              ? stages!.findIndex((stage) => stage.id === objective.after) + 1
              : 0,
          };
        })
      : undefined;
  const stageMarkers =
    scope === "full" && stages && spec.architecture?.placedMarkers
      ? placeCampaignMarkers(objects, stages, sideObjectives ?? [])
      : undefined;
  await fs.writeFile(path.join(dir, "Objects"), objects.source);
  const manifest = path.join(dir, "ComponentList.SC2Components");
  let components = componentListWithObjects(await fs.readFile(manifest, "utf8"));
  if (scope !== "full") {
    components = components.replace(
      /^[\t ]*<DataComponent Type="trig">Triggers<\/DataComponent>\r?\n/m,
      "",
    );
    await Promise.all(
      ["Triggers", "Triggers.version", "MapScript.galaxy"].map((file) =>
        fs.rm(path.join(dir, file), { force: true }),
      ),
    );
  }
  await fs.writeFile(manifest, components);
  finishStage("decoration");
  const settings = new SettingsWorkspace(copy);
  const computer =
    !!spec.districtDrainage ||
    (surface.defense && !regionalMission) ||
    jungleUnits.some((unit) => unit.owner === 2);
  const colors = spec.portLandscape?.garrisons?.colors;
  const nativeSlots = colors ? 3 : starts.length + Number(computer);
  const waveOwners =
    scope === "full"
      ? (spec.stages ?? []).flatMap((stage) => (stage.waves ?? []).map((wave) => wave.owner))
      : [];
  const authoredSlots = Math.max(
    draftLayout ? starts.length : nativeSlots,
    ...authoredForces.map((force) => force.owner),
    ...waveOwners,
  );
  const architectureColors = spec.architecture?.playerColors ?? [];
  if (
    (draftLayout || (scope === "full" && !legacy)) &&
    architectureColors.some(({ player }) => player > authoredSlots)
  )
    throw Error("WORLD_ARCHITECTURE_COLOR_UNKNOWN_PLAYER");
  const operations: SettingsOperation[] = draftLayout
    ? [
        { op: "player.slots", count: authoredSlots, disableComputerPlayers: false },
        { op: "starts.register", objectIds: starts },
        ...[
          ...new Set(
            authoredForces
              .filter((force) => force.owner > starts.length)
              .map((force) => force.owner),
          ),
        ].map((playerId) => ({
          op: "player.set" as const,
          playerId,
          patch: { control: "Computer" as const, aiName: "Terr" },
        })),
        ...architectureColors.map(({ player, color }) => ({
          op: "player.set" as const,
          playerId: player,
          patch: { color },
        })),
      ]
    : colors
      ? [
          { op: "player.slots", count: authoredSlots, disableComputerPlayers: false },
          { op: "starts.register", objectIds: starts },
          {
            op: "player.set",
            playerId: 1,
            patch: { startLocation: starts[0], color: colors.player, aiName: "Terr" },
          },
          {
            op: "player.set",
            playerId: 2,
            patch: { control: "Computer", color: colors.fort, aiName: "Terr" },
          },
          {
            op: "player.set",
            playerId: 3,
            patch: { control: "Neutral", color: colors.exchange, aiName: "Terr" },
          },
        ]
      : [
          { op: "player.slots", count: authoredSlots, disableComputerPlayers: false },
          { op: "starts.register", objectIds: starts },
          ...(computer
            ? [
                {
                  op: "player.set" as const,
                  playerId: starts.length + 1,
                  patch: {
                    control: "Computer" as const,
                    ...(spec.districtDrainage ? { color: 1, aiName: "Terr" } : {}),
                  },
                },
              ]
            : []),
          ...starts.map((id, i) => ({
            op: "player.set" as const,
            playerId: i + 1,
            patch: {
              startLocation: id,
              ...(spec.districtDrainage ? { color: 2, aiName: "Terr" } : {}),
            },
          })),
        ];
  if (scope === "full" && !legacy) {
    for (const owner of new Set([...authoredForces.map((force) => force.owner), ...waveOwners]))
      if (owner > nativeSlots)
        operations.push({ op: "player.set", playerId: owner, patch: { control: "Computer" } });
    for (const { player, color } of architectureColors)
      operations.push({ op: "player.set", playerId: player, patch: { color } });
  }
  if (!landscapeOnly) {
    const settingsPlan = await settings.plan({ operations });
    await settings.apply(settingsPlan.id, { dryRun: false, stage: false, backup: false });
  }
  if (scope === "full" && !spec.portLandscape) {
    const triggers = new TriggerWorkspace(copy, undefined, browse.data, providers.casc);
    const gui = await triggers.planBatch([
      ...(templeAssault
        ? templeAssaultTriggers(templeAssault)
        : stages
          ? stageTriggers(
              roster[0],
              stages,
              !!hasCampaignStages(spec),
              sideObjectives,
              stageMarkers?.bindings,
            )
          : spec.districtDrainage && regionalHeadquarters
            ? freightDispatchMission(
                regionalHeadquarters,
                interceptionAccess(layout, spec.starts[0]),
                surface.signalTerraces,
              )
            : regionalHeadquarters && goal
              ? campaignSiteObjective(1, goal, regionalHeadquarters, relays)
              : worldTriggers(spec.mode, roster, goal)),
      ...(spec.railTraffic
        ? railTrafficTriggers(layout.railways!, !!layout.interchanges?.length)
        : []),
      ...miningInitialization(miningOrders),
      ...(templeRescue
        ? rescueMission(
            1,
            templeRescue.point,
            templeRescue.ids,
            "Reach the stranded survey team in the marked ruins.",
          )
        : []),
      ...(access && rescueUnits ? rescueMission(1, access.rescuePoint, rescueUnits) : []),
      ...gateRequests(gates, roster),
    ]);
    await triggers.applyPlan(gui.planId, false, true);
    await triggers.generateRuntime(false, true);
    await copy.save("Triggers", { backup: false });
  }
  if (spec.playableBounds) {
    const file = path.join(dir, "MapInfo");
    const metadata = new MapInfoDocument(await fs.readFile(file));
    await fs.writeFile(file, metadata.patch({ playableBounds: spec.playableBounds }));
  }
  finishStage("settingsAndTriggers");
  return { stageMarkers, architectureColors, colors, stages, sideObjectives };
}
