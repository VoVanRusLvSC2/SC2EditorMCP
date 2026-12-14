import { promises as fs } from "node:fs";
import { projectPath } from "../../app/paths.js";
import type { TerrainSet } from "../document/codecs/flatTerrainFactory.js";
import { areaDistance, valueNoise } from "../../core/geometry.js";
import type { TerrainArea } from "../terrain/types.js";
import { routeEdgeDistance, seedFor, type WorldLayout, type WorldSpec } from "./plan.js";
import { roomDistance, structureLayout, riverDepth } from "./structures.js";
import { facilityPassageDistance, facilitySpaceDistance } from "./facility.js";
import { ruralWoodlandPalette } from "./woodlandPalette.js";
import { farmClearance } from "./agriaPlanting.js";
import { marsaraCliffRows } from "./marsaraArt.js";
import { railClearWidth, railDistance } from "./railways.js";

type PaintMode = "blend" | "hard_zones" | "mixed" | "by_intent";
type CliffShape = "ellipse" | "volcanic" | "ridge" | "terrace" | "scarp" | "none";
type SpatialStyle = "streets" | "groves" | "temple" | "citadel" | "annex";
export interface DecorRole {
  role: string;
  label: string;
  actors: string[];
  compactActors?: string[];
}
interface StyleEntry {
  profile: string;
  spatial?: SpatialStyle;
  cliffSet?: string;
  roles: DecorRole[];
  actors: string[];
  preferredActors?: string[];
  candidatePrefixes?: string[];
  materials: Partial<Record<"ground" | "path" | "floor" | "accent" | "scatter", string[]>>;
}
interface StyleCatalog {
  profiles: Record<string, { paint: PaintMode; cliff: CliffShape; tags: string[] }>;
  tilesets: Record<string, StyleEntry>;
}
type CliffStroke = Extract<TerrainArea, { type: "rectangle" }>;

export function campaignLandscapeEnabled(spec: WorldSpec) {
  return (
    spec.mode === "mission" &&
    (spec.landscape === "campaign" ||
      (spec.landscape === undefined &&
        (spec.width >= 128 && spec.height >= 128 ||
          (Math.min(spec.width, spec.height) >= 80 && spec.zones.every(zone => zone.tileSet === "MarSara") &&
            (spec.decorTarget !== undefined || spec.zones.some(zone => zone.artRole)))) &&
        spec.width <= 160 &&
        spec.height <= 160 &&
        spec.zones.every((zone) => !zone.actors.length && zone.distinctActors === 0)))
  );
}

export function planCampaignLandscape(
  spec: WorldSpec,
  layout: WorldLayout,
  terrainSets: TerrainSet[],
  catalog: StyleCatalog,
  structures = structureLayout(spec, layout),
  zonePalettes?: TerrainSet[],
) {
  const cliffSets = [...new Set(terrainSets.flatMap((s) => s.cliffs))];
  const zones=planLandscapeZones(layout,catalog,terrainSets,cliffSets,zonePalettes);
  const features: {
    zone: string;
    x: number;
    y: number;
    rx: number;
    ry: number;
    shape: CliffShape;
    cliffSet: number;
    form?: NonNullable<WorldSpec["zones"][number]["landform"]>;
    rotation?: number;
    strokes: CliffStroke[];
    peak?: CliffStroke[];
    fit?: {tested: number; compactFallback: boolean; contourConflicts: number};
  }[] = [];
  for (const [index, zone] of zones.entries()) {
    const form = layout.zones[index].landform;
    if (form === "plain") continue;
    const soft = form === "hill" || form === "basin";
    const shape = form === "ravine" ? "scarp" : form === "massif" ? "ridge" : soft ? "ellipse" : zone.shape;
    const before = features.length;
    if (
      shape === "none" ||
      (!soft && zone.cliffSet < 0) ||
      (layout.zones[index].biome === "engineered" &&
        (structures.embankments.length || layout.zones[index].composition))
    ) {
      if (form) throw Error("WORLD_LANDFORM_CLIFF_SET_UNAVAILABLE: " + zone.id);
      continue;
    }
    const seed = seedFor(spec.seed, zone.id + "/landforms");
    const random = (n: number) => (1 + valueNoise(n, 0, seed)) / 2;
    const blocks = layout.blocks.flatMap((owner, i) => (owner === index ? [i] : []));
    const columns = spec.width / 8;
    const shortMarSara = layout.zones[index].tileSet === "MarSara" && Math.min(spec.width, spec.height) <= 120;
    const regionalRock = layout.zones[index].tileSet === "Redstone" && !!layout.defense &&
      layout.zones[index].biome === "natural" && !soft;
    const playable = spec.playableBounds;
    const railDistrict = !!layout.railways && layout.zones[index].biome === "natural";
    const compact = Math.min(spec.width, spec.height) <= 80 || shortMarSara || railDistrict ||
      ((!!form || !!layout.defense) && Math.max(spec.width, spec.height) <= 120);
    const count = shape === "volcanic" && blocks.length >= (regionalRock ? 56 : 80) ? 2 : 1;
    const fit = !!form && spec.architecture?.sites[zone.id]?.composition?.fitRelief;
    const locked = fit ? structures.contours.filter(c => c.cliffLevel !== undefined || c.grade) : [];
    const standard = form ? 210 : 90;
    // Keep the normal search first. Then enumerate all even centres in the
    // owned 8x8 blocks, small enough for a narrow pocket beside a route.
    const extra = fit ? blocks.length * 16 : 0;
    for (let slot = 0; slot < count; slot++) {
      let contourConflicts = 0;
      for (let attempt = 0; attempt < standard + extra; attempt++) {
        const n = 6 * (90 * slot + attempt);
        const fallback = attempt >= standard;
        const cell = fallback ? (attempt - standard + (seed >>> 0)) % extra : 0;
        const block = blocks[fallback ? Math.floor(cell / 16) : Math.min(blocks.length - 1, Math.floor(random(n) * blocks.length))];
        const offset = (key: number) => form || regionalRock ? 2 * (Math.floor(random(key) * 3) - 1) : 0;
        const focus = regionalRock && form && attempt < 16 ? layout.zones[index].center : undefined;
        const x = focus ? 2 * Math.round(focus.x / 2) + 2 * (attempt % 4 - 1)
          : (block % columns) * 8 + (fallback ? 2 * (cell % 4) : 4 + offset(n + 3));
        const y = focus ? 2 * Math.round(focus.y / 2) + 2 * (Math.floor(attempt / 4) - 1)
          : Math.floor(block / columns) * 8 + (fallback ? 2 * (Math.floor(cell / 4) % 4) : 4 + offset(n + 4));
        const size = (radius: number) => {
          if (fallback) return 4;
          const fitted = compact ? Math.max(4, 2 * Math.floor(radius / 3)) : radius;
          if ((regionalRock || railDistrict) && attempt >= 28) {
            // Narrow strips between lava, roads and decks can still hold meaningful rock formations.
            const limit = attempt >= 72 ? 6 : attempt >= 50 ? 8 : 12;
            return Math.min(fitted, limit);
          }
          return (form && attempt >= 120) || (shortMarSara && attempt >= 54) ? Math.max(4, fitted - 2) : fitted;
        };
        const rx = size(8 + 2 * Math.floor(5 * random(n + 1)));
        const ry = size(
            shape === "ridge"
            ? 6 + 2 * Math.floor(3 * random(n + 2))
            : 8 + 2 * Math.floor(4 * random(n + 2)),
        );
        if (fit && (x < rx + 6 || y < ry + 6 || x > spec.width - rx - 6 || y > spec.height - ry - 6 ||
          layout.zones.some(z => Math.hypot(x-z.center.x,y-z.center.y) < (compact ? 8 : 11)))) continue;
        const strokes: CliffStroke[] = [];
        const phase = random(n + 5) * Math.PI * 2;
        const weathered = layout.zones[index].tileSet === "MarSara" && layout.zones[index].biome === "natural";
        const bands = (halfX: number, halfY: number) => {
          const rows: CliffStroke[] = [];
          for (let offset = -halfY; offset < halfY; offset += 2) {
            const t = (offset + 1) / halfY;
            const organic = form === "ravine" || form === "massif" || regionalRock;
            const taper = organic ? 0.83 + 0.16 * Math.sin(3 * t + phase) : 1;
            const width = Math.max(2, 2 * Math.floor(halfX * taper * Math.sqrt(1 - t * t) / 2));
            const shift = organic ? 2 * Math.round(0.63 * Math.sin(2.8 * t + phase)) :
              shape === "scarp" ? 2 * Math.round(0.6 * t) : 0;
            rows.push({
              type: "rectangle", minX: x - width + shift, maxX: x + width + shift,
              minY: y + offset, maxY: y + offset + 2,
            });
          }
          return rows;
        };
        if (shape === "terrace") {
          strokes.push({
            type: "rectangle",
            minX: x - rx,
            maxX: x + rx,
            minY: y - ry,
            maxY: y + ry,
          });
        } else if (!soft) {
          strokes.push(...(weathered ? marsaraCliffRows({ x, y }, rx, ry, phase) : bands(rx, ry)));
        }
        const footprint = regionalRock
          ? strokes
          : [{ minX: x - rx, maxX: x + rx, minY: y - ry, maxY: y + ry }];
        const points = [];
        for (const row of footprint) {
          const margin = 2;
          for (let yy = row.minY - margin; yy <= row.maxY + margin; yy += 2)
            for (let xx = row.minX - margin; xx <= row.maxX + margin; xx += 2)
              points.push({ x: xx, y: yy });
        }
        if (
          points.some(
            (p) =>
              p.x < 4 ||
              p.x > spec.width - 4 ||
              p.y < 4 ||
              p.y > spec.height - 4 ||
              (regionalRock && playable && (p.x < playable.left || p.x >= playable.right ||
                p.y < playable.bottom || p.y >= playable.top)) ||
              (regionalRock && layout.defense?.bases.some(({ bounds }) =>
                p.x >= bounds.minX - 2 && p.x <= bounds.maxX + 2 &&
                p.y >= bounds.minY - 2 && p.y <= bounds.maxY + 2)) ||
              (!regionalRock && layout.blocks[Math.floor(p.y / 8) * columns + Math.floor(p.x / 8)] !== index) ||
              layout.zones.some((z) =>
                (!regionalRock || z.landform === "plain" || z.biome === "engineered") &&
                Math.hypot(p.x - z.center.x, p.y - z.center.y) < (compact ? 8 : 11),
              ) ||
              layout.routes.some((r) => routeEdgeDistance(p, r) < (regionalRock ? 1.5 : compact ? 3 : 5)) ||
              layout.railways?.some(rail => railDistance(p, rail.segments) < railClearWidth + 2) ||
              (layout.railways && layout.defense?.bases.some(({ bounds }) => areaDistance(bounds, p) > -2)) ||
              layout.farmPlots?.some(plot => plot.access && farmClearance(plot, p) < 2) ||
              structures.facility.grounds.some((ground) => areaDistance(ground.area, p) >= -3) ||
              structures.facility.terraces.some((t) => areaDistance(t.area, p) >= -5) ||
              structures.facility.spaces.some((space) => facilitySpaceDistance(space, p) >= -3) ||
              structures.facility.passages.some((pass) => facilityPassageDistance(pass, p) < 3) ||
              structures.edges.some((edge) => edge.area && areaDistance(edge.area, p) >= -3) ||
              structures.chambers.some((room) => roomDistance(room, p.x, p.y) <= 3) ||
              (structures.pools.length > 0 && riverDepth(p.x, p.y, structures) > .025) ||
              structures.crossings.some((b) => {
                const axis = b.alongY ? p.y : p.x;
                return axis >= b.start - 4 && axis <= b.start + 12;
              }) ||
              features.some(
                (f) => Math.abs(p.x - f.x) <= f.rx + 4 && Math.abs(p.y - f.y) <= f.ry + 4,
              ),
          )
        )
          continue;
        // Native contour cliffs are applied after sculpting and can flatten
        // an entire proposal. Reserve the authored footprint and its fringe.
        if (locked.length && points.some(p => locked.some(c => areaDistance(c.area, p) >= -2))) {
          contourConflicts++;
          continue;
        }
        let peak = form === "massif" ? bands(Math.max(2, rx - 4), Math.max(2, ry - 4)) : undefined;
        if ((weathered || regionalRock) && peak) peak = peak.flatMap(row => {
          const shoulder = strokes.find(s => s.minY <= row.minY && s.maxY >= row.maxY);
          if (!shoulder) return [];
          const minX = Math.max(row.minX, shoulder.minX + 2), maxX = Math.min(row.maxX, shoulder.maxX - 2);
          return maxX - minX >= 2 ? [{ ...row, minX, maxX }] : [];
        });
        features.push({
          zone: zone.id,
          ...(fit && { fit: { tested: attempt + 1, compactFallback: fallback, contourConflicts } }),
          x,
          y,
          rx,
          ry,
          shape,
          cliffSet: zone.cliffSet,
          strokes,
          ...(form ? { form } : {}),
          ...(soft || form === "massif" ? { rotation: phase } : {}),
          ...(peak?.length ? { peak } : {}),
        });
        break;
      }
    }
    if (form && before === features.length)
      throw Error("WORLD_LANDFORM_CLEARANCE: " + zone.id + "/" + form);
  }
  checkLandscapeClearance(spec, layout, structures, features.length, zones);
  return { zones, cliffSets, features, decorBudget: spec.decorBudget ?? { min: 45, max: 65 } };
}
export type CampaignLandscape = ReturnType<typeof planCampaignLandscape>;

export async function readWorldStyles(): Promise<StyleCatalog> {
  const source = await fs.readFile(
    projectPath("resources/authoring-catalog/world-mission-styles.json"),
    "utf8",
  );
  return JSON.parse(source) as StyleCatalog;
}

export async function loadCampaignLandscape(
  spec: WorldSpec,
  layout: WorldLayout,
  sets: TerrainSet[],
  structures = structureLayout(spec, layout),
  zonePalettes?: TerrainSet[],
) {
  if (!campaignLandscapeEnabled(spec)) return undefined;
  return planCampaignLandscape(spec, layout, sets, await readWorldStyles(), structures, zonePalettes);
}

function planLandscapeZones(layout:WorldLayout,catalog:StyleCatalog,terrainSets:TerrainSet[],cliffSets:string[],zonePalettes?:TerrainSet[]){
  const zones = layout.zones.map((zone) => {
    const base = catalog.tilesets[zone.tileSet];
    const profile = zone.style ?? base?.profile;
    if (!profile || !catalog.profiles[profile])
      throw Error("WORLD_CAMPAIGN_STYLE_UNAVAILABLE: " + zone.tileSet);
    const preset = catalog.profiles[profile];
    const use =
      profile === base?.profile
        ? base
        : Object.values(catalog.tilesets).find((x) => x.profile === profile);
    const set = zonePalettes?.find((palette) => palette.id === zone.tileSet) ?? terrainSets[zone.bank];
    const isHard =
      preset.paint === "hard_zones" ||
      (preset.paint === "by_intent" && zone.biome === "engineered");
    const usable = (ids: string[] = []) => ids.filter((id) => set.textures.includes(id));
    const materials = zone.materials;
    const preferred = base?.materials;
    const ground =
      materials?.ground ??
      usable(isHard ? preferred?.floor : preferred?.ground)[0] ??
      set.textures[0];
    const road = materials?.road ?? usable(preferred?.path)[0] ?? set.textures[1] ?? ground;
    const accent = usable(preferred?.accent);
    const knownScatter = usable(preferred?.scatter);
    const scatter =
      materials?.scatter ??
      (knownScatter.length ? knownScatter : set.textures.filter((id) => !accent.includes(id)));
    return {
      id: zone.id,
      profile,
      style: preset.paint,
      spatial: use?.spatial,
      shape: preset.cliff,
      tags: preset.tags,
      roles: use?.roles ?? [],
      actors: use?.actors ?? [],
      preferredActors: use?.preferredActors ?? [],
      candidatePrefixes: use?.candidatePrefixes ?? [],
      materials: {
        ground,
        road,
        trim: materials?.trim ?? accent[0] ?? set.textures.at(-1)!,
        scatter: scatter.length ? scatter : [ground],
        accent,
      },
      cliffSet: cliffSets.indexOf(
        set.cliffs.find((id) => id === base?.cliffSet) ??
          set.cliffs.find((id) => (isHard ? /manmade/i.test(id) : /organic/i.test(id))) ??
          set.cliffs[0],
      ),
    };
  });
  return zones;
}

function checkLandscapeClearance(
  spec:WorldSpec, layout:WorldLayout, structures:ReturnType<typeof structureLayout>,
  featureCount:number, zones:ReturnType<typeof planLandscapeZones>,
){
  if (
    !featureCount &&
    !layout.defense &&
    !structures.embankments.length &&
    !structures.facility.spaces.length &&
    !structures.contours.some(contour => contour.cliffLevel !== undefined) &&
    !structures.edges.some((edge) => edge.area) &&
    zones.some((z, i) => z.cliffSet >= 0 && z.shape !== "none" && layout.zones[i].landform !== "plain") &&
    !ruralWoodlandPalette(spec) &&
    !layout.zones.every(zone => zone.tileSet === "MarSara")
  )
    throw Error(
      "WORLD_CAMPAIGN_CLIFF_CLEARANCE: no landform fits outside the protected routes and sites",
    );
}
