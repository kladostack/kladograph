// VPCBelt: the ingress map's VPC row is a rotating belt. The open VPC is
// always in the middle; choosing another turns the belt to the right until
// that VPC is there, and the ones passing the right end come back on the
// left, like a reel. Pure, so it is unit-tested; the modal draws it.

// The middle place of a row of n: the left side takes the odd one.
export function beltMiddle(n: number): number {
  return Math.floor(n / 2);
}

// How many places to the right the belt turns to bring `selected` to the
// middle (0 when it is there or missing).
export function beltStep(order: readonly string[], selected: string): number {
  const n = order.length;
  const i = order.indexOf(selected);
  if (n === 0 || i < 0) return 0;
  return (((beltMiddle(n) - i) % n) + n) % n;
}

// The order with `selected` in the middle, every VPC turned right by the
// same step: A B C D E with E chosen is C D E A B.
export function beltOrder(order: readonly string[], selected: string): string[] {
  const n = order.length;
  const k = beltStep(order, selected);
  if (k === 0) return [...order];
  const out = new Array<string>(n);
  order.forEach((id, i) => {
    out[(i + k) % n] = id;
  });
  return out;
}

// The belt's period: the row's span plus one average step, so the place
// after the last is the first, one period on.
export function beltPeriod(centres: readonly number[]): number {
  const n = centres.length;
  if (n < 2) return 0;
  return (centres[n - 1] - centres[0]) * (n / (n - 1));
}

// The x of fractional place f on the endless belt (places repeat every n
// with the period added).
export function beltX(centres: readonly number[], f: number): number {
  const n = centres.length;
  if (n === 0) return 0;
  if (n === 1) return centres[0];
  const period = beltPeriod(centres);
  const lap = Math.floor(f / n);
  const g = f - lap * n;
  const i = Math.floor(g);
  const t = g - i;
  const a = centres[i];
  const b = i + 1 < n ? centres[i + 1] : centres[0] + period;
  return a + (b - a) * t + lap * period;
}

// Where the tile that ends at place j is drawn at eased progress e of a
// turn by k: one x per copy (the tile itself, and its wrap on the other
// side), for the caller to clip to the row.
export function beltCopies(centres: readonly number[], j: number, k: number, e: number): number[] {
  const x = beltX(centres, j - k + k * e);
  const period = beltPeriod(centres);
  return period > 0 ? [x - period, x, x + period] : [x];
}

// Slow at both ends, so the turn reads as a belt starting and stopping.
export function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

// Long enough to follow, never a wait: a base plus a little per place.
export function beltDuration(k: number): number {
  return Math.min(1300, 700 + 120 * k);
}
