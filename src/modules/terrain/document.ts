import { scanXml } from "../../core/xmlScanner.js";
import type { XmlNode } from "../../core/types.js";
import { waterName } from "./waterCatalog.js";
import type { Point2, TerrainArea, WaterCopyTransform } from "./types.js";
import { readSyncTextureLayout } from "./surface/format/formats/sync-texture-info.js";

function gridSize(w: number, h: number): number {
  if (
    !Number.isInteger(w) ||
    !Number.isInteger(h) ||
    w < 2 ||
    h < 2 ||
    w > 2049 ||
    h > 2049
  )
    throw new Error("INVALID_TERRAIN_DIMENSIONS");
  return w * h;
}
function numbers(value: string | undefined, count: number): number[] {
  const n = (value ?? "").trim().split(/\s+/).map(Number);
  if (n.length !== count || n.some((v) => !Number.isFinite(v)))
    throw new Error("INVALID_TERRAIN_XML_VECTOR");
  return n;
}
function header(
  bytes: Buffer,
  magic: string,
  version: number,
  min: number,
): void {
  if (bytes.length < min || bytes.toString("ascii", 0, 4) !== magic)
    throw new Error(`INVALID_${magic}_HEADER`);
  if (bytes.readUInt32LE(4) !== version)
    throw new Error(`UNSUPPORTED_${magic}_VERSION: ${bytes.readUInt32LE(4)}`);
}
export class TerrainDescriptor {
  readonly parsed;
  readonly heightMap: XmlNode;
  readonly vert: XmlNode;
  readonly width: number;
  readonly height: number;
  readonly offset: number[];
  readonly scale: number[];
  readonly quantizeBias: number;
  readonly quantizeScale: number;
  readonly version: number;
  private textureCache?: Array<{ slot: number; id: string }>;
  private rampCache?: Record<string, string>[];
  private blockCache?: Map<number, number>;
  constructor(readonly source: string) {
    this.parsed = scanXml(source);
    if (
      this.parsed.diagnostics.some((d) => d.severity === "error") ||
      this.parsed.rootIds.length !== 1
    )
      throw new Error("MALFORMED_TERRAIN_XML");
    const root = this.parsed.nodes[this.parsed.rootIds[0]];
    if (root.tag !== "terrain") throw new Error("INVALID_TERRAIN_ROOT");
    this.version = Number(root.attrs.version);
    this.heightMap = this.parsed.nodes.find(
      (n) => n.tag === "heightMap" && n.parentId === root.id,
    )!;
    this.vert = this.parsed.nodes.find(
      (n) => n.tag === "vertData" && n.parentId === this.heightMap?.id,
    )!;
    if (!this.heightMap || !this.vert)
      throw new Error("MISSING_TERRAIN_DESCRIPTOR");
    [this.width, this.height] = numbers(this.heightMap.attrs.dim, 2);
    gridSize(this.width, this.height);
    this.offset = numbers(this.heightMap.attrs.offset ?? "0 0 0", 3);
    this.scale = numbers(this.heightMap.attrs.scale ?? "1 1 1", 3);
    if (this.scale.some((v) => v <= 0))
      throw new Error("UNSUPPORTED_TERRAIN_TRANSFORM");
    this.quantizeBias = Number(this.vert.attrs.quantizeBias);
    this.quantizeScale = Number(this.vert.attrs.quantizeScale);
    if (
      !Number.isFinite(this.quantizeBias) ||
      !Number.isFinite(this.quantizeScale) ||
      this.quantizeScale <= 0
    )
      throw new Error("INVALID_TERRAIN_QUANTIZATION");
  }
  get textures(): Array<{ slot: number; id: string }> {
    return (this.textureCache ??= this.parsed.nodes
      .filter(
        (n) =>
          n.tag === "texture" &&
          this.parsed.nodes[n.parentId ?? -1]?.tag === "textureList",
      )
      .map((n) => ({ slot: Number(n.attrs.i), id: n.attrs.name ?? "" })));
  }
  get tileSets() {
    return this.parsed.nodes
      .filter((n) => n.tag === "textureSet")
      .map((n) => ({ slot: Number(n.attrs.i), id: n.attrs.name }));
  }
  get ramps() {
    return (this.rampCache ??= this.parsed.nodes
      .filter((n) => n.tag === "ramp")
      .map((n) => ({ ...n.attrs })));
  }
  get cliffSets() {
    return this.parsed.nodes
      .filter((n) => n.tag === "cliffSet")
      .map((n) => ({ ...n.attrs }));
  }
  blockSet(x: number, y: number): number {
    const i =
      Math.floor(y / 8) * Math.ceil((this.width - 1) / 8) + Math.floor(x / 8);
    this.blockCache ??= new Map(
      this.parsed.nodes
        .filter((n) => n.tag === "blockTextureSet")
        .map((n) => [Number(n.attrs.i), Number(n.attrs.tileSet)]),
    );
    return this.blockCache.get(i) ?? 0;
  }
  replaceTextures(
    replacements: Array<{ slot: number; texture: string }>,
  ): string {
    const spans = replacements.map((r) => {
      const n = this.parsed.nodes.find(
        (n) => n.tag === "texture" && Number(n.attrs.i) === r.slot,
      );
      const span = n?.attrSpans.find((a) => a.name === "name");
      if (!span) throw new Error(`PALETTE_SLOT_MISSING: ${r.slot}`);
      return {
        start: span.valueStart,
        end: span.valueEnd,
        text: r.texture
          .replaceAll("&", "&amp;")
          .replaceAll('"', "&quot;")
          .replaceAll("<", "&lt;"),
      };
    });
    let next = this.source;
    for (const s of spans.sort((a, b) => b.start - a.start))
      next = next.slice(0, s.start) + s.text + next.slice(s.end);
    return next;
  }
  rampProtected(x: number, y: number): boolean {
    for (const ramp of this.ramps)
      for (const name of ["base", "mid"]) {
        const value = ramp[name];
        if (!value) continue;
        const center = value.match(/c=\(\s*([^,]+),\s*([^)]+)\)/);
        const w = value.match(/\bw=([^\s]+)/);
        const h = value.match(/\bh=([^\s]+)/);
        if (!center || !w || !h) return true;
        if (
          Math.hypot(x - Number(center[1]), y - Number(center[2])) <=
          Math.hypot(Number(w[1]), Number(h[1])) + 4
        )
          return true;
      }
    return false;
  }
}
export class HeightMap {
  readonly width: number;
  readonly height: number;
  constructor(
    readonly bytes: Buffer,
    readonly descriptor: TerrainDescriptor,
  ) {
    header(bytes, "HMAP", 101, 32);
    this.width = bytes.readUInt32LE(8);
    this.height = bytes.readUInt32LE(12);
    const n = gridSize(this.width, this.height);
    if (
      this.width !== descriptor.width ||
      this.height !== descriptor.height ||
      bytes.length !== 32 + n * 6
    )
      throw new Error("HEIGHTMAP_SIZE_MISMATCH");
  }
  mask(x: number, y: number): number {
    return this.bytes.readUInt16LE(32 + (y * this.width + x) * 6 + 4);
  }
  z(x: number, y: number): number {
    const i = 32 + (y * this.width + x) * 6;
    const d = this.descriptor;
    return (
      ((this.bytes.readUInt16LE(i) + this.bytes.readUInt16LE(i + 2)) *
        d.quantizeScale -
        2 * d.quantizeBias) *
        d.scale[2] +
      d.offset[2]
    );
  }
  editableRange(x: number, y: number): { min: number; max: number } {
    const i = 32 + (y * this.width + x) * 6, d = this.descriptor;
    const base = this.bytes.readUInt16LE(i + 2);
    const endpoint = (fine: number) => ((fine + base) * d.quantizeScale -
      2 * d.quantizeBias) * d.scale[2] + d.offset[2];
    const a = endpoint(0), b = endpoint(65535);
    return { min: Math.min(a, b), max: Math.max(a, b) };
  }
  setZ(x: number, y: number, z: number, allowRebalance = false): number {
    const i = 32 + (y * this.width + x) * 6;
    const d = this.descriptor;
    const combined = ((z - d.offset[2]) / d.scale[2] + 2 * d.quantizeBias) / d.quantizeScale;
    let fine = Math.round(combined - this.bytes.readUInt16LE(i + 2));
    if (allowRebalance && (fine < 0 || fine > 65535)) {
      const bounded = Math.min(65535, Math.max(0, fine));
      const base = Math.round(combined - bounded);
      if (base >= 0 && base <= 65535) {
        this.bytes.writeUInt16LE(base, i + 2);
        fine = bounded;
      }
    }
    if (fine < 0 || fine > 65535)
      throw new Error(
        `HEIGHT_QUANTIZATION_RANGE: (${x},${y}); editable range ${JSON.stringify(this.editableRange(x, y))}; choose a smaller height change or an Editor-generated donor stamp`,
      );
    this.bytes.writeUInt16LE(fine, i);
    return this.z(x, y);
  }
  point(x: number, y: number): Point2 {
    return {
      x: x * this.descriptor.scale[0] + this.descriptor.offset[0],
      y: y * this.descriptor.scale[1] + this.descriptor.offset[1],
    };
  }
  sample(p: Point2) {
    const d = this.descriptor;
    const gx = (p.x - d.offset[0]) / d.scale[0],
      gy = (p.y - d.offset[1]) / d.scale[1];
    if (gx < 0 || gy < 0 || gx > this.width - 1 || gy > this.height - 1)
      throw new Error("TERRAIN_SAMPLE_OUT_OF_BOUNDS");
    const x = Math.min(this.width - 2, Math.floor(gx)),
      y = Math.min(this.height - 2, Math.floor(gy));
    const fx = gx - x,
      fy = gy - y;
    return {
      height:
        this.z(x, y) * (1 - fx) * (1 - fy) +
        this.z(x + 1, y) * fx * (1 - fy) +
        this.z(x, y + 1) * (1 - fx) * fy +
        this.z(x + 1, y + 1) * fx * fy,
      mask: this.mask(Math.round(gx), Math.round(gy)),
      slope: Math.hypot(
        (this.z(x + 1, y) - this.z(x, y)) / d.scale[0],
        (this.z(x, y + 1) - this.z(x, y)) / d.scale[1],
      ),
    };
  }
  protected(x: number, y: number): boolean {
    const m = this.mask(x, y);
    if (m === 0 || this.descriptor.rampProtected(x, y)) return true;
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx,
          ny = y + dy;
        if (
          nx >= 0 &&
          ny >= 0 &&
          nx < this.width &&
          ny < this.height &&
          this.mask(nx, ny) !== m
        )
          return true;
      }
    return false;
  }
}
export class SyncHeightMap {
  readonly width: number;
  readonly height: number;
  constructor(
    readonly bytes: Buffer,
    hm: HeightMap,
  ) {
    header(bytes, "SMAP", 102, 64);
    this.width = bytes.readUInt32LE(8);
    this.height = bytes.readUInt32LE(12);
    if (
      this.width !== hm.width ||
      this.height !== hm.height ||
      bytes.length !== 64 + this.width * this.height * 4
    )
      throw new Error("SYNC_HEIGHTMAP_SIZE_MISMATCH");
  }
  setZ(x: number, y: number, z: number): void {
    const value = Math.round(z * 256);
    if (value < -32768 || value > 32767)
      throw new Error(`SYNC_HEIGHT_OVERFLOW: (${x},${y})`);
    this.bytes.writeInt16LE(value, 64 + (y * this.width + x) * 4);
  }
  delta(x: number, y: number, delta: number): void {
    const i = 64 + (y * this.width + x) * 4;
    const value = this.bytes.readInt16LE(i) + Math.round(delta * 256);
    if (value < -32768 || value > 32767)
      throw new Error("SYNC_HEIGHT_OVERFLOW");
    this.bytes.writeInt16LE(value, i);
  }
}
export class TextureMasks {
  readonly width: number;
  readonly height: number;
  private readonly blend = new Float64Array(8);
  private readonly fractions = new Float64Array(8);
  private readonly quantized = new Int16Array(8);
  constructor(readonly bytes: Buffer) {
    header(bytes, "MASK", 102, 64);
    this.width = bytes.readUInt32LE(12);
    this.height = bytes.readUInt32LE(16);
    if (
      this.width < 64 ||
      this.height < 64 ||
      this.width > 2048 ||
      this.height > 2048 ||
      this.width % 64 ||
      this.height % 64 ||
      bytes.readUInt32LE(8) !== 0 ||
      bytes.length !== 64 + this.width * this.height * 4
    )
      throw new Error("TEXTURE_MASK_SIZE_MISMATCH");
  }
  byteIndex(x: number, y: number, layer: number): number {
    return (
      64 +
      (layer * this.width * this.height) / 2 +
      (Math.floor(y / 64) * (this.width / 64) + Math.floor(x / 64)) * 2048 +
      (y % 64) * 32 +
      Math.floor((x % 64) / 2)
    );
  }
  get(x: number, y: number, layer: number): number {
    const v = this.bytes[this.byteIndex(x, y, layer)];
    return x % 2 ? v & 15 : v >>> 4;
  }
  /** Count texels with any changed layer weight. One byte stores two neighboring texels. */
  changedPixels(other: TextureMasks): number {
    if (this.width !== other.width || this.height !== other.height)
      throw Error("TEXTURE_MASK_SIZE_MISMATCH");
    if (this.bytes.equals(other.bytes)) return 0;
    const pairs = this.width * this.height / 2;
    let changed = 0;
    for (let pair = 64; pair < 64 + pairs; pair++) {
      let diff = 0;
      for (let layer = 0, i = pair; layer < 8 && diff !== 255; layer++, i += pairs)
        diff |= this.bytes[i] ^ other.bytes[i];
      changed += Number((diff & 0xf0) !== 0) + Number((diff & 0x0f) !== 0);
    }
    return changed;
  }
  set(x: number, y: number, layer: number, v: number): void {
    const i = this.byteIndex(x, y, layer);
    const n = Math.max(0, Math.min(15, Math.round(v)));
    this.bytes[i] =
      x % 2 ? (this.bytes[i] & 240) | n : (this.bytes[i] & 15) | (n << 4);
  }
  /** Write eight prequantized layer weights, preserving the paired texel in each byte. */
  setQuantizedWeights(x: number, y: number, weights: Int16Array): void {
    const odd = x % 2;
    const preserve = odd ? 0xf0 : 0x0f;
    const shift = odd ? 0 : 4;
    const layerStride = (this.width * this.height) / 2;
    let index = this.byteIndex(x, y, 0);
    for (let layer = 0; layer < 8; layer++, index += layerStride) {
      const weight = Math.max(0, Math.min(15, weights[layer]));
      this.bytes[index] = (this.bytes[index] & preserve) | (weight << shift);
    }
  }
  weights(x: number, y: number): number[] {
    const weights = new Array<number>(8);
    const stride = (this.width * this.height) / 2;
    const odd = x % 2;
    let index = this.byteIndex(x, y, 0);
    for (let layer = 0; layer < 8; layer++, index += stride) {
      const value = this.bytes[index];
      weights[layer] = odd ? value & 15 : value >>> 4;
    }
    return weights;
  }
  paint(x: number, y: number, layer: number, strength: number): void {
    const stride = (this.width * this.height) / 2;
    const keep = 1 - strength;
    const odd = x % 2;
    let index = this.byteIndex(x, y, 0);
    for (let slot = 0; slot < 8; slot++, index += stride) {
      const value = this.bytes[index];
      this.blend[slot] = (odd ? value & 15 : value >>> 4) * keep + (slot === layer ? 15 * strength : 0);
    }
    this.setWeights(x, y, this.blend);
  }
  replace(
    x: number,
    y: number,
    fromLayer: number,
    toLayer: number,
    strength: number,
  ): void {
    const weights = this.weights(x, y),
      amount = weights[fromLayer] * strength;
    weights[fromLayer] -= amount;
    weights[toLayer] += amount;
    this.setWeights(x, y, weights);
  }
  setWeights(x: number, y: number, next: number[] | Float64Array): void {
    let sum = 0;
    for (const weight of next) sum += weight;
    if (next.length === 8 && sum <= Number.MAX_VALUE / 15 && next.every(weight => weight >= 0)) {
      this.writeNormalized(x, y, next, sum);
      return;
    }
    let remainder = 15;

    const raw = Array.isArray(next) ? next : Array.from(next);
    const total = raw.reduce((a, b) => a + b, 0);
    const normalized = raw.map((v) => (total ? (v * 15) / total : 0));
    const result = normalized.map((v) => Math.floor(v));
    remainder -= result.reduce((a, b) => a + b, 0);
    for (const l of normalized
      .map((v, l) => ({ l, f: v - result[l] }))
      .sort((a, b) => b.f - a.f || a.l - b.l)
      .slice(0, remainder))
      result[l.l]++;
    for (let l = 0; l < 8; l++) this.set(x, y, l, result[l]);
  }
  private writeNormalized(x: number, y: number, weights: ArrayLike<number>, sum: number): void {
    let remainder = 15;
    for (let layer = 0; layer < 8; layer++) {
      const value = sum ? (weights[layer] * 15) / sum : 0;
      const whole = Math.floor(value);
      this.quantized[layer] = whole;
      this.fractions[layer] = value - whole;
      remainder -= whole;
    }
    // At most one extra nibble per layer. Resolve exact ties by layer order.
    for (let i = 0; i < Math.min(8, remainder); i++) {
      let highest = 0;
      for (let layer = 1; layer < 8; layer++)
        if (this.fractions[layer] > this.fractions[highest]) highest = layer;
      this.quantized[highest]++;
      this.fractions[highest] = -1;
    }
    this.setQuantizedWeights(x, y, this.quantized);
  }
}
export class SyncTextureInfo {
  readonly width: number;
  readonly height: number;
  readonly version: number;
  readonly setCount: number;
  readonly names: string[];
  readonly dataOffset: number;
  private readonly namesOffset: number;
  private readonly cellStride: number;
  constructor(readonly bytes: Buffer) {
    const layout = readSyncTextureLayout(bytes);
    this.width = layout.sizeX;
    this.height = layout.sizeY;
    gridSize(this.width, this.height);
    this.version = layout.version;
    this.setCount = layout.setCount;
    this.names = layout.textureNames;
    this.namesOffset = layout.namesOffset;
    this.dataOffset = layout.dataOffset;
    this.cellStride = layout.cellStride;
    if (bytes.length !== this.dataOffset + layout.cellCount * this.cellStride)
      throw new Error("SYNC_TEXTURE_SIZE_MISMATCH");
  }
  cellOffset(x: number, y: number) {
    return this.dataOffset + (y * this.width + x) * this.cellStride;
  }
  bankAt(x: number, y: number) {
    return this.version === 100 ? 0 : this.bytes.readUInt8(this.cellOffset(x, y) + 4);
  }
  set(x: number, y: number, index: number) {
    if (!Number.isInteger(index) || index < 0 || index >= this.names.length)
      throw new Error("SYNC_TEXTURE_INDEX");
    const off = this.cellOffset(x, y);
    this.bytes.writeUInt8(index % 8, off);
    if (this.version === 101) this.bytes.writeUInt8(Math.floor(index / 8), off + 4);
  }
  rename(replacements: Array<{ slot: number; texture: string }>): Buffer {
    const names = [...this.names];
    for (const r of replacements) {
      if (r.slot >= names.length) throw new Error("SYNC_TEXTURE_SLOT_MISSING");
      names[r.slot] = r.texture;
    }
    return Buffer.concat([
      this.bytes.subarray(0, this.namesOffset),
      ...names.map((n) => Buffer.from(n + "\0")),
      this.bytes.subarray(this.dataOffset),
    ]);
  }
}
/** Original Editor 5.0.17.98745 water brush writes 4×4 blocks. */
export const WATER_CELL_SIZE = 4;
type WaterRectangle = Extract<TerrainArea, {type: "rectangle"}>;

function waterIntersection(first: WaterRectangle, second: WaterRectangle): WaterRectangle | undefined {
  const minX = Math.max(first.minX, second.minX), minY = Math.max(first.minY, second.minY);
  const maxX = Math.min(first.maxX, second.maxX), maxY = Math.min(first.maxY, second.maxY);
  if (minX < maxX && minY < maxY) return {type: "rectangle", minX, minY, maxX, maxY};
}

export class WaterEntries {
  readonly version: number;
  readonly count: number;
  readonly bodyCount: number;
  readonly simple: boolean;
  readonly coverageKnown: boolean;
  constructor(readonly bytes: Buffer) {
    if (bytes.length < 32 || bytes.toString("ascii", 0, 4) !== "WATR")
      throw new Error("INVALID_WATER_HEADER");
    this.version = bytes.readUInt32LE(4);
    this.count = bytes.readUInt32LE(8);
    this.bodyCount = bytes.readUInt32LE(12);
    if (
      this.version < 104 ||
      this.version > 110 ||
      this.count > 100000 ||
      this.bodyCount > 10000
    )
      throw new Error("INVALID_WATER_FORMAT");
    this.simple =
      this.version === 110 &&
      this.bodyCount === 0 &&
      bytes.length === 32 + this.count * 56;
    // Only the flat v110 table profile is editable; nonzero native body sections stay opaque.
    this.coverageKnown = this.simple && this.records().every(r =>
      r.rawFloats.every(Number.isFinite) && r.rawFloats[2] > r.rawFloats[0] && r.rawFloats[3] > r.rawFloats[1] &&
      r.rawFloats.every(v => Number.isInteger(v / WATER_CELL_SIZE)));
  }
  private records() {
    return Array.from({ length: this.simple ? this.count : 0 }, (_, index) => {
      const off = 32 + index * 56;
      const name = this.bytes.subarray(off, off + 40), end = name.indexOf(0);
      if (end < 0) throw new Error("UNTERMINATED_WATER_TEMPLATE_NAME");
      const template = new TextDecoder("utf-8", { fatal:true }).decode(name.subarray(0,end));
      waterName(template);
      return { index, template, rawFloats:[40,44,48,52].map(offset => this.bytes.readFloatLE(off + offset)) };
    });
  }
  list() {
    if (!this.simple)
      return {
        entries: [],
        opaque: true,
        coverageKnown: this.coverageKnown,
        semantics: "unverified" as const,
        bodyCount: this.bodyCount,
        count: this.count,
        version: this.version,
      };
    return {
      entries: this.records().map(r => ({ ...r, semantics:this.coverageKnown ? "flat-v110-rectangle-reference" as const : "unverified" as const,
        area:this.coverageKnown ? { type:"rectangle" as const,minX:r.rawFloats[0],minY:r.rawFloats[1],maxX:r.rawFloats[2],maxY:r.rawFloats[3] } : undefined })),
      opaque: false,
      coverageKnown: this.coverageKnown,
      semantics: "unverified" as const,
      bodyCount: 0,
      count: this.count,
      version: this.version,
    };
  }
  private coverage(area: WaterRectangle) {
    if (!this.coverageKnown) throw new Error("WATER_BODY_WRITER_UNAVAILABLE: unsupported native body or flat table profile");
    const width = (area.maxX - area.minX) / WATER_CELL_SIZE;
    const height = (area.maxY - area.minY) / WATER_CELL_SIZE;
    const tiles = new Array<string | undefined>(width * height).fill(undefined);
    const entries = this.list().entries.flatMap(record => {
      const clipped = waterIntersection(record.area!, area);
      if (!clipped) return [];
      for (let y = clipped.minY; y < clipped.maxY; y += WATER_CELL_SIZE)
        for (let x = clipped.minX; x < clipped.maxX; x += WATER_CELL_SIZE) {
          const index = ((y - area.minY) / WATER_CELL_SIZE) * width + (x - area.minX) / WATER_CELL_SIZE;
          if (tiles[index] !== undefined) throw new Error("WATER_COPY_AMBIGUOUS_OVERLAP");
          tiles[index] = record.template;
        }
      return [{...record, area: record.area!, clipped}];
    });
    return {tiles, entries, width, height};
  }
  templatesWithin(area: WaterRectangle) {
    return new Set(this.coverage(area).entries.map(record => record.template));
  }
  copyRegion(donor: WaterEntries, source: WaterRectangle, destination: WaterRectangle, transform: WaterCopyTransform) {
    const from = donor.coverage(source), into = this.coverage(destination);
    const flipX = transform === "flip_x", flipY = transform === "flip_y";
    if (from.tiles.every((template, index) => {
      const row = Math.floor(index / from.width), column = index % from.width;
      const y = flipY ? from.height - 1 - row : row;
      const x = flipX ? from.width - 1 - column : column;
      return template === into.tiles[y * from.width + x];
    })) return this.bytes;

    const row = (table: WaterEntries, index: number) => table.bytes.subarray(32 + index * 56, 88 + index * 56);
    const cropped = (bytes: Buffer, area: WaterRectangle) => {
      const result = Buffer.from(bytes);
      [area.minX, area.minY, area.maxX, area.maxY].forEach((value, axis) => result.writeFloatLE(value, 40 + 4 * axis));
      return result;
    };
    const cuts = new Map(into.entries.map(record => [record.index, record]));
    const rows: Buffer[] = [];
    for (let index = 0; index < this.count; index++) {
      const bytes = row(this, index), cut = cuts.get(index);
      if (!cut) {
        rows.push(bytes);
        continue;
      }
      const a = cut.area, c = cut.clipped;
      function retain(minX: number, minY: number, maxX: number, maxY: number) {
        if (minX < maxX && minY < maxY) rows.push(cropped(bytes, {type: "rectangle", minX, minY, maxX, maxY}));
      }
      retain(a.minX, a.minY, a.maxX, c.minY);
      retain(a.minX, c.maxY, a.maxX, a.maxY);
      retain(a.minX, c.minY, c.minX, c.maxY);
      retain(c.maxX, c.minY, a.maxX, c.maxY);
    }
    const x = (value: number) => flipX ? destination.minX + source.maxX - value : destination.minX + value - source.minX;
    const y = (value: number) => flipY ? destination.minY + source.maxY - value : destination.minY + value - source.minY;
    for (const {index, clipped} of from.entries) rows.push(cropped(row(donor, index), {
      type: "rectangle",
      minX: x(flipX ? clipped.maxX : clipped.minX),
      minY: y(flipY ? clipped.maxY : clipped.minY),
      maxX: x(flipX ? clipped.minX : clipped.maxX),
      maxY: y(flipY ? clipped.minY : clipped.maxY),
    }));
    if (rows.length > 100000) throw new Error("WATER_ENTRY_LIMIT");
    const header = Buffer.from(this.bytes.subarray(0, 32));
    header.writeUInt32LE(rows.length, 8);
    return Buffer.concat([header, ...rows]);
  }
  /** Append disjoint rows from the four-cell shape raster in one table write. */
  createGridRows(areas: readonly WaterRectangle[], sourceIndex: number, template?: string) {
    if (!this.coverageKnown) throw new Error("WATER_BODY_WRITER_UNAVAILABLE: unsupported native body or flat table profile");
    if (!template && (!Number.isInteger(sourceIndex) || sourceIndex < 0 || sourceIndex >= this.count))
      throw new Error("WATER_INDEX_OUT_OF_RANGE");
    if (!areas.length) throw new Error("WATER_AREA_EMPTY_ON_GRID");
    if (this.count + areas.length > 100000) throw new Error("WATER_ENTRY_LIMIT");
    const minX = areas.reduce((min, row) => Math.min(min, row.minX), Infinity);
    const maxX = areas.reduce((max, row) => Math.max(max, row.maxX), -Infinity);
    const byY = new Map<number, WaterRectangle[]>();
    for (const row of areas) {
      const line = byY.get(row.minY) ?? [];
      line.push(row);
      byY.set(row.minY, line);
    }
    const minY = areas[0].minY, maxY = areas[areas.length - 1].maxY;
    for (const { area } of this.list().entries) {
      if (!area || area.maxX <= minX || area.minX >= maxX) continue;
      for (let y = Math.max(minY, area.minY); y < Math.min(maxY, area.maxY); y += WATER_CELL_SIZE) {
        if (byY.get(y)?.some(row => waterIntersection(row, area)))
          throw new Error("WATER_RECTANGLE_OVERLAP: ambiguous overlapping liquid assignments");
      }
    }
    const prototype = template ? Buffer.alloc(56) : this.bytes.subarray(32 + sourceIndex * 56, 88 + sourceIndex * 56);
    if (template) prototype.write(waterName(template), 0, "utf8");
    const rows = areas.map(area => {
      const row = Buffer.from(prototype);
      [area.minX, area.minY, area.maxX, area.maxY].forEach((value, i) => row.writeFloatLE(value, 40 + i * 4));
      return row;
    });
    const header = Buffer.from(this.bytes.subarray(0, 32));
    header.writeUInt32LE(this.count + rows.length, 8);
    return Buffer.concat([header, this.bytes.subarray(32), ...rows]);
  }
  edit(kind: "create" | "update" | "remove", index: number, area?: Extract<TerrainArea, { type: "rectangle" }>, template?: string): Buffer {
    if (!this.coverageKnown) throw new Error("WATER_BODY_WRITER_UNAVAILABLE: unsupported native body or flat table profile");
    if (!Number.isInteger(index) || index < 0 || (kind !== "create" || !template) && index >= this.count)
      throw new Error("WATER_INDEX_OUT_OF_RANGE");
    if (area && (![area.minX,area.minY,area.maxX,area.maxY].every(v => Number.isInteger(v / WATER_CELL_SIZE)) || area.maxX <= area.minX || area.maxY <= area.minY))
      throw new Error("WATER_RECTANGLE_REQUIRES_4_CELL_GRID");
    if (kind !== "remove" && !area) throw new Error("WATER_RECTANGLE_REQUIRED");
    if(kind !== "remove" && area && this.records().some(r => (kind === "create" || r.index !== index) &&
      area.minX < r.rawFloats[2] && area.maxX > r.rawFloats[0] && area.minY < r.rawFloats[3] && area.maxY > r.rawFloats[1]))
      throw new Error("WATER_RECTANGLE_OVERLAP: ambiguous overlapping liquid assignments");
    const rows = Array.from({length:this.count},(_,i) => Buffer.from(this.bytes.subarray(32+i*56,88+i*56)));
    if (kind === "remove") rows.splice(index,1);
    else {
      const row = kind === "create" && template ? Buffer.alloc(56) : Buffer.from(rows[index]);
      if (template) { row.fill(0,0,40); row.write(waterName(template),0,"utf8"); }
      [area!.minX,area!.minY,area!.maxX,area!.maxY].forEach((v,i) => row.writeFloatLE(v,40+i*4));
      if (kind === "create") { if(rows.length >= 100000) throw new Error("WATER_ENTRY_LIMIT"); rows.push(row); } else rows[index] = row;
    }
    const head = Buffer.from(this.bytes.subarray(0,32)); head.writeUInt32LE(rows.length,8);
    const result = Buffer.concat([head,...rows]); new WaterEntries(result); return result;
  }
  at(p: Point2): Array<{ index: number; template: string; level: string }> {
    if (!this.coverageKnown) return [];
    return this.records().filter(r => p.x >= r.rawFloats[0] && p.y >= r.rawFloats[1] && p.x < r.rawFloats[2] && p.y < r.rawFloats[3])
      .map(r => ({index:r.index,template:r.template,level:"catalog-defined",evidence:"flat-v110-rectangle-reference"}));
  }
}
