import assert from "node:assert/strict";
import { test } from "node:test";

import { lensView } from "./magnifier.ts";

test("the model point under the pointer sits at the lens centre, larger", () => {
  const zoom = 0.4;
  const pan = { x: 120, y: -30 };
  const v = lensView(300, 200, zoom, pan, 2.5, 300);
  assert.equal(v.zoom, 1);
  const mx = (300 - pan.x) / zoom;
  const my = (200 - pan.y) / zoom;
  assert.ok(Math.abs(mx * v.zoom + v.pan.x - 150) < 1e-9);
  assert.ok(Math.abs(my * v.zoom + v.pan.y - 150) < 1e-9);
});
