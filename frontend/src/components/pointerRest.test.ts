import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { attachPointerRest, isPassing, nextSample, REST_MS, type PointerSample } from "./pointerRest";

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

// A map under a pointer, without a browser. Returns the moves the map was sent.
function pointer(t: TestContext) {
  class El {
    isConnected = true;
    on = new Map<string, (e?: unknown) => void>();
    got: number[] = [];
    addEventListener(name: string, f: (e?: unknown) => void) {
      this.on.set(name, f);
    }
    removeEventListener(name: string) {
      this.on.delete(name);
    }
    contains(x: unknown) {
      return x === this;
    }
    dispatchEvent(e: { clientX: number }) {
      this.got.push(e.clientX);
    }
  }
  class Move {
    clientX: number;
    constructor(_: string, from: { clientX: number }) {
      this.clientX = from.clientX;
    }
  }
  const g = globalThis as unknown as Record<string, unknown>;
  const before = { window: g.window, Node: g.Node, Element: g.Element, MouseEvent: g.MouseEvent };
  const win = Object.assign(new El(), {
    setTimeout: (f: () => void, ms: number) => setTimeout(f, ms),
    clearTimeout: (id: NodeJS.Timeout) => clearTimeout(id),
  });
  Object.assign(g, { window: win, Node: El, Element: El, MouseEvent: Move });
  t.after(() => Object.assign(g, before));
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const map = new El();
  const detach = attachPointerRest(map as unknown as HTMLElement);
  let at = 0;
  // True when the move went on to the map at once.
  const move = (x: number, more: object = {}) => {
    let passed = true;
    at += 16;
    win.on.get("mousemove")!({ isTrusted: true, buttons: 0, target: map, clientX: x, clientY: 0, timeStamp: at, stopPropagation: () => (passed = false), ...more });
    return passed;
  };
  return { map, win, move, detach, button: new El() };
}

test("moves are held while the pointer passes, and the last one arrives when it rests", (t) => {
  const { map, move } = pointer(t);
  assert.equal(move(0), true);
  assert.deepEqual([move(40), move(80), move(120)], [false, false, false]);
  assert.deepEqual(map.got, []);
  t.mock.timers.tick(REST_MS);
  assert.deepEqual(map.got, [120]);
});

test("a press gets the held move first, and leaving the map drops it", (t) => {
  const { map, move } = pointer(t);
  move(0);
  move(40);
  map.on.get("mousedown")!();
  assert.deepEqual(map.got, [40]);
  move(90);
  map.on.get("mouseleave")!();
  t.mock.timers.tick(REST_MS);
  assert.deepEqual(map.got, [40]);
});

test("going onto a button over the map delivers the last move on the map first", (t) => {
  const { map, move, button } = pointer(t);
  map.contains = () => true;
  move(0);
  move(40);
  move(90, { target: button });
  assert.deepEqual(map.got, [40]);
  t.mock.timers.tick(REST_MS);
  assert.deepEqual([map.got, button.got], [[40], [90]]);
});

test("a drag and a scripted move are never held, and nothing listens after the end", (t) => {
  const { map, win, move, detach } = pointer(t);
  move(0);
  assert.equal(move(60, { buttons: 1 }), true);
  assert.equal(move(400, { isTrusted: false }), true);
  detach();
  assert.deepEqual([win.on.size, map.on.size], [0, 0]);
});
