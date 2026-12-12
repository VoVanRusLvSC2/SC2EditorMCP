import { courtMarkings, CourtMarkingConflict } from "./courtMarkings.js";
import { tryAccents } from "./accentTrials.js";
import { tarsonisDressing } from "./tarsonisDressing.js";
import { valueNoise } from "../../core/geometry.js";
import { riverDepth } from "./structures.js";
import { scenicActor } from "../placement/decorEvidence.js";
import { routeEdgeDistance, seedFor } from "./plan.js";
import {
  redstoneCliffDressing,
  redstoneDressing,
  redstoneRidgeDressing,
} from "./redstoneDressing.js";
import { agriaBankPlanting, agriaFarmSupplies, agriaPlanting } from "./agriaPlanting.js";
import { jungleDressing } from "./jungleDressing.js";
import { sceneFrontage } from "./sceneFrontage.js";
import { fringeProposals } from "./rockFringe.js";
import { woodlandSamples, woodlandOrder } from "./sceneWoodland.js";
import { agriaCrestProps } from "./agriaForestCrests.js";
import { yardPoint } from "./composition.js";
import { dominantMaterial, placeLinkedDecor } from "./linkedDecor.js";
import { marsaraDensityCandidates, type MarsaraProp } from "./marsaraArt.js";
import type { prepareDecor } from "./prepareDecor.js";
import type { placeDistricts } from "./placeDistricts.js";
import type { placeMarkings } from "./placeMarkings.js";

export async function dressDetails({
  structures,
  placements,
  appendLandscape,
  plan,
  spec,
  surface,
  marsaraDetails,
  focusWoodland,
  structureActors,
  forestCrests,
  crestBudget,
  habitat,
  jungleLayer,
  roadsideBudget,
  ridges,
  marsaraInput,
  reserved,
  canyonLiquid,
  measuredActor,
  used,
  fitCourtDecor,
  scenicTypes,
  campaign,
  evidence,
  qualifying,
  linked,
  accents,
  retryAccent,
  palette,
  respectsScene,
  markings,
}: Awaited<ReturnType<typeof prepareDecor>> &
  Awaited<ReturnType<typeof placeDistricts>> &
  Awaited<ReturnType<typeof placeMarkings>>) {
  const workDecks: {
    zone: string;
    center: { x: number; y: number };
    focal?: string;
    objects: number;
  }[] = [];
  for (const deck of structures.workDecks) {
    const { center, heading, length, width, actors } = deck;
    const start = placements.length;
    const focalPositions = [-0.22, 0.18, -0.03, 0.31].flatMap((along) =>
      [0.15, -0.17, 0].map((across) => yardPoint(center, heading, along * length, across * width)),
    );
    await appendLandscape(
      deck.focalActors.flatMap((actor) =>
        focalPositions.map((pos) => ({
          ...pos,
          actor,
          rotation: heading,
          scale: 1,
          role: "work-deck-focal",
        })),
      ),
      1,
    );
    const focal = placements[start]?.catalogId;
    const machinery = [-0.31, 0.3, -0.15, 0.12, 0].flatMap((along) =>
      [-0.27, 0.29].flatMap((across) =>
        actors.map((actor) => ({
          ...yardPoint(center, heading, along * length, across * width),
          actor,
          rotation: heading,
          scale: 0.8,
          role: "authored-work-pocket",
        })),
      ),
    );
    await appendLandscape(machinery, Math.min(deck.count, 12));
    workDecks.push({
      zone: deck.zone,
      center,
      ...(focal && { focal }),
      objects: placements.length - start,
    });
  }
  for (const zone of plan.zones) {
    for (const [index, pocket] of (zone.composition?.pockets ?? []).entries()) {
      if (pocket.deck || !pocket.count || !pocket.actors?.length) continue;
      const { actors, center, count, radius } = pocket;
      const phase = ((seedFor(spec.seed, zone.id + "/" + index) >>> 0) % 628) / 100;
      const heading = pocket.facing === undefined ? undefined : (pocket.facing * Math.PI) / 180;
      const props = Array.from({ length: count * 8 }, (_, i) => {
        const angle = phase + i * Math.PI * (3 - Math.sqrt(5));
        const reach = radius * Math.sqrt((i + 0.5) / (count * 8));
        const hash = seedFor(spec.seed, zone.id + "/pocket/" + index + "/" + i) >>> 0;
        return {
          x: center.x + Math.cos(angle) * reach,
          y: center.y + Math.sin(angle) * reach,
          actor: actors[i < actors.length ? i : hash % actors.length],
          rotation: heading ?? angle,
          scale: 0.58 + (hash % 47) / 100,
          role: "authored-work-pocket",
        };
      });
      await appendLandscape(props, count);
    }
  }
  if (spec.architecture?.referenceMode && !spec.decorTarget) {
    const samples = woodlandSamples(spec, plan, {
      left: 0,
      bottom: 0,
      right: spec.width,
      top: spec.height,
    }).sort(woodlandOrder);
    // Keep an understory reserve. Explicit pockets and stations have already won their space.
    const treeLimit = Math.min(420, Math.ceil(samples.length * 0.21));
    await appendLandscape(
      samples.filter((p) => p.role === "woodland-scenic-crown"),
      treeLimit,
    );
    await appendLandscape(
      samples.filter((p) => p.role === "woodland-scenic-edge"),
      Math.min(610, Math.ceil(samples.length * 0.39)),
    );
  }
  if (spec.reliefDressing) {
    const { large, small, limit } = spec.reliefDressing;
    const ridgeline: (Omit<MarsaraProp, "role"> & { role: string })[] = [];
    const chips: typeof ridgeline = [];
    // Sample both sides of baked ledges. Use one patch field for both prop sizes.
    const inset = [
      { x: 4, y: 0 },
      { x: 0, y: 4 },
      { x: -4, y: 0 },
      { x: 0, y: -4 },
    ];
    for (let y = 6; y < spec.height - 6; y += 2)
      for (let x = 6; x < spec.width - 6; x += 2) {
        const jitter = valueNoise(x / 4, y / 4, spec.seed);
        const point = {
          x: x + 0.85 * jitter,
          y: y + 0.85 * valueNoise(x / 4, y / 4, spec.seed + 11),
        };
        const ground = surface.heights.sample(point);
        const ledge = inset.find(
          (side) =>
            (surface.heights.sample({ x: point.x + side.x, y: point.y + side.y }).mask & 255) !==
            (ground.mask & 255),
        );
        if (
          !ledge ||
          ground.slope > 0.33 ||
          plan.routes.some((route) => routeEdgeDistance(point, route) < 2)
        )
          continue;
        const hash = seedFor(spec.seed, "relief/" + x + "/" + y) >>> 0;
        const rockPatch = valueNoise(x / 11, y / 11, spec.seed + 3);
        if (rockPatch < 0.28) continue;
        const rotation = Math.atan2(ledge.y, ledge.x) + Math.PI / 2 + (jitter - 0.5) * 1.2;
        if (hash % 4 === 0)
          ridgeline.push({
            ...point,
            rotation,
            actor: large[hash % large.length],
            scale: 0.58 + 0.36 * jitter,
            role: "relief-ridge",
          });
        else
          chips.push({
            ...point,
            rotation,
            actor: small[hash % small.length],
            scale: 0.52 + 0.38 * jitter,
            role: "relief-scree",
          });
      }
    await appendLandscape(ridgeline, Math.floor(limit * 0.45));
    await appendLandscape(chips, limit - (marsaraDetails["relief-ridge"] ?? 0));
  }
  if (spec.architecture?.referenceMode && !spec.decorTarget)
    for (const fringe of fringeProposals(spec, plan, placements))
      await appendLandscape(fringe.props, fringe.limit);
  if (spec.decorTarget !== undefined) {
    const tileSet = plan.zones[0].tileSet;
    const woodlandBounds =
      focusWoodland &&
      (spec.playableBounds ?? { left: 3, bottom: 3, right: spec.width - 3, top: spec.height - 3 });
    const fringe: ReturnType<typeof agriaPlanting> = [];
    const appendWoodland = async (plants: ReturnType<typeof agriaPlanting>, limit: number) => {
      if (!woodlandBounds) return appendLandscape(plants, limit);
      const { left, bottom, right, top } = woodlandBounds;
      const interior = plants.filter((prop) => {
        if (
          prop.role === "agria-crop" ||
          (prop.x >= left + 1.5 &&
            prop.x <= right - 1.5 &&
            prop.y >= bottom + 1.5 &&
            prop.y <= top - 1.5)
        )
          return true;
        fringe.push(prop);
        return false;
      });
      return appendLandscape(interior, limit);
    };
    if (tileSet === "Agria") {
      const remaining = spec.decorTarget - structureActors.length - placements.length;
      await appendLandscape(agriaFarmSupplies(plan.farmPlots ?? []), Math.max(0, remaining));
      for (const pool of structures.pools) {
        const remaining = spec.decorTarget - structureActors.length - placements.length;
        if (remaining <= 0) break;
        await appendLandscape(agriaBankPlanting(pool, spec.seed), Math.min(28, remaining));
      }
      if (forestCrests.length) {
        const remaining = spec.decorTarget - structureActors.length - placements.length;
        await appendWoodland(
          agriaCrestProps(forestCrests, spec.seed),
          Math.min(remaining, crestBudget),
        );
      }
      // Reserve canopy and crop rows before low ground cover uses their footprint.
      for (let pass = 0; pass < 3; pass++) {
        const seed = pass ? seedFor(spec.seed, "planting/" + pass) >>> 1 : spec.seed;
        const candidates = agriaPlanting(spec, plan, seed, habitat);
        await appendWoodland(
          candidates.filter((prop) => prop.role !== "agria-understory"),
          Math.max(0, spec.decorTarget - structureActors.length - placements.length),
        );
      }
      if (woodlandBounds)
        for (let pass = 0; pass < 3; pass++) {
          const remaining =
            spec.decorTarget -
            structureActors.length -
            placements.length -
            Math.round(spec.decorTarget * 0.055);
          if (remaining <= 0) break;
          const rooted = placements
            .filter((item) => item.catalogId === "AgriaTree")
            .map((item) => item.position);
          const seed = seedFor(spec.seed, "woodland infill/" + pass) >>> 1;
          const infill = agriaPlanting(spec, plan, seed, habitat, true).filter((prop) =>
            rooted.some((tree) => Math.hypot(tree.x - prop.x, tree.y - prop.y) <= 4.4),
          );
          await appendWoodland(infill, remaining);
        }
    }
    if (jungleLayer) await appendLandscape(jungleLayer.undergrowth, roadsideBudget());
    for (const ridge of ridges) {
      const remaining = spec.decorTarget - structureActors.length - placements.length;
      if (remaining <= 0) break;
      await appendLandscape(redstoneRidgeDressing(ridge, spec.seed), Math.min(remaining, 9));
    }
    if (tileSet === "Redstone" && plan.defense && Math.max(spec.width, spec.height) <= 120) {
      const remaining = spec.decorTarget - structureActors.length - placements.length;
      if (remaining > 0) {
        const edging = redstoneCliffDressing(
          spec.width,
          spec.height,
          (x, y) => surface.heights.mask(x, y) & 255,
          seedFor(spec.seed, "redstone cliff dressing"),
        );
        await appendLandscape(edging, Math.min(remaining, Math.round(spec.decorTarget * 0.065)));
      }
    }
    for (const ridge of ridges) {
      const remaining = spec.decorTarget - structureActors.length - placements.length;
      if (remaining <= 0) break;
      await appendLandscape(redstoneRidgeDressing(ridge, spec.seed), Math.min(remaining, 9));
    }
    for (let pass = 0; pass < 3; pass++) {
      const missing = spec.decorTarget - structureActors.length - placements.length;
      if (missing <= 0) break;
      const input = pass
        ? { ...marsaraInput, seed: seedFor(spec.seed, "density-reserve/" + pass) >>> 1 }
        : marsaraInput;
      // Explore beyond crowded clusters when a protected economy takes up their space.
      const plants =
        tileSet === "Agria"
          ? agriaPlanting(spec, plan, input.seed, habitat).filter(
              (prop) => prop.role === "agria-understory",
            )
          : tileSet === "Redstone"
            ? redstoneDressing(spec, plan, structures.pools, input.seed)
            : tileSet === "BelShir"
              ? jungleDressing(spec, plan, surface, structures, reserved, pass + 1).undergrowth
              : tileSet === "Tarsonis"
                ? tarsonisDressing(spec, plan, input.seed, structures.pools, structures.railScenes)
                : marsaraDensityCandidates(input, Math.max(missing, pass ? 256 : 1));
      if (tileSet === "Agria") await appendWoodland(plants, missing);
      else if (tileSet === "Redstone" && plan.defense && pass === 0) {
        const columns = spec.width / 8;
        const block = (p: { x: number; y: number }) =>
          Math.floor(p.y / 8) * columns + Math.floor(p.x / 8);
        const occupied = new Set(placements.map((prop) => block(prop.position)));
        const open = new Map<number, (typeof plants)[number][]>();
        for (const prop of plants) {
          const id = block(prop);
          const x = (id % columns) * 8,
            y = Math.floor(id / columns) * 8;
          if (occupied.has(id) || x === 0 || y === 0 || x >= spec.width - 8 || y >= spec.height - 8)
            continue;
          const group = open.get(id);
          if (group) group.push(prop);
          else open.set(id, [prop]);
        }
        for (let row = 1; row < spec.height / 8 - 1; row++)
          for (let col = 1; col < columns - 1; col++) {
            const id = row * columns + col;
            if (occupied.has(id)) continue;
            const x = col * 8,
              y = row * 8;
            const sites = [];
            for (let dy = 1; dy < 8; dy += 2)
              for (let dx = 1; dx < 8; dx += 2) {
                const point = { x: x + dx, y: y + dy };
                if (
                  surface.heights.mask(point.x, point.y) & 255 &&
                  riverDepth(point.x, point.y, structures) < 0.08
                )
                  sites.push(point);
              }
            const remaining = spec.decorTarget - structureActors.length - placements.length;
            if (sites.length < 12 || remaining <= 0) continue;
            const lowProps = sites.map((point) => {
              const grain = valueNoise(point.x, point.y, spec.seed);
              return {
                ...point,
                actor: grain > -0.12 ? "RedstonePlant" : "RockSmall",
                scale: 0.49 + 0.1 * grain,
                rotation: Math.PI * (grain + 1),
                role: "redstone-dry-pocket",
              };
            });
            await appendLandscape([...(open.get(id) ?? []), ...lowProps], Math.min(2, remaining));
          }
        await appendLandscape(
          plants,
          spec.decorTarget - structureActors.length - placements.length,
        );
      } else await appendLandscape(plants, missing);
    }
    if (fringe.length)
      await appendLandscape(fringe, spec.decorTarget - structureActors.length - placements.length);
    if (tileSet === "Redstone" && canyonLiquid && roadsideBudget() > 0) {
      const bounds = spec.playableBounds ?? {
        left: 3,
        bottom: 3,
        right: spec.width - 3,
        top: spec.height - 3,
      };
      const dryGround = [];
      const seed = seedFor(spec.seed, "dry canyon reserve");
      for (
        let y = Math.max(3, bounds.bottom - 3);
        y <= Math.min(spec.height - 3, bounds.top + 3);
        y += 0.93
      ) {
        for (
          let x = Math.max(3, bounds.left - 3);
          x <= Math.min(spec.width - 3, bounds.right + 3);
          x += 0.93
        ) {
          const grain = valueNoise(x / 4, y / 4, seed);
          const point = { x: x + 0.36 * grain, y: y + 0.31 * valueNoise(x, y, seed + 5) };
          if (canyonLiquid(point.x, point.y) || !(surface.heights.sample(point).mask & 255))
            continue;
          dryGround.push({
            ...point,
            actor: grain > 0.3 ? "RedstonePlant" : "RockSmall",
            scale: 0.41 + 0.11 * grain,
            rotation: Math.PI * (grain + 1),
            role: "redstone-dry-reserve",
            grain:
              grain +
              0.3 *
                Number(
                  canyonLiquid(point.x + 2.4, point.y) ||
                    canyonLiquid(point.x - 2.4, point.y) ||
                    canyonLiquid(point.x, point.y + 2.4),
                ),
          });
        }
      }
      dryGround.sort((a, b) => b.grain - a.grain);
      await appendLandscape(dryGround, roadsideBudget());
    }
    const count = structureActors.length + placements.length;
    if (count < spec.decorTarget)
      throw Error(`WORLD_DECOR_TARGET_SHORTFALL: placed ${count} of ${spec.decorTarget}`);
  }
  const frontage = await sceneFrontage(
    [spec, plan, structures, surface, measuredActor, used, fitCourtDecor],
    scenicTypes,
    campaign?.decorBudget.max ?? Infinity,
  );
  for (const { catalogId } of frontage.objects) {
    scenicTypes.add(catalogId);
    if (evidence && scenicActor(evidence, catalogId)) qualifying.add(catalogId);
  }
  placements.push(...frontage.objects);
  linked.groups.push(...frontage.groups);
  if (accents.length) {
    const fit = (groups: typeof accents) =>
      placeLinkedDecor(
        spec,
        { ...plan, decorGroups: groups },
        structures,
        surface,
        measuredActor,
        used,
        fitCourtDecor,
      );
    const extra: Awaited<ReturnType<typeof fit>> = { objects: [], groups: [] };
    for (const part of await tryAccents(accents, fit, retryAccent)) {
      extra.objects.push(...part.objects);
      extra.groups.push(...part.groups);
    }
    for (const { catalogId } of extra.objects) {
      scenicTypes.add(catalogId);
      if (evidence && scenicActor(evidence, catalogId)) qualifying.add(catalogId);
    }
    if (campaign && scenicTypes.size > campaign.decorBudget.max)
      throw Error("WORLD_DECOR_GROUP_BUDGET: accents exceed " + campaign.decorBudget.max);
    placements.push(...extra.objects);
    linked.groups.push(...extra.groups);
  }
  for (const zone of spec.zones.filter((z) => z.courtMarkings)) {
    const rejected: Record<string, number> = {};
    const reject = (why: string) => {
      rejected[why] = (rejected[why] ?? 0) + 1;
      return false;
    };
    const paint = courtMarkings(spec, zone.id, (p, material) => {
      const x = Math.floor(p.x),
        y = Math.floor(p.y);
      if (x < 1 || y < 1 || x >= spec.width - 1 || y >= spec.height - 1) return reject("bounds");
      if (dominantMaterial(surface, p.x, p.y) !== material) return reject("material");
      if (surface.heights.sample(p).slope > 0.24) return reject("slope");
      if ((surface.visibility?.raw(x, y) ?? 0) & 5) return reject("flags");
      if (riverDepth(p.x, p.y, structures) > 0.1 || canyonLiquid?.(p.x, p.y))
        return reject("water");
      if (used.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < q.radius + 0.18))
        return reject("reserved");
      if (
        placements.some(
          (q) => q.catalogId === "Decal" && Math.hypot(q.position.x - p.x, q.position.y - p.y) < 1,
        )
      )
        return reject("overlap");
      return true;
    });
    if (!paint.length) throw new CourtMarkingConflict(zone.id, "NO_SUPPORT", rejected);
    if (paint.length > roadsideBudget()) throw new CourtMarkingConflict(zone.id, "BUDGET");
    for (const variation of new Set(paint.map((p) => p.variation))) {
      const { actor } = await palette.resolveAsset("Decal", variation);
      if (campaign && !scenicTypes.has(actor.id) && scenicTypes.size >= campaign.decorBudget.max)
        throw new CourtMarkingConflict(zone.id, "BUDGET");
      scenicTypes.add(actor.id);
      if (evidence && scenicActor(evidence, actor.id)) qualifying.add(actor.id);
      const row = paint.filter((p) => p.variation === variation);
      for (const p of row) {
        if (!respectsScene(actor.id, p)) throw new CourtMarkingConflict(zone.id, "CAP");
        placements.push({
          kind: "Doodad",
          catalogId: actor.id,
          variation,
          position: { x: p.x, y: p.y, z: surface.heights.sample(p).height + 0.015 },
          flags: { HeightAbsolute: "1" },
          rotation: p.rotation,
        });
      }
      markings.push({
        from: zone.id,
        to: zone.id,
        material: dominantMaterial(surface, row[0].x, row[0].y)!,
        variation,
        count: row.length,
      });
    }
  }
  return { workDecks, frontage };
}
