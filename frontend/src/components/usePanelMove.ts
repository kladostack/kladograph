import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from "react";
import {
  isNearHome,
  keepInCanvas,
  lastDetailPlace,
  rememberDetailPlace,
  type Box,
  type DetailPlace,
} from "../detailWindow";
import { useEscapeLayer } from "./useEscapeLayer";

// A press that moves less than this is a click.
const DRAG_START_PX = 4;
const KEY_STEP_PX = 24;

interface Drag {
  x: number;
  y: number;
  // Where the window was, and the place to go back to when the drag is dropped.
  from: DetailPlace;
  before: DetailPlace | null;
  canvas: Box;
  size: Box;
  at: DetailPlace;
  moving: boolean;
}

// Moves a floating window by one button. A drag writes the place straight to
// the element, so React renders only when it starts and when it ends.
// `null` is the window's original place.
export function usePanelMove(ref: RefObject<HTMLElement>, { enabled, need, inset }: { enabled: boolean; need: number; inset: number }) {
  const [place, setPlace] = useState(lastDetailPlace);
  const [moving, setMoving] = useState(false);
  const drag = useRef<Drag | null>(null);
  const dragged = useRef(false);

  function settle(next: DetailPlace | null) {
    if (next) write(ref.current, next);
    ref.current?.removeAttribute("data-near-home");
    rememberDetailPlace(next);
    setPlace(next);
  }

  // The window and the canvas as they are now, the canvas less the icon column.
  function measure() {
    const el = ref.current;
    const main = el?.closest(".main");
    if (!el || !main) return null;
    const m = main.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    return {
      canvas: { w: m.width - inset, h: m.height },
      size: { w: r.width, h: need },
      from: { right: m.right - r.right, top: r.top - m.top },
    };
  }

  const cancel = useCallback(() => {
    const d = drag.current;
    drag.current = null;
    setMoving(false);
    if (d?.moving) settle(d.before);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Expanded or pinned in the middle of a drag: the button is gone.
  useEffect(() => {
    if (!enabled) cancel();
  }, [enabled, cancel]);
  useEscapeLayer(moving, cancel);

  const handle = {
    onPointerDown(e: PointerEvent<HTMLElement>) {
      dragged.current = false;
      const now = e.button === 0 ? measure() : null;
      if (!now) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = { x: e.clientX, y: e.clientY, before: place, at: now.from, moving: false, ...now };
    },
    onPointerMove(e: PointerEvent<HTMLElement>) {
      const d = drag.current;
      if (!d) return;
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      if (!d.moving && Math.hypot(dx, dy) < DRAG_START_PX) return;
      d.at = keepInCanvas({ right: d.from.right - dx, top: d.from.top + dy }, d.size, d.canvas);
      if (!d.moving) {
        d.moving = dragged.current = true;
        setPlace(d.at);
        setMoving(true);
      }
      write(ref.current, d.at);
      ref.current?.toggleAttribute("data-near-home", isNearHome(d.at, d.canvas));
    },
    onPointerUp() {
      const d = drag.current;
      drag.current = null;
      setMoving(false);
      if (d?.moving) settle(isNearHome(d.at, d.canvas) ? null : d.at);
    },
    onPointerCancel: cancel,
    onClick() {
      // The click that ends a drag is not a click.
      if (!dragged.current && place) settle(null);
      dragged.current = false;
    },
    onKeyDown(e: KeyboardEvent<HTMLElement>) {
      // Enter and Space reach onClick; a drag before them must not stop it.
      // Escape in a drag leaves the mark, for the click that still follows.
      if (e.key === "Enter" || e.key === " ") dragged.current = false;
      const step = KEY_STEPS[e.key];
      const now = step && !drag.current ? measure() : null;
      if (!now) return;
      e.preventDefault();
      e.stopPropagation();
      const at = keepInCanvas(now.from, now.size, now.canvas);
      const next = keepInCanvas({ right: at.right + step.right, top: at.top + step.top }, now.size, now.canvas);
      settle(next.right || next.top ? next : null);
    },
  };

  return { place, moving, handle };
}

const KEY_STEPS: Record<string, DetailPlace> = {
  ArrowLeft: { right: KEY_STEP_PX, top: 0 },
  ArrowRight: { right: -KEY_STEP_PX, top: 0 },
  ArrowUp: { right: 0, top: -KEY_STEP_PX },
  ArrowDown: { right: 0, top: KEY_STEP_PX },
};

function write(el: HTMLElement | null, p: DetailPlace) {
  el?.style.setProperty("--at-right", `${p.right}px`);
  el?.style.setProperty("--at-top", `${p.top}px`);
}
