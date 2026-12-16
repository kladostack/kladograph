// The ingress map: what IngressMapModal draws for one clicked object of the
// account view's ingress column. Its VPC view holds the clicked kind's
// resources one by one with their direct relatives, every VPC of the account
// view's row, and one of those VPCs open. Its own layout (layoutIngressMap)
// flows the resources left to right in rows, puts the VPC row under them
// with the open VPC centred on the backbone, and the open VPC under that. It
// reuses the account view's VPC interior; ingressMapLit.ts lights it.

import type { Core, ElementDefinition, NodeSingular } from "cytoscape";
import type { GraphNode } from "../../types";
import { INGRESS_TILE, VPC_ICON_SIZE, VPC_TILE_PAD } from "../../style";
import {
  ACCOUNT_LINES,
  GROUP_ACCOUNT_CLASS,
  GROUP_CLASS,
  GROUP_REGION_CLASS,
  ROUTE_LIT_CLASS,
  TIER_BAND_CLASS,
  regionIndexOf,
  runs,
} from "./accountBoard";
import { INGRESS_ROW_SEL, type BoardScene } from "./boardScene";
import {
  DETAIL_INGRESS_CLASS,
  DetailViewIngressRule,
  detailIngressGroups,
  ingressLinkAllowed,
  partsOf,
  SHIELD_LABEL,
  SHIELD_OTHER,
  type DetailIngressContainer,
  type DetailIngressGroup,
  type DetailIngressKind,
  type DetailIngressRow,
  type DetailIngressStartRef,
} from "./detailIngress";
import type { IngressMapLink, IngressMapRel, IngressMapTab } from "./ingressMapLit";
import type { DetailIngressLitKind } from "./litRules";
import {
  INGRESS_BOX_PAD,
  INGRESS_ROW_GAP,
  TRACE_W,
  VIA_D,
  PEER_ACCOUNT_PAD,
  VPC_NAME_LINE,
  VPC_REGION_PAD,
  VPC_SLOT_W,
  packInteriors,
  wireVpcInterior,
} from "./layout";

// What a click on each kind brings with its own resources: the web ACLs
// and Shield that protect them, or the resources a protector protects.
// Only resources of the column object's scope (the focus VPC's members)
// count as protected ones.
export type IngressMapKind = DetailIngressKind | "Shield";
export const IngressMapViewContents: Record<IngressMapKind, { protectors: boolean; protectedOnes: boolean }> = {
  LoadBalancer: { protectors: true, protectedOnes: false },
  ApiGateway: { protectors: true, protectedOnes: false },
  CloudFront: { protectors: true, protectedOnes: false },
  WafRegional: { protectors: false, protectedOnes: true },
  WafGlobal: { protectors: false, protectedOnes: true },
  Shield: { protectors: false, protectedOnes: true },
};

// Class of a resource node in the map: its name under its tile, no badge.
export const INGRESS_MAP_RES_CLASS = "imap-res";
// A VPC with no subnet: muted, nothing to open, not clickable.
export const MAP_OFF_CLASS = "imap-off";
// Every VPC of the map: the open one draws no box of its own.
export const MAP_VPC_CLASS = "imap-vpc";
// A collapsed VPC on a lit peering: outlined, not filled.
export const MAP_PEER_CLASS = "imap-peer";

// The ingress rows of the graph, as the column reads them.
export function readIngressRows(cy: Core): DetailIngressRow[] {
  const props = (n: NodeSingular) => ((n.data("node") as GraphNode | null)?.properties ?? {}) as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === "string" ? v : "");
  return cy.nodes(INGRESS_ROW_SEL).map((n) => ({
    id: n.id(),
    label: String(n.data("nodeLabel") ?? ""),
    accountId: text(props(n)["accountId"]),
    region: text(props(n)["region"]),
    name: String(n.data("displayLabel") ?? n.id()),
    lbVpc: (n.data("lbVpc") as string | null | undefined) ?? null,
    lbSubnets: (n.data("lbSubnets") as string[] | undefined) ?? [],
    apiVpcs: (n.data("apiVpcs") as string[] | undefined) ?? [],
    endpointType: text(props(n)["endpointType"]) || null,
    protectedIds: (n.data("protectedIds") as string[] | undefined) ?? [],
    shieldTier: (n.data("shieldTier") as string | undefined) ?? null,
  }));
}

// The backing graph node of each ingress row (the detail window reads it).
export function readIngressNodes(cy: Core): Record<string, GraphNode> {
  const out: Record<string, GraphNode> = {};
  cy.nodes(INGRESS_ROW_SEL).forEach((n) => {
    const node = n.data("node") as GraphNode | null | undefined;
    if (node) out[n.id()] = node;
  });
  return out;
}

const kindOfGroup = (g: DetailIngressGroup): IngressMapKind => (g.label === SHIELD_LABEL ? "Shield" : (g.kind as DetailIngressKind));

// The column rule row a resource belongs to (none for a Shield).
const ruleOf = (r: DetailIngressRow) =>
  DetailViewIngressRule.find((rule) =>
    r.label === "WafWebAcl" ? rule.kind === (r.region ? "WafRegional" : "WafGlobal") : rule.label === r.label,
  );

const isProtector = (r: DetailIngressRow) => r.label === "WafWebAcl" || r.label === SHIELD_LABEL;

// Map order: each kind, its Shield right after it.
const ORDER = ["LoadBalancer", "Shield|LoadBalancer", "ApiGateway", "WafRegional", "CloudFront", "Shield|CloudFront", "WafGlobal", `Shield|${SHIELD_OTHER}`];
const orderKey = (r: DetailIngressRow) => (r.label === SHIELD_LABEL ? `Shield|${r.shieldTier ?? SHIELD_OTHER}` : (ruleOf(r)?.kind ?? ""));

// One group per resource of the map. `clicked` is the column object,
// `column` every object of the column (the scope of protected ones).
export function ingressMapGroups(
  clicked: DetailIngressGroup,
  column: readonly DetailIngressGroup[],
  rows: readonly DetailIngressRow[],
): DetailIngressGroup[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const base = clicked.members.map((id) => byId.get(id)).filter((r): r is DetailIngressRow => !!r);
  const want = IngressMapViewContents[kindOfGroup(clicked)];
  const picked = new Map(base.map((r) => [r.id, r]));
  const baseIds = new Set(base.map((r) => r.id));
  const account = base[0]?.accountId;
  if (want.protectors) {
    for (const r of rows) {
      if (r.accountId !== account || !isProtector(r)) continue;
      if ((r.protectedIds ?? []).some((id) => baseIds.has(id))) picked.set(r.id, r);
    }
  }
  if (want.protectedOnes) {
    const scope = new Set(column.flatMap((g) => g.members));
    const guarded = new Set(base.flatMap((r) => [...(r.protectedIds ?? [])]));
    for (const id of guarded) {
      const r = byId.get(id);
      if (r && scope.has(id) && !isProtector(r)) picked.set(id, r);
    }
  }
  return resourceGroups([...picked.values()], byId);
}

// Every ingress resource of one account, one group each (the Account view).
export function ingressMapAccountGroups(rows: readonly DetailIngressRow[], accountId: string): DetailIngressGroup[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const own = rows.filter((r) => r.accountId === accountId && (r.label === SHIELD_LABEL || !!ruleOf(r)));
  return resourceGroups(own, byId);
}

// One group per resource, in map order; `protects` counts only shown ones.
function resourceGroups(picked: readonly DetailIngressRow[], byId: ReadonlyMap<string, DetailIngressRow>): DetailIngressGroup[] {
  const list = [...picked].sort(
    (a, b) => ORDER.indexOf(orderKey(a)) - ORDER.indexOf(orderKey(b)) || a.name.localeCompare(b.name),
  );
  const shown = new Set(list.map((r) => r.id));
  return list.map((r): DetailIngressGroup => {
    const protects = (r.protectedIds ?? []).filter((id) => shown.has(id) && id !== r.id);
    if (r.label === SHIELD_LABEL) {
      const kind = r.shieldTier === "LoadBalancer" || r.shieldTier === "CloudFront" ? r.shieldTier : SHIELD_OTHER;
      const container: DetailIngressContainer = kind === "LoadBalancer" ? "regional" : "global";
      return {
        kind,
        id: r.id,
        label: SHIELD_LABEL,
        title: r.name,
        container,
        members: [r.id],
        names: [r.name],
        regions: [...new Set(protects.map((id) => byId.get(id)?.region ?? "").filter((x) => x))].sort(),
        tier: "IngressShield",
        parts: [],
        protects,
      };
    }
    const rule = ruleOf(r)!;
    return {
      kind: rule.kind,
      id: r.id,
      label: rule.label,
      title: r.name,
      container: rule.container,
      members: [r.id],
      names: [r.name],
      regions: r.region ? [r.region] : [],
      tier: rule.tier,
      parts: partsOf(rule, [r]),
      protects,
    };
  });
}

// The clicked column object, as the map rebuilds it for any VPC.
export interface IngressMapSource {
  // The column object's kind and label (a Shield is told apart by label).
  kind: string;
  label: string;
  accountId: string;
  rows: readonly DetailIngressRow[];
}

// The map's resources for one open VPC: the column the account view would
// show with that VPC in focus, the clicked kind's object in it, and that
// object's resources and relatives. None when the VPC has no such object.
export function ingressMapGroupsFor(src: IngressMapSource, vpcId: string, region: string): DetailIngressGroup[] {
  const column = detailIngressGroups(src.rows, src.accountId, { tgwOpen: true, focusVpc: { id: vpcId, region } });
  const clicked = column.find((g) => g.kind === src.kind && g.label === src.label);
  return clicked ? ingressMapGroups(clicked, column, src.rows) : [];
}

// Transient classes of the account view that must not follow an element
// into the map.
const STATE_CLASSES = new Set([
  "highlighted",
  "hovered",
  "acct-path-hot",
  "lit-self",
  "lit-path",
  "lit-peer",
  "hover-self",
  "faded",
  "dimmed",
  "chip-dim",
  "tray-quiet",
  "acct-lit-edge",
  "ingress-idle",
  "reveal-on",
]);

const cleanClasses = (classes: string | string[] | undefined) =>
  (Array.isArray(classes) ? classes : String(classes ?? "").split(/\s+/)).filter((c) => c && !STATE_CLASSES.has(c)).join(" ");

// A VPC name on the map is at most this many characters (the hover card has
// it whole), so every VPC fits one fixed cell of the VPCBelt.
export const MAP_VPC_NAME_MAX = 18;
// Two lines at most (name, first CIDR, "+N" for more), one height for all.
export function mapVpcLabel(label: string): string {
  const [name = "", first, ...rest] = label.split("\n");
  const short = name.length > MAP_VPC_NAME_MAX ? `${name.slice(0, MAP_VPC_NAME_MAX - 1)}…` : name;
  if (first === undefined) return short;
  return `${short}\n${first}${rest.length > 0 ? ` +${rest.length}` : ""}`;
}

// The map's VPC elements: every VPC of the row with its region, zones,
// subnets and gateways, and the edges between them (peerings included). A
// VPC with no subnet is muted.
export function ingressMapElements(cy: Core, vpcIds: readonly string[]): ElementDefinition[] {
  const vpcs = cy.collection();
  for (const id of vpcIds) vpcs.merge(cy.getElementById(id));
  if (vpcs.empty()) return [];
  // No gateways: the map is VPCs, zones, subnets and ingress objects.
  let nodes = vpcs.union(vpcs.parent()).union(vpcs.descendants());
  nodes = nodes.filter(
    (n) => !n.hasClass("chip-deco") && !n.hasClass(DETAIL_INGRESS_CLASS) && !n.hasClass("NatGateway") && !n.hasClass("InternetGateway"),
  );
  const ids = new Set(nodes.map((n) => n.id()));
  const out: ElementDefinition[] = nodes.map((n) => {
    // Another account's peer VPC has no subnets here, and still takes a click.
    const off = n.hasClass("Vpc") && !n.hasClass("peer-vpc") && (n as NodeSingular).descendants(".Subnet").empty();
    const classes = cleanClasses(n.classes() as unknown as string[]);
    const data = { ...n.data() };
    if (n.hasClass("Vpc")) {
      data.fullLabel = data.displayLabel;
      data.displayLabel = mapVpcLabel(String(data.displayLabel ?? n.id()));
    }
    // A map VPC draws no box of its own: the layout's `Subnets` box frames it.
    const vpc = n.hasClass("Vpc") ? `${classes} ${MAP_VPC_CLASS}` : classes;
    return { group: "nodes", data, classes: off ? `${vpc} ${MAP_OFF_CLASS}` : vpc };
  });
  nodes.connectedEdges().forEach((e) => {
    if (!ids.has(e.source().id()) || !ids.has(e.target().id()) || e.hasClass("temp-peer")) return;
    out.push({ group: "edges", data: { ...e.data() }, classes: cleanClasses(e.classes() as unknown as string[]) });
  });
  return out;
}

// One node per resource group.
export function ingressMapResourceElements(
  groups: readonly DetailIngressGroup[],
  nodes: Readonly<Record<string, GraphNode>>,
): ElementDefinition[] {
  return groups.map((g, i) => ({
    group: "nodes",
    data: {
      id: g.id,
      nodeLabel: g.label,
      displayLabel: g.title,
      ingressOrder: i,
      ingressBeside: null,
      ingressKind: g.kind,
      ingressContainer: g.container,
      ingressRegions: g.regions,
      ingressTier: g.tier,
      ingressGroup: g,
      node: nodes[g.id] ?? { id: g.id, label: g.label, properties: { name: g.title } },
    },
    classes: `acct-obj ${DETAIL_INGRESS_CLASS} ${INGRESS_MAP_RES_CLASS}`,
    selectable: false,
  }));
}

// Opens one VPC of the map and collapses the rest (no toggles here).
export function setMapOpenVpc(cy: Core, vpcId: string): void {
  cy.batch(() => {
    cy.nodes(".Vpc").forEach((v) => {
      const open = v.id() === vpcId;
      v.data("collapsed", !open);
      v.descendants().style("display", open ? "element" : "none");
    });
  });
}

// ---- Layout -------------------------------------------------------------
//
// Top down, around one backbone at x = 0:
// 1. Ingress rows. The resources flow left to right (kind, then region,
//    then name) and wrap at the page width; every row is one line of
//    objects. A kind box (its title as the label) holds a region box per
//    region; a kind that wraps continues in a new box on the next row.
//    Under each row a row line runs to the backbone.
// 2. The VPC row: the account view's order, shifted so the open VPC is on
//    the backbone. A VPC connection line above it, one lead per VPC.
// 3. The open VPC, centred on the backbone.
// The backbone is ONE line, from the first row line to the top of the open
// VPC's icon. Every second row lies on a band. Every relation is a route
// lit along that wiring.

// Account view: which lit kinds get a route lit to the row VPCs that own
// them. `always` kinds (public APIs, distributions) would reach every VPC
// and say nothing; they connect through their protection routes.
export const IngressMapAccountViewVpcLink: Record<DetailIngressLitKind, "owned" | "none"> = {
  LoadBalancer: "owned",
  ApiPrivate: "owned",
  ApiPublic: "none",
  WafRegional: "none",
  CloudFront: "none",
  WafGlobal: "none",
  Shield: "none",
};

// Whether an ingress object has an Account view route lit to one VPC.
export function accountViewVpcLink(group: DetailIngressGroup, vpcId: string): boolean {
  return group.parts.some((p) => IngressMapAccountViewVpcLink[p.litKind] === "owned" && p.vpcs.includes(vpcId));
}

// Kinds left to right, in the direction of traffic: a protector before what
// it protects, CloudFront before the regional entry points, an API gateway
// before the load balancers it may integrate with. A Shield is keyed by
// what it protects.
export const IngressMapViewTierOrder: readonly string[] = [
  "WafGlobal",
  "Shield|CloudFront",
  "CloudFront",
  "WafRegional",
  "Shield|LoadBalancer",
  "ApiGateway",
  "LoadBalancer",
  `Shield|${SHIELD_OTHER}`,
];

const KIND_PAD = 12;
// Room at the top of a kind box for its label, over the region boxes.
const KIND_HEAD = 22;
const KIND_GAP = 22;
const REGION_GAP = 10;
// Room for a resource's name under its tile, wider than the tile.
const NAME_ROOM = 24;
const COL_STEP_GAP = 12;
// Name bottom to the region box's edge, and the kind box to the row line.
const NAME_TO_BOX = 6;
const LINE_GAP = 12;
const ROW_GAP = 26;
// The VPC connection line above the VPC row's region rectangles.
const VPC_LINE_RISE = 16;
const VPC_GAP = 40;
// The VPC row's rectangles to the open VPC's box.
const OPEN_GAP = 44;
// How far a band reaches past the page on either side.
const BAND_MARGIN = 24;

type Points = [number, number][];

export interface IngressMapLayout {
  // The route lits by relation, for ingressMapLit.
  links: IngressMapLink[];
  // A subnet -> its VPC.
  vpcOf: Map<string, string>;
  // VPCs drawn as collapsed tiles.
  collapsed: Set<string>;
  // The VPC row for the VPCBelt: each VPC's place, in row order, and the
  // row's box (model units). Null with no VPC.
  belt: { ids: string[]; centres: number[]; box: { x1: number; y1: number; x2: number; y2: number } } | null;
}

const tierKey = (n: NodeSingular) =>
  n.data("nodeLabel") === SHIELD_LABEL ? `Shield|${String(n.data("ingressKind") ?? SHIELD_OTHER)}` : String(n.data("ingressKind") ?? "");
const tierTitle = (key: string) =>
  key.startsWith("Shield|") ? "AWS Shield" : (DetailViewIngressRule.find((r) => r.kind === key)?.title ?? key);
const containerOf = (n: NodeSingular) =>
  n.data("ingressContainer") === "global" ? "global" : (((n.data("ingressRegions") as string[] | undefined) ?? [])[0] ?? "");
const regionProp = (n: NodeSingular) => {
  const v = ((n.data("node") as GraphNode | null)?.properties ?? {})["region"];
  return typeof v === "string" ? v : "";
};
const nameOf = (n: NodeSingular) => String(n.data("displayLabel") ?? n.id());
const byContainer = (a: string, b: string) => (a === "global" ? 1 : b === "global" ? -1 : a.localeCompare(b));

// The flow order of the resources: kind, region (global last), name.
export function ingressFlowOrder(res: readonly NodeSingular[]): NodeSingular[] {
  const k = (n: NodeSingular) => IngressMapViewTierOrder.indexOf(tierKey(n));
  return [...res].sort((a, b) => k(a) - k(b) || byContainer(containerOf(a), containerOf(b)) || nameOf(a).localeCompare(nameOf(b)));
}

// One row of the flow: the objects' centres and the boxes around their runs.
interface FlowBox {
  key: string;
  x1: number;
  x2: number;
}
interface FlowRow {
  objects: { node: NodeSingular; x: number }[];
  kinds: (FlowBox & { regions: FlowBox[] })[];
}

// Flows the resources left to right from x0, wrapping before x0 + width.
// Each row starts with at least one object.
export function flowIngress(items: readonly NodeSingular[], x0: number, width: number): FlowRow[] {
  const stepX = INGRESS_TILE + NAME_ROOM + COL_STEP_GAP;
  const close = INGRESS_BOX_PAD + KIND_PAD;
  const rows: FlowRow[] = [];
  let row: FlowRow | null = null;
  let x = x0;
  const shut = () => {
    if (!row || row.kinds.length === 0) return;
    const kind = row.kinds[row.kinds.length - 1];
    const region = kind.regions[kind.regions.length - 1];
    region.x2 = x + INGRESS_BOX_PAD;
    kind.x2 = region.x2 + KIND_PAD;
  };
  for (const n of items) {
    const k = tierKey(n);
    const c = containerOf(n);
    const kind = row?.kinds[row.kinds.length - 1];
    const region = kind?.regions[kind.regions.length - 1];
    const sameKind = kind?.key === k;
    const sameRegion = sameKind && region?.key === c;
    const need = sameRegion
      ? stepX
      : sameKind
        ? 2 * INGRESS_BOX_PAD + REGION_GAP + stepX
        : (kind ? close + KIND_GAP : 0) + KIND_PAD + INGRESS_BOX_PAD + stepX;
    const full = row !== null && row.objects.length > 0 && x + need + close > x0 + width;
    if (!row || full) {
      shut();
      row = { objects: [], kinds: [] };
      rows.push(row);
      x = x0;
    }
    const cur = row.kinds[row.kinds.length - 1];
    if (!cur || cur.key !== k) {
      if (cur) {
        shut();
        x = cur.x2 + KIND_GAP;
      }
      row.kinds.push({ key: k, x1: x, x2: x, regions: [{ key: c, x1: x + KIND_PAD, x2: x + KIND_PAD }] });
      x += KIND_PAD + INGRESS_BOX_PAD;
    } else if (cur.regions[cur.regions.length - 1].key !== c) {
      const last = cur.regions[cur.regions.length - 1];
      last.x2 = x + INGRESS_BOX_PAD;
      x = last.x2 + REGION_GAP;
      cur.regions.push({ key: c, x1: x, x2: x });
      x += INGRESS_BOX_PAD;
    }
    row.objects.push({ node: n, x: x + stepX / 2 });
    x += stepX;
  }
  shut();
  return rows;
}

// Lays the map out. `order` is the VPC row (account view order); `flowW` the
// width the resources wrap to (the page is never narrower than the VPCs).
// The Account view opens no VPC and routes every object to the VPCs that
// own it.
export function layoutIngressMap(
  cy: Core,
  scene: BoardScene,
  order: readonly string[],
  flowW: number,
  view: IngressMapTab = "vpc",
  // Other accounts' peer VPCs: fixed right of the row, never on the belt.
  peerIds: readonly string[] = [],
): IngressMapLayout {
  scene.clear("board");
  scene.accountFrame = null;
  scene.rowGroup.clear();
  const result: IngressMapLayout = { links: [], vpcOf: new Map(), collapsed: new Set(), belt: null };
  const vpcs = order.map((id) => cy.getElementById(id) as NodeSingular).filter((n) => n.nonempty());
  if (vpcs.length === 0) return result;
  const open = vpcs.find((v) => v.data("collapsed") !== true) ?? null;
  for (const v of vpcs) if (v !== open) result.collapsed.add(v.id());
  const peers = peerIds.map((id) => cy.getElementById(id) as NodeSingular).filter((n) => n.nonempty());
  for (const v of peers) result.collapsed.add(v.id());
  const peerHead = peers.length > 0 ? PEER_ACCOUNT_PAD : 0;
  const visible = cy.nodes(":visible");
  // The backbone joins the subnet line in the middle: a gap in the row there.
  packInteriors(visible, ACCOUNT_LINES, TRACE_W);

  const T = INGRESS_TILE;
  const icon = VPC_ICON_SIZE + 2 * VPC_TILE_PAD;
  const slotH = icon + 3 + 2 * VPC_NAME_LINE;
  const body = (n: NodeSingular) => n.boundingBox({ includeLabels: false });
  const withLabel = (n: NodeSingular) => n.boundingBox({ includeLabels: true });
  const moveBy = (n: NodeSingular, dx: number, dy: number): void => {
    const kids = n.children(":visible");
    if (kids.nonempty()) kids.forEach((c) => moveBy(c as NodeSingular, dx, dy));
    else n.position({ x: n.position("x") + dx, y: n.position("y") + dy });
  };
  const wire = (x: number, y: number, w: number, h: number) => scene.add("board", x, y, w, h, "chip-deco chip-trace cgw-wire", {});
  const hLine = (x1: number, x2: number, y: number) => {
    if (Math.abs(x2 - x1) >= 1) wire((x1 + x2) / 2, y, Math.abs(x2 - x1), TRACE_W);
  };
  const vLine = (x: number, y1: number, y2: number) => {
    if (Math.abs(y2 - y1) >= 1) wire(x, (y1 + y2) / 2, TRACE_W, Math.abs(y2 - y1));
  };
  const via = (x: number, y: number) => scene.add("board", x, y, VIA_D, VIA_D, "chip-deco chip-via cgw-wire", {});
  const box = (x1: number, y1: number, x2: number, y2: number, cls: string, data: Record<string, unknown>) =>
    scene.add("board", (x1 + x2) / 2, (y1 + y2) / 2, x2 - x1, y2 - y1, `chip-deco ${cls}`, data);
  const routeIds = new Set<string>();
  const linkKeys = new Set<string>();
  const route = (id: string, rel: IngressMapRel, a: string, b: string, points: Points) => {
    if (routeIds.has(id) || a === b) return;
    routeIds.add(id);
    const linkKey = `${rel}|${a}|${b}`;
    if (!linkKeys.has(linkKey)) {
      linkKeys.add(linkKey);
      result.links.push({ rel, a, b });
    }
    const xs = points.map((p) => p[0]);
    const ys = points.map((p) => p[1]);
    const x1 = Math.min(...xs);
    const x2 = Math.max(...xs);
    const y1 = Math.min(...ys);
    const y2 = Math.max(...ys);
    scene.add("board", (x1 + x2) / 2, (y1 + y2) / 2, x2 - x1 + 8, y2 - y1 + 8, `chip-deco ${ROUTE_LIT_CLASS}`, {
      edgeId: id,
      a,
      b,
      points,
      rel,
      peering: rel === "peer",
      protect: rel === "protect",
    });
  };

  const res = ingressFlowOrder(visible.filter(`.${DETAIL_INGRESS_CLASS}`).toArray() as NodeSingular[]);
  const regionIndex = regionIndexOf([
    ...vpcs.map(regionProp),
    ...peers.map(regionProp),
    ...res.flatMap((n) => (n.data("ingressRegions") as string[] | undefined) ?? []),
  ]);

  // The VPC row's places, left edges from 0, then shifted so the open VPC
  // is centred on the backbone.
  // One fixed cell and one gap for every VPC (names are capped), so the
  // row, its boxes and every place stay put whichever VPC is open.
  const tileW = (_v: NodeSingular) => VPC_SLOT_W;
  const gap = (_a: NodeSingular, _b: NodeSingular) => VPC_GAP + 2 * VPC_REGION_PAD;
  const spans: { v: NodeSingular; x1: number; x2: number }[] = [];
  let cursor = 0;
  vpcs.forEach((v, i) => {
    if (i > 0) cursor += gap(vpcs[i - 1], v);
    spans.push({ v, x1: cursor, x2: cursor + tileW(v) });
    cursor += tileW(v);
  });
  const centre = open ? spans.find((s) => s.v === open)! : null;
  const shift = centre ? -(centre.x1 + centre.x2) / 2 : -cursor / 2;
  for (const s of spans) {
    s.x1 += shift;
    s.x2 += shift;
  }
  // The peer block: account then region boxes, right of the row's last
  // region box. The row's places do not move when the belt turns, so
  // neither does the block.
  const peerSpans: { v: NodeSingular; x1: number; x2: number }[] = [];
  const peerRects: { kind: "account" | "region"; label: string; account: string; region?: string; x1: number; x2: number }[] = [];
  let rowEnd = spans[spans.length - 1].x2;
  if (peers.length > 0) {
    let x = rowEnd + VPC_REGION_PAD + VPC_GAP;
    const accountOf = (v: NodeSingular) => String(v.data("accountId") ?? "");
    runs(peers, accountOf).forEach((group, gi) => {
      if (gi > 0) x += VPC_GAP;
      const accX1 = x;
      x += PEER_ACCOUNT_PAD;
      runs(group, regionProp).forEach((part, ri) => {
        if (ri > 0) x += VPC_GAP;
        const regX1 = x;
        x += VPC_REGION_PAD;
        part.forEach((v, i) => {
          if (i > 0) x += VPC_GAP + 2 * VPC_REGION_PAD;
          peerSpans.push({ v, x1: x, x2: x + VPC_SLOT_W });
          x += VPC_SLOT_W;
        });
        x += VPC_REGION_PAD;
        const region = regionProp(part[0]);
        if (region) peerRects.push({ kind: "region", label: region, account: accountOf(part[0]), region, x1: regX1, x2: x });
      });
      x += PEER_ACCOUNT_PAD;
      peerRects.push({ kind: "account", label: String(group[0].data("accountName") ?? accountOf(group[0])), account: accountOf(group[0]), x1: accX1, x2: x });
    });
    rowEnd = x - VPC_REGION_PAD;
  }
  const rowHalf = Math.max(-spans[0].x1, rowEnd) + VPC_REGION_PAD + KIND_PAD;
  // The open VPC's box: the backbone sits `spineDx` from its left edge.
  const openBox = open ? withLabel(open) : null;
  const spineDx = open && openBox ? Number(open.scratch("_spineDx") ?? openBox.w / 2) : 0;
  const openHalf = openBox ? Math.max(spineDx, openBox.w - spineDx) : 0;
  const half = Math.max(flowW / 2, rowHalf, openHalf);
  const bandX1 = -half - BAND_MARGIN;
  const bandX2 = half + BAND_MARGIN;

  // Rows top down, for the bands: [top, bottom] of each.
  const bandRows: { top: number; bottom: number }[] = [];
  const flow = flowIngress(res, -half, 2 * half);
  const nRows = flow.length + 1 + (open ? 1 : 0);
  // Counted from the VPC row, which is never banded, so a VPC switch with
  // a different number of ingress rows does not flip the bands.
  const banded = (i: number) => Math.abs(i - flow.length) % 2 === 1;

  // 1. Ingress rows.
  const port = new Map<string, { x: number; top: number; lineY: number }>();
  const lineYs: number[] = [];
  // The VPC tier stays at y = 0 whatever is above it: the ingress rows
  // stack upward, one fixed stride each.
  const stride = KIND_HEAD + VPC_REGION_PAD + T + INGRESS_ROW_GAP + NAME_TO_BOX + KIND_PAD + LINE_GAP + ROW_GAP;
  let y = -flow.length * stride;
  flow.forEach((row, ri) => {
    const rowTop = y;
    const regionTop = rowTop + KIND_HEAD;
    const tileTop = regionTop + VPC_REGION_PAD;
    const nameBottom = tileTop + T + INGRESS_ROW_GAP;
    const regionBottom = nameBottom + NAME_TO_BOX;
    const kindBottom = regionBottom + KIND_PAD;
    const lineY = kindBottom + LINE_GAP;
    for (const kind of row.kinds) {
      box(kind.x1, rowTop, kind.x2, kindBottom, `${GROUP_CLASS} ${GROUP_ACCOUNT_CLASS}`, {
        always: true,
        label: tierTitle(kind.key),
        banded: banded(ri),
      });
      for (const r of kind.regions) {
        const global = r.key === "global";
        box(r.x1, regionTop, r.x2, regionBottom, `${GROUP_CLASS} ${global ? GROUP_ACCOUNT_CLASS : GROUP_REGION_CLASS}`, {
          always: true,
          label: r.key,
          regionIndex: regionIndex.get(r.key) ?? 0,
          filled: global,
          banded: banded(ri),
        });
      }
    }
    for (const { node, x } of row.objects) {
      node.position({ x, y: tileTop + T / 2 });
      port.set(node.id(), { x, top: nameBottom, lineY });
      vLine(x, nameBottom, lineY);
      via(x, lineY);
    }
    const xs = row.objects.map((o) => o.x);
    hLine(Math.min(0, ...xs), Math.max(0, ...xs), lineY);
    via(0, lineY);
    lineYs.push(lineY);
    bandRows.push({ top: rowTop, bottom: lineY });
    y = lineY + ROW_GAP;
  });

  // 2. The VPC row, in the VPCs box (its title in the head, like a kind box).
  const vpcRow = flow.length;
  const vpcsTop = y;
  const vLineY = vpcsTop + KIND_HEAD;
  const rectTop = vLineY + VPC_LINE_RISE + peerHead;
  const iconTop = rectTop + VPC_REGION_PAD;
  const rowH = Math.max(slotH, ...spans.filter((s) => s.v !== open).map((s) => withLabel(s.v).h));
  const rectBottom = iconTop + rowH + VPC_REGION_PAD;
  const leadX = new Map<string, number>();
  for (const s of spans) {
    const cx = (s.x1 + s.x2) / 2;
    leadX.set(s.v.id(), cx);
    if (s.v === open) {
      scene.add("board", cx, iconTop + icon / 2, icon, icon, "chip-deco vpc-slot", {
        beltPart: true,
        vpcId: s.v.id(),
        lines: nameOf(s.v).split("\n").slice(0, 2),
        lineH: VPC_NAME_LINE,
      });
    } else {
      const b = withLabel(s.v);
      moveBy(s.v, cx - (b.x1 + b.x2) / 2, iconTop - b.y1);
      vLine(cx, vLineY, iconTop);
    }
    via(cx, vLineY);
  }
  for (const s of peerSpans) {
    const cx = (s.x1 + s.x2) / 2;
    leadX.set(s.v.id(), cx);
    const b = withLabel(s.v);
    moveBy(s.v, cx - (b.x1 + b.x2) / 2, iconTop - b.y1);
    vLine(cx, vLineY, iconTop);
    via(cx, vLineY);
  }
  const leads = [...leadX.values()];
  hLine(Math.min(...leads, lineYs.length > 0 ? 0 : Infinity), Math.max(...leads, lineYs.length > 0 ? 0 : -Infinity), vLineY);
  {
    const x1 = spans[0].x1 - VPC_REGION_PAD - KIND_PAD;
    const x2 = rowEnd + VPC_REGION_PAD + KIND_PAD;
    const label = "VPCs";
    box(x1, vpcsTop, x2, rectBottom + KIND_PAD + peerHead, `${GROUP_CLASS} ${GROUP_ACCOUNT_CLASS}`, {
      always: true,
      label,
      // Left of the middle, clear of the backbone coming down.
      labelX: x1 + 14 + (label.length * 7.2 + 10) / 2,
      banded: banded(vpcRow),
    });
  }
  // One rectangle per run of a region; its name keeps clear of the leads.
  for (const run of runs(spans, (s) => String(s.v.data("parent") ?? ""))) {
    const x1 = run[0].x1 - VPC_REGION_PAD;
    const x2 = run[run.length - 1].x2 + VPC_REGION_PAD;
    const region = regionProp(run[0].v) || String(run[0].v.parent().first().data("displayLabel") ?? "");
    const runLeads = run.map((s) => leadX.get(s.v.id())!);
    const halfLabel = (region.length * 7.2 + 10) / 2 + 6;
    const free = (x: number) => runLeads.every((l) => Math.abs(l - x) >= halfLabel);
    const cx = (x1 + x2) / 2;
    const spots = [cx, ...runLeads.slice(1).map((l, i) => (l + runLeads[i]) / 2), (x1 + runLeads[0]) / 2, (x2 + runLeads[runLeads.length - 1]) / 2];
    const labelX = spots.find((x) => free(x) && x - halfLabel >= x1 && x + halfLabel <= x2) ?? cx;
    box(x1, rectTop, x2, rectBottom, `${GROUP_CLASS} ${GROUP_REGION_CLASS}`, {
      always: true,
      beltPart: true,
      label: region,
      labelX,
      regionIndex: regionIndex.get(region) ?? 0,
      banded: banded(vpcRow),
    });
  }
  // The peer block's boxes: not belt parts, so a turn never moves or clips them.
  for (const r of peerRects) {
    const top = r.kind === "account" ? rectTop - PEER_ACCOUNT_PAD : rectTop;
    const bottom = r.kind === "account" ? rectBottom + PEER_ACCOUNT_PAD : rectBottom;
    const region = r.kind === "region";
    box(r.x1, top, r.x2, bottom, `${GROUP_CLASS} ${region ? GROUP_REGION_CLASS : GROUP_ACCOUNT_CLASS}`, {
      always: true,
      label: r.label,
      // Left of the middle: the region boxes' labels sit in the middle.
      labelX: region ? (r.x1 + r.x2) / 2 : r.x1 + 14 + (r.label.length * 7.2 + 10) / 2,
      regionIndex: region ? regionIndex.get(r.region ?? "") ?? 0 : 0,
      banded: banded(vpcRow),
    });
  }
  bandRows.push({ top: vpcsTop, bottom: rectBottom + KIND_PAD + peerHead });
  result.belt = {
    ids: spans.map((s) => s.v.id()),
    centres: spans.map((s) => leadX.get(s.v.id())!),
    box: { x1: spans[0].x1 - VPC_REGION_PAD, y1: rectTop, x2: spans[spans.length - 1].x2 + VPC_REGION_PAD, y2: rectBottom },
  };
  const slotNameBottom = iconTop + slotH;

  // 3. The open VPC, centred on the backbone, joined to its slot.
  let subLineY: number | null = null;
  let subnets: { id: string; x: number; top: number }[] = [];
  if (open && openBox) {
    // The `Subnets` box, its title in the head like the VPCs box.
    const subnetsTop = rectBottom + KIND_PAD + peerHead + OPEN_GAP;
    const boxTop = subnetsTop + KIND_HEAD;
    moveBy(open, -(openBox.x1 + spineDx), boxTop - openBox.y1);
    const interior = wireVpcInterior(cy, scene, open, [0], true, false);
    subLineY = interior.ys?.lit ?? null;
    subnets = interior.subnets;
    vLine(0, slotNameBottom, subLineY ?? body(open).y1);
    const wireBottoms = scene.board.filter((i) => i.cls.has("chip-trace") && i.y > boxTop).map((i) => i.y + i.h / 2);
    const openBottom = Math.max(body(open).y2, ...wireBottoms);
    const ob = body(open);
    const x1 = ob.x1 - KIND_PAD;
    const label = "Subnets";
    // The box closes under the zones: the VPC's bottom padding is room for
    // an internet line the map does not draw.
    const zones = open.children(":visible");
    const zonesBottom = Math.max(zones.nonempty() ? zones.boundingBox({ includeLabels: false }).y2 : ob.y2, ...wireBottoms);
    const subnetsBottom = Math.min(openBottom, zonesBottom + 2 * KIND_PAD) + KIND_PAD;
    box(x1, subnetsTop, ob.x2 + KIND_PAD, subnetsBottom, `${GROUP_CLASS} ${GROUP_ACCOUNT_CLASS}`, {
      always: true,
      label,
      // Left of the middle, clear of the backbone coming down.
      labelX: x1 + 14 + (label.length * 7.2 + 10) / 2,
      banded: banded(vpcRow + 1),
    });
    bandRows.push({ top: subnetsTop, bottom: subnetsBottom });
  }

  // The backbone: from the first row line to the open VPC's icon.
  if (lineYs.length > 0) vLine(0, lineYs[0], open ? iconTop : vLineY);

  // Bands under every second row, edge to edge with their neighbours.
  bandRows.forEach((r, i) => {
    if (!banded(i) || i >= nRows) return;
    const top = i === 0 ? r.top - ROW_GAP / 2 : (bandRows[i - 1].bottom + r.top) / 2;
    const bottom = i === bandRows.length - 1 ? r.bottom + ROW_GAP / 2 : (r.bottom + bandRows[i + 1].top) / 2;
    box(bandX1, top, bandX2, bottom, TIER_BAND_CLASS, { spanView: true });
  });

  // Which VPC each inner object belongs to.
  for (const v of vpcs) {
    v.descendants(".Subnet").forEach((n) => {
      result.vpcOf.set(n.id(), v.id());
    });
  }

  // Route lits. An ingress object reaches the open VPC by its row line and
  // the backbone; a subnet it has an interface in, on past the icon down
  // the VPC's own link and the subnet line (two pieces, so nothing is drawn
  // over the icon).
  const toSpine = (p: { x: number; top: number; lineY: number }): Points => [[p.x, p.top], [p.x, p.lineY], [0, p.lineY]];
  const region = open ? regionProp(open) : "";
  // Each subnet's own route to its VPC: its lead, the subnet line, then up
  // the backbone to the slot's name.
  if (open && subLineY !== null) {
    for (const s of subnets) {
      route(`imap|home|${s.id}`, "home", s.id, open.id(), [
        [s.x, s.top],
        [s.x, subLineY],
        [0, subLineY],
        [0, slotNameBottom],
      ]);
    }
  }
  for (const n of res) {
    const group = n.data("ingressGroup") as DetailIngressGroup | undefined;
    const p = port.get(n.id());
    if (!group || !p) continue;
    if (view === "account") {
      for (const v of vpcs) {
        const vx = leadX.get(v.id());
        if (vx === undefined || !accountViewVpcLink(group, v.id())) continue;
        route(`imap|vpc|${n.id()}|${v.id()}`, "vpc", v.id(), n.id(), [...toSpine(p), [0, vLineY], [vx, vLineY], [vx, iconTop]]);
      }
    } else if (open) {
      const intoVpc: Points = [...toSpine(p), [0, iconTop]];
      const vpcRef: DetailIngressStartRef = { kind: "Vpc", id: open.id(), region };
      if (ingressLinkAllowed(vpcRef, group)) route(`imap|vpc|${n.id()}`, "vpc", open.id(), n.id(), intoVpc);
      for (const s of subnets) {
        const ref: DetailIngressStartRef = { kind: "Subnet", id: s.id, vpc: open.id(), region };
        const iface = group.parts.some((part) => !part.byVpc && part.subnets.includes(s.id));
        if (!iface || subLineY === null || !ingressLinkAllowed(ref, group)) continue;
        route(`imap|subnet|${s.id}|${n.id()}`, "subnet", s.id, n.id(), intoVpc);
        route(`imap|subnet|${s.id}|${n.id()}|in`, "subnet", s.id, n.id(), [
          [0, slotNameBottom],
          [0, subLineY],
          [s.x, subLineY],
          [s.x, s.top],
        ]);
      }
    }
    for (const target of group.protects) {
      const q = port.get(target);
      if (!q) continue;
      const points: Points =
        q.lineY === p.lineY
          ? [[p.x, p.top], [p.x, p.lineY], [q.x, q.lineY], [q.x, q.top]]
          : [...toSpine(p), [0, q.lineY], [q.x, q.lineY], [q.x, q.top]];
      route(`imap|protect|${n.id()}|${target}`, "protect", n.id(), target, points);
    }
  }
  // Peerings between two VPCs of the row, along the VPC connection line.
  const inRow = new Set([...vpcs, ...peers].map((v) => v.id()));
  const vpcOfEnd = (n: NodeSingular) => (n.hasClass("Vpc") ? n.id() : (result.vpcOf.get(n.id()) ?? null));
  cy.edges(".VPC_PEERS_WITH, .ROUTES_TO").forEach((e) => {
    if (e.hasClass("ROUTES_TO") && !e.target().hasClass("Vpc")) return;
    const a = vpcOfEnd(e.source() as NodeSingular);
    const b = e.target().id();
    if (!a || a === b || !inRow.has(a) || !inRow.has(b)) return;
    const [x, z] = a < b ? [a, b] : [b, a];
    const ax = leadX.get(x)!;
    const bx = leadX.get(z)!;
    route(`imap|peer|${x}|${z}`, "peer", x, z, [[ax, iconTop], [ax, vLineY], [bx, vLineY], [bx, iconTop]]);
  });
  return result;
}

// The map's extent in model units, symmetric about the backbone (x = 0).
// Bands span the page and do not count.
export function ingressMapBounds(cy: Core, scene: BoardScene): { half: number; y1: number; y2: number } | null {
  const b = cy.nodes(":visible").boundingBox({ includeLabels: true });
  let x1 = b.x1;
  let x2 = b.x2;
  let y1 = b.y1;
  let y2 = b.y2;
  for (const i of scene.board) {
    if (i.cls.has(TIER_BAND_CLASS)) continue;
    x1 = Math.min(x1, i.x - i.w / 2);
    x2 = Math.max(x2, i.x + i.w / 2);
    y1 = Math.min(y1, i.y - i.h / 2);
    y2 = Math.max(y2, i.y + i.h / 2);
  }
  if (!Number.isFinite(x1) || x2 <= x1 || y2 <= y1) return null;
  return { half: Math.max(-x1, x2), y1, y2 };
}
