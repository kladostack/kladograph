import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

// `east` grows the panel as the pointer moves right (left panel's inner edge).
// `west` grows it as the pointer moves left (right panel's inner edge).
export function usePanelDrag(
  initial: number,
  min: number,
  max: number,
  grow: "east" | "west",
) {
  const [width, setWidth] = useState(initial);
  const drag = useRef<{ x: number; w: number } | null>(null);

  useEffect(() => {
    return () => {
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
  }, []);

  function onPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, w: width };
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
  }

  function onPointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d) return;
    const delta = grow === "east" ? e.clientX - d.x : d.x - e.clientX;
    const next = Math.min(max, Math.max(min, Math.round(d.w + delta)));
    setWidth(next);
  }

  function end(e: ReactPointerEvent<HTMLDivElement>) {
    if (!drag.current) return;
    drag.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
  }

  return { width, onPointerDown, onPointerMove, onPointerUp: end, onPointerCancel: end };
}
