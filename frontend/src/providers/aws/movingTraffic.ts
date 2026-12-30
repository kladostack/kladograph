// Traffic that moves for as long as a path is lit: the route table arrows and
// the Direct Connect pulse. Drawing it step by step makes the browser rebuild
// the whole page for every step. So each straight stretch of a path is a small
// window here, with a picture drawn once behind it, and the browser itself
// slides the picture. No script runs while it moves.

import type { Pt } from "./dxTable";

// One straight stretch, and how far along its path it begins.
export interface Stretch {
  a: Pt;
  b: Pt;
  start: number;
  length: number;
}

export interface TrafficPath {
  points: readonly Pt[];
  start: number;
}

const TOUCH = 0.5;

function onSpan(p: Pt, a: Pt, b: Pt): boolean {
  const level = Math.abs(a[1] - b[1]) < TOUCH;
  const [along, across] = level ? [0, 1] : [1, 0];
  const lo = Math.min(a[along], b[along]) + TOUCH;
  const hi = Math.max(a[along], b[along]) - TOUCH;
  return Math.abs(p[across] - a[across]) < TOUCH && p[along] > lo && p[along] < hi;
}

// The stretches of every path, cut where paths meet or part, so wire they
// share is one stretch and is drawn once.
export function stretches(paths: readonly TrafficPath[]): Stretch[] {
  const corners = paths.flatMap((p) => p.points);
  const out = new Map<string, Stretch>();
  for (const path of paths) {
    let at = path.start;
    for (let i = 1; i < path.points.length; i++) {
      const from = path.points[i - 1];
      const to = path.points[i];
      const far = (p: Pt) => Math.hypot(p[0] - from[0], p[1] - from[1]);
      const cuts = [from, ...corners.filter((c) => onSpan(c, from, to)).sort((x, y) => far(x) - far(y)), to];
      for (let j = 1; j < cuts.length; j++) {
        const [a, b] = [cuts[j - 1], cuts[j]];
        const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (length < TOUCH) continue;
        const s = { a, b, start: at + far(a), length };
        const key = [...a, ...b, s.start].map(Math.round).join();
        if (!out.has(key)) out.set(key, s);
      }
      at += far(to);
    }
  }
  return [...out.values()];
}

// A picture that slides through its stretches. Sizes are in model units.
export interface Comet {
  // From the ball's centre back to the end of the tail, and to the edge of its glow.
  tail: number;
  reach: number;
  paint: (ctx: CanvasRenderingContext2D) => void;
  total: number;
  runMs: number;
  everyMs: number;
  began: number;
  // Where it stands under reduced motion, in parts of its run.
  still: number;
}
export interface Arrows {
  period: number;
  half: number;
  paint: (ctx: CanvasRenderingContext2D) => void;
  msPerUnit: number;
}

// Drawn a little finer than the screen shows it, never coarser.
function picture(w: number, h: number, scale: number, paint: (ctx: CanvasRenderingContext2D) => void): string {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(w * scale));
  canvas.height = Math.max(1, Math.ceil(h * scale));
  const ctx = canvas.getContext("2d")!;
  ctx.scale(canvas.width / w, canvas.height / h);
  ctx.translate(0, h / 2);
  paint(ctx);
  return `url(${canvas.toDataURL()})`;
}

const STEP_MS = 1000 / 30;

export class MovingTraffic {
  readonly host = document.createElement("div");
  private sig = "";
  private zoom = 1;
  private sharpen = 0;
  private running: Animation[] = [];
  private build: ((zoom: number) => void) | null = null;

  constructor() {
    this.host.className = "board-layer board-traffic";
  }

  destroy(): void {
    window.clearTimeout(this.sharpen);
    this.empty();
    this.host.remove();
  }

  // `sig` names what is shown. The same one keeps what is already moving.
  show(sig: string, build: (zoom: number) => void, zoom: number): void {
    this.build = build;
    if (this.sig === sig) return;
    this.sig = sig;
    this.rebuild(zoom);
  }

  clear(): void {
    if (!this.sig) return;
    this.sig = "";
    this.build = null;
    window.clearTimeout(this.sharpen);
    this.empty();
  }

  // Follows the map. A zoom scales what is there, and draws it sharp again
  // once it stops.
  place(zoom: number, pan: { x: number; y: number }): void {
    if (!this.sig) return;
    this.host.style.transform = `translate(${pan.x}px, ${pan.y}px) scale(${zoom / this.zoom})`;
    if (zoom === this.zoom) return;
    window.clearTimeout(this.sharpen);
    this.sharpen = window.setTimeout(() => {
      this.rebuild(zoom);
      this.place(zoom, pan);
    }, 200);
  }

  // A running animation keeps the page awake even after its element is gone.
  private empty(): void {
    for (const a of this.running) a.cancel();
    this.running = [];
    this.host.replaceChildren();
  }

  private rebuild(zoom: number): void {
    this.zoom = zoom;
    this.empty();
    this.build?.(zoom);
  }

  // The window on one stretch, turned so that its path runs to the right.
  private window(s: Stretch, height: number, zoom: number): HTMLElement {
    const el = document.createElement("div");
    const angle = Math.atan2(s.b[1] - s.a[1], s.b[0] - s.a[0]);
    el.style.width = `${s.length * zoom}px`;
    el.style.height = `${height * zoom}px`;
    el.style.transform = `translate(${s.a[0] * zoom}px, ${(s.a[1] - height / 2) * zoom}px) rotate(${angle}rad)`;
    el.style.transformOrigin = `0 ${(height / 2) * zoom}px`;
    this.host.append(el);
    return el;
  }

  comet(list: readonly Stretch[], c: Comet, zoom: number, dpr: number, still: boolean): void {
    const w = c.tail + c.reach;
    const h = 2 * c.reach;
    const image = picture(w, h, zoom * dpr, (ctx) => {
      ctx.translate(c.tail, 0);
      c.paint(ctx);
    });
    const speed = c.total / c.runMs;
    for (const s of list) {
      const el = document.createElement("i");
      el.style.width = `${w * zoom}px`;
      el.style.height = `${h * zoom}px`;
      el.style.background = `${image} 0 0 / 100% 100%`;
      // The ball's centre, along this stretch, just out of view on either side.
      const [from, to] = [-c.reach, s.length + c.tail];
      const x = (at: number) => `translateX(${(at - c.tail) * zoom}px)`;
      if (still) {
        const at = c.still * c.total - s.start;
        if (at < from || at > to) continue;
        el.style.transform = x(at);
      } else {
        const when = (at: number) => Math.min(1, Math.max(0, (s.start + at) / speed / c.everyMs));
        const [t0, t1] = [when(from), when(to)];
        // Clamped at either end, it is where its time says it is.
        const pos = (t: number) => t * c.everyMs * speed - s.start;
        const steps = Math.max(1, Math.round(((t1 - t0) * c.everyMs) / STEP_MS));
        const ani = el.animate(
          [
            { transform: x(from), offset: 0 },
            { transform: x(Math.max(from, pos(t0))), offset: t0, easing: `steps(${steps})` },
            { transform: x(Math.min(to, pos(t1))), offset: t1 },
            { transform: x(to), offset: 1 },
          ],
          { duration: c.everyMs, iterations: Infinity, fill: "backwards" },
        );
        ani.startTime = c.began;
        this.running.push(ani);
      }
      this.window(s, h, zoom).append(el);
    }
  }

  arrows(list: readonly Stretch[], a: Arrows, zoom: number, dpr: number, still: boolean): void {
    const h = 2 * a.half;
    const image = picture(a.period, h, zoom * dpr, a.paint);
    const ms = a.period * a.msPerUnit;
    for (const s of list) {
      const el = document.createElement("i");
      el.style.left = `${-a.period * zoom}px`;
      el.style.width = `${(s.length + a.period) * zoom}px`;
      el.style.height = `${h * zoom}px`;
      el.style.background = `${image} ${-(s.start % a.period) * zoom}px 0 / ${a.period * zoom}px 100% repeat-x`;
      this.window(s, h, zoom).append(el);
      if (still) continue;
      const ani = el.animate([{ transform: "none" }, { transform: `translateX(${a.period * zoom}px)` }], {
        duration: ms,
        iterations: Infinity,
        easing: `steps(${Math.max(1, Math.round(ms / STEP_MS))})`,
      });
      ani.startTime = 0;
      this.running.push(ani);
    }
  }
}
