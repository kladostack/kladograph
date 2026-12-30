// Cytoscape tests what is under the pointer, and the map relights a whole path,
// on every mouse move. This holds the moves back while the pointer only passes
// over the map, and delivers the last one as soon as it slows down or rests.

export const REST_MS = 60;
// Faster than this, in px per ms, the pointer is on its way somewhere else.
export const PASSING_SPEED = 0.25;
// A first move after a rest longer than this is a jump.
export const JUMP_PX = 24;

export interface PointerSample {
  x: number;
  y: number;
  at: number;
  speed: number;
}

// The next sample, with a speed that evens out single uneven moves.
export function nextSample(prev: PointerSample | null, x: number, y: number, at: number): PointerSample {
  if (!prev) return { x, y, at, speed: 0 };
  const far = Math.hypot(x - prev.x, y - prev.y);
  const gap = at - prev.at;
  if (gap > REST_MS) return { x, y, at, speed: far > JUMP_PX ? Infinity : 0 };
  const now = far / Math.max(gap, 1);
  return { x, y, at, speed: Number.isFinite(prev.speed) ? (prev.speed + now) / 2 : now };
}

export const isPassing = (s: PointerSample): boolean => s.speed > PASSING_SPEED;

export function attachPointerRest(host: HTMLElement): () => void {
  let last: PointerSample | null = null;
  let held: MouseEvent | null = null;
  let timer = 0;

  const drop = () => {
    window.clearTimeout(timer);
    held = null;
  };
  const deliver = () => {
    const e = held;
    drop();
    if (!e) return;
    const target = e.target instanceof Element && e.target.isConnected ? e.target : host;
    target.dispatchEvent(new MouseEvent("mousemove", e));
  };
  const onMove = (e: MouseEvent) => {
    // Only a real pointer passes. A move sent by a script, as above, is meant.
    if (!e.isTrusted) return;
    // Off the map the held move is out of date, and a drag needs every move.
    if (e.buttons !== 0 || !(e.target instanceof Node) || !host.contains(e.target)) {
      drop();
      last = null;
      return;
    }
    last = nextSample(last, e.clientX, e.clientY, e.timeStamp);
    // Onto a button over the map: the map hears where the pointer left it, or
    // the object it came from would stay lit.
    if (held && held.target !== e.target) deliver();
    drop();
    if (!isPassing(last)) return;
    e.stopPropagation();
    held = e;
    timer = window.setTimeout(deliver, REST_MS);
  };

  // On the window, before Cytoscape's own listener there.
  window.addEventListener("mousemove", onMove, true);
  // A press or a wheel turn acts on what is under the pointer now.
  host.addEventListener("mousedown", deliver, true);
  host.addEventListener("wheel", deliver, { capture: true, passive: true });
  host.addEventListener("mouseleave", drop);
  return () => {
    drop();
    window.removeEventListener("mousemove", onMove, true);
    host.removeEventListener("mousedown", deliver, true);
    host.removeEventListener("wheel", deliver, true);
    host.removeEventListener("mouseleave", drop);
  };
}
