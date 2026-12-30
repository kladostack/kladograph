import assert from "node:assert/strict";
import { test } from "node:test";

import { BoardScene } from "./boardScene.ts";
import { pairWires, slidePath } from "./boardSlide.ts";
import type { DxLit } from "./dxTable.ts";

type Wire = [x: number, y: number, w: number, h: number, cls: string, data: Record<string, unknown>];

function side(wires: Wire[], folds: [string, number, number, number, number][] = []) {
  const scene = new BoardScene();
  for (const w of wires) scene.add("board", ...w);
  for (const f of folds) scene.fold(...f);
  return { items: scene.all(), folds: scene.folds() };
}
const box = (x: number, y: number, w: number, h: number) => ({ x, y, w, h });
const line = (y: number, wireKey: string, wireCards?: string[]): Wire => [100, y, 200, 2, "chip-trace", { wireKey, wireCards }];

test("a wire drawn in both arrangements comes from its old place", () => {
  const to = side([line(50, "row|a")]);
  const { enter, leave } = pairWires(side([line(10, "row|a")]), to);
  assert.deepEqual(enter.get(to.items[0]), box(100, 10, 200, 2));
  assert.equal(leave.size, 0);
});

test("a wire that shared another one's place starts and ends there", () => {
  const drawn = side([line(10, "dx|1")]);
  const folded = side([], [["dx|1", 7, 8, 9, 2]]);
  assert.deepEqual(pairWires(folded, drawn).enter.get(drawn.items[0]), box(7, 8, 9, 2));
  assert.deepEqual(pairWires(drawn, folded).leave.get(drawn.items[0]), box(7, 8, 9, 2));
});

test("a row line that is new or gone goes with its first card", () => {
  const two = side([line(10, "row|a", ["a", "b"]), line(20, "row|c", ["c", "d"])]);
  const one = side([line(10, "row|a", ["a", "b", "c", "d"])]);
  const gone = pairWires(two, one).leave;
  assert.deepEqual([...gone], [[two.items[1], box(100, 10, 200, 2)]]);
  assert.deepEqual([...pairWires(one, two).enter.values()].map((b) => b.y), [10, 10]);
  // The dot of a row pairs with a dot, never with the line.
  const dot = side([[5, 20, 7, 7, "chip-via", { wireKey: "via|c", wireCards: ["c"] }]]);
  assert.equal(pairWires(dot, one).leave.size, 0);
});

test("a lit route's missing segment grows out of its lead, on its own side", () => {
  const seg = (x: number, y: number, w: number, h: number, role: string, on = "chip-route-on"): Wire => [x, y, w, h, `chip-route ${on}`, { wireKey: `route|a|b|${role}` }];
  const leads: Wire[] = [seg(10, 5, 20, 8, "a-lead"), seg(110, 45, 20, 8, "b-lead")];
  const to = side([...leads, seg(0, 25, 8, 40, "a-drop"), seg(100, 60, 8, 30, "b-drop")]);
  const { enter } = pairWires(side(leads), to);
  assert.deepEqual(enter.get(to.items[2]), box(0, 5, 8, 8));
  assert.deepEqual(enter.get(to.items[3]), box(100, 45, 8, 8));
  // An unlit route is not drawn, so it neither moves nor leaves.
  const dark = side([seg(0, 25, 8, 40, "a-drop", "")]);
  assert.equal(pairWires(dark, side(leads)).leave.size, 0);
});

test("a wire with no place in the other arrangement fades", () => {
  const { enter, leave } = pairWires(side([line(10, "x")]), side([line(20, "y")]));
  assert.equal(enter.size + leave.size, 0);
});

test("a lit Direct Connect path slides, also when one end has fewer turns", () => {
  const lit = (points: [number, number][]) => ({ key: "k", points }) as unknown as DxLit;
  const from = lit([[0, 0], [100, 0]]);
  const to = lit([[0, 40], [60, 40], [60, 80], [100, 80]]);
  assert.deepEqual(slidePath(from, to, 1).points, to.points);
  const start = slidePath(from, to, 0).points;
  assert.equal(start.length, 4);
  assert.deepEqual([start[0], start[3]], [[0, 0], [100, 0]]);
  assert.deepEqual(slidePath(from, to, 0.5).points[0], [0, 20]);
  assert.deepEqual(slidePath(to, from, 1).points.at(-1), [100, 0]);
  assert.equal(slidePath(from, to, 0.5).key, "k");
});
