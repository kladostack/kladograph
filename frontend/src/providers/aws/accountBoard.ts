// Account view core table: the overview's core tiers for the opened account,
// without account or region cards. Every object is its icon with its name on
// a plate under it. A tier is one band across the page, split around the
// MainBackbone in the middle: half its objects on each side, packed from the
// backbone outwards, its title at the far left. Objects of one account sit
// together, then by region; the account and region rectangles shown on hover
// and click are planned here too. Pure: it takes plain records and returns
// positions and scene items, so it is tested without Cytoscape.

// Tier order and titles. Titles are the overview's, so the tier vocabulary
// carries over. A tier with no object is dropped. `groups: false`: the tier's
// objects are logical, so they get no account or region rectangle.
export interface DetailViewTier {
  title: string;
  groups?: boolean;
}

export const ROUTING_TIER_TITLE = "Route Tables";
export const VPC_TIER_TITLE = "VPCs";

export const DetailViewTierRule: readonly DetailViewTier[] = [
  { title: "Customer Gateways" },
  { title: "VPN Gateways" },
  { title: "Master Transit Gateways" },
  { title: "Shared Transit Gateways" },
];

// The routing tier is planned on its own: it sits in its own block of the
// grid, under the core table.
export const DetailViewRoutingTierRule: readonly DetailViewTier[] = [{ title: ROUTING_TIER_TITLE, groups: false }];

const TIER_BY_LABEL: Record<string, string> = {
  CustomerGateway: "Customer Gateways",
  VpnGateway: "VPN Gateways",
  TgwRouteTable: ROUTING_TIER_TITLE,
};

// The tier a board row belongs to, from its label and transit gateway mode.
export function detailTierOf(label: string, tgwMode?: string): string | null {
  if (label === "TransitGateway") {
    return tgwMode === "shared" ? "Shared Transit Gateways" : "Master Transit Gateways";
  }
  return TIER_BY_LABEL[label] ?? null;
}

export interface AccountBoardObject {
  id: string;
  tier: string;
  accountId: string;
  // Sort keys: account name (or id), region, object name. `account` is also
  // the label on the account rectangle.
  account: string;
  region: string;
  label: string;
  // Opens the transit gateway's subtree (route tables, VPCs, subnets).
  expandable: boolean;
  open: boolean;
}

export interface AccountBoardMetrics {
  cellW: number; // one column: the icon centred, its name plate under it
  iconSize: number;
  plateW: number; // the name plate under the icon
  plateH: number;
  plateGap: number; // icon bottom to plate top
  colGap: number; // between neighbours of one account; doubled between accounts
  titleW: number; // the tier title column at the far left
  titleH: number;
  titleGap: number; // title column to the nearest object
  groupHead: number; // room above the icons for the rectangles' labels
  tierGap: number; // a tier's last network line to the next tier
  toggleD: number; // an open / close toggle, the VPC tier's size
  toggleGap: number; // name plate bottom to the toggle under it
  lineGap: number; // plate bottom to the row's horizontal (the stub length)
  rowGap: number; // row horizontal to the next row of the same tier
  traceW: number;
  viaD: number;
  busLines: number; // the MainBackbone's parallel lines
  busPitch: number;
}

export interface PlannedItem {
  x: number;
  y: number;
  w: number;
  h: number;
  cls: string;
  data: Record<string, unknown>;
}

// Scene class of the MainBackbone's lines, so tests and the layer can tell
// them from other wiring.
export const MAIN_BACKBONE = "main-backbone";
// The one vertical line between the account view's ingress column and the
// VPC tier: every ingress object has a stub to it, and the VPC connection
// line runs on to meet it.
export const INGRESS_BACKBONE = "ingress-backbone";
// The dashed rectangles around one account's objects in a tier, and around
// each of its regions. Drawn only for the group the scene has in focus.
export const GROUP_CLASS = "acct-group";
export const GROUP_ACCOUNT_CLASS = "acct-group-account";
export const GROUP_REGION_CLASS = "acct-group-region";
// A route table's traffic to or from one VPC, drawn along the wiring on that
// table's own backbone line. Lit only for the flows the scene has on.
export const FLOW_CLASS = "acct-flow";
export type FlowKind = "egress" | "ingress";

// The account view's MainBackbone is three parallel lines on its whole path.
// The route table, VPC and subnet connection lines are one line each (the
// middle one); traffic runs on its kind's offset beside them, drawn only
// while lit. Horizontal offsets, top to bottom, and vertical ones, right to
// left: egress, route lit, ingress. The traffic of every route table shares
// its kind's offset, and the middle line carries route lits only, so traffic
// and route lits never cover each other.
export const ACCOUNT_LINES = 3;
export type LineKind = "egress" | "lit" | "ingress";
// A kind's horizontal line, top to bottom.
export const LINE_ROW: Readonly<Record<LineKind, number>> = { egress: 0, lit: 1, ingress: 2 };
// A kind's vertical line or lead, in pitches from the centre: ingress left.
export const LINE_SIDE: Readonly<Record<LineKind, number>> = { ingress: -1, lit: 0, egress: 1 };

// A route lit is a direct relation between two objects (the global view's
// relation routes), drawn in the lit orange along the middle wires. Lit
// while either end is the scene's route focus.
export const ROUTE_LIT_CLASS = "acct-route";

// Where an object meets the middle wiring: its lit stub or lead (`x`), where
// that leaves the object (`attachY`), and the middle line it reaches.
export interface RouteAnchor {
  x: number;
  attachY: number;
  lineY: number;
}

// A route lit between two objects: down (or up) the first's lit lead to its
// middle line, along the middle backbone line (`busX`) to the second's middle
// line, along it and onto the second. Two ends on one line skip the backbone.
export function routePath(a: RouteAnchor, b: RouteAnchor, busX: number): [number, number][] {
  if (Math.abs(a.lineY - b.lineY) < 0.5) {
    return [[a.x, a.attachY], [a.x, a.lineY], [b.x, b.lineY], [b.x, b.attachY]];
  }
  return [[a.x, a.attachY], [a.x, a.lineY], [busX, a.lineY], [busX, b.lineY], [b.x, b.lineY], [b.x, b.attachY]];
}

// A flow between a route table and a VPC, in the direction traffic moves:
// the table's stub of that kind and its row line, its own backbone line down
// to its own VPC line (`vpcLineY`), along it to the VPC's own lead for that
// line (`leadX`), and down onto the VPC (`vpcTop`). Every wire is the flow's
// own, so nothing is offset.
export function flowPath(
  kind: FlowKind,
  rt: PlanStub,
  busX: number,
  vpcLineY: number,
  leadX: number,
  vpcTop: number,
): [number, number][] {
  const down: [number, number][] = [
    [rt.x, rt.plateBottom],
    [rt.x, rt.lineY],
    [busX, rt.lineY],
    [busX, vpcLineY],
    [leadX, vpcLineY],
    [leadX, vpcTop],
  ];
  // Ingress runs from the table into the VPC; egress comes back up.
  return kind === "ingress" ? down : down.reverse();
}

// Every second tier lies on a band of a slightly different canvas tone, which
// is what separates the tiers. Not a line: a line would read as wiring.
export const TIER_BAND_CLASS = "acct-band";

export const groupKeyOf = (tier: string, accountId: string) => `${tier}|${accountId}`;

// Where a stub leaves an object's name plate and meets its row line.
export interface PlanStub {
  x: number;
  plateBottom: number;
  lineY: number;
}

export interface AccountBoardPlan {
  top: number;
  bottom: number;
  spineX: number;
  // The widest run of objects on one side, from the side's inner edge.
  sideW: number;
  // The widest run on the left side: where the leftmost object starts.
  leftW: number;
  // The widest run on the right side.
  rightW: number;
  // The last row line of the first tier.
  firstLineY: number;
  // First and last row line of the whole board: the MainBackbone's span.
  spineY1: number;
  spineY2: number;
  positions: Map<string, { x: number; y: number }>;
  // Object id -> the group (tier and account) its rectangles belong to.
  rowGroup: Map<string, string>;
  // Object id -> its stub (the egress stub when the plan has lead pairs).
  stubs: Map<string, PlanStub>;
  // Lead rows only: object id -> its ingress stub, on the bottom row line.
  ingressStubs: Map<string, PlanStub>;
  // Object id -> where its route lits leave it (its stub on a one-line row).
  litStubs: Map<string, PlanStub>;
  // The MainBackbone's lines, left to right.
  busXs: number[];
  items: PlannedItem[];
}

export interface AccountBoardPlace {
  // Centre of the MainBackbone.
  spineX: number;
  // Backbone centre to the first object's edge, on either side.
  inner: number;
  top: number;
  // Left edge of the tier title column.
  titleX: number;
  // Left and right edge of the tier bands. No bands when left out.
  bandX1?: number;
  bandX2?: number;
  // The tiers to lay out. The core tiers when left out.
  tiers?: readonly DetailViewTier[];
  // Tiers already on the page above this plan: keeps the bands alternating.
  tiersAbove?: number;
  // The page's region colours. Built from the objects when left out.
  regionIndex?: ReadonlyMap<string, number>;
  // Route tables: one stub and one row line (the route table connection
  // line), like a VPC's. Traffic runs beside them, drawn only while lit: on
  // offsets this far from the stub (ingress left, egress right) and a
  // backbone pitch above (egress) or below (ingress) the line.
  leadPair?: number;
}

// One colour per region on the whole page: its place in the sorted list.
export function regionIndexOf(regions: Iterable<string>): Map<string, number> {
  const index = new Map<string, number>();
  [...new Set([...regions].filter((r) => r))].sort().forEach((r, i) => index.set(r, i));
  return index;
}

// Where a tier title column starts: left of the leftmost object, and never
// further right than a quarter of the page, so a page with few objects keeps
// its titles off the centre. `min` is the page's left inset.
export function titleColumnX(leftmost: number, pageWidth: number, m: AccountBoardMetrics, min: number): number {
  return Math.max(min, Math.min(leftmost - m.titleGap - m.titleW, pageWidth / 4));
}

const byObject = (a: AccountBoardObject, b: AccountBoardObject) =>
  a.account.localeCompare(b.account) ||
  a.accountId.localeCompare(b.accountId) ||
  a.region.localeCompare(b.region) ||
  a.label.localeCompare(b.label);

// Consecutive items with the same key.
export function runs<T>(list: readonly T[], key: (item: T) => string): T[][] {
  const out: T[][] = [];
  let last: string | null = null;
  for (const item of list) {
    const k = key(item);
    if (k !== last) out.push([]);
    out[out.length - 1].push(item);
    last = k;
  }
  return out;
}

/**
 * Lays the tiers out top-down. A row holds `columns` objects, half on each
 * side of the MainBackbone (the left takes the odd one), in sort order from
 * left to right across it. Neighbours of one account keep `colGap`, of two
 * accounts twice that; regions get no extra space. Wiring is the overview's
 * idle style: a stub from the middle of each name plate's bottom edge down to
 * the row's horizontal, which crosses the MainBackbone, with a via at every
 * meeting. The backbone runs from the first row line to the last. A transit
 * gateway's open / close toggle sits right of its icon. Positions are icon
 * centres.
 */
export function planAccountBoard(
  objects: readonly AccountBoardObject[],
  columns: number,
  m: AccountBoardMetrics,
  at: AccountBoardPlace = { spineX: 0, inner: m.colGap, top: 0, titleX: 0 },
): AccountBoardPlan {
  const cols = Math.max(1, Math.floor(columns));
  const items: PlannedItem[] = [];
  const positions = new Map<string, { x: number; y: number }>();
  const rowGroup = new Map<string, string>();
  const stubsById = new Map<string, PlanStub>();
  const ingressById = new Map<string, PlanStub>();
  const litById = new Map<string, PlanStub>();
  const pair = at.leadPair;
  const add = (x: number, y: number, w: number, h: number, cls: string, data: Record<string, unknown> = {}) =>
    items.push({ x, y, w, h, cls, data });
  const hLine = (x1: number, x2: number, y: number) => {
    if (Math.abs(x2 - x1) < 1) return;
    add((x1 + x2) / 2, y, Math.abs(x2 - x1), m.traceW, "chip-trace cgw-wire");
  };
  const vLine = (x: number, y1: number, y2: number, cls = "") => {
    if (Math.abs(y2 - y1) < 1) return;
    add(x, (y1 + y2) / 2, m.traceW, Math.abs(y2 - y1), `chip-trace cgw-wire${cls ? ` ${cls}` : ""}`);
  };
  const via = (x: number, y: number) => add(x, y, m.viaD, m.viaD, "chip-via cgw-wire");

  const busXs = Array.from({ length: m.busLines }, (_, i) => at.spineX + (i - (m.busLines - 1) / 2) * m.busPitch);
  const regionIndex = at.regionIndex ?? regionIndexOf(objects.map((o) => o.region));

  const gapAfter = (a: AccountBoardObject, b: AccountBoardObject) => (a.accountId === b.accountId ? m.colGap : 2 * m.colGap);
  const runWidth = (list: readonly AccountBoardObject[]) =>
    list.reduce((w, o, i) => w + m.cellW + (i > 0 ? gapAfter(list[i - 1], o) : 0), 0);
  // The rectangles: the region one hugs its cells, the account one sits
  // outside it, and their top edges are a label apart.
  const regionPad = { x: m.colGap * 0.2, top: m.groupHead * 0.27, bottom: m.lineGap * 0.3 };
  const accountPad = { x: m.colGap * 0.45, top: m.groupHead * 0.8, bottom: m.lineGap * 0.65 };

  const tiers = (at.tiers ?? DetailViewTierRule).map((rule) => ({
    rule,
    objects: objects.filter((o) => o.tier === rule.title).sort(byObject),
  })).filter((t) => t.objects.length > 0);

  let y = at.top;
  let sideW = 0;
  let leftW = 0;
  let rightW = 0;
  let firstLineY = at.top;
  let spineY1: number | null = null;
  let spineY2 = at.top;
  tiers.forEach(({ rule, objects: tierObjects }, ti) => {
    const tierTop = y;
    const banded = (ti + (at.tiersAbove ?? 0)) % 2 === 1 && at.bandX1 !== undefined && at.bandX2 !== undefined;
    let rowTop = y;
    let lineY = y;
    // A tier with an open / close toggle keeps room for it under the names,
    // so its row lines stay straight.
    const toggleRoom = tierObjects.some((o) => o.expandable) ? m.toggleGap + m.toggleD : 0;
    for (let i = 0; i < tierObjects.length; i += cols) {
      const row = tierObjects.slice(i, i + cols);
      const iconTop = rowTop + m.groupHead;
      const midY = iconTop + m.iconSize / 2;
      const plateTop = iconTop + m.iconSize + m.plateGap;
      const nameBottom = plateTop + m.plateH;
      const toggleBottom = nameBottom + toggleRoom;
      const egressY = toggleBottom + m.lineGap;
      const litY = egressY + LINE_ROW.lit * m.busPitch;
      const ingressY = egressY + LINE_ROW.ingress * m.busPitch;
      lineY = pair === undefined ? egressY : ingressY;
      const sides = splitSides(row);
      const stubs: number[] = [];
      sides.forEach((side, si) => {
        if (side.length === 0) return;
        const w = runWidth(side);
        sideW = Math.max(sideW, w);
        if (si === 0) leftW = Math.max(leftW, w);
        else rightW = Math.max(rightW, w);
        let x = si === 0 ? at.spineX - at.inner - w : at.spineX + at.inner;
        const cellLeft = new Map<string, number>();
        side.forEach((o, k) => {
          if (k > 0) x += gapAfter(side[k - 1], o);
          cellLeft.set(o.id, x);
          const cx = x + m.cellW / 2;
          // The wiring ends on the toggle when there is one, like a VPC's.
          const stubTop = o.expandable ? toggleBottom : nameBottom;
          positions.set(o.id, { x: cx, y: midY });
          if (rule.groups !== false) rowGroup.set(o.id, groupKeyOf(o.tier, o.accountId));
          if (pair === undefined) {
            stubsById.set(o.id, { x: cx, plateBottom: stubTop, lineY });
            litById.set(o.id, { x: cx, plateBottom: stubTop, lineY });
          } else {
            stubsById.set(o.id, { x: cx + LINE_SIDE.egress * pair, plateBottom: stubTop, lineY: egressY });
            litById.set(o.id, { x: cx, plateBottom: stubTop, lineY: litY });
            ingressById.set(o.id, { x: cx + LINE_SIDE.ingress * pair, plateBottom: stubTop, lineY: ingressY });
          }
          add(cx, plateTop + m.plateH / 2, m.plateW, m.plateH, "acct-plate", { owner: o.id, animKey: `acct-plate|${o.id}` });
          if (o.expandable) {
            add(cx, nameBottom + m.toggleGap + m.toggleD / 2, m.toggleD, m.toggleD, "cgw-toggle acct-expand", {
              tgwId: o.id,
              open: o.open,
              animKey: `acct-expand|${o.id}`,
            });
          }
          // Stub: from the middle of the plate's (or toggle's) bottom edge
          // to the row line. Route tables have one stub too, on the middle
          // line; their traffic runs beside it only while lit.
          const ly = pair === undefined ? lineY : litY;
          vLine(cx, stubTop, ly);
          via(cx, ly);
          stubs.push(cx);
          if (pair !== undefined) stubs.push(cx - pair, cx + pair);
          x += m.cellW;
        });
        const frame = (list: AccountBoardObject[], pad: typeof regionPad, cls: string, data: Record<string, unknown>) => {
          const x1 = cellLeft.get(list[0].id)! - pad.x;
          const x2 = cellLeft.get(list[list.length - 1].id)! + m.cellW + pad.x;
          const y1 = iconTop - pad.top;
          const y2 = toggleBottom + pad.bottom;
          add((x1 + x2) / 2, (y1 + y2) / 2, x2 - x1, y2 - y1, `${GROUP_CLASS} ${cls}`, { ...data, banded });
        };
        // One rectangle per account on this side, and one per region in it.
        for (const group of rule.groups === false ? [] : runs(side, (o) => o.accountId)) {
          const groupKey = groupKeyOf(rule.title, group[0].accountId);
          frame(group, accountPad, GROUP_ACCOUNT_CLASS, { groupKey, label: group[0].account });
          for (const part of runs(group, (o) => o.region)) {
            const region = part[0].region;
            if (!region) continue;
            frame(part, regionPad, GROUP_REGION_CLASS, { groupKey, label: region, regionIndex: regionIndex.get(region) ?? 0 });
          }
        }
      });
      // The row line joins every stub and crosses the MainBackbone.
      const x1 = Math.min(...stubs, busXs[0]);
      const x2 = Math.max(...stubs, busXs[busXs.length - 1]);
      // One row line. A route table's crosses every backbone line.
      const rowY = pair === undefined ? lineY : litY;
      hLine(x1, x2, rowY);
      for (const x of busXs) via(x, rowY);
      if (spineY1 === null) spineY1 = pair === undefined ? lineY : egressY;
      spineY2 = lineY;
      rowTop = lineY + m.rowGap;
    }
    if (ti === 0) firstLineY = lineY;
    // The band reaches half a tier gap past the tier, so bands and the plain
    // tiers between them meet with nothing left over.
    if (banded) {
      const y1 = tierTop - m.tierGap / 2;
      const y2 = lineY + m.tierGap / 2;
      add((at.bandX1! + at.bandX2!) / 2, (y1 + y2) / 2, at.bandX2! - at.bandX1!, y2 - y1, TIER_BAND_CLASS, {
        animKey: `acct-band|${rule.title}`,
      });
    }
    // Title: far left, level with the middle of the tier.
    add(at.titleX + m.titleW / 2, (tierTop + lineY) / 2, m.titleW, m.titleH, "cgw-title", {
      cgwLabel: rule.title,
      // The objects carry the icons in this view.
      noIcon: true,
      small: true,
      animKey: `acct-title|${rule.title}`,
    });
    y = ti < tiers.length - 1 ? lineY + m.tierGap : lineY + m.traceW / 2;
  });
  const y1 = spineY1 ?? at.top;
  for (const x of busXs) vLine(x, y1, spineY2, MAIN_BACKBONE);
  return {
    top: at.top,
    bottom: y,
    spineX: at.spineX,
    sideW,
    leftW,
    rightW,
    firstLineY,
    spineY1: y1,
    spineY2,
    positions,
    rowGroup,
    stubs: stubsById,
    ingressStubs: ingressById,
    litStubs: litById,
    busXs,
    items,
  };
}

// A subnet's own flow, in the direction traffic moves: from the route
// table's stub of that kind along its row line to its backbone line, straight
// down the backbone into the open VPC to that line's own horizontal above the
// zones (`lineY`), and along it to the subnet's own lead (`leadX`). Every
// wire is the flow's own, so nothing is offset.
export function subnetFlowPath(
  kind: FlowKind,
  rt: PlanStub,
  busX: number,
  lineY: number,
  leadX: number,
  subnetTop: number,
): [number, number][] {
  const down: [number, number][] = [
    [rt.x, rt.plateBottom],
    [rt.x, rt.lineY],
    [busX, rt.lineY],
    [busX, lineY],
    [leadX, lineY],
    [leadX, subnetTop],
  ];
  return kind === "ingress" ? down : down.reverse();
}

// Offsets of `n` parallel lines `pitch` apart, centred on 0.
export function bundleOffsets(n: number, pitch: number): number[] {
  return Array.from({ length: n }, (_, k) => (k - (n - 1) / 2) * pitch);
}

// A NAT gateway's route lit on to the internet gateway.
export const natIgwRouteId = (natId: string) => `nat-igw|${natId}`;

// The order a side packs in, from the backbone outwards, and the left
// side's share: the left takes the odd one. Used by the core table and the
// VPC table alike.
export function splitSides<T>(list: readonly T[]): [T[], T[]] {
  const split = Math.ceil(list.length / 2);
  return [list.slice(0, split), list.slice(split)];
}

// A lit flow's id inside an expanded VPC: the VPC's routing edge, continued
// to one subnet.
export const subnetFlowId = (edgeId: string, subnetId: string) => `${edgeId}|${subnetId}`;

// The detailed view's canvas grid: GRID_N x GRID_N cells, (1,1) top left.
// Rows and columns are inclusive, 1-based. The core table and the routing
// tier are caps, not reservations: tiers stack from the top with nothing left
// between them, and the VPC table under them takes every row they leave
// empty (rows 13-24 at least). The backbone owns its columns from row 1 down
// as far as the wiring goes (`row2` is the page bottom: open-ended); the core
// table and the routing tier keep their objects out of those columns.
export const GRID_N = 24;

export type DetailViewGridRegion = "backbone" | "core" | "routing" | "vpcs";

export interface DetailViewGridCell {
  row1: number;
  col1: number;
  row2: number;
  col2: number;
}

export const DetailViewGridRule: Readonly<Record<DetailViewGridRegion, DetailViewGridCell>> = {
  backbone: { row1: 1, col1: 12, row2: GRID_N, col2: 13 },
  core: { row1: 1, col1: 1, row2: 11, col2: 24 },
  routing: { row1: 12, col1: 1, row2: 12, col2: 24 },
  vpcs: { row1: 13, col1: 1, row2: 24, col2: 24 },
};

export interface GridRect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

// A region's box for a grid of `cellW x cellH` cells whose top left is (x0, y0).
export function gridRect(region: DetailViewGridRegion, cellW: number, cellH: number, x0 = 0, y0 = 0): GridRect {
  const c = DetailViewGridRule[region];
  return {
    x1: x0 + (c.col1 - 1) * cellW,
    y1: y0 + (c.row1 - 1) * cellH,
    x2: x0 + c.col2 * cellW,
    y2: y0 + c.row2 * cellH,
  };
}

// Lit traffic is drawn as arrows: dashes along the flow's polyline, each with
// its head at the end that leads. `phase` (0..dash+gap) moves them forward.
// Each dash is the polyline points it covers; `dir` is the unit direction at
// its head. Pure: the layer strokes the shafts and fills the heads.
export interface FlowDash {
  points: [number, number][];
  head: [number, number];
  dir: [number, number];
}

export function flowDashes(points: readonly [number, number][], dash: number, gap: number, phase: number): FlowDash[] {
  const lens: number[] = [];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const l = Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
    lens.push(l);
    total += l;
  }
  const at = (d: number): { p: [number, number]; seg: number } => {
    let rest = Math.max(0, Math.min(d, total));
    for (let i = 0; i < lens.length; i++) {
      if (rest <= lens[i] || i === lens.length - 1) {
        const t = lens[i] > 0 ? rest / lens[i] : 0;
        const [ax, ay] = points[i];
        const [bx, by] = points[i + 1];
        return { p: [ax + (bx - ax) * t, ay + (by - ay) * t], seg: i };
      }
      rest -= lens[i];
    }
    return { p: [...points[points.length - 1]] as [number, number], seg: lens.length - 1 };
  };
  const out: FlowDash[] = [];
  const period = dash + gap;
  if (total <= 0 || period <= 0) return out;
  for (let start = (phase % period) - period; start < total; start += period) {
    const s0 = Math.max(0, start);
    const s1 = Math.min(total, start + dash);
    if (s1 - s0 < 0.5) continue;
    const a = at(s0);
    const b = at(s1);
    const pts: [number, number][] = [a.p];
    for (let i = a.seg + 1; i <= b.seg; i++) pts.push(points[i] as [number, number]);
    pts.push(b.p);
    const [hx, hy] = points[b.seg + 1];
    const [tx, ty] = points[b.seg];
    const l = Math.hypot(hx - tx, hy - ty) || 1;
    out.push({ points: pts, head: b.p, dir: [(hx - tx) / l, (hy - ty) / l] });
  }
  return out;
}
