import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { IsolateGlyph, ReturnGlyph } from "./glyphs";
import CytoscapeComponent from "react-cytoscapejs";
import { FitGlyph } from "./FitGlyph";
import { attachCanvasWheel } from "./canvasWheel";
import { attachPointerRest } from "./pointerRest";
import { attachCanvasScroll, type CanvasScroll } from "./canvasScroll";
import type {
  Core,
  EdgeCollection,
  EdgeSingular,
  NodeCollection,
  NodeSingular,
} from "cytoscape";
import type { ElementDefinition } from "cytoscape";

import { cgwBoxHeight, cgwBoxWidth, getStylesheet, PROTECT_CLASS } from "../style";
import BoardSkeleton from "./BoardSkeleton";
import {
  FIT_PAD,
  OPEN_FIT_SPARE,
  LAYOUT_ANIM_MS,
  INGRESS_OFF_CLASS,
  INGRESS_RESERVE,
  LEFT_RESERVE_CLASS,
  ingressCardRouteId,
  ingressRegionRouteId,
  PARKED,
  arrangeAws,
  leftReserveWidth,
  rightMarginWidth,
  placeLoadBalancerCard,
  accountVpcRow,
  peerVpcRow,
  type ChipBox,
} from "../providers/aws/layout";
import {
  accountBoardRegions,
  type OverviewLink,
  type OverviewNode,
  type RevealedTier,
} from "../providers/aws/overviewWalk";
import { FLOW_CLASS, ROUTE_LIT_CLASS } from "../providers/aws/accountBoard";
import { DX_LINK, DX_TABLE_LABELS, dxOfPage, NETWORKS_LABEL } from "../providers/aws/directConnect";
import { buildDetailLitGraph, detailFlowsOf, detailLitOf, type DetailLitGraph } from "../providers/aws/detailLit";
import { ingressMapElements, readIngressNodes, readIngressRows, type IngressMapSource } from "../providers/aws/ingressMap";
import {
  DETAIL_INGRESS_CLASS,
  detailIngressGroups,
  ingressColumnOf,
  ingressEnabledFor,
  INGRESS_IDLE_CLASS,
  type DetailIngressGroup,
} from "../providers/aws/detailIngress";
import {
  litWalk,
  nodeTier,
  pairKey,
  type DetailLit,
  type LitResult,
  type LitScope,
} from "../providers/aws/litEngine";
import {
  GlobalViewProtectedRouteRule,
  GlobalViewRelationRule,
  INGRESS_TIERS,
  TIER_BY_TITLE,
  SHARED_TIER_TITLE,
  VPC_ONLY_TIER_TITLE,
  cardSwitch,
  colorSwitch,
  protectSwitch,
  revealRule,
  routeRule,
  tierOfRow,
  type IngressReveal,
  type CardState,
  type LitEvent,
  type LitLevel,
  type TierId,
} from "../providers/aws/litRules";
import { BoardLayer, SLIDE_MS, TWEEN_MS, type FocusBox, type Ghost, type NodeLook, type RowLook } from "../providers/aws/boardLayer";
import { nodeLook } from "../providers/aws/nodeLook";
import { boardPalette, type BoardPalette, type RouteColors } from "../providers/aws/boardPalette";
import type { Theme } from "../theme";
import { BoardScene, DX_ROW_SEL, INGRESS_ROW_SEL, isIngressRow, pickTightest, type SceneItem } from "../providers/aws/boardScene";
import {
  NO_CORE_CARDS,
  closeCard,
  coreCardWalk,
  isolateCards,
  isolateRows,
  openCard,
  openCards,
  type CoreCards,
} from "../providers/aws/coreCards";
import { accountSubset, focusSubset, indexDetail } from "../providers/aws/graphModel";
import type { GraphEdge, GraphNode } from "../types";
import { aclKind, type NetworkAcl } from "../providers/aws/networkAcl";
import { DetailViewSecurityObjectRule, SECURITY_GROW, SECURITY_SLOT_CLASS, type SecurityFocus, type SecurityKind } from "../providers/aws/securityObjects";
import { addEscapeLayer } from "./escapeStack";
import { useEscapeLayer } from "./useEscapeLayer";
import { Magnifier } from "./magnifier";
import MagnifierTile from "./MagnifierTile";

export type Selection =
  // `account`: the owner of another account's VPC on an account view, shown first.
  // `name`: the name on the map, for a node that has none of its own (a shared transit gateway, Shield).
  | { kind: "node"; data: GraphNode; account?: { id: string; name: string }; name?: string }
  | { kind: "edge"; data: GraphEdge }
  | null;

export interface TopologyGraphHandle {
  collapseAll: () => void;
  fit: () => void;
  // Opens the account view of one account.
  focusAccount: (accountId: string) => void;
  showAllTgws: () => void;
}

interface HoverState {
  title: string;
  rows: [string, string][];
  x: number;
  y: number;
  // Which side of the pointer the card opens on, so it always stays inside the
  // canvas: down-right normally, up and/or left near an edge.
  flipX: boolean;
  flipY: boolean;
}

// What IngressMapModal is opened for: one ingress object of the account view.
// The modal rebuilds its resources for whichever VPC it opens.
export interface IngressMapTarget extends IngressMapSource {
  title: string;
  // The backing graph node of each ingress row.
  ingressNodes: Record<string, GraphNode>;
  // The account view's VPC row, in its order, and the VPC opened first.
  vpcIds: string[];
  // Other accounts' peer VPCs, fixed right of the row (never on the belt).
  peerVpcIds: string[];
  openVpc: string;
  // Every VPC of the row with its subtree (ingressMapElements), no resources.
  elements: ElementDefinition[];
}

interface Props {
  // The overview rows and the links between them.
  elements: ElementDefinition[];
  // Everything else, added per focused transit gateway.
  detail: ElementDefinition[];
  theme: Theme;
  // Route colours picked in Settings > General (boardPalette overrides).
  routeColors?: RouteColors;
  // CSS font stack for board text (settings > General > Font).
  font: string;
  onSelect: (selection: Selection) => void;
  // Accounts whose shared transit gateways stay on the overview. null: all.
  // Only the shared and VPCs-only tiers are filtered; every other tier, and the focused view,
  // ignore it.
  sharedAccountFilter?: ReadonlySet<string> | null;
  // Clears the custom filter; offered as a canvas tile while one is on.
  onResetFilter?: () => void;
  // The account view's account, whenever it opens (id) or closes (null).
  onAccountChange?: (accountId: string | null) => void;
  // Account view: an ingress object was clicked (it opens IngressMapModal).
  onOpenIngressMap?: (target: IngressMapTarget) => void;
  // Account view: a security object was clicked. The id is the selected
  // subnet's, or the open VPC's for its security groups.
  onOpenSecurity?: (kind: SecurityKind, ownerId: string) => void;
  // The toolbar search text. On the overview, core cards that match it (two
  // characters or more) get the search border until a card is opened.
  searchQuery?: string;
}

// Shortest query that marks core cards on the overview.
const SEARCH_MIN_CHARS = 2;

// Only these node types can be collapsed; Region/AZ are passive containers.

// Everything the canvas knows how to place at TOP LEVEL: the objects that get racked
// or chipped, the containers, and the routing band. Anything else that ends up
// parentless has no place in either layout and is hidden outright (see
// `applyVisibility`) -- it would otherwise land in the top-level band, and that band
// is not merely somewhere a stray icon shows up: BOTH the chipset board and the
// focused racks require a band of nothing but board material and fall back to a plain
// grid when they find something else, so one orphan takes every rack, bus and link on
// the page with it.
const TOP_LEVEL_SEL =
  ".TransitGateway, .VpcPort, .Region, .VpnGateway, .CustomerGateway," +
  ` ${DX_ROW_SEL}, .VpnConnection, .TgwRouteTable, ${INGRESS_ROW_SEL}, .chip-deco, .${DETAIL_INGRESS_CLASS}, .peer-vpc`;

// Account view: the ingress column's objects, one per kind of the account's
// ingress resources (detailIngress.ts). Rebuilt only when what they stand
// for changes, so a relayout does not re-add them. The key lives on the
// Cytoscape instance: a rebuilt graph starts without these nodes.
function syncDetailIngress(cy: Core, account: string | null, tgwOpen: boolean, selectedVpc: string | null): void {
  let groups: DetailIngressGroup[] = [];
  if (account) {
    const props = (n: NodeSingular) => ((n.data("node") as GraphNode | null)?.properties ?? {}) as Record<string, unknown>;
    const text = (v: unknown) => (typeof v === "string" ? v : "");
    // The regional objects follow the open VPC, else the selected one.
    const open = cy.nodes(".Vpc").filter((v) => v.data("collapsed") !== true).first() as NodeSingular;
    const picked = selectedVpc ? (cy.getElementById(selectedVpc) as NodeSingular) : null;
    const focus = open.nonempty() ? open : picked && picked.nonempty() && picked.style("display") !== "none" ? picked : null;
    const rows = readIngressRows(cy);
    const groupsOf = (vpc: NodeSingular | null) =>
      detailIngressGroups(rows, account, {
        tgwOpen,
        focusVpc: vpc ? { id: vpc.id(), region: text(props(vpc)["region"]) } : null,
      });
    groups = groupsOf(focus);
    // What the column holds with each VPC open: the layout keeps room for it.
    cy.scratch(INGRESS_RESERVE, (cy.nodes(".Vpc").not(".peer-vpc").toArray() as NodeSingular[]).map((v) => ingressColumnOf(groupsOf(v))));
  }
  const key = `${account}|${groups
    .map((g) => `${g.id}:${g.members.join(",")}:${g.beside ?? ""}:${g.protects.join(",")}:${JSON.stringify(g.parts)}`)
    .join(";")}`;
  if (key === cy.scratch("_detailIngressKey")) return;
  cy.scratch("_detailIngressKey", key);
  cy.remove(`.${DETAIL_INGRESS_CLASS}`);
  if (groups.length === 0) return;
  cy.add(
    groups.map((g, i) => ({
      group: "nodes" as const,
      data: {
        id: g.id,
        nodeLabel: g.label,
        displayLabel: g.title,
        ingressOrder: i,
        // A Shield object sits beside this kind's object.
        ingressBeside: g.beside ?? null,
        ingressKind: g.kind,
        ingressContainer: g.container,
        ingressRegions: g.regions,
        // The walk tier, and what the route lits into it are read from.
        ingressTier: g.tier,
        ingressGroup: g,
        node: {
          id: g.id,
          label: g.label,
          properties: { name: g.title, count: g.members.length },
        } as GraphNode,
      },
      classes: `acct-obj ${DETAIL_INGRESS_CLASS}`,
      // A click opens its map; it never selects.
      selectable: false,
    })),
  );
}

// The hovered or selected object itself, and the rows related to it on a
// hover path. Related lit objects are drawn 10% lighter (style.ts).
const LIT_SELF_CLASS = "lit-self";
const LIT_PATH_CLASS = "lit-path";
const HOVER_SELF_CLASS = "hover-self";
// A peered VPC on the lit path: two steps lighter than the object itself.
const LIT_PEER_CLASS = "lit-peer";

// Board rows: overview tray rows, and the account view's objects. Hover on an
// account view object is a ring only (see the mouseover handler).
const BOARD_SEL = ".tray-card, .acct-obj";
const isBoard = (n: NodeSingular) => n.hasClass("tray-card") || n.hasClass("acct-obj");
// Account view objects that take the core-table colours when hovered,
// selected or on the lit path (route tables included).
const ACCT_LEAF_CLASS = "acct-leaf";
const detailColoured = (n: NodeSingular) => n.hasClass("acct-obj") || n.hasClass(ACCT_LEAF_CLASS);
const CLICK_MS = 220;

// HOVER NEVER CHANGES GEOMETRY. No object grows, shrinks or moves under the
// pointer in either view: the feedback is colour only -- the core-table orange on
// the hovered object and its path, the package ring from the `.hovered` stylesheet rule, and the
// board's dim/light focus. Size and position are the layout's alone, which is also
// why nothing here has to be undone before a relayout measures the graph.
//
// Every inline style hover may apply, all of it colour. These MUST be removed on
// every exit path: they beat the .faded/.dimmed/.chip-dim classes, so a node that
// skips the cleanup is stuck bold, white-outlined and fully opaque.
const HOVER_STYLE_PROPS =
  "z-index font-weight text-outline-width text-outline-color opacity text-opacity";

const HOVER_KEYS = ["cidr", "region", "az", "accountAlias", "accountId", "state", "asn", "bgpAsn", "public", "ipAddress", "count"];

// Hover card placement. The card opens down-right of the pointer, and flips up
// and/or left when that would take it outside the canvas -- which it must never do,
// both because a clipped card is unreadable and because an overlay hanging past the
// bottom edge used to grow the page (see `.graph-container`'s overflow rule). The
// size below is only ESTIMATED, from the row count and the card's max-width: it
// decides which side to open on, while the flip itself is a `translate(-100%)`, so a
// wrong guess near the boundary picks a side rather than misplacing the card.
const CARD_GAP = 14; // offset from the pointer
const CARD_W = 240; // .hover-card max-width
const CARD_ROW_H = 14;
const CARD_CHROME_H = 34; // title + vertical padding

// The gateway context of ONE transit gateway, read off the derived board links --
// the same relation the overview wires, and the only place these associations
// exist (AWS gives no direct edge from a TGW to a VGW, nor from a VGW to the
// customer gateway across the VPN). The focused view uses this to decide what
// to rack and what to hide outright. The overview tray highlight is overviewWalk.
//   master  the account-owned copy, when this TGW is a shared view of one
//   hub     whichever of the two the board links hang off (always the master)
//   edgeGws the VGW / DX gateways in front of the hub
//   extGws  the Customer Gateways behind those, plus any wired straight to the hub
function boardKin(cy: Core, tgw: NodeSingular) {
  const own = tgw
    .connectedEdges(".board-link")
    .filter((e) => e.data("linkKind") === "own" && e.source().id() === tgw.id());
  const master = own.nonempty() ? ((own.first() as EdgeSingular).target() as NodeSingular) : null;
  const hub = master ?? tgw;
  const hubColl = cy.collection().union(hub) as NodeCollection;
  const step = (from: NodeCollection, kind: string) =>
    from
      .connectedEdges(".board-link")
      .filter((e) => e.data("linkKind") === kind)
      .connectedNodes()
      .difference(from) as NodeCollection;
  const edgeGws = step(hubColl, "edge");
  const extGws = step(hubColl.union(edgeGws) as NodeCollection, "external");
  return { master, hub, edgeGws, extGws, racked: edgeGws.union(extGws) as NodeCollection };
}

function sameRegionSet(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const region of a) if (!b.has(region)) return false;
  return true;
}

// An account on the overview's VPCs-only tier: it has region ports.
function vpcOnlyAccount(cy: Core, accountId: string): boolean {
  return cy.nodes(".VpcPort").some((n) => accountIdOf(n as NodeSingular) === accountId);
}

function dxLinks(cy: Core): { source: string; target: string }[] {
  return cy.edges(`.board-link[linkKind = "${DX_LINK}"]`).map((e) => ({ source: e.source().id(), target: e.target().id() }));
}

function isSharedTgw(n: NodeSingular): boolean {
  return n.hasClass("TransitGateway") && n.data("tgwMode") === "shared";
}

// Rows of the tiers the custom filter narrows: shared transit gateway copies
// and VPCs-only region ports. Master transit gateways always stay.
function filteredTierRow(n: { label: string; tgwMode?: string }): boolean {
  return (n.label === "TransitGateway" && n.tgwMode === "shared") || n.label === "VpcPort";
}

// Board objects the overview walk can reach, read once per graph. What changes
// between passes -- the core card a row sits in, and which rows are on the left
// side -- comes from the scene, so a walk never scans the whole graph.
type SnapBase = { nodes: OverviewNode[]; links: OverviewLink[] };
const TRAY_LABELS = new Set(["TransitGateway", "VpcPort", "CustomerGateway", "VpnGateway", ...DX_TABLE_LABELS]);

function buildSnapBase(cy: Core): SnapBase {
  const nodes: OverviewNode[] = [];
  cy.nodes(
    `.TransitGateway, .VpcPort, .CustomerGateway, .VpnGateway, ${DX_ROW_SEL}, ${INGRESS_ROW_SEL}`,
  ).forEach((n) => {
    nodes.push({
      id: n.id(),
      label: String(n.data("nodeLabel") ?? ""),
      tgwMode: String(n.data("tgwMode") ?? ""),
      accountId: accountIdOf(n),
      region: regionOf(n),
    });
  });
  const links: OverviewLink[] = [];
  cy.edges(".board-link").forEach((e) => {
    links.push({
      source: e.source().id(),
      target: e.target().id(),
      kind: String(e.data("linkKind") ?? ""),
      carries: e.data("carries") as string[] | undefined,
    });
  });
  return { nodes, links };
}

// Tray objects plus anything the layout has placed on the reserved left side.
// The walk lives in overviewWalk.ts.
function overviewSnapshot(
  base: SnapBase,
  scene: BoardScene,
  sharedFilter: ReadonlySet<string> | null,
  isolated: ReadonlySet<string> | null = null,
): SnapBase {
  const nodes: OverviewNode[] = [];
  for (const n of base.nodes) {
    // A filtered-out shared copy is not on the board, so no walk reaches it.
    if (sharedFilter && filteredTierRow(n) && !sharedFilter.has(n.accountId ?? "")) continue;
    const leftReserve = scene.leftReserve.has(n.id);
    const onTray = TRAY_LABELS.has(n.label);
    if (!onTray && !leftReserve) continue;
    // A row isolate left off the board is not on it either.
    if (onTray && isolated && !isolated.has(n.id)) continue;
    nodes.push({ ...n, leftReserve, card: onTray ? scene.rowCard.get(n.id) : undefined });
  }
  return { nodes, links: base.links };
}

// A relation route is lit from either of its own ends (`sources`), and stays
// lit while both of its ends are on the lit path (`ids`). One lit end alone
// never lights it, so an object sharing a protection with a lit object stays
// unconnected unless it is on the path itself. A protected route follows its
// own rule (litRules.ts table 6): lit only from an end in `protect`.
function paintRelations(
  scene: BoardScene,
  sources: ReadonlySet<string> | null,
  ids: ReadonlySet<string> | null = null,
  protect: ReadonlySet<string> | null = null,
) {
  for (const n of scene.nodes(".chip-relation")) {
    const a = String(n.data("a") ?? "");
    const b = String(n.data("b") ?? "");
    if (n.hasClass("chip-protect")) {
      n.toggleClass("chip-relation-on", !!protect && (protect.has(a) || protect.has(b)));
      continue;
    }
    const fromEnd = !!sources && (sources.has(a) || sources.has(b));
    const onPath = GlobalViewRelationRule.litWhenBothEndsOnPath && !!ids && ids.has(a) && ids.has(b);
    n.toggleClass("chip-relation-on", fromEnd || onPath);
  }
  markProtection(scene, protect);
}

// Rows carrying the protection ring, per scene, so clearing never scans.
const protectMarks = new WeakMap<BoardScene, NodeSingular[]>();

// A hovered or selected web ACL or Shield rings itself and every row it
// directly protects; a hovered or selected protected row rings itself and
// its protectors. The ring is an outline, so the orange path is untouched.
function markProtection(scene: BoardScene, sources: ReadonlySet<string> | null) {
  const next = new Set<NodeSingular>();
  if (sources && GlobalViewRelationRule.protectionRing) {
    for (const { a, b } of scene.cachedRows()?.protects ?? []) {
      if (!sources.has(a.id()) && !sources.has(b.id())) continue;
      for (const n of [a, b]) {
        if (n.removed() || n.hasClass("card-tucked") || n.hasClass(INGRESS_OFF_CLASS)) continue;
        next.add(n);
      }
    }
  }
  for (const n of protectMarks.get(scene) ?? []) if (!next.has(n)) n.removeClass(PROTECT_CLASS);
  for (const n of next) if (!n.hasClass(PROTECT_CLASS)) n.addClass(PROTECT_CLASS);
  protectMarks.set(scene, [...next]);
}


function paintOverviewRoutes(
  scene: BoardScene,
  ids: ReadonlySet<string>,
  sources: ReadonlySet<string> | null = null,
  protect: ReadonlySet<string> | null = null,
) {
  for (const n of scene.nodes(".chip-route-overview")) {
    const a = n.data("a") as string | undefined;
    const b = n.data("b") as string | undefined;
    n.toggleClass("chip-route-on", !!a && !!b && ids.has(a) && ids.has(b));
  }
  scene.setBoardLit(ids);
  markCollapsedCards(scene, ids);
  markRegions(scene, ids);
  paintRelations(scene, sources, ids, protect);
}

// A collapsed core card holding an object of `ids` takes the path colour.
// The objects themselves are tucked inside the card and are not drawn.
function markCollapsedCards(scene: BoardScene, ids: ReadonlySet<string> | null) {
  for (const card of scene.nodes(".core-collapsed")) {
    const members = (card.data("members") as string[] | undefined) ?? [];
    card.toggleClass("card-path", !!ids && members.some((id) => ids.has(id)));
  }
}

// A region card holding an object of `ids` is lit with it, in the core table
// and in the ingress table alike.
function markRegions(scene: BoardScene, ids: ReadonlySet<string> | null) {
  for (const region of scene.nodes(".cgw-region")) {
    const members = (region.data("members") as string[] | undefined) ?? [];
    // An ingress region lit as a card (its own route) is lit without its objects.
    const self = !!ids && ids.has(ingressRegionRouteId(String(region.data("cardKey") ?? "")));
    region.toggleClass("region-lit", self || (!!ids && members.some((id) => ids.has(id))));
  }
}

function clearRoutes(scene: BoardScene) {
  for (const n of scene.nodes(".chip-route-on, .chip-relation-on, .card-path, .region-lit")) {
    n.removeClass("chip-route-on chip-relation-on card-path region-lit");
  }
  scene.setBoardLit(null);
  markProtection(scene, null);
}

// Removes classes only from the elements that carry them. A blanket
// `cy.elements().removeClass()` restyles every element in the graph.
function stripClasses(cy: Core, classes: string) {
  const sel = classes
    .split(/\s+/)
    .filter((c) => c)
    .map((c) => `.${c}`)
    .join(", ");
  cy.elements(sel).removeClass(classes);
}

// Left side off: its cards leave the scene, and only rows still shown are
// hidden (a style write per row is the cost).
function hideLeftSide(cy: Core, scene: BoardScene) {
  scene.clear("ingress");
  scene.leftReserve.clear();
  cy.nodes(`.${LEFT_RESERVE_CLASS}`).removeClass(LEFT_RESERVE_CLASS).addClass(INGRESS_OFF_CLASS).positions(() => PARKED);
}

// The name of a node that has none of its own: a shared transit gateway takes
// its row's, and a Shield object's id is internal.
function mapName(n: NodeSingular): string | undefined {
  if (n.hasClass("ShieldTier")) return "AWS Shield";
  return n.hasClass("TransitGateway") ? (n.data("trayLabel") as string | undefined) : undefined;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

// A row's colours from its classes, in the stylesheet's order: hover or a
// click path wins over a lit group, which wins over the plain row.
function rowLook(n: NodeSingular, p: BoardPalette): RowLook {
  // Customer Networks' name runs upwards, which a sliding row cannot draw.
  const label = n.hasClass(NETWORKS_LABEL) ? "" : String((n.hasClass("TransitGateway") ? n.data("trayLabel") : n.data("displayLabel")) ?? "");
  if (n.hasClass("hovered") || n.hasClass("highlighted") || n.selected()) {
    return { fill: p.rowLitFill, stroke: p.rowLitBorder, width: 3, text: p.rowLitText, label };
  }
  return { fill: p.rowFill, stroke: p.rowBorder, width: 2, text: p.rowText, label };
}

const NO_ROW_LOOK: RowLook = { fill: "", stroke: "", width: 0, text: "", label: "" };

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

function nodeProps(n: NodeSingular): Record<string, unknown> {
  const node = n.data("node") as GraphNode | null;
  return node?.properties ?? {};
}

function accountIdOf(n: NodeSingular): string {
  const id = nodeProps(n)["accountId"];
  return typeof id === "string" ? id : "";
}

function regionOf(n: NodeSingular): string {
  const region = nodeProps(n)["region"];
  return typeof region === "string" ? region : "";
}

// Transit gateways and regional ingress objects of this account. The global
// pill is not one of these regions.
function collectAccountBoardRegions(cy: Core, accountId: string): Set<string> {
  const list: OverviewNode[] = [];
  cy.nodes(`.TransitGateway, ${INGRESS_ROW_SEL}`).forEach((n) => {
    list.push({
      id: n.id(),
      label: String(n.data("nodeLabel") ?? ""),
      accountId: accountIdOf(n),
      region: regionOf(n),
    });
  });
  return accountBoardRegions(list, accountId);
}

// Board rows are `.tray-card`, padding 0, so the style box is the body.
// Cytoscape's own hit box: the body plus its border. A test that left the
// border out disagreed with Cytoscape on that band, which is what let a card
// hover paint over a row the pointer had just entered.
function bodyContains(n: NodeSingular, x: number, y: number): boolean {
  const w = n.outerWidth();
  const h = n.outerHeight();
  const p = n.position();
  return Math.abs(x - p.x) <= w / 2 && Math.abs(y - p.y) <= h / 2;
}

// The ingress table and the ddos-protection table sit outside the board box.
// A Shield object is outside every account card too.
function overIngress(cy: Core, scene: BoardScene, x: number, y: number): boolean {
  return (
    scene.nodes(".lb-card.cgw-account").some((n) => n.contains(x, y)) ||
    scene.graphRows(cy).shields.some((n) => (n as NodeSingular).hasClass(LEFT_RESERVE_CLASS) && bodyContains(n as NodeSingular, x, y))
  );
}

function hoverCardStyle(p: { x: number; y: number; flipX: boolean; flipY: boolean }) {
  return {
    left: p.x + (p.flipX ? -CARD_GAP : CARD_GAP),
    top: p.y + (p.flipY ? -CARD_GAP : CARD_GAP),
    transform: `translate(${p.flipX ? "-100%" : "0"}, ${p.flipY ? "-100%" : "0"})`,
  };
}

// Hover card placement on the ingress side. Lit routes there leave an object
// sideways, run down the gutter between columns, then out under the card, so
// no one fixed side stays clear of them. Like a collision-aware tooltip
// (Floating UI's flip and shift), each spot around the hovered element is
// scored by what it would cover and the cheapest wins; ties keep the order,
// so the pointer's bottom-right, the usual spot, is first.
type TipRect = { x1: number; y1: number; x2: number; y2: number };
const TIP_GAP = 8;
const TIP_EDGE = 4;
const TIP_ROUTE_HALO = 3; // a card this close to a lit route still hides it

function overlapArea(a: TipRect, b: TipRect): number {
  const w = Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1);
  const h = Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1);
  return w > 0 && h > 0 ? w * h : 0;
}

export function pickTipSpot(
  el: TipRect,
  // Null: the card belongs beside the element, wherever the pointer came in.
  pointer: { x: number; y: number } | null,
  size: { w: number; h: number },
  bounds: { w: number; h: number },
  avoid: { rect: TipRect; weight: number }[],
): { left: number; top: number } {
  const { w, h } = size;
  const below = el.y2 + TIP_GAP;
  const above = el.y1 - TIP_GAP - h;
  const candidates: [number, number][] = [
    ...(pointer ? [[pointer.x + CARD_GAP, pointer.y + CARD_GAP] as [number, number]] : []),
    [el.x2 - w, below],
    [el.x1, below],
    [el.x1 - TIP_GAP - w, el.y1],
    [el.x2 + TIP_GAP, el.y1],
    [el.x1, above],
    [el.x2 - w, above],
  ];
  let best = { left: 0, top: 0 };
  let bestCost = Infinity;
  for (const [x, y] of candidates) {
    // Shift into the canvas, never past an edge.
    const left = Math.min(Math.max(x, TIP_EDGE), Math.max(TIP_EDGE, bounds.w - w - TIP_EDGE));
    const top = Math.min(Math.max(y, TIP_EDGE), Math.max(TIP_EDGE, bounds.h - h - TIP_EDGE));
    const card = { x1: left, y1: top, x2: left + w, y2: top + h };
    // What sits above the element (the objects before it, the tier title)
    // is the reader's context: covering it costs more than covering below.
    let cost = overlapArea(card, el) * 50 + overlapArea(card, { x1: 0, y1: 0, x2: bounds.w, y2: el.y1 }) * 3;
    for (const a of avoid) cost += overlapArea(card, a.rect) * a.weight;
    if (cost < bestCost) {
      bestCost = cost;
      best = { left, top };
    }
  }
  return best;
}

function sceneRect(cy: Core, item: SceneItem, pad = 0): TipRect {
  const z = cy.zoom();
  const pan = cy.pan();
  return {
    x1: (item.x - item.w / 2) * z + pan.x - pad,
    y1: (item.y - item.h / 2) * z + pan.y - pad,
    x2: (item.x + item.w / 2) * z + pan.x + pad,
    y2: (item.y + item.h / 2) * z + pan.y + pad,
  };
}

// A security object's box on screen at its hover size.
function securityRect(cy: Core, slot: SceneItem): TipRect {
  return sceneRect(cy, slot, (slot.w * (SECURITY_GROW - 1) * cy.zoom()) / 2);
}

// The security objects on show, with their places.
function securitySlots(scene: BoardScene): { kind: SecurityKind; slot: SceneItem }[] {
  const focus = scene.securityFocus();
  return (focus?.kinds ?? []).flatMap((kind) => {
    const slot = scene.securitySlot(kind, focus!.vpcId);
    return slot ? [{ kind, slot }] : [];
  });
}

// What a hover card covers only when no spot is free: the security objects on
// show, and the docked detail window and legend, which lie over the card.
const TIP_KEEP_CLEAR = 50;
function keepClearRects(cy: Core, scene: BoardScene, host: HTMLElement): TipRect[] {
  const out = securitySlots(scene).map(({ slot }) => securityRect(cy, slot));
  const o = host.getBoundingClientRect();
  document.querySelectorAll(".detail-window:is(.is-docked, .is-corner)").forEach((el) => {
    const r = el.getBoundingClientRect();
    out.push({ x1: r.left - o.left, y1: r.top - o.top, x2: r.right - o.left, y2: r.bottom - o.top });
  });
  return out;
}

// Account view: what a hover card should not cover. The lit route lits and
// traffic, one rectangle per segment (a polyline's box would cover the page),
// then every object on the page with its name.
function detailTipAvoid(cy: Core, scene: BoardScene): { rect: TipRect; weight: number }[] {
  const out: { rect: TipRect; weight: number }[] = [];
  const z = cy.zoom();
  const pan = cy.pan();
  const segments = (points: [number, number][] | undefined, weight: number) => {
    if (!points) return;
    for (let i = 1; i < points.length; i++) {
      const [ax, ay] = points[i - 1];
      const [bx, by] = points[i];
      out.push({
        rect: {
          x1: Math.min(ax, bx) * z + pan.x - TIP_ROUTE_HALO,
          y1: Math.min(ay, by) * z + pan.y - TIP_ROUTE_HALO,
          x2: Math.max(ax, bx) * z + pan.x + TIP_ROUTE_HALO,
          y2: Math.max(ay, by) * z + pan.y + TIP_ROUTE_HALO,
        },
        weight,
      });
    }
  };
  const pairs = scene.routeFocus();
  if (pairs) {
    for (const i of scene.nodes(`.${ROUTE_LIT_CLASS}`)) {
      if (pairs.has(pairKey(String(i.data("a")), String(i.data("b"))))) segments(i.data("points") as [number, number][], 10);
    }
  }
  const flows = scene.flowsOn();
  if (flows.size > 0) {
    for (const i of scene.nodes(`.${FLOW_CLASS}`)) {
      if (flows.has(String(i.data("edgeId")))) segments(i.data("points") as [number, number][], 10);
    }
  }
  cy.nodes(`.acct-obj:visible, .${ACCT_LEAF_CLASS}:visible`).forEach((n) => {
    if (n.isParent() && n.children(":visible").nonempty()) return;
    out.push({ rect: n.renderedBoundingBox({ includeLabels: true }), weight: 4 });
  });
  return out;
}

function placeHoverCard(el: HTMLElement, p: { x: number; y: number; flipX: boolean; flipY: boolean }) {
  const st = hoverCardStyle(p);
  el.style.left = `${st.left}px`;
  el.style.top = `${st.top}px`;
  el.style.transform = st.transform;
}

// The hover card of an account or region card. Cards are scene items, so it
// reads what the layout wrote on them. `account` is the card a region sits in.
function cardTip(card: SceneItem, account: SceneItem | null): { title: string; rows: [string, string][] } {
  const text = (v: unknown) => (typeof v === "string" ? v : "");
  const count = (v: unknown) => (Array.isArray(v) ? v.length : 0);
  const rows: [string, string][] = [];
  // What the card holds: its objects, or a VPCs-only card's VPCs.
  const contents = (): [string, string] => {
    const vpcs = card.data("vpcCount");
    if (typeof vpcs === "number") return ["VPCs", String(vpcs)];
    const objects = card.data("objectCount");
    return ["objects", String(typeof objects === "number" ? objects : count(card.data("members")))];
  };
  const tier = text(card.data("tierName"));
  const accountId = text(card.data("accountId"));
  if (card.hasClass("cgw-region")) {
    const accountName = account ? text(account.data("cgwLabel")) : "";
    if (accountName || accountId) rows.push(["account", accountName || accountId]);
    if (tier) rows.push(["tier", tier]);
    rows.push(contents());
    return { title: text(card.data("tipName")) || "region", rows };
  }
  const title = text(card.data("cgwLabel")) || accountId;
  if (accountId && accountId !== title) rows.push(["account id", accountId]);
  if (tier) rows.push(["tier", tier]);
  const regions = count(card.data("regionNames"));
  if (regions) rows.push(["regions", String(regions)]);
  rows.push(contents());
  return { title, rows };
}

// Hoisted so the canvas element keeps a stable prop identity across renders.
// Cytoscape sits above the board layer canvas (see boardLayer.ts).
const CANVAS_STYLE = { width: "100%", height: "100%", position: "relative" as const, zIndex: 1 };
const CANVAS_CLASS = "cy-surface";

// The account view is one account: its hover card leaves out the account and
// the region, which the AccountRegionBoxes already show.
const DETAIL_HIDDEN_KEYS = new Set(["region", "accountAlias", "accountId"]);

// Another account's VPC on an account view: the account it belongs to.
function peerAccount(n: NodeSingular): { id: string; name: string } | undefined {
  if (!n.hasClass("peer-vpc")) return undefined;
  const id = String(n.data("accountId") ?? "");
  return { id, name: String(n.data("accountName") ?? id) };
}

function hoverRows(node: GraphNode, detail = false, account?: { id: string; name: string }): [string, string][] {
  const rows: [string, string][] = [["type", node.label]];
  const name = node.properties["name"];
  if (typeof name === "string" && name) rows.push(["name", name]);
  // A peer VPC is not this page's account: say whose it is, and where.
  if (account) {
    rows.push(["account", account.name]);
    if (account.name !== account.id) rows.push(["account id", account.id]);
    const region = node.properties["region"];
    if (typeof region === "string" && region) rows.push(["region", region]);
  }
  for (const key of HOVER_KEYS) {
    if (detail && DETAIL_HIDDEN_KEYS.has(key)) continue;
    const value = node.properties[key];
    if (value !== undefined && value !== null && value !== "") rows.push([key, String(value)]);
  }
  return rows;
}

// A node's drawn size, padding included. Cytoscape has `paddedWidth()` /
// `paddedHeight()`, but its type definitions leave them out.
function paddedSize(n: NodeSingular): { w: number; h: number } {
  const p = n as unknown as { paddedWidth(): number; paddedHeight(): number };
  return { w: p.paddedWidth(), h: p.paddedHeight() };
}

// The security objects a selected object shows beside its open VPC, if any.
function securityFocusOf(node: NodeSingular): SecurityFocus | null {
  const acl = node.data("networkAcl") as NetworkAcl | undefined;
  const has: Record<SecurityKind, boolean> = { sg: Number(node.data("securityGroupCount") ?? 0) > 0, acl: !!acl };
  const kinds = (DetailViewSecurityObjectRule[String(node.data("nodeLabel") ?? "")] ?? []).filter((kind) => has[kind]);
  const vpc = node.hasClass("Vpc") ? node : node.ancestors(".Vpc").first();
  if (kinds.length === 0 || vpc.empty()) return null;
  return { kinds, ownerId: node.id(), vpcId: vpc.id(), protectedIds: acl?.subnets.map((s) => s.id) ?? [] };
}

// The hover card of one security object.
function securityTip(kind: SecurityKind, owner: NodeSingular): { title: string; rows: [string, string][] } | null {
  if (kind === "sg") return { title: "Security groups", rows: [["in", String((owner.data("node") as GraphNode).properties["name"] ?? owner.id())], ["groups", String(owner.data("securityGroupCount") ?? 0)]] };
  const acl = owner.data("networkAcl") as NetworkAcl | undefined;
  return acl ? { title: "Network ACL", rows: [["name", acl.name], ["type", aclKind(acl)], ["subnets", String(acl.subnets.length)]] } : null;
}

const TopologyGraph = forwardRef<TopologyGraphHandle, Props>(function TopologyGraph(
  { elements, detail, theme, routeColors, font, onSelect, sharedAccountFilter = null, onResetFilter, onAccountChange, onOpenIngressMap, onOpenSecurity, searchQuery = "" },
  ref,
) {
  // Read by applyVisibility and the walk snapshot, so a filter change needs no
  // new callbacks.
  const sharedFilterRef = useRef<ReadonlySet<string> | null>(sharedAccountFilter);
  const onAccountChangeRef = useRef(onAccountChange);
  onAccountChangeRef.current = onAccountChange;
  const onOpenIngressMapRef = useRef(onOpenIngressMap);
  onOpenIngressMapRef.current = onOpenIngressMap;
  const onOpenSecurityRef = useRef(onOpenSecurity);
  onOpenSecurityRef.current = onOpenSecurity;
  const cyRef = useRef<Core | null>(null);
  const [hover, setHover] = useState<HoverState | null>(null);
  // Built once. A fresh stylesheet array on every render makes react-cytoscapejs
  // re-apply the whole stylesheet to every element, which is what made hovering
  // (it sets React state) crawl and flash.
  // Rebuilt only when the theme changes: a new stylesheet restyles everything.
  const palette = useMemo(() => boardPalette(theme, routeColors), [theme, routeColors]);
  const paletteRef = useRef(palette);
  paletteRef.current = palette;
  const fontRef = useRef(font);
  fontRef.current = font;
  const stylesheet = useMemo(() => getStylesheet(palette, font) as any, [palette, font]);
  // Currently revealed routing edges, cached so the marching-ants rAF loop does
  // not re-query and re-filter every edge on every frame.
  const revealRef = useRef<EdgeCollection | null>(null);
  // True while a chip hover focus (dim others / light the peering trace) is applied,
  // or while an overview tray hover path is painted.
  const chipHoverRef = useRef(false);
  // Overview account or region card darkened under the pointer. One id at a
  // time. Decoration has no events, so this is set by hit testing, not mouseover.
  const cardHotIdRef = useRef<string | null>(null);
  // Clicked card. `cardKey` survives a layout rebuild. The click stays until
  // another click; hover only borrows `card-hot` while the pointer is on a card.
  const cardPinKeyRef = useRef<string | null>(null);
  // Clears the launch tab's hover and press colour (set up with the canvas).
  const launchResetRef = useRef<() => void>(() => {});
  // Tray ids highlighted by the current overview click. A hover paints over
  // them only while the pointer is on that other row, then this set comes back.
  const traySelectRef = useRef<Set<string> | null>(null);
  // What a click lights relation routes from. Kept with the click's path.
  const relationSelectRef = useRef<ReadonlySet<string> | null>(null);
  // Protected-route sources of the held click (litRules.ts table 6).
  const protectSelectRef = useRef<ReadonlySet<string> | null>(null);
  // A hover's protected routes drawn over a held click.
  const protectOverlayRef = useRef(false);
  // What the held (clicked) lit was, so its `clickOutside` switch is known.
  const heldLitRef = useRef<{ level: LitLevel; tier: TierId; state: CardState } | null>(null);
  // True only on the chipset overview. Packages are drawn in the focused view too
  // (the racked gateways and master TGW), but the board's hover behaviour -- dim
  // everything off the path, light the routed traces -- belongs to the overview
  // alone, so it keys off the VIEW rather than off how a node is drawn.
  const boardModeRef = useRef(true);
  // The account view's account. Null on the overview. Inside the account
  // view at most one of its transit gateways is open (data.collapsed false).
  const focusAccountRef = useRef<string | null>(null);
  // The overview as it was when the account view opened: its open cards, the
  // revealed ingress account, and the viewport. Return puts it back.
  const overviewBeforeRef = useRef<{
    core: CoreCards;
    lb: { accountId: string | null; regions: Set<string> | null; tier: RevealedTier | null };
    viewport: { zoom: number; pan: { x: number; y: number } };
  } | null>(null);
  // Account whose load balancers are drawn in the reserved left side. At most one.
  // `lbRegionsRef` is the exact region set of the click (one region, or every
  // region on the clicked card). Cleared when the overview is left, or when
  // the click is outside account cards. `lbHoverRef` borrows that side while
  // the pointer is on a shared transit gateway or a shared-tier card, then
  // the click scope (or nothing) comes back.
  const lbAccountRef = useRef<string | null>(null);
  const lbRegionsRef = useRef<Set<string> | null>(null);
  // Tier that revealed the left side: master or shared. The global region
  // card walks this tier, not the pill text.
  const lbTierRef = useRef<RevealedTier | null>(null);
  const lbHoverRef = useRef<{ accountId: string; regions: Set<string>; tier: RevealedTier } | null>(null);
  const pointerPosRef = useRef<{ x: number; y: number } | null>(null);
  // Replays the hover under a pointer that did not move. A mouseover that
  // arrives during a relayout is ignored, and Cytoscape sends no second one
  // while the pointer stays on that row, so the end of every relayout calls this.
  const rehoverRef = useRef<() => void>(() => {});
  // The row Cytoscape last reported the pointer on (mouseover until its
  // mouseout). Card hover reads this, never its own geometry, so the two can
  // never disagree about whether the pointer is on a row.
  const hoverRowRef = useRef<NodeSingular | null>(null);
  // Paints the current hover again after the ingress table is rebuilt.
  const repaintHoverRef = useRef<() => void>(() => {});
  // "row" while a tray hover owns the colours, "card" while a shared-tier
  // card hover does. Cleared with the hover path.
  const overviewHoverKindRef = useRef<"row" | "card" | null>(null);
  const cardHoverKeyRef = useRef<string | null>(null);
  // Assigned once syncLoadBalancers exists. clearChipHover drops a hover
  // reveal of the left side and puts the click reveal back.
  const releaseHoverLeftRef = useRef<() => void>(() => {});
  // The hover reveal in place before a global region card widened the table to
  // its whole account. Leaving that card puts it back instead of emptying it.
  const beforeGlobalRef = useRef<{
    active: boolean;
    prev: { accountId: string; regions: Set<string>; tier: RevealedTier } | null;
  }>({ active: false, prev: null });
  // Assigned once syncLoadBalancers exists: hiding the left side redraws its
  // empty tiers.
  const redrawLeftRef = useRef<() => void>(() => {});
  // Open core-table cards. Each click-opened card is the root of one group.
  // Kept across a data refresh: card keys are stable.
  const coreRef = useRef<CoreCards>(NO_CORE_CARDS);
  // Isolate: the board rows kept with the open card, and the viewport to put
  // back on exit. Null when the whole board is shown.
  const isolateRef = useRef<{ rows: Set<string>; viewport: { zoom: number; pan: { x: number; y: number } } } | null>(null);
  const [isolated, setIsolated] = useState(false);
  // A core card is open on the overview: the Isolate tile can show.
  const [cardOpen, setCardOpen] = useState(false);
  // Leaves isolate without putting the board back: whatever dropped it re-lays out.
  const dropIsolate = useCallback(() => {
    isolateRef.current = null;
    setIsolated(false);
  }, []);
  // The overview board's decoration, and the canvas layer that draws it.
  const sceneRef = useRef(new BoardScene());
  // The search text, and whether opening a card has put its marks away. A
  // new query brings them back.
  const searchRef = useRef("");
  const searchDismissedRef = useRef(false);
  const applySearch = useCallback(() => {
    const q = searchRef.current.trim();
    sceneRef.current.setSearch(!searchDismissedRef.current && q.length >= SEARCH_MIN_CHARS ? q : "");
  }, []);
  const layerRef = useRef<BoardLayer | null>(null);
  const wheelDetachRef = useRef<() => void>(() => {});
  // Scroll bars and the wheel's scroll limit (canvasScroll.ts).
  const scrollRef = useRef<CanvasScroll | null>(null);
  const contentBoxRef = useRef<() => { x1: number; y1: number; x2: number; y2: number } | null>(() => null);
  // Walk inputs read once per graph. Cleared when the data changes.
  const snapBaseRef = useRef<SnapBase | null>(null);
  // Detail elements are added for one focused transit gateway at a time.
  const detailIndex = useMemo(() => indexDetail(detail), [detail]);
  const detailIndexRef = useRef(detailIndex);
  detailIndexRef.current = detailIndex;
  const focusLoadRef = useRef<{ tgw: string; added: EdgeCollection | NodeCollection } | null>(null);
  // False until the first board has been laid out and fitted: a skeleton
  // shows meanwhile, and the board fades in once.
  const [ready, setReady] = useState(false);
  // The "Fit to Screen" prompt, shown when opened cards pass the canvas.
  const [fitPrompt, setFitPrompt] = useState(false);
  // The overview (no transit gateway focused): the highlights key shows.
  const [overview, setOverview] = useState(true);
  // The chipset board's outer box in model coordinates. Chip focus is sticky
  // inside this box and is only released once the pointer leaves it, so sweeping
  // from one chip to the next never flashes the whole board back to full opacity.
  const chipBoxRef = useRef<ChipBox | null>(null);
  // True while an animated re-layout is in flight. Hover highlighting is suppressed
  // for that window so the colour does not chase nodes still travelling to
  // their places.
  const relayoutingRef = useRef(false);
  const relayoutTimerRef = useRef<number>(0);
  // Account view: the nodes the current hover lit (`hovered`, `acct-path-hot`),
  // cleared exactly on the way out.
  const detailHoverRef = useRef<NodeSingular[]>([]);
  // Account view: a click's path is held. Hover then colours only the object
  // under the pointer, like a held click on the overview.
  const detailHeldRef = useRef(false);
  // Account view: the VPC under the pointer and the selected one. The
  // ingress column's objects are enabled by the hovered VPC, else the
  // selected one; the rest are muted.
  const hoverVpcRef = useRef<string | null>(null);
  const selectVpcRef = useRef<string | null>(null);
  // Account view: the selected collapsed VPC. The ingress column's regional
  // objects follow it while no VPC is open.
  const focusVpcRef = useRef<string | null>(null);
  // Account view: the walk's nodes and links, rebuilt after each layout.
  const detailGraphRef = useRef<DetailLitGraph | null>(null);
  // Every node hover has put inline styles on. resetHoverNow clears exactly
  // these: a node can lose `hovered` and keep the styles, and sweeping every
  // node in the graph instead costs a style pass on thousands of them.
  const inlineStyledRef = useRef(new Set<NodeSingular>());
  const hoverCardRef = useRef<HTMLDivElement | null>(null);
  // The account or region card whose hover card is showing. A row's hover
  // card leaves it null.
  const cardTipRef = useRef<string | null>(null);
  const hideHoverCard = useCallback(() => {
    cardTipRef.current = null;
    ingressTipRef.current = null;
    setHover(null);
  }, []);
  // Set while the hover card belongs to something on the ingress side: the
  // element's box and the pointer, in canvas pixels. The card is placed once
  // it has rendered and can be measured (the layout effect below).
  const ingressTipRef = useRef<{ el: TipRect; pointer: { x: number; y: number } | null } | null>(null);
  useLayoutEffect(() => {
    const anchor = ingressTipRef.current;
    const el = hoverCardRef.current;
    const cy = cyRef.current;
    const host = containerRef.current;
    if (!hover || !el) return;
    // React skips a style it thinks is unchanged, so the pointer placement is
    // written back here after an ingress placement overrode it.
    if (!anchor || !cy || !host) {
      placeHoverCard(el, hover);
      return;
    }
    const scene = sceneRef.current;
    const avoid = [
      ...scene.nodes(".chip-route.chip-route-on, .chip-relation-on").map((i) => ({ rect: sceneRect(cy, i, TIP_ROUTE_HALO), weight: 10 })),
      // The tier titles keep the reader's bearings.
      ...scene.nodes(".cgw-title").map((i) => ({ rect: sceneRect(cy, i), weight: 2 })),
      ...(boardModeRef.current ? [] : detailTipAvoid(cy, scene)),
      ...(boardModeRef.current ? [] : keepClearRects(cy, scene, host).map((rect) => ({ rect, weight: TIP_KEEP_CLEAR }))),
    ];
    const spot = pickTipSpot(
      anchor.el,
      anchor.pointer,
      { w: el.offsetWidth, h: el.offsetHeight },
      { w: host.clientWidth, h: host.clientHeight },
      avoid,
    );
    el.style.left = `${spot.left}px`;
    el.style.top = `${spot.top}px`;
    el.style.transform = "none";
  }, [hover]);
  const containerRef = useRef<HTMLDivElement | null>(null);

  // The overview's fit box in model units: the left reserve, the board and
  // the right margin. Null when there is no board to fit.
  const overviewBox = useCallback((): { x1: number; x2: number; y1: number; y2: number } | null => {
    const cy = cyRef.current;
    if (!cy) return null;
    const visible = cy.nodes(":visible");
    if (visible.empty()) return null;
    const rows = visible.filter(
      (n) => !isIngressRow(n) && !n.hasClass("card-tucked"),
    );
    const decoration = sceneRef.current.board;
    if (rows.empty() && decoration.length === 0) return null;
    let x1 = Infinity;
    let y1 = Infinity;
    let x2 = -Infinity;
    let y2 = -Infinity;
    if (rows.nonempty()) {
      const rb = rows.boundingBox({ includeLabels: true });
      x1 = rb.x1;
      y1 = rb.y1;
      x2 = rb.x2;
      y2 = rb.y2;
    }
    for (const item of decoration) {
      x1 = Math.min(x1, item.x - item.w / 2);
      y1 = Math.min(y1, item.y - item.h / 2);
      x2 = Math.max(x2, item.x + item.w / 2);
      y2 = Math.max(y2, item.y + item.h / 2);
    }
    // Isolated, the board is small and the ingress table can be taller than
    // it: the fit takes the table's height too, so nothing is left off screen.
    if (isolateRef.current) {
      const shown = visible.filter((n) => isIngressRow(n) && !n.hasClass(INGRESS_OFF_CLASS));
      if (shown.nonempty()) {
        const ib = shown.boundingBox({ includeLabels: true });
        y1 = Math.min(y1, ib.y1);
        y2 = Math.max(y2, ib.y2);
      }
      for (const item of sceneRef.current.ingress) {
        y1 = Math.min(y1, item.y - item.h / 2);
        y2 = Math.max(y2, item.y + item.h / 2);
      }
    }
    // Fit takes the left reserve (margin and ingress table, left of the
    // backbone), the board, and the right margin, all in model units, so the
    // ingress table and the board keep their margins whichever side panels are
    // open. Load-balancer geometry stays out of the box, so showing the ingress
    // table does not move the board.
    const anchorX = chipBoxRef.current?.spineX ?? x1;
    return { x1: anchorX - leftReserveWidth(), x2: x2 + rightMarginWidth(), y1, y2 };
  }, []);

  // The account view's box in model units: every visible element that is not
  // parked, plus the board and ingress scene.
  const accountBox = useCallback((): { x1: number; x2: number; y1: number; y2: number } | null => {
    const cy = cyRef.current;
    if (!cy) return null;
    let x1 = Infinity;
    let y1 = Infinity;
    let x2 = -Infinity;
    let y2 = -Infinity;
    const shown = cy.nodes(":visible").filter((n) => !n.hasClass(INGRESS_OFF_CLASS) && !n.hasClass("card-tucked"));
    if (shown.nonempty()) {
      const b = shown.boundingBox({ includeLabels: true });
      x1 = b.x1;
      y1 = b.y1;
      x2 = b.x2;
      y2 = b.y2;
    }
    for (const item of sceneRef.current.all()) {
      x1 = Math.min(x1, item.x - item.w / 2);
      y1 = Math.min(y1, item.y - item.h / 2);
      x2 = Math.max(x2, item.x + item.w / 2);
      y2 = Math.max(y2, item.y + item.h / 2);
    }
    return Number.isFinite(x1) ? { x1, x2, y1, y2 } : null;
  }, []);

  // What the scroll bars and the wheel measure: the fit box of the view.
  contentBoxRef.current = () => (boardModeRef.current ? overviewBox() : accountBox());

  // The overview's fitted viewport: the fit box across the canvas width.
  const overviewViewport = useCallback((): { zoom: number; pan: { x: number; y: number } } | null => {
    const cy = cyRef.current;
    const box = overviewBox();
    if (!cy || !box) return null;
    const usableH = Math.max(1, cy.height() - 2 * FIT_PAD);
    const h = box.y2 - box.y1;
    const zoom = Math.min(cy.width() / Math.max(box.x2 - box.x1, 1), usableH / Math.max(h, 1));
    const spare = usableH - h * zoom;
    // With a card open the top stays where the closed board has it.
    const pinned = coreRef.current.primary !== null && !isolateRef.current;
    const above = pinned ? Math.min(spare + OPEN_FIT_SPARE, sceneRef.current.closedTop) : spare / 2;
    return { zoom, pan: { x: -box.x1 * zoom, y: FIT_PAD + above - box.y1 * zoom } };
  }, [overviewBox]);

  // True when the fit box, drawn at this viewport, passes the canvas.
  const overviewOverflows = useCallback(
    (zoom: number, pan: { x: number; y: number }): boolean => {
      const cy = cyRef.current;
      const box = overviewBox();
      if (!cy || !box) return false;
      const bottom = FIT_PAD - (coreRef.current.primary !== null && !isolateRef.current ? OPEN_FIT_SPARE : 0);
      return (
        box.x1 * zoom + pan.x < -1 ||
        box.x2 * zoom + pan.x > cy.width() + 1 ||
        box.y1 * zoom + pan.y < FIT_PAD - 1 ||
        box.y2 * zoom + pan.y > cy.height() - bottom + 1
      );
    },
    [overviewBox],
  );

  // The fit prompt follows the view: it shows whenever what is drawn passes
  // the canvas, however that happened (an opened card, a manual zoom or pan,
  // a layout). It is checked once the view has been still for a moment, so a
  // drag or a wheel zoom does no work per frame.
  const overflowTimerRef = useRef<number | undefined>(undefined);
  const checkOverflow = useCallback(() => {
    const cy = cyRef.current;
    if (!cy || cy.destroyed()) return;
    // In a tween the rows are away from the board: measured again once it lands.
    if (layerRef.current?.tweening()) {
      overflowCheckRef.current();
      return;
    }
    // The same moment the content may have changed: scroll bars measure again.
    scrollRef.current?.invalidate();
    if (boardModeRef.current) {
      setFitPrompt(overviewOverflows(cy.zoom(), cy.pan()));
      return;
    }
    const box = accountBox();
    if (!box) {
      setFitPrompt(false);
      return;
    }
    const zoom = cy.zoom();
    const pan = cy.pan();
    setFitPrompt(
      box.x1 * zoom + pan.x < -1 ||
        box.y1 * zoom + pan.y < -1 ||
        box.x2 * zoom + pan.x > cy.width() + 1 ||
        box.y2 * zoom + pan.y > cy.height() + 1,
    );
  }, [overviewOverflows, accountBox]);
  const scheduleOverflowCheck = useCallback(
    (delay = 120) => {
      window.clearTimeout(overflowTimerRef.current);
      overflowTimerRef.current = window.setTimeout(checkOverflow, delay);
    },
    [checkOverflow],
  );
  const overflowCheckRef = useRef(scheduleOverflowCheck);
  overflowCheckRef.current = scheduleOverflowCheck;
  useEffect(() => () => window.clearTimeout(overflowTimerRef.current), []);

  const fitVisible = useCallback(() => {
    const cy = cyRef.current;
    setFitPrompt(false);
    if (!cy) return;
    // Focused stack keeps an even margin. The overview reserves the left side
    // and fits every visible object into the remaining width. This runs on load,
    // refresh, Fit, and container resize. Pan and zoom do not call it again.
    if (!boardModeRef.current) {
      // The account view's grid frame covers the whole canvas.
      const frame = sceneRef.current.accountFrame;
      if (frame) {
        const zoom = cy.width() / Math.max(frame.x2 - frame.x1, 1);
        cy.viewport({ zoom, pan: { x: -frame.x1 * zoom, y: -frame.y1 * zoom } });
        return;
      }
      const box = accountBox();
      if (!box) return;
      const w = Math.max(1, cy.width() - 2 * FIT_PAD);
      const h = Math.max(1, cy.height() - 2 * FIT_PAD);
      const zoom = Math.min(w / Math.max(box.x2 - box.x1, 1), h / Math.max(box.y2 - box.y1, 1));
      cy.viewport({
        zoom,
        pan: {
          x: FIT_PAD + (w - (box.x2 - box.x1) * zoom) / 2 - box.x1 * zoom,
          y: FIT_PAD + (h - (box.y2 - box.y1) * zoom) / 2 - box.y1 * zoom,
        },
      });
      return;
    }
    const view = overviewViewport();
    if (view) cy.viewport(view);
  }, [overviewViewport, accountBox]);

  // One account or region card. Pass null to clear. A rebuilt node id is not
  // the previous id, so a missing previous node is simply skipped.
  const paintCardId = useCallback((nextId: string | null) => {
    const scene = sceneRef.current;
    const prev = cardHotIdRef.current;
    if (nextId === prev && (!nextId || scene.nodes(".card-hot").some((n) => n.id() === nextId))) return;
    cardHotIdRef.current = nextId;
    for (const n of scene.nodes(".card-hot")) if (n.id() !== nextId) n.removeClass("card-hot");
    if (nextId) scene.all().find((n) => n.id() === nextId)?.addClass("card-hot");
  }, []);

  const pinnedCard = useCallback((): SceneItem | null => {
    const key = cardPinKeyRef.current;
    if (!key || !boardModeRef.current) return null;
    return sceneRef.current.nodes(".cgw-account, .cgw-region").find((n) => n.data("cardKey") === key) ?? null;
  }, []);

  const restoreCardPin = useCallback(() => {
    const node = pinnedCard();
    paintCardId(node ? node.id() : null);
  }, [paintCardId, pinnedCard]);

  // Hover paint only. The clicked card comes back.
  const clearCardHot = useCallback(() => {
    cardHotIdRef.current = null;
    for (const n of sceneRef.current.nodes(".card-hot")) n.removeClass("card-hot");
    restoreCardPin();
  }, [restoreCardPin]);

  const getSnapshot = useCallback((): SnapBase => {
    const cy = cyRef.current;
    if (!cy) return { nodes: [], links: [] };
    snapBaseRef.current ??= buildSnapBase(cy);
    return overviewSnapshot(snapBaseRef.current, sceneRef.current, sharedFilterRef.current, isolateRef.current?.rows ?? null);
  }, []);

  // Overview lighting is read from litRules.ts. Null: that switch is off and
  // nothing lights.
  const litFor = useCallback(
    (
      level: LitLevel,
      tier: TierId,
      event: LitEvent,
      starts: readonly string[],
      scope: LitScope | null,
      state: CardState = "open",
    ): LitResult | null => {
      if (!cardSwitch(level, tier, state)[event]) return null;
      const snap = getSnapshot();
      const revealedTier = lbHoverRef.current?.tier ?? lbTierRef.current ?? "shared";
      const result = litWalk(starts, routeRule(level, tier, event, state), snap.nodes, snap.links, scope, { revealedTier });
      if (protectSwitch(level, tier, event, state)) result.protectSources = new Set(starts);
      return result;
    },
    [getSnapshot],
  );

  // One object's lit. An object with no tier lights itself.
  const objectLit = useCallback(
    (n: NodeSingular, event: LitEvent): (LitResult & { tier: TierId | null }) | null => {
      const region = regionOf(n);
      const tier = tierOfRow(String(n.data("nodeLabel") ?? ""), String(n.data("tgwMode") ?? ""), region || undefined);
      if (!tier) {
        return { ids: new Set([n.id()]), sources: new Set([n.id()]), ingressCards: false, protectSources: null, tier: null };
      }
      // An ingress object with no region (CloudFront, a global web ACL, Shield)
      // reaches the regions the ingress table shows.
      const revealed = lbHoverRef.current?.regions ?? lbRegionsRef.current;
      const regions = region ? new Set([region]) : INGRESS_TIERS.includes(tier) ? new Set(revealed) : new Set<string>();
      const scope = { accountId: accountIdOf(n), regions };
      const result = litFor("object", tier, event, [n.id()], scope);
      return result ? { ...result, tier } : null;
    },
    [litFor],
  );

  // A region or account card's lit: its rows are the starts. A global region
  // covers every region of its account.
  const cardLit = useCallback(
    (card: SceneItem, level: "account" | "region", event: LitEvent, state: CardState = "open"): LitResult | null => {
      const cy = cyRef.current;
      const tier = TIER_BY_TITLE[String(card.data("tierName") ?? "")];
      if (!cy || !tier) return null;
      const accountId = String(card.data("accountId") ?? "");
      const regionName = String(card.data("regionName") ?? "");
      const regions =
        level === "account"
          ? new Set((card.data("regionNames") as string[] | undefined) ?? [])
          : card.data("globalRegion") === true
            ? collectAccountBoardRegions(cy, accountId)
            : new Set(regionName ? [regionName] : []);
      const members = (card.data("members") as string[] | undefined) ?? [];
      const result = litFor(level, tier, event, members, { accountId, regions }, state);
      // A card lit as itself: its own route id lights it and the route.
      if (result && routeRule(level, tier, event, state).fromCard) {
        const key = String(card.data("cardKey") ?? "");
        result.ids.add(level === "region" ? ingressRegionRouteId(key) : ingressCardRouteId(key));
      }
      return result;
    },
    [litFor],
  );

  const cardTier = (card: SceneItem): TierId | null => TIER_BY_TITLE[String(card.data("tierName") ?? "")] ?? null;

  // `keepLeft` drops the colour but keeps a hover reveal of the ingress
  // table, so the pointer can travel to it without the table moving.
  const clearChipHover = useCallback((keepLeft = false) => {
    const cy = cyRef.current;
    overviewHoverKindRef.current = null;
    cardHoverKeyRef.current = null;
    if (!keepLeft) releaseHoverLeftRef.current();
    if (!cy || !chipHoverRef.current) return;
    chipHoverRef.current = false;
    const ids = traySelectRef.current;
    cy.batch(() => {
      const rows = sceneRef.current.graphRows(cy).all;
      rows.filter(".chip-dim").removeClass("chip-dim");
      rows.filter(".tray-card.hovered").removeClass(`hovered ${LIT_PATH_CLASS} ${HOVER_SELF_CLASS}`);
      rows.filter(".tray-quiet").removeClass("tray-quiet");
      if (ids && boardModeRef.current) {
        ids.forEach((id) => {
          const n = cy.getElementById(id);
          if (n.nonempty()) n.addClass("highlighted");
        });
        paintOverviewRoutes(sceneRef.current, ids, relationSelectRef.current, protectSelectRef.current);
      } else {
        clearRoutes(sceneRef.current);
      }
    });
  }, []);

  // Account view: one object's whole path (litRules `DetailViewRouteLitRule`).
  // The links are the relations the layout routes, the route lits it drew
  // (internet paths), and a subnet's share of its VPC's route-table traffic.
  const detailLit = useCallback((node: NodeSingular, event: LitEvent): DetailLit | null => {
    const cy = cyRef.current;
    if (!cy || boardModeRef.current) return null;
    let g = detailGraphRef.current;
    if (!g) {
      g = buildDetailLitGraph(cy, sceneRef.current);
      detailGraphRef.current = g;
    }
    return detailLitOf(sceneRef.current, g, node, event);
  }, []);

  // The AccountRegionBoxes of every lit core object.
  const detailGroups = useCallback((ids: Iterable<string>): Set<string> => {
    const groups = new Set<string>();
    for (const id of ids) {
      const key = sceneRef.current.rowGroup.get(id);
      if (key) groups.add(key);
    }
    return groups;
  }, []);

  const syncIngressIdle = useCallback(() => {
    const cy = cyRef.current;
    if (!cy) return;
    const column = cy.nodes(`.${DETAIL_INGRESS_CLASS}`);
    if (column.empty()) return;
    const id = hoverVpcRef.current ?? selectVpcRef.current;
    const vpc = id ? cy.getElementById(id) : null;
    const region = vpc && vpc.nonempty() ? (vpc.data("node") as GraphNode | null)?.properties?.["region"] : undefined;
    const groups = column.map((n) => n.data("ingressGroup") as DetailIngressGroup).filter((g) => !!g);
    const on = ingressEnabledFor(
      vpc && vpc.nonempty() ? { kind: "Vpc", id: vpc.id(), region: typeof region === "string" ? region : undefined } : null,
      groups,
    );
    cy.batch(() => column.forEach((n) => void n.toggleClass(INGRESS_IDLE_CLASS, !on.has(n.id()))));
  }, []);

  const clearDetailHover = useCallback(() => {
    if (hoverVpcRef.current !== null) {
      hoverVpcRef.current = null;
      syncIngressIdle();
    }
    const scene = sceneRef.current;
    scene.setGroupFocus("hover", null);
    scene.setRouteFocus("hover", null);
    scene.setObjectsLit("hover", null);
    const lit = detailHoverRef.current;
    if (lit.length === 0) return;
    detailHoverRef.current = [];
    cyRef.current?.batch(() => {
      for (const n of lit) if (!n.removed()) n.removeClass(`hovered acct-path-hot ${LIT_PEER_CLASS}`);
    });
  }, [syncIngressIdle]);

  // Wipe every trace of hover -- board focus, the readability boost -- across
  // the whole graph. Used before a selection or relayout takes over the canvas. It
  // sweeps ALL nodes rather than those still classed `hovered`, because a node can
  // lose the class while keeping the inline styles, and those styles override the
  // fade classes (that is what left random TGWs bold and fully lit).
  const resetHoverNow = useCallback(() => {
    const cy = cyRef.current;
    if (!cy) return;
    clearDetailHover();
    clearChipHover();
    clearCardHot();
    sceneRef.current.setGroupFocus("hover", null);
    sceneRef.current.setRouteFocus("hover", null);
    sceneRef.current.graphRows(cy).all.filter(".hovered").removeClass(`hovered ${LIT_PATH_CLASS} ${HOVER_SELF_CLASS}`);
    for (const n of inlineStyledRef.current) n.removeClass("hovered");
    for (const n of inlineStyledRef.current) if (!n.removed()) n.removeStyle(HOVER_STYLE_PROPS);
    inlineStyledRef.current.clear();
  }, [clearChipHover, clearCardHot, clearDetailHover]);

  // Group walks are recomputed from the current graph: a left-side reveal
  // adds objects to a group without opening anything.
  const paintCore = useCallback(() => {
    const cy = cyRef.current;
    if (!cy) return;
    // Opening a card lights nothing. The walk is kept current for the cards
    // it opened, which is where hover is allowed.
    const primary = coreRef.current.primary;
    if (!boardModeRef.current || !primary) return;
    const snap = getSnapshot();
    coreRef.current = { primary: { ...primary, ids: coreCardWalk(primary.root, snap.nodes, snap.links).ids } };
  }, [getSnapshot]);

  const arrange = useCallback((holdWrap = false, fillPackage = false) => {
    const cy = cyRef.current;
    if (!cy) return;
    // The account view's walk reads the route lits this pass rebuilds.
    detailGraphRef.current = null;
    // Decoration nodes are rebuilt. The hover id dies with them. A click is
    // a cardKey, so the colour can be put back on the new node. Leaving the
    // overview drops the click: those cards are gone.
    cardHotIdRef.current = null;
    if (!boardModeRef.current) cardPinKeyRef.current = null;
    // A card tween still running ends at its final state before a rebuild.
    layerRef.current?.finish();
    // So does a glide: left running, it would carry the nodes back off the wires.
    cy.nodes(":animated").stop(true);
    sceneRef.current.setOpenPrimary(coreRef.current.primary?.root ?? null);
    arrangeAws(
      cy,
      chipBoxRef,
      holdWrap,
      openCards(coreRef.current),
      sceneRef.current,
      focusAccountRef.current,
      isolateRef.current !== null,
      fillPackage,
    );
    setCardOpen(boardModeRef.current && coreRef.current.primary !== null);
    restoreCardPin();
    paintCore();
  }, [restoreCardPin, paintCore]);

  const hideLoadBalancers = useCallback(() => {
    const cy = cyRef.current;
    lbAccountRef.current = null;
    lbRegionsRef.current = null;
    lbTierRef.current = null;
    lbHoverRef.current = null;
    overviewHoverKindRef.current = null;
    cardHoverKeyRef.current = null;
    // The account view's ingress table is part of its page, not a reveal.
    if (!cy || !boardModeRef.current) return;
    hideLeftSide(cy, sceneRef.current);
    // The left side keeps its empty tier titles.
    redrawLeftRef.current();
  }, []);

  // The left side belongs to the primary card: its account and regions when it
  // is a transit-gateway card, nothing otherwise. Extra cards never move it.
  const setPrimaryIngress = useCallback(() => {
    const primary = coreRef.current.primary;
    const card = primary
      ? sceneRef.current.nodes(".core-card").find((n) => n.data("cardKey") === primary.root)
      : undefined;
    const tier = String(card?.data("tgwTier") ?? "");
    lbHoverRef.current = null;
    if (!card || !tier) {
      lbAccountRef.current = null;
      lbRegionsRef.current = null;
      lbTierRef.current = null;
      return;
    }
    lbAccountRef.current = String(card.data("accountId") ?? "");
    lbRegionsRef.current = new Set((card.data("regionNames") as string[] | undefined) ?? []);
    lbTierRef.current = tier === "shared" ? "shared" : "master";
  }, []);

  // Places the revealed account's load-balancer tier on the reserved left side. The board itself is
  // left where arrange and fit put it. A hover scope wins until the pointer leaves.
  // `keepCardHot` leaves the card colour the hover just painted.
  const syncLoadBalancers = useCallback((keepCardHot = false) => {
    const cy = cyRef.current;
    if (!cy) return;
    const hover = lbHoverRef.current;
    const accountId = hover?.accountId ?? lbAccountRef.current;
    const regions = hover?.regions ?? lbRegionsRef.current;
    if (!boardModeRef.current) {
      lbAccountRef.current = null;
      lbRegionsRef.current = null;
      lbTierRef.current = null;
      lbHoverRef.current = null;
      // The account view draws its own ingress table in arrange().
      if (!keepCardHot) restoreCardPin();
      paintCore();
      return;
    }
    // With nothing revealed the left side still shows its tier titles over
    // empty slots: placeLoadBalancerCard draws them for an empty account.
    const frame = chipBoxRef.current;
    if (frame?.spineX == null || frame.boardTop == null) {
      hideLeftSide(cy, sceneRef.current);
      return;
    }
    placeLoadBalancerCard(cy, accountId ?? "", {
      spineX: frame.spineX,
      spineY1: frame.spineY1,
      spineY2: frame.spineY2,
      boardTop: frame.boardTop,
    }, regions ?? new Set<string>(), sceneRef.current);
    if (!keepCardHot) restoreCardPin();
    paintCore();
    // The rebuild drops the lit state of the table's routes and cards. A held
    // click is painted again here; a hover repaints itself after its reveal.
    const held = traySelectRef.current;
    if (chipHoverRef.current) repaintHoverRef.current();
    else if (held) paintOverviewRoutes(sceneRef.current, held, relationSelectRef.current, protectSelectRef.current);
  }, [restoreCardPin, paintCore]);

  redrawLeftRef.current = () => syncLoadBalancers(true);

  releaseHoverLeftRef.current = () => {
    beforeGlobalRef.current = { active: false, prev: null };
    if (!lbHoverRef.current) return;
    lbHoverRef.current = null;
    syncLoadBalancers(true);
  };

  // arrange() rebuilds the overview wires, including the hidden relationship
  // segments. A click path has to be lit again or the stroke disappears.
  const relightTraySelection = useCallback(() => {
    const cy = cyRef.current;
    const ids = traySelectRef.current;
    if (!cy || !ids || !boardModeRef.current || chipHoverRef.current) return;
    cy.batch(() => {
      ids.forEach((id) => {
        const n = cy.getElementById(id);
        if (n.nonempty()) n.addClass("highlighted");
      });
      paintOverviewRoutes(sceneRef.current, ids, relationSelectRef.current, protectSelectRef.current);
    });
  }, []);

  const runLayout = useCallback(
    (animate = false) => {
      const cy = cyRef.current;
      if (!cy || cy.nodes(":visible").length === 0) return;
      // Nodes glide without moving the viewport, so wait for the glide too.
      overflowCheckRef.current(animate ? LAYOUT_ANIM_MS + 80 : 120);

      if (!animate) {
        arrange();
        fitVisible();
        syncLoadBalancers();
        relightTraySelection();
        return;
      }

      // Drop any hover styling, and lock hover out for the duration of the move so
      // the colour does not chase nodes that are still travelling.
      resetHoverNow();
      relayoutingRef.current = true;
      window.clearTimeout(relayoutTimerRef.current);
      relayoutTimerRef.current = window.setTimeout(() => {
        relayoutingRef.current = false;
        rehoverRef.current();
        // A check made while nodes were still travelling measured them mid-move.
        overflowCheckRef.current(0);
      }, LAYOUT_ANIM_MS + 60);

      // Only leaf nodes are positioned directly (compound parents follow their
      // children). Snapshot the start positions, compute the final layout, frame
      // the viewport to it, then rewind the nodes and glide them into place so the
      // eye can follow what moved (e.g. a newly selected TGW sliding up).
      // Board wiring is rebuilt by arrange() rather than animated, so it is kept
      // out of the snapshot (its nodes no longer exist after the rebuild).
      const movable = cy
        .nodes(":visible")
        .filter(
          (n) =>
            n.children(":visible").empty() &&
            !n.hasClass("chip-deco") &&
            !isIngressRow(n),
        );
      const start = new Map<string, { x: number; y: number }>();
      movable.forEach((n) => {
        start.set(n.id(), { ...n.position() });
      });

      arrange();
      fitVisible();
      syncLoadBalancers();
      relightTraySelection();

      const end = new Map<string, { x: number; y: number }>();
      movable.forEach((n) => {
        end.set(n.id(), { ...n.position() });
      });

      // Frame the viewport on the final layout first, so nodes animate within a
      // stable view instead of snapping at the end.
      fitVisible();

      movable.forEach((n) => {
        const s = start.get(n.id());
        if (s) n.position(s);
      });
      movable.forEach((n) => {
        const e = end.get(n.id());
        if (!e) return;
        n.stop();
        // A parked row (tucked or unrevealed) appears in place, never flies in.
        const s = start.get(n.id());
        if (s && s.x <= PARKED.x / 2) {
          n.position(e);
          return;
        }
        n.animate({ position: e }, { duration: LAYOUT_ANIM_MS, easing: "ease-in-out-cubic" });
      });
    },
    [arrange, fitVisible, resetHoverNow, relightTraySelection, syncLoadBalancers],
  );

  // Customer-gateway detail is already on the node. Opening it only grows that
  // row and shifts what is below it. No animation and no fit, so the view stays
  // put the way a console resource map does.
  const placeNow = useCallback(() => {
    const cy = cyRef.current;
    if (!cy || cy.nodes(":visible").length === 0) return;
    cy.batch(() => {
      arrange(true);
      syncLoadBalancers();
    });
  }, [arrange, syncLoadBalancers]);

  // A core card opened or closed. One slide: cards and regions on the board
  // layer grow and move, rows only change position, what is new fades in at
  // the end, and the layer moves the view with them. No fit when the first card opens: the view pans only to hold the
  // clicked card's line where it was on screen.
  // `fill` is Fit to Screen with a card open, or opening another card in its
  // place: the package's lines may be filled again.
  // `change` is isolate or the way back: it shows and hides rows, the board gets
  // a full pass, and the view ends at `view` or else at the fit.
  const placeCoreAnimated = useCallback(
    (focusKey: string | null, fill = false, change?: { apply: () => void; view?: { zoom: number; pan: { x: number; y: number } } }) => {
      const cy = cyRef.current;
      const layer = layerRef.current;
      const scene = sceneRef.current;
      if (!cy) return;
      if (fill || change) setFitPrompt(false);
      layer?.finish();
      const before = layer?.snapshot();
      const placesOf = () => scene.nodes(".core-card, .dx-card").map((n) => `${Math.round(n.x)},${Math.round(n.y)}`).join();
      const placesBefore = fill ? placesOf() : "";
      // Cards open before this change; with the cards open after it, these
      // are the ones that move. Every other card dips while they do.
      const movingCards = new Set<string>(
        scene.nodes(".core-card").filter((n) => n.data("open") === true).map((n) => String(n.data("cardKey"))),
      );
      type RowState = { x: number; y: number; tucked: boolean; look: RowLook };
      const rowsBefore = new Map<string, RowState>();
      sceneRef.current.graphRows(cy).all.filter(".tray-card").forEach((n) => {
        const tucked = n.hasClass("card-tucked");
        if (!tucked && !n.visible()) return;
        rowsBefore.set(n.id(), { ...n.position(), tucked, look: rowLook(n, paletteRef.current) });
      });
      // The focused card's top before the change: its card line, which the
      // view holds still.
      const cardBefore = focusKey ? scene.nodes(".core-card").find((n) => n.data("cardKey") === focusKey) : undefined;
      const topBefore = cardBefore ? cardBefore.y - cardBefore.h / 2 : undefined;
      const animate = !!layer && !!before && !prefersReducedMotion();
      // Rows the layer draws as ghosts. The real ones wait off-canvas until
      // the end, so Cytoscape has nothing to draw while the board moves.
      const ghosts: Ghost[] = [];
      const restore: { n: NodeSingular; to: { x: number; y: number }; untuck: boolean }[] = [];
      // Parked only once the view is measured: a parked row would count as part
      // of the board, and the fit would shrink it to nothing.
      const park: (() => void)[] = [];
      change?.apply();
      cy.batch(() => {
        arrange(!change, fill);
        syncLoadBalancers();
        relightTraySelection();
        if (!animate) return;
        sceneRef.current.graphRows(cy).all.filter(".tray-card").forEach((n) => {
          const from = rowsBefore.get(n.id());
          // A region port is never seen, and a Shield is not drawn as a row.
          if (n.is(".VpcPort, .ShieldTier")) return;
          const tucked = n.hasClass("card-tucked");
          const to = { ...n.position() };
          const size = { w: cgwBoxWidth(n), h: cgwBoxHeight(n) };
          const shown = !change || n.visible();
          if (!from) {
            // Isolate had hidden it.
            if (!change || !shown || tucked || to.x <= PARKED.x / 2) return;
            ghosts.push({ kind: "in", from: to, to, ...size, look: rowLook(n, paletteRef.current) });
            restore.push({ n, to, untuck: false });
            park.push(() => n.position(PARKED));
            return;
          }
          if (!shown) {
            if (!from.tucked && from.x > PARKED.x / 2) ghosts.push({ kind: "out", from, to: from, ...size, look: from.look });
            return;
          }
          if (from.tucked && !tucked) {
            ghosts.push({ kind: "in", from: to, to, ...size, look: rowLook(n, paletteRef.current) });
            restore.push({ n, to, untuck: true });
            park.push(() => n.addClass("card-tucked").position(PARKED));
          } else if (!from.tucked && (tucked || (n.hasClass(INGRESS_OFF_CLASS) && from.x > PARKED.x / 2))) {
            ghosts.push({ kind: "out", from, to: from, ...size, look: from.look });
          } else if (!tucked && (Math.abs(from.x - to.x) > 0.5 || Math.abs(from.y - to.y) > 0.5)) {
            const look = rowLook(n, paletteRef.current);
            ghosts.push({ kind: "move", from, to, ...size, look: { ...look, label: "" }, textOf: n.id() });
            restore.push({ n, to, untuck: false });
            park.push(() => n.position(PARKED));
          }
        });
      });

      // Nothing changed place: only the zoom, at once.
      if (fill && !focusKey && placesOf() === placesBefore) {
        fitVisible();
        return;
      }

      // Where the view ends up. With every card closed it is the plain fit.
      // Opening a card keeps the zoom and holds the clicked card's line at its
      // place on screen: lines above and below move, and whatever passes the
      // canvas is left to the fit prompt.
      const zoomFrom = cy.zoom();
      // A copy: Cytoscape writes a new pan into the object it hands out.
      const panFrom = { ...cy.pan() };
      let zoomTo = zoomFrom;
      let panTo = { ...panFrom };
      if (fill || change || !coreRef.current.primary) {
        const view = change?.view ?? overviewViewport();
        if (view) {
          zoomTo = view.zoom;
          panTo = view.pan;
        }
      } else if (focusKey && topBefore !== undefined) {
        const slot = scene.board.find((n) => n.data("animKey") === `slot|${focusKey}`);
        const card = scene.nodes(".core-card").find((n) => n.data("cardKey") === focusKey);
        const lineTop = slot ? slot.y - slot.h / 2 : card ? card.y - card.h / 2 : topBefore;
        panTo = { x: panFrom.x, y: panFrom.y - (lineTop - topBefore) * zoomFrom };
      }
      // A view that will pass the canvas offers a fit; the view itself never
      // refits. Set once the motion ends: a React render mid-tween costs frames.
      const overflows = overviewOverflows(zoomTo, panTo);
      const moves = zoomTo !== zoomFrom || panTo.x !== panFrom.x || panTo.y !== panFrom.y;
      if (!animate || !layer || !before) {
        setFitPrompt(overflows);
        if (moves) cy.viewport({ zoom: zoomTo, pan: panTo });
        return;
      }

      cy.batch(() => {
        park.forEach((go) => go());
        // One render, at the end view: the layer moves the picture there.
        cy.viewport({ zoom: zoomTo, pan: panTo });
      });
      for (const key of openCards(coreRef.current)) movingCards.add(key);
      if (focusKey) movingCards.add(focusKey);
      relayoutingRef.current = true;
      hideHoverCard();
      layer.play(
        before,
        ghosts,
        false,
        movingCards,
        () => {},
        () => {
          cy.batch(() => {
            for (const r of restore) {
              r.n.position(r.to);
              if (r.untuck) r.n.removeClass("card-tucked");
            }
          });
          relayoutingRef.current = false;
          setFitPrompt(overflows);
          // The scroll bars last measured the board on its way.
          overflowCheckRef.current(0);
          rehoverRef.current();
        },
        [],
        SLIDE_MS,
        // No blur: blurring the board and snapping it sharp read as a refresh.
        false,
        { from: { zoom: zoomFrom, pan: panFrom }, to: { zoom: zoomTo, pan: panTo } },
      );
    },
    [arrange, fitVisible, syncLoadBalancers, relightTraySelection, overviewViewport, overviewOverflows, hideHoverCard],
  );

  // Fit to Screen. With a card open on the overview the package may be filled
  // again first. Anywhere else, and isolated, it only moves the view.
  const fitToScreen = useCallback(() => {
    layerRef.current?.finish();
    if (boardModeRef.current && coreRef.current.primary && !isolateRef.current) {
      placeCoreAnimated(null, true);
    } else fitVisible();
  }, [fitVisible, placeCoreAnimated]);

  // Adds the opened transit gateway's VPCs, subnets and route tables, and
  // removes them again when no transit gateway is open. Only one is ever open.
  // An account with no transit gateway loads all its VPCs with its account view.
  const syncFocusElements = useCallback(() => {
    const cy = cyRef.current;
    if (!cy) return;
    const open = cy.nodes(".TransitGateway").filter((t) => t.data("collapsed") !== true);
    const account = focusAccountRef.current;
    const vpcOnly = account !== null && vpcOnlyAccount(cy, account);
    const key = open.nonempty() ? `tgw|${open.first().id()}` : vpcOnly ? `account|${account}` : null;
    const loaded = focusLoadRef.current;
    if (loaded?.tgw === key) return;
    if (loaded) {
      loaded.added.remove();
      focusLoadRef.current = null;
    }
    if (!key) return;
    const onCanvas = new Set<string>();
    cy.elements().forEach((e) => {
      onCanvas.add(e.id());
    });
    const subset = open.nonempty()
      ? focusSubset(detailIndexRef.current, onCanvas, open.first().id())
      : accountSubset(detailIndexRef.current, onCanvas, account!);
    const defs = subset.filter((d) => !onCanvas.has(String((d.data as { id: string }).id)));
    focusLoadRef.current = { tgw: key, added: cy.add(defs) };
  }, []);

  // Compute display of every node from the collapse state. The view is
  // TGW-centric: nothing under a transit gateway is shown until it is expanded.
  //  - a VPC (and everything under it: AZs, subnets, IGW, NAT) shows only while
  //    one of the TGWs it is attached to is expanded, so a region never displays
  //    another account's VPCs;
  //  - a Region shows only when it contains at least one visible VPC.
  const applyVisibility = useCallback(() => {
    const cy = cyRef.current;
    if (!cy) return;
    syncFocusElements();
    detailGraphRef.current = null;
    revealRef.current?.removeStyle("display");
    revealRef.current = null;

    const isExpandedTgw = (id: string) => {
      const n = cy.getElementById(id);
      return n.nonempty() && n.hasClass("TransitGateway") && n.data("collapsed") !== true;
    };

    const visibleRegions = new Set<string>();
    // An internet gateway sits outside its VPC's box but comes and goes with
    // the VPC's contents.
    const igwsOf = new Map<string, NodeCollection>();
    cy.nodes(".InternetGateway").forEach((igw) => {
      const vpcId = igw.data("igwVpc") as string | undefined;
      if (!vpcId || vpcId === igw.data("parent")) return;
      igwsOf.set(vpcId, (igwsOf.get(vpcId) ?? cy.collection()).union(igw) as NodeCollection);
    });
    // An account with no transit gateway shows its VPCs as soon as its
    // account view opens.
    const viewAccount = focusAccountRef.current;
    const vpcOnly = viewAccount !== null && vpcOnlyAccount(cy, viewAccount);
    cy.nodes(".Vpc").forEach((vpc) => {
      if (vpc.data("peerVpc")) return;
      const attached: string[] = vpc.data("attachedTgws") ?? [];
      const show = attached.some(isExpandedTgw) || (vpcOnly && vpc.data("accountId") === viewAccount);
      const descendants = vpc.descendants().union(igwsOf.get(vpc.id()) ?? cy.collection());
      if (!show) {
        vpc.style("display", "none");
        descendants.style("display", "none");
        return;
      }
      vpc.style("display", "element");
      descendants.style("display", vpc.data("collapsed") ? "none" : "element");
      const regionId: string | undefined = vpc.data("parent");
      if (regionId) visibleRegions.add(regionId);
    });

    cy.nodes(".Region").forEach((region) => {
      region.style("display", visibleRegions.has(region.id()) ? "element" : "none");
    });
    // Another account's peer VPC: a lone tile while a VPC it peers with shows,
    // on the account view only.
    cy.nodes(".peer-vpc").forEach((peer) => {
      const of: string[] = peer.data("peerOf") ?? [];
      const show = focusAccountRef.current !== null && of.some((id) => cy.getElementById(id).style("display") !== "none");
      peer.style("display", show ? "element" : "none");
    });

    // Route tables show only while their own owning TGW is expanded. The other
    // accounts' copies of a shared table are NOT revealed (not even faded).
    const rtVisible = new Set<string>();
    cy.nodes(".TgwRouteTable").forEach((rt) => {
      const tgwId: string | undefined = rt.data("ownerTgw");
      const tgw = tgwId ? cy.getElementById(tgwId) : null;
      if (tgw && tgw.nonempty() && !tgw.data("collapsed")) rtVisible.add(rt.id());
    });
    // A route table is an object of the detailed view's routing tier.
    cy.nodes(".TgwRouteTable").forEach((rt) => {
      rt.style("display", rtVisible.has(rt.id()) ? "element" : "none");
      if (!rt.hasClass("acct-obj")) rt.addClass("acct-obj");
    });

    // The overview shows every transit gateway as a tray row. The account view
    // shows the account's own transit gateways, the master copy behind each
    // shared one, and only the gateways those front (board links, boardKin):
    // an unrelated VGW/CGW is hidden outright, never shown faded.
    const tgws = cy.nodes(".TransitGateway");
    const account = focusAccountRef.current;
    const inAccount = account !== null;
    let accountTgws = cy.collection() as NodeCollection;
    let racked = cy.collection() as NodeCollection;
    if (inAccount) {
      const own = tgws.filter((t) => accountIdOf(t) === account) as NodeCollection;
      accountTgws = own;
      own.forEach((t) => {
        const kin = boardKin(cy, t as NodeSingular);
        racked = racked.union(kin.racked) as NodeCollection;
        if (kin.master) accountTgws = accountTgws.union(kin.master) as NodeCollection;
      });
      // With no transit gateway, the gateways come from the region ports.
      if (vpcOnly) {
        cy.nodes(".VpcPort").forEach((port) => {
          if (accountIdOf(port) === account) racked = racked.union(boardKin(cy, port as NodeSingular).racked) as NodeCollection;
        });
      }
    }
    // The DX table shows what the page's gateways reach, and the account's own.
    if (inAccount) {
      const ends = new Set(accountTgws.union(racked).map((n) => n.id()));
      const own = cy.nodes(DX_ROW_SEL).filter((n) => accountIdOf(n) === account);
      const shown = dxOfPage(ends, own.map((n) => n.id()), dxLinks(cy));
      racked = racked.union(cy.nodes(DX_ROW_SEL).filter((n) => shown.has(n.id()))) as NodeCollection;
    }
    boardModeRef.current = !inAccount;
    setOverview(!inAccount);
    overflowCheckRef.current();
    // The custom filter narrows the overview's shared and VPCs-only tiers only. The nodes stay
    // in the graph, so opening a filtered account and its board links still work.
    const sharedFilter = inAccount ? null : sharedFilterRef.current;
    tgws.forEach((t) => {
      const filtered = !!sharedFilter && isSharedTgw(t) && !sharedFilter.has(accountIdOf(t));
      const show = inAccount ? accountTgws.contains(t) : !filtered;
      t.style("display", show ? "element" : "none");
    });

    // Switching a row between tray and account view rendering must start from
    // a clean slate: a leftover hover style would survive the class change.
    for (const n of inlineStyledRef.current) if (!n.removed()) n.removeStyle(HOVER_STYLE_PROPS);
    inlineStyledRef.current.clear();
    // TGW-to-TGW peering is a relation route on the overview, never a direct
    // line. The account view has no lit routes yet, so it stays hidden there.
    cy.edges(".PEERS_WITH").addClass("chip-link");

    // Each gateway type is a tier in both views: a tray row on the overview,
    // an account view object (icon row) otherwise.
    const trayNodes = cy.nodes(`.CustomerGateway, .VpnGateway, ${DX_ROW_SEL}`);
    const rows = tgws.union(trayNodes);
    rows.toggleClass("tray-card", !inAccount);
    rows.toggleClass("acct-obj", inAccount);
    // The VPC tier's objects take the core-table hover and lit colours.
    cy.nodes(".Vpc, .Subnet, .NatGateway, .InternetGateway").toggleClass(ACCT_LEAF_CLASS, inAccount);
    // No ingress column for an open transit gateway with no VPC under it. An
    // account with no transit gateway has the column while its VPCs show.
    syncDetailIngress(
      cy,
      inAccount ? account : null,
      (vpcOnly || accountTgws.some((t) => t.data("collapsed") !== true)) &&
        cy.nodes(".Vpc").some((v) => v.style("display") !== "none"),
      focusVpcRef.current,
    );
    syncIngressIdle();

    // A VPN connection is wiring rather than an object: it is never drawn as a node
    // of its own. The customer gateway at its far end is the object worth showing,
    // and the board link between the two is what carries the association.
    cy.nodes(".VpnConnection").style("display", "none");

    // The account view has no ingress table, so the overview's revealed
    // account is dropped. Back on the overview, no group rectangle is left.
    if (inAccount) {
      lbAccountRef.current = null;
      lbRegionsRef.current = null;
      lbTierRef.current = null;
      lbHoverRef.current = null;
    } else {
      sceneRef.current.setGroupFocus("hover", null);
      sceneRef.current.setGroupFocus("select", null);
      sceneRef.current.setRouteFocus("hover", null);
      sceneRef.current.setRouteFocus("select", null);
      sceneRef.current.setObjectsLit("hover", null);
      sceneRef.current.setObjectsLit("select", null);
      detailHeldRef.current = false;
    }
    // Back on the overview, the open primary card owns the left side again.
    if (!inAccount && coreRef.current.primary && !lbAccountRef.current) setPrimaryIngress();
    // On the overview every left-side row is displayed, and the ones not
    // revealed are `lr-off` (transparent, 1px): a reveal is then a class
    // toggle, never a `display` change, which re-sorts the whole graph.
    // syncLoadBalancers decides which rows are revealed. The account view
    // shows no ingress row.
    cy.nodes(INGRESS_ROW_SEL).forEach((n) => {
      if (!n.hasClass(LEFT_RESERVE_CLASS) && !n.hasClass(INGRESS_OFF_CLASS)) {
        n.addClass(INGRESS_OFF_CLASS).position(PARKED);
      }
      const want = inAccount ? "none" : "element";
      if (n.style("display") !== want) n.style("display", want);
      if (!n.hasClass("tray-card")) n.removeClass("acct-obj").addClass("tray-card");
    });

    trayNodes.forEach((m) => {
      m.style("display", !inAccount || racked.contains(m) ? "element" : "none");
    });
    // A VPCs-only region port is overview board material only, and the
    // custom filter narrows its tier the way it narrows the shared tier.
    cy.nodes(".VpcPort").forEach((m) => {
      const filtered = !!sharedFilter && !sharedFilter.has(accountIdOf(m));
      const want = inAccount || filtered ? "none" : "element";
      if (m.style("display") !== want) m.style("display", want);
    });

    // Isolate leaves only the open card's group on the overview board.
    const keep = inAccount ? null : isolateRef.current?.rows;
    if (keep) {
      cy.nodes(`.TransitGateway, .VpcPort, .CustomerGateway, .VpnGateway, ${DX_ROW_SEL}`).forEach((n) => {
        if (!keep.has(n.id()) && n.style("display") !== "none") n.style("display", "none");
      });
    }

    // Last word on visibility: nothing the layouts cannot place is left on the canvas.
    // A node is meant to be either in a container or one of the top-level kinds above;
    // anything parentless outside that list is an orphan of partial collection (see
    // TOP_LEVEL_SEL) and stays hidden in every view.
    cy.nodes().forEach((n) => {
      if (n.parent().empty() && !n.is(TOP_LEVEL_SEL)) n.style("display", "none");
    });
  }, []);

  // One expandable object open at a time per type (accordion): expanding a VPC
  // collapses all other VPCs, expanding a TGW collapses all other TGWs.
  const flipCollapse = useCallback(
    (node: NodeSingular) => {
      const cy = cyRef.current;
      if (!cy) return;
      const willExpand = node.data("collapsed") === true;
      node.data("collapsed", !willExpand);
      if (willExpand) {
        const sel = node.hasClass("TransitGateway") ? ".TransitGateway" : ".Vpc";
        cy.nodes(sel).forEach((other) => {
          if (other.id() !== node.id()) other.data("collapsed", true);
        });
      }
      applyVisibility();
    },
    [applyVisibility],
  );

  const toggleCollapse = useCallback(
    (node: NodeSingular) => {
      flipCollapse(node);
      runLayout(true);
    },
    [flipCollapse, runLayout],
  );

  // Detailed view: a transit gateway or a VPC opened or closed, in the
  // overview's motion. Scene items tween by their keys; nodes that move,
  // appear or go are drawn by the layer as ghosts (a whole open VPC as one
  // unit) while the real ones wait off-canvas; the view eases to the new
  // frame. Nothing is rebuilt in front of the reader.
  const placeAccountAnimated = useCallback(
    (change: () => void) => {
      const cy = cyRef.current;
      const layer = layerRef.current;
      const scene = sceneRef.current;
      if (!cy) return;
      layer?.finish();
      const animate = !!layer && !prefersReducedMotion();
      const before = animate ? layer!.snapshot() : null;
      const shown = () =>
        cy.nodes(":visible").filter((n) => !n.hasClass("Region") && !n.hasClass("chip-deco") && !isIngressRow(n)).toArray() as NodeSingular[];
      // An open VPC moves as one unit; anything else on its own.
      const unitOf = (n: NodeSingular) => {
        const vpc = n.ancestors(".Vpc").last();
        return vpc.nonempty() ? vpc.id() : n.id();
      };
      const boxOf = (n: NodeSingular) => {
        // The drawn size: a collapsed VPC's tile is its icon plus its padding,
        // and `width()` leaves the padding out, so its ghost came out small.
        if (n.children(":visible").empty()) return { ...n.position(), ...paddedSize(n) };
        const b = n.boundingBox({ includeLabels: false });
        return { x: (b.x1 + b.x2) / 2, y: (b.y1 + b.y2) / 2, w: b.w, h: b.h };
      };
      type Was = { x: number; y: number; w: number; h: number; look: NodeLook; unit: string };
      const was = new Map<string, Was>();
      if (animate) for (const n of shown()) was.set(n.id(), { ...boxOf(n), look: nodeLook(n), unit: unitOf(n) });
      const zoomFrom = cy.zoom();
      const panFrom = { ...cy.pan() };
      resetHoverNow();
      hideHoverCard();
      // Never in a batch: inside one, Cytoscape has not sized the nodes the
      // change adds (a transit gateway's VPCs), so they measure 0 wide, count
      // as hidden, and the layout skips the whole VPC tier.
      change();
      arrange();
      overflowCheckRef.current(animate ? TWEEN_MS + 80 : 120);
      const frame = scene.accountFrame;
      const zoomTo = frame ? cy.width() / Math.max(frame.x2 - frame.x1, 1) : zoomFrom;
      const panTo = frame ? { x: -frame.x1 * zoomTo, y: -frame.y1 * zoomTo } : panFrom;
      if (!animate || !layer || !before) {
        cy.viewport({ zoom: zoomTo, pan: panTo });
        return;
      }

      const now = shown();
      const nowIds = new Set(now.map((n) => n.id()));
      const changed = new Set<string>();
      for (const n of now) {
        const w = was.get(n.id());
        const b = boxOf(n);
        const shape = n.children(":visible").nonempty() ? "box" : "icon";
        if (!w || w.look.shape !== shape || Math.abs(w.x - b.x) > 0.5 || Math.abs(w.y - b.y) > 0.5 || Math.abs(w.w - b.w) > 0.5) {
          changed.add(unitOf(n));
        }
      }
      for (const [id, w] of was) if (!nowIds.has(id)) changed.add(w.unit);
      const ghosts: Ghost[] = [];
      const focus: FocusBox[] = [];
      const restore: { n: NodeSingular; to: { x: number; y: number } }[] = [];
      const ghost = (kind: Ghost["kind"], from: { x: number; y: number }, b: { x: number; y: number; w: number; h: number }, look: NodeLook) =>
        ghosts.push({ kind, from: { x: from.x, y: from.y }, to: { x: b.x, y: b.y }, w: b.w, h: b.h, look: NO_ROW_LOOK, node: look });
      for (const n of now) {
        if (!changed.has(unitOf(n))) continue;
        const b = boxOf(n);
        const look = nodeLook(n);
        const w = was.get(n.id());
        if (w && w.look.shape === look.shape) {
          ghost("move", w, b, look);
        } else {
          ghost("in", b, b, look);
          if (w) ghost("out", w, w, w.look);
        }
        focus.push(b);
        if (w) focus.push(w);
        if (look.shape === "icon") restore.push({ n, to: { ...n.position() } });
      }
      for (const [id, w] of was) {
        if (nowIds.has(id)) continue;
        ghost("out", w, w, w.look);
        focus.push(w);
      }
      // Containers under what they hold.
      ghosts.sort((a, b) => Number(b.node?.shape === "box") - Number(a.node?.shape === "box"));
      cy.batch(() => {
        for (const r of restore) r.n.position(PARKED);
      });
      const moves = zoomTo !== zoomFrom || panTo.x !== panFrom.x || panTo.y !== panFrom.y;
      relayoutingRef.current = true;
      layer.play(
        before,
        ghosts,
        moves,
        new Set(),
        (eased) => {
          if (!moves) return;
          cy.viewport({
            zoom: lerp(zoomFrom, zoomTo, eased),
            pan: { x: lerp(panFrom.x, panTo.x, eased), y: lerp(panFrom.y, panTo.y, eased) },
          });
        },
        () => {
          cy.batch(() => {
            for (const r of restore) r.n.position(r.to);
          });
          relayoutingRef.current = false;
          rehoverRef.current();
          overflowCheckRef.current(0);
        },
        focus,
      );
    },
    [arrange, resetHoverNow, hideHoverCard],
  );

  // Keep the selected node's ancestors (its parent boxes) visible, dim the rest,
  // and reveal a subnet's routing edges plus any VPC-peering links for the node
  // (or its enclosing VPC, when a subnet is selected).
  // A click's ingress reveal rule (litRules.ts) applied to the left side's
  // scope. Returns whether the scope changed, so the caller syncs the table.
  const setRevealRefs = useCallback(
    (kind: IngressReveal, accountId: string, regions: ReadonlySet<string>, currentTier?: RevealedTier): boolean => {
      const cy = cyRef.current;
      if (kind === "keep" || !cy) return false;
      if (kind === "clear") {
        hideLoadBalancers();
        return false;
      }
      const tier = kind === "wholeAccount" ? (currentTier ?? lbHoverRef.current?.tier ?? lbTierRef.current ?? "shared") : kind;
      lbAccountRef.current = accountId;
      lbRegionsRef.current = new Set(kind === "wholeAccount" ? collectAccountBoardRegions(cy, accountId) : regions);
      lbTierRef.current = tier;
      return true;
    },
    [hideLoadBalancers],
  );

  const selectNode = useCallback(
    (node: NodeSingular, backing: GraphNode) => {
      const cy = cyRef.current;
      if (!cy) return;
      cy.remove(".temp-peer");
      stripClasses(cy, `faded highlighted dimmed tray-quiet acct-lit-edge ${LIT_SELF_CLASS} ${LIT_PEER_CLASS}`);
      clearRoutes(sceneRef.current);
      chipHoverRef.current = false;
      revealRef.current?.removeStyle("display");

      // A node's own reveal edges: subnet routing (ROUTES_TO) or, for a VPC, its
      // VPC peering links (drawn from the VPC container itself).
      let revealEdges = node.connectedEdges(".reveal");

      // For a subnet, mirror its enclosing VPC's TGW routing (egress/ingress route
      // tables) as edges that start/end at the subnet, so the dashed links emanate
      // from the subnet like the IGW/NAT routing links do. VPC peering is NOT
      // mirrored: a subnet's own route table already carries a ROUTES_TO edge to
      // each peer VPC it actually routes to (dest CIDR -> pcx), so it shows only
      // the peerings that subnet uses, not every peering the parent VPC has.
      // Detailed view: the VPC's traffic is lit along the wiring instead, on
      // through the container to this subnet's own leads.
      // Internet routes and every other direct relation are route lits (the
      // scene's route focus), not traffic.
      const subnetFlows = new Set<string>();
      if (node.hasClass("Subnet") && !boardModeRef.current) {
        // The subnet's own flows run straight to the table: no VPC hop.
        for (const id of detailFlowsOf(node)) subnetFlows.add(id);
      } else if (node.hasClass("Subnet")) {
        const vpc = node.ancestors(".Vpc").first();
        if (vpc.nonempty()) {
          const mirror = (peer: NodeSingular, source: string, target: string, cls: string) => {
            const added = cy.add({
              group: "edges",
              data: { id: `temp-peer::${cls}::${node.id()}::${peer.id()}`, source, target },
              classes: `${cls} reveal temp-peer`,
            });
            revealEdges = revealEdges.union(added);
          };
          const hasOwnEgress = node.connectedEdges(".EGRESS_TO").nonempty();
          if (!hasOwnEgress) {
            vpc.connectedEdges(".EGRESS_TO").forEach((e) => {
              const rt = e.target(); // VPC -> route table
              mirror(rt, node.id(), rt.id(), "EGRESS_TO");
            });
          }
          vpc.connectedEdges(".INGRESS_TO").forEach((e) => {
            const rt = e.source(); // route table -> VPC
            mirror(rt, rt.id(), node.id(), "INGRESS_TO");
          });
        }
      }

      // Detailed view: traffic between a route table and a VPC is lit along
      // the wiring, on that table's backbone lines, not as a direct line.
      const wired = (
        boardModeRef.current
          ? cy.collection()
          : revealEdges.filter(
              (e) =>
                (e.hasClass("EGRESS_TO") || e.hasClass("INGRESS_TO")) &&
                e.connectedNodes(".TgwRouteTable").nonempty() &&
                e.connectedNodes(".Vpc").nonempty(),
            )
      ) as EdgeCollection;
      for (const e of wired.toArray()) subnetFlows.add(e.id());
      sceneRef.current.setFlows(subnetFlows);
      // Detailed view: a relation the layout draws as a route lit along the
      // wiring is never a direct line too.
      const routed = boardModeRef.current
        ? new Set<string>()
        : new Set(sceneRef.current.nodes(`.${ROUTE_LIT_CLASS}`).map((i) => String(i.data("edgeId"))));
      const drawn = revealEdges.difference(wired).filter((e) => !routed.has(e.id()));
      drawn.style("display", "element");
      // Detailed view: a VPC peering, or a route to another VPC, is a plain lit
      // line, not moving traffic (a solid line ignores the dash animation).
      if (!boardModeRef.current) {
        drawn
          .edges()
          .filter((e) => e.hasClass("VPC_PEERS_WITH") || (e.hasClass("ROUTES_TO") && e.target().hasClass("Vpc")))
          .addClass("acct-lit-edge");
      }
      revealRef.current = drawn;
      startRevealFlow.current();
      const revealTargets = revealEdges.connectedNodes();

      const related = node
        .closedNeighborhood()
        .union(node.ancestors())
        .union(node.descendants())
        .union(revealEdges)
        .union(revealTargets)
        .union(revealTargets.ancestors());

      if (boardModeRef.current) {
        cy.elements(":visible").addClass("faded");
        related.removeClass("faded");
        // The board rows are the frame of the page rather than one more object.
        // They stay FULL while the selection is one of them, and otherwise step
        // back to the same half-visible tier a non-selected TGW gets, so picking
        // a VPC or a subnet pushes the board back by one step without blanking it.
        const stack = cy.nodes(BOARD_SEL);
        if (node.hasClass("TransitGateway") || isBoard(node)) {
          stack.removeClass("faded dimmed");
        } else {
          stack.filter(".faded").removeClass("faded").addClass("dimmed");
        }
        // Any expanded VPC keeps its interior (AZ boxes + subnets/NAT/IGW) fully
        // visible regardless of what is selected; only the links stay click-gated.
        cy.nodes(".Vpc").forEach((vpc) => {
          if (!vpc.data("collapsed")) vpc.descendants().removeClass("faded");
        });
        // Other TGWs stay half-visible (and clickable) instead of fully faded, so
        // the user can pivot between transit gateways easily.
        cy.nodes(".TransitGateway.faded").removeClass("faded").addClass("dimmed");
        node.addClass("highlighted");
      } else {
        // Account view: nothing is faded. The object's whole path is lit:
        // its objects, the route lits between them, and the AccountRegionBox
        // of every lit core object.
        // A VPC, or a subnet's VPC, enables its ingress objects.
        // Another account's peer VPC enables nothing.
        const ownVpc = node.hasClass("peer-vpc")
          ? null
          : node.hasClass("Vpc")
            ? node
            : node.hasClass("Subnet")
              ? node.ancestors(".Vpc").first()
              : null;
        selectVpcRef.current = ownVpc && ownVpc.nonempty() ? ownVpc.id() : null;
        syncIngressIdle();
        const lit = detailLit(node, "click");
        const ids = lit?.ids ?? new Set([node.id()]);
        const scene = sceneRef.current;
        scene.setRouteFocus("select", lit?.pairs ?? null);
        scene.setGroupFocus("select", detailGroups(ids));
        const peers = lit?.peers ?? new Set<string>();
        scene.setObjectsLit("select", ids, node.id(), peers);
        scene.setSecurityFocus(securityFocusOf(node));
        detailHeldRef.current = true;
        cy.batch(() => {
          for (const id of ids) {
            const n = cy.getElementById(id);
            if (n.nonempty() && detailColoured(n as NodeSingular)) n.addClass(peers.has(id) ? `highlighted ${LIT_PEER_CLASS}` : "highlighted");
          }
        });
      }

      // Overview trays: the tier walk, in the same orange as the clicked row.
      // Unrelated rows stay at full strength. The focused view does not use this.
      // What the click does to the ingress table and what it lights are rules
      // (litRules.ts): a transit gateway reveals its account and region, other
      // core rows hide the table, ingress rows keep it.
      const trayLit = boardModeRef.current && node.hasClass("tray-card");
      const rowRegion = regionOf(node);
      const rowTier = tierOfRow(String(node.data("nodeLabel") ?? ""), String(node.data("tgwMode") ?? ""), rowRegion || undefined);
      if (trayLit && rowTier) {
        const kind = revealRule("object", rowTier, "click");
        if (setRevealRefs(kind, accountIdOf(node), new Set(rowRegion ? [rowRegion] : []))) syncLoadBalancers();
      } else if (boardModeRef.current && !node.hasClass("TransitGateway") && !isIngressRow(node)) {
        hideLoadBalancers();
      }
      const lit = trayLit ? objectLit(node, "click") : null;
      if (lit) {
        const ids = lit.ids;
        traySelectRef.current = ids;
        relationSelectRef.current = lit.sources;
        protectSelectRef.current = lit.protectSources;
        heldLitRef.current = lit.tier ? { level: "object", tier: lit.tier, state: "open" } : null;
        ids.forEach((id) => {
          const n = cy.getElementById(id);
          if (n.nonempty()) n.removeClass("faded dimmed").addClass("highlighted");
        });
        paintOverviewRoutes(sceneRef.current, ids, relationSelectRef.current, protectSelectRef.current);
      } else {
        traySelectRef.current = null;
        relationSelectRef.current = null;
        protectSelectRef.current = null;
        heldLitRef.current = null;
      }

      // The selected object keeps the full lit colours; the rest of its path
      // is drawn 10% lighter.
      node.addClass(LIT_SELF_CLASS);
      const account = boardModeRef.current ? undefined : peerAccount(node);
      const name = mapName(node);
      onSelect({ kind: "node", data: backing, ...(account && { account }), ...(name && { name }) });
    },
    [onSelect, hideLoadBalancers, syncLoadBalancers, objectLit, setRevealRefs, detailLit, detailGroups, syncIngressIdle],
  );

  const clearSelection = useCallback(() => {
    const cy = cyRef.current;
    if (!cy) return;
    traySelectRef.current = null;
    relationSelectRef.current = null;
    protectSelectRef.current = null;
    protectOverlayRef.current = false;
    heldLitRef.current = null;
    chipHoverRef.current = false;
    lbHoverRef.current = null;
    overviewHoverKindRef.current = null;
    cardHoverKeyRef.current = null;
    cy.remove(".temp-peer");
    stripClasses(cy, `faded highlighted dimmed chip-dim hovered tray-quiet acct-lit-edge ${LIT_SELF_CLASS} ${LIT_PATH_CLASS} ${HOVER_SELF_CLASS} ${LIT_PEER_CLASS}`);
    clearRoutes(sceneRef.current);
    sceneRef.current.setGroupFocus("select", null);
    sceneRef.current.setRouteFocus("select", null);
    sceneRef.current.setObjectsLit("select", null);
    sceneRef.current.setSecurityFocus(null);
    detailHeldRef.current = false;
    selectVpcRef.current = null;
    syncIngressIdle();
    sceneRef.current.setFlows(new Set());
    revealRef.current?.removeStyle("display");
    cy.$(":selected").unselect();
    revealRef.current = null;
    onSelect(null);
  }, [onSelect, syncIngressIdle]);

  const setAllCollapsed = useCallback(
    (collapsed: boolean) => {
      const cy = cyRef.current;
      if (!cy) return;
      // A peer VPC never opens.
      cy.nodes(".Vpc, .TransitGateway").not(".peer-vpc").data("collapsed", collapsed);
      if (collapsed) {
        coreRef.current = NO_CORE_CARDS;
        dropIsolate();
      }
      applyVisibility();
      runLayout(true);
    },
    [applyVisibility, runLayout, dropIsolate],
  );

  const initView = useCallback(() => {
    const cy = cyRef.current;
    if (!cy) return;
    lbAccountRef.current = null;
    lbRegionsRef.current = null;
    lbHoverRef.current = null;
    snapBaseRef.current = null;
    dropIsolate();
    sceneRef.current.forgetGraph();
    layerRef.current?.finish();
    cy.nodes(".Vpc, .TransitGateway").data("collapsed", true);
    applyVisibility();
    runLayout();
    if (cy.nodes().nonempty()) setReady(true);
  }, [applyVisibility, runLayout, dropIsolate]);

  // Opens the account view: every transit gateway collapsed, so only the
  // board and the ingress table show until one is opened with its toggle.
  const focusAccount = useCallback(
    (accountId: string) => {
      const cy = cyRef.current;
      if (!cy || !accountId) return;
      // Only the overview is remembered: a second account picked from the
      // search keeps the overview the first one left.
      if (focusAccountRef.current === null) {
        overviewBeforeRef.current = {
          core: coreRef.current,
          lb: { accountId: lbAccountRef.current, regions: lbRegionsRef.current, tier: lbTierRef.current },
          viewport: { zoom: cy.zoom(), pan: { ...cy.pan() } },
        };
      }
      focusAccountRef.current = accountId;
      onAccountChangeRef.current?.(accountId);
      cy.nodes(".Vpc, .TransitGateway").data("collapsed", true);
      coreRef.current = NO_CORE_CARDS;
      applyVisibility();
      runLayout(true);
      clearSelection();
    },
    [applyVisibility, runLayout, clearSelection],
  );

  // Back to the overview as it was before the account view opened: the same
  // open cards, ingress reveal and viewport. Nothing is selected.
  const returnToOverview = useCallback(() => {
    const cy = cyRef.current;
    const before = overviewBeforeRef.current;
    if (!cy || focusAccountRef.current === null) return;
    overviewBeforeRef.current = null;
    focusAccountRef.current = null;
    onAccountChangeRef.current?.(null);
    cy.nodes(".Vpc, .TransitGateway").data("collapsed", true);
    clearSelection();
    coreRef.current = before?.core ?? NO_CORE_CARDS;
    lbAccountRef.current = before?.lb.accountId ?? null;
    lbRegionsRef.current = before?.lb.regions ?? null;
    lbTierRef.current = before?.lb.tier ?? null;
    lbHoverRef.current = null;
    applyVisibility();
    runLayout(true);
    if (before) cy.viewport(before.viewport);
  }, [applyVisibility, runLayout, clearSelection]);

  // Isolate: only the open card's group stays on the board, which slides into a
  // small layout that fits. The viewport is kept for the way back.
  const enterIsolate = useCallback(() => {
    const cy = cyRef.current;
    if (!cy || isolateRef.current || !boardModeRef.current || !coreRef.current.primary) return;
    // A slide still running ends first, so its rows are back in their places.
    layerRef.current?.finish();
    const rowCard = sceneRef.current.rowCard;
    const rows = isolateRows(isolateCards(coreRef.current, rowCard), rowCard);
    // The DX table keeps what the shown gateways reach.
    for (const id of dxOfPage(rows, [], dxLinks(cy))) rows.add(id);
    const viewport = { zoom: cy.zoom(), pan: { ...cy.pan() } };
    resetHoverNow();
    clearSelection();
    placeCoreAnimated(null, false, {
      apply: () => {
        isolateRef.current = { rows, viewport };
        setIsolated(true);
        applyVisibility();
      },
    });
  }, [applyVisibility, placeCoreAnimated, clearSelection, resetHoverNow]);

  // Escape or Return: the whole board again, the same cards and the same view.
  // A full pass gives the same wrap as before, so every card is back in place.
  const exitIsolate = useCallback(() => {
    const cy = cyRef.current;
    const iso = isolateRef.current;
    if (!cy || !iso) return;
    resetHoverNow();
    clearSelection();
    placeCoreAnimated(null, false, {
      apply: () => {
        dropIsolate();
        applyVisibility();
      },
      view: iso.viewport,
    });
  }, [applyVisibility, placeCoreAnimated, clearSelection, resetHoverNow, dropIsolate]);
  useEscapeLayer(isolated && overview, exitIsolate);

  // The magnifier: on, a lens follows the pointer with the cursor at its
  // centre; hover and clicks work as always. Off by its tile or Escape.
  const [lensOn, setLensOn] = useState(false);
  useEffect(() => {
    const cy = cyRef.current;
    const host = containerRef.current;
    if (!lensOn || !cy || !host) return;
    const lens = new Magnifier(host, cy, () => layerRef.current);
    return () => lens.destroy();
  }, [lensOn]);
  useEscapeLayer(lensOn, () => setLensOn(false));

  // Clear the focus and return to the TGW-only grid.
  const showAllTgws = useCallback(() => {
    const cy = cyRef.current;
    if (!cy) return;
    lbAccountRef.current = null;
    lbRegionsRef.current = null;
    lbHoverRef.current = null;
    focusAccountRef.current = null;
    overviewBeforeRef.current = null;
    dropIsolate();
    onAccountChangeRef.current?.(null);
    cy.nodes(".Vpc, .TransitGateway").data("collapsed", true);
    applyVisibility();
    runLayout(true);
    clearSelection();
  }, [applyVisibility, runLayout, clearSelection, dropIsolate]);

  const handleCy = useCallback(
    (cy: Core) => {
      if (cyRef.current === cy) return;
      cyRef.current = cy;
      layerRef.current?.destroy();
      wheelDetachRef.current();
      // CytoscapeComponent calls this from its own mount, before React has
      // attached containerRef. A production build mounts once, so take the
      // host from the DOM: Cytoscape's container sits directly in it.
      // (Development worked only because StrictMode mounts twice.)
      if (!containerRef.current) {
        containerRef.current = (cy.container()?.parentElement as HTMLDivElement | null) ?? null;
      }
      if (containerRef.current) layerRef.current = new BoardLayer(containerRef.current, cy, sceneRef.current);
      scrollRef.current?.detach();
      scrollRef.current = null;
      if (containerRef.current) {
        const scroll = attachCanvasScroll(containerRef.current, cy, () => contentBoxRef.current());
        scrollRef.current = scroll;
        const detachWheel = attachCanvasWheel(containerRef.current, cy, scroll.clamp);
        const detachRest = attachPointerRest(containerRef.current);
        wheelDetachRef.current = () => {
          detachWheel();
          detachRest();
        };
      }
      layerRef.current?.setPalette(paletteRef.current);
      layerRef.current?.setFont(fontRef.current);

      // Automatic layout owns positioning: don't let clicks drag nodes around,
      // which also makes a single click a reliable toggle/select.
      cy.autoungrabify(true);
      cy.boxSelectionEnabled(false);

      // A second tap on the same node inside CLICK_MS is the double click. The
      // first tap waits, so a double click does not also run the single-click path.
      let clickTimer: number | undefined;
      let clickNodeId: string | null = null;
      // Cytoscape selects the tapped node after the tap listeners return. A
      // second click on an open row, and a tap on empty canvas, have to drop
      // that selection or `.tray-card:selected` paints the click colour again.
      let dropClickPaint = false;
      // Leaving a tray row for a gap restores the click path. A move onto
      // another row cancels that, so the two paths swap in one pass.
      let restoreTrayHover = false;
      cy.on("select", "node, edge", (evt) => {
        if (!dropClickPaint) return;
        evt.target.unselect();
      });

      // The row a single click selected. A second click on it drops the
      // selection. A click never resizes a row: its details are in the hover
      // card and the detail window.
      let heldRowId: string | null = null;

      // Second click on the selected row, empty canvas, and Escape share this.
      // Nothing here reloads the graph or fits.
      // Account view: the selected collapsed VPC, which the ingress column's
      // regional objects follow. A change re-lays the page out, in motion.
      const setFocusVpc = (id: string | null) => {
        if (boardModeRef.current || focusVpcRef.current === id) return;
        focusVpcRef.current = id;
        if (cy.nodes(".Vpc").some((v) => v.data("collapsed") !== true)) return;
        placeAccountAnimated(() => applyVisibility());
      };

      const dismissInPlace = () => {
        setFocusVpc(null);
        heldRowId = null;
        restoreTrayHover = false;
        cardPinKeyRef.current = null;
        cardHotIdRef.current = null;
        cy.nodes(".card-hot").removeClass("card-hot");
        if (clickTimer !== undefined) {
          window.clearTimeout(clickTimer);
          clickTimer = undefined;
          clickNodeId = null;
        }
        dropClickPaint = true;
        hideLoadBalancers();
        clearSelection();
        // The primary card's left side comes back once a selection is dropped.
        if (coreRef.current.primary) {
          setPrimaryIngress();
          syncLoadBalancers();
        }
        queueMicrotask(() => {
          dropClickPaint = false;
        });
      };

      const onSingleClick = (node: NodeSingular) => {
        const cy = cyRef.current;
        restoreTrayHover = false;
        lbHoverRef.current = null;
        resetHoverNow();
        if (isIngressRow(node)) {
          const backing = node.data("node") as GraphNode | null;
          heldRowId = null;
          if (backing) selectNode(node, backing);
          return;
        }
        // This row is already the selection: drop it and its colours.
        if (node.hasClass("tray-card") && heldRowId === node.id() && relationSelectRef.current?.has(node.id())) {
          dismissInPlace();
          return;
        }
        heldRowId = node.hasClass("tray-card") ? node.id() : null;
        const backing: GraphNode | null = node.data("node");
        if (cy && backing) cy.batch(() => selectNode(node, backing));
      };

      const onDoubleClick = (node: NodeSingular) => {
        restoreTrayHover = false;
        cardPinKeyRef.current = null;
        resetHoverNow();
        hideLoadBalancers();
        heldRowId = null;
        const backing: GraphNode | null = node.data("node");
        // Nothing opens on a double click: a transit gateway and a VPC open
        // from their toggles. It is a plain select.
        if (backing) selectNode(node, backing);
      };

      // Account view: a toggle opens or closes a transit gateway or a VPC; a
      // click on the object selects it. Opening a VPC selects it, so it takes
      // its colour and its route lits while it opens. Opening a transit
      // gateway lights nothing: every light is reset, and hover and click
      // light again once it is open. Closing clears the selection.
      const clickAndFlip = (node: NodeSingular) => {
        const opening = node.data("collapsed") === true;
        // An open VPC is the focus itself; a closed one drops it.
        focusVpcRef.current = null;
        clearDetailHover();
        clearSelection();
        placeAccountAnimated(() => flipCollapse(node));
        if (opening && !node.hasClass("TransitGateway")) {
          onSingleClick(node);
          return;
        }
        // A tap that opened it must not leave Cytoscape's own selection.
        dropClickPaint = true;
        node.unselect();
        queueMicrotask(() => {
          dropClickPaint = false;
        });
      };
      // A transit gateway of the open account, with a toggle.
      const expandableTgw = (node: NodeSingular) =>
        node.hasClass("TransitGateway") && sceneRef.current.nodes(".acct-expand").some((i) => i.data("tgwId") === node.id());

      cy.on("tap", "node", (evt) => {
        const node = evt.target as NodeSingular;
        // Account view: nothing waits for a double click (it is a plain select).
        if (!boardModeRef.current && !node.hasClass("tray-card")) {
          if (clickTimer !== undefined) window.clearTimeout(clickTimer);
          clickTimer = undefined;
          clickNodeId = null;
          // An ingress object opens its modal; it never selects. A muted
          // one does nothing.
          if (node.hasClass(DETAIL_INGRESS_CLASS)) {
            if (node.hasClass(INGRESS_IDLE_CLASS)) return;
            // The focus VPC: the open one, else the selected one.
            const openVpc = cy.nodes(".Vpc").filter((v) => v.data("collapsed") !== true && v.style("display") !== "none");
            const vpcId = openVpc.nonempty() ? openVpc.first().id() : (focusVpcRef.current ?? selectVpcRef.current);
            const vpc = vpcId ? cy.getElementById(vpcId) : null;
            const group = node.data("ingressGroup") as DetailIngressGroup | undefined;
            if (!vpc || vpc.empty() || !group) return;
            const rows = readIngressRows(cy);
            const accountId = rows.find((r) => group.members.includes(r.id))?.accountId ?? "";
            const vpcIds = accountVpcRow(cy.nodes(".Region")).map((v) => v.id());
            if (!vpcIds.includes(vpc.id())) vpcIds.push(vpc.id());
            const peerVpcIds = peerVpcRow(cy.nodes(":visible")).map((v) => v.id());
            onOpenIngressMapRef.current?.({
              kind: group.kind,
              label: group.label,
              title: String(node.data("displayLabel") ?? ""),
              accountId,
              rows,
              ingressNodes: readIngressNodes(cy),
              vpcIds,
              peerVpcIds,
              openVpc: vpc.id(),
              elements: ingressMapElements(cy, [...vpcIds, ...peerVpcIds]),
            });
            return;
          }
          // The clicks that open: with a VPC open, a click on another VPC
          // moves the open one to it; with a transit gateway open, a click on
          // another (one with a toggle) opens it instead, lighting nothing.
          const vpcOpen = cy.nodes(".Vpc").some((v) => v.data("collapsed") !== true);
          const ownVpc = node.hasClass("Vpc") && !node.hasClass("peer-vpc");
          if (ownVpc && node.data("collapsed") === true && vpcOpen) {
            clickAndFlip(node);
            return;
          }
          const tgwOpen = cy.nodes(".TransitGateway").filter((t) => t.id() !== node.id()).some((t) => t.data("collapsed") !== true);
          if (node.data("collapsed") === true && tgwOpen && expandableTgw(node)) {
            clickAndFlip(node);
            return;
          }
          setFocusVpc(ownVpc && node.data("collapsed") === true ? node.id() : null);
          onSingleClick(node);
          return;
        }
        // An overview row opens its detail on the first tap. A second tap
        // inside the double-click window is ignored so it does not immediately
        // close the row again. The overview drills down through an open
        // card's launch tab, never a double click on a row.
        if (node.hasClass("tray-card")) {
          if (clickTimer !== undefined && clickNodeId === node.id()) {
            window.clearTimeout(clickTimer);
            clickTimer = undefined;
            clickNodeId = null;
            return;
          }
          if (clickTimer !== undefined) window.clearTimeout(clickTimer);
          onSingleClick(node);
          const pinned = evt.position;
          if (pinned) pinCardAt(pinned.x, pinned.y);
          clickNodeId = node.id();
          clickTimer = window.setTimeout(() => {
            clickTimer = undefined;
            clickNodeId = null;
          }, CLICK_MS);
          return;
        }
        if (clickTimer !== undefined && clickNodeId === node.id()) {
          window.clearTimeout(clickTimer);
          clickTimer = undefined;
          clickNodeId = null;
          onDoubleClick(node);
          return;
        }
        if (clickTimer !== undefined) window.clearTimeout(clickTimer);
        clickNodeId = node.id();
        clickTimer = window.setTimeout(() => {
          clickTimer = undefined;
          clickNodeId = null;
          onSingleClick(node);
          const pinned = evt.position;
          if (pinned) pinCardAt(pinned.x, pinned.y);
        }, CLICK_MS);
      });

      cy.on("tap", "edge", (evt) => {
        const edge = evt.target;
        const backing: GraphEdge | null = edge.data("edge");
        hideLoadBalancers();
        cardPinKeyRef.current = null;
        cardHotIdRef.current = null;
        cy.nodes(".card-hot").removeClass("card-hot");
        traySelectRef.current = null;
        relationSelectRef.current = null;
        protectSelectRef.current = null;
        chipHoverRef.current = false;
        clearRoutes(sceneRef.current);
        stripClasses(cy, "highlighted dimmed tray-quiet hovered");
        cy.elements(":visible").addClass("faded");
        // Same tier as a non-selected TGW for the board rows (see selectNode).
        cy.nodes(".tray-card.faded, .acct-obj.faded")
          .removeClass("faded")
          .addClass("dimmed");
        edge.removeClass("faded").addClass("highlighted");
        edge.connectedNodes().removeClass("faded").addClass("highlighted");
        cy.nodes(".TransitGateway.faded").removeClass("faded").addClass("dimmed");
        if (backing) onSelect({ kind: "edge", data: backing });
      });

      const paintAccountHighlight = (
        lit: LitResult,
        held: { level: LitLevel; tier: TierId; state: CardState } | null,
      ) => {
        const ids = lit.ingressCards ? withIngressCards(lit.ids) : lit.ids;
        const sources = lit.sources;
        traySelectRef.current = ids;
        relationSelectRef.current = sources;
        protectSelectRef.current = lit.protectSources;
        chipHoverRef.current = false;
        stripClasses(cy, "faded highlighted dimmed hovered tray-quiet");
        clearRoutes(sceneRef.current);
        cy.elements(":visible").addClass("faded");
        cy.nodes(BOARD_SEL).removeClass("faded dimmed");
        ids.forEach((id) => {
          const n = cy.getElementById(id);
          if (n.nonempty()) n.removeClass("faded dimmed").addClass("highlighted");
        });
        paintOverviewRoutes(sceneRef.current, ids, sources, lit.protectSources);
        dropClickPaint = true;
        cy.$(":selected").unselect();
        queueMicrotask(() => {
          dropClickPaint = false;
        });
        onSelect(null);
        heldLitRef.current = held;
      };

      // Collapsed-card hover: routes reach every revealed ingress account
      // card's edge. The objects inside stay unlit.
      const withIngressCards = (ids: Set<string>): Set<string> => {
        for (const card of sceneRef.current.nodes(".lb-card.cgw-account")) {
          const key = card.data("cardKey");
          if (typeof key === "string" && key) ids.add(ingressCardRouteId(key));
        }
        return ids;
      };

      // What a held card lit was, for its `clickOutside` switch.
      const heldOf = (card: SceneItem, level: LitLevel, state: CardState = "open") => {
        const tier = cardTier(card);
        return tier ? { level, tier, state } : null;
      };

      // The region card of an open core card under the point, if any.
      const openRegionAt = (x: number, y: number): SceneItem | null => {
        const card = pickTightest(sceneRef.current.nodes(".core-card"), x, y);
        if (!card || card.data("open") !== true) return null;
        const key = card.data("cardKey");
        return pickTightest(
          sceneRef.current.nodes(".cgw-region").filter((n) => n.data("ownerCard") === key),
          x,
          y,
        );
      };

      // A click on a region of an open card keeps that region's paths lit. A
      // transit-gateway region also moves the left side to its account and
      // region, as a click on its transit gateways does.
      const selectRegion = (region: SceneItem) => {
        restoreTrayHover = false;
        lbHoverRef.current = null;
        resetHoverNow();
        if (clickTimer !== undefined) {
          window.clearTimeout(clickTimer);
          clickTimer = undefined;
          clickNodeId = null;
        }
        const tier = cardTier(region);
        const regionName = String(region.data("regionName") ?? "");
        if (tier && regionName) {
          setRevealRefs(revealRule("region", tier, "click"), String(region.data("accountId") ?? ""), new Set([regionName]));
        }
        heldRowId = null;
        syncLoadBalancers();
        const lit = cardLit(region, "region", "click");
        if (lit) paintAccountHighlight(lit, heldOf(region, "region"));
      };

      const highlightGlobalRegion = (region: SceneItem) => {
        const accountId = String(region.data("accountId") ?? "");
        const regionTier = cardTier(region);
        if (!boardModeRef.current || !accountId || !regionTier) return;
        const tier = lbHoverRef.current?.tier ?? lbTierRef.current ?? "shared";
        const regionNames = collectAccountBoardRegions(cy, accountId);
        if (regionNames.size === 0) return;
        restoreTrayHover = false;
        lbHoverRef.current = null;
        resetHoverNow();
        if (clickTimer !== undefined) {
          window.clearTimeout(clickTimer);
          clickTimer = undefined;
          clickNodeId = null;
        }
        heldRowId = null;
        setRevealRefs(revealRule("region", regionTier, "click"), accountId, regionNames, tier);
        syncLoadBalancers();
        const lit = cardLit(region, "region", "click");
        if (lit) paintAccountHighlight(lit, heldOf(region, "region"));
      };

      // The launch tab under the pointer (open transit-gateway cards only).
      const launchAt = (x: number, y: number): SceneItem | null =>
        boardModeRef.current ? pickTightest(sceneRef.current.nodes(".cgw-launch"), x, y) : null;
      // The account view's open / close toggle under one of its transit gateways.
      const expandAt = (x: number, y: number): SceneItem | null =>
        boardModeRef.current ? null : pickTightest(sceneRef.current.nodes(".acct-expand, .vpc-expand"), x, y);
      // The security object under the pointer. It shows for one selection only.
      const securityAt = (x: number, y: number): { kind: SecurityKind; slot: SceneItem } | null => {
        if (boardModeRef.current || relayoutingRef.current) return null;
        return securitySlots(sceneRef.current).find(({ slot }) => slot.contains(x, y)) ?? null;
      };
      // Its hover card hangs under it, along its right edge, or on the side
      // that covers the least. It never covers either object.
      const syncSecurityHover = (x: number, y: number): boolean => {
        const scene = sceneRef.current;
        const hit = securityAt(x, y);
        const hot = hit?.kind ?? null;
        if (hot === scene.securityHover()) return hot !== null;
        scene.setSecurityHover(hot);
        const owner = hit && cy.getElementById(scene.securityFocus()!.ownerId);
        const tip = owner?.nonempty() ? securityTip(hit!.kind, owner as NodeSingular) : null;
        if (!hit || !tip) {
          if (cardTipRef.current === SECURITY_SLOT_CLASS) hideHoverCard();
          return false;
        }
        const box = securityRect(cy, hit.slot);
        cardTipRef.current = SECURITY_SLOT_CLASS;
        ingressTipRef.current = { el: box, pointer: null };
        setHover({ ...tip, ...tipPlacement({ x: box.x2, y: box.y2 }, tip.rows.length) });
        return true;
      };
      let expandHot: SceneItem | null = null;
      const setExpandHot = (hit: SceneItem | null) => {
        if (expandHot === hit) return;
        expandHot?.removeClass("toggle-hot");
        expandHot = hit;
        hit?.addClass("toggle-hot");
      };
      // Hover and press colour of the launch tab.
      let launchHot: SceneItem | null = null;
      const setLaunch = (hit: SceneItem | null, down: boolean) => {
        if (launchHot && launchHot !== hit) launchHot.removeClass("launch-hot launch-down");
        launchHot = hit;
        if (hit) {
          hit.addClass("launch-hot");
          hit.toggleClass("launch-down", down);
        }
      };
      // The core card whose title strip is under the pointer, on a tier whose
      // head rule has `headHover` (cardRules.ts): tinted, with a hand cursor.
      let headHot: SceneItem | null = null;
      let toggleHot: SceneItem | null = null;
      const setHead = (card: SceneItem | null) => {
        if (headHot === card) return;
        headHot?.removeClass("head-hot");
        toggleHot?.removeClass("toggle-hot");
        headHot = card;
        toggleHot = null;
        if (!card) return;
        card.addClass("head-hot");
        const key = card.data("cardKey");
        toggleHot = sceneRef.current.nodes(".cgw-toggle").find((n) => n.data("cardKey") === key) ?? null;
        toggleHot?.addClass("toggle-hot");
      };
      const setCursor = (pointer: boolean) => {
        const el = cy.container();
        const cursor = pointer ? "pointer" : "";
        if (el && el.style.cursor !== cursor) el.style.cursor = cursor;
      };
      // Account view: the open VPC's placeholder under the pointer. It stands
      // for the VPC, so hovering it paints the VPC's path.
      let slotHot: string | null = null;
      // An ingress object under the pointer (Cytoscape's mouseover / out):
      // it takes the hand cursor, like a toggle.
      let ingressHot = false;
      const syncSlotHover = (x: number, y: number) => {
        const slot = !expandAt(x, y) ? pickTightest(sceneRef.current.nodes(".vpc-slot"), x, y) : null;
        const id = slot ? String(slot.data("vpcId") ?? "") : null;
        if (id === slotHot) return;
        slotHot = id;
        if (hoverRowRef.current && !hoverRowRef.current.removed()) return;
        const vpc = id ? cy.getElementById(id) : null;
        if (vpc && vpc.nonempty() && !relayoutingRef.current) paintDetailHover(vpc as NodeSingular, true);
        else clearDetailHover();
      };
      // Launch tab first, then a title strip. Called on every pointer move.
      const syncCardChrome = (x: number, y: number) => {
        if (!boardModeRef.current) {
          const toggle = expandAt(x, y);
          setExpandHot(toggle);
          syncSlotHover(x, y);
          const security = syncSecurityHover(x, y);
          setCursor(!!toggle || slotHot !== null || ingressHot || security);
          return;
        }
        const launch = launchAt(x, y);
        if (launch || launchHot) setLaunch(launch, launch?.hasClass("launch-down") ?? false);
        const head = !launch && boardModeRef.current ? coreHeadAt(x, y) : null;
        setHead(head && head.hasClass("head-hover") ? head : null);
        // The placeholder closes its card on any tier: always the hand.
        const onSlot = !!head && head.data("open") === true && !pickTightest(sceneRef.current.nodes(".core-card"), x, y);
        setCursor(!!launch || !!headHot || onSlot);
      };
      launchResetRef.current = () => {
        setExpandHot(null);
        sceneRef.current.setSecurityHover(null);
        setLaunch(null, false);
        setHead(null);
        setCursor(false);
      };
      cy.on("tapstart", (evt) => {
        if (evt.target !== cy) return;
        const hit = launchAt(evt.position.x, evt.position.y);
        if (hit) setLaunch(hit, true);
      });
      cy.on("tapend", (evt) => {
        const hit = launchAt(evt.position.x, evt.position.y);
        setLaunch(hit, false);
      });

      // The title strip of a core-table card. A collapsed card is all title.
      // An open card's empty placeholder counts as its title: it closes it.
      const coreHeadAt = (x: number, y: number): SceneItem | null => {
        const card = pickTightest(sceneRef.current.nodes(".core-card"), x, y);
        if (!card) {
          const slot = pickTightest(sceneRef.current.nodes(".cgw-slot"), x, y);
          const key = String(slot?.data("animKey") ?? "").replace(/^slot\|/, "");
          if (!key) return null;
          return sceneRef.current.nodes(".core-card").find((n) => n.data("cardKey") === key && n.data("open") === true) ?? null;
        }
        const y1 = Number(card.data("headY1"));
        const y2 = Number(card.data("headY2"));
        return y >= y1 && y <= y2 ? card : null;
      };

      // One card is open at a time, with the cards it opens: opening another
      // replaces them all. The open card owns the left side, and nothing is lit
      // until a row or region is hovered or clicked. Closing is only ever a
      // click on an open card's title.
      const toggleCoreCard = (card: SceneItem) => {
        const key = String(card.data("cardKey") ?? "");
        // Isolated, the open cards are fixed until Escape or Return.
        if (!key || isolateRef.current) return;
        restoreTrayHover = false;
        lbHoverRef.current = null;
        resetHoverNow();
        if (clickTimer !== undefined) {
          window.clearTimeout(clickTimer);
          clickTimer = undefined;
          clickNodeId = null;
        }
        const walk = (root: string) => {
          const snap = getSnapshot();
          return coreCardWalk(root, snap.nodes, snap.links);
        };
        const before = coreRef.current;
        const opening = card.data("open") !== true;
        coreRef.current = opening ? openCard(before, key, walk) : closeCard(before, key);
        if (opening) {
          searchDismissedRef.current = true;
          applySearch();
        }
        if (coreRef.current.primary?.root !== before.primary?.root) setPrimaryIngress();
        heldRowId = null;
        clearSelection();
        // Going from one open card to another is a new Fit to Screen.
        placeCoreAnimated(opening ? key : null, opening && before.primary !== null);
      };

      cy.on("tap", (evt) => {
        // A tap on a node is not empty space. Edges and decoration are not
        // overview objects; decoration has no events, so it arrives here as
        // the core. An edge keeps its own handler.
        if (evt.target !== cy) return;
        if (!boardModeRef.current) {
          const p = evt.position;
          // A security object opens its window. The selection stays.
          const security = securityAt(p.x, p.y);
          if (security) {
            const owner = sceneRef.current.securityFocus()!.ownerId;
            sceneRef.current.setSecurityHover(null);
            hideHoverCard();
            onOpenSecurityRef.current?.(security.kind, owner);
            return;
          }
          const toggle = expandAt(p.x, p.y);
          if (toggle) {
            // A transit gateway's toggle, or the one under a VPC's name.
            const target = cy.getElementById(String(toggle.data("tgwId") ?? toggle.data("vpcId") ?? ""));
            if (target.nonempty()) clickAndFlip(target as NodeSingular);
            return;
          }
          // An open VPC's placeholder stands for the VPC: a click selects it.
          const slot = pickTightest(sceneRef.current.nodes(".vpc-slot"), p.x, p.y);
          const vpc = slot ? cy.getElementById(String(slot.data("vpcId") ?? "")) : null;
          if (vpc && vpc.nonempty()) {
            onSingleClick(vpc as NodeSingular);
            return;
          }
        }
        if (boardModeRef.current) {
          const p = evt.position;
          const launch = launchAt(p.x, p.y);
          if (launch) {
            const launchAccount = String(launch.data("accountId") ?? "");
            setLaunch(null, false);
            if (clickTimer !== undefined) {
              window.clearTimeout(clickTimer);
              clickTimer = undefined;
              clickNodeId = null;
            }
            restoreTrayHover = false;
            heldRowId = null;
            cardPinKeyRef.current = null;
            resetHoverNow();
            hideHoverCard();
            hideLoadBalancers();
            if (launchAccount) focusAccount(launchAccount);
            return;
          }
          const head = coreHeadAt(p.x, p.y);
          if (head) {
            const key = head.data("cardKey");
            const wasCollapsed = head.data("open") !== true;
            toggleCoreCard(head);
            // Opening lights nothing unless the collapsed card's click rule is on.
            const lit = wasCollapsed ? cardLit(head, "account", "click", "collapsed") : null;
            if (lit) paintAccountHighlight(lit, heldOf(head, "account", "collapsed"));
            // Pinned by key: opening can move the card (cards above it open
            // too), so the click point may now lie on another card.
            cardPinKeyRef.current = typeof key === "string" ? key : null;
            restoreCardPin();
            return;
          }
          // Inside an open card: a region selects its paths, the account body
          // lights nothing. Account-level lighting belongs to collapsed cards.
          const openCard = pickTightest(sceneRef.current.nodes(".core-card"), p.x, p.y);
          if (openCard) {
            const region = openRegionAt(p.x, p.y);
            if (region) selectRegion(region);
            else {
              const lit = cardLit(openCard, "account", "click", "open");
              if (lit) paintAccountHighlight(lit, heldOf(openCard, "account", "open"));
            }
            pinCardAt(p.x, p.y);
            return;
          }
          const globalRegion = pickTightest(
            sceneRef.current.nodes(".lb-card.cgw-region").filter((n) => n.data("globalRegion") === true),
            p.x,
            p.y,
          );
          if (globalRegion) {
            highlightGlobalRegion(globalRegion);
            pinCardAt(p.x, p.y);
            return;
          }
          const ingressRegion = ingressRegionAt(p.x, p.y);
          if (ingressRegion) {
            const lit = cardLit(ingressRegion, "region", "click");
            if (lit) paintAccountHighlight(lit, heldOf(ingressRegion, "region"));
            pinCardAt(p.x, p.y);
            return;
          }
          const ingressAccount = pickTightest(sceneRef.current.nodes(".lb-card.cgw-account"), p.x, p.y);
          if (ingressAccount) {
            const lit = cardLit(ingressAccount, "account", "click", "open");
            if (lit) paintAccountHighlight(lit, heldOf(ingressAccount, "account", "open"));
            pinCardAt(p.x, p.y);
            return;
          }
        }
        // A held lit whose rule keeps it on an outside click stays.
        const held = heldLitRef.current;
        if (held && !cardSwitch(held.level, held.tier, held.state).clickOutside) {
          if (evt.position) pinCardAt(evt.position.x, evt.position.y);
          return;
        }
        dismissInPlace();
        if (boardModeRef.current && evt.position) pinCardAt(evt.position.x, evt.position.y);
      });

      // The map's own Escape, under every panel on the Escape stack.
      const escape = addEscapeLayer(() => dismissInPlace(), { base: true });
      cy.on("destroy", () => escape.remove());

      // Drop the hover styling, letting the stylesheet take the node back. Nothing
      // to unwind and nothing to animate, since hover only ever added colour.
      // Does not touch card-hot: a region stays darkened while the pointer is on a row inside it.
      // Inline styles come off only the nodes hover put them on. A
      // `removeStyle` on any other node still counts as an opacity change, and
      // that makes Cytoscape re-sort every element in the graph.
      const clearHoverStyle = (exceptId?: string) => {
        for (const n of [...inlineStyledRef.current]) {
          if (exceptId && n.id() === exceptId) continue;
          inlineStyledRef.current.delete(n);
          if (!n.removed()) n.removeStyle(HOVER_STYLE_PROPS);
        }
        sceneRef.current.graphRows(cy).all.filter(".hovered").forEach((n) => {
          if (exceptId && n.id() === exceptId) return;
          n.removeClass(`hovered ${LIT_PATH_CLASS} ${HOVER_SELF_CLASS}`);
        });
      };

      // Account and region cards are decoration (no events). Empty padding hits the
      // core. A gateway row or other node with events does not, so mouseover calls
      // this too. The smaller body wins: a point inside a region selects the region.
      // Hover paints that card. A click keeps the same colour after the pointer
      // leaves, until a click that is not on that card.
      // While a core card is open, hover on the overview does nothing: no path,
      // no card colour, no hover card. Clicks still work.
      // While a card is open, hover works only on the primary's open cards and
      // on the left side it owns. Everywhere else it does nothing.
      // Left of the core table's cards: the ingress side. The strip between the
      // cards and the connection backbone counts as that side too, or a slow
      // pointer crossing it gave the reveal back and the table vanished before
      // it arrived.
      const onIngressSide = (x: number) => {
        let edge = Infinity;
        for (const card of sceneRef.current.nodes(".core-card")) edge = Math.min(edge, card.x - card.w / 2);
        if (!Number.isFinite(edge)) edge = chipBoxRef.current?.spineX ?? -Infinity;
        return x < edge;
      };

      // On a row, the row decides, never the pointer's geometry: Cytoscape's
      // hit area reaches a little past a row's box, and a geometric test there
      // dropped hovers Cytoscape had just delivered (a Shield's top edge).
      const rowHoverAllowed = (row: NodeSingular) => {
        const primary = coreRef.current.primary;
        if (!boardModeRef.current || !primary) return true;
        // The DX table is always open, like the ingress table.
        if (row.hasClass(LEFT_RESERVE_CLASS) || row.is(DX_ROW_SEL)) return true;
        const card = sceneRef.current.rowCard.get(row.id());
        return !!card && primary.open.has(card);
      };
      const hoverAllowedAt = (x: number, y: number) => {
        const primary = coreRef.current.primary;
        if (!boardModeRef.current || !primary) return true;
        const row = hoverRowRef.current;
        if (row && !row.removed()) return rowHoverAllowed(row);
        const scene = sceneRef.current;
        const card = pickTightest(scene.nodes(".core-card"), x, y);
        if (card) return card.data("open") === true && primary.open.has(String(card.data("cardKey")));
        return overIngress(cy, scene, x, y);
      };

      // Drops a hover that was painted where hover is now off.
      const dropHover = () => {
        if (chipHoverRef.current || overviewHoverKindRef.current) {
          restoreTrayHover = false;
          clearHoverStyle();
          clearChipHover();
        }
        const pinned = pinnedCard();
        paintCardId(pinned ? pinned.id() : null);
      };

      const pinCardAt = (x: number, y: number) => {
        if (!boardModeRef.current) {
          cardPinKeyRef.current = null;
          paintCardId(null);
          return;
        }
        const found = pickTightest(sceneRef.current.nodes(".cgw-account, .cgw-region"), x, y);
        const hit = found && cardColors(found, "click") ? found : null;
        const key = hit ? hit.data("cardKey") : null;
        cardPinKeyRef.current = typeof key === "string" ? key : null;
        paintCardId(hit ? hit.id() : null);
      };

      // Whether the pointer is on a row, as Cytoscape sees it.
      const pointerOnTray = (_x: number, _y: number) => {
        const row = hoverRowRef.current;
        return !!row && !row.removed() && !row.hasClass("card-tucked") && !row.hasClass(INGRESS_OFF_CLASS);
      };

      // Account or region card under the pointer, on a transit-gateway tier.
      const tgwCardScope = (x: number, y: number) => {
        const account = pickTightest(
          sceneRef.current.nodes(".cgw-account-tgw").filter((n) => !n.hasClass("lb-card")),
          x,
          y,
        );
        if (!account) return null;
        const accountId = String(account.data("accountId") ?? "");
        const tier = String(account.data("tgwTier") ?? "");
        if (!accountId || !tier) return null;
        const regionNodes = sceneRef.current.nodes(".cgw-region-tgw").filter((n) => {
          if (n.hasClass("lb-card")) return false;
          if (String(n.data("accountId") ?? "") !== accountId) return false;
          return String(n.data("tgwTier") ?? "") === tier;
        });
        const regionHit = pickTightest(regionNodes, x, y);
        const regions = new Set<string>();
        if (regionHit) {
          const regionName = regionHit.data("regionName");
          if (typeof regionName === "string" && regionName) regions.add(regionName);
        } else {
          regionNodes.forEach((n) => {
            const regionName = n.data("regionName");
            if (typeof regionName === "string" && regionName) regions.add(regionName);
          });
        }
        // A collapsed card has no region cards. Its regions are on the card.
        if (regions.size === 0) {
          for (const r of (account.data("regionNames") as string[] | undefined) ?? []) regions.add(r);
        }
        const key = `${tier}|${accountId}|${[...regions].sort().join(",")}`;
        return { accountId, tier, regions, key, card: account };
      };

      const showHoverLeft = (accountId: string, regions: ReadonlySet<string>, tier: RevealedTier) => {
        if (!accountId || regions.size === 0) {
          releaseHoverLeftRef.current();
          return;
        }
        const prev = lbHoverRef.current;
        if (prev && prev.accountId === accountId && prev.tier === tier && sameRegionSet(prev.regions, regions)) return;
        lbHoverRef.current = { accountId, regions: new Set(regions), tier };
        syncLoadBalancers(true);
      };

      // A hover's ingress reveal rule (litRules.ts).
      const revealOnHover = (kind: IngressReveal, accountId: string, regions: ReadonlySet<string>) => {
        if (kind === "keep") return;
        if (kind !== "wholeAccount") beforeGlobalRef.current = { active: false, prev: null };
        if (kind === "clear") {
          releaseHoverLeftRef.current();
          return;
        }
        if (kind === "wholeAccount") {
          const tier = lbHoverRef.current?.tier ?? lbTierRef.current ?? "shared";
          showHoverLeft(accountId, collectAccountBoardRegions(cy, accountId), tier);
          return;
        }
        showHoverLeft(accountId, regions, kind);
      };

      // Whether a card takes its darker colour on this event (litRules.ts).
      const cardColors = (card: SceneItem, event: "hover" | "click") => {
        const tier = cardTier(card);
        if (!tier) return true;
        const level = card.hasClass("cgw-region") ? "region" : "account";
        const state = card.hasClass("core-collapsed") ? "collapsed" : "open";
        return colorSwitch(level, tier, state)[event];
      };

      const globalRegionAt = (x: number, y: number) =>
        pickTightest(
          sceneRef.current.nodes(".lb-card.cgw-region").filter((n) => n.data("globalRegion") === true),
          x,
          y,
        );

      let lastHover: { ids: Set<string>; exceptId?: string; sources: ReadonlySet<string> | null; protect: ReadonlySet<string> | null } | null =
        null;
      repaintHoverRef.current = () => {
        if (!lastHover || !chipHoverRef.current) return;
        const { ids, exceptId, sources, protect } = lastHover;
        paintOverviewHover(ids, exceptId, sources, protect);
      };
      const paintOverviewHover = (
        ids: Set<string>,
        exceptId?: string,
        sources: ReadonlySet<string> | null = null,
        protect: ReadonlySet<string> | null = null,
      ) => {
        lastHover = { ids, exceptId, sources, protect };
        const routes = sceneRef.current.nodes(".chip-route-overview").filter((n) => {
          const a = n.data("a") as string | undefined;
          const b = n.data("b") as string | undefined;
          return !!a && !!b && ids.has(a) && ids.has(b);
        });
        cy.batch(() => {
          clearHoverStyle(exceptId);
          const rows = sceneRef.current.graphRows(cy).all;
          rows.filter(".chip-dim").removeClass("chip-dim");
          rows.filter(`.tray-card, .${LEFT_RESERVE_CLASS}`).forEach((n) => {
            const onPath = ids.has(n.id()) && !n.hasClass("card-tucked") && !n.hasClass(INGRESS_OFF_CLASS);
            if (n.hasClass("hovered") !== onPath) n.toggleClass("hovered", onPath);
            // Every row on the path but the hovered one: 10% lighter.
            const related = onPath && n.id() !== exceptId;
            if (n.hasClass(LIT_PATH_CLASS) !== related) n.toggleClass(LIT_PATH_CLASS, related);
            const self = onPath && n.id() === exceptId;
            if (n.hasClass(HOVER_SELF_CLASS) !== self) n.toggleClass(HOVER_SELF_CLASS, self);
            if (!onPath && n.hasClass("highlighted")) n.removeClass("highlighted");
          });
          for (const n of sceneRef.current.nodes(".chip-route-on")) if (!routes.includes(n)) n.removeClass("chip-route-on");
          for (const n of routes) n.addClass("chip-route-on");
          sceneRef.current.setBoardLit(ids);
          markCollapsedCards(sceneRef.current, ids);
          markRegions(sceneRef.current, ids);
          paintRelations(sceneRef.current, sources, ids, protect);
        });
        chipHoverRef.current = true;
      };

      // While a click is held, a hover on a protector or a protected object
      // still shows its protected routes and rings, over the held ones. Only
      // the protected routes change; the held lit stays as it is.
      const paintProtectOverlay = (hover: ReadonlySet<string> | null) => {
        const held = protectSelectRef.current;
        const protect = hover ? new Set([...(held ?? []), ...hover]) : held;
        cy.batch(() => paintRelations(sceneRef.current, relationSelectRef.current, traySelectRef.current, protect));
        protectOverlayRef.current = !!hover;
      };

      // A card's hover lit, or nothing when its switch is off.
      const paintLitHover = (lit: LitResult | null) => {
        if (!lit) {
          paintOverviewHover(new Set());
          return;
        }
        paintOverviewHover(lit.ingressCards ? withIngressCards(lit.ids) : lit.ids, undefined, lit.sources, lit.protectSources);
      };

      // A collapsed shared or VPCs-only card: its account's rows of that
      // tier in the card's regions are the starts.
      const paintSharedCardHover = (scope: { accountId: string; regions: Set<string>; key: string; card: SceneItem }) => {
        restoreTrayHover = false;
        overviewHoverKindRef.current = "card";
        cardHoverKeyRef.current = scope.key;
        const tier = cardTier(scope.card) ?? "SharedTGW";
        revealOnHover(revealRule("account", tier, "hover", "collapsed"), scope.accountId, scope.regions);
        const starts = getSnapshot()
          .nodes.filter((n) => nodeTier(n) === tier)
          .filter((n) => n.accountId === scope.accountId && !!n.region && scope.regions.has(n.region))
          .map((n) => n.id);
        const regionScope = { accountId: scope.accountId, regions: scope.regions };
        paintLitHover(litFor("account", tier, "hover", starts, regionScope, "collapsed"));
      };

      // Global region card: every region of the account on the tier that
      // revealed the left side. The pill text is not the region set.
      const paintGlobalRegionHover = (region: SceneItem) => {
        const accountId = String(region.data("accountId") ?? "");
        const tier = lbHoverRef.current?.tier ?? lbTierRef.current ?? "shared";
        const regions = collectAccountBoardRegions(cy, accountId);
        if (!accountId || regions.size === 0) return;
        const key = `global|${tier}|${String(region.data("cardKey") ?? "")}|${[...regions].sort().join(",")}`;
        if (overviewHoverKindRef.current === "card" && cardHoverKeyRef.current === key) return;
        restoreTrayHover = false;
        overviewHoverKindRef.current = "card";
        cardHoverKeyRef.current = key;
        const regionTier = cardTier(region);
        if (!beforeGlobalRef.current.active) {
          const prev = lbHoverRef.current;
          beforeGlobalRef.current = { active: true, prev: prev ? { ...prev, regions: new Set(prev.regions) } : null };
        }
        if (regionTier) revealOnHover(revealRule("region", regionTier, "hover"), accountId, regions);
        paintLitHover(cardLit(region, "region", "hover"));
      };

      // Off a global region card: the reveal from before it comes back. With
      // a card open, or nothing before it, the reveal is given back.
      const leaveGlobalRegion = () => {
        const before = beforeGlobalRef.current;
        beforeGlobalRef.current = { active: false, prev: null };
        clearChipHover(true);
        if (before.prev && !coreRef.current.primary) {
          lbHoverRef.current = before.prev;
          syncLoadBalancers(true);
        } else {
          releaseHoverLeftRef.current();
        }
      };

      // Regional ingress card (load balancers, API Gateway): the core cards'
      // regions and objects of the same account and region, plus the objects
      // in this card. The ingress table keeps its scope, so nothing moves
      // under the pointer.
      const ingressRegionAt = (x: number, y: number) =>
        pickTightest(
          sceneRef.current
            .nodes(".lb-card.cgw-region")
            .filter((n) => n.data("globalRegion") !== true && !!n.data("regionName")),
          x,
          y,
        );

      const paintIngressRegionHover = (region: SceneItem) => {
        const accountId = String(region.data("accountId") ?? "");
        const regionName = String(region.data("regionName") ?? "");
        if (!accountId || !regionName) return;
        const tier = lbHoverRef.current?.tier ?? lbTierRef.current ?? "shared";
        const key = `ingress|${tier}|${String(region.data("cardKey") ?? "")}`;
        if (overviewHoverKindRef.current === "card" && cardHoverKeyRef.current === key) return;
        restoreTrayHover = false;
        overviewHoverKindRef.current = "card";
        cardHoverKeyRef.current = key;
        paintLitHover(cardLit(region, "region", "hover"));
      };

      // Shared-tier card padding uses the same id set as a click on that card.
      // A row under the pointer keeps the row walk. A selection owns the colours.
      // The global region card uses that same card path across every region.
      const followSharedCard = (x: number, y: number) => {
        if (traySelectRef.current || relayoutingRef.current || !boardModeRef.current) return;
        if (pointerOnTray(x, y)) return;
        const globalHit = globalRegionAt(x, y);
        if (globalHit) {
          paintGlobalRegionHover(globalHit);
          return;
        }
        const ingressHit = ingressRegionAt(x, y);
        if (ingressHit) {
          paintIngressRegionHover(ingressHit);
          return;
        }
        // An open card: a region lights by its region rule, the account body by
        // the open account rule (a master body: its peerings only).
        const openCardHit = pickTightest(sceneRef.current.nodes(".core-card"), x, y);
        if (openCardHit && openCardHit.data("open") === true) {
          const region = openRegionAt(x, y);
          if (!region) {
            const bodyTier = cardTier(openCardHit);
            if (bodyTier && !traySelectRef.current) {
              const kind = revealRule("account", bodyTier, "hover", "open");
              const regions = new Set((openCardHit.data("regionNames") as string[] | undefined) ?? []);
              revealOnHover(kind, String(openCardHit.data("accountId") ?? ""), regions);
            }
            const bodyLit = cardLit(openCardHit, "account", "hover", "open");
            if (bodyLit) {
              const key = `core|${String(openCardHit.data("cardKey") ?? "")}`;
              if (overviewHoverKindRef.current === "card" && cardHoverKeyRef.current === key) return;
              restoreTrayHover = false;
              overviewHoverKindRef.current = "card";
              cardHoverKeyRef.current = key;
              paintLitHover(bodyLit);
              return;
            }
            // Off a region or row onto the card's body: the open card's own
            // ingress table comes back, unlit.
            if (overviewHoverKindRef.current) {
              restoreTrayHover = false;
              clearHoverStyle();
              clearChipHover();
            } else if (lbHoverRef.current) {
              releaseHoverLeftRef.current();
            }
            return;
          }
          const key = `region|${String(region.data("cardKey") ?? "")}`;
          if (overviewHoverKindRef.current === "card" && cardHoverKeyRef.current === key) return;
          restoreTrayHover = false;
          overviewHoverKindRef.current = "card";
          cardHoverKeyRef.current = key;
          const regionName = String(region.data("regionName") ?? "");
          const regionTier = cardTier(region);
          if (regionTier) {
            const regions = new Set(regionName ? [regionName] : []);
            revealOnHover(revealRule("region", regionTier, "hover"), String(region.data("accountId") ?? ""), regions);
          }
          paintLitHover(cardLit(region, "region", "hover"));
          return;
        }
        // A collapsed core card lights its routes account to account and
        // opens nothing. The shared tier keeps its card hover below, which
        // also reveals the left side.
        // A master card reveals its account's ingress table, unlit.
        const collapsed = pickTightest(sceneRef.current.nodes(".core-collapsed"), x, y);
        const collapsedTier = collapsed ? String(collapsed.data("tgwTier") ?? "") : "";
        if (collapsed && collapsedTier !== "shared") {
          const cardKey = String(collapsed.data("cardKey") ?? "");
          const key = `core|${cardKey}`;
          if (overviewHoverKindRef.current === "card" && cardHoverKeyRef.current === key) return;
          restoreTrayHover = false;
          overviewHoverKindRef.current = "card";
          cardHoverKeyRef.current = key;
          const accountTier = cardTier(collapsed);
          if (accountTier) {
            const regions = new Set((collapsed.data("regionNames") as string[] | undefined) ?? []);
            const kind = revealRule("account", accountTier, "hover", "collapsed");
            revealOnHover(kind, String(collapsed.data("accountId") ?? ""), regions);
          }
          paintLitHover(cardLit(collapsed, "account", "hover", "collapsed"));
          return;
        }
        const scope = tgwCardScope(x, y);
        if (scope?.tier === "shared") {
          if (overviewHoverKindRef.current === "card" && cardHoverKeyRef.current === scope.key) return;
          paintSharedCardHover(scope);
          return;
        }
        const onLeft = onIngressSide(x);
        if (overviewHoverKindRef.current === "card") {
          const globalHover = (cardHoverKeyRef.current ?? "").startsWith("global|");
          // With no card open, a card hover keeps its reveal while the pointer
          // crosses to the ingress table (it is the only way to reach it), but
          // the colour goes. With a card open, leaving gives the table back to
          // that card: its full table, unlit. Leaving the global card restores
          // the previous left side.
          restoreTrayHover = false;
          clearHoverStyle();
          if (globalHover) leaveGlobalRegion();
          else clearChipHover(onLeft && !coreRef.current.primary);
          return;
        }
        // Back on the board, or anywhere while a card is open, with nothing
        // claiming the left side: the hover reveal goes, and the open card's
        // (or the click's) scope returns.
        if ((!onLeft || coreRef.current.primary) && lbHoverRef.current) releaseHoverLeftRef.current();
      };

      const syncCardHot = (x: number, y: number) => {
        if (!boardModeRef.current || relayoutingRef.current) return;
        if (!hoverAllowedAt(x, y)) {
          dropHover();
          return;
        }
        const hit = pickTightest(sceneRef.current.nodes(".cgw-account, .cgw-region"), x, y);
        if (hit && cardColors(hit, "hover")) {
          paintCardId(hit.id());
        } else {
          const pinned = pinnedCard();
          paintCardId(pinned ? pinned.id() : null);
        }
        followSharedCard(x, y);
      };

      rehoverRef.current = () => {
        const pos = pointerPosRef.current;
        if (!pos || !boardModeRef.current || cy.destroyed()) return;
        let row: NodeSingular | null = null;
        sceneRef.current.graphRows(cy).all.filter(".tray-card").forEach((n) => {
          if (row || n.hasClass("card-tucked") || n.hasClass(INGRESS_OFF_CLASS)) return;
          if (bodyContains(n, pos.x, pos.y)) row = n;
        });
        syncCardHot(pos.x, pos.y);
        if (row) (row as NodeSingular).emit("mouseover");
      };

      // The hover card shows for any object on screen, whatever is open or
      // selected: it only reads, so no rule that turns path lighting off
      // applies to it.
      const tipPlacement = (pos: { x: number; y: number }, rowCount: number) => {
        const box = containerRef.current;
        return {
          x: pos.x,
          y: pos.y,
          flipX: !!box && pos.x + CARD_GAP + CARD_W > box.clientWidth,
          flipY: !!box && pos.y + CARD_GAP + CARD_CHROME_H + rowCount * CARD_ROW_H > box.clientHeight,
        };
      };

      const onIngressTable = (row: NodeSingular) =>
        boardModeRef.current && (isIngressRow(row) || row.hasClass(LEFT_RESERVE_CLASS));

      const showTooltip = (target: NodeSingular, rendered?: { x: number; y: number }) => {
        const node: GraphNode | null = target.data("node");
        if (!node) return;
        const detail = !boardModeRef.current;
        const rows = hoverRows(node, detail, detail ? peerAccount(target) : undefined);
        cardTipRef.current = null;
        setHover({
          title: mapName(target) || (node.properties["name"] as string) || node.id,
          rows,
          ...tipPlacement(rendered ?? target.renderedPosition(), rows.length),
        });
        // The ingress side and the account view place the card where it
        // covers the least (the layout effect); the account view's box takes
        // the name too.
        ingressTipRef.current =
          onIngressTable(target) || detail
            ? { el: target.renderedBoundingBox({ includeLabels: detail }), pointer: rendered ?? target.renderedPosition() }
            : null;
      };

      // Account and region cards get a hover card too. It follows the pointer
      // by moving the element, so a move inside one card does not re-render.
      // A row under the pointer keeps its own hover card.
      const syncCardTip = (x: number, y: number, rendered: { x: number; y: number }) => {
        if (!boardModeRef.current || relayoutingRef.current || pointerOnTray(x, y)) return;
        const scene = sceneRef.current;
        const hit = pickTightest(scene.nodes(".cgw-account, .cgw-region"), x, y);
        if (!hit) {
          if (cardTipRef.current) {
            hideHoverCard();
          }
          return;
        }
        const ingress = overIngress(cy, scene, x, y);
        if (cardTipRef.current === hit.id()) {
          const el = hoverCardRef.current;
          if (el && !ingress) placeHoverCard(el, tipPlacement(rendered, el.querySelectorAll("tr").length));
          return;
        }
        const account = hit.hasClass("cgw-region") ? pickTightest(scene.nodes(".cgw-account"), x, y) : null;
        const tip = cardTip(hit, account);
        cardTipRef.current = hit.id();
        ingressTipRef.current = ingress ? { el: sceneRect(cy, hit), pointer: rendered } : null;
        setHover({ ...tip, ...tipPlacement(rendered, tip.rows.length) });
      };

      // Account view hover: the object's path in the core-table orange, its
      // route lits and AccountRegionBoxes. No geometry, no animation.
      const paintDetailHover = (target: NodeSingular, fromSlot = false) => {
        clearDetailHover();
        // A muted ingress object only shows its hover card.
        if (target.hasClass(INGRESS_IDLE_CLASS)) return;
        // A container (open VPC, zone, region) is a frame: the pointer
        // crossing it lights nothing. An open VPC lights from its slot.
        if (!fromSlot && target.isParent() && target.children(":visible").nonempty()) return;
        if (target.hasClass("Vpc") && !target.hasClass("peer-vpc")) {
          hoverVpcRef.current = target.id();
          syncIngressIdle();
        }
        if (detailHeldRef.current) {
          if (detailColoured(target)) {
            target.addClass("hovered");
            detailHoverRef.current = [target];
          }
          return;
        }
        const lit = detailLit(target, "hover");
        if (!lit) return;
        const scene = sceneRef.current;
        scene.setRouteFocus("hover", lit.pairs);
        scene.setGroupFocus("hover", detailGroups(lit.ids));
        scene.setObjectsLit("hover", lit.ids, target.id(), lit.peers);
        const touched: NodeSingular[] = [];
        cy.batch(() => {
          for (const id of lit.ids) {
            const n = cy.getElementById(id) as NodeSingular;
            if (n.empty() || !detailColoured(n)) continue;
            n.addClass(id === target.id() ? "hovered" : lit.peers.has(id) ? `acct-path-hot ${LIT_PEER_CLASS}` : "acct-path-hot");
            touched.push(n);
          }
        });
        detailHoverRef.current = touched;
      };

      cy.on("mouseover", "node", (evt) => {
        const over = evt.position;
        // A tucked or unrevealed row is not on screen. The card under it is.
        const under = evt.target as NodeSingular;
        if (under.hasClass(DETAIL_INGRESS_CLASS) && !under.hasClass(INGRESS_IDLE_CLASS)) {
          ingressHot = true;
          setCursor(true);
        }
        if (under.hasClass("card-tucked") || under.hasClass(INGRESS_OFF_CLASS)) {
          if (over) syncCardHot(over.x, over.y);
          return;
        }
        if (under.hasClass("tray-card")) hoverRowRef.current = under;
        showTooltip(under, evt.renderedPosition);
        // Path lighting is off outside the open card's cards.
        if (!rowHoverAllowed(under)) {
          if (over) syncCardHot(over.x, over.y);
          return;
        }
        if (over) syncCardHot(over.x, over.y);
        // Nothing to highlight while a re-layout is animating: the colour would
        // chase nodes that are still travelling to their places.
        if (relayoutingRef.current) return;
        const target = evt.target as NodeSingular;
        // Account view: the hovered object's whole path, colour only.
        if (!boardModeRef.current) {
          paintDetailHover(target);
          return;
        }
        // Overview tray: the tier walk, in the row's own orange. No dimming and
        // no geometry change. One batch swaps the previous path so the board
        // does not flash. A click owns the colours until it is cleared, so
        // hover does not repaint while a row is selected.
        if (target.hasClass("tray-card") && !traySelectRef.current) {
          // An ingress row lights while the pointer is on it. Its walk does not
          // release the left side, so the row is never hidden under the pointer.
          restoreTrayHover = false;
          overviewHoverKindRef.current = "row";
          cardHoverKeyRef.current = null;
          const region = regionOf(target);
          const tier = tierOfRow(String(target.data("nodeLabel") ?? ""), String(target.data("tgwMode") ?? ""), region || undefined);
          if (tier) {
            revealOnHover(revealRule("object", tier, "hover"), accountIdOf(target), new Set(region ? [region] : []));
          } else if (!target.hasClass(LEFT_RESERVE_CLASS)) {
            releaseHoverLeftRef.current();
          }
          const lit = objectLit(target, "hover");
          paintOverviewHover(lit?.ids ?? new Set(), target.id(), lit?.sources ?? null, lit?.protectSources ?? null);
        } else if (target.hasClass("tray-card")) {
          if (GlobalViewProtectedRouteRule.hoverOverSelection && boardModeRef.current) {
            const lit = objectLit(target, "hover");
            if (lit?.protectSources) paintProtectOverlay(lit.protectSources);
          }
          return;
        }
        const isPackage = isBoard(target) && !target.hasClass("tray-card");
        if (target.hasClass("tray-card")) {
          // Colour was applied above. Skip the board-wide dim.
        } else if (isPackage) {
          // Board focus: it keeps to the fixed board wiring.
          // Everything unrelated dims, and this object's wiring lights up
          // along the board -- the shared band for a neighbouring row, via the
          // central bus for anything further away.
          const id = target.id();
          // The whole path this object sits on stays at full strength: walking the
          // board links reaches the customer gateway behind a VGW, the TGW that owns
          // it, and that TGW's shared copies. Peerings are one hop only -- a peer's
          // own peers are not part of this path. Everything else dims.
          //
          // Ownership is the one relation that is NOT walked both ways. Climbing it
          // (a shared copy -> the account that owns it) must not then descend it: a
          // shared copy's path is its owner and what hangs off the owner, never the
          // OTHER accounts the same TGW is shared into. Coming the other way -- from
          // the owner, or in from a gateway -- every shared copy is on the path.
          const path = new Set<string>([id]);
          const queue: { node: NodeSingular; climbed: boolean }[] = [
            { node: target, climbed: false },
          ];
          while (queue.length) {
            const { node: n, climbed } = queue.shift()!;
            n.connectedEdges(".board-link").forEach((e) => {
              const own = e.data("linkKind") === "own";
              // An ownership link is stored shared-copy -> owner, so leaving by its
              // source end is climbing and leaving by its target end is descending.
              const climbing = own && e.source().id() === n.id();
              if (climbed && own && !climbing) return;
              const m = (e.source().id() === n.id() ? e.target() : e.source()) as NodeSingular;
              if (path.has(m.id())) return;
              path.add(m.id());
              queue.push({ node: m, climbed: climbing });
            });
          }
          const boardNodes = cy.nodes(BOARD_SEL);
          const full = boardNodes
            .filter((n) => path.has(n.id()))
            .union(target.connectedEdges(".chip-link").connectedNodes())
            .union(target);
          const dim = boardNodes.difference(full);
          const routes = sceneRef.current.nodes(".chip-route").filter((n) => {
            const a = n.data("a") as string;
            const b = n.data("b") as string;
            return path.has(a) && path.has(b);
          });
          // The previous object's focus is swapped for this one inside a single
          // batch: releasing it first and re-dimming after left one frame with the
          // whole board lit, which read as a blink when sweeping across chips.
          cy.batch(() => {
            clearHoverStyle(id);
            cy.elements(".chip-dim").difference(dim).removeClass("chip-dim");
            for (const n of sceneRef.current.nodes(".chip-route-on")) if (!routes.includes(n)) n.removeClass("chip-route-on");
            dim.addClass("chip-dim");
            for (const n of routes) n.addClass("chip-route-on");
            target.addClass("hovered");
          });
          chipHoverRef.current = true;
        }
      });
      cy.on("mouseout", "node", (evt) => {
        const target = evt.target as NodeSingular;
        if (hoverRowRef.current === target) hoverRowRef.current = null;
        if (target.hasClass(DETAIL_INGRESS_CLASS)) {
          ingressHot = false;
          setCursor(false);
        }
        sceneRef.current.setGroupFocus("hover", null);
        sceneRef.current.setRouteFocus("hover", null);
        // A card's hover card opened by this same move stays.
        if (!cardTipRef.current) hideHoverCard();
        // A tray path is lit only while the pointer is on that row. Leaving it
        // for a gap, a non-object, or off the board restores the click path
        // (or clears the hover when nothing is clicked). The board box does
        // not keep the last hover. The restore waits one turn so a move onto
        // another row can cancel it and swap paths in one pass.
        if (target.hasClass("tray-card")) {
          if (chipHoverRef.current) {
            restoreTrayHover = true;
            const leftAt = evt.position;
            queueMicrotask(() => {
              if (!restoreTrayHover || !chipHoverRef.current) return;
              const pos = pointerPosRef.current ?? leftAt;
              // Off a row onto its region (or the body) of an open card: that
              // region's hover, or nothing.
              if (pos && !traySelectRef.current) {
                const card = pickTightest(sceneRef.current.nodes(".core-card"), pos.x, pos.y);
                if (card && card.data("open") === true) {
                  followSharedCard(pos.x, pos.y);
                  return;
                }
              }
              const globalHit = pos && !traySelectRef.current ? globalRegionAt(pos.x, pos.y) : null;
              if (globalHit) {
                paintGlobalRegionHover(globalHit);
                return;
              }
              const ingressHit = pos && !traySelectRef.current ? ingressRegionAt(pos.x, pos.y) : null;
              if (ingressHit) {
                paintIngressRegionHover(ingressHit);
                return;
              }
              const scope = pos ? tgwCardScope(pos.x, pos.y) : null;
              if (pos && !traySelectRef.current && scope?.tier === "shared") {
                paintSharedCardHover(scope);
                return;
              }
              if (
                pos &&
                onIngressSide(pos.x) &&
                lbHoverRef.current &&
                !coreRef.current.primary &&
                !traySelectRef.current &&
                !(cardHoverKeyRef.current ?? "").startsWith("global|")
              ) {
                // Over the ingress table: the reveal stays, the colour goes. Off a
                // row of a global region card, the reveal from before it returns.
                restoreTrayHover = false;
                cy.batch(() => {
                  clearHoverStyle();
                  if (beforeGlobalRef.current.active && !globalRegionAt(pos.x, pos.y)) leaveGlobalRegion();
                  else clearChipHover(true);
                });
                return;
              }
              restoreTrayHover = false;
              cy.batch(() => {
                clearHoverStyle();
                clearChipHover();
              });
            });
            return;
          }
          if (inlineStyledRef.current.delete(target)) target.removeStyle(HOVER_STYLE_PROPS);
          target.removeClass("hovered");
          if (protectOverlayRef.current) paintProtectOverlay(null);
          return;
        }
        // Board focus is sticky: leaving an object for the gap between objects
        // keeps the current path lit. It is released by the mousemove handler
        // below, once the pointer is off the board altogether.
        if (chipHoverRef.current && isBoard(target)) return;
        clearDetailHover();
        clearHoverStyle();
      });
      // Release the chip focus when the pointer leaves the board's outer box, so
      // everything is lit again while the mouse is off to the side of the board.
      cy.on("mousemove", (evt) => {
        const p = evt.position;
        pointerPosRef.current = { x: p.x, y: p.y };
        syncCardTip(p.x, p.y, evt.renderedPosition);
        syncCardHot(p.x, p.y);
        syncCardChrome(p.x, p.y);
        if (!chipHoverRef.current) return;
        // On a row, as Cytoscape sees it, nothing is left: the geometry below
        // stops short of Cytoscape's hit area at a row's edge.
        if (hoverRowRef.current && !hoverRowRef.current.removed()) return;
        const box = chipBoxRef.current;
        if (!box) return;
        if (p.x >= box.x1 && p.x <= box.x2 && p.y >= box.y1 && p.y <= box.y2) return;
        if (overIngress(cy, sceneRef.current, p.x, p.y)) return;
        if (lbHoverRef.current && onIngressSide(p.x)) return;
        cy.batch(() => {
          clearHoverStyle();
          clearChipHover();
        });
      });
      cy.on("viewport", () => overflowCheckRef.current());
      cy.on("pan zoom", () => {
        sceneRef.current.setSecurityHover(null);
        clearDetailHover();
        clearHoverStyle();
        clearCardHot();
        hideHoverCard();
      });
    },
    [clearSelection, onSelect, selectNode, focusAccount, setPrimaryIngress, toggleCollapse, flipCollapse, applyVisibility, placeAccountAnimated, resetHoverNow, clearChipHover, clearCardHot, paintCardId, pinnedCard, runLayout, arrange, placeNow, placeCoreAnimated, hideLoadBalancers, syncLoadBalancers, hideHoverCard, litFor, objectLit, cardLit, setRevealRefs, detailLit, detailGroups, clearDetailHover],
  );

  // A theme change repaints the board layer; the stylesheet follows its memo.
  useEffect(() => {
    layerRef.current?.setPalette(palette);
  }, [palette]);
  useEffect(() => {
    layerRef.current?.setFont(font);
  }, [font]);


  useEffect(
    () => () => {
      layerRef.current?.destroy();
      layerRef.current = null;
      wheelDetachRef.current();
      wheelDetachRef.current = () => {};
      scrollRef.current?.detach();
      scrollRef.current = null;
    },
    [],
  );

  useEffect(() => {
    if (searchRef.current === searchQuery) return;
    searchRef.current = searchQuery;
    searchDismissedRef.current = false;
    applySearch();
  }, [searchQuery, applySearch]);

  // A filter change re-lays out the overview in place. The focused view ignores
  // the filter; applyVisibility reapplies it on the way back.
  useEffect(() => {
    if (sharedFilterRef.current === sharedAccountFilter) return;
    sharedFilterRef.current = sharedAccountFilter;
    const cy = cyRef.current;
    if (!cy || cy.nodes().empty() || !boardModeRef.current) return;
    clearSelection();
    hideLoadBalancers();
    cardPinKeyRef.current = null;
    dropIsolate();
    // A shared or VPCs-only card of an account that is now hidden cannot stay open.
    const root = coreRef.current.primary?.root;
    if (root && sharedAccountFilter) {
      const [, tier, accountId] = root.split("|");
      const narrowed = tier === SHARED_TIER_TITLE || tier === VPC_ONLY_TIER_TITLE;
      if (narrowed && !sharedAccountFilter.has(accountId)) coreRef.current = NO_CORE_CARDS;
    }
    applyVisibility();
    runLayout(true);
  }, [sharedAccountFilter, clearSelection, hideLoadBalancers, applyVisibility, runLayout, dropIsolate]);

  // Re-initialize whenever the data set changes.
  useEffect(() => {
    if (!cyRef.current) return;
    const timer = window.setTimeout(initView, 0);
    return () => window.clearTimeout(timer);
  }, [elements, initView]);

  // Keep the board filling whatever space the canvas has. Opening or closing a
  // panel, dragging a panel edge, and a window resize all wait until the box
  // is quiet for two frames, then lay out once and fit. runLayout(false)
  // places nodes immediately. A re-fit alone is not enough: the chipset board
  // picks its column count from the space available, so it has to be rebuilt
  // against the new width or it ends up letterboxed.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let outer = 0;
    let inner = 0;
    // Rebuilding is expensive and visible, so it only happens when the box really
    // changed size. Re-running it on an unchanged box is how a resize turns into a
    // loop: anything the rebuild itself disturbs comes straight back here.
    let seenW = 0;
    let seenH = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(outer);
      cancelAnimationFrame(inner);
      // Two frames of quiet. A snap that notifies twice, and a drag that keeps
      // reporting widths, collapse into the one layout for the size that stuck.
      outer = requestAnimationFrame(() => {
        inner = requestAnimationFrame(() => {
          const cy = cyRef.current;
          if (!cy) return;
          const w = el.clientWidth;
          const h = el.clientHeight;
          if (w === seenW && h === seenH) return;
          seenW = w;
          seenH = h;
          cy.resize();
          layerRef.current?.finish();
          layerRef.current?.resize();
          // The rebuild throws away the wiring the focus had lit, so let the focus go
          // with it instead of leaving the board dimmed around nothing.
          clearChipHover();
          runLayout(false);
        });
      });
    });
    observer.observe(el);
    return () => {
      cancelAnimationFrame(outer);
      cancelAnimationFrame(inner);
      observer.disconnect();
    };
  }, [clearChipHover, runLayout]);

  // Animate a light dashed "traffic flow" along the active route links (the
  // reveal edges shown when a subnet or TGW route table is selected). We march
  // the dash pattern by decrementing line-dash-offset each frame so it flows from
  // source to target (arrow direction). Only edges that are currently visible and
  // not faded are animated; physical/backbone links are untouched.
  // The loop runs only while there are dashed edges to move (solid
  // `acct-lit-edge` lines are left out) and at a capped rate: each step
  // restyles edges, which makes Cytoscape and the board layer redraw.
  const startRevealFlow = useRef<() => void>(() => {});
  useEffect(() => {
    let rafId = 0;
    let offset = 0;
    let last = 0;
    const FLOW_SPEED = 0.03; // dash units per millisecond
    const FRAME_MS = 1000 / 30;
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const moving = () => revealRef.current?.filter((e) => !e.hasClass("acct-lit-edge"));
    const tick = (now: number) => {
      rafId = 0;
      const active = cyRef.current ? moving() : undefined;
      if (!active || active.empty() || still?.matches) return;
      const dt = now - last;
      if (dt >= FRAME_MS - 1) {
        offset -= Math.min(dt, 100) * FLOW_SPEED;
        last = now;
        active.style("line-dash-offset", offset);
      }
      rafId = requestAnimationFrame(tick);
    };
    startRevealFlow.current = () => {
      if (rafId) return;
      last = performance.now();
      rafId = requestAnimationFrame(tick);
    };
    return () => {
      cancelAnimationFrame(rafId);
      startRevealFlow.current = () => {};
    };
  }, []);

  useImperativeHandle(ref, () => ({
    collapseAll: () => setAllCollapsed(true),
    fit: fitToScreen,
    focusAccount,
    showAllTgws,
  }));

  // Memoized so that hover state (which changes on every mouseover/mouseout)
  // re-renders only the tooltip below, never the canvas: re-rendering
  // CytoscapeComponent makes it re-diff the whole element list on each event.
  const canvas = useMemo(
    () => (
      <CytoscapeComponent
        elements={elements}
        stylesheet={stylesheet}
        cy={handleCy}
        style={CANVAS_STYLE}
        className={CANVAS_CLASS}
      />
    ),
    [elements, stylesheet, handleCy],
  );

  return (
    <div
      className={ready ? "graph-container is-ready" : "graph-container"}
      ref={containerRef}
      // Leaving the canvas entirely (into a side panel, the toolbar or off the
      // window) counts as leaving the board: drop the sticky chip focus.
      onMouseLeave={() => {
        launchResetRef.current();
        resetHoverNow();
        hideHoverCard();
      }}
    >
      {canvas}
      {!ready && <BoardSkeleton />}
      {ready && (
        <div className="canvas-prompts">
          <MagnifierTile on={lensOn} onToggle={() => setLensOn((on) => !on)} />
          {ready && !overview && (
            <button
              type="button"
              className="fit-prompt"
              aria-label="Return to global view"
              title="Return to global view"
              onClick={returnToOverview}
            >
              <span className="fit-prompt-icon">
                <ReturnGlyph />
              </span>
            </button>
          )}
          {sharedAccountFilter && onResetFilter && (
            <button type="button" className="fit-prompt" aria-label="Reset filter" title="Reset filter" onClick={onResetFilter}>
              <span className="fit-prompt-icon">
                <ResetFilterGlyph />
              </span>
            </button>
          )}
          {overview && isolated && (
            <button type="button" className="fit-prompt" aria-label="Exit isolate" title="Back to the whole board (Esc)" onClick={exitIsolate}>
              <span className="fit-prompt-icon">
                <ReturnGlyph />
              </span>
            </button>
          )}
          {overview && !isolated && cardOpen && (
            <button type="button" className="fit-prompt" aria-label="Isolate open card" title="Isolate the open card" onClick={enterIsolate}>
              <span className="fit-prompt-icon">
                <IsolateGlyph />
              </span>
            </button>
          )}
          {fitPrompt && (
            <button type="button" className="fit-prompt" aria-label="Fit to Screen" title="Fit to Screen" onClick={fitToScreen}>
              <span className="fit-prompt-icon">
                <FitGlyph />
              </span>
            </button>
          )}
        </div>
      )}
      {hover && (
        <div className="hover-card" ref={hoverCardRef} style={hoverCardStyle(hover)}>
          <div className="hover-title">{hover.title}</div>
          <table>
            <tbody>
              {hover.rows.map(([k, v]) => (
                <tr key={k}>
                  <td className="hover-key">{k}</td>
                  <td>{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
});

// The filter funnel, struck through.
function ResetFilterGlyph() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <path d="M3 4.5h14l-5.25 6.25v4.75l-3.5-1.75v-3L3 4.5Z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M2.5 2.5l15 15" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

export default TopologyGraph;
