import assert from "node:assert/strict";
import { test } from "node:test";

import { beltCopies, beltMiddle, beltOrder, beltStep, beltX } from "./vpcBelt.ts";

test("the chosen VPC turns to the middle, everything shifted right", () => {
  const row = ["A", "B", "C", "D", "E"];
  assert.deepEqual(beltOrder(row, "E"), ["C", "D", "E", "A", "B"]);
  assert.equal(beltStep(row, "E"), 3);
  assert.deepEqual(beltOrder(row, "C"), row);
  assert.deepEqual(beltOrder(row, "A"), ["D", "E", "A", "B", "C"]);
});

test("the left side takes the odd one", () => {
  assert.equal(beltMiddle(4), 2);
  assert.deepEqual(beltOrder(["A", "B", "C", "D"], "A"), ["C", "D", "A", "B"]);
});

test("a tile moves right from its old place to its new one and wraps round", () => {
  const c = [0, 100, 200, 300, 400];
  // Period 500: the place after the last is 500.
  assert.equal(beltX(c, 4.5), 450);
  assert.equal(beltX(c, -1), -100);
  // The tile ending at place 2 after a turn of 3 starts at place 4 (old E).
  const start = beltCopies(c, 2, 3, 0);
  assert.ok(start.includes(400));
  const end = beltCopies(c, 2, 3, 1);
  assert.ok(end.includes(200));
  // Moving right all the way.
  assert.ok(beltX(c, 2 - 3 + 3 * 0.5) > beltX(c, 2 - 3));
});
