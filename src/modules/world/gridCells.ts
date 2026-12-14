import { areaDistance } from "../../core/geometry.js";
import {cliffInventory,clipSegment,isTierEdge} from "./gridGeometry.js";

import { architectureStep as step, type architectureMaterialLegend } from "./architectureSurface.js";
import type { Survey } from "./tacticalSchemeInputs.js";

type Point = [number, number];
type Bounds = [number, number, number, number];

export function objectCategory({ kind, id }: Survey["placements"][number]) {
  if (kind === "TerrainObject") return "Объект поверхности";
  if (kind === "Unit") {
    if (/^(MineralField|MineralPickup|MineralCrystal|VespeneGeyser|RichMineralField|SpacePlatformGeyser)|ScrapSalvage/i.test(id))
      return "Ресурсы";
    if (/^(Food\d+|StartLocation)$/i.test(id)) return "Служебные";
    if (/^PalletGas|^ScrapHuge/i.test(id)) return "Ресурсы";
    if (/CommandCenter|Fortress|Barracks|Factory|Starport|(?:Supply)?Depot|Refinery|Bunker|Turret|Hatchery|Nexus|Armory|MercCompound|TechLab|Reactor|EngineeringBay|GhostAcademy/i.test(id))
      return "Постройки";
    return "Юниты";
  }
  if (/Decal|RoadMark/i.test(id)) return "Разметка";
  if (/Light|Lamp/i.test(id)) return "Освещение";
  if (/Fence|Barrier|Barricade|(?:^|[a-z])Wall|Gate/i.test(id)) return "Ограждения";
  if (/Crane|FanVent|Elevator|Pipe|WaterTank|Compactor|Crusher|Conveyor|Turbine|Generator/i.test(id)) return "Оборудование";
  if (/Tree|Shrub|Foliage|Cactus|Bush|Grass/i.test(id)) return "Растительность";
  if (/Rock|Boulder|CliffDebris/i.test(id)) return "Камни";
  return "Декор";
}

export function architectureGrid(survey: Survey, materialLegend: Awaited<ReturnType<typeof architectureMaterialLegend>> = {}) {
  const { width, height, heightRows, cliffLevels, playable } = survey;
  const columns = Math.ceil(width / step), rows = Math.ceil(height / step);
  const cliffBlocks = Array.from({ length: columns * rows }, () => [] as NonNullable<Survey["cliffTiles"]>);
  for (const tile of survey.cliffTiles ?? [])
    cliffBlocks[Math.floor((tile.y + 1) / step) * columns + Math.floor((tile.x + 1) / step)].push(tile);
  const surfaceObjects = survey.placements.flatMap(object => object.kind === "TerrainObject" && object.extent ?
    [{ id: object.id, center: [object.x, object.y], bounds: object.extent }] : []);
  const placements = Array.from({ length: columns * rows }, () => new Map<string, {
    id: string; kind: Survey["placements"][number]["kind"]; category: string; owner?: number;
    count: number; centers: Point[];
  }>());
  for (const object of survey.placements) {
    const column = Math.min(columns - 1, Math.floor(object.x / step));
    const row = Math.min(rows - 1, Math.floor(object.y / step));
    const entries = placements[row * columns + column];
    const key = [object.kind, object.id, object.owner ?? ""].join("/");
    const entry = entries.get(key) ?? { kind: object.kind, id: object.id, category: objectCategory(object),
      ...(object.owner !== undefined ? { owner: object.owner } : {}), count: 0, centers: [] };
    entry.count++;
    entry.centers.push([object.x, object.y]);
    entries.set(key, entry);
  }
  const traces = {
    roads: Object.entries(survey.roads).map(([id, points]) => ({ id, points, pad: (survey.roadWidths?.[id] ?? 0) / 2 })),
    walls: (survey.walls ?? []).map((points, i) => ({ id: i + 1, points, pad: 0 })),
    ramps: (survey.ramps ?? []).map((points, i) => ({ id: i + 1, points, pad: 0 })),
  };
  const zones = (survey.zones ?? []).map(zone => ({
    ...zone,
    area: zone.outline ? { type: "polygon" as const, points: zone.outline.map(([x, y]) => ({ x, y })) } : undefined,
  }));
  const zoneMaterials = new Map(zones.map(zone => [zone.id, new Map<string, number>()]));
  const zoneObjects = new Map(zones.map(zone => [zone.id, new Map<string, number>()]));
  const zoneAt = (x: number, y: number) => {
    let best = Infinity, result: typeof zones[number] | undefined;
    for (const zone of zones) {
      const dist = (zone.area && areaDistance(zone.area, { x, y }) >= 0 ? -1000 : 0) + Math.hypot(x - zone.xy[0], y - zone.xy[1]);
      if (dist < best) { best = dist; result = zone; }
    }
    return result?.id;
  };
  for (const object of survey.placements) {
    const zone = zoneAt(object.x, object.y);
    const counts = zone !== undefined ? zoneObjects.get(zone) : undefined;
    if (counts) counts.set(object.id, (counts.get(object.id) ?? 0) + 1);
  }
  const ordered = (values: Map<string, number>) =>
    Object.fromEntries([...values].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])));
  const cells = Array.from({ length: columns * rows }, (_, i) => {
    const column = i % columns, row = Math.floor(i / columns), x = column * step, y = row * step;
    const endX = Math.min(x + step, width), endY = Math.min(y + step, height);
    const bounds: Bounds = [x, y, endX, endY];
    const territories = new Map<string, number>();
    const materials = new Map<string, number>();
    const levels = new Set<number>();
    let cliffCells = 0, playableCells = 0, minZ = Infinity, maxZ = -Infinity;
    for (let sy = y; sy <= endY; sy++) for (let sx = x; sx <= endX; sx++) {
      minZ = Math.min(minZ, heightRows[sy][sx]);
      maxZ = Math.max(maxZ, heightRows[sy][sx]);
      if (sx === endX || sy === endY) continue;
      levels.add(cliffLevels[sy][sx]);
      cliffCells += isTierEdge(cliffLevels, sx, sy) ? 1 : 0;
      if (!playable || sx + .5 >= playable.left && sy + .5 >= playable.bottom &&
          sx + .5 <= playable.right && sy + .5 <= playable.top) playableCells++;
      const zone = zoneAt(sx + .5, sy + .5);
      if (zone) territories.set(zone, (territories.get(zone) ?? 0) + 1);
      const material = survey.materialCells?.[sy][sx];
      if (material) {
        materials.set(material, (materials.get(material) ?? 0) + 1);
        const totals = zone !== undefined ? zoneMaterials.get(zone) : undefined;
        if (totals) totals.set(material, (totals.get(material) ?? 0) + 1);
      }
    }
    const hits = <T>(lines: Array<{ id: T; points: Point[]; pad: number }>) =>
      lines.filter(({ points, pad }) => points.some((p, index) => index > 0 &&
        clipSegment(points[index - 1], p, [x - pad, y - pad, endX + pad, endY + pad]))).map(line => line.id);
    const textureBlock = survey.textureBlocks?.[i];
    return {
      column, row, bounds, playableCells, cliffCells,
      terrainCells: (endX - x) * (endY - y), elevation: [Number(minZ.toFixed(2)), Number(maxZ.toFixed(2))],
      ...(survey.cliffTiles ? { cliffTypes: cliffInventory(cliffBlocks[i], heightRows) } : {}),
      levels: [...levels].sort((a, b) => a - b), zones: ordered(territories), materials: ordered(materials),
      ...(survey.materialCells ? { materialTiles: survey.materialCells.slice(y, endY).map(line => line.slice(x, endX)) } : {}),
      ...(textureBlock ? { textureMix: { ...textureBlock, weights: ordered(new Map(Object.entries(textureBlock.weights))) } } : {}),
      objects: [...placements[i].values()].sort((a, b) =>
        a.category.localeCompare(b.category) || b.count - a.count || a.id.localeCompare(b.id)),
      surfaceObjects: surfaceObjects.filter(({ bounds: [left, bottom, right, top] }) =>
        left < endX && right > x && bottom < endY && top > y),
      roads: hits(traces.roads), walls: hits(traces.walls), ramps: hits(traces.ramps),
    };
  });
  const zonesWithBlocks = (survey.zones ?? []).map(zone => ({
    ...zone, blocks: cells.flatMap((cell, index) => Object.hasOwn(cell.zones, zone.id) ? [index] : []),
    materials: ordered(zoneMaterials.get(zone.id)!),
    objects: ordered(zoneObjects.get(zone.id)!),
  }));
  return { version: 1, name: survey.name, width, height, step, columns, rows, gridOrigin: survey.source.gridOrigin,
    source: survey.source, materialLegend,
    blockBounds: "minX, minY, maxX exclusive, maxY exclusive",
    materialTileOrder: "from southwest, east across columns and north across rows",
    objectAssignment: "placement center",
    ...(survey.textureBlocks ? { textureSampling: { texelsPerCell: 64, weights: "sum of native mask weights by texture ID" } } : {}),
    ...(survey.brief ? { brief: survey.brief } : {}), zones: zonesWithBlocks, cells };
}
