import { serialize } from "node:v8";

// FIFO by creation, not reads. Never evict a valid plan for an oversized candidate.
export class PlanStore<T> {
  private readonly entries = new Map<string, { value: T; bytes: number }>();
  private used = 0;
  constructor(
    private readonly maxCount: number,
    private readonly maxBytes: number,
    private readonly errorCode: string,
    private readonly onDelete?: (id: string) => void,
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
    const bytes = serialize(value).byteLength;
    if (bytes > this.maxBytes) throw Error(this.errorCode);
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
