// Overview: how Fit to Screen fills the package again while a card is open. The
// package is the two lowest core tiers, arranged with one number of cards per
// line. The line of the open card is fixed, and the lines above and under it
// are filled on their own, so no card passes it. Pure: lines in, lines out.

import { SHARED_TIER_TITLE, VPC_ONLY_TIER_TITLE } from "./litRules";

export const PACKAGE_TIERS: readonly string[] = [SHARED_TIER_TITLE, VPC_ONLY_TIER_TITLE];

// Under this gain in zoom nothing moves.
const MIN_GAIN = 1.03;
// Zooms this close are equal, and the fullest lines win.
const EQUAL = 0.999;

// The package as the last Fit left it: the card keys of every line, by tier.
export interface PackageFill {
  lines: ReadonlyMap<string, readonly (readonly string[])[]>;
  // The line that was fixed, or null when the open card is in an upper tier.
  fixed: string | null;
  canvasW: number;
  canvasH: number;
  dxRight: number | null;
}

function chunk<T>(list: readonly T[], perLine: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += perLine) out.push(list.slice(i, i + perLine));
  return out;
}

export function fillLines<T>(lines: readonly T[][], isOpen: (card: T) => boolean, perLine: number): T[][] {
  const fixed = lines.findIndex((line) => line.some(isOpen));
  if (fixed < 0) return chunk(lines.flat(), perLine);
  return [
    ...chunk(lines.slice(0, fixed).flat(), perLine),
    lines[fixed],
    ...chunk(lines.slice(fixed + 1).flat(), perLine),
  ];
}

// The remembered lines with today's cards, or null when the cards changed.
export function heldLines<T extends { key: string }>(cards: readonly T[], held: readonly (readonly string[])[] | undefined): T[][] | null {
  const byKey = new Map(cards.map((card) => [card.key, card]));
  const lines = (held ?? []).map((line) => line.flatMap((key) => byKey.get(key) ?? []));
  const kept = lines.reduce((n, line) => n + line.length, 0);
  const were = (held ?? []).reduce((n, line) => n + line.length, 0);
  return kept === cards.length && were === cards.length ? lines : null;
}

// `closed` has the lines of the closed board, `current` those on screen, and
// `filled` one candidate per number of cards per line, from 1 up. The gain is
// always over the closed board's lines, and the result is never smaller. `keep`:
// the open card is in the line that is already fixed, so no card moves.
export function chooseFill<P extends { zoom: number }>(closed: P, current: P, filled: readonly P[], keep: boolean): P {
  const enough = current.zoom >= closed.zoom * EQUAL;
  if (keep && enough) return current;
  const top = Math.max(...filled.map((p) => p.zoom));
  const best = [...filled].reverse().find((p) => p.zoom >= top * EQUAL);
  if (best && best.zoom >= closed.zoom * MIN_GAIN) return best;
  if (enough) return current;
  return best && best.zoom >= closed.zoom ? best : closed;
}
