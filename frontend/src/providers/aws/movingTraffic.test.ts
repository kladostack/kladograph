import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { MovingTraffic, stretches, type Comet, type Stretch } from "./movingTraffic";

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

// The little of a page that the traffic needs. Node has none.
class FakeAnimation {
  cancelled = false;
  startTime: number | null = null;
  cancel() {
    this.cancelled = true;
  }
}
class FakeElement {
  style: Record<string, string> = {};
  className = "";
  width = 0;
  height = 0;
  children: FakeElement[] = [];
  animations: { frames: { transform: string; offset?: number }[]; timing: KeyframeAnimationOptions; run: FakeAnimation }[] = [];
  append(el: FakeElement) {
    this.children.push(el);
  }
  replaceChildren() {
    this.children = [];
  }
  remove() {}
  getContext() {
    return { scale() {}, translate() {} };
  }
  toDataURL() {
    return "data:picture";
  }
  animate(frames: { transform: string; offset?: number }[], timing: KeyframeAnimationOptions) {
    const run = new FakeAnimation();
    this.animations.push({ frames, timing, run });
    return run;
  }
}

function page(t: TestContext) {
  const g = globalThis as unknown as Record<string, unknown>;
  const before = { document: g.document, window: g.window };
  g.document = { createElement: () => new FakeElement() };
  g.window = { setTimeout: (f: () => void, ms: number) => setTimeout(f, ms), clearTimeout: (id: NodeJS.Timeout) => clearTimeout(id) };
  t.after(() => Object.assign(g, before));
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const traffic = new MovingTraffic();
  const host = traffic.host as unknown as FakeElement;
  // The sliding picture of each window.
  return { traffic, host, slides: () => host.children.map((w) => w.children[0]) };
}

const LINE: Stretch[] = [
  { a: [0, 0], b: [100, 0], start: 0, length: 100 },
  { a: [100, 0], b: [100, 100], start: 100, length: 100 },
];
const COMET: Comet = { tail: 20, reach: 5, paint: () => {}, total: 200, runMs: 2000, everyMs: 4000, began: 7, still: 0.25 };

test("the pulse is one picture per stretch, and enters each one when the last lets it go", (t) => {
  const { traffic, slides } = page(t);
  traffic.show("a", (zoom) => traffic.comet(LINE, COMET, zoom, 1, false), 2);
  const [first, second] = slides().map((s) => s.animations[0]);
  assert.equal(slides().length, 2);
  assert.deepEqual([first.timing.duration, first.timing.iterations, first.run.startTime], [4000, Infinity, 7]);
  // 200 units in 2 of every 4 seconds: the ball is at unit 95 after 950 ms.
  assert.equal(second.frames[1].offset, 95 / 100 / 4);
  assert.ok(first.frames[2].offset! > second.frames[1].offset!);
});

test("with less motion the pulse stands on one stretch, and the arrows stand too", (t) => {
  const { traffic, slides } = page(t);
  traffic.show("a", (zoom) => traffic.comet(LINE, COMET, zoom, 1, true), 1);
  assert.equal(slides().length, 1);
  assert.deepEqual([slides()[0].animations.length, slides()[0].style.transform], [0, "translateX(30px)"]);
  traffic.show("b", (zoom) => traffic.arrows(LINE, { period: 10, half: 3, paint: () => {}, msPerUnit: 20 }, zoom, 1, true), 1);
  assert.deepEqual(slides().map((s) => s.animations.length), [0, 0]);
});

test("the same traffic goes on moving, and other traffic or none stops it", (t) => {
  const { traffic, host, slides } = page(t);
  const arrows = (zoom: number) => traffic.arrows(LINE, { period: 10, half: 3, paint: () => {}, msPerUnit: 20 }, zoom, 1, false);
  traffic.show("a", arrows, 1);
  const run = slides()[0].animations[0].run;
  assert.equal(slides()[0].animations[0].timing.duration, 200);
  traffic.show("a", arrows, 1);
  assert.equal(slides()[0].animations[0].run, run);
  assert.equal(run.cancelled, false);
  traffic.show("b", arrows, 1);
  assert.equal(run.cancelled, true);
  const next = slides()[0].animations[0].run;
  traffic.clear();
  assert.deepEqual([next.cancelled, host.children.length], [true, 0]);
});

test("a zoom scales the traffic at once, and draws it again only when it ends", (t) => {
  const { traffic, host } = page(t);
  const drawn: number[] = [];
  traffic.show("a", (zoom) => drawn.push(zoom), 1);
  traffic.place(2, { x: 3, y: 4 });
  t.mock.timers.tick(150);
  traffic.place(4, { x: 3, y: 4 });
  assert.equal(host.style.transform, "translate(3px, 4px) scale(4)");
  t.mock.timers.tick(199);
  assert.deepEqual(drawn, [1]);
  t.mock.timers.tick(1);
  assert.deepEqual(drawn, [1, 4]);
  assert.equal(host.style.transform, "translate(3px, 4px) scale(1)");
  // What is gone is not drawn again.
  traffic.place(8, { x: 0, y: 0 });
  traffic.destroy();
  t.mock.timers.tick(500);
  assert.deepEqual(drawn, [1, 4]);
});
