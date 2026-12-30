import type { Core, NodeCollection, NodeSingular } from "cytoscape";

import { DX_TABLE_LABELS } from "./directConnect";
import { INGRESS_LABELS } from "./overviewWalk";
import type { PackageFill } from "./packageFill";
import { SECURITY_SLOT_CLASS, type SecurityFocus, type SecurityKind } from "./securityObjects";

export const INGRESS_ROW_SEL = INGRESS_LABELS.map((label) => `.${label}`).join(", ");

export const DX_ROW_SEL = DX_TABLE_LABELS.map((label) => `.${label}`).join(", ");

export function isIngressRow(n: NodeSingular): boolean {
  return INGRESS_LABELS.some((label) => n.hasClass(label));
}

// Direct relations between two ingress objects. Hidden edges; the layout draws
// them as relation routes.
// Drawn as a relation route. A protection's route is sheathed in green, and
// the protector and what it protects also take a green ring (`protects`).
const RELATION_KINDS = new Set(["protect", "integrate"]);

type GraphRows = {
  all: NodeCollection;
  tgws: NodeCollection;
  // Transit gateways and VPCs-only region ports: what ingress routes reach.
  backbones: NodeCollection;
  ingress: NodeCollection;
  shields: NodeCollection;
  relations: { a: string; b: string; linkKind: string }[];
  // Protector -> protected row (web ACL or Shield -> resource).
  protects: { a: NodeSingular; b: NodeSingular }[];
};

// Overview board decoration as plain data: account and region cards, pills,
// tier titles and rules, toggles, placeholders, wires, and lit-route segments.
// The layout writes it, a canvas layer under Cytoscape draws it, and hover and
// click hit-test it. None of it is a Cytoscape element, so rebuilding it costs
// no style work.
//
// An item keeps the small part of the Cytoscape node API the canvas code used
// on the old decoration nodes (`id()`, `data()`, classes, size, position), so
// the hit tests and paint rules read the same.

export class SceneItem {
  readonly cls: Set<string>;

  constructor(
    private readonly scene: BoardScene,
    private readonly key: string,
    public x: number,
    public y: number,
    public w: number,
    public h: number,
    classes: string,
    private readonly d: Record<string, unknown> = {},
  ) {
    this.cls = new Set(classes.split(/\s+/).filter((c) => c));
  }

  id(): string {
    return this.key;
  }

  data(name: string): unknown {
    return this.d[name];
  }

  hasClass(name: string): boolean {
    return this.cls.has(name);
  }

  addClass(names: string): this {
    let changed = false;
    for (const c of names.split(/\s+/)) {
      if (c && !this.cls.has(c)) {
        this.cls.add(c);
        changed = true;
      }
    }
    if (changed) this.scene.touch();
    return this;
  }

  removeClass(names: string): this {
    let changed = false;
    for (const c of names.split(/\s+/)) if (c && this.cls.delete(c)) changed = true;
    if (changed) this.scene.touch();
    return this;
  }

  toggleClass(name: string, on: boolean): this {
    return on ? this.addClass(name) : this.removeClass(name);
  }

  position(): { x: number; y: number };
  position(dim: "x" | "y"): number;
  position(dim?: "x" | "y"): { x: number; y: number } | number {
    if (dim === "x") return this.x;
    if (dim === "y") return this.y;
    return { x: this.x, y: this.y };
  }

  width(): number {
    return this.w;
  }

  height(): number {
    return this.h;
  }

  contains(px: number, py: number): boolean {
    return Math.abs(px - this.x) <= this.w / 2 && Math.abs(py - this.y) <= this.h / 2;
  }
}

type Part = "board" | "ingress";

// Where a wire that this arrangement does not draw would be: on another wire.
export interface WireFold {
  x: number;
  y: number;
  w: number;
  h: number;
}

export class BoardScene {
  board: SceneItem[] = [];
  ingress: SceneItem[] = [];
  private folded: Record<Part, Map<string, WireFold>> = { board: new Map(), ingress: new Map() };
  // The package's lines while Fit to Screen has filled them for an open card.
  packageFill: PackageFill | null = null;
  // Free canvas height above the closed board when it is fitted, in pixels.
  closedTop = 0;
  // Where each board row meets the wires, and the core card each row sits in.
  // Kept here rather than as node data: a data write costs a style pass.
  readonly anchors = new Map<string, { borderX: number; midY: number; vx: number; lineY: number }>();
  readonly rowCard = new Map<string, string>();
  // Rows placed on the reserved left side by the last reveal.
  readonly leftReserve = new Set<string>();
  // The account view's grid frame in model units, or null on the overview.
  // The fit maps it onto the whole canvas.
  accountFrame: { x1: number; y1: number; x2: number; y2: number } | null = null;
  // Account view: the group (tier and account) each core object belongs to,
  // and the groups under the pointer and behind the selection. The layer
  // draws the rectangles of one group: the hovered one, else the selected.
  // Kept apart from the items, so a relayout does not drop it.
  readonly rowGroup = new Map<string, string>();
  // Account view: the route-table flows that are lit, by edge id.
  private flows: ReadonlySet<string> = new Set();
  // The ranges behind each shown Direct Connect link, by its lit key.
  dxNetworks: { key: string; cidrs: string[] }[] = [];
  // Overview: what is lit now, link keys included. The account view has its
  // route focus.
  private boardLit: ReadonlySet<string> | null = null;
  private groupHover: ReadonlySet<string> | null = null;
  private groupSelect: ReadonlySet<string> | null = null;
  // Account view: the route lits that are on (the hovered object's path,
  // else the selected one's), by `pairKey` of their two ends.
  private routeHover: ReadonlySet<string> | null = null;
  private routeSelect: ReadonlySet<string> | null = null;
  // Account view: the objects lit by the hover and by the selection. The
  // layer reads them for scene-drawn stand-ins (an open VPC's slot).
  private litHover: ReadonlySet<string> | null = null;
  private litSelect: ReadonlySet<string> | null = null;
  // The hovered / selected object itself, and the peered VPCs, per kind.
  private toneHover: { self: string | null; peers: ReadonlySet<string> } = { self: null, peers: new Set() };
  private toneSelect: { self: string | null; peers: ReadonlySet<string> } = { self: null, peers: new Set() };
  // Account view: the security objects on show, and the one under the pointer.
  private security: SecurityFocus | null = null;
  private securityHot: SecurityKind | null = null;
  // Overview: the toolbar search query (lower case, "" for none). Core cards
  // whose title or account id contain it get the search border.
  private search = "";
  private openPrimary: string | null = null;
  private seq = 0;
  private listener: (() => void) | null = null;
  private rows: GraphRows | null = null;
  private rowsCy: Core | null = null;

  // The board's rows, read once per graph: a selector over the whole graph
  // scans thousands of elements, and the hot paths only ever need these.
  graphRows(cy: Core): GraphRows {
    if (!this.rows || this.rowsCy !== cy) {
      this.rowsCy = cy;
      const all = cy.nodes(
        `.TransitGateway, .VpcPort, .CustomerGateway, .VpnGateway, ${DX_ROW_SEL}, ${INGRESS_ROW_SEL}`,
      );
      this.rows = {
        all,
        tgws: all.filter(".TransitGateway"),
        backbones: all.filter(".TransitGateway, .VpcPort"),
        ingress: all.filter(INGRESS_ROW_SEL),
        shields: all.filter(".ShieldTier"),
        relations: cy
          .edges(".board-link")
          .toArray()
          .filter((e) => RELATION_KINDS.has(String(e.data("linkKind") ?? "")))
          .map((e) => ({ a: e.source().id(), b: e.target().id(), linkKind: String(e.data("linkKind")) })),
        protects: cy
          .edges(".board-link")
          .toArray()
          .filter((e) => e.data("linkKind") === "protect")
          .map((e) => ({ a: e.source(), b: e.target() })),
      };
    }
    return this.rows;
  }

  // The AccountRegionBoxes on show: one per group key.
  setGroupFocus(kind: "hover" | "select", keys: ReadonlySet<string> | null): void {
    const now = kind === "hover" ? this.groupHover : this.groupSelect;
    if (sameSet(now, keys)) return;
    if (kind === "hover") this.groupHover = keys;
    else this.groupSelect = keys;
    this.touch();
  }

  setRouteFocus(kind: "hover" | "select", pairs: ReadonlySet<string> | null): void {
    const now = kind === "hover" ? this.routeHover : this.routeSelect;
    if (sameSet(now, pairs)) return;
    if (kind === "hover") this.routeHover = pairs;
    else this.routeSelect = pairs;
    this.touch();
  }

  setObjectsLit(
    kind: "hover" | "select",
    ids: ReadonlySet<string> | null,
    self: string | null = null,
    peers: ReadonlySet<string> = new Set(),
  ): void {
    const now = kind === "hover" ? this.litHover : this.litSelect;
    const tone = kind === "hover" ? this.toneHover : this.toneSelect;
    if (sameSet(now, ids) && tone.self === self && sameSet(tone.peers, peers)) return;
    if (kind === "hover") {
      this.litHover = ids;
      this.toneHover = { self, peers };
    } else {
      this.litSelect = ids;
      this.toneSelect = { self, peers };
    }
    this.touch();
  }

  objectLit(id: string): boolean {
    return !!this.litHover?.has(id) || !!this.litSelect?.has(id);
  }

  // How a lit object is drawn: the object itself in the full lit colours,
  // a peered VPC two steps lighter, anything else on the path one step.
  objectTone(id: string): "self" | "path" | "peer" | null {
    let best: "self" | "path" | "peer" | null = null;
    for (const [ids, tone] of [
      [this.litHover, this.toneHover],
      [this.litSelect, this.toneSelect],
    ] as const) {
      if (!ids?.has(id)) continue;
      if (tone.self === id) return "self";
      const t = tone.peers.has(id) ? "peer" : "path";
      if (best !== "path") best = t;
    }
    return best;
  }

  routeFocus(): ReadonlySet<string> | null {
    return this.routeHover ?? this.routeSelect;
  }

  setBoardLit(ids: ReadonlySet<string> | null): void {
    if (sameSet(this.boardLit, ids)) return;
    this.boardLit = ids;
    this.touch();
  }

  // The lit keys the DX table's paths are drawn from, in either view.
  dxFocus(): ReadonlySet<string> | null {
    return this.accountFrame ? this.routeFocus() : this.boardLit;
  }

  // Customer Networks' number: every range on the page, or how many of them
  // the lit path reaches. Empty when none of them is known.
  networksCount(): { text: string; lit: boolean } {
    const total = new Set(this.dxNetworks.flatMap((n) => n.cidrs)).size;
    const focus = this.dxFocus();
    const lit = !!focus && [...focus].some((k) => k.startsWith("dxlink|"));
    if (total === 0) return { text: "", lit };
    if (!lit) return { text: String(total), lit };
    const on = new Set(this.dxNetworks.filter((n) => focus!.has(n.key)).flatMap((n) => n.cidrs)).size;
    return { text: on === 0 ? "" : `${on} of ${total}`, lit };
  }

  setFlows(ids: ReadonlySet<string>): void {
    if (ids.size === 0 && this.flows.size === 0) return;
    this.flows = ids;
    this.touch();
  }

  flowsOn(): ReadonlySet<string> {
    return this.flows;
  }

  // The same selection again is no change: the objects do not turn twice.
  setSecurityFocus(focus: SecurityFocus | null): void {
    if (this.security && focus && this.security.ownerId === focus.ownerId && this.security.kinds.join() === focus.kinds.join()) {
      Object.assign(this.security, focus);
      return;
    }
    if (this.security === focus) return;
    this.security = focus;
    this.securityHot = null;
    this.touch();
  }

  securityFocus(): SecurityFocus | null {
    return this.security;
  }

  setSecurityHover(kind: SecurityKind | null): void {
    if (kind === this.securityHot) return;
    this.securityHot = kind;
    this.touch();
  }

  securityHover(): SecurityKind | null {
    return this.securityHot;
  }

  // Where the layout put an object: beside this VPC's open container.
  securitySlot(kind: SecurityKind, vpcId: string): SceneItem | null {
    return this.board.find((i) => i.hasClass(SECURITY_SLOT_CLASS) && i.data("kind") === kind && i.data("vpcId") === vpcId) ?? null;
  }

  setSearch(query: string): void {
    const q = query.trim().toLowerCase();
    if (q === this.search) return;
    this.search = q;
    this.touch();
  }

  searchHit(item: SceneItem): boolean {
    if (!this.search || !item.cls.has("core-card")) return false;
    return `${String(item.data("cgwLabel") ?? "")} ${String(item.data("accountId") ?? "")}`
      .toLowerCase()
      .includes(this.search);
  }

  // The core card the user opened (not the cards that open with it).
  setOpenPrimary(key: string | null): void {
    if (key === this.openPrimary) return;
    this.openPrimary = key;
    this.touch();
  }

  primaryOpen(item: SceneItem): boolean {
    return (
      this.openPrimary !== null &&
      item.cls.has("core-card") &&
      item.data("open") === true &&
      String(item.data("cardKey") ?? "") === this.openPrimary
    );
  }

  groupFocus(): ReadonlySet<string> | null {
    return this.groupHover ?? this.groupSelect;
  }

  // The row cache if it has been read, without needing the graph.
  cachedRows(): GraphRows | null {
    return this.rows;
  }

  // New data: the row cache is rebuilt on the next read.
  forgetGraph(): void {
    this.rows = null;
  }

  // Called whenever something drawn changed. The canvas layer schedules a frame.
  onChange(listener: (() => void) | null): void {
    this.listener = listener;
  }

  touch(): void {
    this.listener?.();
  }

  clear(part: Part): void {
    if (part === "board") this.board = [];
    else this.ingress = [];
    this.folded = { ...this.folded, [part]: new Map() };
    this.touch();
  }

  fold(wireKey: string, x: number, y: number, w: number, h: number, part: Part = "board"): void {
    this.folded[part].set(wireKey, { x, y, w, h });
  }

  folds(): ReadonlyMap<string, WireFold> {
    return new Map([...this.folded.board, ...this.folded.ingress]);
  }

  add(
    part: Part,
    x: number,
    y: number,
    w: number,
    h: number,
    classes: string,
    data: Record<string, unknown> = {},
  ): SceneItem {
    const item = new SceneItem(this, `${part}::${this.seq++}`, x, y, w, h, classes, data);
    (part === "board" ? this.board : this.ingress).push(item);
    return item;
  }

  all(): SceneItem[] {
    return this.ingress.length === 0 ? this.board : [...this.board, ...this.ingress];
  }

  // `.a.b, .c` -- every class of one alternative must be present.
  nodes(selector: string): SceneItem[] {
    const alternatives = selector
      .split(",")
      .map((alt) => alt.trim().split(".").filter((c) => c))
      .filter((alt) => alt.length > 0);
    return this.all().filter((item) => alternatives.some((alt) => alt.every((c) => item.cls.has(c))));
  }
}

// The smallest item that contains the point; ties go to the nearest centre.
// Region identity stays `data.regionName`, never the pill text.
export function pickTightest(items: readonly SceneItem[], x: number, y: number): SceneItem | null {
  let best: SceneItem | null = null;
  let bestArea = Infinity;
  let bestDist = Infinity;
  for (const item of items) {
    if (!item.contains(x, y)) continue;
    const area = item.w * item.h;
    const dist = (item.x - x) ** 2 + (item.y - y) ** 2;
    if (best == null || area < bestArea - 0.5 || (Math.abs(area - bestArea) <= 0.5 && dist < bestDist)) {
      best = item;
      bestArea = area;
      bestDist = dist;
    }
  }
  return best;
}

function sameSet(a: ReadonlySet<string> | null, b: ReadonlySet<string> | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.size !== b.size) return false;
  for (const k of a) if (!b.has(k)) return false;
  return true;
}
