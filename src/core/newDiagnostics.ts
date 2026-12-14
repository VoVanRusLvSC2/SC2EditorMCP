/** Multiset subtraction keeps a second occurrence of a pre-existing error visible. */
export function newErrors<T extends { severity: string }>(
  before: readonly T[],
  after: readonly T[],
  key: (item: T) => string,
): T[] {
  const counts = new Map<string, number>();
  for (const item of before)
    if (item.severity === "error") {
      const id = key(item);
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  return after.filter((item) => {
    if (item.severity !== "error") return false;
    const id = key(item),
      remaining = counts.get(id) ?? 0;
    if (!remaining) return true;
    counts.set(id, remaining - 1);
    return false;
  });
}
