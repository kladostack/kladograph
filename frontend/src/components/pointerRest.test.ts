import assert from "node:assert/strict";
import { test } from "node:test";
import { isPassing, nextSample, type PointerSample } from "./pointerRest";

// Moves of `step` px every 16 ms.
function run(step: number, count: number, from: PointerSample | null = null): PointerSample {
  let s = from ?? nextSample(null, 0, 0, 0);
  for (let i = 0; i < count; i++) s = nextSample(s, s.x + step, s.y, s.at + 16);
  return s;
}

test("a slow pointer is followed, a fast one is passing", () => {
  assert.equal(isPassing(run(2, 10)), false);
  assert.equal(isPassing(run(12, 10)), true);
});

test("a pointer that slows down is followed again within a few moves", () => {
  assert.equal(isPassing(run(1, 5, run(12, 10))), false);
});

test("after a rest a small move is followed and a jump is not", () => {
  const rested = run(1, 3);
  assert.equal(isPassing(nextSample(rested, rested.x + 5, 0, rested.at + 500)), false);
  const jump = nextSample(rested, rested.x + 300, 0, rested.at + 500);
  assert.equal(isPassing(jump), true);
  assert.equal(isPassing(nextSample(jump, jump.x + 1, 0, jump.at + 16)), false);
});
