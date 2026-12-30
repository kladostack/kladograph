import assert from "node:assert/strict";
import { test } from "node:test";
import { stretches } from "./movingTraffic";

test("a path is cut at its corners, each stretch with its place along the path", () => {
  const list = stretches([{ points: [[0, 0], [30, 0], [30, 40]], start: 5 }]);
  assert.deepEqual(list.map((s) => [s.start, s.length]), [[5, 30], [35, 40]]);
});

test("wire that paths share is one stretch, and they part where the lines do", () => {
  const list = stretches([
    { points: [[0, 0], [100, 0]], start: 0 },
    { points: [[0, 0], [60, 0], [60, 50]], start: 0 },
  ]);
  assert.deepEqual(
    list.map((s) => [s.a, s.b, s.start]),
    [
      [[0, 0], [60, 0], 0],
      [[60, 0], [100, 0], 60],
      [[60, 0], [60, 50], 60],
    ],
  );
});

test("the same wire at another time is another stretch", () => {
  const points: [number, number][] = [[0, 0], [100, 0]];
  assert.equal(stretches([{ points, start: 0 }, { points, start: 40 }]).length, 2);
});
