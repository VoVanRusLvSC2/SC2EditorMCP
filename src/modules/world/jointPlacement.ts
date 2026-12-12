/** Forward checking with the smallest remaining domain first. Domain order encodes preference. */
export function jointPlacement<T>(
  domains: readonly (readonly T[])[],
  compatible: (a: T, b: T, i: number, j: number) => boolean,
  budget = 12000,
  accept?: (selection: ReadonlyMap<number, T>) => boolean,
  expired?: () => boolean,
) {
  let nodes = 0;
  let exhausted: "time" | "nodes" | undefined;
  const selected = new Map<number, T>();
  function stop() {
    if (!exhausted && expired?.()) exhausted = "time";
    return !!exhausted;
  }
  function canVisit() {
    if (stop()) return false;
    if (nodes < budget) return true;
    exhausted = "nodes";
    return false;
  }
  function search(active: { index: number; options: readonly T[] }[]): boolean {
    if (!canVisit()) return false;
    nodes++;
    if (!active.length) return accept?.(selected) ?? true;
    active.sort((a, b) => a.options.length - b.options.length);
    const [first, ...rest] = active;
    for (const value of first.options) {
      if (!canVisit()) return false;
      selected.set(first.index, value);
      if (
        search(
          rest.map(({ index, options }) => ({
            index,
            options: options.filter(
              (other) => !stop() && compatible(value, other, first.index, index),
            ),
          })),
        )
      )
        return true;
      selected.delete(first.index);
    }
    return false;
  }
  const solved = search(domains.map((options, index) => ({ index, options })));
  // A leaf predicate can itself use the last of the allotted time.
  if (stop()) selected.clear();
  return {
    ...(exhausted && { limit: exhausted }),
    nodes,
    selected,
    status: exhausted ? "budget_exhausted" : solved ? "solved" : "infeasible",
  } as const;
}
