import assert from "node:assert/strict";
import { test } from "node:test";

import { clampPan, panRange, thumbOf } from "./canvasScroll.ts";

const view = { w: 1000, h: 800 };

test("content that fits does not scroll", () => {
  const box = { x1: 0, y1: 0, x2: 500, y2: 400 };
  assert.deepEqual(clampPan(box, 1, { x: 100, y: 100 }, view, -50, 80), { dx: 0, dy: 0 });
  assert.equal(panRange(0, 500, 1, 100, 1000), null);
});

test("content past the bottom scrolls until its edge reaches the canvas edge", () => {
  const box = { x1: 0, y1: 0, x2: 500, y2: 1200 };
  // Bottom at 1200, view 800: up to 400 (plus 24 room) may scroll.
  assert.equal(clampPan(box, 1, { x: 0, y: 0 }, view, 0, -1000).dy, -424);
  // Not further up than the top edge plus room.
  assert.equal(clampPan(box, 1, { x: 0, y: 0 }, view, 0, 500).dy, 24);
  // The horizontal axis fits: nothing.
  assert.equal(clampPan(box, 1, { x: 0, y: 0 }, view, -300, 0).dx, 0);
});

test("a view dragged past an edge never jumps back", () => {
  // Small content dragged half off the top.
  const r = panRange(0, 100, 1, -50, 800)!;
  assert.ok(r[0] <= -50 && r[1] >= -50);
  const c = clampPan({ x1: 0, y1: 0, x2: 100, y2: 100 }, 1, { x: 0, y: -50 }, view, 0, 0);
  assert.equal(c.dy, 0);
});

test("a thumb only when something is off screen, sized by the share on screen", () => {
  assert.equal(thumbOf(0, 500, 1, 0, 1000, 1000), null);
  const t = thumbOf(0, 2000, 1, 0, 1000, 1000)!;
  assert.equal(t.len, 500);
  assert.equal(t.at, 0);
  const end = thumbOf(0, 2000, 1, -1000, 1000, 1000)!;
  assert.equal(end.at, 500);
});
