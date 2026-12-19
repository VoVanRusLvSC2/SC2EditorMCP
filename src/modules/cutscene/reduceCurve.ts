// Piecewise linear reduction. Preserve changes into and out of holds and all local extrema.
export function reduceCurve(rows: [number, number][], tolerance: number) {
  if (
    !Number.isFinite(tolerance) ||
    tolerance < 0 ||
    rows.some(
      ([t, v], i) => !Number.isFinite(t) || !Number.isFinite(v) || (i > 0 && t <= rows[i - 1][0]),
    )
  )
    throw Error("CUTSCENE_INVALID_CURVE");
  if (rows.length < 3) return rows.map((_, i) => i);
  const anchors = [0];
  for (let i = 1; i < rows.length - 1; i++) {
    const a = rows[i][1] - rows[i - 1][1],
      b = rows[i + 1][1] - rows[i][1];
    if ((a === 0) !== (b === 0) || a * b < 0) anchors.push(i);
  }
  anchors.push(rows.length - 1);
  const result = new Set(anchors);
  const todo = anchors.slice(1).map((b, i) => [anchors[i], b]);
  while (todo.length) {
    const [a, b] = todo.pop()!,
      [t, x] = rows[a],
      [u, y] = rows[b];
    let best = tolerance,
      cut = -1;
    for (let i = a + 1; i < b; i++) {
      const error = Math.abs(rows[i][1] - (x + ((y - x) * (rows[i][0] - t)) / (u - t)));
      if (error > best) {
        best = error;
        cut = i;
      }
    }
    if (cut > 0) {
      result.add(cut);
      todo.push([a, cut], [cut, b]);
    }
  }
  return [...result].sort((a, b) => a - b);
}
