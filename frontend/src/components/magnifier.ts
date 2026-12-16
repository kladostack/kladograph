import type { Core } from "cytoscape";

import type { BoardLayer } from "../providers/aws/boardLayer";

// The magnifier: a round lens that follows the pointer over a map canvas and
// shows what is under it larger. It is only a picture: it takes no pointer
// event, so the normal cursor sits at its centre and hover, clicks and the
// wheel reach the map as always. The lens centre is the model point under the
// pointer, so what the cursor shows in the lens is what it hovers and clicks.
// It repaints on every Cytoscape render and every board layer frame, so
// hover lighting and selection show in it live.
//
// A lens frame paints the board layer's scene and its object names as
// vectors at the lens zoom, so text stays sharp; Cytoscape's own canvases
// (bodies, icons) are scaled up as bitmaps between the two.

export const LENS_D = 300; // lens diameter, CSS pixels
export const LENS_MAG = 1.25; // how much larger the lens shows the map

export interface LensView {
  zoom: number;
  pan: { x: number; y: number };
}

// The viewport the lens draws: the map at `mag` times the zoom, with the model
// point under the pointer (`px`, `py`, canvas pixels) at the lens centre.
export function lensView(
  px: number,
  py: number,
  zoom: number,
  pan: { x: number; y: number },
  mag: number = LENS_MAG,
  d: number = LENS_D,
): LensView {
  const mx = (px - pan.x) / zoom;
  const my = (py - pan.y) / zoom;
  const z = zoom * mag;
  return { zoom: z, pan: { x: d / 2 - mx * z, y: d / 2 - my * z } };
}

export class Magnifier {
  private readonly lens: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  // Pointer in the Cytoscape container's pixels; null while it is off the canvas.
  private point: { x: number; y: number } | null = null;
  // Read in the pointer handler, where layout is already up to date: a read
  // in the frame would force the browser to lay the page out again.
  private offset = { x: 0, y: 0 };
  private sources: { c: HTMLCanvasElement; k: number }[] = [];
  private background = "#ffffff";
  private styleReadAt = 0;
  private raf = 0;
  private readonly onRender = () => this.request();

  constructor(
    private readonly host: HTMLElement,
    private readonly cy: Core,
    private readonly layer: () => BoardLayer | null,
  ) {
    this.lens = document.createElement("canvas");
    this.lens.className = "lens";
    this.lens.hidden = true;
    host.append(this.lens);
    this.ctx = this.lens.getContext("2d")!;
    host.addEventListener("pointermove", this.onMove, { passive: true });
    host.addEventListener("pointerleave", this.onLeave);
    cy.on("render", this.onRender);
    layer()?.setAfterDraw(this.onRender);
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
    this.host.removeEventListener("pointermove", this.onMove);
    this.host.removeEventListener("pointerleave", this.onLeave);
    this.cy.off("render", this.onRender);
    this.layer()?.setAfterDraw(null);
    this.lens.remove();
  }

  private readonly onMove = (e: PointerEvent) => {
    const container = this.cy.container();
    if (!container) return;
    const r = container.getBoundingClientRect();
    const h = this.host.getBoundingClientRect();
    this.point = { x: e.clientX - r.left, y: e.clientY - r.top };
    this.offset = { x: r.left - h.left, y: r.top - h.top };
    // Cytoscape's layers, bottom to top: the canvases in its container, last
    // first (node, drag, selection box). Their pixel ratio rarely changes.
    const now = performance.now();
    if (now - this.styleReadAt > 500) {
      this.styleReadAt = now;
      this.sources = [...container.querySelectorAll("canvas")]
        .reverse()
        .filter((c) => c.width > 0 && c.clientWidth > 0)
        .map((c) => ({ c, k: c.width / c.clientWidth }));
      this.background = getComputedStyle(this.host).backgroundColor || "#ffffff";
    }
    this.request();
  };

  private readonly onLeave = () => {
    this.point = null;
    this.lens.hidden = true;
  };

  private request(): void {
    if (this.raf || !this.point) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.paint();
    });
  }

  private paint(): void {
    const p = this.point;
    if (!p) return;
    const dpr = window.devicePixelRatio || 1;
    const d = LENS_D;
    const px = Math.round(d * dpr);
    // A new canvas is 300 x 150: set both sides, and the CSS size, once.
    if (this.lens.width !== px || this.lens.height !== px || this.lens.style.height !== `${d}px`) {
      this.lens.width = px;
      this.lens.height = px;
      this.lens.style.width = `${d}px`;
      this.lens.style.height = `${d}px`;
    }
    // Place the lens centred on the pointer, in the host's coordinates.
    this.lens.style.transform = `translate(${this.offset.x + p.x - d / 2}px, ${this.offset.y + p.y - d / 2}px)`;
    this.lens.hidden = false;

    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, px, px);
    ctx.save();
    ctx.beginPath();
    ctx.arc(px / 2, px / 2, px / 2, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = this.background;
    ctx.fillRect(0, 0, px, px);

    const view = lensView(p.x, p.y, this.cy.zoom(), this.cy.pan());
    const layer = this.layer();
    const size = { w: d, h: d };
    layer?.paintScene(ctx, view.zoom, view.pan, size);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingQuality = "high";
    const src = d / LENS_MAG;
    for (const { c, k } of this.sources) {
      ctx.drawImage(c, (p.x - src / 2) * k, (p.y - src / 2) * k, src * k, src * k, 0, 0, px, px);
    }
    layer?.paintText(ctx, view.zoom, view.pan, size);
    ctx.restore();
  }
}
