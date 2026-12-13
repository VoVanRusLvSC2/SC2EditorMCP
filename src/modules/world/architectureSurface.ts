import type { PlacedObjectRecord } from "../../core/formats/placementDocument.js";
import type { Point2 } from "../terrain/types.js";
import type { WorldLayout, WorldSpec } from "./plan.js";
import type { TextureNote } from "../mission/materialStyles.js";
import { StyleCatalog } from "../../core/authoring/styleCatalog.js";
import type { TerrainState } from "../terrain/operations.js";
import { parseTerrainXml } from "../terrain/surface/format/terrain-params.js";
import { dominantMaterial } from "./linkedDecor.js";
import { landscapeBrief } from "./landscapeSemantics.js";
import { portSurfaceFootprint } from "./portSurfaceWorks.js";
import type { Structures } from "./structures.js";
import { escortWaypoints } from "./stages.js";

export const architectureStep = 5;
const maskTexels = 8;

/** Read the native 2×2 cliff and ramp records, including the selected CCliff set. */
export function sampleArchitectureCliffs(state: TerrainState) {
  const { descriptor } = state;
  const { cliffCells, cliffSets } = parseTerrainXml(descriptor.source);
  const columns = Math.floor((descriptor.width - 1) / 2), rows = Math.floor((descriptor.height - 1) / 2);
  return { cliffTiles: (cliffCells ?? []).flatMap(({ index, flags, cliffSetIndex, variation }) => {
    if (!(flags & 3) || index >= columns * rows) return [];
    return [{ x: (index % columns) * 2, y: Math.floor(index / columns) * 2, flags,
      set: cliffSets?.[cliffSetIndex] ?? null, variant: variation }];
  }) };
}

/** Sample painted liquid below the local catalog's default water plane. */
export function sampleArchitectureWater(state: TerrainState) {
  const { descriptor, heights, water, waterCatalog } = state;
  if (!water?.coverageKnown) return {};
  const materials = new Map(waterCatalog?.list().map(material => [
    material.id, material.states.find(s => s.index === "0")?.fields.Height,
  ]));
  const width = descriptor.width - 1, height = descriptor.height - 1;
  const cells = Array.from({ length: height }, () => Array<0 | 1 | 2>(width).fill(0));
  for (const { area, template } of water.list().entries) {
    if (!area) continue;
    const heightValue = materials.get(template);
    const plane = heightValue?.trim() ? Number(heightValue) : NaN;
    const [ox, oy] = descriptor.offset, [sx, sy] = descriptor.scale;
    const left = Math.max(0, Math.ceil((area.minX - ox) / sx - .5));
    const bottom = Math.max(0, Math.ceil((area.minY - oy) / sy - .5));
    const right = Math.min(width, Math.ceil((area.maxX - ox) / sx - .5));
    const top = Math.min(height, Math.ceil((area.maxY - oy) / sy - .5));
    for (let y = bottom; y < top; y++) for (let x = left; x < right; x++) {
      const z = heights.sample({ x: ox + (x + .5) * sx, y: oy + (y + .5) * sy }).height;
      if (Number.isFinite(plane)) {
        if (z < plane) cells[y][x] = 1;
      } else if (cells[y][x] !== 1) cells[y][x] = 2;
    }
  }
  return { waterCells: cells };
}

/** Sample the saved mask, retaining separate measurements for each texture bank. */
export function sampleArchitectureSurface(state: TerrainState) {
  const { masks, syncTextures, descriptor } = state;
  if (!masks || !syncTextures) return {};
  const width = descriptor.width - 1, height = descriptor.height - 1;
  const columns = Math.ceil(width / architectureStep), rows = Math.ceil(height / architectureStep);
  const blocks = Array.from({ length: columns * rows }, () => ({
    layers: new Map<string, number>(), paintedTexels: 0, mixedTexels: 0,
  }));
  const bankBits = new Map<number, number[]>();
  const materialCells = Array.from({ length: height }, (_, y) => Array.from({ length: width }, (_, x) => {
    const bank = descriptor.blockSet(x, y) * 8;
    let bits = bankBits.get(bank);
    if (!bits) {
      const palette = Array.from({ length: 8 }, (_, layer) => syncTextures.names[bank + layer]);
      bits = palette.map(id => 1 << palette.indexOf(id));
      bankBits.set(bank, bits);
    }
    const block = blocks[Math.floor(y / architectureStep) * columns + Math.floor(x / architectureStep)];
    const totals = new Uint32Array(8);
    for (let my = y * maskTexels; my < (y + 1) * maskTexels; my++) {
      for (let mx = x * maskTexels; mx < (x + 1) * maskTexels; mx++) {
        let layers = 0;
        for (let layer = 0; layer < totals.length; layer++) {
          const weight = masks.get(mx, my, layer);
          if (!weight) continue;
          totals[layer] += weight;
          layers |= bits[layer];
        }
        if (layers > 0) block.paintedTexels++;
        if (layers & (layers - 1)) block.mixedTexels++;
      }
    }
    totals.forEach((amount, slot) => {
      if (!amount) return;
      const id = syncTextures.names[bank + slot];
      if (!id) throw Error("WORLD_ARCHITECTURE_UNNAMED_TEXTURE_SLOT");
      block.layers.set(id, (block.layers.get(id) ?? 0) + amount);
    });
    return dominantMaterial(state, x + .5, y + .5) ?? "";
  }));
  return { materialCells, textureBlocks: blocks.map(({ layers, ...block }) => ({
    ...block, weights: Object.fromEntries(layers),
  })) };
}

const catalog = new StyleCatalog();
const roleLabels = {
  ground: "Грунт", trail: "Дорога", rock: "Камень", vegetation: "Растительность",
  floor: "Настил", trim: "Деталь покрытия",
} as const;
// Ordered for small SC2 palettes. Reserve the olive water fill for the hydrography layer.
const colors = ["#dfa44e", "#8c73ae", "#75aeca", "#e0d8bc", "#ae6156", "#3c968c", "#ca8cae", "#788395"];

function materialColors(ids: string[]) {
  const swatches = [...colors];
  if (ids.length > swatches.length) {
    const channel = (hex: string, start: number) => parseInt(hex.slice(start, start + 2), 16);
    const distance = (a: string, b: string) =>
      2 * (channel(a,1) - channel(b,1)) ** 2 + 4 * (channel(a,3) - channel(b,3)) ** 2 +
      3 * (channel(a,5) - channel(b,5)) ** 2;
    const candidates = [];
    const levels = [76,108,140,172,204,236];
    for (const red of levels) for (const green of levels) for (const blue of levels)
      candidates.push("#" + [red,green,blue].map(n => n.toString(16).padStart(2,"0")).join(""));
    const clearance = candidates.map(c => Math.min(...[...swatches,"#7da741","#5b9c9b"].map(other => distance(c,other))));
    while (swatches.length < ids.length && candidates.length) {
      const index = clearance.indexOf(Math.max(...clearance));
      const next = candidates.splice(index,1)[0];
      clearance.splice(index,1);
      swatches.push(next);
      candidates.forEach((c,i) => {clearance[i] = Math.min(clearance[i], distance(c,next));});
    }
  }
  // Up to 128 slots across two native maps. Larger imported surveys still get a labeled swatch.
  return new Map(ids.map((id,i)=>[id,{color:swatches[i % swatches.length],code:"М"+(i+1)}]));
}

export async function architectureMaterialLegend(ids: string[], comparisonIds: string[] = []) {
  if (!ids.length) return {};
  const notes = await catalog.read<Record<string, TextureNote>>("style_rules/texture_descriptions.json");
  const palette = materialColors([...new Set([...comparisonIds,...ids])].sort());
  return Object.fromEntries(ids.slice().sort().map((id) => {
    const note = Object.hasOwn(notes, id) ? notes[id] : undefined;
    return [id, {
      name: note?.labelRu ?? id,
      type: note?.typeRu || note?.roles.map(role => roleLabels[role]).filter(Boolean).join(" / ") || "Тип не размечен",
      description: note?.description, use: note?.use,
      ...palette.get(id)!,
    }];
  }));
}

/** Read the serialized centers of embedded terrain objects. */
export function architectureTerrainObjects(state: TerrainState) {
  const { descriptor } = state;
  return descriptor.parsed.nodes.flatMap(({ tag, attrs }) => {
    if (tag !== "cliffDoodad" || !attrs.name || !attrs.pos) return [];
    const [x, y] = attrs.pos.trim().split(/\s+/).map(Number);
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 ||
      x > descriptor.width - 1 || y > descriptor.height - 1) return [];
    const portFloor = /^PortZionGridFloor(?:Circle)?TO[123]$/.test(attrs.name);
    const valhallaFloor = /^Valhalla(?:GlassFloor[12]|GridFloor[12]|Grid45Floor[13])$/.test(attrs.name);
    const extent: [number, number, number, number] | undefined = portFloor || valhallaFloor
      ? (() => {
          const box = portFloor ? portSurfaceFootprint({ center: { x, y } }) :
            { minX: x - 3, minY: y - 3, maxX: x + 3, maxY: y + 3 };
          return [Math.max(0, box.minX), Math.max(0, box.minY),
            Math.min(descriptor.width - 1, box.maxX), Math.min(descriptor.height - 1, box.maxY)];
        })() : undefined;
    return [{ kind: "TerrainObject" as const, id: attrs.name, x, y, ...(extent ? { extent } : {}) }];
  });
}

export function architectureStoryLayers(spec: WorldSpec, layout: WorldLayout, structures: Pick<Structures, "contours">) {
  const campaignArchitecture = layout.architecture;
  const xy = ({ x, y }: Point2): [number, number] => [x, y];
  const allDirections = campaignArchitecture?.journeys.flatMap(journey =>
    journey.options.map((option, i) => ({
      id: journey.id + "-" + i,
      title: option.title.length > 80 ? option.title.slice(0, 79).trimEnd() + "…" : option.title,
      kind: "design" as const,
      reason: (option.rewards.join(" · ") || option.via.map(id =>
        campaignArchitecture.sites.find(site => site.id === id)?.title ?? id).join(" → ")).slice(0, 220),
      points: option.legs.flatMap((leg, step) => {
        const route = layout.routes[leg];
        const routePoints = route.from === option.via[step] ? route.points : [...route.points].reverse();
        const points = [option.stops[step], ...routePoints.slice(1, -1), option.stops[step + 1]];
        return (step ? points.slice(1) : points).map(xy);
      }),
    })));
  const directions = allDirections?.slice(0, 4);
  const designedScenes = campaignArchitecture?.scenes?.map(scene => ({ ...scene, at: xy(scene.at) }));
  const actorJourney = campaignArchitecture?.actorJourney;
  const actorRoute = actorJourney && allDirections?.find(direction => direction.id === actorJourney.journey + "-0");
  const designedActorRoute = actorRoute && { title: actorJourney.title, points: actorRoute.points };
  const focus = spec.architecture?.firstLook;
  const sideRoutes = [...(focus?.sideRoutes ?? []), ...(focus?.service ? [focus.service] : [])];
  const attackRoutes = new Map((spec.stages ?? []).flatMap(stage => (stage.waves ?? []).map(wave => {
    const stops = [wave.from, ...wave.through, stage.zone];
    return [stops.join("/"), escortWaypoints(stops, layout.routes).map(xy)] as const;
  })));
  const firstLook = focus && {
    serviceNote: focus.serviceNote,
    routes: [
      ...(allDirections ?? []).flatMap(direction => {
        const kind = direction.id === focus.advance + "-0" ? "advance" :
          focus.approach.some(id => direction.id === id + "-0") ? "approach" : undefined;
        return kind ? [{ kind, points: direction.points }] : [];
      }),
      ...layout.routes.flatMap(route => sideRoutes.some(pair => pair.includes(route.from) && pair.includes(route.to))
        ? [{ kind: "service", points: route.points.map(xy) }] : []),
      ...[...attackRoutes.values()].map(points => ({ kind: "attack", points })),
    ],
    stops: focus.stops.map(({ site, kind, title, footprint }) => {
      const area = kind === "approach" ? spec.architecture?.sites[site]?.actionArea : undefined;
      const center = layout.zones.find(zone => zone.id === site)!.center;
      return { at: xy(area ?? center), kind, title,
        ...(footprint && { outline: structures.contours.find(contour => contour.id === footprint)?.points.map(xy),
          outlineEvidence: "plan" as const }) };
    }),
  };
  return { directions, firstLook, designedScenes, designedActorRoute };
}

/** Evidence common to native references and emitted maps. */
export function architecturePlacements(objects: PlacedObjectRecord[], width: number, height: number) {
  return objects.flatMap(object => {
    if (!object.catalogId || !object.position ||
        (object.kind !== "ObjectUnit" && object.kind !== "ObjectDoodad")) return [];
    const [x, y] = object.position.split(",").map(Number);
    const scale = Number(object.attributes.Scale?.split(",")[0]);
    return x >= 0 && x <= width && y >= 0 && y <= height ? [{ kind: object.kind === "ObjectUnit" ? "Unit" as const : "Doodad" as const, id: object.catalogId, x, y,
      owner: Number(object.attributes.Player ?? 0), rotation: Number(object.rotation ?? 0),
      ...(Number.isFinite(scale) && scale > 0 && { scale }) }] : [];
  });
}

export function archiveArchitectureGeometry(state: TerrainState, objects: PlacedObjectRecord[]) {
  const { heights, descriptor, visibility } = state;
  const width = descriptor.width - 1, height = descriptor.height - 1;
  const grid = <T>(w: number, h: number, sample: (x: number, y: number) => T) =>
    Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => sample(x, y)));
  const pointFrom = (raw?: string) => raw?.match(/c=\(([^,]+),\s*([^)]+)\)/)?.slice(1).map(Number);
  const inside = (x: number, y: number) => x >= 0 && x <= width && y >= 0 && y <= height;
  const ramps = descriptor.parsed.nodes.filter(node => node.tag === "ramp").flatMap(({ attrs }) => {
    const base = pointFrom(attrs.base), middle = pointFrom(attrs.mid);
    if (!base || !middle) return [];
    const other = middle.map((value, i) => 2 * value - base[i]);
    if (![base, other].every(([x, y]) => inside(x, y))) return [];
    const elevation = ([x, y]: number[]) => heights.sample({ x, y }).height;
    return [elevation(base) <= elevation(other) ? [base, other] : [other, base]];
  });
  const placements = architecturePlacements(objects, width, height);
  return { width, height, ramps,
    heightRows: grid(width + 1, height + 1, (x, y) => heights.z(x, y)),
    cliffLevels: grid(width + 1, height + 1, (x, y) => heights.mask(x, y) & 255),
    cliffMeshCells: grid(width, height, (x, y) => (visibility?.raw(x, y) ?? 0) & 1),
    ...sampleArchitectureCliffs(state), placements: [...placements, ...architectureTerrainObjects(state)],
  };
}

/** Assemble the same tactical survey the standalone viewer accepts, from finished world components. */
export function compiledArchitectureSurvey(spec: WorldSpec, layout: WorldLayout, structures: Pick<Structures, "contours" | "edges" | "facility" | "workDecks">, state: TerrainState,
  objects: PlacedObjectRecord[], planId: string, revision: string) {
  const xy = ({ x, y }: Point2): [number, number] => [x, y];
  const routes = layout.routes.map((route, i) => ({ ...route, id: route.from + "-" + route.to + "-" + i }));
  const zones = layout.zones.map(zone => {
    const floor = layout.portFloors?.find(floor => floor.zone === zone.id);
    return { id: zone.id, title: (spec.architecture?.sites[zone.id]?.title ?? zone.id).slice(0, 64),
      xy: xy(zone.center), ...(floor ? { outline: floor.outline.map(xy) } : {}) };
  });
  return { version: 1, name: spec.name.slice(0, 64), source: { gridOrigin: "southwest", planId, sha256: revision },
    ...archiveArchitectureGeometry(state, objects),
    playable: spec.playableBounds, zones, brief: landscapeBrief(spec),
    ...architectureStoryLayers(spec, layout, structures),
    walls: structures.edges.map(edge => [xy(edge.from), xy(edge.to)]).slice(0, 512),
    platforms: [
      ...structures.contours.filter(contour => contour.cliffLevel === undefined).map(contour => contour.points.map(xy)),
      ...structures.workDecks.map(deck => deck.area.points.map(xy)),
    ].slice(0, 96),
    interiors: structures.facility.spaces.flatMap(space => space.purpose ? [{
      id: space.id, zone: space.zone, title: space.title ?? space.id, purpose: space.purpose,
      at: xy(space.center), floor: space.floor,
      size: [space.width, space.height],
      aisles: (space.aisles ?? []).map(aisle => ({ from: xy(aisle.from), to: xy(aisle.to), width: aisle.width })),
    }] : []),
    roads: Object.fromEntries(routes.map(route => [route.id, route.points.map(xy)])),
    roadWidths: Object.fromEntries(routes.map(route => [route.id, route.width])),
    features: zones.filter(zone => spec.architecture?.sites[zone.id] || spec.starts.includes(zone.id) ||
      spec.objective === zone.id || spec.zones.some(z => z.id === zone.id && z.landscapeScene)).slice(0, 12).map(zone => ({
      title: zone.title.slice(0, 60), xy: zone.xy, outline: zone.outline,
      role: spec.starts.includes(zone.id) ? "entry" : zone.id === spec.objective ? "objective" : "checkpoint",
    })),
    ...sampleArchitectureSurface(state), ...sampleArchitectureWater(state),
  };
}
