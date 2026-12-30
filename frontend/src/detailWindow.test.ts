import assert from "node:assert/strict";
import { test } from "node:test";

import {
  DETAIL_OPEN_MIN_H,
  DETAIL_ROLLED_H,
  DETAIL_SNAP,
  initialManualOpen,
  isNearHome,
  keepInCanvas,
  lastDetailPlace,
  rememberDetailPlace,
  saveManualOpen,
} from "./detailWindow.ts";

const canvas = { w: 1000, h: 800 };
const rolled = { w: 380, h: DETAIL_ROLLED_H };

test("a moved window stays inside the canvas on every side", () => {
  assert.deepEqual(keepInCanvas({ right: 200, top: 300 }, rolled, canvas), { right: 200, top: 300 });
  assert.deepEqual(keepInCanvas({ right: -50, top: -50 }, rolled, canvas), { right: 0, top: 0 });
  assert.deepEqual(keepInCanvas({ right: 5000, top: 5000 }, rolled, canvas), { right: 620, top: 800 - DETAIL_ROLLED_H });
});

test("rolled down it keeps room for a readout", () => {
  assert.equal(keepInCanvas({ right: 0, top: 790 }, { w: 380, h: DETAIL_OPEN_MIN_H }, canvas).top, 800 - DETAIL_OPEN_MIN_H);
});

test("a canvas smaller than the window puts it in the corner", () => {
  assert.deepEqual(keepInCanvas({ right: 90, top: 90 }, rolled, { w: 300, h: 50 }), { right: 0, top: 0 });
});

test("it snaps back within the share of the canvas, on both axes", () => {
  const [x, y] = [canvas.w * DETAIL_SNAP, canvas.h * DETAIL_SNAP];
  assert.equal(isNearHome({ right: x, top: y }, canvas), true);
  assert.equal(isNearHome({ right: x + 1, top: 0 }, canvas), false);
  assert.equal(isNearHome({ right: 0, top: y + 1 }, canvas), false);
});

test("its place is kept until it is put back", () => {
  assert.equal(lastDetailPlace(), null);
  rememberDetailPlace({ right: 10, top: 20 });
  assert.deepEqual(lastDetailPlace(), { right: 10, top: 20 });
  rememberDetailPlace(null);
  assert.equal(lastDetailPlace(), null);
});

test("the Legend is closed until it is opened, and the choice is kept", () => {
  const store = new Map<string, string>();
  const g = globalThis as { window?: unknown };
  const before = g.window;
  g.window = { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) } };
  try {
    assert.equal(initialManualOpen(), false);
    saveManualOpen(true);
    assert.equal(initialManualOpen(), true);
    saveManualOpen(false);
    assert.equal(initialManualOpen(), false);
  } finally {
    g.window = before;
  }
});
