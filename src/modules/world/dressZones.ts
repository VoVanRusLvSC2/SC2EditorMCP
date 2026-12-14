import { propFrame } from "./gameSilhouette.js";
import { areaDistance, valueNoise } from "../../core/geometry.js";
import { riverDepth, roomDistance } from "./structures.js";
import { scenicActor } from "../../core/authoring/decorEvidence.js";
import { acceptsAutomaticDecor, fitsAgriaHabitat } from "./decorCoverage.js";
import {
  facilityPassageDistance,
  facilitySpaceDistance,
  onFacilityStair,
  perimeterBlocks,
} from "./facility.js";
import { routeEdgeDistance, seedFor } from "./plan.js";
import { isCargoProp } from "./cargo.js";
import { companionPoint } from "./composition.js";
import { dominantMaterial } from "./linkedDecor.js";
import {
  modelVariationIndices,
  monumentalFace,
  facingNearestRoute,
  fitsUnderstory,
} from "./decorGeometry.js";
import type { prepareDecor } from "./prepareDecor.js";

type DecorInput = Awaited<ReturnType<typeof prepareDecor>>;
type Planting = Array<() => Promise<void>>;
export async function dressZones(input: DecorInput) {
  const planting: Planting = [];
  for(const [index,zone] of input.plan.zones.entries())
    await dressZone(input,index,zone,planting);
  for(const fill of input.backfill) await fill();
  return planting;
}
async function dressZone(input:DecorInput,index:number,zone:DecorInput["plan"]["zones"][number],planting: Planting) {
  const zoneActorsStage = await selectZoneActors(input, index, zone, planting);
  if (zoneActorsStage.done) return zoneActorsStage.result;
  const zoneConstraintsStage = buildZoneConstraints(zoneActorsStage.value);
  const {
    understory, pockets, spec, actors, natural, reference, styled, candidates, failures, share, plan,
    compactGround, campaign, structures, canyonLiquid, scenicTypes, qualifying, linkedInZone,
    existingRole, requiredDecor, structureActors, placedCargo, edgeActors, types, before, backfill,
    coverage
  } = zoneConstraintsStage;
    const place = async (
      id: string,
      role?: string,
      supplement?: number,
      fitScale?: number,
      cluster?: (typeof understory)[number],
    ) => {
      return placeZoneActor(zoneConstraintsStage,id,role,supplement,fitScale,cluster);
    };
    // A rail district with an authored pocket palette may be a tank yard or
    // scrap bank. Its explicit landmarks and props define its role.
    const usesRailDistrictPalette =
      !!plan.railways && pockets?.some((pocket) => pocket.actors?.length);
    for (const rule of usesRailDistrictPalette ? [] : (styled?.roles ?? [])) {
      const linkedActor = rule.actors.find((id) => linkedInZone.has(id) && !existingRole.has(id));
      if (linkedActor) {
        requiredDecor.push({ zone: zone.id, role: rule.label, actor: linkedActor });
        existingRole.add(linkedActor);
        continue;
      }
      if (zone.composition && rule.role === "landmark" && zone.landmark) {
        requiredDecor.push({ zone: zone.id, role: rule.label, actor: zone.landmark.actor });
        continue;
      }
      const edge = structures.edges.find(
        (entry) =>
          entry.zone === zone.id &&
          rule.actors.includes(entry.actor) &&
          scenicTypes.has(entry.actor),
      );
      if (edge && rule.role === "support") {
        requiredDecor.push({ zone: zone.id, role: rule.label, actor: edge.actor });
        continue;
      }
      // A compact approach and its facility share one furnishings palette.
      // A role already represented by an assembled fixture needs no scatter duplicate.
      const fixture =
        compactGround &&
        rule.actors.find((id) => structureActors.includes(id) && !existingRole.has(id));
      if (fixture) {
        requiredDecor.push({ zone: zone.id, role: rule.label, actor: fixture });
        existingRole.add(fixture);
        continue;
      }
      const cargo = rule.actors.find((id) => placedCargo.has(id) && !existingRole.has(id));
      if (cargo) {
        requiredDecor.push({ zone: zone.id, role: rule.label, actor: cargo });
        existingRole.add(cargo);
        continue;
      }
      const candidatesBySeed = [...rule.actors].sort(
        (a, b) => seedFor(zone.decorSeed, a) - seedFor(zone.decorSeed, b),
      );
      const compactSite = spec.fortifiedBases && zone.tileSet !== "MarSara";
      const compactActors =
        compactSite && natural && Math.max(spec.width, spec.height) <= 104
          ? (rule.compactActors ?? [])
          : [];
      let found = false;
      for (const id of [...candidatesBySeed, ...compactActors]) {
        if (
          !edgeActors.has(id) &&
          !existingRole.has(id) &&
          ((await place(id, rule.role)) ||
            (compactSite && (await place(id, rule.role, undefined, 0.62))))
        ) {
          requiredDecor.push({ zone: zone.id, role: rule.label, actor: id });
          existingRole.add(id);
          found = true;
          break;
        }
      }
      if (!found && canyonLiquid && compactSite && natural && zone.tileSet === "Redstone") {
        for (const id of compactActors) {
          if (
            edgeActors.has(id) ||
            existingRole.has(id) ||
            !(await place(id, rule.role, undefined, 0.44))
          )
            continue;
          requiredDecor.push({ zone: zone.id, role: rule.label, actor: id });
          existingRole.add(id);
          found = true;
          break;
        }
      }
      if (!found)
        throw Error(
          "WORLD_REQUIRED_DECOR_UNAVAILABLE: " +
            zone.id +
            "/" +
            rule.label +
            " " +
            [...rule.actors, ...compactActors].join(", "),
        );
    }
    // Finish the shared palette and all zone quotas before adding local detail.
    // The same actor may already exist in a different cluster.
    for (const pocket of understory) {
      planting.push(async () => {
        let supported = false;
        for (const id of new Set(pocket.actors!)) {
          if (!edgeActors.has(id) && (await place(id, undefined, undefined, undefined, pocket)))
            supported = true;
        }
        if (!supported)
          throw Error(
            "WORLD_UNDERSTORY_NO_SUPPORT: " + zone.id + "/" + JSON.stringify(pocket.center),
          );
      });
    }
    const padActors = new Set(
      pockets?.flatMap((pocket) => (pocket.paint ? (pocket.actors ?? []) : [])) ?? [],
    );
    for (const id of padActors) {
      if (!edgeActors.has(id) && !(await place(id))) await place(id, undefined, undefined, 0.72);
    }
    let candidateCursor = 0;
    for (; candidateCursor < candidates.length; candidateCursor++) {
      const id = candidates[candidateCursor];
      if (
        styled || reference
          ? types.size - before >= share && actors.size >= zone.distinctActors
          : actors.size >= zone.distinctActors
      )
        break;
      if (
        edgeActors.has(id) ||
        ((styled || reference) && types.has(id) && actors.size >= zone.distinctActors)
      )
        continue;
      await place(id);
    }
    if (campaign && styled && !reference && Math.min(spec.width, spec.height) <= 80)
      backfill.push(async () => {
        for (const scale of [0.74, 0.62])
          for (const id of candidates) {
            if (scenicTypes.size >= campaign.decorBudget.min) return;
            if (!scenicTypes.has(id) && !edgeActors.has(id)) await place(id, undefined, scale);
          }
      });
    if (reference && coverage)
      backfill.push(async () => {
        for (
          ;
          candidateCursor < candidates.length && qualifying.size < coverage.minimum;
          candidateCursor++
        ) {
          const id = candidates[candidateCursor];
          if (!qualifying.has(id) && !edgeActors.has(id)) await place(id);
        }
      });
    if (actors.size < zone.distinctActors)
      throw Error(
        "WORLD_DECOR_QUOTA: " +
          JSON.stringify({
            zone: zone.id,
            requested: zone.distinctActors,
            placed: [...actors],
            candidates: candidates.length,
            failures: failures.slice(0, 3),
          }),
      );
}


async function selectZoneActors(input:DecorInput,index:number,zone:DecorInput["plan"]["zones"][number],planting: Planting) {
  const {
  plan,
  campaign,
  coverage,
  spec,
  catalog,
  browse,
  evidence,
  descriptions,
  focusWoodland,
  surface,
  structures,
  sourceTileSets,
  qualifying,
  scenicTypes,
  target,
  linked,
  inFarmPlot,
  canyonLiquid,
  linkedTypes,
  measuredActor,
  naturalBoundary,
  inDressedCut,
  railBlocks,
  used,
  respectsScene,
  fitCourtDecor,
  placements,
  looseLights,
  requiredDecor,
  structureActors,
  edgeActors,
  backfill,
  }=input;
    const styled = campaign?.zones[index];
    const reference = coverage?.zones[index];
    const natural = zone.biome === "natural";
    const forest = (styled?.profile ?? reference?.profile) === "forest" && natural;
    const understory = zone.composition?.pockets.filter((p) => p.understory) ?? [];
    const action = spec.architecture?.sites[zone.id]?.actionArea;
    if (!zone.distinctActors && !styled && !reference && !understory.length) return { done: true as const, result: undefined };
    const mirror =
      spec.mode === "ladder"
        ? plan.zones.findIndex(
            (z) =>
              z.center.x + zone.center.x === spec.width &&
              z.center.y + zone.center.y === spec.height,
          )
        : -1;
    if (mirror >= 0 && mirror < index) return { done: true as const, result: undefined };
    const pockets = zone.composition?.pockets?.filter(
      (pocket) => !pocket.count && !pocket.understory,
    );
    const assignedActors = pockets?.flatMap((pocket) => pocket.actors ?? []) ?? [];
    let candidates = [...new Set([...zone.actors, ...assignedActors])];
    if (styled && !candidates.length) {
      const reference = await catalog.pack(zone.tileSet).catch(() => undefined);
      const roles = reference?.sections ?? {};
      const terms = [...new Set([zone.tileSet.replace(/Ex\d+$/, ""), ...styled.tags])].slice(0, 4);
      const explicit = [...(roles.decor ?? []), ...(roles.vegetation ?? [])].map((r) => r.id);
      const extra =
        explicit.length < 90
          ? (
              await Promise.all(
                terms.map((query) =>
                  browse.search({
                    query,
                    catalogType: "Actor",
                    doodads: {
                      kind: styled.style === "hard_zones" ? "built" : "natural",
                    },
                    limit: 32,
                  }),
                ),
              )
            ).flatMap((r) => r.results.map((r) => r.id))
          : [];
      const preferred = new Set(styled.preferredActors);
      const stock = evidence
        ? Object.values(evidence.missions)
            .filter((mission) => mission?.tileset === zone.tileSet && mission.mapRole !== "test")
            .flatMap((mission) => Object.keys(mission?.actors ?? {}))
            .filter(
              (id) =>
                scenicActor(evidence, id) &&
                (evidence.actors[id]?.kind === (natural ? "natural" : "built") ||
                  styled.style === "mixed"),
            )
        : [];
      const observed = new Set(stock);
      const engineered =
        styled.style === "hard_zones" || (styled.style === "by_intent" && !natural);
      candidates = [
        ...new Set([...preferred, ...styled.actors, ...explicit, ...stock, ...extra]),
      ].filter((id) => {
        const d = descriptions?.get(id)?.description;
        return (
          (!styled.candidatePrefixes.length ||
            preferred.has(id) ||
            styled.candidatePrefixes.some((prefix) => id.startsWith(prefix))) &&
          d?.role !== "effect" &&
          !/blocker|invisible|dummy|camera|crashing|corpse|^lightomni|^fog|unused|^actor/i.test(
            id,
          ) &&
          (!/wrecked|destroyed/i.test(id) || (styled.spatial === "temple" && preferred.has(id))) &&
          (engineered || d?.kind !== "built" || styled.style === "mixed" || preferred.has(id))
        );
      });
      candidates.sort((a, b) => {
        const rank = (id: string) => {
          const tags = descriptions?.get(id)?.description.biome ?? [];
          return (
            8 * Number(forest && /canopy|tree/i.test(id) && !/log|stump|roots/i.test(id)) +
            4 * Number(preferred.has(id)) +
            2 * Number(explicit.includes(id) || observed.has(id)) +
            Number(tags.some((tag) => styled.tags.includes(tag)))
          );
        };
        return rank(b) - rank(a) || seedFor(zone.decorSeed, a) - seedFor(zone.decorSeed, b);
      });
    }
    if (!styled && !candidates.length) {
      const pack = await catalog.pack(zone.tileSet).catch((error) => {
        if (!reference || !String(error).includes("CATALOG_TILESET_UNKNOWN")) throw error;
        return undefined;
      });
      const section = natural ? "vegetation" : "decor";
      const kind = natural ? "natural" : "built";
      const terms =
        zone.biome === "natural"
          ? ["tree", "fern", "forest", "shrub", "rock"]
          : [
              zone.tileSet.replace(/Ex\d+$/, ""),
              "laboratory",
              "console",
              "industrial",
              "storage",
              "lab",
            ];
      const searches = await Promise.all(
        terms.map((query) =>
          browse.search({ query, catalogType: "Actor", doodads: { kind }, limit: 32 }),
        ),
      );
      const lists = [pack?.sections[section] ?? [], ...searches.map((s) => s.results)];
      candidates = [
        ...new Set(
          Array.from({ length: Math.max(...lists.map((l) => l.length)) }, (_, i) =>
            lists.flatMap((rows) => (rows[i] ? [rows[i].id] : [])),
          ).flat(),
        ),
      ];
    }
    const referenceActors = new Set(reference?.observedActors);
    const nativeActors = new Set(reference?.nativeActors);
    const priorityActors = new Set(styled?.preferredActors ?? reference?.preferredActors);
    if (reference && evidence && !zone.actors.length) {
      const groups = new Map<string, string[]>();
      const canopyNeedsEvidence =
        reference.profile && evidence.nativeCanopyProfiles.includes(reference.profile);
      const prefixes = styled?.candidatePrefixes ?? reference.candidatePrefixes;
      for (const id of new Set([...candidates, ...reference.candidates])) {
        if (!acceptsAutomaticDecor(evidence, id, natural)) continue;
        // A tileset with an explicit faction palette keeps it when adding reference candidates.
        if (
          prefixes.length &&
          !priorityActors.has(id) &&
          !prefixes.some((prefix) => id.startsWith(prefix))
        )
          continue;
        const key = evidence.actors[id]!.role;
        if (canopyNeedsEvidence && key === "canopy" && !nativeActors.has(id)) continue;
        const group = groups.get(key) ?? [];
        if (!groups.has(key)) groups.set(key, group);
        group.push(id);
      }
      const rolePriority = reference.composition?.roleOrder ?? [];
      const rows = [
        ...rolePriority.flatMap((role) => (groups.get(role) ? [groups.get(role)!] : [])),
        ...[...groups].flatMap(([role, group]) => (rolePriority.includes(role) ? [] : [group])),
      ];
      for (const group of rows)
        group.sort(
          (a, b) =>
            Number(priorityActors.has(b)) - Number(priorityActors.has(a)) ||
            Number(referenceActors.has(b)) - Number(referenceActors.has(a)) ||
            seedFor(zone.decorSeed, a) - seedFor(zone.decorSeed, b),
        );
      candidates = Array.from({ length: Math.max(0, ...rows.map((row) => row.length)) }, (_, i) =>
        rows.flatMap((row) => (row[i] === undefined ? [] : [row[i]])),
      ).flat();
    }
    if (zone.tileSet === "Agria" && natural && evidence) {
      const authored = new Set([...zone.actors, ...assignedActors]);
      candidates = candidates.filter(
        (id) =>
          authored.has(id) ||
          (fitsAgriaHabitat(evidence, id, nativeActors) &&
            (!focusWoodland || evidence.actors[id]?.size !== "large" || referenceActors.has(id))),
      );
    }
  return { done: false as const, value:  { plan, index, spec, natural, mirror, zone, surface, structures, sourceTileSets, styled, reference, qualifying, scenicTypes, target, linked, pockets, inFarmPlot, canyonLiquid, understory, linkedTypes, evidence, candidates, measuredActor, forest, focusWoodland, nativeActors, action, naturalBoundary, campaign, inDressedCut, railBlocks, used, respectsScene, fitCourtDecor, placements, looseLights, requiredDecor, structureActors, edgeActors, planting, backfill, coverage } };
}

function buildZoneConstraints(stageInput: Extract<Awaited<ReturnType<typeof selectZoneActors>>, {done:false}>["value"]) {
  const {
    plan, index, spec, natural, mirror, zone, surface, structures, sourceTileSets, styled, reference,
    qualifying, scenicTypes, target, linked, pockets, inFarmPlot, canyonLiquid, understory, linkedTypes,
    evidence, candidates, measuredActor, forest, focusWoodland, nativeActors, action, naturalBoundary,
    campaign, inDressedCut, railBlocks, used, respectsScene, fitCourtDecor, placements, looseLights,
    requiredDecor, structureActors, edgeActors, planting, backfill, coverage
  } = stageInput;
    const actors = new Set<string>();
    const failures: string[] = [];
    const blocks = plan.blocks.flatMap((owner, i) => (owner === index ? [i] : []));
    const composed = spec.mode === "mission";
    const framedCourt =
      composed &&
      !natural &&
      mirror < 0 &&
      spec.architecture?.sites[zone.id]?.composition?.landmarkFrame === "east28";
    const courtZ = framedCourt ? surface.heights.sample(zone.center).height : 0;
    // Cargo comes from measured rows in storage bays or at room edges.
    const placedCargo = new Set(
      structures.facility.spaces
        .filter((space) => space.zone === zone.id)
        .flatMap((space) => space.fixtures.map((fixture) => fixture.actor))
        .filter(isCargoProp),
    );
    const room = structures.chambers.find((c) => c.id === zone.id);
    const grounds = structures.facility.grounds.filter(
      (ground) => sourceTileSets.get(ground.zone) === zone.tileSet,
    );
    const localGround = grounds.find((ground) => ground.zone === zone.id);
    const compactGround =
      spec.width === 64 &&
      spec.height === 64 &&
      grounds.length === 1 &&
      grounds[0].area.maxX - grounds[0].area.minX >= 44 &&
      grounds[0].area.maxY - grounds[0].area.minY >= 44
        ? grounds[0]
        : undefined;
    const annex = styled?.spatial === "annex" ? grounds[0]?.area : undefined;
    const occupancy:{interiorProps:number;monument?:{x:number;y:number}}={interiorProps:0};
    const placedInZone: { x: number; y: number; radius: number; role: string }[] = [];
    const interiorLimit = room?.room ? Math.ceil((room.hx * room.hy) / 12) : 5;
    const types = reference ? qualifying : scenicTypes;
    const before = types.size;
    const remaining = plan.zones.length - index;
    const shareWeight = structures.chambers.some((entry) => entry.room)
      ? blocks.length / plan.counts.slice(index).reduce((sum, count) => sum + count, 0)
      : 1 / remaining;
    const share = styled || reference ? Math.max(0, Math.ceil((target - before) * shareWeight)) : 0;
    const existingRole = new Set<string>();
    const linkedInZone = new Set(
      linked.groups.filter((group) => group.zone === zone.id).flatMap((group) => group.actors),
    );
    const localRoutes = plan.routes.filter(({ from, to }) => from === zone.id || to === zone.id);
    const segments = localRoutes.flatMap(({ points }) =>
      points.slice(1).map((to, i) => ({ from: points[i], to })),
    );
    const regionalGroups =
      natural &&
      !pockets &&
      plan.defense &&
      spec.landscape === "campaign" &&
      !spec.stages &&
      ["Agria", "Redstone"].includes(zone.tileSet)
        ? blocks
            .map((block) => {
              const x = ((block % (spec.width / 8)) + 0.5) * 8;
              const y = (Math.floor(block / (spec.width / 8)) + 0.5) * 8;
              const point = { x, y };
              return { point, rank: valueNoise(x / 11, y / 11, zone.decorSeed) };
            })
            .filter(
              ({ point }) =>
                Math.min(...localRoutes.map((route) => routeEdgeDistance(point, route))) > 4 &&
                !inFarmPlot(point.x, point.y, 2) &&
                riverDepth(point.x, point.y, structures) <= 0.1 &&
                !canyonLiquid?.(point.x, point.y),
            )
            .sort((a, b) => b.rank - a.rank)
            .filter(
              ({ point }, index, sorted) =>
                !sorted
                  .slice(0, index)
                  .some(
                    (other) => Math.hypot(point.x - other.point.x, point.y - other.point.y) < 10,
                  ),
            )
            .slice(0, Math.max(1, Math.ceil(blocks.length / 7)))
        : [];

    const landscapeAnchors: { point: { x: number; y: number }; radius: number }[] = [];
  return {
    understory, pockets, spec, actors, linkedTypes, zone, natural, reference, evidence, placedInZone,
    styled, candidates, measuredActor, failures, composed, forest, blocks, grounds, share, focusWoodland,
    nativeActors, room, occupancy, interiorLimit, landscapeAnchors, regionalGroups, plan, index, surface,
    action, inFarmPlot, naturalBoundary, localRoutes, annex, compactGround, localGround, campaign,
    structures, inDressedCut, railBlocks, used, canyonLiquid, mirror, segments, framedCourt, courtZ,
    respectsScene, fitCourtDecor, placements, looseLights, scenicTypes, qualifying, linkedInZone,
    existingRole, requiredDecor, structureActors, placedCargo, edgeActors, planting, types, before,
    backfill, coverage
  };
}


async function placeZoneActor(context:ReturnType<typeof buildZoneConstraints>,       id: string,
      role?: string,
      supplement?: number,
      fitScale?: number,
      cluster?: (typeof context.understory)[number],) {
  const zoneActorStage = await measureZoneActor(context, id, role, supplement, fitScale, cluster);
  if (zoneActorStage.done) return zoneActorStage.result;
  const { count } = zoneActorStage.value;
      let placed = 0;
      for (let i = 0; i < 256 && placed < count; i++) {
        if(tryZonePosition(zoneActorStage.value,i,placed)) placed++;
      }
      return placed > 0;
}


async function measureZoneActor(context:ReturnType<typeof buildZoneConstraints>,       id: string,
      role?: string,
      supplement?: number,
      fitScale?: number,
      cluster?: (typeof context.understory)[number],) {
  const {
    pockets, spec, actors, linkedTypes, zone, natural, reference, evidence, placedInZone, styled,
    candidates, measuredActor, failures, composed, forest, blocks, grounds, share, focusWoodland,
    nativeActors, room, occupancy, interiorLimit, landscapeAnchors, regionalGroups, plan, index, surface,
    action, inFarmPlot, naturalBoundary, localRoutes, annex, compactGround, localGround, campaign,
    structures, inDressedCut, railBlocks, used, canyonLiquid, mirror, segments, framedCourt, courtZ,
    respectsScene, fitCourtDecor, placements, looseLights, scenicTypes, qualifying
  } = context;
      const authored = cluster
        ? [cluster]
        : pockets?.filter((pocket) => pocket.actors?.includes(id));
      const localPockets = authored?.length
        ? authored
        : pockets?.filter((pocket) => !pocket.actors);
      if (spec.districtDrainage && id === "TarsonisArrow") return { done: true as const, result: false };
      if (
        (!cluster && actors.has(id)) ||
        (linkedTypes.has(id) && !authored?.length && !zone.actors.includes(id)) ||
        (pockets && !localPockets?.length) ||
        (!natural && isCargoProp(id) && !authored?.length)
      )
        return { done: true as const, result: false };
      const automatic =
        reference && !zone.actors.length && !role && !authored?.some((pocket) => pocket.paint);
      const placementRole = automatic ? evidence?.actors[id]?.role : undefined;
      const companions =
        natural && placementRole && ["understory", "ground_detail"].includes(placementRole)
          ? placedInZone.filter((p) => evidence!.rules[placementRole].groupWith.includes(p.role))
          : [];
      const candidateIndex =
        styled || reference
          ? seedFor(zone.decorSeed, id) & 0xffff
          : cluster
            ? cluster.actors!.indexOf(id)
            : candidates.indexOf(id);
      let model = await measuredActor(id, 0);
      if (!model) {
        failures.push(id);
        return { done: true as const, result: false };
      }
      if ((styled || reference) && model.variants.length > 1) {
        const variants = modelVariationIndices(model.variants).filter((v) => v > 0);
        if (variants.length)
          model = (await measuredActor(id, variants[candidateIndex % variants.length])) ?? model;
      }
      const size = model.measured.measurement.dimensions;
      const grove = styled?.spatial === "groves" && natural;
      const canopy =
        natural &&
        (grove
          ? /(?:Tree|Canopy)/i.test(id) && !/(?:Shadow|Root|Stump|Log)/i.test(id)
          : size.height > 2.7 && size.width < 13);
      const nurseryProp = /Egg|Chrysalis|Swamp|TarPit|BonePile|CharHorn/i.test(id);
      const rocky = /Rock|Cliff|Cave|Spire/i.test(id);
      const ceremonial = /Temple|Altar|Inlay|Brazier|Statue|Banner|Pillar/i.test(id);
      const vegetated = /Tree|Moss|GroundCover|Plant|Vines|Overgrowth/i.test(id);
      if (supplement && (size.height > 5 || Math.max(size.width, size.depth) > 6)) return { done: true as const, result: false };
      const scale =
        fitScale ??
        (supplement
          ? supplement
          : composed && natural
            ? (canopy ? 1.07 : 0.88) + 0.14 * valueNoise(candidateIndex, 0, zone.decorSeed)
            : 1);
      const bounds = model.measured.measurement.bounds;
      const radius = Math.max(
        0.5,
        scale *
          Math.hypot(
            Math.max(Math.abs(bounds.min[0]), Math.abs(bounds.max[0])),
            Math.max(Math.abs(bounds.min[1]), Math.abs(bounds.max[1])),
          ),
      );
      const repeats = composed && natural ? (canopy ? 3.8 : 2.5) : 1;
      const repetition = !natural && styled?.candidatePrefixes.length ? 1.65 : 4;
      const repetitions =
        role === "landmark"
          ? forest || (grove && canopy)
            ? Math.min(6, Math.max(3, Math.ceil(blocks.length / 30)))
            : 1
          : pockets
            ? 2 + Math.floor(zone.density * 5)
            : grounds.length
              ? 1 + Math.floor(zone.density * 2)
              : styled || reference
                ? 2 +
                  Math.floor(
                    ((zone.density + 0.55) * repetition * blocks.length) / Math.max(10, share),
                  )
                : 1 + Math.floor((zone.density * repeats * blocks.length) / zone.distinctActors);
      const requestedCount = supplement
        ? 1
        : grove
          ? Math.min(repetitions, canopy ? 8 : nurseryProp ? 4 : 7)
          : styled?.spatial === "temple" && role === "landmark"
            ? 1
            : automatic && !pockets
              ? focusWoodland
                ? Math.min(repetitions, nativeActors.has(id) ? 2 : 1)
                : Math.min(repetitions, natural ? (canopy ? 4 : 3) : 2)
              : repetitions;
      const count = spec.districtDrainage
        ? Math.min(requestedCount, role === "landmark" ? 1 : role === "support" ? 2 : 3)
        : requestedCount;
  return { done: false as const, value:  { count, candidateIndex, zone, blocks, localPockets, radius, composed, room, occupancy, interiorLimit, natural, styled, supplement, canopy, role, landscapeAnchors, regionalGroups, spec, plan, index, surface, action, size, scale, inFarmPlot, id, naturalBoundary, localRoutes, annex, compactGround, grove, nurseryProp, rocky, localGround, ceremonial, vegetated, placementRole, campaign, companions, structures, grounds, inDressedCut, railBlocks, used, canyonLiquid, reference, mirror, segments, framedCourt, courtZ, bounds, respectsScene, model, fitCourtDecor, placements, looseLights, placedInZone, actors, scenicTypes, evidence, qualifying } };
}


function tryZonePosition(context:Extract<Awaited<ReturnType<typeof measureZoneActor>>, {done:false}>["value"], i:number,placed:number) {
  const zoneCandidateStage = locateZoneCandidate(context, i, placed);
  if (zoneCandidateStage.done) return zoneCandidateStage.result;
  const zoneFootprintStage = checkZoneFootprint(zoneCandidateStage.value);
  if (zoneFootprintStage.done) return zoneFootprintStage.result;
  const zoneClearanceStage = checkZoneClearance(zoneFootprintStage.value);
  if (zoneClearanceStage.done) return zoneClearanceStage.result;
  const {
    surface, x, y, structures, canyonLiquid, styled, reference, radius, role, campaign, zone, mirror,
    spec, inDressedCut, compactGround, id, segments, point, pocket, composed, natural, noise,
    framedCourt, size, scale, courtZ, bounds, occupancy, respectsScene, model, fitCourtDecor, plan,
    placements, used, looseLights, canopy, rocky, landscapeAnchors, placementRole, placedInZone,
    interior, actors, scenicTypes, evidence, qualifying
  } = zoneClearanceStage.value;
        const sample = surface.heights.sample({ x, y });
        if (sample.slope > 0.34 || riverDepth(x, y, structures) > 0.1 || canyonLiquid?.(x, y))
          return false;
        if (
          (styled || reference) &&
          [
            [radius, 0],
            [-radius, 0],
            [0, radius],
            [0, -radius],
          ].some(
            ([dx, dy]) =>
              Math.abs(surface.heights.sample({ x: x + dx, y: y + dy }).height - sample.height) >
              0.8,
          )
        )
          return false;
        if (styled && role === "landmark" && i < 160 && styled.spatial !== "temple") {
          const cliff = campaign?.features.find((f) => f.zone === zone.id);
          if (cliff && Math.hypot(x - cliff.x, y - cliff.y) > Math.max(cliff.rx, cliff.ry) + 12)
            return false;
        }
        const positions = [{ x, y }];
        if (mirror >= 0) {
          const reflected = { x: spec.width - x, y: spec.height - y };
          if (
            Math.hypot(x - reflected.x, y - reflected.y) < 2 * radius ||
            inDressedCut(reflected, radius) ||
            riverDepth(reflected.x, reflected.y, structures) > 0.1
          )
            return false;
          positions.push(reflected);
        }
        const align =
          Boolean(compactGround) ||
          styled?.spatial === "streets" ||
          ((styled?.spatial === "temple" || styled?.spatial === "citadel") && monumentalFace(id));
        const angleToRoute =
          align && segments.length ? facingNearestRoute(point, segments) : undefined;
        const facing =
          (pocket?.facing === undefined ? angleToRoute : (pocket.facing * Math.PI) / 180) ??
          (composed && !natural ? Math.floor(noise(4) * 4) / 4 : noise(4)) * Math.PI * 2;
        // Filter before fitCourtDecor commits the footprint. Authored groups, natural
        // boundaries and explicit actor pockets keep their own placement rules.
        if (
          framedCourt &&
          pocket &&
          !pocket.actors &&
          !pocket.paint &&
          !role &&
          (radius >= 1 || size.height * scale >= 2)
        ) {
          const frame = propFrame(
            [zone.center.x, zone.center.y, courtZ],
            { at: [x, y, sample.height], scale: [scale, scale, scale], rotation: facing },
            bounds,
          );
          if (frame === "rim") return false;
        }
        if (styled?.spatial === "temple" && role === "landmark" && !occupancy.monument) occupancy.monument = point;
        if (
          !positions.every((position) => respectsScene(model.actor.id, position)) ||
          fitCourtDecor?.(positions.map((position) => ({ ...position, radius }))) === false
        )
          return false;
        for (const [side, position] of positions.entries()) {
          const owner = side === 0 ? zone : plan.zones[mirror];
          const tint =
            owner.decorTints && Object.hasOwn(owner.decorTints, model.actor.id)
              ? owner.decorTints[model.actor.id]
              : undefined;
          placements.push({
            kind: "Doodad",
            catalogId: model.actor.id,
            variation: model.variation ?? 0,
            flags: { HeightAbsolute: "1" },
            ...(tint ? { tint } : {}),
            position: { ...position, z: surface.heights.sample(position).height },
            rotation: (((facing + side * Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2),
            ...(scale === 1 ? {} : { scale: { x: scale, y: scale, z: scale } }),
          });
          used.push({ ...position, radius });
          if (
            framedCourt &&
            pocket &&
            !pocket.actors &&
            !pocket.paint &&
            pocket.facing === undefined &&
            !align &&
            !role &&
            scale === 1 &&
            model.actor.id === "Floodlight" &&
            model.variation === 2
          ) {
            looseLights.push({ site: zone.id, object: placements.at(-1)!, support: used.at(-1)! });
          }
        }
        if (
          natural &&
          styled &&
          (role === "landmark" || ((canopy || rocky) && radius >= 1.2)) &&
          landscapeAnchors.length < 16
        ) {
          landscapeAnchors.push({ point, radius });
        }
        if (placementRole) placedInZone.push({ x, y, radius, role: placementRole });
        if (interior) occupancy.interiorProps++;

        actors.add(model.actor.id);
        scenicTypes.add(model.actor.id);
        if (evidence && scenicActor(evidence, model.actor.id)) qualifying.add(model.actor.id);
  return true;
}


function locateZoneCandidate(context:Extract<Awaited<ReturnType<typeof measureZoneActor>>, {done:false}>["value"], i:number,placed:number) {
  const {
    candidateIndex, zone, blocks, localPockets, radius, composed, room, occupancy, interiorLimit,
    natural, styled, supplement, canopy, role, landscapeAnchors, regionalGroups, spec, plan, index,
    surface, action, size, scale, inFarmPlot, id, naturalBoundary, localRoutes, annex, compactGround,
    grove, nurseryProp, rocky, localGround, ceremonial, vegetated, placementRole, campaign, companions,
    structures, grounds, inDressedCut, railBlocks, used, canyonLiquid, reference, mirror, segments,
    framedCourt, courtZ, bounds, respectsScene, model, fitCourtDecor, placements, looseLights,
    placedInZone, actors, scenicTypes, evidence, qualifying
  } = context;
        const ordinal = i + candidateIndex * 263;
        const noise = (channel: number) => (1 + valueNoise(ordinal, channel, zone.decorSeed)) / 2;
        const block = blocks[Math.min(blocks.length - 1, Math.floor(noise(1) * blocks.length))];
        const pocket = localPockets?.[(i + candidateIndex) % localPockets.length];
        const angle = noise(2) * Math.PI * 2;
        const spread = pocket ? Math.sqrt(noise(3)) * (pocket.radius - Math.min(radius, 3)) : 0;
        const interior =
          composed &&
          room &&
          radius < (room.room ? 4 : 2.3) &&
          occupancy.interiorProps < interiorLimit &&
          i < 110 &&
          (!room.room || i % 3 !== 2);
        const reachX = room ? Math.max(0, room.hx - radius - 1.3) : 0;
        const reachY = room ? Math.max(0, room.hy - radius - 1.3) : 0;
        const anchor =
          natural &&
          styled &&
          !pocket &&
          !interior &&
          !supplement &&
          !canopy &&
          role !== "landmark" &&
          radius < 3.6 &&
          i < 88 &&
          landscapeAnchors.length
            ? landscapeAnchors[(candidateIndex + Math.floor(i / 8)) % landscapeAnchors.length]
            : undefined;
        const group =
          !role && !interior && i < 136 && regionalGroups.length
            ? regionalGroups[
                (Math.floor(candidateIndex / 3) + Math.floor(i / 32)) % regionalGroups.length
              ]
            : undefined;
        const { x, y } = pocket
          ? companionPoint(pocket.center, angle, spread)
          : interior
            ? {
                x: room.c.x + reachX * (2 * noise(2) - 1),
                y: room.c.y + reachY * (2 * noise(3) - 1),
              }
            : anchor
              ? companionPoint(anchor.point, angle, anchor.radius + radius + 0.45 + noise(3) * 3.5)
              : group
                ? companionPoint(group.point, angle, Math.sqrt(noise(3)) * (canopy ? 5.5 : 4.5))
                : {
                    x: ((block % (spec.width / 8)) + noise(2)) * 8,
                    y: (Math.floor(block / (spec.width / 8)) + noise(3)) * 8,
                  };
        if (x < 0 || y < 0 || x >= spec.width || y >= spec.height) return { done: true as const, result: false };
        const owner = plan.blocks[Math.floor(y / 8) * (spec.width / 8) + Math.floor(x / 8)];
        if (owner !== index && (!interior || !room.room)) return { done: true as const, result: false };
        if (pocket?.material && dominantMaterial(surface, x, y) !== pocket.material) return { done: true as const, result: false };
        if (pocket?.understory && !fitsUnderstory(action, x, y, radius, size.height * scale))
          return { done: true as const, result: false };
        if (inFarmPlot(x, y, radius)) return { done: true as const, result: false };
        if (canopy && /Tree|Canopy|Palm/i.test(id)) {
          const boundary = naturalBoundary?.(index, x, y);
          if (boundary && noise(17) < Math.min(0.92, 1.35 * boundary.weight(x, y))) return { done: true as const, result: false };
        }
  return { done: false as const, value:  { room, x, y, localRoutes, annex, compactGround, pocket, i, radius, grove, zone, canopy, role, nurseryProp, rocky, styled, localGround, occupancy, spec, ceremonial, vegetated, size, id, placementRole, natural, campaign, companions, plan, composed, placed, structures, grounds, inDressedCut, railBlocks, used, surface, canyonLiquid, reference, mirror, segments, noise, framedCourt, scale, courtZ, bounds, respectsScene, model, fitCourtDecor, placements, looseLights, landscapeAnchors, placedInZone, interior, actors, scenicTypes, evidence, qualifying } };
}

function checkZoneFootprint(stageInput: Extract<ReturnType<typeof locateZoneCandidate>, {done:false}>["value"]) {
  const {
    room, x, y, localRoutes, annex, compactGround, pocket, i, radius, grove, zone, canopy, role,
    nurseryProp, rocky, styled, localGround, occupancy, spec, ceremonial, vegetated, size, id,
    placementRole, natural, campaign, companions, plan, composed, placed, structures, grounds,
    inDressedCut, railBlocks, used, surface, canyonLiquid, reference, mirror, segments, noise,
    framedCourt, scale, courtZ, bounds, respectsScene, model, fitCourtDecor, placements, looseLights,
    landscapeAnchors, placedInZone, interior, actors, scenicTypes, evidence, qualifying
  } = stageInput;
        const wallDistance = room ? roomDistance(room, x, y) : Infinity;
        const point = { x, y };
        const routeDistance = Math.min(
          ...localRoutes.map((route) => routeEdgeDistance(point, route)),
        );
        const hasRoad = Number.isFinite(routeDistance);
        if (annex && !compactGround && !pocket && i < 210) {
          const yardEdge = -areaDistance(annex, point);
          const alongSide = Math.min(Math.abs(y - annex.minY), Math.abs(y - annex.maxY));
          const side = x < annex.minX || x > annex.maxX;
          const cornerBay = side && alongSide <= 18;
          const loadingApproach = y < annex.minY && hasRoad && routeDistance < 20;
          if (yardEdge < radius + 1 || (!cornerBay && !loadingApproach)) return { done: true as const, result: false };
        }
        if (grove && !pocket) {
          const canopyDepth = valueNoise(x / 18, y / 18, zone.terrainSeed);
          const openValley = valueNoise((x + 15) / 29, y / 29, zone.terrainSeed + 47);
          const treeline = 7 + 7 * Math.max(0, openValley);
          if (
            canopy &&
            ((hasRoad && routeDistance < radius + treeline) ||
              (canopyDepth < (i < 190 ? -0.02 : -0.32) && role !== "landmark"))
          )
            return { done: true as const, result: false };
          // Reserve a varied low shoulder and group the nursery off the path.
          if (nurseryProp && (canopyDepth < (i < 190 ? 0.17 : -0.1) || routeDistance < radius + 5))
            return { done: true as const, result: false };
          if (
            !canopy &&
            !rocky &&
            !nurseryProp &&
            hasRoad &&
            canopyDepth < 0.13 &&
            routeDistance > radius + (i < 200 ? 5.5 : 8.5)
          )
            return { done: true as const, result: false };
        }
        if (styled?.spatial === "temple" && !pocket && !localGround) {
          const center = occupancy.monument ?? zone.center;
          const distance = Math.hypot(x - center.x, y - center.y);
          if (
            role === "landmark" &&
            distance > Math.min(spec.width, spec.height) * (i < 180 ? 0.33 : 0.46)
          )
            return { done: true as const, result: false };
          if (
            occupancy.monument &&
            (role === "support" || role === "detail" || ceremonial) &&
            distance > radius + (i < 205 ? 17 : 27)
          )
            return { done: true as const, result: false };
          if (occupancy.monument && vegetated && size.height > 3.2 && distance < radius + 11) return { done: true as const, result: false };
        }
        if (
          styled?.spatial === "citadel" &&
          !localGround &&
          monumentalFace(id) &&
          hasRoad &&
          routeDistance < radius + 6
        )
          return { done: true as const, result: false };
  return { done: false as const, value:  { placementRole, pocket, natural, campaign, zone, i, x, y, radius, companions, localGround, plan, composed, placed, grove, canopy, spec, room, wallDistance, structures, grounds, compactGround, point, inDressedCut, railBlocks, used, surface, canyonLiquid, styled, reference, role, mirror, id, segments, noise, framedCourt, size, scale, courtZ, bounds, occupancy, respectsScene, model, fitCourtDecor, placements, looseLights, rocky, landscapeAnchors, placedInZone, interior, actors, scenicTypes, evidence, qualifying } };
}

function checkZoneClearance(stageInput: Extract<ReturnType<typeof checkZoneFootprint>, {done:false}>["value"]) {
  const {
    placementRole, pocket, natural, campaign, zone, i, x, y, radius, companions, localGround, plan,
    composed, placed, grove, canopy, spec, room, wallDistance, structures, grounds, compactGround, point,
    inDressedCut, railBlocks, used, surface, canyonLiquid, styled, reference, role, mirror, id, segments,
    noise, framedCourt, size, scale, courtZ, bounds, occupancy, respectsScene, model, fitCourtDecor,
    placements, looseLights, rocky, landscapeAnchors, placedInZone, interior, actors, scenicTypes,
    evidence, qualifying
  } = stageInput;
        if (placementRole && !pocket) {
          if (natural) {
            const ridge = campaign?.features.find((feature) => feature.zone === zone.id);
            if (
              placementRole === "rock" &&
              ridge &&
              i < 180 &&
              Math.hypot(x - ridge.x, y - ridge.y) > Math.max(ridge.rx, ridge.ry) + radius + 12
            )
              return { done: true as const, result: false };
            if (
              i < 124 &&
              companions.length &&
              !companions.some((p) => Math.hypot(x - p.x, y - p.y) < p.radius + radius + 8)
            )
              return { done: true as const, result: false };
          } else {
            const edgeDistance = localGround
              ? -areaDistance(localGround.area, { x, y })
              : Math.min(...plan.routes.map((route) => routeEdgeDistance({ x, y }, route)));
            if (localGround && edgeDistance > radius + 15) return { done: true as const, result: false };
            if (
              !localGround &&
              placementRole === "light" &&
              Number.isFinite(edgeDistance) &&
              edgeDistance > radius + 9
            )
              return { done: true as const, result: false };
          }
        }
        if (composed && natural && placed > 0 && !grove) {
          const patch = valueNoise(x / 21, y / 21, zone.decorSeed);
          const distance = Math.hypot(x - zone.center.x, y - zone.center.y);
          if (
            patch < (canopy ? -0.02 : -0.33) ||
            distance > Math.min(spec.width, spec.height) * 0.46
          )
            return { done: true as const, result: false };
        }
        // Reserve the wall rim and gate approaches. Keep service props near their room.
        if (
          room &&
          (Math.abs(wallDistance) < radius + 1.2 ||
            (placed > 0 && composed && wallDistance > (room.room ? 9 : 17)))
        )
          return { done: true as const, result: false };
        if (
          structures.chambers.some(
            (other) => other !== room && other.room && roomDistance(other, x, y) < radius + 1.2,
          ) ||
          Math.min(x, y, spec.width - x, spec.height - y) < radius + 2 ||
          plan.zones.some((z) => {
            const closeDressing = (pocket?.paint || pocket?.understory) && z === zone;
            return (
              Math.hypot(x - z.center.x, y - z.center.y) <
              radius + (closeDressing || (composed && !natural) ? 4 : 9)
            );
          }) ||
          plan.expansions.some((p) => Math.hypot(x - p.x, y - p.y) < radius + 10) ||
          (!pocket &&
            grounds.some(
              (ground) =>
                ground !== compactGround && areaDistance(ground.area, point) > -radius - 1,
            )) ||
          structures.perimeter.some((edge) => perimeterBlocks(edge, { x, y }, radius + 0.5)) ||
          structures.facility.terraces.some((t) => {
            const distance = areaDistance(t.area, { x, y });
            return (
              distance > -radius - 3 &&
              (!pocket ||
                distance < radius + 1.5 ||
                t.stairs.some((stair) => onFacilityStair(stair, { x, y }, radius)))
            );
          }) ||
          structures.facility.spaces.some(
            (space) => facilitySpaceDistance(space, { x, y }) > -radius - 0.5,
          ) ||
          structures.facility.passages.some(
            (pass) => facilityPassageDistance(pass, { x, y }) < radius + 0.5,
          ) ||
          inDressedCut(point, radius) ||
          railBlocks({ x, y }, radius) ||
          plan.routes.some((r) => routeEdgeDistance({ x, y }, r) < radius + 1) ||
          used.some((p) => Math.hypot(x - p.x, y - p.y) < p.radius + radius)
        )
          return { done: true as const, result: false };
  return { done: false as const, value:  { surface, x, y, structures, canyonLiquid, styled, reference, radius, role, campaign, zone, mirror, spec, inDressedCut, compactGround, id, segments, point, pocket, composed, natural, noise, framedCourt, size, scale, courtZ, bounds, occupancy, respectsScene, model, fitCourtDecor, plan, placements, used, looseLights, canopy, rocky, landscapeAnchors, placementRole, placedInZone, interior, actors, scenicTypes, evidence, qualifying } };
}
