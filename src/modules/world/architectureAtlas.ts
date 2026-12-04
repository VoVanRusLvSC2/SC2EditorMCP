import type { architectureGrid } from "./architectureGrid.js";
import type { Survey } from "./tacticalScheme.js";

type Point = [number, number];
type Bounds = [number, number, number, number];
type Grid = ReturnType<typeof architectureGrid>;
type ObjectGroup = Grid["cells"][number]["objects"][number];
type CliffTile = NonNullable<Survey["cliffTiles"]>[number];
const sectorStep = 25;
const round = (n: number) => Number(n.toFixed(2));
const ordered = (counts: Map<string, number>) =>
  Object.fromEntries([...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])));
const escape = (text: string) => text.replace(/[&<>"']/g, ch =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

export function clipSegment([ax, ay]: Point, [bx, by]: Point, [left, bottom, right, top]: Bounds): [Point, Point] | undefined {
  let low = 0, high = 1;
  for (const [from, to, min, max] of [[ax, bx, left, right], [ay, by, bottom, top]]) {
    if (from === to) {
      if (from < min || from > max) return;
      continue;
    }
    const a = (min - from) / (to - from), b = (max - from) / (to - from);
    low = Math.max(low, Math.min(a, b));
    high = Math.min(high, Math.max(a, b));
    if (low > high) return;
  }
  return [[ax + low * (bx - ax), ay + low * (by - ay)], [ax + high * (bx - ax), ay + high * (by - ay)]];
}

export function isTierEdge(levels: number[][], x: number, y: number) {
  const level = levels[y][x];
  return level !== levels[y][x + 1] || level !== levels[y + 1][x] || level !== levels[y + 1][x + 1];
}

function boundsOf(points: Point[]): Bounds {
  const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
  return [round(Math.min(...xs)), round(Math.min(...ys)), round(Math.max(...xs)), round(Math.max(...ys))];
}

function lineLength(segments: [Point, Point][]) {
  return round(segments.reduce((sum, [[ax, ay], [bx, by]]) => sum + Math.hypot(bx - ax, by - ay), 0));
}

const ownerColors = ["#eaefec", "#63bfff", "#ffa15b", "#f795cb", "#cea2ff", "#ffdb78", "#75e0bd",
  "#ee8795", "#9eacff", "#a9d98d", "#73ddd9", "#c5a985", "#afc151", "#ab9bb8", "#ec9d91", "#abd0e4", "#e7b6fc"];
const colorOf = (owner?: number) => owner === undefined ? "#e4eceb" : ownerColors[owner];
const isMarker = (group: ObjectGroup) => group.kind === "Unit" && group.category !== "Ресурсы" && group.category !== "Служебные";

export function cliffInventory(tiles: CliffTile[], heights: number[][]) {
  const grouped = new Map<string | null, { set: string | null; walls: number; rampTiles: number; heightDelta: [number, number] | null }>();
  for (const tile of tiles) {
    const { x, y, set, flags } = tile;
    const group = grouped.get(set) ?? { set, walls: 0, rampTiles: 0, heightDelta: null };
    if (flags & 2) group.rampTiles++;
    else {
      group.walls++;
      const z = heights.slice(y, y + 3).flatMap(row => row.slice(x, x + 3));
      const delta = round(Math.max(...z) - Math.min(...z));
      group.heightDelta = group.heightDelta ?
        [Math.min(delta, group.heightDelta[0]), Math.max(delta, group.heightDelta[1])] : [delta, delta];
    }
    grouped.set(set, group);
  }
  return [...grouped.values()].sort((a, b) => (a.set ?? "").localeCompare(b.set ?? ""));
}

export function architectureAtlas(survey: Survey, grid: Grid) {
  const { width, height, cliffLevels, heightRows, waterCells, cliffTiles } = survey;
  const cliffColors = ["#d9b07c", "#83baca", "#df8bb2", "#a9cd93"];
  const cliffTypes = cliffInventory(cliffTiles ?? [], heightRows).map((type, i) =>
    ({ ...type, color: cliffColors[i % cliffColors.length] }));
  const sloped = new Uint8Array(width * height), plateau = new Int32Array(width * height);
  const tiers = new Uint8Array(width * height);
  const dryPlayableTiers = new Set<number>();
  const playable = survey.playable ?? { left: 0, bottom: 0, right: width, top: height };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    const [a, b] = [heightRows[y][x], heightRows[y][x + 1]];
    const [c, d] = [heightRows[y + 1][x], heightRows[y + 1][x + 1]];
    const angle = Math.atan(Math.hypot((b - a + d - c) / 2, (c - a + d - b) / 2)) * 180 / Math.PI;
    const tier = cliffLevels[y][x];
    tiers[i] = tier;
    sloped[i] = isTierEdge(cliffLevels, x, y) ? 3 : angle >= 22 ? 2 : angle >= 8 ? 1 : 0;
    if (tier > 0 && !waterCells?.[y][x] && x + .5 >= playable.left && x + .5 <= playable.right &&
        y + .5 >= playable.bottom && y + .5 <= playable.top) dryPlayableTiers.add(tier);
  }
  const baseLevel = dryPlayableTiers.size ? Math.min(...dryPlayableTiers) : 0;
  const componentSizes = (matches: (x: number, y: number) => boolean) => {
    const active = Uint8Array.from(tiers, (_, i) => +matches(i % width, Math.floor(i / width)));
    const sizes: number[] = [];
    for (let i = 0; i < active.length; i++) {
      if (!active[i]) continue;
      const queue = [i];
      active[i] = 0;
      for (let j = 0; j < queue.length; j++) {
        const index = queue[j], x = index % width, y = Math.floor(index / width);
        for (const next of [x > 0 ? index - 1 : -1, x + 1 < width ? index + 1 : -1,
          y > 0 ? index - width : -1, y + 1 < height ? index + width : -1]) {
          if (next < 0 || !active[next]) continue;
          active[next] = 0;
          queue.push(next);
        }
      }
      sizes.push(queue.length);
    }
    return sizes.sort((a, b) => b - a);
  };
  const cliffComponents = componentSizes((x, y) => sloped[y * width + x] === 3);
  const waterComponents = waterCells && componentSizes((x, y) => waterCells[y][x] === 1);
  const sites: Array<{ id: string; tier: number; cells: number; at: Point; bounds: Bounds }> = [];
  const siteComponents = new Map<number, string>();
  let component = 0;
  for (let i = 0; i < tiers.length; i++) {
    if (plateau[i] || tiers[i] <= baseLevel || sloped[i] === 3) continue;
    const id = ++component, stack = [i], tier = tiers[i];
    plateau[i] = id;
    let left = width, bottom = height, right = 0, top = 0;
    for (let j = 0; j < stack.length; j++) {
      const index = stack[j], x = index % width, y = Math.floor(index / width);
      left = Math.min(left, x); bottom = Math.min(bottom, y);
      right = Math.max(right, x + 1); top = Math.max(top, y + 1);
      for (const next of [x > 0 ? index - 1 : -1, x + 1 < width ? index + 1 : -1,
        y > 0 ? index - width : -1, y + 1 < height ? index + width : -1]) {
        if (next < 0 || plateau[next] || tiers[next] !== tier || sloped[next] === 3) continue;
        plateau[next] = id;
        stack.push(next);
      }
    }
    if (stack.length < 9) continue;
    const cx = (left + right) / 2, cy = (bottom + top) / 2;
    const marker = stack.reduce((best, next) => {
      const dist = (index: number) => (index % width + .5 - cx) ** 2 + (Math.floor(index / width) + .5 - cy) ** 2;
      return dist(next) < dist(best) ? next : best;
    }, stack[0]);
    sites.push({ id: "У" + (sites.length + 1), tier, cells: stack.length,
      at: [marker % width + .5, Math.floor(marker / width) + .5], bounds: [left, bottom, right, top] });
    siteComponents.set(id, sites.at(-1)!.id);
  }
  const routes = Object.entries(survey.roads).map(([name, points], index) => {
    const id = "R" + String(index + 1).padStart(2, "0"), width = survey.roadWidths?.[name];
    const bounds = boundsOf(points), radius = width ? width / 2 : 0;
    const segments = points.slice(1).map((point, i): [Point, Point] => [points[i], point]);
    const extent: Bounds = [round(Math.max(0, bounds[0] - radius)), round(Math.max(0, bounds[1] - radius)),
      round(Math.min(survey.width, bounds[2] + radius)), round(Math.min(survey.height, bounds[3] + radius))];
    const heightAt = (x: number, y: number) => {
      const ix = Math.min(survey.width - 1, Math.floor(x)), iy = Math.min(survey.height - 1, Math.floor(y));
      const fx = x - ix, fy = y - iy;
      return round((heightRows[iy][ix] * (1 - fx) + heightRows[iy][ix + 1] * fx) * (1 - fy) +
        (heightRows[iy + 1][ix] * (1 - fx) + heightRows[iy + 1][ix + 1] * fx) * fy);
    };
    const spacing = Math.max(1, lineLength(segments) / 384);
    const profile: Array<[number, number]> = [[0, heightAt(...points[0])]];
    let distance = 0;
    for (const [[ax, ay], [bx, by]] of segments) {
      const length = Math.hypot(bx - ax, by - ay), steps = Math.ceil(length / spacing);
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        profile.push([round(distance + length * t), heightAt(ax + (bx - ax) * t, ay + (by - ay) * t)]);
      }
      distance += length;
    }
    return { id, name, points, segments, bounds, ...(width ? { width, extent } : {}),
      length: round(distance), profile, at: points[Math.floor(points.length / 2)] };
  });
  const occupants = grid.cells.flatMap(block => block.objects.flatMap(group => isMarker(group) ?
    group.centers.map(([x, y]) => ({ id: group.id, owner: group.owner, x, y,
      building: group.category === "Постройки" })) : []));
  const owners = [...new Set(occupants.map(row => row.owner))].sort((a, b) => (a ?? 17) - (b ?? 17))
    .map(owner => ({ owner, color: colorOf(owner), count: occupants.filter(row => row.owner === owner).length }));
  const sectors = [];
  for (let y = 0; y < height; y += sectorStep) for (let x = 0; x < width; x += sectorStep) {
    const right = Math.min(width, x + sectorStep), top = Math.min(height, y + sectorStep);
    const bounds: Bounds = [x, y, right, top];
    const blocks = grid.cells.filter(b => b.bounds[0] >= x && b.bounds[0] < right && b.bounds[1] >= y && b.bounds[1] < top);
    const zones = new Map<string, number>(), materials = new Map<string, number>();
    const objects = new Map<string, Omit<ObjectGroup, "centers">>();
    const count = (into: Map<string, number>, entries: Record<string, number>) => {
      for (const [id, n] of Object.entries(entries)) into.set(id, (into.get(id) ?? 0) + n);
    };
    for (const block of blocks) {
      count(zones, block.zones);
      count(materials, block.textureMix?.weights ?? block.materials);
      for (const { centers, ...group } of block.objects) {
        const key = JSON.stringify([group.kind, group.owner, group.id]);
        const stored = objects.get(key);
        if (stored) stored.count += centers.length;
        else objects.set(key, group);
      }
    }
    const slopeCells = [0, 0, 0, 0], water = [0, 0, 0], landings = new Set<string>();
    const tierCounts: Record<number, number> = {};
    for (let sy = y; sy < top; sy++) for (let sx = x; sx < right; sx++) {
      const i = sy * width + sx;
      slopeCells[sloped[i]]++;
      const site = siteComponents.get(plateau[i]);
      if (site) landings.add(site);
      tierCounts[tiers[i]] = (tierCounts[tiers[i]] ?? 0) + 1;
      if (waterCells) water[waterCells[sy][sx]]++;
    }
    const pathSlices = routes.flatMap(route => {
      const segments = route.segments.flatMap(([a, b]) => {
        if (right < width && a[0] === right && b[0] === right ||
            top < height && a[1] === top && b[1] === top) return [];
        const pair = clipSegment(a, b, bounds);
        return pair && (pair[0][0] !== pair[1][0] || pair[0][1] !== pair[1][1]) ? [pair] : [];
      });
      return segments.length ? [{ id: route.id, length: lineLength(segments), bounds: boundsOf(segments.flat()) }] : [];
    });
    const groupList = [...objects.values()].sort((a, b) => b.count - a.count || a.id.localeCompare(b.id));
    const cliffTypes = cliffTiles ? cliffInventory(cliffTiles.filter(tile =>
      tile.x + 1 >= x && tile.x + 1 < right && tile.y + 1 >= y && tile.y + 1 < top), heightRows) : undefined;
    sectors.push({
      id: String.fromCharCode(65 + x / sectorStep) + (y / sectorStep + 1), bounds,
      elevation: [Math.min(...blocks.map(b => b.elevation[0])), Math.max(...blocks.map(b => b.elevation[1]))],
      blockIndices: blocks.map(b => b.row * grid.columns + b.column),
      playable: blocks.reduce((sum, b) => sum + b.playableCells, 0),
      zones: ordered(zones), materials: ordered(materials), objects: groupList,
      ground: { tierCounts, slopeCells, landings: [...landings],
        ...(cliffTypes ? { cliffTypes } : {}),
        ...(waterCells ? { waterCells: water[1], unknownWaterCells: water[2] } : {}) },
      routes: pathSlices,
      ramps: [...new Set(blocks.flatMap(b => b.ramps))].sort((a, b) => a - b),
    });
  }
  return {
    data: { version: 1, name: survey.name, source: survey.source, width, height, sectorStep, baseLevel,
      slopeThresholdsDegrees: [8, 22], plateauMinimumCells: 9, sites,
      zones: grid.zones.map(({ id, title }) => ({ id, title, intent: grid.brief?.zones[id] })),
      routes: routes.map(({ segments, ...r }) => ({ ...r, segmentCount: segments.length })),
      sectors, owners, unitMarkers: occupants.length, rampCount: survey.ramps?.length ?? 0,
      ramps: (survey.ramps ?? []).map(([start, end], i) => ({ id: i + 1, start, end })),
      ...(cliffTiles ? { cliffTypes } : {}),
      cliffCells: sloped.reduce((sum, value) => sum + Number(value === 3), 0),
      cliffComponents,
      ...(waterCells ? { waterCells: sectors.reduce((sum, s) => sum + (s.ground.waterCells ?? 0), 0),
        unknownWaterCells: sectors.reduce((sum, s) => sum + (s.ground.unknownWaterCells ?? 0), 0),
        waterComponents } : {}),
    },
    sloped, tiers, occupants,
  };
}

export type ArchitectureAtlas = ReturnType<typeof architectureAtlas>;

/** Project the atlas directly in map cell coordinates, north up. */
export function atlasLayers(survey: Survey, atlas: ArchitectureAtlas) {
  const { width, height, waterCells } = survey;
  const { sites, sectors, routes } = atlas.data;
  const rowRuns = (classify: (x: number, y: number) => number, codes: number[]) => {
    const paths = new Map(codes.map(code => [code, ""]));
    for (let y = 0; y < height; y++) {
      let x = 0;
      while (x < width) {
        const left = x, code = classify(x++, y);
        while (x < width && classify(x, y) === code) x++;
        if (paths.has(code)) paths.set(code, paths.get(code)! + `M${left} ${height - y - 1}h${x - left}v1H${left}Z`);
      }
    }
    return codes.map(code => paths.get(code)!);
  };
  let water = "";
  if (waterCells) {
    const fill = rowRuns((x, y) => waterCells[y][x], [1, 2]);
    const shores = ["", "", ""];
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const code = waterCells[y][x], north = height - y - 1;
      if (!code) continue;
      if (!waterCells[y + 1]?.[x]) shores[code] += `M${x} ${north}h1`;
      if (!waterCells[y - 1]?.[x]) shores[code] += `M${x} ${north + 1}h1`;
      if (!waterCells[y][x - 1]) shores[code] += `M${x} ${north}v1`;
      if (!waterCells[y][x + 1]) shores[code] += `M${x + 1} ${north}v1`;
    }
    water = `<defs><pattern id="water-ripples" width="4.6" height="3.1" patternUnits="userSpaceOnUse"><path d="M.6 1.6q.4-.4.8 0t.8 0" fill="none" stroke="#203922" stroke-width=".2" opacity=".65"/></pattern></defs>` +
      fill.map((d, i) => `<path d="${d}" fill="${i ? "#5b9c9b" : "#7da741"}" opacity=".92"/>
      ${i ? "" : `<path d="${d}" fill="url(#water-ripples)"/>`}
      <path d="${shores[i + 1]}" fill="none" stroke="${i ? "#93c7c2" : "#bad975"}" stroke-width=".21"/>`).join("");
  }
  const slopeColors = ["#80b3a5", "#f0ac5f", "#e67361"];
  const slopes = rowRuns((x,y) => atlas.sloped[y * width + x], [1, 2, 3]).map((d, i) =>
    `<path d="${d}" fill="${slopeColors[i]}" opacity="${i ? ".77" : ".47"}"/>`).join("");
  const label = (id: string, x: number, y: number, color: string) =>
    `<text x="${x}" y="${height - y}" text-anchor="middle" dominant-baseline="central" fill="${color}"
      font-size="2.75" font-weight="700" stroke="#101c1b" stroke-width=".7" paint-order="stroke">${escape(id)}</text>`;
  const siteLabels = sites.map(site => label(site.id, ...site.at, "#ffdfbd")).join("");
  const guide = sectors.map(({ id, bounds: [x, y, right, top] }) => {
    const w = right - x, h = top - y;
    return `<rect x="${x}" y="${height - top}" width="${w}" height="${h}" fill="none" stroke="#d4e5d7"
      stroke-width=".25" stroke-opacity=".67"/>${label(id, x + Math.min(w / 2, 4), top - Math.min(h / 2, 3.2), "#ffffff")}`;
  }).join("");
  const roadLines = routes.map(route => {
    const d = route.points.map(([x,y]) => `${round(x)},${round(height - y)}`).join(" ");
    const [x,y] = route.at;
    return `<g data-route="${route.id}" fill="none" stroke-linecap="round" stroke-linejoin="round">
      ${route.width ? `<polyline points="${d}" stroke="#98e1e9" stroke-width="${route.width}" opacity=".28"/>` : ""}
      <polyline points="${d}" stroke="#101c1b" stroke-width="1.65"/>
      <polyline points="${d}" stroke="#ffe3a2" stroke-width=".83"${route.width ? "" : ' stroke-dasharray="1.85 .8"'}/>
      ${label(route.id, x, y, "#fff4d4")}</g>`;
  }).join("");
  const units = atlas.occupants.map(p => {
    const line = `fill="${colorOf(p.owner)}" stroke="#0c1415" stroke-width=".22"`;
    const x = round(p.x), y = round(height - p.y);
    return p.building ?
      `<rect x="${x - .68}" y="${y - .68}" width="1.36" height="1.36" rx=".15" ${line}/>` :
      `<circle cx="${x}" cy="${y}" r=".59" ${line}/>`;
  }).join("");
  const cliffColors = new Map(atlas.data.cliffTypes?.map(({ set, color }) => [set, color]));
  const cliffTypes = survey.cliffTiles?.filter(tile => !(tile.flags & 2)).map(({ x, y, set }) =>
    `<rect x="${x + .1}" y="${height - y - 1.9}" width="1.8" height="1.8" rx=".15" fill="${cliffColors.get(set)}"
      fill-opacity=".29" stroke="${cliffColors.get(set)}" stroke-opacity=".6" stroke-width=".13"/>`).join("") ?? "";
  return { water, relief: slopes + siteLabels, sectors: guide, roads: roadLines, units, cliffTypes };
}
