import { MAX_NATIVE_CLIFF_LEVEL } from "../../core/cliffLimits.js";
export { MAX_NATIVE_CLIFF_LEVEL };

function cornerProfile(corners: readonly number[]) {
  if (corners.length !== 4 || corners.some(level => !Number.isInteger(level) || level < 0 || level > MAX_NATIVE_CLIFF_LEVEL)) {
    throw Error('NATIVE_CLIFF_CORNER_PROFILE_UNSUPPORTED');
  }
  const [ll, lr, ur, ul] = corners;
  const low = Math.min(...corners), high = Math.max(...corners);
  const distinct = new Set(corners).size;
  if (distinct === 4 || (high > 3 && high - low > 1)) {
    throw Error('NATIVE_CLIFF_MULTI_LEVEL_JUNCTION_UNSUPPORTED');
  }
  const highCount = corners.filter(level => level === high).length;
  const highDiagonal = (ll === high && ur === high) || (lr === high && ul === high);
  const saddle = distinct === 2 && highCount === 2 && highDiagonal;
  return {ll, lr, ur, ul, low, high, distinct, highCount, highDiagonal, saddle};
}

/** Measured f=1 native cliff cells. Input corners: LL, LR, UR, UL. Output is row-major. */
export function nativeCliffSyncLevels(corners: readonly number[]): number[] {
  const {ll, lr, ul, ur, high, distinct, highCount, highDiagonal, saddle} = cornerProfile(corners);
  const closed = distinct === 2 ? highCount === 3 || saddle : distinct === 3 && highDiagonal;
  return (closed ? [high, high, high, high] : [ll, lr, ul, ur]).map(level => level * 64);
}

/** One observed canonical 3x3 HMAP level pattern per supported orientation.
 * Straight edges have several native midpoint variants; choose the measured
 * high-edge variant consistently on shared edges. Coarse corners are preserved.
 */
export function nativeCliffFineLevels(corners: readonly number[]): number[] {
  const {ll, lr, ur, ul, low, high, distinct, highCount, saddle} = cornerProfile(corners);
  let center = saddle || highCount === 1 ? low : high;
  if (distinct === 3) {
    // An equal diagonal controls its junction. Otherwise pick the upper middle
    // label observed in the stock data. Each shared edge still uses its high end.
    if (ll === ur) center = ll;
    else if (lr === ul) center = lr;
    else center = [...corners].sort((a, b) => a - b)[2];
  }
  return [ll, Math.max(ll,lr), lr, Math.max(ll,ul), center, Math.max(lr,ur), ul, Math.max(ul,ur), ur];
}

/** Native saddle SMAP centers follow the high cliff closure although their
 * HMAP center retains the low level. Other positions keep the existing sampled
 * height profile; this does not claim byte identity to native edge smoothing.
 */
export function nativeCliffFineSyncLevels(corners: readonly number[]): number[] {
  const {high, saddle} = cornerProfile(corners);
  const fine = nativeCliffFineLevels(corners);
  if (saddle) fine[4] = high;
  return fine;
}
