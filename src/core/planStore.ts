import { serialize } from "node:v8";

// Measure binary components without making a second copy of the map.
export function componentPlanBytes(metadata: unknown, ...sets: ReadonlyMap<string, Buffer>[]) {
  let total = serialize(metadata).byteLength;
  const seen = new Set<Buffer>();
  for (const files of sets) {
    for (const [file, bytes] of files) {
      total += Buffer.byteLength(file);
      if (seen.has(bytes)) continue;
      seen.add(bytes);
      total += bytes.byteLength;
    }
  }
  return total;
}

// FIFO by creation, not reads. Never evict a valid plan for an oversized candidate.
export class PlanStore<T> {
  private readonly entries = new Map<string, { value: T; bytes: number }>();
  private used = 0;
  constructor(
    private readonly maxCount: number,
    private readonly maxBytes: number,
    private readonly errorCode: string,
    private readonly onDelete?: (id: string) => void,
    private readonly measure: (value: T) => number = (value) => serialize(value).byteLength,
  ) {
    if (
      !Number.isSafeInteger(maxCount) ||
      maxCount < 1 ||
      !Number.isSafeInteger(maxBytes) ||
      maxBytes < 1
    )
      throw Error("INVALID_PLAN_LIMIT");
  }
  get size() {
    return this.entries.size;
  }
  get bytes() {
    return this.used;
  }
  get(id: string) {
    return this.entries.get(id)?.value;
  }
  has(id: string) {
    return this.entries.has(id);
  }
  *values() {
    for (const entry of this.entries.values()) yield entry.value;
  }
  delete(id: string) {
    const entry = this.entries.get(id);
    if (!entry) return false;
    this.used -= entry.bytes;
    this.entries.delete(id);
    this.onDelete?.(id);
    return true;
  }
  set(id: string, value: T) {
    const bytes = this.measure(value);
    if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > this.maxBytes)
      throw Error(this.errorCode);
    this.delete(id);
    while (this.size >= this.maxCount || this.used + bytes > this.maxBytes)
      this.delete(this.entries.keys().next().value!);
    this.entries.set(id, { value, bytes });
    this.used += bytes;
  }
  clear() {
    for (const id of this.entries.keys()) this.delete(id);
  }
}
