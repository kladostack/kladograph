import type { Core } from "cytoscape";

import type { BoardPalette } from "./boardPalette";
import type { BoardScene, SceneItem } from "./boardScene";
import { NETWORK_ACL_ICON, SECURITY_ICON_STROKE, SECURITY_ICON_VIEW, type IconStroke } from "./securityIcons";

// The security objects right of the open VPC's container. The layout gives
// each kind its slot; the selection decides which ones show (the rule table).
// They have a canvas of their own above Cytoscape, so a turning or growing
// icon never redraws the board.

export type SecurityKind = "acl";
export const SECURITY_SLOT_CLASS = "security-slot";

// The objects a selected object inside the open VPC shows, by its label.
export const DetailViewSecurityObjectRule: Record<string, readonly SecurityKind[]> = {
  Subnet: ["acl"],
};

// What is on show: for one selected object, and the subnets the hovered
// object lights as protected.
export interface SecurityFocus {
  kind: SecurityKind;
  // The selected object, and the open VPC it is in.
  ownerId: string;
  vpcId: string;
  protectedIds: readonly string[];
}

const ICON: Record<SecurityKind, readonly IconStroke[]> = { acl: NETWORK_ACL_ICON };

// A new selection turns the icon once around its vertical axis.
const TURN_MS = 800;
const TURN_EASE = [0.45, 0, 0.25, 1] as const;
// Distance of the eye, screen pixels, as CSS `perspective`.
const TURN_EYE = 260;
const TURN_STRIPS = 60;
// Hover: the icon grows inside its hit box.
export const SECURITY_GROW = 1.22;
const GROW_MS = 160;
// The corner of a subnet's box, which its protected sheath follows.
const SUBNET_R = 5;

const still = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const easeOut = (t: number) => 1 - (1 - t) ** 3;

// A CSS cubic-bezier's y at x = t, by bisection.
export function bezier(t: number, [x1, y1, x2, y2]: readonly [number, number, number, number]): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const at = (a: number, b: number, s: number) => 3 * a * s * (1 - s) ** 2 + 3 * b * s ** 2 * (1 - s) + s ** 3;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2;
    if (at(x1, x2, mid) < t) lo = mid;
    else hi = mid;
  }
  return at(y1, y2, (lo + hi) / 2);
}

export class SecurityObjects {
  readonly canvas = document.createElement("canvas");
  private readonly ctx = this.canvas.getContext("2d")!;
  // The icon as a bitmap, sliced into strips while it turns.
  private readonly art = document.createElement("canvas");
  private raf = 0;
  private shown: SecurityFocus | null = null;
  private turnFrom = 0;
  private grown = 0;
  private growFrom = { at: 0, value: 0 };
  private hot = false;
  private painted = false;

  constructor(
    private readonly cy: Core,
    private readonly scene: BoardScene,
    private readonly palette: () => BoardPalette,
    // An open or close is moving the board: nothing shows until it has landed.
    private readonly moving: () => boolean,
    // The magnifier repaints its lens after every frame here.
    private readonly afterDraw: () => void,
  ) {
    this.canvas.className = "board-layer board-text";
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
    this.canvas.remove();
  }

  // Draws one frame, and keeps going on its own only while something moves.
  draw(): void {
    const dpr = window.devicePixelRatio || 1;
    if (this.painted) {
      this.ctx.setTransform(1, 0, 0, 1, 0, 0);
      this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      this.painted = false;
    }
    const focus = this.moving() ? null : this.scene.securityFocus();
    if (focus !== this.shown) {
      this.shown = focus;
      this.turnFrom = performance.now();
      this.grown = 0;
      this.hot = false;
      this.growFrom = { at: 0, value: 0 };
    }
    if (!focus) return;
    const busy = this.paint(this.ctx, this.cy.zoom(), this.cy.pan(), dpr, performance.now());
    this.painted = true;
    if (!busy || this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.draw();
      this.afterDraw();
    });
  }

  // The same picture for the magnifier, at its zoom.
  paintLens(ctx: CanvasRenderingContext2D, zoom: number, pan: { x: number; y: number }, dpr: number): void {
    if (this.shown) this.paint(ctx, zoom, pan, dpr, performance.now());
  }

  // Returns true while a turn or a growth is running.
  private paint(ctx: CanvasRenderingContext2D, zoom: number, pan: { x: number; y: number }, dpr: number, now: number): boolean {
    const focus = this.shown;
    const slot = focus && this.scene.securitySlot(focus.kind, focus.vpcId);
    if (!focus || !slot) return false;
    const hot = this.scene.securityHover() === focus.kind;
    const calm = still();
    if (hot !== this.hot) {
      this.hot = hot;
      this.growFrom = { at: now, value: this.grown };
    }
    const g = calm ? 1 : Math.min(1, (now - this.growFrom.at) / GROW_MS);
    const target = hot ? 1 : 0;
    this.grown = this.growFrom.value + (target - this.growFrom.value) * easeOut(g);
    const turn = calm ? 1 : Math.min(1, (now - this.turnFrom) / TURN_MS);

    ctx.setTransform(zoom * dpr, 0, 0, zoom * dpr, pan.x * dpr, pan.y * dpr);
    if (hot) this.sheaths(ctx, focus.protectedIds, dpr);
    const size = slot.w * (1 + (SECURITY_GROW - 1) * this.grown);
    if (turn >= 1) this.icon(ctx, focus.kind, slot.x - size / 2, slot.y - size / 2, size);
    else this.turned(ctx, focus.kind, slot, size, zoom, dpr, bezier(turn, TURN_EASE) * 2 * Math.PI);
    return turn < 1 || g < 1;
  }

  // Every subnet with the hovered ACL, in the protected route's sheath and
  // glow. Drawn outside the boxes only, so a subnet keeps its own colour.
  private sheaths(ctx: CanvasRenderingContext2D, ids: readonly string[], dpr: number): void {
    const p = this.palette();
    const pad = p.protectSheathPad;
    const band = new Path2D();
    const outside = new Path2D();
    const e = this.cy.extent();
    outside.rect(e.x1, e.y1, e.w, e.h);
    for (const id of ids) {
      const n = this.cy.getElementById(id);
      if (n.empty() || !n.visible()) continue;
      const w = n.outerWidth();
      const h = n.outerHeight();
      const x = n.position("x") - w / 2;
      const y = n.position("y") - h / 2;
      band.roundRect(x - pad, y - pad, w + 2 * pad, h + 2 * pad, SUBNET_R + pad);
      outside.roundRect(x, y, w, h, SUBNET_R);
    }
    ctx.save();
    ctx.clip(outside, "evenodd");
    ctx.shadowColor = p.protectGlow;
    ctx.shadowBlur = p.protectGlowBlur * dpr;
    ctx.fillStyle = p.protectSheath;
    ctx.fill(band);
    ctx.restore();
  }

  private icon(ctx: CanvasRenderingContext2D, kind: SecurityKind, x: number, y: number, size: number): void {
    const p = this.palette();
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size / SECURITY_ICON_VIEW, size / SECURITY_ICON_VIEW);
    ctx.lineWidth = SECURITY_ICON_STROKE;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const s of ICON[kind]) {
      ctx.strokeStyle = p[s.color];
      ctx.stroke(new Path2D(s.d));
    }
    ctx.restore();
  }

  // The icon turned by `angle` and seen from TURN_EYE away: upright strips,
  // each at its own depth, the far edge first.
  private turned(ctx: CanvasRenderingContext2D, kind: SecurityKind, slot: SceneItem, size: number, zoom: number, dpr: number, angle: number): void {
    const px = Math.max(1, Math.ceil(size * zoom * dpr));
    this.art.width = px;
    this.art.height = px;
    this.icon(this.art.getContext("2d")!, kind, 0, 0, px);
    const eye = TURN_EYE / zoom;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const project = (u: number) => {
      const scale = eye / (eye + u * sin);
      return { x: slot.x + u * cos * scale, scale };
    };
    const step = size / TURN_STRIPS;
    for (let i = 0; i < TURN_STRIPS; i++) {
      const k = sin > 0 ? TURN_STRIPS - 1 - i : i;
      const u = -size / 2 + k * step;
      const a = project(u);
      const b = project(u + step);
      const h = (size * (a.scale + b.scale)) / 2;
      const w = Math.abs(b.x - a.x);
      const left = Math.min(a.x, b.x);
      // Seen from behind, the strip itself is mirrored.
      ctx.save();
      ctx.translate(cos < 0 ? left + w : left, slot.y - h / 2);
      if (cos < 0) ctx.scale(-1, 1);
      ctx.drawImage(this.art, (k * px) / TURN_STRIPS, 0, px / TURN_STRIPS, px, 0, 0, w + 0.35 / zoom, h);
      ctx.restore();
    }
  }
}
