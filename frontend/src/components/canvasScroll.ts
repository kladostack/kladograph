import type { Core } from "cytoscape";

// Canvas scrolling, the same in every Cytoscape view. The wheel scrolls only
// along an axis where something is off screen, and stops once the content's
// edge reaches the canvas edge. A scroll bar shows on each such axis; it
// hides while the canvas is dragged by hand, and a hand drag stays free (the
// cursor is a grabbing hand meanwhile).

export type ContentBox = { x1: number; y1: number; x2: number; y2: number };

// How far past the content's edge a scroll may go, in screen pixels.
const EDGE_ROOM = 24;
// The content box is cached this long: it scans the visible elements.
const BOX_TTL_MS = 300;
const MIN_THUMB = 28;

// The pan range on one axis that keeps the content's edges at or past the
// canvas edges (with EDGE_ROOM), widened to include the current pan, so a
// view a hand drag left past an edge never jumps. Null: the content fits on
// this axis and the wheel does not move it.
export function panRange(c1: number, c2: number, zoom: number, pan: number, view: number): [number, number] | null {
  const a = c1 * zoom + pan;
  const b = c2 * zoom + pan;
  if (a >= -1 && b <= view + 1) return null;
  const hi = Math.max(EDGE_ROOM, a) - c1 * zoom;
  const lo = Math.min(view - EDGE_ROOM, b) - c2 * zoom;
  return [Math.min(lo, hi), Math.max(lo, hi)];
}

// A wheel pan by (dx, dy), clamped per axis.
export function clampPan(
  box: ContentBox | null,
  zoom: number,
  pan: { x: number; y: number },
  view: { w: number; h: number },
  dx: number,
  dy: number,
): { dx: number; dy: number } {
  if (!box) return { dx: 0, dy: 0 };
  const axis = (c1: number, c2: number, p: number, v: number, d: number) => {
    const r = panRange(c1, c2, zoom, p, v);
    if (!r) return 0;
    return Math.max(r[0], Math.min(r[1], p + d)) - p;
  };
  return { dx: axis(box.x1, box.x2, pan.x, view.w, dx), dy: axis(box.y1, box.y2, pan.y, view.h, dy) };
}

// A scroll bar thumb on one axis: its start and length along a track of
// `track` pixels, or null when nothing on that axis is off screen.
export function thumbOf(c1: number, c2: number, zoom: number, pan: number, view: number, track: number): { at: number; len: number } | null {
  const a = c1 * zoom + pan;
  const b = c2 * zoom + pan;
  if (a >= -1 && b <= view + 1) return null;
  const lo = Math.min(a, 0);
  const total = Math.max(b, view) - lo;
  const len = Math.min(track, Math.max(MIN_THUMB, (view / total) * track));
  // How far the view is into the scrollable extent, 0 to 1.
  const into = (0 - lo) / Math.max(total - view, 1);
  return { at: Math.max(0, Math.min(track - len, into * (track - len))), len };
}

export interface CanvasScroll {
  // A wheel pan, clamped to the content.
  clamp: (dx: number, dy: number) => { dx: number; dy: number };
  // The content changed: the next read measures again.
  invalidate: () => void;
  detach: () => void;
}

export function attachCanvasScroll(host: HTMLElement, cy: Core, contentBox: () => ContentBox | null): CanvasScroll {
  let cached: ContentBox | null = null;
  let stamp = -Infinity;
  const box = () => {
    const now = performance.now();
    if (now - stamp > BOX_TTL_MS) {
      cached = contentBox();
      stamp = now;
    }
    return cached;
  };

  const bar = (axis: "x" | "y") => {
    const track = document.createElement("div");
    track.className = `canvas-scroll is-${axis}`;
    const thumb = document.createElement("div");
    thumb.className = "canvas-scroll-thumb";
    track.append(thumb);
    host.append(track);
    return { track, thumb };
  };
  const bx = bar("x");
  const by = bar("y");

  let frame = 0;
  const paint = () => {
    frame = 0;
    if (cy.destroyed()) return;
    const b = box();
    const zoom = cy.zoom();
    const pan = cy.pan();
    const w = cy.width();
    const h = cy.height();
    const tx = b ? thumbOf(b.x1, b.x2, zoom, pan.x, w, bx.track.clientWidth) : null;
    const ty = b ? thumbOf(b.y1, b.y2, zoom, pan.y, h, by.track.clientHeight) : null;
    bx.track.classList.toggle("is-on", !!tx);
    by.track.classList.toggle("is-on", !!ty);
    if (tx) Object.assign(bx.thumb.style, { left: `${tx.at}px`, width: `${tx.len}px` });
    if (ty) Object.assign(by.thumb.style, { top: `${ty.at}px`, height: `${ty.len}px` });
  };
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(paint);
  };
  // A layout that moves nothing in the viewport calls `invalidate`; an idle
  // canvas does no work.
  cy.on("viewport resize", schedule);
  schedule();

  // Dragging a thumb scrolls the canvas by the same share of the content.
  const dragThumb = (axis: "x" | "y", el: { track: HTMLDivElement; thumb: HTMLDivElement }) => {
    const down = (e: PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      el.thumb.setPointerCapture(e.pointerId);
      let last = axis === "x" ? e.clientX : e.clientY;
      const move = (m: PointerEvent) => {
        const b = box();
        if (!b) return;
        const now = axis === "x" ? m.clientX : m.clientY;
        const d = now - last;
        last = now;
        const view = axis === "x" ? cy.width() : cy.height();
        const track = axis === "x" ? el.track.clientWidth : el.track.clientHeight;
        const p = axis === "x" ? cy.pan().x : cy.pan().y;
        const a = (axis === "x" ? b.x1 : b.y1) * cy.zoom() + p;
        const z = (axis === "x" ? b.x2 : b.y2) * cy.zoom() + p;
        const total = Math.max(z, view) - Math.min(a, 0);
        const by_ = -d * (total / Math.max(track, 1));
        const c = clampPan(b, cy.zoom(), cy.pan(), { w: cy.width(), h: cy.height() }, axis === "x" ? by_ : 0, axis === "y" ? by_ : 0);
        cy.panBy({ x: c.dx, y: c.dy });
      };
      const up = () => {
        el.thumb.removeEventListener("pointermove", move);
        el.thumb.removeEventListener("pointerup", up);
        el.thumb.removeEventListener("pointercancel", up);
      };
      el.thumb.addEventListener("pointermove", move);
      el.thumb.addEventListener("pointerup", up);
      el.thumb.addEventListener("pointercancel", up);
    };
    el.thumb.addEventListener("pointerdown", down);
    // The track itself takes no clicks through to the canvas.
    el.track.addEventListener("pointerdown", (e) => e.stopPropagation());
    return () => el.thumb.removeEventListener("pointerdown", down);
  };
  const undragX = dragThumb("x", bx);
  const undragY = dragThumb("y", by);

  // A hand drag: grabbing cursor, scroll bars hidden.
  const PANNING = "is-panning";
  const onDragPan = () => host.classList.add(PANNING);
  const release = () => {
    if (!host.classList.contains(PANNING)) return;
    host.classList.remove(PANNING);
    stamp = -Infinity;
    schedule();
  };
  cy.on("dragpan", onDragPan);
  cy.on("tapend", release);
  window.addEventListener("pointerup", release, true);
  window.addEventListener("blur", release);

  return {
    clamp: (dx, dy) => clampPan(box(), cy.zoom(), cy.pan(), { w: cy.width(), h: cy.height() }, dx, dy),
    invalidate: () => {
      stamp = -Infinity;
      schedule();
    },
    detach: () => {
      if (frame) cancelAnimationFrame(frame);
      if (!cy.destroyed()) {
        cy.off("viewport resize", schedule);
        cy.off("dragpan", onDragPan);
        cy.off("tapend", release);
      }
      window.removeEventListener("pointerup", release, true);
      window.removeEventListener("blur", release);
      undragX();
      undragY();
      host.classList.remove(PANNING);
      bx.track.remove();
      by.track.remove();
    },
  };
}
