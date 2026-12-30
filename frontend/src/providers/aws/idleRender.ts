// Cytoscape asks for a frame 60 times a second for as long as it lives, drawn
// or not, and the browser then handles every canvas on the page each time.
// This lets its loop sleep while nothing is drawn or animated, and wakes it on
// the next change.

import type { Core } from "cytoscape";

// Longer than Cytoscape's own late work after a draw (sharper textures).
const IDLE_MS = 700;

// The parts of Cytoscape's renderer used here. None is in its types, so a
// version without one of them keeps its own loop.
interface Renderer {
  destroyed?: boolean;
  requestedFrame?: boolean;
  renderLoopStarted?: boolean;
  redraw(options?: unknown): void;
  startRenderLoop(): void;
  beforeRender(fn: (willDraw: boolean, now: number) => void, priority: number): void;
}
type Pooled = { addToAnimationPool?: (eles: unknown) => unknown; _private?: { aniEles?: { length: number }; animation?: { current: unknown[]; queue: unknown[] } } };

export function restWhenIdle(cy: Core): { awake: () => boolean } {
  const r = (cy as unknown as { renderer(): Renderer | null }).renderer();
  const pool = cy as unknown as Pooled;
  if (!r?.startRenderLoop || !r.beforeRender || !r.redraw || !r.renderLoopStarted || !pool.addToAnimationPool) {
    return { awake: () => true };
  }
  let state: "awake" | "parking" | "asleep" = "awake";
  let busyAt = performance.now();
  const animating = () => {
    const p = pool._private;
    return (p?.aniEles?.length ?? 0) > 0 || (p?.animation?.current.length ?? 0) > 0 || (p?.animation?.queue.length ?? 0) > 0;
  };
  const wake = () => {
    busyAt = performance.now();
    if (state === "parking") state = "awake";
    if (state !== "asleep" || cy.destroyed()) return;
    state = "awake";
    r.renderLoopStarted = false;
    r.startRenderLoop();
  };
  // The loop ends when it finds its renderer destroyed. It is told so for the
  // one frame it has already asked for, and only that frame.
  const park = () => {
    if (state !== "parking" || cy.destroyed()) return;
    r.destroyed = true;
    requestAnimationFrame(() => {
      if (cy.destroyed()) return;
      r.destroyed = false;
      const wanted = state !== "parking" || r.requestedFrame === true || animating();
      state = "asleep";
      if (wanted) wake();
    });
  };
  r.beforeRender((willDraw) => {
    if (willDraw || animating()) busyAt = performance.now();
    else if (state === "awake" && performance.now() - busyAt > IDLE_MS) {
      state = "parking";
      // After this frame, so the loop has asked for its next one.
      window.setTimeout(park, 0);
    }
  }, 0);
  const redraw = r.redraw;
  r.redraw = function (options) {
    redraw.call(r, options);
    wake();
  };
  const add = pool.addToAnimationPool;
  pool.addToAnimationPool = function (eles) {
    const out = add.call(cy, eles);
    wake();
    return out;
  };
  return { awake: () => state !== "asleep" };
}
