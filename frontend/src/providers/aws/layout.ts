import type { Core, EdgeSingular, NodeCollection, NodeSingular } from "cytoscape";

import { DETAIL_DOCK_W } from "../../detailWindow";
import { SECURITY_SLOT_CLASS, type SecurityKind } from "./securityObjects";
import {
  DetailViewRoutingTierRule,
  DetailViewTierRule,
  FLOW_CLASS,
  GRID_N,
  GROUP_CLASS,
  GROUP_ACCOUNT_CLASS,
  GROUP_REGION_CLASS,
  MAIN_BACKBONE,
  INGRESS_BACKBONE,
  ROUTING_TIER_TITLE,
  TIER_BAND_CLASS,
  VPC_TIER_TITLE,
  detailTierOf,
  flowPath,
  ACCOUNT_LINES,
  LINE_ROW,
  LINE_SIDE,
  ROUTE_LIT_CLASS,
  routePath,
  type LineKind,
  type RouteAnchor,
  subnetFlowPath,
  gridRect,
  natIgwRouteId,
  planAccountBoard,
  regionIndexOf,
  runs,
  splitSides,
  subnetFlowId,
  titleColumnX,
  type AccountBoardMetrics,
  type AccountBoardObject,
  type DetailViewGridRegion,
  type FlowKind,
} from "./accountBoard";
import { BoardScene, INGRESS_ROW_SEL } from "./boardScene";
import { cardHeadRule } from "./cardRules";
import { SHARED_TIER_TITLE, VPC_ONLY_TIER_TITLE } from "./litRules";
import { chooseFill, fillLines, heldLines, PACKAGE_TIERS } from "./packageFill";
import { DX_LINK, DX_TABLE_LABELS, dxLinkKey, dxPublicKey, NETWORKS_ID, type DxNetwork } from "./directConnect";
import {
  detailDxFrame,
  detailDxReserve,
  DX_LIT_CLASS,
  DX_PITCH,
  overviewDxHeight,
  overviewDxWidth,
  planDetailDx,
  planOverviewDx,
  type CoreRail,
  type DxPlan,
  type DxTableLink,
  type DxTableRow,
} from "./dxTable";
import {
  DETAIL_INGRESS_CLASS,
  SHIELD_LABEL,
  ingressLinkAllowed,
  type DetailIngressColumn,
  type DetailIngressGroup,
  type DetailIngressStartRef,
} from "./detailIngress";
import {
  ACCT_CELL_W,
  ACCT_ICON_SIZE,
  ACCT_PLATE_GAP,
  ACCT_PLATE_H,
  ACCT_PLATE_W,
  INGRESS_TILE,
  VPC_ICON_SIZE,
  VPC_TILE_PAD,
  AZ_BOX_PAD,
  CGW_BOX_H,
  CGW_BOX_W,
  CHIP_H,
  CHIP_W,
  SHIELD_W,
  cgwBoxHeight,
} from "../../style";

export interface ChipBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  // Backbone x, and the y span of the vertical drawn with the board. The load
  // balancer card sits to the left of spineX and may extend the vertical.
  spineX?: number;
  spineY1?: number;
  spineY2?: number;
  boardTop?: number;
}

export interface LbCardFrame {
  spineX: number;
  spineY1?: number;
  spineY2?: number;
  boardTop: number;
}

// Deterministic layout spacing (world units, labels included).
const GAP_X = 55; // horizontal margin between sibling objects
const GAP_Y = 90; // vertical margin between layers/rows
const REGION_GAP = 110; // gap between adjacent region containers
export const LAYOUT_ANIM_MS = 600; // duration for animated re-layouts on select/expand

// Chipset overview geometry (the initial board page). Gateway tiers stack from
// the outside world down to the shared transit gateways. Bands between tiers
// carry the bus. Object sizes themselves live in style.ts.
const CHIP_STUB = 18; // clearance between a shelf edge and the band beside it
const BUS_LINES = 1; // one vertical line and one horizontal line per band
const BUS_PITCH = 6; // spacing between bus traces
export const TRACE_W = 2; // trace thickness
export const VIA_D = 7; // via pad diameter where a band crosses the bus
export const ROUTE_W = 8; // thickness of a lit route (every kind is the same weight)
const BOARD_PAD = 40; // slack around the board before a chip focus is dropped
export const FIT_PAD = 45; // viewport padding kept around the whole graph by fit()
// With a card open the board may use this much of the bottom margin, so its top
// can stay where the closed board has it.
export const OPEN_FIT_SPARE = 24;
// Overview spacing, in board units. One unit is the width of an account card
// that holds one region with one object (`boardUnit`). The ingress table is
// two units wide (two objects per row, see placeLoadBalancerTier) and keeps
// a fifth of a unit from the canvas's left edge; the board keeps a fifth of
// a unit from its right edge. Fit includes both, whether a side panel is open or not.
export const INGRESS_TABLE_UNITS = 2;
// Between two objects stacked in one region column: room for both protection
// rings (outline 4 + offset 3 each) side by side without touching.
const ROW_STACK_GAP = 16;
// The open card's expander: line width and bullet diameter.
const EXPANDER_W = 3;
const EXPANDER_DOT = 16;
export const EDGE_MARGIN_UNITS = 0.2;
// The ddos-protection table, between the margin and the ingress table. It is
// reserved whether or not it holds anything, so a reveal never moves the board.
const DDOS_GAP = 24;
// Objects placeLoadBalancerCard puts on the reserved left side. The overview
// walk includes every node with this class for the lit account. A node with
// a region still has to match that region. The stylesheet repeats this name;
// style.ts cannot import layout.ts.
export const LEFT_RESERVE_CLASS = "left-reserve";
// Core scratch key: the ingress column of the account view with each VPC open.
export const INGRESS_RESERVE = "_ingressReserve";

// Route end for an ingress account card as a whole. A collapsed core card's
// hover lights routes to the card's edge, never to the objects in it.
export function ingressCardRouteId(cardKey: string): string {
  return `ingress-card|${cardKey}`;
}

// Route start for an ingress region card as a whole: a hover or click on the
// region lights the card and this route, not the objects in it.
export function ingressRegionRouteId(cardKey: string): string {
  return `ingress-region|${cardKey}`;
}

// Where an ingress region card's own route leaves it: the lead of its
// top-right object, taken from the region's right edge or bottom.
type IngressRegionExit = { key: string; region: string; rightX: number; bottom: number; leadId: string };
// Left-side rows that are not revealed. They stay `display: element` on the
// overview and are transparent and 1px instead: a `display` change makes
// Cytoscape re-sort every element in the graph, on every hover reveal.
export const INGRESS_OFF_CLASS = "lr-off";
// Where tucked and unrevealed rows wait. Cytoscape skips drawing anything
// outside the viewport after one box test, so parked rows cost nothing per
// frame, while they stay `:visible` for the layout.
export const PARKED = { x: -100000, y: -100000 };
// Account cards still wrap inside the core table. A row holds at most this many
// units of a one-region, one-object account card (oneObjectUnitWidth).
export const MAX_ACCOUNT_CARDS_PER_ROW = 10;
const BOARD_SPINE = 28; // idle vertical, left of the tier, included in the fitted box
const CARD_TOGGLE_D = 26; // expand / collapse button in a core-table card title
const CARD_TOGGLE_TALL_D = 34; // the same button on a tall title strip (`tallHead`)
// An open card on a `tallHead` tier (cardRules.ts) has a title strip taller
// by LAUNCH_HEAD_TITLES title lines, so its title, toggle and launch tab still
// read once the board is fitted. The launch tab, on `launch` tiers, is a
// handle attached to the card's right edge, LAUNCH_W_RATIO times the strip
// height wide; the open card is kept that much narrower so both fit the tier.
const LAUNCH_W_RATIO = 2.7;
const LAUNCH_HEAD_TITLES = 1.6;

// Extra title-strip height of an open card on this tier.
function launchHeadExtra(tier: string, m: CgwMetrics): number {
  return cardHeadRule(tier).tallHead ? Math.round(m.titleH * LAUNCH_HEAD_TITLES) : 0;
}

// The launch tab's size on this tier: the title band of an open card, and
// its width. Zero on a tier without one.
function launchSize(tier: string, m: CgwMetrics): { w: number; h: number } {
  if (!cardHeadRule(tier).launch) return { w: 0, h: 0 };
  const h = m.insetY + m.titleH + launchHeadExtra(tier, m);
  return { w: Math.round(h * LAUNCH_W_RATIO), h };
}

// Account view ingress column (detailIngress.ts): gap to the VPC region
// box or the open VPC on its right (the ingress backbone runs down its
// middle), and between two of its objects: one name plate's height at most.
// A Shield object sits SHIELD_LINK left of the object it stands beside.
const INGRESS_COL_GAP = 40;
export const INGRESS_ROW_GAP = ACCT_PLATE_H;
const INGRESS_STEP = INGRESS_TILE + INGRESS_ROW_GAP;
const SHIELD_LINK = 14;
// A container's side padding around its objects.
export const INGRESS_BOX_PAD = 12;
// Account view: the space between a tier's last network line and the next
// tier. A transit gateway's toggle is the VPC toggle (VPC_TOGGLE_D).
const ACCT_TIER_GAP = 24;
const ACCT_STUB = 14; // plate bottom to the row's network line
// The MainBackbone down the middle of the core table: parallel lines closer
// together than any other wiring, centred in its grid columns.
const ACCT_BUS_LINES = 3;
// Between two account view columns of one account; twice this between two
// accounts. Wide enough for the account and region rectangles to stay apart.
const ACCT_COL_GAP = 16;
const ACCT_BUS_PITCH = 6;
// The tier title column at the far left, and its distance to the objects.
const ACCT_TITLE_W = 240;
const ACCT_TITLE_H = 24;
const ACCT_TITLE_GAP = 24;
// Above each row of icons: where the rectangles' labels sit.
const ACCT_GROUP_HEAD = 30;
// VPC tier: its connection line sits this far under the tier's top, and a
// region rectangle's top edge this far under the line (a stub plus half a
// label).
const VPC_LINE_INSET = 8;
const VPC_REGION_DROP = 22;
// Inside an expanded VPC: between siblings in a row, between zones, from the
// spine to the nearest VPC-level object, and from a row's labels down to the
// next row (room for that row's connection line and leads).
const COL_GAP = 14;
const VPC_ZONE_GAP = 24;
const VPC_SPINE_GAP = 20;
// A connection line sits this far above the tops it feeds.
const VPC_LINE_RISE = 20;
// A route table's two leads (egress, then ingress) either side of its centre.
const VPC_LEAD_PAIR = 5;
// Pitch of an open VPC's wiring bundle: its spine lines, the lines above each
// zone row, and each subnet's leads.
const VPC_BUNDLE_PITCH = 6;
// The zone's under bus: this far under its objects (labels included).
const AZ_UNDER_GAP = 10;
// A VPC's row place while it is open: the icon, with two name lines under it.
export const VPC_SLOT_W = 120;
export const VPC_NAME_LINE = 12;
// The open / close toggle under each VPC's name, and the tracker's drop from
// it to the container.
const VPC_TOGGLE_D = 22;
const VPC_TOGGLE_GAP = 6;
const VPC_TRACK_GAP = 44;
// A region rectangle's inset around its VPCs.
export const VPC_REGION_PAD = 18;
// A peer account's rectangle around its region rectangles. The VPC tier drops
// by as much while it has peers, so the account's label clears the line above.
export const PEER_ACCOUNT_PAD = 18;
// Screen pixels each block keeps clear inside its grid cells.
const GRID_PAD = 12;
// The security objects right of an open VPC's container, a collapsed VPC
// tile's size each: the gap to the container and between the two. The upper
// place is the security groups', the lower one the network ACL's.
const SECURITY_SIZE = VPC_ICON_SIZE + 2 * VPC_TILE_PAD;
const SECURITY_GAP = 16;
const SECURITY_STEP = 34;
const SECURITY_ROOM = SECURITY_GAP + SECURITY_SIZE;
// The least the open container reaches right of the backbone when it slides
// left to make that room: the backbone still comes down inside it.
const SPINE_KEEP = 40;
// An open VPC's container with the internet gateway under it, at its tallest.
// Subnets are always one row, so only a missing gateway row makes it shorter.
const OPEN_VPC_H = 326;
// From its outer subnets to the container's edge, zone box included.
const OPEN_VPC_SIDE = 74;
// Below this canvas width the docked detail window takes most of the page,
// and no room is kept beside it.
const DOCK_MIN_CANVAS_W = 1100;
// Class of every object on the account view's board and ingress table. The
// stylesheet repeats this name; style.ts cannot import layout.ts.
export const ACCOUNT_OBJ_CLASS = "acct-obj";

// Where one object meets the board wires: its border, the vertical its lead
// joins, and the row or tier line that vertical reaches.
interface Rail {
  borderX: number;
  midY: number;
  vx: number;
  lineY: number;
}

// One route between two objects along the wires already drawn: each lead, the
// vertical, then the row line and the spine. Axis-aligned, so it cannot cut
// across a card.
function joinRows(
  seg: (x1: number, y1: number, x2: number, y2: number, role: string) => void,
  a: Rail,
  b: Rail,
  spineX: number,
): void {
  seg(a.borderX, a.midY, a.vx, a.midY, "a-lead");
  seg(b.borderX, b.midY, b.vx, b.midY, "b-lead");
  const sameRow = Math.abs(a.lineY - b.lineY) < 1;
  if (sameRow && Math.abs(a.vx - b.vx) < 1) {
    seg(a.vx, a.midY, a.vx, b.midY, "a-drop");
    return;
  }
  // An end whose lead meets the backbone itself joins it at its own height.
  // Going down to its row line first would leave the backbone lit between the
  // object and that line.
  const aOnSpine = Math.abs(a.vx - spineX) < 1;
  const bOnSpine = Math.abs(b.vx - spineX) < 1;
  if (!aOnSpine) seg(a.vx, a.midY, a.vx, a.lineY, "a-drop");
  if (!bOnSpine) seg(b.vx, b.midY, b.vx, b.lineY, "b-drop");
  if (sameRow && !aOnSpine && !bOnSpine) {
    seg(a.vx, a.lineY, b.vx, b.lineY, "a-row");
    return;
  }
  if (!aOnSpine) seg(a.vx, a.lineY, spineX, a.lineY, "a-row");
  if (!bOnSpine) seg(b.vx, b.lineY, spineX, b.lineY, "b-row");
  seg(spineX, aOnSpine ? a.midY : a.lineY, spineX, bOnSpine ? b.midY : b.lineY, "spine");
}

// A relation route is lit from its own two ends, or while both are on the
// lit path. It is drawn in the path orange.
const RELATION_CLASS = "chip-relation";

/**
 * Pack each expanded VPC around its spine (the centre line, where the
 * backbone runs down): one row of subnets across the zones, split at its
 * middle subnet, and each zone's NAT gateways hung under its box, touching
 * it, centred on it. The internet gateway is outside the VPC's box and is
 * placed by the account view once the box is in its final place.
 */
export function packInteriors(visible: NodeCollection, bundle: number, spineW: number): void {
  const bundleW = (bundle - 1) * VPC_BUNDLE_PITCH;
  // Objects keep this far from the spine (the backbone lines carried on
  // down the middle, `spineW` wide) on either side.
  const clear = spineW / 2 + VPC_SPINE_GAP;
  visible.filter(".Vpc").forEach((vpc) => {
    if (vpc.data("collapsed")) return;
    // Re-assert that an expanded VPC's whole subtree is shown before packing,
    // so AZ boxes and their objects are always visible when the VPC is open.
    vpc.descendants().style("display", "element");
    // Room inside the top edge for the bundle (style.ts reads it).
    if (vpc.data("bundleH") !== bundleW) vpc.data("bundleH", bundleW);
    const byName = (a: NodeSingular, b: NodeSingular) =>
      String(a.data("displayLabel") ?? "").localeCompare(String(b.data("displayLabel") ?? ""));
    const azBoxes = (vpc.children(".AvailabilityZone:visible").toArray() as NodeSingular[]).sort(byName);

    const anchorX = vpc.position("x");
    let nextTop = vpc.position("y");
    // A leaf's place is as wide as its name when the name is the wider one.
    // A NAT's name sits on a core-table plate, so its place is the plate's.
    const widthOf = (k: NodeSingular) =>
      Math.max(k.outerWidth(), k.boundingBox({ includeLabels: true }).w, k.hasClass("NatGateway") ? ACCT_PLATE_W : 0);
    // NAT gateways are children of the VPC, drawn under their zone.
    const nats = vpc.children(".NatGateway:visible").toArray() as NodeSingular[];
    if (azBoxes.length === 0) {
      nats.forEach((n, i) => n.position({ x: anchorX + i * (widthOf(n) + COL_GAP), y: nextTop }));
      spineAt(vpc, anchorX);
      return;
    }

    // One row of subnets across the zones (privates, then publics, in each zone), split at
    // its middle subnet like every other row: the spine runs down the gap
    // between the two middle subnets, wherever that is.
    // Privates first, publics next, each by name: one kind sits together.
    const isPub = (k: NodeSingular) => (k.data("isPublic") === true ? 1 : 0);
    const rows = azBoxes.map((az) =>
      (az.children(":visible").toArray() as NodeSingular[]).sort((a, b) => isPub(a) - isPub(b) || byName(a, b)),
    );
    const all = rows.flat();
    if (all.length > 0) {
      const { xs, splitAt } = subnetRow(rows, widthOf, clear);
      const dx = anchorX - splitAt;
      all.forEach((k, j) => k.position({ x: xs[j] + dx, y: nextTop + k.outerHeight() / 2 }));
    }
    // Each zone's NAT gateways under its box: touching it, centred on it.
    for (const az of azBoxes) {
      const own = nats.filter((n) => n.data("natAz") === az.id()).sort(byName);
      if (own.length === 0) continue;
      const box = az.boundingBox({ includeLabels: false });
      const w = own.reduce((sum, n) => sum + widthOf(n), 0) + COL_GAP * (own.length - 1);
      let x = (box.x1 + box.x2) / 2 - w / 2;
      for (const n of own) {
        n.position({ x: x + widthOf(n) / 2, y: box.y2 + n.outerHeight() / 2 });
        x += widthOf(n) + COL_GAP;
      }
    }
    spineAt(vpc, anchorX);
  });
}

// Leaf centres of an open VPC's subnet row from x = 0, and the spine's place in
// it: the gap between the two middle subnets.
function subnetRow(rows: NodeSingular[][], widthOf: (k: NodeSingular) => number, clear: number): { xs: number[]; splitAt: number; w: number } {
  const count = rows.reduce((n, row) => n + row.length, 0);
  const split = Math.ceil(count / 2);
  const xs: number[] = [];
  let x = 0;
  let splitAt = 0;
  rows.forEach((row, zi) => {
    row.forEach((k, ki) => {
      if (xs.length > 0) {
        // Two zones keep both boxes' padding and the zone gap between them.
        let gap = ki === 0 && zi > 0 ? 2 * AZ_BOX_PAD + VPC_ZONE_GAP : COL_GAP;
        if (xs.length === split) {
          gap = Math.max(gap, 2 * clear);
          splitAt = x + gap / 2;
        }
        x += gap;
      }
      const w = widthOf(k);
      xs.push(x + w / 2);
      x += w;
    });
  });
  // A lone object (or an odd one out) sits left of the spine.
  if (split === count) splitAt = x + clear;
  return { xs, splitAt, w: x };
}

// The reach either side of the spine that a VPC's container has once open,
// read without opening it.
function openReachOf(vpc: NodeSingular): { left: number; right: number } {
  const byName = (a: NodeSingular, b: NodeSingular) =>
    String(a.data("displayLabel") ?? "").localeCompare(String(b.data("displayLabel") ?? ""));
  const rows = (vpc.children(".AvailabilityZone").toArray() as NodeSingular[])
    .sort(byName)
    .map((az) => az.children().toArray() as NodeSingular[]);
  const { splitAt, w } = subnetRow(rows, (k) => k.outerWidth() + 2, ((ACCOUNT_LINES - 1) * ACCT_BUS_PITCH) / 2 + VPC_SPINE_GAP);
  return { left: splitAt + OPEN_VPC_SIDE, right: Math.max(0, w - splitAt) + OPEN_VPC_SIDE };
}

// Where the spine sits from the open container's left edge, for packVpcTier.
function spineAt(vpc: NodeSingular, x: number): void {
  vpc.scratch("_spineDx", x - vpc.boundingBox({ includeLabels: true }).x1);
}

// One overview tier per gateway type, and one for the account-owned transit
// gateways. A tier is a title and a line, not a box. Account cards run left to
// right from the left edge and wrap at the tier width, and once the row would
// pass MAX_ACCOUNT_CARDS_PER_ROW units of a one-region, one-object card.
// Region cards wrap inside an account when the next region would pass the
// tier width. Each region column holds two objects that touch vertically.
// Sibling columns keep CGW_COL_GAP. Gaps follow the painted object box, and
// the step between boxes is that painted size (style size plus Cytoscape
// padding on both sides).
const CGW_PER_COL = 2;
const CGW_PILL_H = 26;
const CGW_TIER_TITLE = 36;
const CGW_COL_GAP = 48; // left-to-right space between neighbouring object columns
const CGW_RACK_HEAD = CGW_TIER_TITLE + 16;
const CGW_RULE = 4;
const CGW_RACK_PAD_BOT = 18 + CGW_RULE + 16;

interface CgwMetrics {
  boxW: number;
  gapX: number;
  gapY: number;
  insetX: number;
  insetY: number;
  titleH: number;
  afterTitle: number;
  frameGap: number;
  boxH: number;
}

interface CgwRegionGroup {
  name: string;
  items: NodeSingular[];
  cols: number;
  w: number;
  h: number;
}

interface CgwAccountGroup {
  title: string;
  accountId: string;
  // Core-table card key (overviewCardKey). `open` cards show their regions;
  // a collapsed card is only its title, cw by ch.
  key: string;
  open: boolean;
  regions: CgwRegionGroup[];
  regionRows: CgwRegionGroup[][];
  regionRowHeights: number[];
  w: number;
  h: number;
  cw: number;
  ch: number;
}

// One horizontal line of cards in a tier. Rows are packed from collapsed
// widths. The rest of an open card's row (the card line) stays in place,
// with a placeholder where the open card was, and the open card takes a line
// of its own directly under it, at the tier's left edge. `x` is measured from the tier's left edge.
interface CgwLine {
  cards: { account: CgwAccountGroup; x: number }[];
  slots: { key: string; x: number; w: number }[];
  h: number;
}

interface CgwRackPlan {
  title: string;
  metrics: CgwMetrics;
  accounts: CgwAccountGroup[];
  // The cards line by line, open ones in their slot.
  rows: CgwAccountGroup[][];
  lines: CgwLine[];
  // Card row plus the side insets. The dark rule may be wider than this when
  // the wrap width is the thing that sets the tier.
  span: number;
  w: number;
  h: number;
}

// Last overview wrap, reused when a tray detail opens in place. A new canvas
// size or a full layout pass replaces it.
// `dxRight`: the right edge of the DX table, null without one.
let heldOverviewWrap: { w: number; canvasW: number; canvasH: number; dxRight: number | null } | null = null;

// Every board row is a `.tray-card`: CGW_BOX_W wide, padding 0, and a height
// that is a function of the open flag. Read the style constants, never the
// node's style: a style read per row per pass is what made the board slow.
function cgwPainted(n: NodeSingular): { w: number; h: number } {
  return { w: CGW_BOX_W, h: cgwBoxHeight(n) };
}

function cgwProps(n: NodeSingular): Record<string, unknown> {
  const node = n.data("node") as { properties?: Record<string, unknown> } | null;
  return node?.properties ?? {};
}

function cgwMetricsOf(nodes: NodeSingular[]): CgwMetrics {
  let boxW = CGW_BOX_W;
  let boxH = 0;
  for (const n of nodes) {
    const painted = cgwPainted(n);
    boxW = Math.max(boxW, painted.w);
    boxH = Math.max(boxH, painted.h);
  }
  if (boxH === 0) boxH = nodes.length > 0 ? cgwPainted(nodes[0]).h : CGW_BOX_W;
  const gap = (size: number) => Math.max(8, Math.round(size * 0.08));
  const inset = (size: number) => Math.max(12, Math.round(size * 0.06));
  // Space between the cards themselves. Objects in one region column keep
  // ROW_STACK_GAP, and sibling columns keep CGW_COL_GAP.
  const betweenCards = 2 * Math.max(12, Math.round(boxW * 0.06));
  return {
    boxW,
    gapX: 2 * gap(boxW),
    gapY: ROW_STACK_GAP,
    insetX: inset(boxW),
    insetY: inset(boxH),
    titleH: Math.max(22, Math.round(boxH * 0.42)),
    afterTitle: Math.max(8, Math.round(boxH * 0.16)),
    frameGap: betweenCards,
    boxH,
  };
}

// Width of an account card that holds one object column. A card with N
// columns is N of these placed end to end. Height stays the height of the
// objects actually stacked in the card.
function oneObjectUnitWidth(m: CgwMetrics): number {
  const regionW = m.boxW + CGW_COL_GAP + 2 * m.insetX;
  return regionW + 2 * m.insetX;
}

function spanUnits(n: number, unit: number, gap: number): number {
  if (n <= 0) return 0;
  return n * unit + Math.max(0, n - 1) * gap;
}

// N columns start as N one-object cards end to end. The region boxes are
// narrower than that, so the gap on the right can hold whole cards. Drop
// every full card that fits in that gap.
function accountRowWidth(row: CgwRegionGroup[], m: CgwMetrics): number {
  const unitW = oneObjectUnitWidth(m);
  const cols = row.reduce((sum, reg) => sum + reg.cols, 0);
  let width = Math.max(spanUnits(Math.max(cols, 1), unitW, m.frameGap), unitW);
  const step = unitW + m.frameGap;
  let startCol = 0;
  let right = 0;
  for (const reg of row) {
    right = Math.max(right, m.insetX + startCol * step + reg.w);
    startCol += reg.cols;
  }
  const extra = Math.floor((width - right) / unitW);
  if (extra > 0) width -= extra * unitW;
  return width;
}

function cgwColumns(items: NodeSingular[]): NodeSingular[][] {
  const columns: NodeSingular[][] = [];
  for (let i = 0; i < items.length; i += CGW_PER_COL) columns.push(items.slice(i, i + CGW_PER_COL));
  return columns;
}

function cgwColumnHeight(column: NodeSingular[], gapY: number): number {
  let h = 0;
  column.forEach((item, i) => {
    if (i > 0) h += gapY;
    h += cgwPainted(item).h;
  });
  return h;
}

function cgwColumnsSpan(n: number, boxW: number): number {
  if (n <= 0) return 0;
  return n * boxW + Math.max(0, n - 1) * CGW_COL_GAP;
}

function cgwRegionSize(region: CgwRegionGroup, m: CgwMetrics): { w: number; h: number; cols: number } {
  const columns = cgwColumns(region.items);
  const n = Math.max(1, columns.length);
  const boxes = columns.length === 0 ? m.boxH : Math.max(...columns.map((column) => cgwColumnHeight(column, m.gapY)));
  const head = region.name ? m.insetY + CGW_PILL_H + 10 : m.insetY;
  // A single column keeps a spine lane on the right. That lane is inside the
  // region, and it is not extra space between objects.
  const lane = n === 1 ? CGW_COL_GAP : 0;
  return {
    cols: n,
    w: cgwColumnsSpan(n, m.boxW) + lane + 2 * m.insetX,
    h: head + boxes + m.insetY,
  };
}

function cgwAccountGroups(
  nodes: NodeSingular[],
  m: CgwMetrics,
  regionMaxW: number,
  tier: string,
  openCards: ReadonlySet<string>,
): CgwAccountGroup[] {
  const byAccount = new Map<string, NodeSingular[]>();
  for (const n of nodes) {
    const p = cgwProps(n);
    const id = typeof p["accountId"] === "string" ? p["accountId"] : "";
    const alias = typeof p["accountAlias"] === "string" ? p["accountAlias"] : "";
    const key = id || alias || "unknown";
    const list = byAccount.get(key) ?? [];
    list.push(n);
    byAccount.set(key, list);
  }
  const accounts: CgwAccountGroup[] = [];
  for (const [key, items] of byAccount) {
    const p0 = cgwProps(items[0]);
    const id = typeof p0["accountId"] === "string" ? p0["accountId"] : "";
    const alias = typeof p0["accountAlias"] === "string" ? p0["accountAlias"] : "";
    const byRegion = new Map<string, NodeSingular[]>();
    for (const n of items) {
      const region = cgwProps(n)["region"];
      const name = typeof region === "string" ? region : "";
      const list = byRegion.get(name) ?? [];
      list.push(n);
      byRegion.set(name, list);
    }
    const regions = [...byRegion.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([name, regionItems]) => {
        const group: CgwRegionGroup = {
          name,
          items: regionItems.sort((a, b) =>
            String(a.data("trayLabel") ?? a.data("displayLabel") ?? "").localeCompare(
              String(b.data("trayLabel") ?? b.data("displayLabel") ?? ""),
            ),
          ),
          cols: 1,
          w: 0,
          h: 0,
        };
        const size = cgwRegionSize(group, m);
        group.cols = size.cols;
        group.w = size.w;
        group.h = size.h;
        return group;
      });
    // Regions sit left to right and wrap inside the account once the next
    // region would pass the tier width. The width is the drawn one: regions
    // stand on the card columns, so it is more than their own widths together.
    const cardMaxW = regionMaxW + 2 * m.insetX;
    const regionRows: CgwRegionGroup[][] = [];
    let line: CgwRegionGroup[] = [];
    for (const reg of regions) {
      if (line.length > 0 && accountRowWidth([...line, reg], m) > cardMaxW) {
        regionRows.push(line);
        line = [reg];
      } else {
        line.push(reg);
      }
    }
    if (line.length > 0) regionRows.push(line);
    const unitW = oneObjectUnitWidth(m);
    const regionRowHeights = regionRows.map((r) => Math.max(...r.map((reg) => reg.h)));
    let h = m.insetY + m.titleH + m.afterTitle + launchHeadExtra(tier, m);
    for (let i = 0; i < regionRows.length; i++) {
      if (i > 0) h += m.frameGap;
      h += regionRowHeights[i];
    }
    h += m.insetY;
    const innerW = Math.max(...regionRows.map((r) => accountRowWidth(r, m)), unitW);
    const cardKey = overviewCardKey("account", tier, id || key);
    accounts.push({
      title: alias || id || "Account",
      accountId: id || key,
      key: cardKey,
      open: openCards.has(cardKey),
      regions,
      regionRows,
      regionRowHeights,
      w: innerW,
      h,
      cw: unitW,
      ch: collapsedCardHeight(m),
    });
  }
  accounts.sort((a, b) => a.title.localeCompare(b.title));
  return accounts;
}

// A collapsed card is its title strip: the title line and an inset above and below.
function collapsedCardHeight(m: CgwMetrics): number {
  return 2 * m.insetY + m.titleH + 8;
}

const NO_OPEN_CARDS: ReadonlySet<string> = new Set();

function planCustomerGatewayRack(
  nodes: NodeSingular[],
  boardW: number,
  title: string,
  openCards: ReadonlySet<string> = NO_OPEN_CARDS,
): CgwRackPlan {
  const metrics = cgwMetricsOf(nodes);
  const inner = Math.max(boardW - 2 * metrics.insetX, metrics.boxW);
  const regionMaxW = Math.max(inner - 2 * metrics.insetX - launchSize(title, metrics).w, metrics.boxW);
  const accounts = cgwAccountGroups(nodes, metrics, regionMaxW, title, openCards);
  const unitW = oneObjectUnitWidth(metrics);
  const rows: CgwAccountGroup[][] = [];
  let row: CgwAccountGroup[] = [];
  let rowW = 0;
  let rowUnits = 0;
  for (const account of accounts) {
    const next = row.length === 0 ? account.cw : rowW + metrics.frameGap + account.cw;
    const cardUnits = unitW > 0 ? account.cw / unitW : 0;
    // Units are laid-out card width, not a count of cards. A card wider than
    // the limit still starts a row; the next card wraps.
    const rowFull = row.length > 0 && rowUnits + cardUnits > MAX_ACCOUNT_CARDS_PER_ROW;
    if (row.length > 0 && (rowFull || next > inner)) {
      rows.push(row);
      row = [account];
      rowW = account.cw;
      rowUnits = cardUnits;
    } else {
      row.push(account);
      rowW = next;
      rowUnits += cardUnits;
    }
  }
  if (row.length > 0) rows.push(row);
  return rackOfRows(title, metrics, accounts, rows, boardW);
}

function rackOfRows(
  title: string,
  metrics: CgwMetrics,
  accounts: CgwAccountGroup[],
  rows: CgwAccountGroup[][],
  boardW: number,
): CgwRackPlan {
  // Slots never move. An open card starts at the tier's left edge, as if it
  // were the first card of its row.
  const lines: CgwLine[] = [];
  for (const cards of rows) {
    const slots: { account: CgwAccountGroup; x: number }[] = [];
    let x = 0;
    for (const account of cards) {
      slots.push({ account, x });
      x += account.cw + metrics.frameGap;
    }
    const open = slots.filter((s) => s.account.open);
    const shut = slots.filter((s) => !s.account.open);
    if (shut.length > 0) {
      lines.push({
        cards: shut,
        slots: open.map((s) => ({ key: s.account.key, x: s.x, w: s.account.cw })),
        h: Math.max(...shut.map((s) => s.account.ch)),
      });
    }
    for (const s of open) {
      lines.push({
        cards: [{ account: s.account, x: 0 }],
        slots: [],
        h: s.account.h,
      });
    }
  }
  const lineRight = (line: CgwLine) =>
    Math.max(
      0,
      ...line.cards.map((c) => c.x + (c.account.open ? c.account.w : c.account.cw)),
      ...line.slots.map((s) => s.x + s.w),
    );
  const contentW = Math.max(0, ...lines.map(lineRight));
  const cardsH =
    lines.reduce((sum, line) => sum + line.h, 0) + Math.max(0, lines.length - 1) * metrics.frameGap;
  const span = contentW + 2 * metrics.insetX;
  return {
    title,
    metrics,
    accounts,
    rows,
    lines,
    span,
    w: Math.max(boardW, span),
    h: CGW_RACK_HEAD + cardsH + CGW_RACK_PAD_BOT,
  };
}

// Model units are not screen pixels. Fit zooms the left reserve, the board and
// the right margin into the canvas width and the height between the fit padding:
//   zoom = min(fitW / boxW, fitH / boxH)
// A wrap width of `fitW` fills the canvas only while width binds. When the stack
// is taller, height binds and the same width letterboxes. Widen the wrap until
// width binds again, the same conversion as a focused rack (`fitW * boxH / fitH`),
// then keep the smallest such width. Stop at one row of cards: a card is not
// stretched, and a tier with nothing left to put on the row stays at the screen
// width. Opening a tray detail reuses the width from the last full pass.
// A tier's last row line, from the tier's top. The line stays above the rule.
function lastLineOf(plan: CgwRackPlan): number {
  const gap = plan.metrics.frameGap;
  const rows = plan.lines.reduce((sum, line) => sum + line.h + gap, 0) - gap;
  return Math.min(CGW_RACK_HEAD + rows + Math.min(12, gap / 2), plan.h - 16 - CGW_RULE - 8);
}

// The board's height: the core tiers, or the DX table where it reaches lower.
function overviewHeight(plans: readonly CgwRackPlan[], bandGap: number, dxRows: readonly DxTableRow[]): number {
  const h = plans.reduce((sum, plan) => sum + plan.h, 0) + Math.max(0, plans.length - 1) * bandGap;
  if (dxRows.length === 0 || plans.length === 0) return h;
  return Math.max(h, dxReach(plans, bandGap, dxRows));
}

// The height the fit measures: down to the last row line, without the padding
// under it that `overviewHeight` counts.
function fittedHeight(plans: readonly CgwRackPlan[], bandGap: number, dxRows: readonly DxTableRow[]): number {
  const last = plans[plans.length - 1];
  const under = last.h - lastLineOf(last) - VIA_D / 2;
  const core = overviewHeight(plans, bandGap, []) - under;
  return dxRows.length === 0 ? core : Math.max(core, dxReach(plans, bandGap, dxRows));
}

// How far down the DX table reaches, from the top of the board.
function dxReach(plans: readonly CgwRackPlan[], bandGap: number, dxRows: readonly DxTableRow[]): number {
  let top = 0;
  let end = 0;
  plans.forEach((plan, i) => {
    if (i === 0 || plan.title !== VPC_ONLY_TIER_TITLE) end = top + lastLineOf(plan);
    top += plan.h + bandGap;
  });
  const level = lastLineOf(plans[0]);
  return level + overviewDxHeight(dxRows, end - level);
}

// The DX table's objects among some nodes, and the links between shown ones.
function dxRowsOf(nodes: readonly NodeSingular[]): DxTableRow[] {
  return nodes
    .filter((n) => DX_TABLE_LABELS.includes(String(n.data("nodeLabel"))))
    .map((n) => {
      const p = cgwProps(n);
      const text = (v: unknown) => (typeof v === "string" ? v : "");
      return {
        id: n.id(),
        kind: String(n.data("nodeLabel")),
        accountId: text(p["accountId"]),
        account: text(p["accountAlias"]) || text(p["accountId"]) || "unknown",
        region: text(p["region"]),
        name: text(p["name"]) || n.id(),
      };
    });
}

function dxLinksOf(cy: Core, shown: (id: string) => boolean): (DxTableLink & { networks: DxNetwork[] })[] {
  return cy
    .edges(`.board-link[linkKind = "${DX_LINK}"]`)
    .map((e) => ({
      source: e.source().id(),
      target: e.target().id(),
      inferred: ((e.data("carries") as string[] | undefined) ?? []).length > 0,
      networks: (e.data("networks") as DxNetwork[] | undefined) ?? [],
    }))
    .filter((l) => shown(l.source) && shown(l.target));
}

// Puts a planned DX table on the board: objects, wiring, lit paths.
function placeDxTable(cy: Core, scene: BoardScene, plan: DxPlan, links: readonly { source: string; target: string; networks: DxNetwork[] }[]): void {
  for (const it of plan.items) scene.add("board", it.x, it.y, it.w, it.h, `chip-deco ${it.cls}`, it.data);
  for (const f of plan.folds) scene.fold(f.key, f.x, f.y, f.w, f.h);
  for (const [id, pos] of plan.positions) {
    const n = cy.getElementById(id);
    // A data write costs a style pass, so only a changed height is written.
    if (id === NETWORKS_ID && n.data("boxH") !== plan.networksH) n.data("boxH", plan.networksH);
    n.position(pos);
  }
  for (const [id, key] of plan.rowGroup) scene.rowGroup.set(id, key);
  for (const lit of plan.lits) {
    const xs = lit.points.map((p) => p[0]);
    const ys = lit.points.map((p) => p[1]);
    const x1 = Math.min(...xs);
    const x2 = Math.max(...xs);
    const y1 = Math.min(...ys);
    const y2 = Math.max(...ys);
    scene.add("board", (x1 + x2) / 2, (y1 + y2) / 2, x2 - x1 + 24, y2 - y1 + 24, `chip-deco ${DX_LIT_CLASS}`, { key: lit.key, lit });
  }
  scene.dxNetworks = links.map((l) => ({
    key: l.source === NETWORKS_ID ? dxPublicKey(l.target) : dxLinkKey(l),
    cidrs: l.networks.map((n) => n.cidr),
  }));
}

function overviewTierWidth(
  canvasW: number,
  canvasH: number,
  trays: { title: string; items: NodeSingular[] }[],
  dxRows: readonly DxTableRow[],
  // Isolate measures the board with its open cards, so the wrap fills the
  // canvas with them. Otherwise the all-collapsed board sets the wrap.
  open: ReadonlySet<string> = NO_OPEN_CARDS,
): number {
  const bandGap = 2 * CHIP_STUB + (BUS_LINES - 1) * BUS_PITCH + TRACE_W;
  const overhang = BOARD_SPINE + VIA_D / 2;
  // The whole canvas is fitted: the left reserve, the board, and the right
  // margin, all in model units.
  const margins = leftReserveWidth() + rightMarginWidth() + overviewDxWidth(dxRows);
  const fitW = Math.max(1, canvasW);
  const fitH = Math.max(1, canvasH - 2 * FIT_PAD);
  const screenTier = Math.max(200, fitW - overhang - margins);
  if (trays.length === 0) return screenTier;

  const measure = (tierW: number) => {
    const plans = trays.map((tray) => planCustomerGatewayRack(tray.items, tierW, tray.title, open));
    const frameW = Math.max(tierW, ...plans.map((plan) => plan.w));
    return { boxW: frameW + overhang + margins, h: overviewHeight(plans, bandGap, dxRows) };
  };
  // Width binds when the fitted box is at least as wide, relative to its
  // height, as the padded canvas. The fitted row then spans the canvas.
  const fills = (tierW: number) => {
    const box = measure(tierW);
    return box.boxW * fitH >= fitW * Math.max(box.h, 1);
  };
  if (fills(screenTier)) return screenTier;

  const natural = Math.max(
    ...trays.map((tray) => planCustomerGatewayRack(tray.items, 1e9, tray.title, open).span),
  );
  const cap = Math.max(screenTier, natural);
  if (!fills(cap)) return cap;

  let lo = screenTier;
  let hi = cap;
  for (let i = 0; i < 24 && hi - lo > 0.5; i++) {
    const mid = (lo + hi) / 2;
    if (fills(mid)) hi = mid;
    else lo = mid;
  }
  return hi;
}

function propAccountId(n: NodeSingular): string {
  const id = cgwProps(n)["accountId"];
  return typeof id === "string" ? id : "";
}

function lbSortKey(n: NodeSingular): string {
  const p = cgwProps(n);
  const name = p["name"];
  if (typeof name === "string" && name.trim()) return name;
  const arn = p["lbArn"];
  if (typeof arn === "string" && arn) return arn;
  return String(n.data("displayLabel") ?? n.id());
}

function apiSortKey(n: NodeSingular): string {
  const p = cgwProps(n);
  const name = typeof p["name"] === "string" ? p["name"].trim() : "";
  const apiId = p["apiId"];
  const id = typeof apiId === "string" && apiId ? apiId : n.id();
  return `${name}\u0000${id}`;
}

function inRevealedRegions(n: NodeSingular, accountId: string, regionSet: ReadonlySet<string>): boolean {
  if (propAccountId(n) !== accountId) return false;
  const region = cgwProps(n)["region"];
  return typeof region === "string" && regionSet.has(region);
}

function wafSortKey(n: NodeSingular): string {
  const p = cgwProps(n);
  const name = typeof p["name"] === "string" ? p["name"].trim() : "";
  return `${name}\u0000${n.id()}`;
}

// The Shield object of one ingress tier, when a revealed row is under it.
function shieldOfTier(
  cy: Core,
  scene: BoardScene,
  accountId: string,
  tier: string,
  rows: NodeCollection,
): NodeSingular | null {
  const shield = scene.graphRows(cy).shields.filter(
    (n) => n.data("shieldTier") === tier && propAccountId(n) === accountId,
  );
  if (shield.empty()) return null;
  const covered = new Set((shield.first().data("protectedIds") as string[] | undefined) ?? []);
  return rows.some((n) => covered.has((n as NodeSingular).id())) ? (shield.first() as NodeSingular) : null;
}

function cloudFrontSortKey(n: NodeSingular): string {
  const p = cgwProps(n);
  const name = typeof p["name"] === "string" ? p["name"].trim() : "";
  const distributionId = p["distributionId"];
  const id = typeof distributionId === "string" && distributionId ? distributionId : n.id();
  return `${name}\u0000${id}`;
}

function readWireAnchor(scene: BoardScene, n: NodeSingular): Rail | null {
  const raw = scene.anchors.get(n.id()) as Partial<Rail> | undefined;
  if (!raw) return null;
  const { borderX, midY, vx, lineY } = raw;
  if (typeof borderX !== "number" || typeof midY !== "number" || typeof vx !== "number" || typeof lineY !== "number") {
    return null;
  }
  return { borderX, midY, vx, lineY };
}

interface LbRegion {
  name: string;
  items: NodeSingular[];
  cols: number;
  w: number;
  h: number;
}

function lbRegionBox(count: number, name: string, m: CgwMetrics): { cols: number; w: number; h: number } {
  const cols = count <= 1 ? 1 : 2;
  const rows = Math.max(1, Math.ceil(count / cols));
  const lane = cols === 1 ? CGW_COL_GAP : 0;
  const head = name ? m.insetY + CGW_PILL_H + 10 : m.insetY;
  const boxes = rows * m.boxH + Math.max(0, rows - 1) * m.gapY;
  return {
    cols,
    w: cgwColumnsSpan(cols, m.boxW) + lane + 2 * m.insetX,
    h: head + boxes + m.insetY,
  };
}

// Metrics of a board row of the default size. Every board row is a closed
// `.tray-card`, so these are the metrics every tier and ingress card uses.
function defaultMetrics(): CgwMetrics {
  const gap = (size: number) => Math.max(8, Math.round(size * 0.08));
  const inset = (size: number) => Math.max(12, Math.round(size * 0.06));
  return {
    boxW: CGW_BOX_W,
    gapX: 2 * gap(CGW_BOX_W),
    gapY: ROW_STACK_GAP,
    insetX: inset(CGW_BOX_W),
    insetY: inset(CGW_BOX_H),
    titleH: Math.max(22, Math.round(CGW_BOX_H * 0.42)),
    afterTitle: Math.max(8, Math.round(CGW_BOX_H * 0.16)),
    frameGap: 2 * Math.max(12, Math.round(CGW_BOX_W * 0.06)),
    boxH: CGW_BOX_H,
  };
}

// The board unit: the width of a one-region, one-object account card.
export function boardUnit(): number {
  return oneObjectUnitWidth(defaultMetrics());
}

// Model width from the canvas's left edge to the backbone: the margin, the
// ddos-protection table, the ingress table, and the gap to the backbone.
export function leftReserveWidth(): number {
  return (EDGE_MARGIN_UNITS + INGRESS_TABLE_UNITS) * boardUnit() + SHIELD_W + DDOS_GAP + CHIP_STUB;
}

// Centre of the ddos-protection table.
function shieldColumnX(frame: LbCardFrame): number {
  return frame.spineX - CHIP_STUB - INGRESS_TABLE_UNITS * boardUnit() - DDOS_GAP - SHIELD_W / 2;
}

// Model width kept clear between the board and the canvas's right edge.
export function rightMarginWidth(): number {
  return EDGE_MARGIN_UNITS * boardUnit();
}


// Stable across a layout rebuild. Hover and click both look the card up by this.
function overviewCardKey(kind: "account" | "region", tier: string, accountId: string, region = ""): string {
  return `${kind}|${tier}|${accountId}|${region}`;
}

// One account's ingress table on the overview's reserved left side: load
// balancers, API Gateway, regional web ACLs, CloudFront, global web ACLs.
// `regionSet` is the exact `properties.region` values of the clicked card.
// Objects with a region outside that set stay hidden. CloudFront and global
// web ACLs are global: every one of the account is shown inside one region
// card whose pill reads "global". That word is layout text, not
// `properties.region`. An empty tier keeps only its title. An empty region
// set draws nothing. A tier with a revealed row under Shield gets its Shield
// object beside it. Does not move the transit-gateway board. Frames and wires
// are layout output.
export function placeLoadBalancerCard(
  cy: Core,
  accountId: string,
  frame: LbCardFrame,
  regionSet: ReadonlySet<string>,
  scene: BoardScene,
): void {
  scene.clear("ingress");
  scene.leftReserve.clear();
  const ingress = scene.graphRows(cy).ingress;
  const mine = ingress.filter((n) => n.hasClass("LoadBalancer") && inRevealedRegions(n, accountId, regionSet));
  const apiMine = ingress.filter((n) => n.hasClass("ApiGateway") && inRevealedRegions(n, accountId, regionSet));
  const wafMine = ingress.filter((n) => n.hasClass("WafWebAcl") && inRevealedRegions(n, accountId, regionSet));
  const cfMine = ingress.filter((n) => n.hasClass("CloudFront") && propAccountId(n) === accountId);
  const wafGlobalMine = ingress.filter(
    (n) => n.hasClass("WafWebAcl") && !cgwProps(n)["region"] && propAccountId(n) === accountId,
  );
  // Where each revealed object meets the wires, for the relation routes.
  const rails = new Map<string, Rail>();
  const lbShield = shieldOfTier(cy, scene, accountId, "LoadBalancer", mine);
  const cfShield = shieldOfTier(cy, scene, accountId, "CloudFront", cfMine);
  let reveal: NodeCollection = cy.collection();
  if (accountId && regionSet.size > 0) {
    reveal = mine.union(apiMine).union(wafMine).union(cfMine).union(wafGlobalMine) as NodeCollection;
    for (const shield of [lbShield, cfShield]) if (shield) reveal = reveal.union(shield) as NodeCollection;
  }
  // Only rows whose state changes are touched.
  ingress
    .difference(reveal)
    .forEach((n) => {
      if (!n.hasClass(INGRESS_OFF_CLASS)) n.addClass(INGRESS_OFF_CLASS).position(PARKED);
      if (n.hasClass(LEFT_RESERVE_CLASS)) n.removeClass(LEFT_RESERVE_CLASS);
    });
  reveal.forEach((n) => {
    scene.leftReserve.add(n.id());
  });
  // Every object this pass puts in the reserved left side. The walk reads the
  // class and does not name the label. A global node has no region, so the
  // same mark keeps it on a one-region reveal.
  reveal.filter((n) => !n.hasClass(LEFT_RESERVE_CLASS)).addClass(LEFT_RESERVE_CLASS);
  reveal.filter((n) => n.hasClass(INGRESS_OFF_CLASS)).removeClass(INGRESS_OFF_CLASS);

  let title = accountId;
  scene.graphRows(cy).tgws.union(ingress).forEach((n) => {
    if (propAccountId(n) !== accountId) return;
    const alias = cgwProps(n)["accountAlias"];
    if (typeof alias === "string" && alias && title === accountId) title = alias;
  });

  const regional = (
    tierName: string,
    rows: NodeCollection,
    sortKey?: (n: NodeSingular) => string,
    shield: NodeSingular | null = null,
  ) => ({
    name: tierName,
    place: rows.empty()
      ? null
      : (top: number) =>
          placeLoadBalancerTier(cy, scene, accountId, frame, regionSet, rows.toArray() as NodeSingular[], title, top, tierName, rails, sortKey, shield),
  });
  const global = (
    tierName: string,
    rows: NodeCollection,
    sortKey: (n: NodeSingular) => string,
    shield: NodeSingular | null = null,
  ) => ({
    name: tierName,
    place: rows.empty()
      ? null
      : (top: number) =>
          placeGlobalTier(cy, scene, accountId, frame, regionSet, rows.toArray() as NodeSingular[], title, top, tierName, rails, sortKey, shield),
  });
  // The table is two board units wide, right-aligned to the backbone. Every
  // tier keeps its title, empty or not, and a divider follows each tier but
  // the last.
  const tableW = INGRESS_TABLE_UNITS * boardUnit();
  const tableLeft = frame.spineX - CHIP_STUB - tableW;
  const tiers: { name: string; place: ((top: number) => number) | null }[] = [
    regional("Load Balancers", mine, undefined, lbShield),
    regional("API Gateways", apiMine, apiSortKey),
    regional("WAF Regional", wafMine, wafSortKey),
    global("CloudFront", cfMine, cloudFrontSortKey, cfShield),
    global("WAF Global", wafGlobalMine, wafSortKey),
  ];
  let tierTop = frame.boardTop;
  tiers.forEach((tier, i) => {
    let bottom = tier.place ? tier.place(tierTop) : placeEmptyIngressTier(scene, tableLeft, tableW, tierTop, tier.name);
    if (i < tiers.length - 1) {
      const ruleY = bottom + INGRESS_RULE_GAP + CGW_RULE / 2;
      scene.add("ingress", tableLeft + tableW / 2, ruleY, tableW, CGW_RULE, "chip-deco lb-card cgw-rule", {
        animKey: `ingress-rule|${i}`,
        // Muted with the title when the tier above has nothing in it.
        empty: !tier.place,
      });
      bottom = ruleY + CGW_RULE / 2 + INGRESS_RULE_GAP;
    }
    tierTop = bottom;
  });
  addRelationRoutes(scene, cy, frame, rails);
}

// One route per direct relation whose two ends are both on the canvas. A
// protection's segments are also `chip-protect`: lit, they get a green sheath.
function addRelationRoutes(scene: BoardScene, cy: Core, frame: LbCardFrame, rails: ReadonlyMap<string, Rail>): void {
  for (const { a, b, linkKind } of scene.graphRows(cy).relations) {
    const from = rails.get(a);
    const to = rails.get(b);
    if (!from || !to) continue;
    const seg = (x1: number, y1: number, x2: number, y2: number) => {
      const dx = Math.abs(x2 - x1);
      const dy = Math.abs(y2 - y1);
      if ((dx < 1 && dy < 1) || (dx >= 1 && dy >= 1)) return;
      scene.add(
        "ingress",
        (x1 + x2) / 2,
        (y1 + y2) / 2,
        dx >= 1 ? dx : ROUTE_W,
        dy >= 1 ? dy : ROUTE_W,
        `chip-deco lb-card ${RELATION_CLASS}${linkKind === "protect" ? " chip-protect" : ""}`,
        { a, b, kind: "overview" },
      );
    };
    joinRows(seg, from, to, frame.spineX);
  }
}

// Space above and below the divider between two ingress tiers.
const INGRESS_RULE_GAP = 16;
// Objects in one row of an ingress account card, across its regions.
const INGRESS_ROW_OBJECTS = 2;

// An ingress tier with nothing in it: only its title. The divider under it
// says where the tier ends. Returns the bottom of the tier.
function placeEmptyIngressTier(
  scene: BoardScene,
  tableLeft: number,
  tableW: number,
  tierTop: number,
  tierName: string,
): number {
  scene.add("ingress", tableLeft + tableW / 2, tierTop + CGW_TIER_TITLE / 2, tableW, CGW_TIER_TITLE, "chip-deco lb-card cgw-title", {
    cgwLabel: tierName,
    empty: true,
    // Same key as the filled tier's title: it slides, it does not blink.
    animKey: `ingress-title|${tierName}`,
  });
  return tierTop + CGW_TIER_TITLE;
}

// Regional left-side tier. Load balancers and API Gateway both use it.
// A row of the account card holds at most two objects: a region two objects
// wide, or two one-object regions side by side. A region with more objects
// takes more rows; the next region starts on the next row. Returns the bottom
// of the tier's wiring.
function placeLoadBalancerTier(
  cy: Core,
  scene: BoardScene,
  accountId: string,
  frame: LbCardFrame,
  regionSet: ReadonlySet<string>,
  items: NodeSingular[],
  title: string,
  tierTop: number,
  tierName: string,
  rails: Map<string, Rail>,
  sortKey: (n: NodeSingular) => string = lbSortKey,
  shield: NodeSingular | null = null,
): number {
  const m = cgwMetricsOf(items);
  const byRegion = new Map<string, NodeSingular[]>();
  for (const n of items) {
    const region = cgwProps(n)["region"];
    const name = typeof region === "string" ? region : "";
    const list = byRegion.get(name) ?? [];
    list.push(n);
    byRegion.set(name, list);
  }
  const regions: LbRegion[] = [...byRegion.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([name, regionItems]) => {
      const sorted = [...regionItems].sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
      const size = lbRegionBox(sorted.length, name, m);
      return { name, items: sorted, cols: size.cols, w: size.w, h: size.h };
    });

  const gapToSpine = CHIP_STUB;
  const regionRows: LbRegion[][] = [];
  let line: LbRegion[] = [];
  let lineCols = 0;
  for (const reg of regions) {
    if (line.length > 0 && lineCols + reg.cols > INGRESS_ROW_OBJECTS) {
      regionRows.push(line);
      line = [];
      lineCols = 0;
    }
    line.push(reg);
    lineCols += reg.cols;
  }
  if (line.length > 0) regionRows.push(line);
  const rowWidths = regionRows.map(
    (row) => row.reduce((sum, reg) => sum + reg.w, 0) + Math.max(0, row.length - 1) * m.frameGap,
  );
  const rowHeights = regionRows.map((row) => Math.max(...row.map((reg) => reg.h)));
  let cardH = m.insetY + m.titleH + m.afterTitle;
  for (let i = 0; i < regionRows.length; i++) {
    if (i > 0) cardH += m.frameGap;
    cardH += rowHeights[i];
  }
  cardH += m.insetY;
  const cardW = Math.max(...rowWidths, 0) + 2 * m.insetX;
  // Cards start at the ingress table's left edge, under their title and
  // divider; the wiring runs on to the backbone.
  const cardLeft = frame.spineX - gapToSpine - INGRESS_TABLE_UNITS * boardUnit();
  // Same tier thread as the board: title, then the account card. The title
  // sits on the reserved left side. The board itself stays.
  const cardTop = tierTop + CGW_RACK_HEAD;

  const addDeco = (x: number, y: number, w: number, h: number, cls: string, data: Record<string, unknown> = {}) => {
    scene.add("ingress", x, y, w, h, `chip-deco lb-card ${cls}`, data);
  };
  const hLine = (x1: number, x2: number, y: number) => {
    if (Math.abs(x2 - x1) < 1) return;
    addDeco((x1 + x2) / 2, y, Math.abs(x2 - x1), TRACE_W, "chip-trace cgw-wire");
  };
  const vLine = (x: number, y1: number, y2: number, wireKey?: string) => {
    if (Math.abs(y2 - y1) < 1) return;
    addDeco(x, (y1 + y2) / 2, TRACE_W, Math.abs(y2 - y1), "chip-trace cgw-wire", { wireKey });
  };
  const via = (x: number, y: number) => addDeco(x, y, VIA_D, VIA_D, "chip-via cgw-wire");

  addDeco(cardLeft + cardW / 2, tierTop + CGW_TIER_TITLE / 2, cardW, CGW_TIER_TITLE, "cgw-title", {
    cgwLabel: tierName,
    animKey: `ingress-title|${tierName}`,
  });
  addDeco(cardLeft + cardW / 2, cardTop + cardH / 2, cardW, cardH, "cgw-account cgw-account-tgw", {
    cgwLabel: title,
    textMax: cardW - 2 * m.insetX,
    insetX: m.insetX,
    insetY: m.insetY,
    accountId,
    cardKey: overviewCardKey("account", tierName, accountId),
    animKey: `ingress|${overviewCardKey("account", tierName, accountId)}`,
    tierName,
    regionNames: regions.map((reg) => reg.name).filter((name) => name),
    members: items.map((n) => n.id()),
  });

  const leads: IngressLead[] = [];
  const exits: IngressRegionExit[] = [];
  let by = cardTop + m.insetY + m.titleH + m.afterTitle;
  regionRows.forEach((row, ri) => {
    let rx = cardLeft + m.insetX;
    for (const reg of row) {
      const regionLeft = rx;
      const regionTop = by;
      addDeco(regionLeft + reg.w / 2, regionTop + reg.h / 2, reg.w, reg.h, "cgw-region", {
        cardKey: overviewCardKey("region", tierName, accountId, reg.name),
        animKey: `ingress|${overviewCardKey("region", tierName, accountId, reg.name)}`,
        members: reg.items.map((n) => n.id()),
        accountId,
        tierName,
        tipName: reg.name,
        regionName: reg.name,
      });
      if (reg.name) {
        const textW = Math.round(reg.name.length * 7.1);
        const pillW = Math.min(reg.w - 2 * m.insetX, 8 + 14 + 6 + textW + 12);
        const pillY = regionTop + m.insetY + CGW_PILL_H / 2;
        addDeco(regionLeft + m.insetX + pillW / 2, pillY, pillW, CGW_PILL_H, "cgw-pill", {
          animKey: `ingress-pill|${overviewCardKey("region", tierName, accountId, reg.name)}`,
          cgwLabel: reg.name,
          textMax: Math.max(24, pillW - 36),
        });
        addDeco(regionLeft + m.insetX + 8 + 7, pillY, 14, 14, "cgw-pin", { animKey: `ingress-pin|${overviewCardKey("region", tierName, accountId, reg.name)}` });
      }
      const contentTop = regionTop + (reg.name ? m.insetY + CGW_PILL_H + 10 : m.insetY);
      const topRight = reg.items[Math.min(reg.cols, reg.items.length) - 1];
      if (topRight) {
        exits.push({
          key: overviewCardKey("region", tierName, accountId, reg.name),
          region: reg.name,
          rightX: regionLeft + reg.w,
          bottom: regionTop + reg.h,
          leadId: topRight.id(),
        });
      }
      reg.items.forEach((item, index) => {
        const col = index % reg.cols;
        const itemRow = Math.floor(index / reg.cols);
        const painted = cgwPainted(item);
        const boxLeft = regionLeft + m.insetX + col * (m.boxW + CGW_COL_GAP);
        const mid = contentTop + itemRow * (m.boxH + m.gapY) + painted.h / 2;
        item.position({ x: boxLeft + painted.w / 2, y: mid });
        const edgeX = boxLeft + painted.w;
        const gutterX =
          col < reg.cols - 1
            ? boxLeft + m.boxW + CGW_COL_GAP / 2
            : boxLeft + m.boxW + (reg.cols === 1 ? CGW_COL_GAP / 2 : Math.max(6, m.insetX / 2));
        // Nothing to its right in the card: it comes in from the backbone.
        const atEdge = reg === row[row.length - 1] && col === reg.cols - 1;
        leads.push({
          id: item.id(),
          vx: atEdge ? frame.spineX : gutterX,
          innerVx: gutterX,
          midY: mid,
          edgeX,
          region: reg.name,
        });
      });
      rx += reg.w + m.frameGap;
    }
    by += rowHeights[ri] + m.frameGap;
  });

  const lineY = cardTop + cardH + Math.min(12, m.frameGap / 2);
  if (leads.length > 0) {
    const minVx = wireIngressLeads(leads, frame, cardTop + cardH, lineY, hLine, vLine, via, {
      key: `under|${tierName}`,
      fold: (...at) => scene.fold(...at, "ingress"),
    });
    hLine(minVx, frame.spineX, lineY);
    via(frame.spineX, lineY);
    if (shield) {
      const x = placeShield(shield, frame, cardTop, cardH);
      vLine(x, cardTop + cardH, lineY);
      via(x, lineY);
      hLine(x, minVx, lineY);
      const covered = new Set((shield.data("protectedIds") as string[] | undefined) ?? []);
      const shieldRegions = new Set(leads.filter((lead) => covered.has(lead.id)).map((lead) => lead.region));
      for (const region of shieldRegions) {
        leads.push({ id: shield.id(), vx: x, innerVx: x, midY: cardTop + cardH, edgeX: x, region });
      }
    }
  }

  for (const lead of leads) {
    rails.set(lead.id, { borderX: lead.edgeX, midY: lead.midY, vx: lead.vx, lineY });
  }
  addIngressRoutes(cy, scene, accountId, frame, regionSet, leads, exits, lineY, {
    key: overviewCardKey("account", tierName, accountId),
    bottom: cardTop + cardH,
  });

  return leads.length > 0 ? lineY + TRACE_W / 2 : cardTop + cardH;
}

// One ingress object's wiring. `vx` is the vertical it joins: the gutter to
// its right, or the backbone itself for an object on the card's right edge,
// whose route comes in from outside the card. `innerVx` is the gutter in
// either case; the card's own route runs up the rightmost one.
type IngressLead = { id: string; vx: number; innerVx: number; midY: number; edgeX: number; region: string };

// The idle wiring of an ingress card's leads: each gutter vertical down to the
// card's line, each object's stub, and the backbone wherever an edge object
// meets it. The line itself is drawn by the caller.
function wireIngressLeads(
  leads: readonly IngressLead[],
  frame: LbCardFrame,
  cardBottom: number,
  lineY: number,
  hLine: (x1: number, x2: number, y: number) => void,
  vLine: (x: number, y1: number, y2: number, wireKey?: string) => void,
  via: (x: number, y: number) => void,
  // The backbone's stretch under the board, for this tier.
  under: { key: string; fold: (key: string, x: number, y: number, w: number, h: number) => void },
): number {
  const spineX = frame.spineX;
  const byVx = new Map<number, IngressLead[]>();
  for (const lead of leads) {
    const group = byVx.get(lead.vx) ?? [];
    group.push(lead);
    byVx.set(lead.vx, group);
  }
  let minVx = spineX;
  for (const [vx, group] of byVx) {
    minVx = Math.min(minVx, vx);
    for (const lead of group) {
      hLine(lead.edgeX, vx, lead.midY);
      via(vx, lead.midY);
    }
    if (vx === spineX) continue;
    vLine(vx, Math.min(...group.map((lead) => lead.midY)), lineY);
    via(vx, lineY);
  }
  // The card's own route needs a vertical from its bottom edge to the line.
  const cardVx = Math.max(...leads.map((lead) => lead.innerVx));
  if (!byVx.has(cardVx)) {
    vLine(cardVx, cardBottom, lineY);
    via(cardVx, lineY);
  }
  // The backbone reaches the line, and every edge object on it.
  const edgeTop = Math.min(lineY, ...(byVx.get(spineX) ?? []).map((lead) => lead.midY));
  const y1 = frame.spineY1;
  const y2 = frame.spineY2;
  if (typeof y1 !== "number" || typeof y2 !== "number") {
    vLine(spineX, edgeTop, lineY);
  } else {
    if (edgeTop < y1 - 1) vLine(spineX, edgeTop, Math.min(y1, lineY));
    // Below the board, the backbone runs on from where it ends so far, never
    // from this card's first edge object: a card whose objects all join
    // through a gutter would leave a gap above its line. The frame is one per
    // table pass, so the next card continues from here.
    if (lineY > y2 + 1) {
      vLine(spineX, y2, lineY, under.key);
      frame.spineY2 = lineY;
    } else under.fold(under.key, spineX, lineY, TRACE_W, 0);
  }
  return minVx;
}

// Puts a Shield object in the ddos-protection table, from the top of the
// tier's account card to its bottom. Returns its centre.
function placeShield(n: NodeSingular, frame: LbCardFrame, top: number, height: number): number {
  const x = shieldColumnX(frame);
  if (n.data("boxH") !== height) n.data("boxH", height);
  n.position({ x, y: top + height / 2 });
  return x;
}

// Lit-route segments from each ingress lead to the transit gateways of its
// account, through the backbone to the gateway's anchor. A tucked gateway's
// anchor is its card's port. A lead with no region (CloudFront) joins every
// revealed region's gateways. The card itself also gets one route per
// gateway, up the rightmost lead vertical to the card's bottom edge, for a
// hover that lights the card but not its objects.
function addIngressRoutes(
  cy: Core,
  scene: BoardScene,
  accountId: string,
  frame: LbCardFrame,
  regionSet: ReadonlySet<string>,
  leads: readonly IngressLead[],
  exits: readonly IngressRegionExit[],
  lineY: number,
  card: { key: string; bottom: number },
): void {
  const overviewSeg = (x1: number, y1: number, x2: number, y2: number, a: string, b: string, role: string) => {
    const dx = Math.abs(x2 - x1);
    const dy = Math.abs(y2 - y1);
    if (dx < 1 && dy < 1) return;
    if (dx >= 1 && dy >= 1) return;
    scene.add(
      "ingress",
      (x1 + x2) / 2,
      (y1 + y2) / 2,
      dx >= 1 ? dx : ROUTE_W,
      dy >= 1 ? dy : ROUTE_W,
      "chip-deco chip-route chip-route-overview lb-card",
      { a, b, kind: "overview", wireKey: `route|${a}|${b}|${role}` },
    );
  };
  const tgws = scene.graphRows(cy).backbones.filter((n) => {
    if (propAccountId(n) !== accountId) return false;
    const region = cgwProps(n)["region"];
    return typeof region === "string" && regionSet.has(region);
  });
  const cardId = ingressCardRouteId(card.key);
  const cardVx = leads.length > 0 ? Math.max(...leads.map((lead) => lead.innerVx)) : null;
  tgws.forEach((tgw) => {
    const anchor = readWireAnchor(scene, tgw);
    if (!anchor) return;
    const tgwRegion = cgwProps(tgw)["region"];
    // From the backbone at `fromY` to the gateway's port. A gateway whose lead
    // meets the backbone itself is reached at its own height, not by way of
    // its row line, which would leave that stretch of backbone lit.
    const toAnchor = (fromY: number, a: string, b: string) => {
      if (Math.abs(anchor.vx - frame.spineX) < 1) {
        overviewSeg(frame.spineX, fromY, frame.spineX, anchor.midY, a, b, "spine");
      } else {
        overviewSeg(frame.spineX, fromY, frame.spineX, anchor.lineY, a, b, "spine");
        overviewSeg(frame.spineX, anchor.lineY, anchor.vx, anchor.lineY, a, b, "b-row");
        overviewSeg(anchor.vx, anchor.lineY, anchor.vx, anchor.midY, a, b, "b-drop");
      }
      overviewSeg(anchor.vx, anchor.midY, anchor.borderX, anchor.midY, a, b, "b-lead");
    };
    const reachesCard = leads.some((lead) => !lead.region || lead.region === tgwRegion);
    if (cardVx != null && reachesCard) {
      const b = tgw.id();
      overviewSeg(cardVx, card.bottom, cardVx, lineY, cardId, b, "a-drop");
      overviewSeg(cardVx, lineY, frame.spineX, lineY, cardId, b, "a-row");
      toAnchor(lineY, cardId, b);
    }
    // Each region card's own route: out of the card along its top-right
    // object's lead, then the same way as that object's route.
    for (const exit of exits) {
      if (exit.region && exit.region !== tgwRegion) continue;
      const lead = leads.find((l) => l.id === exit.leadId);
      if (!lead) continue;
      const a = ingressRegionRouteId(exit.key);
      const b = tgw.id();
      if (lead.vx === frame.spineX) {
        overviewSeg(exit.rightX, lead.midY, frame.spineX, lead.midY, a, b, "a-lead");
        toAnchor(lead.midY, a, b);
      } else {
        overviewSeg(lead.vx, exit.bottom, lead.vx, lineY, a, b, "a-drop");
        overviewSeg(lead.vx, lineY, frame.spineX, lineY, a, b, "a-row");
        toAnchor(lineY, a, b);
      }
    }
    for (const lead of leads) {
      if (lead.region && lead.region !== tgwRegion) continue;
      const a = lead.id;
      const b = tgw.id();
      overviewSeg(lead.edgeX, lead.midY, lead.vx, lead.midY, a, b, "a-lead");
      if (lead.vx === frame.spineX) {
        // An edge object is already on the backbone.
        toAnchor(lead.midY, a, b);
      } else {
        overviewSeg(lead.vx, lead.midY, lead.vx, lineY, a, b, "a-drop");
        overviewSeg(lead.vx, lineY, frame.spineX, lineY, a, b, "a-row");
        toAnchor(lineY, a, b);
      }
    }
  });
}

// Global left-side tier. CloudFront and global web ACLs both use it. One
// region card, pill "global", inside the account card. Rows pack the same way
// load balancers pack inside a region. The pill is layout text, not a region
// property.
function placeGlobalTier(
  cy: Core,
  scene: BoardScene,
  accountId: string,
  frame: LbCardFrame,
  regionSet: ReadonlySet<string>,
  items: NodeSingular[],
  title: string,
  tierTop: number,
  tierName: string,
  rails: Map<string, Rail>,
  sortKey: (n: NodeSingular) => string,
  shield: NodeSingular | null = null,
): number {
  const sorted = [...items].sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
  const m = cgwMetricsOf(sorted);
  const reg = lbRegionBox(sorted.length, "global", m);
  const cardW = reg.w + 2 * m.insetX;
  const cardH = m.insetY + m.titleH + m.afterTitle + reg.h + m.insetY;
  const gapToSpine = CHIP_STUB;
  // Cards start at the ingress table's left edge, under their title and
  // divider; the wiring runs on to the backbone.
  const cardLeft = frame.spineX - gapToSpine - INGRESS_TABLE_UNITS * boardUnit();
  const cardTop = tierTop + CGW_RACK_HEAD;

  const addDeco = (x: number, y: number, w: number, h: number, cls: string, data: Record<string, unknown> = {}) => {
    scene.add("ingress", x, y, w, h, `chip-deco lb-card ${cls}`, data);
  };
  const hLine = (x1: number, x2: number, y: number) => {
    if (Math.abs(x2 - x1) < 1) return;
    addDeco((x1 + x2) / 2, y, Math.abs(x2 - x1), TRACE_W, "chip-trace cgw-wire");
  };
  const vLine = (x: number, y1: number, y2: number, wireKey?: string) => {
    if (Math.abs(y2 - y1) < 1) return;
    addDeco(x, (y1 + y2) / 2, TRACE_W, Math.abs(y2 - y1), "chip-trace cgw-wire", { wireKey });
  };
  const via = (x: number, y: number) => addDeco(x, y, VIA_D, VIA_D, "chip-via cgw-wire");

  addDeco(cardLeft + cardW / 2, tierTop + CGW_TIER_TITLE / 2, cardW, CGW_TIER_TITLE, "cgw-title", {
    cgwLabel: tierName,
    animKey: `ingress-title|${tierName}`,
  });
  addDeco(cardLeft + cardW / 2, cardTop + cardH / 2, cardW, cardH, "cgw-account cgw-account-tgw", {
    cgwLabel: title,
    textMax: cardW - 2 * m.insetX,
    insetX: m.insetX,
    insetY: m.insetY,
    accountId,
    cardKey: overviewCardKey("account", tierName, accountId),
    animKey: `ingress|${overviewCardKey("account", tierName, accountId)}`,
    tierName,
    members: sorted.map((n) => n.id()),
  });

  const regionLeft = cardLeft + m.insetX;
  const regionTop = cardTop + m.insetY + m.titleH + m.afterTitle;
  addDeco(regionLeft + reg.w / 2, regionTop + reg.h / 2, reg.w, reg.h, "cgw-region", {
    cardKey: overviewCardKey("region", tierName, accountId, "global"),
    animKey: `ingress|${overviewCardKey("region", tierName, accountId, "global")}`,
    accountId,
    globalRegion: true,
    members: sorted.map((n) => n.id()),
    tierName,
    tipName: "global",
  });
  const textW = Math.round("global".length * 7.1);
  const pillW = Math.min(reg.w - 2 * m.insetX, 8 + 14 + 6 + textW + 12);
  const pillY = regionTop + m.insetY + CGW_PILL_H / 2;
  addDeco(regionLeft + m.insetX + pillW / 2, pillY, pillW, CGW_PILL_H, "cgw-pill", {
    animKey: `ingress-pill|${overviewCardKey("region", tierName, accountId, "global")}`,
    cgwLabel: "global",
    textMax: Math.max(24, pillW - 36),
  });
  addDeco(regionLeft + m.insetX + 8 + 7, pillY, 14, 14, "cgw-pin", { animKey: `ingress-pin|${overviewCardKey("region", tierName, accountId, "global")}` });

  const leads: IngressLead[] = [];
  const exits: IngressRegionExit[] = [];
  const topRight = sorted[Math.min(reg.cols, sorted.length) - 1];
  if (topRight) {
    exits.push({
      key: overviewCardKey("region", tierName, accountId, "global"),
      region: "",
      rightX: regionLeft + reg.w,
      bottom: regionTop + reg.h,
      leadId: topRight.id(),
    });
  }
  const contentTop = regionTop + m.insetY + CGW_PILL_H + 10;
  sorted.forEach((item, index) => {
    const col = index % reg.cols;
    const itemRow = Math.floor(index / reg.cols);
    const painted = cgwPainted(item);
    const boxLeft = regionLeft + m.insetX + col * (m.boxW + CGW_COL_GAP);
    const mid = contentTop + itemRow * (m.boxH + m.gapY) + painted.h / 2;
    item.position({ x: boxLeft + painted.w / 2, y: mid });
    const edgeX = boxLeft + painted.w;
    const gutterX =
      col < reg.cols - 1
        ? boxLeft + m.boxW + CGW_COL_GAP / 2
        : boxLeft + m.boxW + (reg.cols === 1 ? CGW_COL_GAP / 2 : Math.max(6, m.insetX / 2));
    // Nothing to its right in the card: it comes in from the backbone.
    const atEdge = col === reg.cols - 1;
    leads.push({ id: item.id(), vx: atEdge ? frame.spineX : gutterX, innerVx: gutterX, midY: mid, edgeX, region: "" });
  });

  const lineY = cardTop + cardH + Math.min(12, m.frameGap / 2);
  if (leads.length === 0) return cardTop + cardH;
  const minVx = wireIngressLeads(leads, frame, cardTop + cardH, lineY, hLine, vLine, via, {
      key: `under|${tierName}`,
      fold: (...at) => scene.fold(...at, "ingress"),
    });
  hLine(minVx, frame.spineX, lineY);
  via(frame.spineX, lineY);
  if (shield) {
    const x = placeShield(shield, frame, cardTop, cardH);
    vLine(x, cardTop + cardH, lineY);
    via(x, lineY);
    hLine(x, minVx, lineY);
    leads.push({ id: shield.id(), vx: x, innerVx: x, midY: cardTop + cardH, edgeX: x, region: "" });
  }
  for (const lead of leads) {
    rails.set(lead.id, { borderX: lead.edgeX, midY: lead.midY, vx: lead.vx, lineY });
  }
  addIngressRoutes(cy, scene, accountId, frame, regionSet, leads, exits, lineY, {
    key: overviewCardKey("account", tierName, accountId),
    bottom: cardTop + cardH,
  });
  return lineY + TRACE_W / 2;
}

/**
 * Deterministic top-down layout (no force solver, so it can never hang):
 * peers, then the focused transit gateway, then region containers.
 */
export function arrangeAws(
  cy: Core,
  chipBoxRef: { current: ChipBox | null },
  holdWrap = false,
  openCards: ReadonlySet<string> = NO_OPEN_CARDS,
  scene: BoardScene = new BoardScene(),
  // The account view's account, or null on the overview.
  accountId: string | null = null,
  // Isolate: the wrap counts the open cards (overviewTierWidth).
  fitOpen = false,
  // Fit to Screen with a card open: the package may be filled again.
  fillPackage = false,
): void {
  if (!cy) return;
  // One scan of the whole graph per pass. Everything below filters this set,
  // which on the overview is a few hundred rows rather than every element.
  const visible = cy.nodes(":visible");
  if (visible.length === 0) return;

  // The overview board is a scene drawn under Cytoscape, rebuilt on every
  // pass at no style cost. The focused racks are still Cytoscape decoration.
  // The board box is only re-established when the chipset is laid out.
  cy.remove(".chip-deco");
  scene.clear("board");
  if (accountId !== null) scene.clear("ingress");
  scene.anchors.clear();
  scene.rowCard.clear();
  scene.rowGroup.clear();
  scene.accountFrame = null;
  scene.dxNetworks = [];
  chipBoxRef.current = null;
  // Rows inside a collapsed card. Applied as a diff at the end, so a row whose
  // state does not change gets no style work.
  const tuck = new Set<string>();

  const bb = (n: NodeSingular) => n.boundingBox({ includeLabels: true });
  // A node still has visible children (a real container) vs. a collapsed/leaf
  // icon we can position directly.
  const isBox = (n: NodeSingular) => n.children(":visible").nonempty();
  const moveBy = (n: NodeSingular, dx: number, dy: number): void => {
    if (dx === 0 && dy === 0) return;
    if (isBox(n)) {
      n.children(":visible").forEach((c) => moveBy(c, dx, dy));
    } else {
      n.position({ x: n.position("x") + dx, y: n.position("y") + dy });
    }
  };
  // Move a node (leaf or container, incl. its label) so its top-left sits at (X, Y).
  const placeTopLeft = (n: NodeSingular, X: number, Y: number) => {
    const box = bb(n);
    moveBy(n, X - box.x1, Y - box.y1);
  };

  // Phase A: lay out the interior of every expanded VPC first, so each has a
  // compact footprint before we place it.
  // In the account view the backbone's three lines run on down an open VPC.
  packInteriors(visible, ACCOUNT_LINES, (ACCOUNT_LINES - 1) * ACCT_BUS_PITCH);

  // Phase B: within each region, collapsed VPCs on a top row, the expanded VPC
  // (if any) on a second row below; regions are laid left-to-right.
  const regions = visible.filter(".Region");
  let regionX = 0;
  regions.forEach((region) => {
    const vpcs = region.children(".Vpc:visible");
    if (vpcs.empty()) return;
    const collapsed = vpcs.filter((v) => v.data("collapsed") === true) as NodeCollection;
    const expanded = vpcs.filter((v) => v.data("collapsed") !== true) as NodeCollection;

    let x = regionX;
    let rowABottom = 0;
    collapsed.forEach((v) => {
      placeTopLeft(v, x, 0);
      const box = bb(v);
      x += box.w + GAP_X;
      rowABottom = Math.max(rowABottom, box.y2);
    });

    if (expanded.nonempty()) {
      const v = expanded.first() as NodeSingular;
      const y = collapsed.nonempty() ? rowABottom + GAP_Y : 0;
      placeTopLeft(v, regionX, y);
    }

    regionX = bb(region).x2 + REGION_GAP;
  });

  // Phase C: place the selected/expanded TGW centered above the region band,
  // its route tables in a band just beneath it, and
  // all other top-level backbone nodes (peers / VPN / peer VPCs) in a row above.
  const focusColl = visible
    .filter(".TransitGateway")
    .filter((t) => t.data("collapsed") !== true) as NodeCollection;
  const focus = focusColl.nonempty() ? (focusColl.first() as NodeSingular) : null;

  const regionsBox = regions.nonempty() ? regions.boundingBox({ includeLabels: true }) : null;
  const centerX = regionsBox ? (regionsBox.x1 + regionsBox.x2) / 2 : 0;
  const bandTop = regionsBox ? regionsBox.y1 : 0;

  // Routing band: the focus TGW's own route tables, one row between TGW and regions.
  const focusRts = (
    focus ? visible.filter((n) => n.hasClass("TgwRouteTable") && n.data("ownerTgw") === focus.id()) : cy.collection()
  ) as NodeCollection;
  const rowHeight = (coll: NodeCollection) => {
    let h = 0;
    coll.forEach((n) => {
      h = Math.max(h, bb(n).h);
    });
    return h;
  };
  const placeRowCentered = (coll: NodeCollection, top: number): number => {
    if (coll.empty()) return top;
    let totalW = 0;
    coll.forEach((n) => {
      totalW += bb(n).w;
    });
    totalW += GAP_X * (coll.length - 1);
    let x = centerX - totalW / 2;
    coll.forEach((n) => {
      const w = bb(n).w;
      placeTopLeft(n, x, top);
      x += w + GAP_X;
    });
    return top + rowHeight(coll);
  };
  const bandH = rowHeight(focusRts);

  if (bandH) {
    placeRowCentered(focusRts, bandTop - GAP_Y - bandH);
  }

  if (accountId !== null) {
    layoutAccountView(cy, scene, accountId, visible, regions, moveBy);
    clearTucked(cy, scene, new Set());
    return;
  }

  const peers = visible
    .filter(
      (n) =>
        n.parent().empty() &&
        !n.hasClass("Region") &&
        !n.hasClass("TgwRouteTable") &&
        !n.hasClass("chip-deco") &&
        !n.is(INGRESS_ROW_SEL) &&
        !(focus && n.id() === focus.id()),
    ) as NodeCollection;

  // Same idle wiring as the shared transit-gateway board: a straight trace,
  // and a via pad wherever two traces meet.
  const boardAdd = (x: number, y: number, w: number, h: number, cls: string, data: Record<string, unknown> = {}) =>
    scene.add("board", x, y, w, h, `chip-deco ${cls}`, data);
  // `wireKey` names a wire across two arrangements, so it can slide.
  const hLine = (x1: number, x2: number, y: number, wireKey: string, wireCards?: string[]) => {
    if (Math.abs(x2 - x1) < 1) return;
    boardAdd((x1 + x2) / 2, y, Math.abs(x2 - x1), TRACE_W, "chip-trace cgw-wire", { wireKey, wireCards });
  };
  const vLine = (x: number, y1: number, y2: number, wireKey: string) => {
    if (Math.abs(y2 - y1) < 1) return;
    boardAdd(x, (y1 + y2) / 2, TRACE_W, Math.abs(y2 - y1), "chip-trace cgw-wire", { wireKey });
  };
  const via = (x: number, y: number, wireKey: string, wireCards?: string[]) =>
    boardAdd(x, y, VIA_D, VIA_D, "chip-via cgw-wire", { wireKey, wireCards });
  // Chipset overview: tiers stacked on one column, with a bus in the gaps.
  // From the top: one tier per gateway type, then account-owned transit
  // gateways, then shared transit gateways. Wiring bands sit in the gaps.
  const layoutChipset = (board: NodeSingular[], cx: number, bottomY: number) => {
    const byLabel = (a: NodeSingular, b: NodeSingular) =>
      String(a.data("chipLabel") ?? a.data("displayLabel") ?? "").localeCompare(
        String(b.data("chipLabel") ?? b.data("displayLabel") ?? ""),
      );
    const inZone = (labels: string[]) =>
      board.filter((n) => labels.includes(String(n.data("nodeLabel")))).sort(byLabel);
    const shared = board
      .filter((n) => String(n.data("nodeLabel")) === "TransitGateway" && n.data("tgwMode") === "shared")
      .sort(byLabel);
    const standalone = board
      .filter((n) => String(n.data("nodeLabel")) === "TransitGateway" && n.data("tgwMode") !== "shared")
      .sort(byLabel);
    const traySpecs = [
      { label: "CustomerGateway", title: "Customer Gateways" },
      { label: "VpnGateway", title: "VPN Gateways" },
    ];
    const dxRows = dxRowsOf(board);
    const trayItems = [
      ...traySpecs.map((spec) => ({ title: spec.title, items: inZone([spec.label]) })),
      { title: "Master Transit Gateways", items: standalone },
      { title: SHARED_TIER_TITLE, items: shared },
      { title: VPC_ONLY_TIER_TITLE, items: inZone(["VpcPort"]) },
    ];

    if (board.length < 2 && trayItems.every((tray) => tray.items.length === 0)) {
      board.forEach((c) => c.position({ x: cx, y: bottomY - CHIP_H / 2 }));
      chipBoxRef.current = {
        x1: cx - CHIP_W / 2 - BOARD_PAD,
        y1: bottomY - CHIP_H - BOARD_PAD,
        x2: cx + CHIP_W / 2 + BOARD_PAD,
        y2: bottomY + BOARD_PAD,
      };
      return;
    }

    // Outside-in from the top: gateway tiers, then account-owned transit
    // gateways, then shared transit gateways.
    if (trayItems.every((tray) => tray.items.length === 0)) return;

    // A band is the same bundle of lines as the bus, so horizontal and vertical
    // wiring read as the same kind of cable.
    const bandH = (BUS_LINES - 1) * BUS_PITCH + TRACE_W;
    const bandGap = 2 * CHIP_STUB + bandH; // clear lane between two shelves
    // Wrap width is in model units, scaled so the fitted row fills the canvas.
    // See overviewTierWidth. A tray detail opening in place keeps this width.
    const canvasW = cy.width() || 1600;
    const canvasH = cy.height() || 900;
    const held =
      holdWrap &&
      heldOverviewWrap &&
      heldOverviewWrap.canvasW === canvasW &&
      heldOverviewWrap.canvasH === canvasH
        ? heldOverviewWrap.w
        : null;
    const totalW =
      held ??
      overviewTierWidth(
        canvasW,
        canvasH,
        trayItems.filter((tray) => tray.items.length > 0),
        dxRows,
        fitOpen ? openCards : NO_OPEN_CARDS,
      );

    // One shelf per tier. Bands sit in the gaps between shelves.
    type Shelf = {
      items: NodeSingular[];
      top: number;
      h: number;
      tray: CgwRackPlan;
    };
    const filledTrays = trayItems.filter((tray) => tray.items.length > 0);
    const closedWrap = filledTrays.map((tray) =>
      planCustomerGatewayRack(tray.items, totalW, tray.title, openCards),
    );
    // The frame comes from the all-collapsed board, so opening a card never
    // moves the tiers sideways. An open card wider than that may overhang.
    const shutPlans = filledTrays.map((tray) => planCustomerGatewayRack(tray.items, totalW, tray.title));
    const frameW = Math.max(totalW, ...shutPlans.map((plan) => plan.w));
    const spineX = cx - frameW / 2 - BOARD_SPINE;
    const reserved = leftReserveWidth() + rightMarginWidth();
    const fitH = Math.max(1, canvasH - 2 * FIT_PAD);
    // The package as it stands: its lines, how wide the board gets with them,
    // and the zoom a fit gives.
    const standing = (plans: CgwRackPlan[]) => {
      const w = Math.max(frameW, ...plans.map((plan) => plan.span));
      const zoom = Math.min(
        canvasW / (BOARD_SPINE + w + overviewDxWidth(dxRows) + reserved),
        fitH / fittedHeight(plans, bandGap, dxRows),
      );
      return { plans, w, zoom };
    };
    const withRows = (rowsOf: (plan: CgwRackPlan) => CgwAccountGroup[][] | null) =>
      closedWrap.map((plan) => {
        const rows = PACKAGE_TIERS.includes(plan.title) ? rowsOf(plan) : null;
        return rows ? rackOfRows(plan.title, plan.metrics, plan.accounts, rows, totalW) : plan;
      });
    scene.closedTop = Math.max(0, (fitH - fittedHeight(shutPlans, bandGap, dxRows) * standing(shutPlans).zoom) / 2);
    const packageOf = (plans: CgwRackPlan[]) => plans.filter((plan) => PACKAGE_TIERS.includes(plan.title));
    const closedLines = { plans: closedWrap, w: frameW, zoom: standing(closedWrap).zoom };
    let shown = closedLines;
    if (openCards.size === 0) scene.packageFill = null;
    else if (!fitOpen) {
      let was = scene.packageFill;
      if (was && packageOf(closedWrap).some((plan) => !heldLines(plan.accounts, was!.lines.get(plan.title)))) was = null;
      // On another canvas the lines are chosen again.
      const stale = was !== null && (was.canvasW !== canvasW || was.canvasH !== canvasH);
      if (was && !stale) shown = standing(withRows((plan) => heldLines(plan.accounts, was!.lines.get(plan.title))));
      let dxRight = was?.dxRight ?? null;
      let fixed = was?.fixed ?? null;
      if (fillPackage || stale) {
        const isOpen = (account: CgwAccountGroup) => account.open;
        const now = packageOf(shown.plans);
        const line = now.flatMap((plan) => plan.rows).find((row) => row.some(isOpen));
        const before = new Map(now.map((plan) => [plan.title, plan.rows]));
        const longest = Math.max(0, ...now.map((plan) => plan.accounts.length));
        const filled = Array.from({ length: longest }, (_, i) =>
          standing(withRows((plan) => fillLines(before.get(plan.title)!, isOpen, i + 1))),
        );
        const lineKey = line ? line.map((account) => account.key).join() : null;
        const keep = shown !== closedLines && lineKey !== null && lineKey === fixed;
        shown = filled.length > 0 ? chooseFill(closedLines, shown, filled, keep) : closedLines;
        fixed = lineKey;
        // The DX table goes to the canvas's right edge at the new zoom.
        dxRight = dxRows.length > 0 ? spineX - leftReserveWidth() + canvasW / shown.zoom - rightMarginWidth() : null;
      }
      scene.packageFill =
        shown === closedLines
          ? null
          : {
              lines: new Map(packageOf(shown.plans).map((plan) => [plan.title, plan.rows.map((row) => row.map((a) => a.key))])),
              fixed,
              canvasW,
              canvasH,
              dxRight,
            };
    }
    const trayPlans = shown.plans;
    // The tiers keep their left edge. A filled package only grows to the right.
    const boardW = shown.w;
    const shelves: Shelf[] = [];
    for (const plan of trayPlans) {
      shelves.push({
        items: plan.accounts.flatMap((account) => account.regions.flatMap((region) => region.items)),
        top: 0,
        h: plan.h,
        tray: plan,
      });
    }
    if (shelves.length === 0) return;
    // The all-collapsed board ends at bottomY. Its top is the anchor, so an
    // open card grows the board downward and the tiers above it stay put.
    // One band per gap between shelves; a board of a single shelf still gets
    // one band underneath to wire along.
    const boardH =
      shutPlans.reduce((sum, plan) => sum + plan.h, 0) + Math.max(1, shelves.length - 1) * bandGap;
    let y = bottomY - boardH;
    for (const s of shelves) {
      s.top = y;
      y = s.top + s.h + bandGap;
    }
    // The DX table's right edge is the canvas's, at the zoom the fit will
    // take: spare room falls between the two tables. An open card keeps it.
    let dxRight = held != null ? heldOverviewWrap?.dxRight ?? null : null;
    if (dxRows.length > 0 && dxRight === null) {
      const need = BOARD_SPINE + frameW + overviewDxWidth(dxRows) + reserved;
      const measured = fitOpen ? trayPlans : shutPlans;
      const spanned = (canvasW * overviewHeight(measured, bandGap, dxRows)) / fitH;
      dxRight = spineX - leftReserveWidth() + Math.max(need, spanned) - rightMarginWidth();
    }
    heldOverviewWrap = { w: totalW, canvasW, canvasH, dxRight };
    if (shown !== closedLines) dxRight = scene.packageFill?.dxRight ?? dxRight;
    chipBoxRef.current = {
      x1: cx - frameW / 2 - BOARD_PAD,
      y1: shelves[0].top - BOARD_PAD,
      x2: cx - frameW / 2 + boardW + BOARD_PAD,
      y2: shelves[shelves.length - 1].top + shelves[shelves.length - 1].h + BOARD_PAD,
      spineX,
      boardTop: shelves[0].top,
    };

    // Where each object sits and which shelf row it is on. Objects pin DOWN to the
    // band below them and UP to the band above, whichever exist, so every lit route
    // has an idle stub underneath it.
    // Where each tray object meets the board wires. Overview relationship
    // segments follow these leads.
    const anchors = new Map<string, { borderX: number; midY: number; vx: number; lineY: number }>();
    // One vertical on the left of the board, and one horizontal under each
    // row of account cards. Between tiers that horizontal stays above the
    // dark split line of the upper tier.
    const rowWires: { y: number; x2: number; key: string; cards: string[] }[] = [];
    // A vertical in each gap between sibling account cards. A middle row
    // meets the horizontal above it and the one under it. The top row of a
    // tier meets only the line under it, and the bottom row only the line
    // above it.
    // `top`/`bottom` are the row's own span: only leads inside it extend the
    // vertical, so a gap never runs through another row or an open card's line.
    const siblingGaps: {
      key: string;
      x: number;
      y1: number;
      y2: number;
      upper: boolean;
      lower: boolean;
      top: number;
      bottom: number;
    }[] = [];
    // A stub from a vertical to an object, ending at the middle of its left edge.
    // `baseY` is set when the vertical has to be grown up from the horizontal
    // under the row, because no vertical already stands on that object's left.
    const objectLeads: { key: string; vx: number; y: number; x2: number }[] = [];
    const raisedLeads: { key: string; vx: number; y: number; x2: number; baseY: number }[] = [];
    // Objects in a collapsed card, waiting for the row line under their line.
    const tuckedPorts: { id: string; borderX: number; midY: number; vx: number }[] = [];
    const placeCustomerGateways = (top: number, cgwPlan: CgwRackPlan, drawRule: boolean): { y: number; x2: number } => {
      let last = { y: top, x2: spineX };
      const m = cgwPlan.metrics;
      const tierLeft = cx - frameW / 2;
      // The VPCs-only tier has the shared tier's cards, colours and reveal.
      const tgwTier =
        cgwPlan.title === "Master Transit Gateways" ||
        cgwPlan.title === SHARED_TIER_TITLE ||
        cgwPlan.title === VPC_ONLY_TIER_TITLE;
      const tgwTierKind = cgwPlan.title === "Master Transit Gateways" ? "master" : "shared";
      boardAdd(tierLeft + cgwPlan.w / 2, top + CGW_TIER_TITLE / 2, cgwPlan.w, CGW_TIER_TITLE, "cgw-title", {
        cgwLabel: cgwPlan.title,
        animKey: `title|${cgwPlan.title}`,
      });
      // The dark rule separates this tier from the one below it. The bottom
      // tier, and a board with only one tier, have nothing under them.
      if (drawRule) {
        boardAdd(tierLeft + boardW / 2, top + cgwPlan.h - 16 - CGW_RULE / 2, boardW, CGW_RULE, "cgw-rule", {
          animKey: `rule|${cgwPlan.title}`,
        });
      }
      let rowTop = top + CGW_RACK_HEAD;
      const ruleY = top + cgwPlan.h - 16 - CGW_RULE / 2;
      const tierRows: { y: number; gaps: CardGap[]; top: number; bottom: number }[] = [];
      // The vertical on a card's left. The first card of a row has the backbone.
      type CardGap = { key: string; x: number };
      type WireObj = {
        id: string;
        borderX: number;
        left: number;
        right: number;
        top: number;
        bottom: number;
        mid: number;
        boxLeft: number;
      };
      const overlapsY = (a: WireObj, b: WireObj) => a.top < b.bottom - 1 && b.top < a.bottom - 1;
      // Centre of each vacated slot, by card key, for the open card's expander.
      const slotMarks = new Map<string, { x: number; y: number }>();
      cgwPlan.lines.forEach((cardLine, ri) => {
        let rowRight = tierLeft;
        const gaps: CardGap[] = [];
        const bundles: {
          leadX: number;
          objects: WireObj[];
          regions: { left: number; right: number }[];
        }[] = [];
        // The vacated slot of an open card, in the card line above it.
        for (const slot of cardLine.slots) {
          boardAdd(tierLeft + slot.x + slot.w / 2, rowTop + cardLine.h / 2, slot.w, cardLine.h, "cgw-slot", {
            animKey: `slot|${slot.key}`,
          });
          slotMarks.set(slot.key, { x: tierLeft + slot.x + slot.w / 2, y: rowTop + cardLine.h / 2 });
          rowRight = Math.max(rowRight, tierLeft + slot.x + slot.w);
        }
        cardLine.cards.forEach(({ account, x }) => {
          const cardLeft = tierLeft + x;
          const atEdge = x < 0.5;
          const leadX = atEdge ? spineX : cardLeft - m.frameGap / 2;
          gaps.push({ key: account.key, x: leadX });
          const cardTop = rowTop;
          const cardW = account.open ? account.w : account.cw;
          const cardH = account.open ? account.h : account.ch;
          const titleChrome = m.insetY + m.titleH + m.afterTitle + (account.open ? launchHeadExtra(cgwPlan.title, m) : 0);
          // The band the title, toggle and launch tab share, above the regions.
          const headBand = titleChrome - m.afterTitle;
          const regionNames = account.regions.map((reg) => reg.name).filter((name) => name);
          const members = account.regions.flatMap((reg) => reg.items);
          const head = cardHeadRule(cgwPlan.title);
          const tall = account.open && head.tallHead;
          const toggleD = head.tallHead ? CARD_TOGGLE_TALL_D : CARD_TOGGLE_D;
          // An open card on a launch tier carries the launch tab on its right edge.
          const launchTgw =
            head.launch && account.open ? members.find((n) => n.is(".TransitGateway, .VpcPort")) : undefined;
          const launchW = launchTgw ? launchSize(cgwPlan.title, m).w : 0;
          boardAdd(
            cardLeft + cardW / 2,
            cardTop + cardH / 2,
            cardW,
            cardH,
            [
              "cgw-account core-card",
              tgwTier ? "cgw-account-tgw" : "",
              account.open ? "" : "core-collapsed",
              head.headHover ? "head-hover" : "",
            ].join(" ").trim(),
            {
              cgwLabel: account.title,
              textMax: cardW - 2 * m.insetX - toggleD - 8,
              insetX: m.insetX,
              insetY: account.open ? (tall ? (headBand - m.titleH) / 2 + 1 : m.insetY) : (cardH - m.titleH) / 2,
              accountId: account.accountId,
              tgwTier: tgwTier ? tgwTierKind : "",
              cardKey: account.key,
              animKey: account.key,
              open: account.open,
              headY1: cardTop,
              headY2: cardTop + (account.open ? titleChrome : cardH),
              regionNames,
              members: members.map((n) => n.id()),
              ...portCounts(members),
              tierName: cgwPlan.title,
            },
          );
          // The expander: a bullet in the vacated slot and a straight line
          // down to the open card's top edge. A slot past the card's right
          // edge drops to the title strip and turns in to that edge.
          const toggleCentreY = !account.open
            ? cardTop + cardH / 2
            : tall
              ? cardTop + headBand / 2
              : cardTop + m.insetY + m.titleH / 2;
          // The launch tab starts where the title strip ends: level with the
          // top of the card's first region row.
          const launchTop = cardTop + titleChrome;
          const mark = account.open ? slotMarks.get(account.key) : undefined;
          if (mark && cardTop > mark.y) {
            const tone = tgwTier ? " cgw-expander-tgw" : "";
            // Past the card's right edge the line turns in to the middle of
            // the title strip's edge. The launch tab starts below the strip,
            // so the line never reaches it.
            const cardRight = cardLeft + cardW;
            if (mark.x <= cardRight - EXPANDER_DOT) {
              boardAdd(mark.x, (mark.y + cardTop) / 2, EXPANDER_W, cardTop - mark.y, `cgw-expander${tone}`);
            } else {
              const elbowY = toggleCentreY;
              const downH = elbowY - mark.y + EXPANDER_W / 2;
              boardAdd(mark.x, mark.y + downH / 2, EXPANDER_W, downH, `cgw-expander${tone}`);
              boardAdd((cardRight + mark.x) / 2, elbowY, mark.x - cardRight, EXPANDER_W, `cgw-expander${tone}`);
            }
            boardAdd(mark.x, mark.y, EXPANDER_DOT, EXPANDER_DOT, `cgw-expander-dot${tone}`);
          }
          if (launchTgw) {
            boardAdd(cardLeft + cardW + launchW / 2, launchTop + headBand / 2, launchW, headBand, "cgw-launch", {
              animKey: `launch|${account.key}`,
              cardKey: account.key,
              accountId: account.accountId,
            });
          }
          const toggleY = toggleCentreY;
          if (head.toggle !== "none") {
            boardAdd(
              cardLeft + cardW - m.insetX - toggleD / 2,
              toggleY,
              toggleD,
              toggleD,
              account.open ? "cgw-toggle is-open" : "cgw-toggle",
              { animKey: `toggle|${account.key}`, cardKey: account.key, open: account.open, toggleStyle: head.toggle },
            );
          }
          for (const n of members) scene.rowCard.set(n.id(), account.key);
          if (!account.open) {
            // The card's port is the middle of its left edge, on the gap
            // vertical (or the backbone). Every board link of an object in
            // the card ends there.
            const midY = cardTop + cardH / 2;
            objectLeads.push({ key: account.key, vx: leadX, y: midY, x2: cardLeft });
            for (const n of members) {
              tuck.add(n.id());
              n.position(PARKED);
              tuckedPorts.push({ id: n.id(), borderX: cardLeft, midY, vx: leadX });
            }
            rowRight = Math.max(rowRight, cardLeft + cardW);
            return;
          }
          let by = cardTop + titleChrome;
          const wireObjects: WireObj[] = [];
          const wireRegions: { left: number; right: number }[] = [];
          account.regionRows.forEach((line, regionRow) => {
            let startCol = 0;
            const unitStep = oneObjectUnitWidth(m) + m.frameGap;
            for (const reg of line) {
            const regionLeft = cardLeft + m.insetX + startCol * unitStep;
            const regionTop = by;
            wireRegions.push({ left: regionLeft, right: regionLeft + reg.w });
            const regionKey = overviewCardKey("region", cgwPlan.title, account.accountId, reg.name);
            boardAdd(
              regionLeft + reg.w / 2,
              regionTop + reg.h / 2,
              reg.w,
              reg.h,
              tgwTier ? "cgw-region cgw-region-tgw" : "cgw-region",
              {
                cardKey: regionKey,
                animKey: regionKey,
                // The card the region sits in and the rows inside it: hover and
                // a click on a region light every row's path.
                ownerCard: account.key,
                members: reg.items.map((n) => n.id()),
                ...portCounts(reg.items),
                accountId: account.accountId,
                regionName: reg.name,
                tierName: cgwPlan.title,
                tipName: reg.name,
                ...(tgwTier ? { tgwTier: tgwTierKind } : {}),
              },
            );
            if (reg.name) {
              const textW = Math.round(reg.name.length * 7.1);
              const pillW = Math.min(reg.w - 2 * m.insetX, 8 + 14 + 6 + textW + 12);
              const pillY = regionTop + m.insetY + CGW_PILL_H / 2;
              boardAdd(regionLeft + m.insetX + pillW / 2, pillY, pillW, CGW_PILL_H, "cgw-pill", {
                cgwLabel: reg.name,
                textMax: Math.max(24, pillW - 36),
                animKey: `pill|${regionKey}`,
              });
              boardAdd(regionLeft + m.insetX + 8 + 7, pillY, 14, 14, "cgw-pin", { animKey: `pin|${regionKey}` });
            }
            const columns = cgwColumns(reg.items);
            const contentTop = regionTop + (reg.name ? m.insetY + CGW_PILL_H + 10 : m.insetY);
            columns.forEach((column, columnIndex) => {
              let y = contentTop;
              const boxLeft = regionLeft + m.insetX + columnIndex * (m.boxW + CGW_COL_GAP);
              column.forEach((item, itemIndex) => {
                if (itemIndex > 0) y += m.gapY;
                const painted = cgwPainted(item);
                const mid = y + painted.h / 2;
                item.position({ x: boxLeft + m.boxW / 2, y: mid });
                // A region port is the region card's left edge: its links end there.
                const port = item.hasClass("VpcPort");
                const borderX = port ? regionLeft : boxLeft + (m.boxW - painted.w) / 2;
                wireObjects.push({
                  id: item.id(),
                  borderX,
                  left: borderX,
                  right: port ? borderX + 1 : borderX + painted.w,
                  top: mid - painted.h / 2,
                  bottom: mid + painted.h / 2,
                  mid,
                  boxLeft,
                });
                y += painted.h;
              });
            });
            startCol += reg.cols;
            }
            by += account.regionRowHeights[regionRow] + m.frameGap;
          });
          bundles.push({ leadX, objects: wireObjects, regions: wireRegions });
          rowRight = Math.max(rowRight, cardLeft + account.w);
        });
        const rowBottom = rowTop + cardLine.h;
        const isLast = ri === cgwPlan.lines.length - 1;
        let lineY = rowBottom + Math.min(12, m.frameGap / 2);
        if (isLast) lineY = Math.min(lineY, ruleY - CGW_RULE / 2 - 8);
        // A row line goes by its first card, open or not.
        const firstSlot = cardLine.slots.find((slot) => slot.x < 0.5);
        const firstCard = cardLine.cards[0].account;
        const rowKey = firstSlot?.key ?? (firstCard.open ? `open|${firstCard.key}` : firstCard.key);
        const rowCards = [...cardLine.slots, ...cardLine.cards.map((c) => ({ key: c.account.key, x: c.x }))]
          .sort((a, b) => a.x - b.x)
          .map((c) => c.key);
        rowWires.push({ y: lineY, x2: rowRight, key: rowKey, cards: rowCards });
        last = { y: lineY, x2: rowRight };
        for (const bundle of bundles) {
          // The line between two regions is already there. An object uses it
          // when nothing else sits on its left. A new vertical is added only
          // when another object is in the way.
          const lines = [bundle.leadX];
          for (let i = 1; i < bundle.regions.length; i++) {
            lines.push((bundle.regions[i - 1].right + bundle.regions[i].left) / 2);
          }
          const ordered = [...bundle.objects].sort((a, b) => a.borderX - b.borderX || a.mid - b.mid);
          for (const obj of ordered) {
            const open = lines
              .filter((x) => x < obj.borderX - 1)
              .sort((a, b) => b - a)
              .find(
                (x) =>
                  !bundle.objects.some(
                    (o) => o !== obj && overlapsY(o, obj) && o.right > x + 1 && o.left < obj.borderX - 1,
                  ),
              );
            let vx = open;
            if (vx == null) {
              vx = obj.boxLeft - CGW_COL_GAP / 2;
              if (!lines.some((x) => Math.abs(x - vx!) < 1)) lines.push(vx);
            }
            if (Math.abs(vx - bundle.leadX) < 0.5) objectLeads.push({ key: obj.id, vx, y: obj.mid, x2: obj.borderX });
            else raisedLeads.push({ key: obj.id, vx, y: obj.mid, x2: obj.borderX, baseY: lineY });
            const wireAnchor = { borderX: obj.borderX, midY: obj.mid, vx, lineY };
            anchors.set(obj.id, wireAnchor);
            scene.anchors.set(obj.id, wireAnchor);
          }
        }
        for (const port of tuckedPorts.splice(0)) {
          const wireAnchor = { borderX: port.borderX, midY: port.midY, vx: port.vx, lineY };
          anchors.set(port.id, wireAnchor);
          scene.anchors.set(port.id, wireAnchor);
        }
        tierRows.push({ y: lineY, gaps, top: rowTop, bottom: rowBottom });
        rowTop += cardLine.h + m.frameGap;
      });
      tierRows.forEach((r, i) => {
        const only = tierRows.length === 1;
        const meetsUpper = i > 0;
        const meetsLower = only || i < tierRows.length - 1;
        const y1 = meetsUpper ? tierRows[i - 1].y : r.top;
        const y2 = meetsLower ? r.y : r.bottom;
        for (const { key, x } of r.gaps) {
          if (x === spineX) {
            // Drawn as part of the backbone. A slide starts or ends there.
            scene.fold(`gap|${key}`, x, (y1 + y2) / 2, TRACE_W, y2 - y1);
            scene.fold(`gap-up|${key}`, x, y1, VIA_D, VIA_D);
            scene.fold(`gap-down|${key}`, x, y2, VIA_D, VIA_D);
            continue;
          }
          siblingGaps.push({ key, x, y1, y2, upper: meetsUpper, lower: meetsLower, top: r.top, bottom: r.bottom });
        }
      });
      return last;
    };
    // With a DX table the row lines that run on to it divide the tiers.
    const tierEnds = shelves.map((s, row) => ({
      ...placeCustomerGateways(s.top, s.tray, row < shelves.length - 1 && dxRows.length === 0),
      title: s.tray.title,
      items: s.items,
    }));
    if (rowWires.length > 0) {
      const leadsAt = (x: number) => objectLeads.filter((lead) => lead.vx === x).map((lead) => lead.y);
      const spineYs = leadsAt(spineX);
      const y1 = Math.min(...rowWires.map((w) => w.y), ...spineYs);
      const y2 = Math.max(...rowWires.map((w) => w.y), ...spineYs);
      if (chipBoxRef.current) {
        chipBoxRef.current.spineY1 = y1;
        chipBoxRef.current.spineY2 = y2;
      }
      vLine(spineX, y1, y2, "spine");
      for (const w of rowWires) {
        hLine(spineX, w.x2, w.y, `row|${w.key}`, w.cards);
        via(spineX, w.y, `row-via|${w.key}`, w.cards);
      }
      for (const g of siblingGaps) {
        const ys = leadsAt(g.x).filter((y) => y >= g.top - 1 && y <= g.bottom + 1);
        vLine(g.x, Math.min(g.y1, ...ys), Math.max(g.y2, ...ys), `gap|${g.key}`);
        if (g.upper) via(g.x, g.y1, `gap-up|${g.key}`);
        else scene.fold(`gap-up|${g.key}`, g.x, g.y1, VIA_D, VIA_D);
        if (g.lower) via(g.x, g.y2, `gap-down|${g.key}`);
        else scene.fold(`gap-down|${g.key}`, g.x, g.y2, VIA_D, VIA_D);
      }
      for (const lead of objectLeads) {
        hLine(lead.vx, lead.x2, lead.y, `lead|${lead.key}`);
        via(lead.vx, lead.y, `lead-via|${lead.key}`);
      }
      const raised = new Map<string, { vx: number; baseY: number; leads: { key: string; y: number; x2: number }[] }>();
      for (const lead of raisedLeads) {
        const key = `${lead.vx}:${lead.baseY}`;
        const group = raised.get(key) ?? { vx: lead.vx, baseY: lead.baseY, leads: [] };
        group.leads.push({ key: lead.key, y: lead.y, x2: lead.x2 });
        raised.set(key, group);
      }
      for (const group of raised.values()) {
        const top = Math.min(...group.leads.map((lead) => lead.y));
        vLine(group.vx, group.baseY, top, `raised|${group.leads[0].key}`);
        via(group.vx, group.baseY, `raised-via|${group.leads[0].key}`);
        for (const lead of group.leads) {
          hLine(group.vx, lead.x2, lead.y, `lead|${lead.key}`);
          via(group.vx, lead.y, `lead-via|${lead.key}`);
        }
      }
    }

    // Overview relationships ride the wires already drawn: each object's lead
    // to its vertical, then the row line and the left spine between them.
    // Hidden until both ends are in the highlighted set. Axis-aligned only,
    // so the stroke cannot cut across an account card.
    const overviewSeg = (
      x1: number,
      y1: number,
      x2: number,
      y2: number,
      a: string,
      b: string,
      role: string,
      cls = "chip-route chip-route-overview",
    ) => {
      const dx = Math.abs(x2 - x1);
      const dy = Math.abs(y2 - y1);
      if (dx < 1 && dy < 1) return;
      if (dx >= 1 && dy >= 1) return;
      boardAdd((x1 + x2) / 2, (y1 + y2) / 2, dx >= 1 ? dx : ROUTE_W, dy >= 1 ? dy : ROUTE_W, cls, {
        a,
        b,
        kind: "overview",
        wireKey: `route|${a}|${b}|${role}`,
      });
    };
    const joinTray = (a: Rail, b: Rail, aId: string, bId: string) => {
      joinRows((x1, y1, x2, y2, role) => overviewSeg(x1, y1, x2, y2, aId, bId, role), a, b, spineX);
    };
    // A peering of two account-owned gateways. A tucked gateway's anchor is its
    // card's port, the same place its other links end.
    cy.edges(".chip-link").forEach((e) => {
      const source = e.source();
      const target = e.target();
      if (source.id() === target.id()) return;
      if (source.data("tgwMode") === "shared" || target.data("tgwMode") === "shared") return;
      const a = anchors.get(source.id());
      const b = anchors.get(target.id());
      if (!a || !b) return;
      joinRows(
        (x1, y1, x2, y2, role) => overviewSeg(x1, y1, x2, y2, source.id(), target.id(), role, RELATION_CLASS),
        a,
        b,
        spineX,
      );
    });
    if (dxRows.length > 0 && dxRight !== null) {
      const linked = tierEnds.filter((t, i) => i === 0 || t.title !== VPC_ONLY_TIER_TITLE);
      const rails = new Map<string, CoreRail>();
      for (const t of tierEnds) {
        for (const n of t.items) {
          const a = anchors.get(n.id());
          if (a) rails.set(n.id(), { ...a, lastY: t.y });
        }
      }
      const shown = new Set(dxRows.map((r) => r.id));
      const links = dxLinksOf(cy, (id) => shown.has(id) || rails.has(id));
      const plan = planOverviewDx({
        rows: dxRows,
        links,
        level: tierEnds[0].y,
        end: Math.max(...linked.map((t) => t.y)),
        right: dxRight,
        spineX,
        tierLines: linked,
        rails,
      });
      placeDxTable(cy, scene, plan, links);
      if (chipBoxRef.current) {
        chipBoxRef.current.x2 = Math.max(chipBoxRef.current.x2, plan.x2 + BOARD_PAD);
        chipBoxRef.current.y2 = Math.max(chipBoxRef.current.y2, plan.y2 + BOARD_PAD);
      }
    }
    cy.edges(".board-link").forEach((e) => {
      const kind = String(e.data("linkKind") ?? "");
      if (kind !== "own" && kind !== "edge" && kind !== "external") return;
      const aId = e.source().id();
      const bId = e.target().id();
      if (aId === bId) return;
      const a = anchors.get(aId);
      const b = anchors.get(bId);
      if (a && b) joinTray(a, b, aId, bId);
    });
  };

  // Chipset mode holds only while the whole peer band is board material.
  const chipMode = !focus && peers.nonempty() && peers.filter((n) => !n.hasClass("tray-card")).empty();
  if (chipMode) {
    layoutChipset(peers.toArray() as NodeSingular[], centerX, bandTop - GAP_Y);
  } else if (peers.nonempty()) {
    // Many logical TGWs make a single row too wide (everything shrinks to fit),
    // so lay the peers out as a roughly square, centered matrix. The grid's
    // bottom edge sits at peersBottom and it grows upward from there.
    const peersBottom = bandTop - GAP_Y;
    const items = peers.toArray() as NodeSingular[];
    const cols = Math.max(1, Math.ceil(Math.sqrt(items.length)));
    const gapY = GAP_Y * 0.6;
    const rows: NodeSingular[][] = [];
    for (let i = 0; i < items.length; i += cols) rows.push(items.slice(i, i + cols));
    const rowHeights = rows.map((r) => r.reduce((h, n) => Math.max(h, bb(n).h), 0));
    const totalH =
      rowHeights.reduce((a, b) => a + b, 0) + gapY * Math.max(0, rows.length - 1);
    let rowTop = peersBottom - totalH;
    rows.forEach((row, ri) => {
      let rowW = row.reduce((w, n) => w + bb(n).w, 0);
      rowW += GAP_X * Math.max(0, row.length - 1);
      let px = centerX - rowW / 2;
      row.forEach((p) => {
        placeTopLeft(p, px, rowTop);
        px += bb(p).w + GAP_X;
      });
      rowTop += rowHeights[ri] + gapY;
    });
  }

  clearTucked(cy, scene, tuck);
}

// A card's counts for its hover card. Region ports are not objects; a
// VPCs-only card counts the VPCs behind them instead.
function portCounts(items: NodeSingular[]): { objectCount: number; vpcCount?: number } {
  const ports = items.filter((n) => n.hasClass("VpcPort"));
  const objectCount = items.length - ports.length;
  if (ports.length === 0) return { objectCount };
  const vpcCount = ports.reduce((sum, n) => sum + Number(cgwProps(n)["vpcCount"] ?? 0), 0);
  return { objectCount, vpcCount };
}

// Tucked rows: touch only the rows whose state changes.
function clearTucked(cy: Core, scene: BoardScene, tuck: ReadonlySet<string>): void {
  scene.graphRows(cy).all.forEach((n) => {
    if (n.hasClass("card-tucked") && !tuck.has(n.id())) n.removeClass("card-tucked");
  });
  for (const id of tuck) {
    const n = cy.getElementById(id);
    if (!n.hasClass("card-tucked")) n.addClass("card-tucked");
  }
}

function accountViewMetrics(): AccountBoardMetrics {
  return {
    cellW: ACCT_CELL_W,
    iconSize: ACCT_ICON_SIZE,
    plateW: ACCT_PLATE_W,
    plateH: ACCT_PLATE_H,
    plateGap: ACCT_PLATE_GAP,
    colGap: ACCT_COL_GAP,
    titleW: ACCT_TITLE_W,
    titleH: ACCT_TITLE_H,
    titleGap: ACCT_TITLE_GAP,
    groupHead: ACCT_GROUP_HEAD,
    tierGap: ACCT_TIER_GAP,
    toggleD: VPC_TOGGLE_D,
    toggleGap: VPC_TOGGLE_GAP,
    lineGap: ACCT_STUB,
    rowGap: 24,
    traceW: TRACE_W,
    viaD: VIA_D,
    busLines: ACCT_BUS_LINES,
    busPitch: ACCT_BUS_PITCH,
  };
}

// The ingress column's route lits (DetailViewIngressLitRule): from each VPC,
// each subnet of an open VPC and each open transit gateway to the column
// objects it lights, along its lead, the middle backbone line, the VPC
// connection line and the ingress backbone; and from each protector to what
// it protects (a Shield beside its kind: the short link; a web ACL: its stub,
// the ingress backbone, the other stub). An orphan gets none.
function wireIngressRoutes(
  cy: Core,
  column: readonly NodeSingular[],
  at: { colX: number; boneX: number; vpcLineY: number; litBusX: number },
  vpcLeads: ReadonlyMap<string, { x: number; top: number }>,
  tails: ReadonlyMap<string, { subnets: { id: string; x: number; top: number }[] }>,
  anchors: ReadonlyMap<string, RouteAnchor>,
  ownPaths: Map<string, { a: string; b: string; points: [number, number][] }>,
): void {
  const regionOf = (id: string) => {
    const p = cgwProps(cy.getElementById(id) as NodeSingular);
    return typeof p["region"] === "string" ? p["region"] : undefined;
  };
  const edge = at.colX + INGRESS_TILE / 2;
  const intoColumn = (y: number): [number, number][] => [
    [at.boneX, at.vpcLineY],
    [at.boneX, y],
    [edge, y],
  ];
  const starts: { ref: DetailIngressStartRef; head: [number, number][] }[] = [];
  for (const [vpc, lead] of vpcLeads) {
    starts.push({ ref: { kind: "Vpc", id: vpc, region: regionOf(vpc) }, head: [[lead.x, lead.top], [lead.x, at.vpcLineY]] });
  }
  for (const [vpc, tail] of tails) {
    for (const sub of tail.subnets) {
      const line = anchors.get(sub.id)?.lineY;
      if (line === undefined) continue;
      starts.push({
        ref: { kind: "Subnet", id: sub.id, vpc, region: regionOf(vpc) },
        head: [[sub.x, sub.top], [sub.x, line], [at.litBusX, line], [at.litBusX, at.vpcLineY]],
      });
    }
  }
  cy.nodes(".TransitGateway:visible").forEach((t) => {
    const a = anchors.get(t.id());
    if (!a || t.data("collapsed") === true) return;
    starts.push({
      ref: { kind: "Tgw", id: t.id() },
      head: [[a.x, a.attachY], [a.x, a.lineY], [at.litBusX, a.lineY], [at.litBusX, at.vpcLineY]],
    });
  });
  const placed = column.filter((n) => n.position("x") !== PARKED.x || n.position("y") !== PARKED.y);
  for (const n of placed) {
    const group = n.data("ingressGroup") as DetailIngressGroup | undefined;
    if (!group) continue;
    const y = n.position("y");
    for (const { ref, head } of starts) {
      if (!ingressLinkAllowed(ref, group)) continue;
      ownPaths.set(`ingress|${ref.id}|${n.id()}`, { a: ref.id, b: n.id(), points: [...head, ...intoColumn(y)] });
    }
    for (const target of group.protects) {
      const t = cy.getElementById(target);
      if (t.empty()) continue;
      const ty = t.position("y");
      const points: [number, number][] =
        n.position("x") < at.colX - 1 && Math.abs(ty - y) < 0.5
          ? [[n.position("x") + INGRESS_TILE / 2, y], [at.colX - INGRESS_TILE / 2, y]]
          : [[edge, y], [at.boneX, y], [at.boneX, ty], [edge, ty]];
      ownPaths.set(`ingress-protect|${n.id()}|${target}`, { a: n.id(), b: target, points });
    }
  }
}

// The account view's VPC row in reading order: region, then name. The
// ingress map keeps the same order.
export function accountVpcRow(regions: NodeCollection): NodeSingular[] {
  const regionName = (n: NodeSingular) => String(n.data("displayLabel") ?? "");
  return (regions.filter((r) => r.parent().empty() && r.children(".Vpc:visible").nonempty()).toArray() as NodeSingular[])
    .sort((a, b) => regionName(a).localeCompare(regionName(b)))
    .flatMap((r) =>
      (r.children(".Vpc:visible").toArray() as NodeSingular[]).sort((a, b) =>
        String(a.data("displayLabel") ?? "").localeCompare(String(b.data("displayLabel") ?? "")),
      ),
    );
}

// The account view on the DetailViewGridRule grid: the core table split
// around the MainBackbone, the routing tier under it, and the VPC table at the
// bottom, each in its own block of canvas cells. Objects keep their model
// size, so the grid is in screen space and one zoom (the largest that fits
// every block) turns it into model units. The frame it covers is
// `scene.accountFrame`, which the fit maps onto the canvas.
function layoutAccountView(
  cy: Core,
  scene: BoardScene,
  accountId: string,
  visible: NodeCollection,
  regions: NodeCollection,
  moveBy: (n: NodeSingular, dx: number, dy: number) => void,
): void {
  const m = accountViewMetrics();
  const objects: AccountBoardObject[] = [];
  const tables: AccountBoardObject[] = [];
  visible.filter(`.${ACCOUNT_OBJ_CLASS}`).forEach((n) => {
    const tier = detailTierOf(String(n.data("nodeLabel") ?? ""), String(n.data("tgwMode") ?? ""));
    if (!tier) return;
    const p = cgwProps(n);
    const alias = typeof p["accountAlias"] === "string" && p["accountAlias"] ? p["accountAlias"] : "";
    const region = typeof p["region"] === "string" ? p["region"] : "";
    const tgw = n.hasClass("TransitGateway");
    const label = String((tgw ? n.data("trayLabel") : null) ?? n.data("displayLabel") ?? n.id());
    const owner = propAccountId(n) || "unknown";
    (tier === ROUTING_TIER_TITLE ? tables : objects).push({
      id: n.id(),
      tier,
      accountId: owner,
      account: alias || owner,
      region,
      label,
      expandable: tgw && propAccountId(n) === accountId,
      open: tgw && n.data("collapsed") !== true,
    });
  });
  // Direct Connect: a container at the right edge, in a column of its own.
  // With none, nothing is reserved and the page is unchanged.
  const dxRows = dxRowsOf(visible.toArray() as NodeSingular[]);
  const dxReserve = detailDxReserve(dxRows);
  const regionName = (n: NodeSingular) => String(n.data("displayLabel") ?? "");
  const shownRegions = regions.filter((r) => r.parent().empty() && r.children(".Vpc:visible").nonempty()) as NodeCollection;
  const vpcs = accountVpcRow(shownRegions);
  // Other accounts' VPCs peered with these: a block right of the row.
  const peers = vpcs.length > 0 ? peerVpcRow(visible) : [];
  const peerHead = peers.length > 0 ? PEER_ACCOUNT_PAD : 0;
  // A region keeps one colour in every tier, the VPC tier and its peers included.
  const regionIndex = regionIndexOf([
    ...objects.map((o) => o.region),
    ...dxRows.map((r) => r.region),
    ...shownRegions.map(regionName),
    ...peers.map((v) => String(v.data("region") ?? "")).filter(Boolean),
  ]);
  // Packed once with no backbone gap first: the fit needs each side's width.
  const draftTier = vpcs.length > 0 ? packVpcTier(vpcs, 0, moveBy, peers) : null;

  // Screen cells. The core table and the routing tier keep out of the
  // backbone's columns, so each has one side's width to fill.
  const cw = cy.width() || 1600;
  const ch = cy.height() || 900;
  const screen = (region: DetailViewGridRegion) => gridRect(region, cw / GRID_N, ch / GRID_N);
  const bone = screen("backbone");
  const boneHalf = (bone.x2 - bone.x1) / 2;
  const sideRoom = Math.max(1, bone.x1 - screen("core").x1 - GRID_PAD);
  // The core table and the routing tier share one height cap (rows 1-12);
  // the routing tier may reach up into empty core rows.
  const upperRoom = Math.max(1, screen("routing").y2 - screen("core").y1 - 2 * GRID_PAD);
  // Everything stacks from the top, so the page height is the last limit.
  const pageRoom = Math.max(1, ch - 2 * GRID_PAD);
  // From the backbone's centre to the page edge.
  const halfRoom = Math.max(1, cw / 2 - GRID_PAD);
  const titleRoom = m.titleGap + m.titleW;

  // Route tables have a stub and a row line for each kind of wire.
  const routingMetrics = m;
  const routingAt = { tiers: DetailViewRoutingTierRule, leadPair: VPC_LEAD_PAIR };
  const routingDraft = planAccountBoard(tables, tables.length, routingMetrics, { spineX: 0, inner: m.colGap, top: 0, titleX: 0, ...routingAt });
  const routingH = tables.length > 0 ? routingDraft.bottom - routingDraft.top : 0;
  // The VPC connection lines: one per kind of wire.
  const vpcLinesH = (ACCOUNT_LINES - 1) * VPC_BUNDLE_PITCH;
  // The ingress column left of the VPC tier: one object per kind, and a
  // Shield object beside each kind it protects.
  const ingressAll = (visible.filter(`.${DETAIL_INGRESS_CLASS}`).toArray() as NodeSingular[]).sort(
    (a, b) => Number(a.data("ingressOrder") ?? 0) - Number(b.data("ingressOrder") ?? 0),
  );
  const ingress = ingressAll.filter((n) => !n.data("ingressBeside"));
  const shields = ingressAll.filter((n) => !!n.data("ingressBeside"));
  // Two containers, regional on top and global under it, each with the VPC
  // region rectangle's padding.
  const ingressBlocks = (["regional", "global"] as const)
    .map((c) => ingress.filter((n) => n.data("ingressContainer") === c))
    .filter((b) => b.length > 0);
  const columnW = (c: DetailIngressColumn) =>
    c.objects > 0 ? INGRESS_BOX_PAD + INGRESS_TILE + INGRESS_COL_GAP + (c.shields ? INGRESS_TILE + SHIELD_LINK : 0) : 0;
  const columnH = (c: DetailIngressColumn) =>
    c.objects > 0
      ? c.objects * INGRESS_STEP - INGRESS_ROW_GAP + c.containers * 2 * VPC_REGION_PAD + (c.containers - 1) * INGRESS_ROW_GAP
      : 0;
  const column: DetailIngressColumn = { objects: ingress.length, containers: ingressBlocks.length, shields: shields.length > 0 };
  const colW = columnW(column);
  const colH = columnH(column);
  const columnsOpen = [column, ...((cy.scratch(INGRESS_RESERVE) as DetailIngressColumn[] | undefined) ?? [])];
  const reservedColW = Math.max(...columnsOpen.map(columnW));
  const reservedColH = Math.max(...columnsOpen.map(columnH));
  const vpcHeight = (h: number) => VPC_LINE_INSET + vpcLinesH + VPC_REGION_DROP + peerHead + h;
  const vpcH = draftTier ? vpcHeight(Math.max(draftTier.h, colH)) : 0;
  // The same tier with a VPC open, whether or not one is.
  const reservedH = draftTier ? vpcHeight(Math.max(draftTier.reservedH, reservedColH)) : 0;
  // Each side of the VPC row, and the open container, fit in half the page,
  // the ingress column with the left side.
  // Beside an open container with security objects, the layout keeps their
  // place clear of the docked detail window, rolled up or not. The container
  // slides left of the backbone for it rather than shrink the page.
  const secured = vpcs.some((v) => v.data("collapsed") !== true && v.data("hasSecurityObjects") === true);
  const dockRoom = Math.max(1, halfRoom - (cw >= DOCK_MIN_CANVAS_W ? DETAIL_DOCK_W : 0));
  const slideAt = (tier: VpcTierPack, zoom: number) =>
    secured ? Math.min(Math.max(0, tier.openRightW + SECURITY_ROOM - Math.min(dockRoom / zoom, halfRoom / zoom - dxReserve)), Math.max(0, tier.openRightW - SPINE_KEEP)) : 0;
  const openFit = (left: number, right: number, withObjects: boolean, colW: number) =>
    withObjects
      ? Math.min(
          halfRoom / Math.max(left + colW + titleRoom, 1),
          (halfRoom + dockRoom) / Math.max(left + right + SECURITY_ROOM + colW + titleRoom, 1),
          dockRoom / (SPINE_KEEP + SECURITY_ROOM),
          (2 * halfRoom) / Math.max(left + right + SECURITY_ROOM + colW + titleRoom + dxReserve, 1),
          halfRoom / (SPINE_KEEP + SECURITY_ROOM + dxReserve),
        )
      : Math.min(halfRoom / Math.max(Math.max(left, right) + colW + titleRoom, 1), halfRoom / Math.max(right + dxReserve, 1));
  const vpcFit = draftTier
    ? Math.min(
        Math.max(1, halfRoom - boneHalf) / Math.max(draftTier.leftW + colW + titleRoom, 1),
        Math.max(1, halfRoom - boneHalf) / Math.max(draftTier.rightW + dxReserve, 1),
        openFit(draftTier.openLeftW, draftTier.openRightW, secured, colW),
      )
    : Infinity;
  // The same with any one of the VPCs open.
  const reservedFit = Math.min(
    vpcFit,
    Math.max(1, halfRoom - boneHalf) / Math.max((draftTier?.leftW ?? 0) + reservedColW + titleRoom, 1),
    ...vpcs.map((v) => {
      const reach = openReachOf(v);
      return openFit(reach.left, reach.right, v.data("hasSecurityObjects") === true, reservedColW);
    }),
  );
  // The line the DX table is centred on: the lowest core tier's, else the VPC
  // connection line, else a place of its own under the top.
  const dxCore = (plan: ReturnType<typeof planAccountBoard>) =>
    objects.length > 0 ? plan.spineY2 : plan.top + (draftTier ? VPC_LINE_INSET + LINE_ROW.lit * VPC_BUNDLE_PITCH : 0);
  const dxBand = (plan: ReturnType<typeof planAccountBoard>) => (objects.length > 0 ? plan.firstLineY + m.tierGap / 2 : plan.top);
  const zoomFor = (plan: ReturnType<typeof planAccountBoard>) => {
    const coreH = objects.length > 0 ? plan.bottom - plan.top : 0;
    const upperH = coreH + (coreH > 0 && routingH > 0 ? m.tierGap : 0) + routingH;
    const w = Math.max(plan.sideW, routingDraft.sideW) + titleRoom;
    const pageFit = (tierH: number) => pageRoom / Math.max(upperH + (upperH > 0 && tierH > 0 ? m.tierGap : 0) + tierH, 1);
    const capped = Math.min(upperRoom / Math.max(upperH, 1), pageFit(vpcH), vpcFit);
    // Upper tiers that pass their cap may still leave room for an open VPC.
    // The page then takes the size that holds any one of them, open or not, so
    // a toggle does not resize it.
    const roomy = draftTier ? Math.min(pageFit(reservedH), reservedFit) : 0;
    // The DX table: the core objects keep out of its column, and the page holds
    // all of it.
    const dxFit =
      dxRows.length > 0
        ? Math.min(
            Math.max(1, halfRoom - boneHalf) / (Math.max(plan.rightW, routingDraft.rightW) + dxReserve),
            pageRoom / (detailDxFrame(dxRows, dxCore(plan), dxBand(plan), m.groupHead).y2 - plan.top),
          )
        : 1;
    // Never blown up past natural size: a near-empty page stays at 1.
    return Math.min(1, sideRoom / Math.max(w, 1), dxFit, Math.max(capped, roomy));
  };

  // Objects per row, both sides together: the count the page can draw largest.
  const most = Math.max(1, ...tierCounts(objects));
  let columns = 1;
  let zoom = -Infinity;
  for (let n = 1; n <= most; n++) {
    const fit = zoomFor(planAccountBoard(objects, n, m));
    // A tie goes to the longer row: a tier stays on one line when it can.
    if (fit >= zoom - 1e-9) {
      zoom = Math.max(zoom, fit);
      columns = n;
    }
  }

  // The grid in model units, top left at (0, 0).
  const cellW = cw / zoom / GRID_N;
  const cellH = ch / zoom / GRID_N;
  const pad = GRID_PAD / zoom;
  const pageW = cw / zoom;
  const rect = (region: DetailViewGridRegion) => gridRect(region, cellW, cellH);
  scene.accountFrame = { x1: 0, y1: 0, x2: pageW, y2: ch / zoom };

  const boneRect = rect("backbone");
  const coreRect = rect("core");
  const spineX = (boneRect.x1 + boneRect.x2) / 2;
  const inner = (boneRect.x2 - boneRect.x1) / 2;
  const tier = draftTier ? packVpcTier(vpcs, inner, moveBy, peers) : null;
  const slide = tier ? slideAt(tier, zoom) : 0;
  const openReach = tier ? (secured ? tier.openLeftW + slide : Math.max(tier.openLeftW, tier.openRightW)) : 0;

  // One title column for every tier: left of the leftmost object on the page.
  const coreDraft = planAccountBoard(objects, columns, m);
  const tableLeft = spineX - inner - Math.max(coreDraft.leftW, routingDraft.leftW);
  const leftmost = tier ? Math.min(tableLeft, spineX - Math.max(inner + tier.leftW, openReach) - colW) : tableLeft;
  const titleX = titleColumnX(leftmost, pageW, m, coreRect.x1 + pad);
  const bands = { bandX1: coreRect.x1, bandX2: coreRect.x2 };
  const put = (it: { x: number; y: number; w: number; h: number; cls: string; data: Record<string, unknown> }) =>
    scene.add("board", it.x, it.y, it.w, it.h, `chip-deco ${it.cls}`, it.data);
  const wire = (x: number, y: number, w: number, h: number, cls = "") =>
    scene.add("board", x, y, w, h, `chip-deco chip-trace cgw-wire${cls ? ` ${cls}` : ""}`, {});
  const hLine = (x1: number, x2: number, y: number) => {
    if (Math.abs(x2 - x1) >= 1) wire((x1 + x2) / 2, y, Math.abs(x2 - x1), TRACE_W);
  };
  const vLine = (x: number, y1: number, y2: number, cls = "") => {
    if (Math.abs(y2 - y1) >= 1) wire(x, (y1 + y2) / 2, TRACE_W, Math.abs(y2 - y1), cls);
  };
  const via = (x: number, y: number) => scene.add("board", x, y, VIA_D, VIA_D, "chip-deco chip-via cgw-wire", {});
  const flow = (edgeId: string, kind: FlowKind, points: [number, number][]) => {
    const xs = points.map((p) => p[0]);
    const ys = points.map((p) => p[1]);
    const fx1 = Math.min(...xs);
    const fx2 = Math.max(...xs);
    const fy1 = Math.min(...ys);
    const fy2 = Math.max(...ys);
    scene.add("board", (fx1 + fx2) / 2, (fy1 + fy2) / 2, fx2 - fx1 + 8, fy2 - fy1 + 8, `chip-deco ${FLOW_CLASS}`, { edgeId, kind, points });
  };

  // Core table: objects start at the backbone block's edges.
  const top = coreRect.y1 + pad;
  const plan = planAccountBoard(objects, columns, m, { spineX, inner, top, titleX, regionIndex, ...bands });
  for (const [id, pos] of plan.positions) cy.getElementById(id).position(pos);
  plan.items.forEach(put);
  for (const [id, key] of plan.rowGroup) scene.rowGroup.set(id, key);
  scene.leftReserve.clear();
  let tiersAbove = DetailViewTierRule.filter((rule) => objects.some((o) => o.tier === rule.title)).length;
  // The backbone's lowest point so far, and the lines that reach it.
  let busY = objects.length > 0 ? plan.spineY2 : null;
  let busXs = plan.busXs;
  // Where the next tier starts: tiers stack with nothing left between them.
  let nextTop = objects.length > 0 ? plan.bottom + m.tierGap : top;

  // Routing tier: same format, right under the core table.
  let routing: ReturnType<typeof planAccountBoard> | null = null;
  if (tables.length > 0) {
    routing = planAccountBoard(tables, tables.length, routingMetrics, { spineX, inner, top: nextTop, titleX, tiersAbove, ...routingAt, ...bands });
    for (const [id, pos] of routing.positions) cy.getElementById(id).position(pos);
    routing.items.forEach(put);
    tiersAbove += 1;
    // The upper backbone runs on down to the routing tier's egress line.
    if (busY !== null) for (const x of busXs) vLine(x, busY, routing.spineY1, MAIN_BACKBONE);
    busY = routing.spineY2;
    busXs = routing.busXs;
    nextTop = routing.bottom + m.tierGap;
  }

  if (dxRows.length > 0) {
    const shown = new Set(dxRows.map((r) => r.id));
    const links = dxLinksOf(cy, (id) => shown.has(id) || plan.litStubs.has(id));
    const core = dxCore(plan);
    const joined = objects.length > 0 || tier !== null;
    const dxPlan = planDetailDx({
      rows: dxRows,
      links,
      core,
      band: dxBand(plan),
      right: pageW,
      spineX,
      groupHead: m.groupHead,
      colGap: m.colGap,
      stubs: plan.litStubs,
      regionIndex,
      joined,
    });
    placeDxTable(cy, scene, dxPlan, links);
    // The last tier's backbone runs on to the lowest of the three lines.
    if (joined && busY !== null && busY <= core && !tier && !routing) for (const x of busXs) vLine(x, busY, core + DX_PITCH, MAIN_BACKBONE);
  }

  // Where each object meets the middle wiring, for its route lits.
  const anchors = new Map<string, RouteAnchor>();
  for (const [id, st] of plan.litStubs) anchors.set(id, { x: st.x, attachY: st.plateBottom, lineY: st.lineY });
  if (routing) for (const [id, st] of routing.litStubs) anchors.set(id, { x: st.x, attachY: st.plateBottom, lineY: st.lineY });
  // Route lits: every direct relation between two objects on the page, along
  // the middle wires (internet traffic on its own lines). One per pair.
  // A protection (a web ACL or Shield to what it protects) is a protected
  // route: the layer draws the green sheath under it.
  const route = (id: string, a: string, b: string, points: [number, number][], peering = false, protect = id.startsWith("ingress-protect|")) => {
    const xs = points.map((p) => p[0]);
    const ys2 = points.map((p) => p[1]);
    const fx1 = Math.min(...xs);
    const fx2 = Math.max(...xs);
    const fy1 = Math.min(...ys2);
    const fy2 = Math.max(...ys2);
    scene.add("board", (fx1 + fx2) / 2, (fy1 + fy2) / 2, fx2 - fx1 + 8, fy2 - fy1 + 8, `chip-deco ${ROUTE_LIT_CLASS}`, { edgeId: id, a, b, points, peering, protect });
  };
  const pairs = new Set<string>();
  const routeLinks = () =>
    cy.edges(".board-link, .chip-link, .HAS_ROUTE_TABLE, .EGRESS_TO, .INGRESS_TO, .VPC_PEERS_WITH, .ROUTES_TO").forEach((e) => {
      const a = e.source().id();
      const b = e.target().id();
      const pa = anchors.get(a);
      const pb = anchors.get(b);
      if (!pa || !pb || a === b) return;
      const key = [a, b].sort().join("|");
      if (pairs.has(key)) return;
      pairs.add(key);
      // A VPC peering (or a route to a peer VPC) is highlighted when lit.
      const peering = e.hasClass("VPC_PEERS_WITH") || (e.hasClass("ROUTES_TO") && e.target().hasClass("Vpc"));
      route(e.id(), a, b, routePath(pa, pb, spineX), peering);
    });

  if (!tier) {
    // No VPC on the page: the core objects' own links still light beside the
    // DX table's paths.
    if (dxRows.length > 0) routeLinks();
    return;
  }
  // VPC tier: split around the backbone like the core table. The connection
  // line is above the VPCs, and every lead comes down onto a VPC's top edge.
  const tierTop = nextTop;
  const lineY = tierTop + VPC_LINE_INSET;
  // The VPC connection lines, top to bottom: egress, route lit, ingress.
  const vy = (kind: LineKind) => lineY + LINE_ROW[kind] * VPC_BUNDLE_PITCH;
  // The packed tier's spine is at x = 0 and its top at y = 0.
  const dx = spineX;
  const dy = lineY + vpcLinesH + VPC_REGION_DROP + peerHead;
  for (const spot of tier.spots) moveBy(spot.node, spot.open ? dx - slide : dx, dy);
  const tierBottom = dy + tier.h;
  const banded = tiersAbove % 2 === 1;
  if (banded) {
    const y1 = tierTop - m.tierGap / 2;
    const y2 = tierBottom + m.tierGap / 2;
    scene.add("board", (bands.bandX1 + bands.bandX2) / 2, (y1 + y2) / 2, bands.bandX2 - bands.bandX1, y2 - y1, `chip-deco ${TIER_BAND_CLASS}`, {
      animKey: `acct-band|${VPC_TIER_TITLE}`,
    });
  }
  scene.add("board", titleX + m.titleW / 2, (tierTop + tierBottom) / 2, m.titleW, m.titleH, "chip-deco cgw-title", {
    cgwLabel: VPC_TIER_TITLE,
    noIcon: true,
    small: true,
    animKey: `acct-title|${VPC_TIER_TITLE}`,
  });

  const body = (n: NodeSingular) => n.boundingBox({ includeLabels: false });
  const track = (x: number, y: number, w: number, h: number, cls = "cgw-expander") =>
    scene.add("board", x, y, w, h, `chip-deco ${cls} cgw-expander-tgw`, {});
  const KINDS: readonly LineKind[] = ["egress", "lit", "ingress"];
  // The backbone's three lines: ingress left, route lit in the middle, egress right.
  const busX = (kind: LineKind) => spineX + LINE_SIDE[kind] * ACCT_BUS_PITCH;
  // A lead for one kind of wire, beside an object's centre.
  const leadX = (x: number, kind: LineKind) => x + LINE_SIDE[kind] * VPC_BUNDLE_PITCH;
  // Where each backbone line ends: on its own VPC connection line, or, run on
  // into an open VPC, on its own subnet connection line.
  // The VPC and subnet connection lines are ONE line (the middle one); every
  // backbone line ends on it. Traffic still runs beside it, on its kind's
  // side (egress above / right, ingress below / left).
  const busEnd: Record<LineKind, number> = { egress: vy("lit"), lit: vy("lit"), ingress: vy("lit") };
  // The route tables in left-to-right order.
  const order = routing ? [...routing.positions.entries()].sort((a, b) => a[1].x - b[1].x).map(([id]) => id) : [];
  // The one table a VPC egresses through: its attachment's association.
  const egressTable = (vpcId: string): string | null => {
    const e = cy
      .getElementById(vpcId)
      .outgoers(".EGRESS_TO")
      .edges()
      .toArray()
      .find((x) => order.includes(x.target().id()));
    return e ? e.target().id() : null;
  };
  // Route lits drawn on their own paths (internet traffic), by edge or route id.
  const ownPaths = new Map<string, { a: string; b: string; points: [number, number][] }>();
  const vpcLeads = new Map<string, { x: number; top: number }>();
  const tails = new Map<string, { ys: Record<LineKind, number>; subnets: { id: string; x: number; top: number }[] }>();
  const iconTop = dy + VPC_REGION_PAD;
  const toggleY = tier.toggleY + dy;
  for (const spot of tier.spots) {
    const id = spot.node.id();
    const x = spot.cx + dx;
    vpcLeads.set(id, { x, top: iconTop });
    anchors.set(id, { x, attachY: iconTop, lineY: vy("lit") });
    // A peer is another account's VPC: it has no toggle and never opens.
    if (spot.peer) continue;
    scene.add("board", x, toggleY, VPC_TOGGLE_D, VPC_TOGGLE_D, "chip-deco cgw-toggle vpc-expand", {
      vpcId: id,
      open: spot.open,
      animKey: `vpc-expand|${id}`,
    });
    if (!spot.open) continue;
    // The VPC stays in its place in the row while its container is open.
    scene.add("board", x, iconTop + tier.icon / 2, tier.icon, tier.icon, "chip-deco vpc-slot", {
      vpcId: id,
      lines: String(spot.node.data("displayLabel") ?? "").split("\n").slice(0, 2),
      lineH: VPC_NAME_LINE,
      animKey: `vpc-slot|${id}`,
    });
    const vpc = spot.node;
    const box = body(vpc);
    // Tracker: from under the toggle down onto the container's top edge,
    // across first only when the place is beyond the container's side.
    const from = { x, y: toggleY + VPC_TOGGLE_D / 2 };
    const tx = Math.min(Math.max(x, box.x1 + 24), box.x2 - 24);
    const turnY = from.y + (box.y1 - from.y) / 2;
    track(x, from.y, 8, 8, "cgw-expander-dot");
    if (Math.abs(tx - x) < 1) {
      track(x, (from.y + box.y1) / 2, TRACE_W, box.y1 - from.y);
    } else {
      track(x, (from.y + turnY) / 2, TRACE_W, turnY - from.y);
      track((x + tx) / 2, turnY, Math.abs(tx - x) + TRACE_W, TRACE_W);
      track(tx, (turnY + box.y1) / 2, TRACE_W, box.y1 - turnY);
    }

    if (secured) {
      const at = (kind: SecurityKind, side: 1 | -1) =>
        scene.add(
          "board",
          box.x2 + SECURITY_GAP + SECURITY_SIZE / 2,
          (box.y1 + box.y2) / 2 + (side * (SECURITY_SIZE + SECURITY_STEP)) / 2,
          SECURITY_SIZE,
          SECURITY_SIZE,
          SECURITY_SLOT_CLASS,
          { kind, vpcId: id },
        );
      at("sg", -1);
      at("acl", 1);
    }

    const interior = wireVpcInterior(cy, scene, vpc, KINDS.map(busX));
    for (const [id, r] of interior.paths) ownPaths.set(id, r);
    if (interior.ys) {
      for (const k of KINDS) busEnd[k] = Math.max(busEnd[k], interior.ys.lit);
      for (const sub of interior.subnets) anchors.set(sub.id, { x: sub.x, attachY: sub.top, lineY: interior.ys.lit });
      tails.set(vpc.id(), { ys: interior.ys, subnets: interior.subnets });
    } else {
      // No subnets: the backbone still runs on down to the container's top.
      for (const k of KINDS) busEnd[k] = Math.max(busEnd[k], box.y1);
    }
  }
  // Each region's rectangle on each side, always shown. Its name keeps clear
  // of the leads.
  for (const r of tier.rects) {
    const name = regionName(r.node);
    const leads = r.leads.map((l) => l + dx);
    const half = (name.length * 7.2 + 10) / 2 + 6 + VPC_BUNDLE_PITCH;
    const x1 = r.x1 + dx;
    const x2 = r.x2 + dx;
    const cx = (x1 + x2) / 2;
    const free = (x: number) => leads.every((l) => Math.abs(l - x) >= half);
    const spots = [cx, ...leads.slice(1).map((l, i) => (l + leads[i]) / 2), (x1 + Math.min(...leads, x2)) / 2];
    const labelX = spots.find((x) => free(x) && x - half >= x1 && x + half <= x2) ?? cx;
    scene.add("board", cx, dy + r.h / 2, x2 - x1, r.h, `chip-deco ${GROUP_CLASS} ${GROUP_REGION_CLASS}`, {
      always: true,
      label: name,
      labelX,
      regionIndex: regionIndex.get(name) ?? 0,
      banded,
      animKey: `vpc-region|${r.node.id()}|${r.side}`,
    });
  }
  // The peer block: an account rectangle around its region rectangles, both
  // always drawn, labels clear of the leads.
  for (const r of tier.peerRects) {
    const leads = r.leads.map((l) => l + dx);
    const half = (r.label.length * 7.2 + 10) / 2 + 6 + VPC_BUNDLE_PITCH;
    const x1 = r.x1 + dx;
    const x2 = r.x2 + dx;
    const cx = (x1 + x2) / 2;
    const free = (x: number) => leads.every((l) => Math.abs(l - x) >= half);
    const spots = [cx, ...leads.slice(1).map((l, i) => (l + leads[i]) / 2), (x1 + Math.min(...leads, x2)) / 2];
    const labelX = spots.find((x) => free(x) && x - half >= x1 && x + half <= x2) ?? cx;
    const region = r.kind === "region";
    scene.add("board", cx, dy + r.y1 + r.h / 2, x2 - x1, r.h, `chip-deco ${GROUP_CLASS} ${region ? GROUP_REGION_CLASS : GROUP_ACCOUNT_CLASS}`, {
      always: true,
      label: r.label,
      labelX,
      regionIndex: region ? regionIndex.get(r.region ?? "") ?? 0 : 0,
      banded,
      animKey: region ? `peer-region|${r.account}|${r.region}` : `peer-account|${r.account}`,
    });
  }

  // The ingress column: left of the leftmost VPC region box or open VPC,
  // one x for every object in it, top down in the overview's order from
  // level with the VPC row, in two always-drawn dashed containers: the
  // regional objects (labelled with their region) on top, the global ones
  // (labelled `global`) under them. No names: the hover card carries them.
  // Each object has a short stub right to the INGRESS BACKBONE, one line
  // from the bottom object up to the VPC connection line. A Shield object
  // sits left of the kind it protects, joined by one short link. A VPC's
  // route lit to the regional objects it owns runs along the VPC connection
  // line and down the ingress backbone.
  let ingressBoneX: number | null = null;
  if (ingress.length > 0) {
    const openVpc = tier.spots.find((sp) => sp.open)?.node ?? null;
    const lefts = [
      ...tier.rects.map((r) => r.x1 + dx),
      ...(openVpc ? [body(openVpc).x1] : []),
    ];
    const colX = Math.min(...lefts) - INGRESS_COL_GAP - INGRESS_TILE / 2;
    const boneX = colX + INGRESS_TILE / 2 + INGRESS_COL_GAP / 2;
    const shieldX = colX - INGRESS_TILE - SHIELD_LINK;
    const boxX1 = (shields.length > 0 ? shieldX : colX) - INGRESS_TILE / 2 - INGRESS_BOX_PAD;
    const boxX2 = colX + INGRESS_TILE / 2 + INGRESS_BOX_PAD;
    const rowY = new Map<string, number>();
    let top = dy;
    let bottom = top;
    for (const block of ingressBlocks) {
      let y = top + VPC_REGION_PAD + INGRESS_TILE / 2;
      for (const n of block) {
        n.position({ x: colX, y });
        if (n.data("nodeLabel") !== SHIELD_LABEL) rowY.set(String(n.data("ingressKind") ?? n.id()), y);
        hLine(colX + INGRESS_TILE / 2, boneX, y);
        via(boneX, y);
        bottom = y;
        y += INGRESS_STEP;
      }
      const boxY2 = y - INGRESS_STEP + INGRESS_TILE / 2 + VPC_REGION_PAD;
      const global = block[0].data("ingressContainer") === "global";
      const regions = [...new Set(block.flatMap((n) => (n.data("ingressRegions") as string[] | undefined) ?? []))].sort();
      const label = global ? "global" : regions.join(", ");
      scene.add(
        "board",
        (boxX1 + boxX2) / 2,
        (top + boxY2) / 2,
        boxX2 - boxX1,
        boxY2 - top,
        `chip-deco ${GROUP_CLASS} ${global ? GROUP_ACCOUNT_CLASS : GROUP_REGION_CLASS}`,
        {
          always: true,
          label,
          labelX: (boxX1 + boxX2) / 2,
          regionIndex: regionIndex.get(regions[0] ?? "") ?? 0,
          banded,
          // The global box takes the region boxes' light fill.
          filled: global,
          animKey: `ingress-box|${global ? "global" : "regional"}`,
        },
      );
      top = boxY2 + INGRESS_ROW_GAP;
    }
    vLine(boneX, vy("lit"), bottom, INGRESS_BACKBONE);
    via(boneX, vy("lit"));
    ingressBoneX = boneX;
    for (const n of shields) {
      const sy = rowY.get(String(n.data("ingressBeside")));
      if (sy === undefined) {
        n.position(PARKED);
        continue;
      }
      n.position({ x: shieldX, y: sy });
      hLine(shieldX + INGRESS_TILE / 2, colX - INGRESS_TILE / 2, sy);
    }
    // A peer VPC is another account's: it never reaches this account's ingress.
    const ownLeads = new Map([...vpcLeads].filter(([id]) => !cy.getElementById(id).hasClass("peer-vpc")));
    wireIngressRoutes(cy, ingressAll, { colX, boneX, vpcLineY: vy("lit"), litBusX: busX("lit") }, ownLeads, tails, anchors, ownPaths);
  }

  // The VPC connection line: one line, one lead per VPC. Every backbone
  // line ends on it (or runs on into an open VPC). With an ingress column it
  // runs on left to the ingress backbone.
  const allX = [
    ...KINDS.map(busX),
    ...KINDS.flatMap((k) => [...vpcLeads.values()].map((l) => leadX(l.x, k))),
    ...(ingressBoneX !== null ? [ingressBoneX] : []),
  ];
  const vx1 = Math.min(...allX);
  const vx2 = Math.max(...allX);
  hLine(vx1, vx2, vy("lit"));
  for (const lead of vpcLeads.values()) {
    vLine(lead.x, vy("lit"), lead.top);
    via(lead.x, vy("lit"));
  }
  for (const k of KINDS) {
    via(busX(k), vy("lit"));
    if (busY !== null) vLine(busX(k), busY, busEnd[k], MAIN_BACKBONE);
  }

  for (const [id, r] of ownPaths) {
    pairs.add([r.a, r.b].sort().join("|"));
    route(id, r.a, r.b, r.points);
  }
  routeLinks();

  // Traffic between a route table and a VPC, lit on a click: egress on the
  // egress wires, ingress on the ingress wires, every table sharing its
  // kind's. A VPC egresses through one table (its attachment's association)
  // and may be reached through many. A subnet of an open VPC has its own
  // flows, straight from the table down the backbone to its own lead: the
  // VPC is not a hop on the way.
  if (!routing) return;
  cy.edges(".EGRESS_TO, .INGRESS_TO").forEach((e) => {
    const kind: FlowKind = e.hasClass("EGRESS_TO") ? "egress" : "ingress";
    // EGRESS_TO is VPC -> table, INGRESS_TO is table -> VPC.
    const table = kind === "egress" ? e.target().id() : e.source().id();
    const vpc = kind === "egress" ? e.source().id() : e.target().id();
    const stub = (kind === "egress" ? routing!.stubs : routing!.ingressStubs).get(table);
    const lead = vpcLeads.get(vpc);
    if (!stub || !lead || !order.includes(table)) return;
    if (kind === "egress" && egressTable(vpc) !== table) return;
    flow(e.id(), kind, flowPath(kind, stub, busX(kind), vy(kind), leadX(lead.x, kind), lead.top));
    const tail = tails.get(vpc);
    if (!tail) return;
    for (const sub of tail.subnets) {
      flow(subnetFlowId(e.id(), sub.id), kind, subnetFlowPath(kind, stub, busX(kind), tail.ys[kind], leadX(sub.x, kind), sub.top));
    }
  });
}

interface VpcSpot {
  node: NodeSingular;
  open: boolean;
  // Centre of its icon (or of its placeholder while it is open).
  cx: number;
  // Another account's VPC, in the block right of the row: never opens.
  peer?: boolean;
}

// The peer block's rectangles: one per account, one per region inside it.
export interface PeerRect {
  kind: "account" | "region";
  label: string;
  // Account id, and the region for a region rectangle.
  account: string;
  region?: string;
  x1: number;
  x2: number;
  y1: number;
  h: number;
  leads: number[];
}

interface VpcRegionRect {
  node: NodeSingular;
  side: "left" | "right";
  x1: number;
  x2: number;
  h: number;
  // The leads of the VPCs inside it.
  leads: number[];
}

interface VpcTierPack {
  // Beyond the backbone block's edge, on either side.
  leftW: number;
  rightW: number;
  // The open container's reach left and right of the spine.
  openLeftW: number;
  openRightW: number;
  h: number;
  // The height with a VPC open, the same whether or not one is.
  reservedH: number;
  spots: VpcSpot[];
  rects: VpcRegionRect[];
  peerRects: PeerRect[];
  // Centre line of the row of toggles under the VPC names.
  toggleY: number;
  // A collapsed VPC's drawn icon: the placeholder is the same size.
  icon: number;
}

// Lays the VPC tier out with the backbone's centre at x = 0 and its top at
// y = 0, on the core table's rule: one row in reading order (region, then
// name), split at the backbone (the left side takes the odd one), each half
// packed against the backbone block `inner` from the centre. A toggle is under
// every name. An open VPC keeps its place in the row (a placeholder is drawn
// there) and its container sits under the row with its spine on x = 0, so the
// spine carries on from the backbone.
export interface VpcInterior {
  // The subnet connection line and the traffic beside it, or null with no subnets.
  ys: Record<LineKind, number> | null;
  subnets: { id: string; x: number; top: number }[];
  // Internet route lits (subnet -> NAT / IGW, NAT -> IGW).
  paths: Map<string, { a: string; b: string; points: [number, number][] }>;
}

// An open VPC's own wiring, once its box is in its final place: the
// internet gateway hung under the box, NAT name plates, the subnet
// connection line (reaching `spineXs` too, where the backbone or other
// lines meet it), the internet connection line, each zone's under bus, and
// the internet route lits. Shared by the account view and the ingress map.
export function wireVpcInterior(
  cy: Core,
  scene: BoardScene,
  vpc: NodeSingular,
  spineXs: readonly number[],
  internetToSpine = true,
  // False: no internet line, under buses or internet route lits (the
  // ingress map draws no gateways).
  internet = true,
): VpcInterior {
  const KINDS: readonly LineKind[] = ["egress", "lit", "ingress"];
  const body = (n: NodeSingular) => n.boundingBox({ includeLabels: false });
  const below = (n: NodeSingular) =>
    n.hasClass("NatGateway") ? natPlateBottom(n) : n.boundingBox({ includeLabels: true }).y2;
  const wire = (x: number, y: number, w: number, h: number) =>
    scene.add("board", x, y, w, h, "chip-deco chip-trace cgw-wire", {});
  const hLine = (x1: number, x2: number, y: number) => {
    if (Math.abs(x2 - x1) >= 1) wire((x1 + x2) / 2, y, Math.abs(x2 - x1), TRACE_W);
  };
  const vLine = (x: number, y1: number, y2: number) => {
    if (Math.abs(y2 - y1) >= 1) wire(x, (y1 + y2) / 2, TRACE_W, Math.abs(y2 - y1));
  };
  const via = (x: number, y: number) => scene.add("board", x, y, VIA_D, VIA_D, "chip-deco chip-via cgw-wire", {});
  const leadX = (x: number, kind: LineKind) => x + LINE_SIDE[kind] * VPC_BUNDLE_PITCH;
  const paths: VpcInterior["paths"] = new Map();
  const box = body(vpc);
  // The internet gateway: outside the box, under it, touching it, centred.
  const igws = (cy.nodes(".InternetGateway:visible").toArray() as NodeSingular[]).filter((n) => n.data("igwVpc") === vpc.id());
  const boxCx = (box.x1 + box.x2) / 2;
  igws.forEach((n, i) => {
    const w = n.outerWidth() + COL_GAP;
    n.position({ x: boxCx + (i - (igws.length - 1) / 2) * w, y: box.y2 + n.outerHeight() / 2 });
  });

  const zones = vpc.children(".AvailabilityZone:visible").toArray() as NodeSingular[];
  const subnets = vpc.descendants(".Subnet:visible").toArray() as NodeSingular[];
  const nats = vpc.children(".NatGateway:visible").toArray() as NodeSingular[];
  // A NAT's name on a plate, like a core-table object's.
  for (const n of nats) {
    const b = n.boundingBox({ includeLabels: false });
    scene.add("board", n.position("x"), b.y2 + ACCT_PLATE_GAP + ACCT_PLATE_H / 2, ACCT_PLATE_W, ACCT_PLATE_H, "chip-deco acct-plate", {
      owner: n.id(),
      animKey: `acct-plate|${n.id()}`,
    });
  }
  const inVpc = new Set([...igws, ...subnets, ...nats].map((n) => n.id()));
  const routesTo = (n: NodeSingular) =>
    (n.outgoers(".ROUTES_TO").edges().toArray() as EdgeSingular[]).filter((e) => inVpc.has(e.target().id()));
  const natOf = new Map(nats.map((n) => [n.id(), n]));
  // Which subnets route to a NAT gateway under their own zone (the under
  // bus), and which reach the internet line (public, or a NAT elsewhere).
  const zoneOf = (n: NodeSingular) => String(n.data("parent") ?? "");
  const viaUnder = new Map<string, NodeSingular[]>();
  const onInternet: NodeSingular[] = [];
  for (const sub of subnets) {
    if (!internet) continue;
    let online = sub.data("isPublic") === true;
    for (const e of routesTo(sub)) {
      const t = e.target() as NodeSingular;
      if (t.hasClass("InternetGateway")) online = true;
      if (natOf.has(t.id())) {
        if (t.data("natAz") === zoneOf(sub)) viaUnder.set(zoneOf(sub), [...(viaUnder.get(zoneOf(sub)) ?? []), sub]);
        else online = true;
      }
    }
    if (online) onInternet.push(sub);
  }
  // A lead to the internet line keeps clear of a NAT gateway hung under it.
  const internetLeadX = (sub: NodeSingular) => {
    const x0 = sub.position("x");
    for (const n of nats) {
      const half = n.outerWidth() / 2 + 6;
      if (Math.abs(n.position("x") - x0) < half) return n.position("x") + (x0 < n.position("x") ? -half : half);
    }
    return x0;
  };

  // Above the zones: the subnet connection line (one line, with room for
  // traffic on either side). Under the zones: the internet connection line.
  // Both one length. Every subnet has one lead.
  let ys: Record<LineKind, number> | null = null;
  let inetY: number | null = null;
  if (zones.length > 0 && subnets.length > 0) {
    const base = Math.min(...zones.map((z) => body(z).y1)) - VPC_LINE_RISE - (ACCOUNT_LINES - 1) * VPC_BUNDLE_PITCH;
    const at: Record<LineKind, number> = {
      egress: base + LINE_ROW.egress * VPC_BUNDLE_PITCH,
      lit: base + LINE_ROW.lit * VPC_BUNDLE_PITCH,
      ingress: base + LINE_ROW.ingress * VPC_BUNDLE_PITCH,
    };
    ys = at;
    const internetMembers = [...nats.map((n) => n.position("x")), ...onInternet.map(internetLeadX)];
    if (igws.length > 0 || internetMembers.length > 0) {
      inetY = Math.max(...zones.map((z) => body(z).y2), ...nats.map(below)) + AZ_UNDER_GAP + 4;
    }
    const inside = [
      ...KINDS.flatMap((k) => subnets.map((n) => leadX(n.position("x"), k))),
      ...internetMembers,
      ...igws.map((n) => n.position("x")),
    ];
    // Both lines one length: with the spine inside the VPC (the account
    // view) they span it too; a spine outside it (`internetToSpine` false,
    // the ingress map) reaches only the subnet line.
    const every = [...spineXs, ...inside];
    const x1 = Math.min(...(internetToSpine ? every : inside));
    const x2 = Math.max(...(internetToSpine ? every : inside));
    hLine(Math.min(...every), Math.max(...every), at.lit);
    for (const n of subnets) {
      vLine(n.position("x"), at.lit, body(n).y1);
      via(n.position("x"), at.lit);
    }
    for (const x of spineXs) via(x, at.lit);
    if (inetY !== null) {
      hLine(x1, x2, inetY);
      for (const n of nats) {
        vLine(n.position("x"), below(n), inetY);
        via(n.position("x"), inetY);
      }
      for (const sub of onInternet) {
        const lx = internetLeadX(sub);
        vLine(lx, body(sub).y2, inetY);
        via(lx, inetY);
      }
      for (const n of igws) {
        vLine(n.position("x"), inetY, body(n).y1);
        via(n.position("x"), inetY);
      }
    }
  }

  // Under each zone: the under bus between its NAT gateways (hung under
  // the box) and the private subnets that route to them.
  const underOf = new Map<string, number>();
  for (const az of zones) {
    const routed = viaUnder.get(az.id()) ?? [];
    const zoneNats = nats.filter((n) => n.data("natAz") === az.id());
    if (routed.length === 0 || zoneNats.length === 0) continue;
    const underY = Math.max(...routed.map((n) => body(n).y2)) + AZ_UNDER_GAP;
    const xs = [...routed, ...zoneNats].map((n) => n.position("x"));
    hLine(Math.min(...xs), Math.max(...xs), underY);
    for (const n of routed) {
      vLine(n.position("x"), body(n).y2, underY);
      via(n.position("x"), underY);
    }
    for (const n of zoneNats) {
      vLine(n.position("x"), underY, body(n).y1);
      via(n.position("x"), underY);
    }
    underOf.set(az.id(), underY);
  }

  // Internet route lits. A private subnet reaches a NAT gateway of its
  // zone on the under bus; every other way to a NAT, and on to the
  // internet gateway, runs on the internet connection line.
  const toIgw = (igw: NodeSingular, x0: number): [number, number][] => [
    [x0, inetY!],
    [igw.position("x"), inetY!],
    [igw.position("x"), body(igw).y1],
  ];
  for (const sub of internet ? subnets : []) {
    const lx = internetLeadX(sub);
    for (const e of routesTo(sub)) {
      const t = e.target() as NodeSingular;
      const sx0 = sub.position("x");
      let points: [number, number][] | null = null;
      if (natOf.has(t.id())) {
        const under = underOf.get(zoneOf(sub));
        if (under !== undefined && t.data("natAz") === zoneOf(sub)) {
          points = [[sx0, body(sub).y2], [sx0, under], [t.position("x"), under], [t.position("x"), body(t).y1]];
        } else if (inetY !== null) {
          points = [[lx, body(sub).y2], [lx, inetY], [t.position("x"), inetY], [t.position("x"), below(t)]];
        }
      } else if (t.hasClass("InternetGateway") && inetY !== null) {
        points = [[lx, body(sub).y2], ...toIgw(t, lx)];
      }
      if (points) paths.set(e.id(), { a: sub.id(), b: t.id(), points });
    }
  }
  // NAT -> internet gateway, through the routes of the subnet it sits in.
  for (const n of nats) {
    if (inetY === null) continue;
    const home = cy.getElementById(String(n.data("natSubnet") ?? ""));
    if (home.empty()) continue;
    const igw = routesTo(home as NodeSingular)
      .map((e) => e.target() as NodeSingular)
      .find((t) => t.hasClass("InternetGateway"));
    if (!igw) continue;
    paths.set(natIgwRouteId(n.id()), { a: n.id(), b: igw.id(), points: [[n.position("x"), below(n)], ...toIgw(igw, n.position("x"))] });
  }
  return {
    ys,
    subnets: ys ? (vpc.descendants(".Subnet:visible").toArray() as NodeSingular[]).map((n) => ({ id: n.id(), x: n.position("x"), top: body(n).y1 })) : [],
    paths,
  };
}

// The bottom of a NAT gateway's name plate (style.ts centres its name on it).
function natPlateBottom(n: NodeSingular): number {
  return n.boundingBox({ includeLabels: false }).y2 + ACCT_PLATE_GAP + ACCT_PLATE_H;
}

function packVpcTier(
  vpcs: NodeSingular[],
  inner: number,
  moveBy: (n: NodeSingular, dx: number, dy: number) => void,
  peers: NodeSingular[] = [],
): VpcTierPack {
  const withLabel = (n: NodeSingular) => n.boundingBox({ includeLabels: true });
  const place = (n: NodeSingular, x: number, y: number) => {
    const b = withLabel(n);
    moveBy(n, x - b.x1, y - b.y1);
  };
  const isOpen = (n: NodeSingular) => n.data("collapsed") !== true;
  // The collapsed tile's size, never a measured one: a selected sibling's
  // thicker border would otherwise resize the placeholder.
  const icon = VPC_ICON_SIZE + 2 * VPC_TILE_PAD;
  const slotH = icon + 3 + 2 * VPC_NAME_LINE;
  const size = (v: NodeSingular) => (isOpen(v) ? { w: VPC_SLOT_W, h: slotH } : { w: withLabel(v).w, h: withLabel(v).h });
  const rowH = Math.max(...[...vpcs, ...peers].map((v) => size(v).h));
  const top = VPC_REGION_PAD;
  // Two regions keep their rectangles apart.
  const gap = (a: NodeSingular, b: NodeSingular) => (a.parent().same(b.parent()) ? GAP_X : GAP_X + 2 * VPC_REGION_PAD);
  const sideW = (list: NodeSingular[]) => list.reduce((w, v, i) => w + size(v).w + (i > 0 ? gap(list[i - 1], v) : 0), 0);
  const [left, right] = splitSides(vpcs);
  const edge = inner + VPC_REGION_PAD;
  const spots: VpcSpot[] = [];
  const span = new Map<string, { x1: number; x2: number }>();
  const lay = (side: NodeSingular[], x0: number) => {
    let x = x0;
    side.forEach((v, i) => {
      if (i > 0) x += gap(side[i - 1], v);
      const w = size(v).w;
      // The icon is centred over the name, so its centre is the place's centre.
      if (!isOpen(v)) place(v, x, top);
      spots.push({ node: v, open: isOpen(v), cx: x + w / 2 });
      span.set(v.id(), { x1: x, x2: x + w });
      x += w;
    });
  };
  const lw = sideW(left);
  const rw = sideW(right);
  lay(left, -edge - lw);
  lay(right, edge);
  const toggleY = top + rowH + VPC_TOGGLE_GAP + VPC_TOGGLE_D / 2;
  const rowBottom = toggleY + VPC_TOGGLE_D / 2 + VPC_REGION_PAD;
  const rects: VpcRegionRect[] = [];
  ([["left", left], ["right", right]] as const).forEach(([sideName, side]) => {
    for (const run of runs(side, (v) => String(v.data("parent") ?? ""))) {
      const first = span.get(run[0].id())!;
      const last = span.get(run[run.length - 1].id())!;
      rects.push({
        node: run[0].parent().first() as NodeSingular,
        side: sideName,
        x1: first.x1 - VPC_REGION_PAD,
        x2: last.x2 + VPC_REGION_PAD,
        h: rowBottom,
        leads: run.map((v) => (span.get(v.id())!.x1 + span.get(v.id())!.x2) / 2),
      });
    }
  });
  // Other accounts' VPCs: right of the row, after the right half, grouped by
  // account then region like the core table. The own row keeps its symmetry.
  const peerRects: PeerRect[] = [];
  let peerW = 0;
  if (peers.length > 0) {
    let x = rw > 0 ? edge + rw + VPC_REGION_PAD + GAP_X : edge - VPC_REGION_PAD;
    runs(peers, peerAccountOf).forEach((group, gi) => {
      if (gi > 0) x += GAP_X;
      const accX1 = x;
      x += PEER_ACCOUNT_PAD;
      const accLeads: number[] = [];
      runs(group, (v) => String(v.data("region") ?? "")).forEach((part, ri) => {
        if (ri > 0) x += GAP_X;
        const regX1 = x;
        x += VPC_REGION_PAD;
        const leads: number[] = [];
        part.forEach((v, i) => {
          if (i > 0) x += GAP_X;
          const w = size(v).w;
          place(v, x, top);
          spots.push({ node: v, open: false, cx: x + w / 2, peer: true });
          leads.push(x + w / 2);
          x += w;
        });
        x += VPC_REGION_PAD;
        accLeads.push(...leads);
        const region = part[0].data("region");
        // A peer no scan placed in a region keeps the inset, with no box.
        if (typeof region === "string" && region) {
          peerRects.push({ kind: "region", label: region, account: peerAccountOf(part[0]), region, x1: regX1, x2: x, y1: 0, h: rowBottom, leads });
        }
      });
      x += PEER_ACCOUNT_PAD;
      peerRects.push({
        kind: "account",
        label: String(group[0].data("accountName") ?? peerAccountOf(group[0])),
        account: peerAccountOf(group[0]),
        x1: accX1,
        x2: x,
        y1: -PEER_ACCOUNT_PAD,
        h: rowBottom + 2 * PEER_ACCOUNT_PAD,
        leads: accLeads,
      });
    });
    peerW = x - edge;
  }
  let h = peers.length > 0 ? rowBottom + PEER_ACCOUNT_PAD : rowBottom;
  let openLeftW = 0;
  let openRightW = 0;
  const containerTop = toggleY + VPC_TOGGLE_D / 2 + VPC_TRACK_GAP;
  const open = vpcs.find(isOpen);
  if (open) {
    const box = withLabel(open);
    // packInteriors left the spine this far from the container's left edge.
    const spineDx = Number(open.scratch("_spineDx") ?? box.w / 2);
    place(open, -spineDx, containerTop);
    openLeftW = spineDx;
    openRightW = box.w - spineDx;
    // Its internet gateway hangs under the container, outside it.
    const igwH = Math.max(
      0,
      ...(open.cy().nodes(".InternetGateway:visible").toArray() as NodeSingular[])
        .filter((n) => n.data("igwVpc") === open.id())
        .map((n) => withLabel(n).h),
    );
    h = containerTop + box.h + igwH + VPC_REGION_PAD;
  }
  const reservedH = Math.max(h, containerTop + OPEN_VPC_H + VPC_REGION_PAD);
  return { leftW: lw + VPC_REGION_PAD, rightW: Math.max(rw + VPC_REGION_PAD, peerW), openLeftW, openRightW, h, reservedH, spots, rects, peerRects, toggleY, icon };
}

const peerAccountOf = (v: NodeSingular) => String(v.data("accountId") ?? "");

// Another account's VPCs on the account view, in the peer block's order:
// account name, then region, then name.
export function peerVpcRow(visible: NodeCollection): NodeSingular[] {
  const key = (v: NodeSingular) => [
    String(v.data("accountName") ?? ""),
    peerAccountOf(v),
    String(v.data("region") ?? ""),
    String(v.data("displayLabel") ?? ""),
  ];
  return (visible.filter(".peer-vpc").toArray() as NodeSingular[]).sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    for (let i = 0; i < ka.length; i++) {
      const c = ka[i].localeCompare(kb[i]);
      if (c !== 0) return c;
    }
    return a.id().localeCompare(b.id());
  });
}

// How many objects each core tier holds.
function tierCounts(objects: readonly AccountBoardObject[]): number[] {
  const counts = new Map<string, number>();
  for (const o of objects) counts.set(o.tier, (counts.get(o.tier) ?? 0) + 1);
  return [...counts.values()];
}
