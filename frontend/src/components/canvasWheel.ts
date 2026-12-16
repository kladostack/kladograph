import type { Core } from "cytoscape";

// Canvas wheel and pinch: the scheme most canvas tools use. A plain wheel or a
// two-finger touchpad slide scrolls, Shift turns a mouse wheel sideways, and
// Ctrl/Cmd + wheel zooms at the pointer. Browsers send a touchpad pinch as a
// wheel event with ctrlKey set, so one rule covers mouse and touchpad. Safari
// sends gesture events for a pinch instead. Touchscreen gestures stay with
// Cytoscape.
//
// A touchpad gesture is a burst of events, and its edges lie: a pinch's
// first and last events, and the fling after it, can arrive without ctrlKey,
// and a stray ctrl event can land inside a two-finger scroll. So a burst is
// latched to one kind (WheelGesture) until the events pause.

export type WheelInput = {
  deltaX: number;
  deltaY: number;
  deltaMode: number;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
};

export type WheelAction = { kind: "pan"; dx: number; dy: number } | { kind: "zoom"; factor: number };

const LINE_PX = 16;
// One mouse notch (about 100px) zooms by roughly 20%; pinch deltas are small.
const ZOOM_K = 0.0055;
const ZOOM_DELTA_MAX = 40;

export function wheelAction(e: WheelInput, pageH: number): WheelAction {
  const unit = e.deltaMode === 1 ? LINE_PX : e.deltaMode === 2 ? pageH : 1;
  let dx = e.deltaX * unit;
  let dy = e.deltaY * unit;
  if (e.ctrlKey || e.metaKey) {
    const d = Math.max(-ZOOM_DELTA_MAX, Math.min(ZOOM_DELTA_MAX, dy));
    return { kind: "zoom", factor: Math.exp(-d * ZOOM_K) };
  }
  if (e.shiftKey && dx === 0) {
    dx = dy;
    dy = 0;
  }
  return { kind: "pan", dx: -dx, dy: -dy };
}

// A pause this long ends a gesture.
export const GESTURE_GAP_MS = 150;
// Ctrl events in a row it takes to turn a scroll into a zoom.
const CTRL_TO_ZOOM = 2;

export type WheelKind = "pan" | "zoom" | "drop";

// Latches each burst of wheel events to one kind. A burst starts as what
// its first event is; in a zoom, plain events are its tail and dropped; in
// a scroll, ctrl takes over only once it stays set. A real Ctrl / Cmd key
// release (`reset`) ends the burst at once.
export class WheelGesture {
  private kind: "pan" | "zoom" | null = null;
  private last = -Infinity;
  private ctrlRun = 0;

  classify(e: Pick<WheelInput, "ctrlKey" | "metaKey">, now: number): WheelKind {
    const ctrl = e.ctrlKey || e.metaKey;
    if (now - this.last > GESTURE_GAP_MS) this.reset();
    this.last = now;
    if (this.kind === null) {
      this.kind = ctrl ? "zoom" : "pan";
      return this.kind;
    }
    if (this.kind === "zoom") return ctrl ? "zoom" : "drop";
    if (!ctrl) {
      this.ctrlRun = 0;
      return "pan";
    }
    this.ctrlRun += 1;
    if (this.ctrlRun < CTRL_TO_ZOOM) return "drop";
    this.kind = "zoom";
    return "zoom";
  }

  // A pinch in Safari (gesture events) is a zoom burst.
  zoomNow(now: number): void {
    this.kind = "zoom";
    this.ctrlRun = 0;
    this.last = now;
  }

  reset(): void {
    this.kind = null;
    this.ctrlRun = 0;
  }
}

const pick = (e: WheelEvent): WheelInput => ({
  deltaX: e.deltaX,
  deltaY: e.deltaY,
  deltaMode: e.deltaMode,
  ctrlKey: e.ctrlKey,
  metaKey: e.metaKey,
  shiftKey: e.shiftKey,
});

type GestureEvent = Event & { scale: number; clientX: number; clientY: number };

// Listens on the host in the capture phase so Cytoscape's own wheel zoom never
// runs. Input is accumulated and applied once per animation frame, either a
// zoom or a scroll, never both. `clamp` limits a scroll to the content
// (canvasScroll.ts).
export function attachCanvasWheel(
  host: HTMLElement,
  cy: Core,
  clamp?: (dx: number, dy: number) => { dx: number; dy: number },
): () => void {
  const gesture = new WheelGesture();
  let dx = 0;
  let dy = 0;
  let factor = 1;
  let at = { x: 0, y: 0 };
  let frame = 0;

  const apply = () => {
    frame = 0;
    if (cy.destroyed()) return;
    if (factor !== 1) {
      const level = Math.max(cy.minZoom(), Math.min(cy.maxZoom(), cy.zoom() * factor));
      cy.zoom({ level, renderedPosition: at });
    }
    if (dx !== 0 || dy !== 0) {
      const c = clamp ? clamp(dx, dy) : { dx, dy };
      if (c.dx !== 0 || c.dy !== 0) cy.panBy({ x: c.dx, y: c.dy });
    }
    dx = 0;
    dy = 0;
    factor = 1;
  };
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(apply);
  };
  const pointer = (clientX: number, clientY: number) => {
    const r = cy.container()?.getBoundingClientRect() ?? host.getBoundingClientRect();
    return { x: clientX - r.left, y: clientY - r.top };
  };

  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const kind = gesture.classify(e, e.timeStamp || performance.now());
    if (kind === "drop") return;
    // The latched kind wins over the event's own modifier.
    const a = wheelAction({ ...pick(e), ctrlKey: kind === "zoom", metaKey: false }, host.clientHeight);
    if (a.kind === "zoom") {
      dx = 0;
      dy = 0;
      factor *= a.factor;
      at = pointer(e.clientX, e.clientY);
    } else {
      factor = 1;
      dx += a.dx;
      dy += a.dy;
    }
    schedule();
  };

  let lastScale = 1;
  const onGestureStart = (e: Event) => {
    e.preventDefault();
    lastScale = 1;
    gesture.zoomNow(e.timeStamp || performance.now());
  };
  const onGestureChange = (e: Event) => {
    e.preventDefault();
    const g = e as GestureEvent;
    if (!g.scale) return;
    gesture.zoomNow(e.timeStamp || performance.now());
    dx = 0;
    dy = 0;
    factor *= g.scale / lastScale;
    lastScale = g.scale;
    at = pointer(g.clientX, g.clientY);
    schedule();
  };

  const onKeyUp = (e: KeyboardEvent) => {
    if (e.key === "Control" || e.key === "Meta") gesture.reset();
  };
  host.addEventListener("wheel", onWheel, { capture: true, passive: false });
  window.addEventListener("keyup", onKeyUp, true);
  host.addEventListener("gesturestart", onGestureStart, { capture: true });
  host.addEventListener("gesturechange", onGestureChange, { capture: true });
  host.addEventListener("gestureend", onGestureStart, { capture: true });
  return () => {
    if (frame) cancelAnimationFrame(frame);
    host.removeEventListener("wheel", onWheel, { capture: true });
    window.removeEventListener("keyup", onKeyUp, true);
    host.removeEventListener("gesturestart", onGestureStart, { capture: true });
    host.removeEventListener("gesturechange", onGestureChange, { capture: true });
    host.removeEventListener("gestureend", onGestureStart, { capture: true });
  };
}
