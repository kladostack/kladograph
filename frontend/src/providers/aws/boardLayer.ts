import { restWhenIdle } from "./idleRender";
import type { Core, NodeCollection } from "cytoscape";

import { ROUTE_W } from "./layout";
import { pairKey } from "./litEngine";
import { flowDashes, FLOW_CLASS, GROUP_ACCOUNT_CLASS, GROUP_REGION_CLASS, ROUTE_LIT_CLASS, TIER_BAND_CLASS } from "./accountBoard";
import { DX_BOX_CLASS, DX_LIT_CLASS, planPulse, PULSE_DELAY_MS, PULSE_EVERY_MS, PULSE_RUN_MS, type DxLit, type Pt } from "./dxTable";
import { LIGHT_BOARD, type BoardPalette } from "./boardPalette";
import { DRAWN_ICONS } from "./icons";
import { DX_TITLE, DXGW_TITLE, VPC_ONLY_TIER_TITLE } from "./litRules";
import type { BoardScene, SceneItem } from "./boardScene";
import { pairWires, slidePath, type Arrangement } from "./boardSlide";
import { MovingTraffic, stretches, type Arrows, type Comet } from "./movingTraffic";
import { SecurityObjects } from "./securityObjects";

// Draws the overview board scene on a canvas under Cytoscape. A scene-only
// change is drawn on the layer's own frame; whenever Cytoscape renders (pan,
// zoom, a row changed) the layer draws in that same render, so the decoration
// and the rows above it always land in the same frame.
//
// A Cytoscape render walks every element in the graph, thousands of hidden ones
// included, so an open / close never asks it for a frame: the rows that move
// are drawn here as ghosts while the real rows wait off-canvas, and the real
// rows come back in one render at the end.
//
// Draw order is the old decoration z-order: cards, regions, titles, pills,
// toggles, idle wires, lit routes, then ghost rows. Real rows
// are Cytoscape nodes on top of all of it.
//
// During an open / close the cards that move are drawn on a second canvas
// above the first, and the host takes `board-blur`: CSS blurs the first canvas
// and Cytoscape (which then holds only rows that stay put) until the motion
// ends. The blur is composited, so it costs no work per frame here.

import { BOARD_FONT as FONT, ROW_FONT, VPC_TILE_PAD } from "../../style";
import { circuitCount, LAYER_TEXT_CANDIDATES, layerTextLabel, layerTextRule, type TextNode } from "./layerText";
const PIN_SRC = "/icons/region-pin.svg";
// Icon before a tier title. A file that is not installed draws no icon.
const TIER_ICON_SIZE = 36;
const TIER_ICON_GAP = 8;
// The icon before each tier title, by title.
const TIER_ICONS: Record<string, string> = {
  "Customer Gateways": "/icons/tier/cgw.svg",
  "VPN Gateways": "/icons/tier/vgw.svg",
  [DXGW_TITLE]: "/icons/tier/dx.svg",
  [DX_TITLE]: "/icons/tier/dx.svg",
  "Master Transit Gateways": DRAWN_ICONS.TransitGateway,
  "Shared Transit Gateways": DRAWN_ICONS.TransitGateway,
  [VPC_ONLY_TIER_TITLE]: DRAWN_ICONS.Vpc,
  "Load Balancers": DRAWN_ICONS.LoadBalancer,
  "API Gateways": DRAWN_ICONS.ApiGateway,
  "WAF Regional": DRAWN_ICONS.WafWebAcl,
  CloudFront: DRAWN_ICONS.CloudFront,
  "WAF Global": DRAWN_ICONS.WafWebAcl,
};

// Open / close motion. Geometry eases out; what is new fades in at the end,
// what is gone fades out at the start.
export const TWEEN_MS = 320;
// An overview core card opening or closing, and Fit to Screen with one open:
// slow enough to follow a card to its new place.
export const SLIDE_MS = 1500;
// A slide's clock starts with Cytoscape's first render, or after this long.
const SLIDE_WAIT_MS = 100;
const FADE_OUT_END = 0.3;
const FADE_IN_START = 0.6;
const WIRE_FADE_OUT_END = 0.25;
const WIRE_FADE_IN_START = 0.7;
// Host class for the length of an open / close.
const BLUR_CLASS = "board-blur";

type Box = { x: number; y: number; w: number; h: number; open: number };

// How a board row looks, read from its classes when the tween starts.
export interface RowLook {
  fill: string;
  stroke: string;
  width: number;
  text: string;
  label: string;
}

// How a detailed-view node looks, read from its computed style when the
// tween starts: an icon on a tile (`icon`) or a container outline (`box`).
export interface NodeLook {
  shape: "icon" | "box";
  fill: string;
  fillAlpha: number;
  stroke: string;
  strokeW: number;
  dashed: boolean;
  image: string | null;
  // The icon's share of the node's box.
  imageScale: number;
  label: string;
  labelColor: string;
  font: string;
  // Under the node, or centred on it.
  labelBelow: boolean;
  labelDy: number;
}

// A row drawn by the layer during a tween: it slides (`move`), fades in at
// its place (`in`), or fades out at its old place (`out`). A ghost with
// `node` is a detailed-view node and is drawn from that look, not as a row.
export interface Ghost {
  kind: "move" | "in" | "out";
  from: { x: number; y: number };
  to: { x: number; y: number };
  w: number;
  h: number;
  look: RowLook;
  node?: NodeLook;
  // The row's own name moves with it, drawn the way it is at rest.
  textOf?: string;
}

export interface View {
  zoom: number;
  pan: { x: number; y: number };
}

// One VPC tile on a turning VPCBelt: drawn from its look at every x the
// belt gives it for the eased progress (its wrap copies included).
export interface BeltTile {
  look: NodeLook;
  w: number;
  h: number;
  y: number;
  xs: (eased: number) => number[];
}

interface Belt {
  tiles: BeltTile[];
  clip: { x1: number; y1: number; x2: number; y2: number };
  // Where the chosen VPC lands: a lit outline that stays still.
  target: { x: number; y: number; w: number; h: number } | null;
  // Finished: the last frame stays until Cytoscape draws the real row.
  holding: boolean;
  release: number;
  start: number;
  duration: number;
  ease: (t: number) => number;
  onDone: () => void;
  raf: number;
}

// A box drawn sharp on the front canvas while a tween runs.
export interface FocusBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Tween {
  start: number;
  from: Map<string, Box>;
  oldItems: SceneItem[];
  // True when Cytoscape renders every frame anyway (the view pans), so the
  // layer draws in its render rather than on its own.
  cyDriven: boolean;
  // Cards that open or close in this motion, and other boxes that change.
  // Everything else is blurred.
  movingCards: ReadonlySet<string>;
  focus: Box[];
  duration: number;
  // Items with no key paired with their old copy (same kind, x, width and
  // height): they slide from the old y with the board instead of fading out
  // and back in. `steadyOld` are those old copies, not drawn.
  steady: Map<SceneItem, Box>;
  steadyOld: Set<SceneItem>;
  // A slide: the layer moves the view, and wires go to their new places.
  slide: Slide | null;
  onFrame: (eased: number, raw: number) => void;
  onDone: () => void;
}

interface Slide {
  from: View;
  to: View;
  // Until Cytoscape has drawn the rows that stay.
  waiting: boolean;
  // Wires that are gone, and where they end.
  leave: Map<SceneItem, Box>;
  // The open cards where they end: what is in one is drawn in front.
  frontTo: Box[];
  // Lit Direct Connect paths before the change, by key.
  dxFrom: Map<string, DxLit>;
}

// Lit flows: line width, arrow pattern (dash, gap), arrow head size, and
// milliseconds per model unit of travel. They stand still under reduced motion.
const FLOW_W = 3;
const FLOW_DASH = [12, 6];
const FLOW_HEAD_L = 6;
const FLOW_HEAD_W = 4;
// An account view route lit: solid, in the lit orange.
const ROUTE_LIT_W = 3.5;
const FLOW_MS_PER_UNIT = 45;
// A lit Direct Connect path, per view: the orange line, its dashes when the
// path is worked out, and how much larger than the detailed view it is drawn.
// The overview is seen from further away.
const DX_LINE = {
  detail: { line: ROUTE_LIT_W, dash: [14, 8], scale: 1 },
  overview: { line: ROUTE_W, dash: [20, 10], scale: 1.6 },
} as const;
// The pulse's tail, in detailed view units.
const PULSE_TAIL = 110;
// Where the pulse stands under reduced motion, in parts of its run.
const PULSE_STILL = 0.6;
const STILL =
  typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-reduced-motion: reduce)")
    : ({ matches: true } as { matches: boolean });

// An empty canvas costs a full-screen layer on every frame, so it is left out.
function show(canvas: HTMLCanvasElement, on: boolean): void {
  const display = on ? "" : "none";
  if (canvas.style.display !== display) canvas.style.display = display;
}

export function easeOutCubic(t: number): number {
  return 1 - (1 - t) ** 3;
}

function easeInOutSine(t: number): number {
  return (1 - Math.cos(Math.PI * t)) / 2;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function mixHex(a: string, b: string, t: number): string {
  const pa = parseInt(a.slice(1), 16);
  const pb = parseInt(b.slice(1), 16);
  const ch = (shift: number) => Math.round(lerp((pa >> shift) & 255, (pb >> shift) & 255, t));
  return `rgb(${ch(16)},${ch(8)},${ch(0)})`;
}

function openOf(item: SceneItem): number {
  return item.data("open") === true ? 1 : 0;
}

function keyOf(item: SceneItem): string | null {
  const key = item.data("animKey");
  return typeof key === "string" ? key : null;
}

// What an unkeyed item is, apart from its height on the page, to pair it
// with its old copy across a change.
function steadySig(item: SceneItem): string {
  const r = (v: number) => Math.round(v * 2);
  return `${[...item.cls].sort().join(" ")}|${r(item.x)}|${r(item.w)}|${r(item.h)}|${String(item.data("label") ?? item.data("cgwLabel") ?? "")}`;
}

// Pairs unkeyed items with their old copies: within one signature, in order
// down the page, and only when both sides have the same count (otherwise
// the pairing would be a guess, and those fade as before).
function pairSteady(oldItems: readonly SceneItem[], newItems: readonly SceneItem[]): { steady: Map<SceneItem, Box>; steadyOld: Set<SceneItem> } {
  const group = (items: readonly SceneItem[]) => {
    const m = new Map<string, SceneItem[]>();
    for (const item of items) {
      if (keyOf(item)) continue;
      const sig = steadySig(item);
      const list = m.get(sig);
      if (list) list.push(item);
      else m.set(sig, [item]);
    }
    return m;
  };
  const before = group(oldItems);
  const after = group(newItems);
  const steady = new Map<SceneItem, Box>();
  const steadyOld = new Set<SceneItem>();
  for (const [sig, now] of after) {
    const was = before.get(sig);
    if (!was || was.length !== now.length) continue;
    const byY = (a: SceneItem, b: SceneItem) => a.y - b.y;
    was.sort(byY);
    now.sort(byY);
    now.forEach((item, i) => {
      const old = was[i];
      steady.set(item, { x: old.x, y: old.y, w: old.w, h: old.h, open: openOf(old) });
      steadyOld.add(old);
    });
  }
  return { steady, steadyOld };
}

// Classes that are wiring rather than a shape with a place of its own.
function isWire(item: SceneItem): boolean {
  return (
    item.cls.has("chip-trace") ||
    item.cls.has("chip-via") ||
    item.cls.has("chip-route") ||
    item.cls.has("chip-relation") ||
    item.cls.has(DX_LIT_CLASS) ||
    item.cls.has("cgw-expander") ||
    item.cls.has("cgw-expander-dot")
  );
}

export class BoardLayer {
  private readonly canvas: HTMLCanvasElement;
  private readonly backCtx: CanvasRenderingContext2D;
  // The cards an open / close moves, drawn sharp above the blurred board.
  private readonly front: HTMLCanvasElement;
  private readonly frontCtx: CanvasRenderingContext2D;
  private frontDirty = false;
  // Lit flows outside a tween: their own canvas, redrawn alone while they move.
  private readonly arrows = new MovingTraffic();
  private readonly comets = new MovingTraffic();
  // Object names, above Cytoscape (objectText).
  private readonly textCanvas: HTMLCanvasElement;
  private readonly textCtx: CanvasRenderingContext2D;
  // The security objects beside an open VPC: their own canvas, on top.
  private readonly security: SecurityObjects;
  // The nodes whose names objectText may draw. Elements come and go (the
  // account view's are added lazily), so the set is dropped on add / remove.
  private textNodes: NodeCollection | null = null;
  private readonly dropTextNodes = () => {
    this.textNodes = null;
  };
  private flowItems: SceneItem[] = [];
  // The lit Direct Connect stretches the pulse runs on, and when it began: a
  // new path starts its own pulse at once.
  private pulse: { sig: string; began: number; lits: DxLit[] } | null = null;
  private pulseWait = 0;
  // The canvas the painters draw on; draw() points it at back or front.
  private ctx: CanvasRenderingContext2D;
  private readonly pin = new Image();
  private readonly vpcIcon = new Image();
  private readonly tierIcons = new Map<string, HTMLImageElement>();
  private readonly widthCache = new Map<string, number>();
  // Icons of detailed-view ghosts, by URL.
  private readonly ghostIcons = new Map<string, HTMLImageElement>();
  private tween: Tween | null = null;
  private belt: Belt | null = null;
  private palette: BoardPalette = LIGHT_BOARD;
  private font = FONT;
  private ghosts: Ghost[] = [];
  // Ghosts stay until Cytoscape has drawn the real rows that replace them.
  private ghostRelease = 0;
  private raf = 0;
  private tweenRaf = 0;
  private dpr = 1;
  // The view Cytoscape's canvases were last drawn at.
  private drawn: View | null = null;
  private endInput: (() => void) | null = null;
  private readonly onRender = () => {
    this.drawn = { zoom: this.cy.zoom(), pan: { ...this.cy.pan() } };
    const slide = this.tween?.slide;
    if (this.tween && slide?.waiting) {
      slide.waiting = false;
      this.tween.start = performance.now();
    }
    // The real row is drawn in this frame: the held belt frame can go.
    if (this.belt?.holding) this.dropBelt();
    if (this.ghostRelease) {
      window.clearTimeout(this.ghostRelease);
      this.ghostRelease = 0;
      this.ghosts = [];
    }
    if (this.raf) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
    this.draw();
  };

  constructor(
    private readonly host: HTMLElement,
    private readonly cy: Core,
    private readonly scene: BoardScene,
  ) {
    this.canvas = document.createElement("canvas");
    this.canvas.className = "board-layer";
    // Dev builds only: lets a browser probe find cards, which are not DOM.
    if (import.meta.env.DEV) Object.defineProperty(this.canvas, "__scene", { value: scene });
    host.prepend(this.canvas);
    this.backCtx = this.canvas.getContext("2d")!;
    this.ctx = this.backCtx;
    this.canvas.after(this.arrows.host, this.comets.host);
    this.front = document.createElement("canvas");
    this.front.className = "board-layer board-front";
    this.comets.host.after(this.front);
    this.frontCtx = this.front.getContext("2d")!;
    // Above Cytoscape's canvases: appended after its container.
    this.textCanvas = document.createElement("canvas");
    this.textCanvas.className = "board-layer board-text";
    host.append(this.textCanvas);
    this.textCtx = this.textCanvas.getContext("2d")!;
    this.security = new SecurityObjects(
      cy,
      scene,
      () => this.palette,
      () => this.tween !== null || this.belt !== null,
      () => this.afterDraw?.(),
    );
    this.textCanvas.after(this.security.canvas);
    this.pin.onload = () => this.request();
    this.vpcIcon.onload = () => this.request();
    this.vpcIcon.src = DRAWN_ICONS.Vpc;
    this.pin.src = PIN_SRC;
    for (const name of new Set(Object.values(TIER_ICONS))) {
      const icon = new Image();
      icon.onload = () => this.request();
      icon.src = name;
      this.tierIcons.set(name, icon);
    }
    void document.fonts?.ready.then(() => {
      this.widthCache.clear();
      this.request();
    });
    scene.onChange(() => this.request());
    cy.on("render", this.onRender);
    cy.on("add remove", this.dropTextNodes);
    restWhenIdle(cy);
    this.resize();
  }

  destroy(): void {
    if (this.belt) {
      cancelAnimationFrame(this.belt.raf);
      window.clearTimeout(this.belt.release);
    }
    this.belt = null;
    cancelAnimationFrame(this.raf);
    cancelAnimationFrame(this.tweenRaf);
    window.clearTimeout(this.pulseWait);
    window.clearTimeout(this.ghostRelease);
    this.endInput?.();
    this.scene.onChange(null);
    this.cy.off("render", this.onRender);
    this.cy.off("add remove", this.dropTextNodes);
    this.host.classList.remove(BLUR_CLASS);
    this.canvas.remove();
    this.textCanvas.remove();
    this.security.destroy();
    this.front.remove();
    this.arrows.destroy();
    this.comets.destroy();
  }

  // A theme change: every colour comes from the palette, so one redraw.
  setPalette(palette: BoardPalette): void {
    this.palette = palette;
    this.request();
  }

  // The face the settings picked. Cached text widths belong to the old one.
  setFont(font: string): void {
    if (font === this.font) return;
    this.font = font;
    this.widthCache.clear();
    this.request();
  }

  // One layer frame. A running tween draws every frame anyway.
  request(): void {
    if (this.raf || this.tween) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.draw();
    });
  }

  resize(): void {
    this.dpr = window.devicePixelRatio || 1;
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    for (const c of [this.canvas, this.front, this.textCanvas, this.security.canvas]) {
      c.width = Math.max(1, Math.round(w * this.dpr));
      c.height = Math.max(1, Math.round(h * this.dpr));
      c.style.width = `${w}px`;
      c.style.height = `${h}px`;
    }
    this.request();
  }

  tweening(): boolean {
    return this.tween != null;
  }

  // Geometry of every keyed item, and the items themselves, before a change.
  snapshot(): { from: Map<string, Box>; items: SceneItem[]; folds: Arrangement["folds"] } {
    const from = new Map<string, Box>();
    const items = this.scene.all();
    const t = this.tween;
    for (const item of items) {
      const key = keyOf(item);
      if (key) from.set(key, t ? this.boxAt(item, this.progress()) : { x: item.x, y: item.y, w: item.w, h: item.h, open: openOf(item) });
    }
    return { from, items, folds: this.scene.folds() };
  }

  // Runs one open / close. `onFrame` moves what Cytoscape owns (the pan);
  // `onDone` puts the real rows back. Ghost rows stand in for them meanwhile.
  play(
    before: ReturnType<BoardLayer["snapshot"]>,
    ghosts: Ghost[],
    cyDriven: boolean,
    movingCards: ReadonlySet<string>,
    onFrame: (eased: number, raw: number) => void,
    onDone: () => void,
    focus: readonly FocusBox[] = [],
    duration = TWEEN_MS,
    blur = true,
    // The view moves from one to the other here. Cytoscape is already at `to`
    // and is not drawn again until the end.
    view: { from: View; to: View } | null = null,
  ): void {
    this.finish();
    window.clearTimeout(this.ghostRelease);
    this.ghostRelease = 0;
    this.ghosts = ghosts;
    const now = this.scene.all();
    const wires = view ? pairWires(before, { items: now, folds: this.scene.folds() }) : null;
    const { steady, steadyOld } = wires
      ? pairSteady(
          before.items.filter((i) => typeof i.data("wireKey") !== "string"),
          now.filter((i) => typeof i.data("wireKey") !== "string"),
        )
      : pairSteady(before.items, now);
    const still = (b: { x: number; y: number; w: number; h: number }): Box => ({ ...b, open: 0 });
    wires?.enter.forEach((box, item) => steady.set(item, still(box)));
    const dxFrom = new Map<string, DxLit>();
    if (view) for (const i of before.items) if (i.cls.has(DX_LIT_CLASS)) dxFrom.set(String(i.data("key")), i.data("lit") as DxLit);
    this.tween = {
      start: performance.now(),
      from: before.from,
      oldItems: before.items,
      cyDriven,
      movingCards,
      focus: focus.map((b) => ({ ...b, open: 0 })),
      duration,
      steady,
      steadyOld,
      slide: view && {
        ...view,
        waiting: true,
        leave: new Map([...wires!.leave].map(([item, box]) => [item, still(box)])),
        frontTo: now.filter((i) => i.cls.has("core-card") && movingCards.has(String(i.data("cardKey") ?? ""))).map(still),
        dxFrom,
      },
      onFrame,
      onDone,
    };
    if (blur) this.host.classList.add(BLUR_CLASS);
    if (view) this.endOnInput();
    const step = () => {
      const t = this.tween;
      if (!t) return;
      if (t.slide?.waiting && performance.now() - t.start > SLIDE_WAIT_MS) {
        t.slide.waiting = false;
        t.start = performance.now();
      }
      const raw = this.progress();
      t.onFrame(this.eased(raw), raw);
      if (raw >= 1) {
        this.end();
        return;
      }
      if (!t.cyDriven) this.draw();
      this.tweenRaf = requestAnimationFrame(step);
    };
    step();
  }

  // The reader's own click or wheel ends a slide at once: the board is where
  // it will be, so the next one lands on what is under the pointer.
  private endOnInput(): void {
    const surface = this.cy.container();
    const onTile = (e: Event) => !!(e.target as Element).closest?.(".canvas-prompts");
    const press = (e: Event) => {
      // A tile ends it on its click. Ending it here redraws the board between
      // the press and the release, and a short tap then misses the tile.
      if (onTile(e)) return;
      if (surface?.contains(e.target as Node)) e.stopPropagation();
      this.finish();
    };
    const stop = () => this.finish();
    const click = (e: Event) => {
      if (onTile(e)) this.finish();
    };
    const at = { capture: true, passive: true } as const;
    this.host.addEventListener("mousedown", press, at);
    this.host.addEventListener("touchstart", press, at);
    this.host.addEventListener("wheel", stop, at);
    this.host.addEventListener("click", click, at);
    this.endInput = () => {
      this.host.removeEventListener("mousedown", press, at);
      this.host.removeEventListener("touchstart", press, at);
      this.host.removeEventListener("wheel", stop, at);
      this.host.removeEventListener("click", click, at);
      this.endInput = null;
    };
  }

  // Cytoscape's canvases hold one picture, drawn at the end view. The browser
  // moves it with the rest of the board.
  private placeSurface(view: View): void {
    const surface = this.cy.container()?.querySelector("canvas")?.parentElement;
    if (!surface) return;
    const at = this.drawn;
    const k = at ? view.zoom / at.zoom : 1;
    const x = at ? view.pan.x - at.pan.x * k : 0;
    const y = at ? view.pan.y - at.pan.y * k : 0;
    surface.style.transformOrigin = "0 0";
    surface.style.transform = this.tween?.slide ? `translate(${x}px, ${y}px) scale(${k})` : "";
  }

  // Turns a VPCBelt: the tiles are drawn on the front canvas, clipped to
  // the row, while scene items marked `beltPart` wait. `onDone` puts the
  // real row back.
  playBelt(
    tiles: BeltTile[],
    clip: Belt["clip"],
    target: Belt["target"],
    duration: number,
    ease: (t: number) => number,
    onDone: () => void,
  ): void {
    this.finishBelt();
    this.dropBelt();
    const belt: Belt = { tiles, clip, target, holding: false, release: 0, start: performance.now(), duration, ease, onDone, raf: 0 };
    this.belt = belt;
    const step = () => {
      if (this.belt !== belt) return;
      this.draw();
      if (performance.now() - belt.start >= belt.duration) {
        this.finishBelt();
        return;
      }
      belt.raf = requestAnimationFrame(step);
    };
    step();
  }

  belting(): boolean {
    return this.belt != null && !this.belt.holding;
  }

  // Ends a turning belt at its end state. The real row comes back in
  // `onDone`; the last belt frame stays on screen until Cytoscape has
  // drawn it (or briefly, when it has nothing to draw), so there is never
  // a frame with the row empty.
  finishBelt(): void {
    const belt = this.belt;
    if (!belt || belt.holding) return;
    cancelAnimationFrame(belt.raf);
    belt.holding = true;
    belt.onDone();
    belt.release = window.setTimeout(() => this.dropBelt(), 150);
  }

  private dropBelt(): void {
    const belt = this.belt;
    if (!belt) return;
    if (!belt.holding) cancelAnimationFrame(belt.raf);
    window.clearTimeout(belt.release);
    this.belt = null;
    this.frontDirty = true;
    this.request();
  }

  private drawBelt(): void {
    const belt = this.belt;
    if (!belt) return;
    const c = this.frontCtx;
    const zoom = this.cy.zoom();
    const pan = this.cy.pan();
    const e = belt.holding ? 1 : belt.ease(clamp01((performance.now() - belt.start) / belt.duration));
    c.setTransform(zoom * this.dpr, 0, 0, zoom * this.dpr, pan.x * this.dpr, pan.y * this.dpr);
    c.save();
    c.beginPath();
    c.rect(belt.clip.x1, belt.clip.y1, belt.clip.x2 - belt.clip.x1, belt.clip.y2 - belt.clip.y1);
    c.clip();
    this.ctx = c;
    for (const tile of belt.tiles) {
      const g = { w: tile.w, h: tile.h } as Ghost;
      for (const x of tile.xs(e)) {
        if (x + tile.w / 2 < belt.clip.x1 || x - tile.w / 2 > belt.clip.x2) continue;
        this.nodeGhost(g, tile.look, { x, y: tile.y });
      }
    }
    // The landing place, outlined in the lit colour, still while the belt
    // turns under it.
    if (belt.target) {
      const t = belt.target;
      this.roundRect({ x: t.x, y: t.y, w: t.w + 8, h: t.h + 8, open: 0 }, 12);
      c.lineWidth = 3;
      c.strokeStyle = this.palette.lit;
      c.stroke();
    }
    c.restore();
    this.ctx = this.backCtx;
    this.frontDirty = true;
  }

  // Ends a running tween at its end state.
  finish(): void {
    if (!this.tween) return;
    cancelAnimationFrame(this.tweenRaf);
    this.tween.onFrame(1, 1);
    this.end();
  }

  private end(): void {
    const t = this.tween;
    if (!t) return;
    this.tween = null;
    this.endInput?.();
    if (t.slide) this.placeSurface(t.slide.to);
    this.host.classList.remove(BLUR_CLASS);
    // The real rows come back now; the ghosts go in the render that draws
    // them, or shortly after if Cytoscape has nothing to draw.
    if (this.ghosts.length > 0) {
      this.ghosts = this.ghosts.filter((g) => g.kind !== "out");
      this.ghostRelease = window.setTimeout(() => {
        this.ghostRelease = 0;
        this.ghosts = [];
        this.request();
      }, 120);
    }
    t.onDone();
    this.draw();
  }

  private progress(): number {
    const t = this.tween;
    if (t?.slide?.waiting) return 0;
    return t ? clamp01((performance.now() - t.start) / t.duration) : 1;
  }

  private eased(raw: number): number {
    return this.tween?.slide ? easeInOutSine(raw) : easeOutCubic(raw);
  }

  // The view being drawn: Cytoscape's, or a slide's own.
  private viewNow(): View {
    const slide = this.tween?.slide;
    if (!slide) return { zoom: this.cy.zoom(), pan: this.cy.pan() };
    const e = this.eased(this.progress());
    return {
      zoom: lerp(slide.from.zoom, slide.to.zoom, e),
      pan: { x: lerp(slide.from.pan.x, slide.to.pan.x, e), y: lerp(slide.from.pan.y, slide.to.pan.y, e) },
    };
  }

  private boxAt(item: SceneItem, raw: number): Box {
    const to: Box = { x: item.x, y: item.y, w: item.w, h: item.h, open: openOf(item) };
    const t = this.tween;
    const key = keyOf(item);
    const from = t ? (key ? t.from.get(key) : t.steady.get(item)) : undefined;
    return from ? this.between(from, to, raw) : to;
  }

  private between(from: Box, to: Box, raw: number): Box {
    const e = this.eased(raw);
    return {
      x: lerp(from.x, to.x, e),
      y: lerp(from.y, to.y, e),
      w: lerp(from.w, to.w, e),
      h: lerp(from.h, to.h, e),
      open: lerp(from.open, to.open, e),
    };
  }

  private draw(): void {
    const now = this.viewNow();
    const { zoom, pan } = now;
    if (this.tween?.slide) this.placeSurface(now);
    const view = { w: this.host.clientWidth, h: this.host.clientHeight };
    this.objectText(this.textCtx, zoom, pan, view, true);
    this.paint(this.backCtx, zoom, pan, view, false);
    this.security.draw();
    this.afterDraw?.();
  }

  // Called after every frame: the magnifier repaints its lens from it, so a
  // scene-only change (a lit route, a card colour) shows there too.
  private afterDraw: (() => void) | null = null;
  setAfterDraw(fn: (() => void) | null): void {
    this.afterDraw = fn;
  }

  // The magnifier's lens: the scene at the lens zoom, vector-drawn, so text
  // and lines stay sharp. `view` is the lens size in CSS pixels. No tween,
  // ghosts or belt: what is moving is only shown once it lands.
  paintScene(ctx: CanvasRenderingContext2D, zoom: number, pan: { x: number; y: number }, view: { w: number; h: number }): void {
    this.paint(ctx, zoom, pan, view, true);
  }

  // The object names for the lens (see objectText).
  paintText(ctx: CanvasRenderingContext2D, zoom: number, pan: { x: number; y: number }, view: { w: number; h: number }): void {
    this.objectText(ctx, zoom, pan, view, false);
    this.security.paintLens(ctx, zoom, pan, this.dpr);
  }

  private paint(
    back: CanvasRenderingContext2D,
    zoom: number,
    pan: { x: number; y: number },
    view: { w: number; h: number },
    lens: boolean,
  ): void {
    const t = lens ? null : this.tween;
    const prevCtx = this.ctx;
    if (!lens) {
      back.setTransform(1, 0, 0, 1, 0, 0);
      back.clearRect(0, 0, this.canvas.width, this.canvas.height);
      if (this.frontDirty || t) {
        this.frontCtx.setTransform(1, 0, 0, 1, 0, 0);
        this.frontCtx.clearRect(0, 0, this.front.width, this.front.height);
        this.frontDirty = false;
      }
      this.flowItems = [];
      this.syncPulse();
    }
    this.ctx = back;
    const items = this.scene.all();
    if (items.length === 0 && !t && (lens || this.ghosts.length === 0)) {
      if (!lens) this.showTraffic();
      this.ctx = prevCtx;
      return;
    }
    for (const c of t ? [back, this.frontCtx] : [back]) {
      c.setTransform(zoom * this.dpr, 0, 0, zoom * this.dpr, pan.x * this.dpr, pan.y * this.dpr);
    }
    // Model-space viewport, for culling.
    const vx1 = -pan.x / zoom;
    const vy1 = -pan.y / zoom;
    const vx2 = vx1 + view.w / zoom;
    const vy2 = vy1 + view.h / zoom;
    const visible = (b: Box) =>
      b.x + b.w / 2 >= vx1 && b.x - b.w / 2 <= vx2 && b.y + b.h / 2 >= vy1 && b.y - b.h / 2 <= vy2;

    const raw = this.progress();
    // Where the moving cards are now, and where they started: an item inside
    // one is drawn sharp on the front canvas.
    const movingNow: Box[] = t ? [...t.focus] : [];
    const movingFrom: Box[] = t ? [...t.focus] : [];
    if (t) {
      for (const item of items) {
        if (!item.cls.has("core-card")) continue;
        const key = String(item.data("cardKey") ?? "");
        if (!t.movingCards.has(key)) continue;
        movingNow.push(this.boxAt(item, raw));
        const from = t.from.get(key);
        if (from) movingFrom.push(from);
      }
    }
    const slide = t?.slide ?? null;
    const inside = (boxes: Box[], x: number, y: number) =>
      boxes.some((b) => Math.abs(x - b.x) <= b.w / 2 && Math.abs(y - b.y) <= b.h / 2);
    type Entry = { item: SceneItem; box: Box; alpha: number; front: boolean };
    const entries: Entry[] = [];
    const present = new Set<string>();
    for (const item of items) {
      if (this.belt && !this.belt.holding && item.data("beltPart") === true) continue;
      const key = keyOf(item);
      if (key) present.add(key);
      let alpha = 1;
      if (t && !t.steady.has(item)) {
        if (isWire(item)) alpha = clamp01((raw - WIRE_FADE_IN_START) / (1 - WIRE_FADE_IN_START));
        else if (!key || !t.from.has(key)) alpha = clamp01((raw - FADE_IN_START) / (1 - FADE_IN_START));
      }
      if (alpha <= 0) continue;
      let box = this.boxAt(item, raw);
      // A band with `spanView` runs edge to edge of the canvas at any pan.
      if (item.data("spanView") === true) box = { ...box, x: (vx1 + vx2) / 2, w: vx2 - vx1 };
      // In a slide other cards pass the open one, so what belongs to it is told
      // by where it ends.
      const front = slide ? inside(slide.frontTo, item.x, item.y) : !!t && inside(movingNow, box.x, box.y);
      if (visible(box)) entries.push({ item, box, alpha, front });
    }
    if (t) {
      for (const item of t.oldItems) {
        const key = keyOf(item);
        if ((key && present.has(key)) || t.steadyOld.has(item)) continue;
        const goes = slide?.leave.get(item);
        const end = isWire(item) || !key ? WIRE_FADE_OUT_END : FADE_OUT_END;
        const alpha = goes ? 1 : 1 - clamp01(raw / end);
        if (alpha <= 0) continue;
        const was = { x: item.x, y: item.y, w: item.w, h: item.h, open: openOf(item) };
        const box = goes ? this.between(was, goes, raw) : was;
        if (visible(box)) entries.push({ item, box, alpha, front: inside(movingFrom, box.x, box.y) });
      }
    }

    const pass = (test: (item: SceneItem) => boolean, paint: (e: Entry) => void) => {
      for (const e of entries) {
        if (!test(e.item)) continue;
        const c = e.front ? this.frontCtx : back;
        this.ctx = c;
        c.globalAlpha = e.alpha;
        paint(e);
        c.globalAlpha = 1;
      }
      this.ctx = back;
    };
    pass((i) => i.cls.has(TIER_BAND_CLASS), (e) => this.fill(e.box, this.palette.tierBand, 1));
    pass((i) => i.cls.has(DX_BOX_CLASS), (e) => this.dxBox(e.item, e.box));
    pass((i) => i.cls.has("cgw-rule"), (e) => this.rule(e.item, e.box));
    // Cards pass over wires and placeholders in a slide, each with its toggle.
    const toggles = new Map<string, Entry>();
    if (slide) {
      this.slideWires(entries, back);
      pass((i) => i.cls.has("cgw-slot"), (e) => this.slot(e.box));
      for (const e of entries) if (e.item.cls.has("cgw-toggle")) toggles.set(String(e.item.data("cardKey")), e);
    }
    pass((i) => i.cls.has("cgw-account"), (e) => {
      this.account(e.item, e.box);
      const toggle = toggles.get(String(e.item.data("cardKey")));
      if (toggle) this.toggle(toggle.item, toggle.box);
    });
    if (!slide) pass((i) => i.cls.has("cgw-slot"), (e) => this.slot(e.box));
    pass((i) => i.cls.has("cgw-region"), (e) => this.region(e.item, e.box));
    pass((i) => i.cls.has("acct-plate"), (e) => this.plate(e.box));
    pass((i) => i.cls.has("cgw-title"), (e) => this.title(e.item, e.box));
    pass((i) => i.cls.has("cgw-pill"), (e) => this.pill(e.item, e.box));
    pass((i) => i.cls.has("cgw-pin"), (e) => this.pinIcon(e.box));
    pass((i) => i.cls.has("cgw-launch"), (e) => this.launch(e.item, e.box));
    pass((i) => i.cls.has("vpc-slot"), (e) => this.vpcSlot(e.item, e.box));
    const p = this.palette;
    if (!slide) {
      pass((i) => i.cls.has("cgw-toggle"), (e) => this.toggle(e.item, e.box));
      pass((i) => i.cls.has("chip-trace"), (e) => this.fill(e.box, p.wire, p.wireAlpha));
      pass((i) => i.cls.has("chip-via"), (e) => this.dot(e.box, p.wire, p.wireAlpha));
    }
    const expander = (i: SceneItem) => (i.cls.has("cgw-expander-tgw") ? p.openBorderTgw : p.openBorder);
    pass((i) => i.cls.has("cgw-expander"), (e) => this.fill(e.box, expander(e.item), 1));
    pass((i) => i.cls.has("cgw-expander-dot"), (e) => this.dot(e.box, expander(e.item), 1));
    // Account view: the rectangles of the group in focus, account first so
    // the region rectangles and their labels sit over it.
    // A VPC region's rectangle is always drawn.
    const focus = this.scene.groupFocus();
    const inFocus = (i: SceneItem, cls: string) =>
      i.cls.has(cls) && (i.data("always") === true || (focus !== null && focus.has(String(i.data("groupKey")))));
    pass(
      (i) => inFocus(i, GROUP_ACCOUNT_CLASS),
      (e) => this.group(e.item, e.box, p.groupAccount, e.item.data("filled") === true ? p.groupRegionFillAlpha : 0),
    );
    pass(
      (i) => inFocus(i, GROUP_REGION_CLASS),
      (e) =>
        this.group(e.item, e.box, p.groupRegions[Number(e.item.data("regionIndex") ?? 0) % p.groupRegions.length], p.groupRegionFillAlpha),
    );
    // Route lits: the path of the hovered (else selected) object, solid
    // along the middle wires.
    const routeFocus = this.scene.routeFocus();
    if (routeFocus !== null) {
      // Lit protections: the green sheath under the orange, every one in one
      // stroke so a shared stretch glows once.
      const guarded: [number, number][][] = [];
      for (const e of entries) {
        const i = e.item;
        if (!i.cls.has(ROUTE_LIT_CLASS) || i.data("protect") !== true) continue;
        if (!routeFocus.has(pairKey(String(i.data("a")), String(i.data("b"))))) continue;
        const pts = i.data("points") as [number, number][] | undefined;
        if (pts && pts.length > 1) guarded.push(pts);
      }
      if (guarded.length > 0) {
        this.ctx = back;
        this.protectLines(guarded);
      }
      pass(
        (i) => i.cls.has(ROUTE_LIT_CLASS) && routeFocus.has(pairKey(String(i.data("a")), String(i.data("b")))),
        (e) => this.routeLit(e.item),
      );
      // Lit VPC peerings: one highlighter band over them all, stroked once,
      // so peerings sharing a wire never stack. Over the route lits, under
      // the traffic.
      const peers: [number, number][][] = [];
      for (const e of entries) {
        const i = e.item;
        if (!i.cls.has(ROUTE_LIT_CLASS) || i.data("peering") !== true) continue;
        if (!routeFocus.has(pairKey(String(i.data("a")), String(i.data("b"))))) continue;
        const pts = i.data("points") as [number, number][] | undefined;
        if (pts && pts.length > 1) peers.push(pts);
      }
      if (peers.length > 0) {
        this.ctx = back;
        this.highlight(peers, p.peerHighlight);
      }
    }
    this.ctx = back;
    this.dxPaths();
    // Lit route-table traffic: dashes that march the way the traffic moves.
    // During a tween they are drawn here with the rest. Otherwise the browser
    // moves them (movingTraffic.ts).
    const flows = this.scene.flowsOn();
    if (flows.size > 0) {
      const lit = (i: SceneItem) => i.cls.has(FLOW_CLASS) && flows.has(String(i.data("edgeId")));
      if (t || lens) pass(lit, (e) => this.flow(e.item));
      else for (const e of entries) if (lit(e.item)) this.flowItems.push(e.item);
    }
    if (!lens) this.showTraffic();


    // A lit protection: a glowing green sheath wider than the route, so the
    // orange runs through green on both sides. Under every orange route.
    // One-to-many protections share wire: every sheath on one canvas and fade
    // level is one path filled once, so a shared stretch gets one glow.
    const sheaths = new Map<string, { ctx: CanvasRenderingContext2D; alpha: number; boxes: Box[] }>();
    for (const e of entries) {
      const i = e.item;
      if (!i.cls.has("chip-protect") || !i.cls.has("chip-relation-on")) continue;
      const key = `${e.front ? 1 : 0}:${e.alpha}`;
      let g = sheaths.get(key);
      if (!g) sheaths.set(key, (g = { ctx: e.front ? this.frontCtx : back, alpha: e.alpha, boxes: [] }));
      g.boxes.push(e.box);
    }
    for (const g of sheaths.values()) {
      this.ctx = g.ctx;
      g.ctx.globalAlpha = g.alpha;
      this.sheath(g.boxes);
      g.ctx.globalAlpha = 1;
    }
    this.ctx = back;
    // Relations are lit in the same orange as paths.
    pass(
      (i) => (i.cls.has("chip-route") && i.cls.has("chip-route-on")) || i.cls.has("chip-relation-on"),
      (e) => this.fill(e.box, p.lit, 1),
    );

    for (const g of lens ? [] : this.ghosts) {
      let alpha = 1;
      let at = g.to;
      if (t) {
        if (g.kind === "in") alpha = clamp01((raw - FADE_IN_START) / (1 - FADE_IN_START));
        else if (g.kind === "out") {
          alpha = 1 - clamp01(raw / FADE_OUT_END);
          at = g.from;
        } else {
          const e = this.eased(raw);
          at = { x: lerp(g.from.x, g.to.x, e), y: lerp(g.from.y, g.to.y, e) };
        }
      } else if (g.kind === "out") continue;
      if (alpha <= 0) continue;
      const front = slide
        ? inside(slide.frontTo, g.to.x, g.to.y)
        : !!t && inside(g.kind === "out" ? movingFrom : movingNow, at.x, at.y);
      const c = front ? this.frontCtx : back;
      this.ctx = c;
      c.globalAlpha = alpha;
      if (g.node) this.nodeGhost(g, g.node, at);
      else this.row(g, at);
      c.globalAlpha = 1;
    }
    this.ctx = lens ? prevCtx : back;
    if (lens) return;
    if (t) this.frontDirty = true;
    this.drawBelt();
    show(this.front, this.frontDirty);
  }

  // Idle wires in a slide, stroked together: where two run into one another
  // the shared stretch stays one tone.
  private slideWires(entries: readonly { item: SceneItem; box: Box; alpha: number; front: boolean }[], back: CanvasRenderingContext2D): void {
    const p = this.palette;
    const paths = new Map<string, { ctx: CanvasRenderingContext2D; alpha: number; path: Path2D }>();
    for (const cls of ["chip-trace", "chip-via"]) {
      for (const e of entries) {
        if (!e.item.cls.has(cls)) continue;
        const key = `${cls}|${e.front}|${e.alpha}`;
        let g = paths.get(key);
        if (!g) paths.set(key, (g = { ctx: e.front ? this.frontCtx : back, alpha: e.alpha, path: new Path2D() }));
        const { x, y, w, h } = e.box;
        if (cls === "chip-trace") g.path.rect(x - w / 2, y - h / 2, w, h);
        else {
          g.path.moveTo(x + w / 2, y);
          g.path.arc(x, y, w / 2, 0, Math.PI * 2);
        }
      }
    }
    for (const g of paths.values()) {
      g.ctx.globalAlpha = g.alpha * p.wireAlpha;
      g.ctx.fillStyle = p.wire;
      g.ctx.fill(g.path);
      g.ctx.globalAlpha = 1;
    }
  }

  private row(g: Ghost, at: { x: number; y: number }): void {
    const ctx = this.ctx;
    const b: Box = { x: at.x, y: at.y, w: g.w, h: g.h, open: 0 };
    this.roundRect(b, 8);
    ctx.fillStyle = g.look.fill;
    ctx.fill();
    ctx.lineWidth = g.look.width;
    ctx.strokeStyle = g.look.stroke;
    ctx.stroke();
    this.text(g.look.label, b.x - b.w / 2 + 12, b.y, `600 ${ROW_FONT}px ${this.font}`, g.look.text, b.w - 28, "middle");
  }

  // A detailed-view node: its tile or container outline, icon and name.
  private nodeGhost(g: Ghost, look: NodeLook, at: { x: number; y: number }): void {
    const ctx = this.ctx;
    const b: Box = { x: at.x, y: at.y, w: g.w, h: g.h, open: 0 };
    const alpha = ctx.globalAlpha;
    this.roundRect(b, look.shape === "box" ? 6 : 10);
    if (look.fillAlpha > 0) {
      ctx.globalAlpha = alpha * look.fillAlpha;
      ctx.fillStyle = look.fill;
      ctx.fill();
      ctx.globalAlpha = alpha;
    }
    if (look.strokeW > 0) {
      ctx.lineWidth = look.strokeW;
      ctx.strokeStyle = look.stroke;
      ctx.setLineDash(look.dashed ? [6, 4] : []);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (look.image) {
      let img = this.ghostIcons.get(look.image);
      if (!img) {
        img = new Image();
        img.onload = () => this.request();
        img.src = look.image;
        this.ghostIcons.set(look.image, img);
      }
      if (img.complete && img.naturalWidth > 0) {
        // Contained in its share of the box, like `background-fit: contain`.
        const room = { w: g.w * look.imageScale, h: g.h * look.imageScale };
        const k = Math.min(room.w / img.naturalWidth, room.h / img.naturalHeight);
        const w = img.naturalWidth * k;
        const h = img.naturalHeight * k;
        ctx.drawImage(img, b.x - w / 2, b.y - h / 2, w, h);
      }
    }
    if (look.label) {
      const y = look.labelBelow ? b.y + b.h / 2 + look.labelDy : b.y;
      ctx.font = look.font;
      ctx.fillStyle = look.labelColor;
      ctx.textAlign = "center";
      ctx.textBaseline = look.labelBelow ? "top" : "middle";
      look.label.split("\n").forEach((line, i) => ctx.fillText(line, b.x, y + i * 12, Math.max(g.w, 160)));
      ctx.textAlign = "left";
    }
  }

  private roundRect(b: Box, r: number): void {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.roundRect(b.x - b.w / 2, b.y - b.h / 2, b.w, b.h, Math.min(r, b.w / 2, b.h / 2));
  }

  // The union of the sheath boxes, filled once (nonzero winding), so the glow
  // is cast once however many protections share a stretch of wire.
  private sheath(boxes: Box[]): void {
    const ctx = this.ctx;
    const pad = this.palette.protectSheathPad;
    ctx.save();
    ctx.beginPath();
    for (const b of boxes) {
      const w = b.w + 2 * pad;
      const h = b.h + 2 * pad;
      ctx.rect(b.x - w / 2, b.y - h / 2, w, h);
    }
    ctx.shadowColor = this.palette.protectGlow;
    ctx.shadowBlur = this.palette.protectGlowBlur * this.dpr;
    ctx.fillStyle = this.palette.protectSheath;
    ctx.fill("nonzero");
    ctx.restore();
  }

  private fill(b: Box, color: string, alpha: number): void {
    const ctx = this.ctx;
    const prev = ctx.globalAlpha;
    ctx.globalAlpha = prev * alpha;
    ctx.fillStyle = color;
    ctx.fillRect(b.x - b.w / 2, b.y - b.h / 2, b.w, b.h);
    ctx.globalAlpha = prev;
  }

  private dot(b: Box, color: string, alpha: number): void {
    const ctx = this.ctx;
    const prev = ctx.globalAlpha;
    ctx.globalAlpha = prev * alpha;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(b.x, b.y, b.w / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = prev;
  }

  // The divider under an empty tier is muted with its title.
  private rule(item: SceneItem, b: Box): void {
    const ctx = this.ctx;
    const prev = ctx.globalAlpha;
    ctx.globalAlpha = prev * 0.9;
    ctx.fillStyle = item.data("empty") === true ? this.palette.muted : this.palette.tierRule;
    this.roundRect(b, 2);
    ctx.fill();
    ctx.globalAlpha = prev;
  }

  private account(item: SceneItem, b: Box): void {
    const ctx = this.ctx;
    const hot = item.cls.has("card-hot");
    const tgw = item.cls.has("cgw-account-tgw");
    const p = this.palette;
    let stroke = tgw ? (hot ? p.cardBorderTgwHot : p.cardBorderTgw) : hot ? p.cardBorderHot : p.cardBorder;
    let width = 2;
    const open = item.data("open") === true;
    if (item.cls.has("card-path")) {
      stroke = p.lit;
      width = 3;
    } else if (this.scene.primaryOpen(item) || this.scene.searchHit(item)) {
      stroke = p.searchHit;
      width = p.searchHitWidth;
    } else if (open) {
      stroke = tgw ? p.openBorderTgw : p.openBorder;
      width = 2.5;
    }
    const fill = hot ? p.cardHot : p.cardFill;
    this.roundRect(b, 8);
    ctx.fillStyle = fill;
    // An open core card and every ingress card are lifted towards the viewer:
    // a deeper version of the menu flyout's shadow. Sizes are screen pixels.
    if (open || item.cls.has("lb-card")) {
      ctx.save();
      ctx.shadowColor = p.openShadow;
      ctx.shadowOffsetY = 33 * this.dpr;
      ctx.shadowBlur = 71 * this.dpr;
      ctx.fill();
      ctx.restore();
    } else ctx.fill();
    // Title strip under the pointer (`head-hot`, core cards only): the
    // toggle's light tint, clipped to the card's corners.
    if (item.cls.has("head-hot")) {
      const headH = Math.min(b.h, Number(item.data("headY2")) - Number(item.data("headY1")) || b.h);
      ctx.save();
      ctx.clip();
      ctx.fillStyle = p.headHot;
      ctx.fillRect(b.x - b.w / 2, b.y - b.h / 2, b.w, headH);
      ctx.restore();
      this.roundRect(b, 8);
    }
    ctx.lineWidth = width;
    ctx.strokeStyle = stroke;
    ctx.stroke();
    const insetX = Number(item.data("insetX") ?? 12);
    const insetY = Number(item.data("insetY") ?? 12);
    const textMax = Number(item.data("textMax") ?? b.w - 2 * insetX);
    this.text(
      String(item.data("cgwLabel") ?? ""),
      b.x - b.w / 2 + insetX,
      b.y - b.h / 2 + insetY,
      `700 20px ${this.font}`,
      p.cardTitle,
      Math.min(textMax, b.w - 2 * insetX),
      "top",
    );
  }

  // The spot an open card left in its card line: the canvas tone, matte, with
  // a light dashed outline so the place still reads.
  private slot(b: Box): void {
    const ctx = this.ctx;
    this.roundRect(b, 8);
    ctx.fillStyle = this.palette.slotFill;
    ctx.fill();
    ctx.setLineDash([6, 4]);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = this.palette.slotBorder;
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // A lit region (on a hover or click path) takes the path orange as its border.
  private region(item: SceneItem, b: Box): void {
    const ctx = this.ctx;
    const hot = item.cls.has("card-hot");
    const lit = item.cls.has("region-lit");
    this.roundRect(b, 8);
    // A region on the lit path takes the same darker fill as the clicked one.
    const p = this.palette;
    ctx.fillStyle = hot || lit ? p.regionHotFill : p.regionFill;
    ctx.fill();
    ctx.lineWidth = lit ? 2.5 : 2;
    ctx.strokeStyle = lit ? p.lit : hot ? p.regionHotBorder : p.regionBorder;
    ctx.stroke();
  }

  private title(item: SceneItem, b: Box): void {
    // An empty tier's title reads as disabled.
    const empty = item.data("empty") === true;
    const color = empty ? this.palette.muted : this.palette.tierTitle;
    const label = String(item.data("cgwLabel") ?? "");
    const left = b.x - b.w / 2;
    const icon = item.data("noIcon") === true ? undefined : this.tierIcons.get(TIER_ICONS[label] ?? "");
    let shift = 0;
    if (icon?.complete && icon.naturalWidth > 0) {
      const ctx = this.ctx;
      const prev = ctx.globalAlpha;
      if (empty) ctx.globalAlpha = prev * 0.45;
      ctx.drawImage(icon, left, b.y - TIER_ICON_SIZE / 2, TIER_ICON_SIZE, TIER_ICON_SIZE);
      ctx.globalAlpha = prev;
      shift = TIER_ICON_SIZE + TIER_ICON_GAP;
    }
    const size = item.data("small") === true ? 18 : 28;
    if (item.data("centred") === true) {
      this.ctx.font = `700 ${size}px ${this.font}`;
      shift = Math.max(0, (b.w - this.ctx.measureText(label).width) / 2);
    }
    this.text(label, left + shift, b.y, `700 ${size}px ${this.font}`, color, b.w - shift, "middle");
  }

  // A dashed rectangle with its label set into the middle of the top edge.
  private group(item: SceneItem, b: Box, color: string, fillAlpha = 0): void {
    const ctx = this.ctx;
    ctx.save();
    this.roundRect(b, 8);
    if (fillAlpha > 0) {
      // A very light ground in the border's own colour.
      ctx.globalAlpha = fillAlpha;
      ctx.fillStyle = color;
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    ctx.setLineDash([6, 4]);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = color;
    ctx.stroke();
    ctx.restore();
    const font = `700 12px ${this.font}`;
    const label = this.fit(String(item.data("label") ?? ""), font, Math.max(0, b.w - 24));
    if (!label) return;
    ctx.font = font;
    const w = ctx.measureText(label).width;
    const top = b.y - b.h / 2;
    // The layout may move the label off the middle, clear of a lead.
    const at = item.data("labelX");
    const x = typeof at === "number" ? at : b.x;
    // The ground's tone behind the label breaks the dashes around it.
    ctx.fillStyle = item.data("banded") === true ? this.palette.tierBand : this.palette.canvas;
    ctx.fillRect(x - w / 2 - 5, top - 7, w + 10, 14);
    this.text(label, x - w / 2, top, font, color, w + 1, "middle");
  }

  // An open VPC's place in the VPC row: its icon on a lit plate, which says
  // "this one is open", and its name under it.
  private vpcSlot(item: SceneItem, b: Box): void {
    const ctx = this.ctx;
    const p = this.palette;
    // The same tile as the collapsed VPC it stands for, so opening never
    // resizes it: only the fill marks it open.
    // Hovered, selected or on the lit path: the core-table colours.
    // The object itself full, a peer two steps lighter, the path one step.
    const tone = this.scene.objectTone(String(item.data("vpcId") ?? ""));
    const fill = tone === "self" ? p.rowLitFill : tone === "peer" ? p.rowPeerFill : tone ? p.rowPathFill : p.vpcOpenFill;
    const border = tone === "self" ? p.rowLitBorder : tone === "peer" ? p.rowPeerBorder : tone ? p.rowPathBorder : p.openBorderTgw;
    this.roundRect(b, 10);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = tone ? 3 : 1.5;
    ctx.strokeStyle = border;
    ctx.stroke();
    if (this.vpcIcon.complete && this.vpcIcon.naturalWidth > 0) {
      // The collapsed tile's icon: 70% of the area inside its padding.
      const w = (b.w - 2 * VPC_TILE_PAD) * 0.7;
      const h = (b.h - 2 * VPC_TILE_PAD) * 0.7;
      ctx.drawImage(this.vpcIcon, b.x - w / 2, b.y - h / 2, w, h);
    }
    const lines = (item.data("lines") as string[] | undefined) ?? [];
    const lineH = Number(item.data("lineH") ?? 12);
    const font = `700 10px ${this.font}`;
    ctx.font = font;
    lines.forEach((line, i) => {
      const text = this.fit(line, font, 150);
      const w = ctx.measureText(text).width;
      this.text(text, b.x - w / 2, b.y + b.h / 2 + 8 + lineH / 2 + i * lineH, font, p.vpcLabel, w + 1, "middle");
    });
  }

  // What moves on a lit path, until the board itself moves.
  private showTraffic(): void {
    const show = <T>(layer: MovingTraffic, sig: string, build: (zoom: number) => T) => {
      layer.show(`${sig}|${this.dpr}|${STILL.matches}`, build, this.cy.zoom());
      layer.place(this.cy.zoom(), this.cy.pan());
    };
    const line = (points: readonly Pt[]) => points.map((p) => p.map(Math.round).join()).join(" ");
    const flows = this.flowItems.filter((i) => ((i.data("points") as Pt[] | undefined)?.length ?? 0) > 1);
    const p = this.palette;
    if (flows.length === 0) this.arrows.clear();
    else {
      const sig = flows.map((i) => `${i.data("kind")}:${line(i.data("points") as Pt[])}`).join("|");
      show(this.arrows, `${sig}|${p.flowEgress}|${p.flowIngress}`, (zoom) => {
        for (const i of flows) {
          const list = stretches([{ points: i.data("points") as Pt[], start: 0 }]);
          this.arrows.arrows(list, this.arrowLook(i.data("kind") === "egress" ? p.flowEgress : p.flowIngress), zoom, this.dpr, STILL.matches);
        }
      });
    }
    const pulse = this.pulse;
    if (!pulse || this.tween || this.belt) {
      this.comets.clear();
      return;
    }
    const wait = pulse.began - performance.now();
    if (wait > 0) {
      this.comets.clear();
      if (!this.pulseWait) {
        this.pulseWait = window.setTimeout(() => {
          this.pulseWait = 0;
          this.showTraffic();
        }, wait);
      }
      return;
    }
    show(this.comets, `${pulse.sig}|${pulse.began}|${p.dxPulse}|${p.dxPulseGlow}`, (zoom) => {
      const { total, parts } = planPulse(pulse.lits);
      if (parts.length > 0) this.comets.comet(stretches(parts), this.pulseLook(total, pulse.began, zoom), zoom, this.dpr, STILL.matches);
    });
  }

  private arrowLook(colour: string): Arrows {
    return {
      period: FLOW_DASH[0] + FLOW_DASH[1],
      half: FLOW_HEAD_W + 1,
      msPerUnit: FLOW_MS_PER_UNIT,
      paint: (ctx) => {
        // The shaft stops short of the head, so the arrow's point stays sharp.
        const tip = FLOW_DASH[0];
        ctx.fillStyle = colour;
        ctx.fillRect(0, -FLOW_W / 2, tip - FLOW_HEAD_L * 0.6, FLOW_W);
        ctx.beginPath();
        ctx.moveTo(tip, 0);
        ctx.lineTo(tip - FLOW_HEAD_L, FLOW_HEAD_W);
        ctx.lineTo(tip - FLOW_HEAD_L, -FLOW_HEAD_W);
        ctx.fill();
      },
    };
  }

  // A ball with a fading, thinning tail, in the colour, glow and width of a
  // protected line.
  private pulseLook(total: number, began: number, zoom: number): Comet {
    const p = this.palette;
    const scale = this.dxStyle().scale;
    const ball = (ROUTE_LIT_W + 2 * p.dxPulsePad) * scale;
    const tail = PULSE_TAIL * scale;
    return {
      tail,
      reach: ball / 2 + (2 * p.protectGlowBlur) / zoom,
      total,
      began,
      runMs: PULSE_RUN_MS,
      everyMs: PULSE_EVERY_MS,
      still: PULSE_STILL,
      paint: (ctx) => {
        ctx.fillStyle = p.dxPulse;
        for (let u = 0; u < tail; u++) {
          const k = 1 - u / tail;
          const w = ball * (0.35 + 0.65 * k);
          ctx.globalAlpha = 0.8 * k ** 1.4;
          ctx.fillRect(-u - 1, -w / 2, 1, w);
        }
        ctx.globalAlpha = 1;
        ctx.shadowColor = p.dxPulseGlow;
        ctx.shadowBlur = p.protectGlowBlur * this.dpr;
        ctx.beginPath();
        ctx.arc(0, 0, ball / 2, 0, Math.PI * 2);
        ctx.fill();
      },
    };
  }

  private dxStyle(): (typeof DX_LINE)["detail"] | (typeof DX_LINE)["overview"] {
    return this.scene.accountFrame ? DX_LINE.detail : DX_LINE.overview;
  }

  private litDx(): DxLit[] {
    const focus = this.scene.dxFocus();
    if (!focus) return [];
    const out: DxLit[] = [];
    for (const i of this.scene.board) {
      if (i.cls.has(DX_LIT_CLASS) && focus.has(String(i.data("key")))) out.push(i.data("lit") as DxLit);
    }
    const slide = this.tween?.slide;
    if (!slide) return out;
    const e = this.eased(this.progress());
    return out.map((lit) => {
      const from = slide.dxFrom.get(lit.key);
      return from ? slidePath(from, lit, e) : lit;
    });
  }

  // Lit Direct Connect paths, both views: the look of a lit VPC peering, in a
  // colour of their own. The
  // orange line, dashed where the path is worked out, under one band stroked
  // once, so paths that share wire never stack.
  private dxPaths(): void {
    const lits = this.litDx();
    if (lits.length === 0) return;
    const ctx = this.ctx;
    const style = this.dxStyle();
    ctx.save();
    ctx.lineWidth = style.line;
    ctx.lineJoin = "round";
    ctx.strokeStyle = this.palette.lit;
    // Dashed first: a solid path over the same wire wins.
    for (const l of [...lits].sort((a, b) => Number(b.inferred) - Number(a.inferred))) {
      ctx.setLineDash(l.inferred ? [...style.dash] : []);
      ctx.beginPath();
      l.points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
      ctx.stroke();
    }
    ctx.restore();
    // Cut square: the ends meet a label, and must not cover its text.
    this.highlight(lits.map((l) => l.points), this.palette.dxHighlight, style.scale, "butt");
  }

  // The container on the detailed view: canvas ground, dashed all round but
  // on the left, where three lines stand between the corners.
  private dxBox(item: SceneItem, b: Box): void {
    const ctx = this.ctx;
    const r = Number(item.data("radius") ?? 0);
    const x1 = b.x - b.w / 2;
    const x2 = b.x + b.w / 2;
    const y1 = b.y - b.h / 2;
    const y2 = b.y + b.h / 2;
    this.roundRect(b, r);
    ctx.fillStyle = this.palette.canvas;
    ctx.fill();
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(x1, y1 + r);
    ctx.arcTo(x1, y1, x1 + r, y1, r);
    ctx.arcTo(x2, y1, x2, y1 + r, r);
    ctx.arcTo(x2, y2, x2 - r, y2, r);
    ctx.arcTo(x1, y2, x1, y2 - r, r);
    ctx.setLineDash([6, 4]);
    ctx.lineWidth = 2;
    ctx.globalAlpha *= this.palette.wireAlpha;
    ctx.strokeStyle = this.palette.wire;
    ctx.stroke();
    ctx.restore();
  }

  private syncPulse(): void {
    const lits = this.tween || this.belt ? [] : this.litDx();
    if (lits.length === 0) {
      // A motion pauses the pulse. Only a cleared path ends it.
      if (!this.tween && !this.belt) {
        this.pulse = null;
        window.clearTimeout(this.pulseWait);
        this.pulseWait = 0;
      }
      return;
    }
    const sig = lits.map((l) => `${l.key}:${l.points.map((p) => p.map(Math.round).join()).join(" ")}`).join("|");
    if (this.pulse?.sig === sig) return;
    window.clearTimeout(this.pulseWait);
    this.pulseWait = 0;
    this.pulse = { sig, began: performance.now() + (STILL.matches ? 0 : PULSE_DELAY_MS), lits };
  }

  // One flow: a dashed line along its points, the dashes moving from the
  // first point to the last.
  private flow(item: SceneItem): void {
    const points = item.data("points") as [number, number][] | undefined;
    if (!points || points.length < 2) return;
    const ctx = this.ctx;
    const p = this.palette;
    const period = FLOW_DASH[0] + FLOW_DASH[1];
    const phase = STILL.matches ? 0 : (performance.now() / FLOW_MS_PER_UNIT) % period;
    const dashes = flowDashes(points, FLOW_DASH[0], FLOW_DASH[1], phase);
    const colour = item.data("kind") === "egress" ? p.flowEgress : p.flowIngress;
    ctx.save();
    // Shafts stop short of the head, so the arrow's point stays sharp.
    ctx.beginPath();
    for (const d of dashes) {
      const [hx, hy] = d.head;
      const [dx, dy] = d.dir;
      const pts = d.points;
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length - 1; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.lineTo(hx - dx * FLOW_HEAD_L * 0.6, hy - dy * FLOW_HEAD_L * 0.6);
    }
    ctx.lineWidth = FLOW_W;
    ctx.lineJoin = "round";
    ctx.lineCap = "butt";
    ctx.strokeStyle = colour;
    ctx.stroke();
    // Heads: one filled path for every arrow of this flow.
    ctx.beginPath();
    for (const d of dashes) {
      const [hx, hy] = d.head;
      const [dx, dy] = d.dir;
      const bx = hx - dx * FLOW_HEAD_L;
      const by = hy - dy * FLOW_HEAD_L;
      ctx.moveTo(hx, hy);
      ctx.lineTo(bx - dy * FLOW_HEAD_W, by + dx * FLOW_HEAD_W);
      ctx.lineTo(bx + dy * FLOW_HEAD_W, by - dx * FLOW_HEAD_W);
      ctx.closePath();
    }
    ctx.fillStyle = colour;
    ctx.fill();
    ctx.restore();
  }

  // The protected route sheath along polylines (the account view's route
  // lits): the same colour and glow as the board's box sheath.
  private protectLines(lines: [number, number][][]): void {
    const ctx = this.ctx;
    const p = this.palette;
    ctx.save();
    ctx.beginPath();
    for (const pts of lines) {
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    }
    ctx.lineWidth = ROUTE_LIT_W + 2 * p.protectSheathPad;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.shadowColor = p.protectGlow;
    ctx.shadowBlur = p.protectGlowBlur * this.dpr;
    ctx.strokeStyle = p.protectSheath;
    ctx.stroke();
    ctx.restore();
  }

  private highlight(lines: [number, number][][], colour: string, scale = 1, cap: CanvasLineCap = "round"): void {
    const ctx = this.ctx;
    const p = this.palette;
    ctx.save();
    ctx.beginPath();
    for (const pts of lines) {
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    }
    ctx.globalAlpha = p.peerHighlightAlpha;
    ctx.lineWidth = p.peerHighlightW * scale;
    ctx.lineJoin = "round";
    ctx.lineCap = cap;
    ctx.strokeStyle = colour;
    ctx.stroke();
    ctx.restore();
  }

  private routeLit(item: SceneItem): void {
    const points = item.data("points") as [number, number][] | undefined;
    if (!points || points.length < 2) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
    ctx.lineWidth = ROUTE_LIT_W;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.strokeStyle = this.palette.lit;
    ctx.stroke();
    ctx.restore();
  }

  private pill(item: SceneItem, b: Box): void {
    const ctx = this.ctx;
    this.roundRect(b, 13);
    ctx.fillStyle = this.palette.pillFill;
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = this.palette.pillBorder;
    ctx.stroke();
    const textMax = Number(item.data("textMax") ?? b.w - 36);
    this.text(String(item.data("cgwLabel") ?? ""), b.x - b.w / 2 + 28, b.y, `700 13px ${this.font}`, this.palette.pillText, textMax, "middle");
  }

  // The name plate under an account view icon. The name itself is the
  // Cytoscape label drawn on top.
  private plate(b: Box): void {
    const ctx = this.ctx;
    this.roundRect(b, 6);
    ctx.fillStyle = this.palette.rowFill;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = this.palette.rowBorder;
    ctx.stroke();
  }

  private pinIcon(b: Box): void {
    if (!this.pin.complete || this.pin.naturalWidth === 0) return;
    this.ctx.drawImage(this.pin, b.x - b.w / 2, b.y - b.h / 2, b.w, b.h);
  }

  // The launch tab: a handle attached to the open card's right edge, one
  // title line below its top, in the card's own open-border violet so border
  // and tab read as one piece. Concave fillets join it to the edge above and
  // below. Inside: a label and an arrow in a disc, the usual "go" mark.
  // Hover and a press only change the fill; nothing glows or moves.
  private launch(item: SceneItem, b: Box): void {
    const ctx = this.ctx;
    const p = this.palette;
    const down = item.cls.has("launch-down");
    const hot = !down && item.cls.has("launch-hot");
    const edge = b.x - b.w / 2; // the card's right edge
    const right = b.x + b.w / 2;
    const top = b.y - b.h / 2;
    const bottom = b.y + b.h / 2;
    const r = Math.min(14, b.h * 0.3);
    const f = Math.min(10, b.h * 0.22);
    const fill = down ? p.launchDown : hot ? p.launchHot : p.launchFill;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(edge - 1.25, top - f);
    ctx.lineTo(edge, top - f);
    ctx.quadraticCurveTo(edge, top, edge + f, top);
    ctx.lineTo(right - r, top);
    ctx.arcTo(right, top, right, top + r, r);
    ctx.lineTo(right, bottom - r);
    ctx.arcTo(right, bottom, right - r, bottom, r);
    ctx.lineTo(edge + f, bottom);
    ctx.quadraticCurveTo(edge, bottom, edge, bottom + f);
    ctx.lineTo(edge - 1.25, bottom + f);
    ctx.closePath();
    ctx.fillStyle = fill;
    if (!down) {
      ctx.shadowColor = p.openShadow;
      ctx.shadowBlur = 18 * this.dpr;
      ctx.shadowOffsetY = 8 * this.dpr;
    }
    ctx.fill();
    ctx.restore();

    // Label, then the arrow disc, centred in the part outside the card.
    const h = b.h;
    const font = `800 ${Math.round(h * 0.3)}px ${this.font}`;
    const label = "Explore";
    ctx.font = font;
    const disc = h * 0.5;
    const gap = h * 0.2;
    const tw = Math.min(ctx.measureText(label).width, b.w - disc - gap - h * 0.4);
    const shift = down ? 1 : 0;
    const x0 = b.x - (tw + gap + disc) / 2;
    const cy = b.y + shift;
    this.text(label, x0, cy, font, p.launchInk, tw + 1, "middle");
    const dx = x0 + tw + gap + disc / 2;
    ctx.beginPath();
    ctx.arc(dx, cy, disc / 2, 0, Math.PI * 2);
    ctx.fillStyle = p.launchInk;
    ctx.fill();
    const a = disc * 0.22;
    ctx.save();
    ctx.strokeStyle = fill;
    ctx.lineWidth = Math.max(2, disc * 0.12);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(dx - a, cy);
    ctx.lineTo(dx + a, cy);
    ctx.moveTo(dx + a * 0.1, cy - a * 0.9);
    ctx.lineTo(dx + a, cy);
    ctx.lineTo(dx + a * 0.1, cy + a * 0.9);
    ctx.stroke();
    ctx.restore();
  }

  // Core-card toggle: a disc with a double chevron. Closed, a light violet
  // disc with violet chevrons pointing down (expand); open, a solid violet
  // disc with light chevrons pointing up (collapse). The chevrons turn and
  // the disc fills with the open amount. A title strip under the pointer
  // (`toggle-hot`) fills the closed disc solid violet and deepens the open one.
  private toggle(item: SceneItem, b: Box): void {
    const ctx = this.ctx;
    const p = this.palette;
    const r = b.w / 2;
    const hot = item.cls.has("toggle-hot");
    const fillClosed = hot ? p.toggleHotFill : p.toggleFill;
    const fillOpen = hot ? p.toggleOpenHotFill : p.toggleOpenFill;
    ctx.beginPath();
    ctx.arc(b.x, b.y, r, 0, Math.PI * 2);
    ctx.fillStyle = mixHex(fillClosed, fillOpen, b.open);
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = mixHex(hot ? p.toggleHotFill : p.toggleBorder, fillOpen, b.open);
    ctx.stroke();
    ctx.save();
    ctx.translate(b.x, b.y);
    ctx.rotate(Math.PI * b.open);
    const s = r * 0.36;
    const stroke = mixHex(hot ? p.toggleHotGlyph : p.toggleGlyph, p.toggleOpenGlyph, b.open);
    ctx.lineWidth = Math.max(2, r * 0.14);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = stroke;
    const double = item.data("toggleStyle") === "double";
    const rows = double ? [-s * 0.55, s * 0.45] : [0];
    ctx.beginPath();
    for (const dy of rows) {
      ctx.moveTo(-s, dy - s / 2);
      ctx.lineTo(0, dy + s / 2);
      ctx.lineTo(s, dy - s / 2);
    }
    ctx.stroke();
    ctx.restore();
  }

  private text(
    label: string,
    x: number,
    y: number,
    font: string,
    color: string,
    maxW: number,
    baseline: CanvasTextBaseline,
  ): void {
    if (!label) return;
    const ctx = this.ctx;
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.textBaseline = baseline;
    ctx.textAlign = "left";
    ctx.fillText(this.fit(label, font, maxW), x, y);
  }

  // Object names, drawn here rather than by Cytoscape (layerText.ts). The
  // live canvas passes `clear`; the magnifier draws into its own lens.
  // Colour and opacity are the node's parsed style, so hover, lit and dimmed
  // objects read as before. Parked and off-screen nodes are skipped.
  private objectText(
    c: CanvasRenderingContext2D,
    zoom: number,
    pan: { x: number; y: number },
    view: { w: number; h: number },
    clear: boolean,
  ): void {
    if (clear) {
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.clearRect(0, 0, this.textCanvas.width, this.textCanvas.height);
    }
    this.textNodes ??= this.cy.nodes(LAYER_TEXT_CANDIDATES);
    if (this.textNodes.empty()) return;
    c.setTransform(zoom * this.dpr, 0, 0, zoom * this.dpr, pan.x * this.dpr, pan.y * this.dpr);
    const vx1 = -pan.x / zoom;
    const vy1 = -pan.y / zoom;
    const vx2 = vx1 + view.w / zoom;
    const vy2 = vy1 + view.h / zoom;
    c.textBaseline = "middle";
    const ctx = this.ctx;
    this.ctx = c;
    let font = "";
    // A row that slides is parked. Its name is drawn where its ghost is.
    const sliding = new Map<string, { x: number; y: number }>();
    if (clear && this.tween?.slide) {
      const e = this.eased(this.progress());
      for (const g of this.ghosts) {
        if (g.textOf) sliding.set(g.textOf, { x: lerp(g.from.x, g.to.x, e), y: lerp(g.from.y, g.to.y, e) });
      }
    }
    this.textNodes.forEach((n) => {
      if (n.removed()) return;
      const rule = layerTextRule(n);
      if (!rule) return;
      const moved = sliding.get(n.id());
      const at: TextNode = moved
        ? { hasClass: (c) => n.hasClass(c), data: (k) => n.data(k), position: () => moved, width: () => n.width(), height: () => n.height() }
        : n;
      const a = rule.anchor(at);
      const reach = Math.max(n.width(), rule.maxW(n)) / 2 + 40;
      if (a.x + reach < vx1 || a.x - reach > vx2 || a.y + n.height() < vy1 || a.y - n.height() > vy2) return;
      // Parsed style, cached by Cytoscape: no string parsing per frame.
      const ps = (n as unknown as { pstyle(name: string): { value: unknown; strValue: string } }).pstyle.bind(n);
      if (n.width() < 3 || ps("display").value === "none" || ps("visibility").value === "hidden") return;
      const alpha = n.effectiveOpacity() * Number(ps("text-opacity").value ?? 1);
      if (alpha <= 0) return;
      const label = layerTextLabel(n);
      if (!label) return;
      const f = `${rule.weight} ${rule.size}px ${this.font}`;
      if (f !== font) {
        c.font = f;
        font = f;
      }
      c.textAlign = rule.align;
      c.globalAlpha = alpha;
      c.fillStyle = ps("color").strValue;
      if (rule.upright) {
        this.uprightText(c, a, label, ps("color").strValue, rule.size, rule.maxW(n));
        font = "";
        return;
      }
      c.fillText(this.fit(label, f, rule.maxW(n)), a.x, a.y);
      const circuits = circuitCount(n);
      if (!circuits || !rule.badge) return;
      const b = rule.badge(at);
      c.beginPath();
      c.arc(b.x, b.y, b.r, 0, Math.PI * 2);
      c.fillStyle = this.palette.canvas;
      c.fill();
      c.lineWidth = b.r > 12 ? 2 : 1.5;
      c.strokeStyle = this.palette.countBadge;
      c.stroke();
      c.font = `700 ${b.size}px ${this.font}`;
      c.textAlign = "center";
      c.fillStyle = this.palette.countBadge;
      c.fillText(`\u00d7${circuits}`, b.x, b.y + 0.5);
      font = "";
    });
    c.globalAlpha = 1;
    this.ctx = ctx;
  }

  // Customer Networks: its name from bottom to top, then its number.
  private uprightText(c: CanvasRenderingContext2D, at: { x: number; y: number }, label: string, color: string, size: number, maxW: number): void {
    const count = this.scene.networksCount();
    const gap = count.text ? 14 : 0;
    c.save();
    c.translate(at.x, at.y);
    c.rotate(-Math.PI / 2);
    c.textAlign = "left";
    const w = c.measureText(label).width;
    const total = w + gap + (count.text ? c.measureText(count.text).width : 0);
    // A short rectangle takes the text smaller, never cut.
    const k = Math.min(1, maxW / total);
    c.scale(k, k);
    c.fillStyle = color;
    c.fillText(label, -total / 2, 0);
    if (count.text) {
      if (!count.lit) c.fillStyle = this.palette.tierTitle;
      c.globalAlpha *= count.lit ? 1 : 0.7;
      c.font = `700 ${size}px ${this.font}`;
      c.fillText(count.text, -total / 2 + w + gap, 0);
    }
    c.restore();
  }

  // Ellipsis to `maxW`, cached per label, font and width.
  private fit(label: string, font: string, maxW: number): string {
    const key = `${font}|${Math.round(maxW)}|${label}`;
    const cached = this.widthCache.get(key);
    if (cached !== undefined) return cached < 0 ? label : label.slice(0, cached) + "…";
    const ctx = this.ctx;
    let out = -1;
    if (ctx.measureText(label).width > maxW) {
      let lo = 0;
      let hi = label.length;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (ctx.measureText(label.slice(0, mid) + "…").width <= maxW) lo = mid;
        else hi = mid - 1;
      }
      out = lo;
    }
    if (this.widthCache.size > 4000) this.widthCache.clear();
    this.widthCache.set(key, out);
    return out < 0 ? label : label.slice(0, out) + "…";
  }
}
