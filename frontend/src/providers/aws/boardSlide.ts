// A slide moves the whole overview from one arrangement to another: Fit to
// Screen filling the package again, and the way back. Wires keep their name
// across the two, so each one slides to its new place. A wire that only one
// arrangement draws starts or ends on the wire it shares a place with.

import type { SceneItem, WireFold } from "./boardScene";
import type { DxLit, Pt } from "./dxTable";

export type SlideBox = WireFold;

export interface Arrangement {
  items: readonly SceneItem[];
  folds: ReadonlyMap<string, WireFold>;
}

const boxOf = (i: SceneItem): SlideBox => ({ x: i.x, y: i.y, w: i.w, h: i.h });

// A lit segment is drawn only while its route is lit.
const isRoute = (i: SceneItem) => i.cls.has("chip-route") || i.cls.has("chip-relation");
const isLit = (i: SceneItem) => i.cls.has("chip-route-on") || i.cls.has("chip-relation-on");

const keyOf = (i: SceneItem): string | null => {
  const key = i.data("wireKey");
  return typeof key === "string" && (!isRoute(i) || isLit(i)) ? key : null;
};

const cardsOf = (i: SceneItem) => (i.data("wireCards") as string[] | undefined) ?? [];
const rowKey = (i: SceneItem, card: string) => `${i.cls.has("chip-via") ? "via" : "line"}|${card}`;

function index(side: Arrangement) {
  const byKey = new Map<string, SceneItem>();
  // The line of a row of cards and its joint, by each card of the row.
  const rowOf = new Map<string, SceneItem>();
  for (const i of side.items) {
    const key = keyOf(i);
    if (key) byKey.set(key, i);
    for (const card of cardsOf(i)) if (!rowOf.has(rowKey(i, card))) rowOf.set(rowKey(i, card), i);
  }
  // Where a wire is in this arrangement, or the place it shares.
  return (item: SceneItem, key: string): SlideBox | null => {
    const same = byKey.get(key);
    if (same) return boxOf(same);
    const fold = side.folds.get(key);
    if (fold) return fold;
    // A row line goes with its first card.
    const first = cardsOf(item)[0];
    if (first) {
      const row = rowOf.get(rowKey(item, first));
      return row ? boxOf(row) : null;
    }
    if (!isRoute(item)) return null;
    // A route's missing segment has no length: it is at the end of the lead.
    const cut = key.lastIndexOf("|") + 1;
    const lead = byKey.get(key.slice(0, cut) + (key.startsWith("b-", cut) ? "b-lead" : "a-lead"));
    return lead ? { x: lead.x - lead.w / 2, y: lead.y, w: Math.min(lead.w, lead.h), h: Math.min(lead.w, lead.h) } : null;
  };
}

// Where each wire of the new arrangement comes from, and where each wire that
// is gone goes. One in neither map fades.
export function pairWires(from: Arrangement, to: Arrangement): { enter: Map<SceneItem, SlideBox>; leave: Map<SceneItem, SlideBox> } {
  const before = index(from);
  const after = index(to);
  const enter = new Map<SceneItem, SlideBox>();
  const leave = new Map<SceneItem, SlideBox>();
  const now = new Set<string>();
  for (const item of to.items) {
    const key = keyOf(item);
    if (!key) continue;
    now.add(key);
    const was = before(item, key);
    if (was) enter.set(item, was);
  }
  for (const item of from.items) {
    const key = keyOf(item);
    if (!key || now.has(key)) continue;
    const goes = after(item, key);
    if (goes) leave.set(item, goes);
  }
  return { enter, leave };
}

// A lit Direct Connect path part of the way between its two places. A path
// that skips the row line in one of them turns there on the spot.
export function slidePath(from: DxLit, to: DxLit, e: number): DxLit {
  const n = Math.max(from.points.length, to.points.length);
  const fill = (points: readonly Pt[]): Pt[] => {
    const at = Math.min(1, points.length - 1);
    return [...points.slice(0, at), ...Array.from({ length: n - points.length }, () => points[at]), ...points.slice(at)];
  };
  const a = fill(from.points);
  const b = fill(to.points);
  return { ...to, points: b.map(([x, y], i) => [a[i][0] + (x - a[i][0]) * e, a[i][1] + (y - a[i][1]) * e]) };
}
