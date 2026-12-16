import assert from "node:assert/strict";
import { test } from "node:test";

import { GESTURE_GAP_MS, WheelGesture, wheelAction, type WheelInput } from "./canvasWheel.ts";

const ev = (over: Partial<WheelInput>): WheelInput => ({
  deltaX: 0,
  deltaY: 0,
  deltaMode: 0,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  ...over,
});

test("a plain wheel scrolls vertically", () => {
  assert.deepEqual(wheelAction(ev({ deltaY: 100 }), 800), { kind: "pan", dx: -0, dy: -100 });
});

test("a two-finger slide scrolls both ways", () => {
  assert.deepEqual(wheelAction(ev({ deltaX: 30, deltaY: -20 }), 800), { kind: "pan", dx: -30, dy: 20 });
});

test("shift turns a mouse wheel sideways", () => {
  assert.deepEqual(wheelAction(ev({ deltaY: 100, shiftKey: true }), 800), { kind: "pan", dx: -100, dy: -0 });
});

test("ctrl or cmd zooms, in for a negative delta", () => {
  const zin = wheelAction(ev({ deltaY: -100, ctrlKey: true }), 800);
  const zout = wheelAction(ev({ deltaY: 100, metaKey: true }), 800);
  assert.equal(zin.kind, "zoom");
  assert.equal(zout.kind, "zoom");
  if (zin.kind !== "zoom" || zout.kind !== "zoom") return;
  assert.ok(zin.factor > 1);
  assert.ok(zout.factor < 1);
  // A mouse notch is clamped; a big one zooms no further.
  const huge = wheelAction(ev({ deltaY: -1000, ctrlKey: true }), 800);
  assert.equal(huge.kind === "zoom" && huge.factor, zin.factor);
});

test("line and page delta modes are normalized", () => {
  assert.deepEqual(wheelAction(ev({ deltaY: 3, deltaMode: 1 }), 800), { kind: "pan", dx: -0, dy: -48 });
  assert.deepEqual(wheelAction(ev({ deltaY: 1, deltaMode: 2 }), 800), { kind: "pan", dx: -0, dy: -800 });
});

const plain = { ctrlKey: false, metaKey: false };
const ctrl = { ctrlKey: true, metaKey: false };

test("a pinch's tail without ctrl is dropped, not scrolled", () => {
  const g = new WheelGesture();
  assert.equal(g.classify(ctrl, 0), "zoom");
  assert.equal(g.classify(ctrl, 16), "zoom");
  assert.equal(g.classify(plain, 32), "drop");
  assert.equal(g.classify(plain, 48), "drop");
  // After a pause it is a new gesture.
  assert.equal(g.classify(plain, 48 + GESTURE_GAP_MS + 1), "pan");
});

test("a stray ctrl event inside a scroll does not zoom; ctrl that stays does", () => {
  const g = new WheelGesture();
  assert.equal(g.classify(plain, 0), "pan");
  assert.equal(g.classify(ctrl, 16), "drop");
  assert.equal(g.classify(plain, 32), "pan");
  assert.equal(g.classify(ctrl, 48), "drop");
  assert.equal(g.classify(ctrl, 64), "zoom");
  assert.equal(g.classify(plain, 80), "drop");
});

test("releasing Ctrl ends a zoom at once", () => {
  const g = new WheelGesture();
  g.classify(ctrl, 0);
  g.reset();
  assert.equal(g.classify(plain, 10), "pan");
});
