// Lighting rules for the global view (the overview board). Data only: the
// engine (`litEngine.ts`) and the board handlers read these tables, so a
// behaviour change is a value change here, not a logic change. A detail-view
// (focused transit gateway) set would sit beside these as `DetailView*`.
//
// Vocabulary (doc/developer-guide/glossary.md): a tier is one band of one kind of object.
// Upstream is towards where traffic enters (customer gateways, the ingress
// table); downstream is towards the shared transit gateways. Siblings are
// objects joined by a direct relation (peering, protection, integration).

export type TierId =
  | "CustomerGateway"
  | "VpnGateway"
  | "DirectConnectGateway"
  | "DirectConnect"
  // What is behind the circuits: one object, right of the DXs.
  | "CustomerNetworks"
  | "MasterTGW"
  | "SharedTGW"
  // An account with VPCs and no transit gateway: region cards, no objects.
  | "VpcOnly"
  | "LoadBalancer"
  | "ApiGateway"
  | "WafRegional"
  | "CloudFront"
  | "WafGlobal"
  | "Shield";

export const INGRESS_TIERS: readonly TierId[] = ["LoadBalancer", "ApiGateway", "WafRegional", "CloudFront", "WafGlobal", "Shield"];
const CORE_GATEWAYS: TierId[] = ["CustomerGateway", "VpnGateway"];
// The DX table, in the order a path climbs it from a VPN gateway or a transit
// gateway. A DirectConnect meets one directly when no gateway is between.
export const DX_TIERS: readonly TierId[] = ["DirectConnectGateway", "DirectConnect", "CustomerNetworks"];
const DX_ENDS: TierId[] = ["DirectConnectGateway", "DirectConnect"];

// ---------------------------------------------------------------------------
// 1. Tier flow: where each tier connects. A walk only steps from tier X to a
//    tier listed here for X. Core tiers meet over board links; ingress tiers
//    meet the transit gateways of their own account and region. The DX table
//    meets the core over its own links, and `toDirectConnect` walks them.
// ---------------------------------------------------------------------------

export type TierFlow = { upstreams: TierId[]; downstreams: TierId[]; siblings: TierId[] };

export const GlobalViewTierFlow: Record<TierId, TierFlow> = {
  CustomerGateway: { upstreams: [], downstreams: ["VpnGateway", "MasterTGW"], siblings: [] },
  VpnGateway: { upstreams: ["CustomerGateway", ...DX_ENDS], downstreams: ["MasterTGW", "VpcOnly"], siblings: [] },
  DirectConnectGateway: { upstreams: ["DirectConnect"], downstreams: ["VpnGateway", "MasterTGW"], siblings: [] },
  DirectConnect: { upstreams: ["CustomerNetworks"], downstreams: ["DirectConnectGateway", "VpnGateway", "MasterTGW"], siblings: [] },
  CustomerNetworks: { upstreams: [], downstreams: ["DirectConnect"], siblings: [] },
  MasterTGW: { upstreams: [...CORE_GATEWAYS, ...DX_ENDS, ...INGRESS_TIERS], downstreams: ["SharedTGW"], siblings: ["MasterTGW"] },
  SharedTGW: { upstreams: ["MasterTGW", ...INGRESS_TIERS], downstreams: [], siblings: [] },
  VpcOnly: { upstreams: ["VpnGateway", ...INGRESS_TIERS], downstreams: [], siblings: [] },
  LoadBalancer: { upstreams: [], downstreams: ["MasterTGW", "SharedTGW", "VpcOnly"], siblings: ["ApiGateway", "WafRegional", "Shield"] },
  ApiGateway: { upstreams: [], downstreams: ["MasterTGW", "SharedTGW", "VpcOnly"], siblings: ["LoadBalancer", "WafRegional", "Shield"] },
  WafRegional: { upstreams: [], downstreams: ["MasterTGW", "SharedTGW", "VpcOnly"], siblings: ["LoadBalancer", "ApiGateway"] },
  CloudFront: { upstreams: [], downstreams: ["MasterTGW", "SharedTGW", "VpcOnly"], siblings: ["WafGlobal", "Shield"] },
  WafGlobal: { upstreams: [], downstreams: ["MasterTGW", "SharedTGW", "VpcOnly"], siblings: ["CloudFront"] },
  Shield: { upstreams: [], downstreams: ["MasterTGW", "SharedTGW", "VpcOnly"], siblings: ["LoadBalancer", "ApiGateway", "CloudFront"] },
};

// ---------------------------------------------------------------------------
// 2. Card lit rules: whether a hover or a click at a level lights anything.
//    `clickOutside`: a click outside a held (clicked) lit clears it. Off keeps
//    it until Escape or another click on something that lights.
//    The account level is split by card state: a collapsed and an open card
//    behave differently. Ingress account cards are always `open`.
// ---------------------------------------------------------------------------

export type CardSwitch = { hover: boolean; click: boolean; clickOutside: boolean };
export type AccountSwitch = { collapsed: CardSwitch; open: CardSwitch };

export const ON: CardSwitch = { hover: true, click: true, clickOutside: true };
export const OFF: CardSwitch = { hover: false, click: false, clickOutside: true };
export const HOVER_ONLY: CardSwitch = { hover: true, click: false, clickOutside: true };
export const CLICK_ONLY: CardSwitch = { hover: false, click: true, clickOutside: true };

export const GlobalViewCardLitRule: {
  TierAccountRule: Record<TierId, AccountSwitch>;
  TierAccountRegionRule: Record<TierId, CardSwitch>;
  TierAccountRegionObjectRule: Record<TierId, CardSwitch>;
} = {
  TierAccountRule: {
    CustomerGateway: { collapsed: HOVER_ONLY, open: OFF },
    VpnGateway: { collapsed: HOVER_ONLY, open: OFF },
    DirectConnectGateway: { collapsed: HOVER_ONLY, open: OFF },
    DirectConnect: { collapsed: HOVER_ONLY, open: OFF },
    CustomerNetworks: { collapsed: HOVER_ONLY, open: OFF },
    MasterTGW: { collapsed: HOVER_ONLY, open: HOVER_ONLY },
    SharedTGW: { collapsed: HOVER_ONLY, open: OFF },
    VpcOnly: { collapsed: HOVER_ONLY, open: OFF },
    LoadBalancer: { collapsed: OFF, open: OFF },
    ApiGateway: { collapsed: OFF, open: OFF },
    WafRegional: { collapsed: OFF, open: OFF },
    CloudFront: { collapsed: OFF, open: OFF },
    WafGlobal: { collapsed: OFF, open: OFF },
    Shield: { collapsed: OFF, open: OFF },
  },
  TierAccountRegionRule: {
    CustomerGateway: ON,
    VpnGateway: ON,
    DirectConnectGateway: ON,
    DirectConnect: ON,
    CustomerNetworks: ON,
    MasterTGW: ON,
    SharedTGW: ON,
    VpcOnly: ON,
    LoadBalancer: ON,
    ApiGateway: ON,
    WafRegional: ON,
    CloudFront: ON,
    WafGlobal: ON,
    Shield: OFF, // a Shield object has no region card
  },
  TierAccountRegionObjectRule: {
    CustomerGateway: ON,
    VpnGateway: ON,
    DirectConnectGateway: ON,
    DirectConnect: ON,
    CustomerNetworks: ON,
    MasterTGW: ON,
    SharedTGW: ON,
    VpcOnly: ON,
    LoadBalancer: ON,
    ApiGateway: ON,
    WafRegional: ON,
    CloudFront: ON,
    WafGlobal: ON,
    Shield: ON,
  },
};

// ---------------------------------------------------------------------------
// 3. Route lit rules: what a lit card or object lights. Objects on the lit
//    set take the path colour; a route is lit when both of its ends are lit.
// ---------------------------------------------------------------------------

export type RouteLit = {
  self: boolean; // the start objects themselves are lit
  toUpstreams: boolean; // upstream from the start
  toDownstreams: boolean; // downstream from the start
  direct: boolean; // upstream and downstream stop one step from the start
  throughPath: boolean; // every reached object also walks both ways: the whole path
  thenUpstreams: boolean; // objects reached downstream then walk upstream
  toDirectConnect: boolean; // the start's own Direct Connect paths, end to end
  toSiblings: boolean; // the start objects' relation routes (and protection rings)
  toIngressCards: boolean; // routes end at each revealed ingress account card's edge
  fromCard: boolean; // the route starts at the card itself, which is lit; ingress cards only
  exclude: TierId[]; // reached objects of these tiers stay unlit; starts never are
};
export type EventRoutes = { onHover: RouteLit; onClick: RouteLit };

export const NO_LIT: RouteLit = {
  self: false,
  toUpstreams: false,
  toDownstreams: false,
  direct: false,
  throughPath: false,
  thenUpstreams: false,
  toDirectConnect: false,
  toSiblings: false,
  toIngressCards: false,
  fromCard: false,
  exclude: [],
};
const lit = (r: Partial<RouteLit>): RouteLit => ({ ...NO_LIT, self: true, ...r });
const same = (r: RouteLit): EventRoutes => ({ onHover: r, onClick: r });
const NO_ROUTES = same(NO_LIT);

// Shared shapes, named for what they light.
const WHOLE_PATH = lit({ toDirectConnect: true, toUpstreams: true, toDownstreams: true, throughPath: true, toSiblings: true });
const UPSTREAM = lit({ toDirectConnect: true, toUpstreams: true, toSiblings: true });
// An object of the DX table: every path through it, to both ends.
const DX_PATH = lit({ toDirectConnect: true });
// An ingress object: its direct downstreams (the revealing tier's transit
// gateways of its account and region) and its relations.
const INGRESS_OBJECT = lit({ toUpstreams: true, toDownstreams: true, direct: true, toSiblings: true });
// An ingress region card: only the card and its route to the same transit
// gateways. The objects inside stay unlit.
const INGRESS_REGION = { ...NO_LIT, toDownstreams: true, direct: true, fromCard: true };
const CARD_WHOLE_PATH = lit({ toDirectConnect: true, toUpstreams: true, toDownstreams: true, throughPath: true, exclude: [...INGRESS_TIERS] });

export const GlobalViewRouteLitRule: {
  TierAccountRule: Record<TierId, { collapsed: EventRoutes; open: EventRoutes }>;
  TierAccountRegionRule: Record<TierId, EventRoutes>;
  TierAccountRegionObjectRule: Record<TierId, EventRoutes>;
} = {
  TierAccountRule: {
    CustomerGateway: { collapsed: same(CARD_WHOLE_PATH), open: NO_ROUTES },
    VpnGateway: { collapsed: same(CARD_WHOLE_PATH), open: NO_ROUTES },
    DirectConnectGateway: { collapsed: NO_ROUTES, open: NO_ROUTES },
    DirectConnect: { collapsed: NO_ROUTES, open: NO_ROUTES },
    CustomerNetworks: { collapsed: NO_ROUTES, open: NO_ROUTES },
    MasterTGW: {
      collapsed: same({ ...CARD_WHOLE_PATH, toSiblings: true, toIngressCards: true }),
      open: same({ ...NO_LIT, toSiblings: true }), // the body lights its peerings only
    },
    SharedTGW: {
      collapsed: same(lit({ toDirectConnect: true, toUpstreams: true, toIngressCards: true, exclude: [...INGRESS_TIERS] })),
      open: NO_ROUTES,
    },
    VpcOnly: {
      collapsed: same(lit({ toDirectConnect: true, toUpstreams: true, toIngressCards: true, exclude: [...INGRESS_TIERS] })),
      open: NO_ROUTES,
    },
    LoadBalancer: { collapsed: NO_ROUTES, open: NO_ROUTES },
    ApiGateway: { collapsed: NO_ROUTES, open: NO_ROUTES },
    WafRegional: { collapsed: NO_ROUTES, open: NO_ROUTES },
    CloudFront: { collapsed: NO_ROUTES, open: NO_ROUTES },
    WafGlobal: { collapsed: NO_ROUTES, open: NO_ROUTES },
    Shield: { collapsed: NO_ROUTES, open: NO_ROUTES },
  },
  TierAccountRegionRule: {
    CustomerGateway: same({ ...WHOLE_PATH, toSiblings: false }),
    VpnGateway: same({ ...WHOLE_PATH, toSiblings: false }),
    DirectConnectGateway: same(DX_PATH),
    DirectConnect: same(DX_PATH),
    CustomerNetworks: same(DX_PATH),
    MasterTGW: same(WHOLE_PATH),
    SharedTGW: same({ ...UPSTREAM, toSiblings: false }),
    VpcOnly: same({ ...UPSTREAM, toSiblings: false }),
    LoadBalancer: same(INGRESS_REGION),
    ApiGateway: same(INGRESS_REGION),
    WafRegional: same(INGRESS_REGION),
    CloudFront: same(INGRESS_REGION),
    WafGlobal: same(INGRESS_REGION),
    Shield: NO_ROUTES,
  },
  TierAccountRegionObjectRule: {
    CustomerGateway: same(WHOLE_PATH),
    VpnGateway: same(WHOLE_PATH),
    DirectConnectGateway: same(DX_PATH),
    DirectConnect: same(DX_PATH),
    CustomerNetworks: same(DX_PATH),
    MasterTGW: same(WHOLE_PATH),
    SharedTGW: same(UPSTREAM),
    VpcOnly: same(UPSTREAM),
    LoadBalancer: same(INGRESS_OBJECT),
    ApiGateway: same(INGRESS_OBJECT),
    WafRegional: same(INGRESS_OBJECT),
    CloudFront: same(INGRESS_OBJECT),
    WafGlobal: same(INGRESS_OBJECT),
    Shield: same(INGRESS_OBJECT),
  },
};

// ---------------------------------------------------------------------------
// 4. Ingress reveal rules: what a hover or a click does to the ingress table.
//    master / shared: show this account's table for the object's or card's
//                     regions, as revealed by that tier.
//    wholeAccount:    show every region of the account, on the tier already
//                     revealing the table.
//    keep:            leave the table as it is.
//    clear:           a hover gives back its reveal; a click hides the table.
//    Opening a core card hands the table to that card; that is not a rule.
// ---------------------------------------------------------------------------

export type IngressReveal = "master" | "shared" | "wholeAccount" | "keep" | "clear";
export type EventReveal = { onHover: IngressReveal; onClick: IngressReveal };

const reveal = (onHover: IngressReveal, onClick: IngressReveal = onHover): EventReveal => ({ onHover, onClick });
const KEEP = reveal("keep");
// An open core card's body: a hover there gives back any region's reveal, so
// the card's full ingress table shows, unlit.
const OPEN_BODY = reveal("clear", "keep");

export const GlobalViewRevealRule: {
  TierAccountRule: Record<TierId, { collapsed: EventReveal; open: EventReveal }>;
  TierAccountRegionRule: Record<TierId, EventReveal>;
  TierAccountRegionObjectRule: Record<TierId, EventReveal>;
} = {
  TierAccountRule: {
    CustomerGateway: { collapsed: reveal("clear", "keep"), open: OPEN_BODY },
    VpnGateway: { collapsed: reveal("clear", "keep"), open: OPEN_BODY },
    DirectConnectGateway: { collapsed: reveal("clear", "keep"), open: OPEN_BODY },
    DirectConnect: { collapsed: reveal("clear", "keep"), open: OPEN_BODY },
    CustomerNetworks: { collapsed: reveal("clear", "keep"), open: OPEN_BODY },
    MasterTGW: { collapsed: reveal("master", "keep"), open: OPEN_BODY },
    SharedTGW: { collapsed: reveal("shared", "keep"), open: OPEN_BODY },
    VpcOnly: { collapsed: reveal("shared", "keep"), open: OPEN_BODY },
    LoadBalancer: { collapsed: KEEP, open: KEEP },
    ApiGateway: { collapsed: KEEP, open: KEEP },
    WafRegional: { collapsed: KEEP, open: KEEP },
    CloudFront: { collapsed: KEEP, open: KEEP },
    WafGlobal: { collapsed: KEEP, open: KEEP },
    Shield: { collapsed: KEEP, open: KEEP },
  },
  TierAccountRegionRule: {
    CustomerGateway: reveal("clear", "keep"),
    VpnGateway: reveal("clear", "keep"),
    DirectConnectGateway: reveal("clear", "keep"),
    DirectConnect: reveal("clear", "keep"),
    CustomerNetworks: reveal("clear", "keep"),
    MasterTGW: reveal("master"),
    SharedTGW: reveal("shared"),
    VpcOnly: reveal("shared"),
    LoadBalancer: KEEP,
    ApiGateway: KEEP,
    WafRegional: KEEP,
    CloudFront: reveal("wholeAccount"),
    WafGlobal: reveal("wholeAccount"),
    Shield: KEEP,
  },
  TierAccountRegionObjectRule: {
    CustomerGateway: reveal("clear"),
    VpnGateway: reveal("clear"),
    DirectConnectGateway: reveal("clear"),
    DirectConnect: reveal("clear"),
    CustomerNetworks: reveal("clear"),
    MasterTGW: reveal("master"),
    SharedTGW: reveal("shared"),
    VpcOnly: reveal("shared"),
    LoadBalancer: KEEP,
    ApiGateway: KEEP,
    WafRegional: KEEP,
    CloudFront: KEEP,
    WafGlobal: KEEP,
    Shield: KEEP,
  },
};

// ---------------------------------------------------------------------------
// 5. Card colour rules: whether an account or region card takes its darker
//    colour under the pointer (`hover`), and keeps it after a click until a
//    click elsewhere (`click`). Rows take the path colour from the lit rules.
// ---------------------------------------------------------------------------

export type ColorSwitch = { hover: boolean; click: boolean };
export const COLOR_ON: ColorSwitch = { hover: true, click: true };
export const COLOR_OFF: ColorSwitch = { hover: false, click: false };
export const COLOR_HOVER_ONLY: ColorSwitch = { hover: true, click: false };
export const COLOR_CLICK_ONLY: ColorSwitch = { hover: false, click: true };
const colorBoth = { collapsed: COLOR_ON, open: COLOR_ON };

export const GlobalViewCardColorRule: {
  TierAccountRule: Record<TierId, { collapsed: ColorSwitch; open: ColorSwitch }>;
  TierAccountRegionRule: Record<TierId, ColorSwitch>;
} = {
  TierAccountRule: {
    CustomerGateway: colorBoth,
    VpnGateway: colorBoth,
    DirectConnectGateway: colorBoth,
    DirectConnect: colorBoth,
    CustomerNetworks: colorBoth,
    MasterTGW: colorBoth,
    SharedTGW: colorBoth,
    VpcOnly: colorBoth,
    LoadBalancer: colorBoth,
    ApiGateway: colorBoth,
    WafRegional: colorBoth,
    CloudFront: colorBoth,
    WafGlobal: colorBoth,
    Shield: colorBoth,
  },
  TierAccountRegionRule: {
    CustomerGateway: COLOR_ON,
    VpnGateway: COLOR_ON,
    DirectConnectGateway: COLOR_ON,
    DirectConnect: COLOR_ON,
    CustomerNetworks: COLOR_ON,
    MasterTGW: COLOR_ON,
    SharedTGW: COLOR_ON,
    VpcOnly: COLOR_ON,
    LoadBalancer: COLOR_ON,
    ApiGateway: COLOR_ON,
    WafRegional: COLOR_ON,
    CloudFront: COLOR_ON,
    WafGlobal: COLOR_ON,
    Shield: COLOR_ON,
  },
};

// ---------------------------------------------------------------------------
// 6. Protected route rules: whether a hover or a click lights the protected
//    routes (the orange route in its green sheath) and the protection rings
//    of the start objects. Only a web ACL, a Shield object and what they
//    protect, and only as objects: a region or account card lights none.
//    `hoverOverSelection`: a hover on such an object shows its protected
//    routes even while another object or card holds a click.
// ---------------------------------------------------------------------------

export type ProtectSwitch = { onHover: boolean; onClick: boolean };
export const PROTECT_ON: ProtectSwitch = { onHover: true, onClick: true };
export const PROTECT_OFF: ProtectSwitch = { onHover: false, onClick: false };
export const PROTECT_HOVER_ONLY: ProtectSwitch = { onHover: true, onClick: false };
export const PROTECT_CLICK_ONLY: ProtectSwitch = { onHover: false, onClick: true };
const protectNone = { collapsed: PROTECT_OFF, open: PROTECT_OFF };

export const GlobalViewProtectedRouteRule: {
  hoverOverSelection: boolean;
  TierAccountRule: Record<TierId, { collapsed: ProtectSwitch; open: ProtectSwitch }>;
  TierAccountRegionRule: Record<TierId, ProtectSwitch>;
  TierAccountRegionObjectRule: Record<TierId, ProtectSwitch>;
} = {
  hoverOverSelection: true,
  TierAccountRule: {
    CustomerGateway: protectNone,
    VpnGateway: protectNone,
    DirectConnectGateway: protectNone,
    DirectConnect: protectNone,
    CustomerNetworks: protectNone,
    MasterTGW: protectNone,
    SharedTGW: protectNone,
    VpcOnly: protectNone,
    LoadBalancer: protectNone,
    ApiGateway: protectNone,
    WafRegional: protectNone,
    CloudFront: protectNone,
    WafGlobal: protectNone,
    Shield: protectNone,
  },
  TierAccountRegionRule: {
    CustomerGateway: PROTECT_OFF,
    VpnGateway: PROTECT_OFF,
    DirectConnectGateway: PROTECT_OFF,
    DirectConnect: PROTECT_OFF,
    CustomerNetworks: PROTECT_OFF,
    MasterTGW: PROTECT_OFF,
    SharedTGW: PROTECT_OFF,
    VpcOnly: PROTECT_OFF,
    LoadBalancer: PROTECT_OFF,
    ApiGateway: PROTECT_OFF,
    WafRegional: PROTECT_OFF,
    CloudFront: PROTECT_OFF,
    WafGlobal: PROTECT_OFF,
    Shield: PROTECT_OFF,
  },
  TierAccountRegionObjectRule: {
    CustomerGateway: PROTECT_OFF,
    VpnGateway: PROTECT_OFF,
    DirectConnectGateway: PROTECT_OFF,
    DirectConnect: PROTECT_OFF,
    CustomerNetworks: PROTECT_OFF,
    MasterTGW: PROTECT_OFF,
    SharedTGW: PROTECT_OFF,
    VpcOnly: PROTECT_OFF,
    LoadBalancer: PROTECT_ON,
    ApiGateway: PROTECT_ON,
    WafRegional: PROTECT_ON,
    CloudFront: PROTECT_ON,
    WafGlobal: PROTECT_ON,
    Shield: PROTECT_ON,
  },
};

// ---------------------------------------------------------------------------
// 7. Relation display, for every tier. Protected routes follow table 6 only,
//    never `litWhenBothEndsOnPath`.
// ---------------------------------------------------------------------------

export const GlobalViewRelationRule = {
  // A relation route also lights while both of its ends are on the lit path.
  litWhenBothEndsOnPath: true,
  // Master switch for the green ring; where it shows is table 6.
  protectionRing: true,
};

// ---------------------------------------------------------------------------
// Lookups.
// ---------------------------------------------------------------------------

export const SHARED_TIER_TITLE = "Shared Transit Gateways";

// The board tier of accounts with VPCs and no transit gateway.
export const VPC_ONLY_TIER_TITLE = "No Transit Gateway (VPCs Only)";

// The DX table's column titles, in both views.
export const DXGW_TITLE = "DXGWs";
export const DX_TITLE = "DXs";

// Which tiers an ingress object steps down to, by the tier that revealed the
// table. The VPCs-only tier reveals the way the shared tier does.
export const RevealTargetTiers: Record<"master" | "shared", TierId[]> = {
  master: ["MasterTGW"],
  shared: ["SharedTGW", "VpcOnly"],
};

// Tier titles on the board and in the ingress table.
export const TIER_BY_TITLE: Record<string, TierId> = {
  "Customer Gateways": "CustomerGateway",
  "VPN Gateways": "VpnGateway",
  [DXGW_TITLE]: "DirectConnectGateway",
  [DX_TITLE]: "DirectConnect",
  "Master Transit Gateways": "MasterTGW",
  "Shared Transit Gateways": "SharedTGW",
  [VPC_ONLY_TIER_TITLE]: "VpcOnly",
  "Load Balancers": "LoadBalancer",
  "API Gateways": "ApiGateway",
  "WAF Regional": "WafRegional",
  CloudFront: "CloudFront",
  "WAF Global": "WafGlobal",
};

// The tier of one board object. A web ACL with a region is regional.
export function tierOfRow(label: string, tgwMode?: string, region?: string): TierId | null {
  switch (label) {
    case "TransitGateway":
      return tgwMode === "shared" ? "SharedTGW" : "MasterTGW";
    case "CustomerGateway":
    case "VpnGateway":
    case "DirectConnectGateway":
    case "DirectConnect":
    case "CustomerNetworks":
    case "LoadBalancer":
    case "ApiGateway":
    case "CloudFront":
      return label;
    case "WafWebAcl":
      return region ? "WafRegional" : "WafGlobal";
    case "ShieldTier":
      return "Shield";
    case "VpcPort":
      return "VpcOnly";
    default:
      return null;
  }
}

export type LitLevel = "account" | "region" | "object";
export type LitEvent = "hover" | "click";
export type CardState = "collapsed" | "open";

export function cardSwitch(level: LitLevel, tier: TierId, state: CardState = "open"): CardSwitch {
  const r = GlobalViewCardLitRule;
  if (level === "account") return r.TierAccountRule[tier][state];
  if (level === "region") return r.TierAccountRegionRule[tier];
  return r.TierAccountRegionObjectRule[tier];
}

export function routeRule(level: LitLevel, tier: TierId, event: LitEvent, state: CardState = "open"): RouteLit {
  const r = GlobalViewRouteLitRule;
  const routes =
    level === "account"
      ? r.TierAccountRule[tier][state]
      : level === "region"
        ? r.TierAccountRegionRule[tier]
        : r.TierAccountRegionObjectRule[tier];
  return event === "hover" ? routes.onHover : routes.onClick;
}

export function revealRule(level: LitLevel, tier: TierId, event: LitEvent, state: CardState = "open"): IngressReveal {
  const r = GlobalViewRevealRule;
  const reveals =
    level === "account"
      ? r.TierAccountRule[tier][state]
      : level === "region"
        ? r.TierAccountRegionRule[tier]
        : r.TierAccountRegionObjectRule[tier];
  return event === "hover" ? reveals.onHover : reveals.onClick;
}

export function colorSwitch(level: "account" | "region", tier: TierId, state: CardState = "open"): ColorSwitch {
  const r = GlobalViewCardColorRule;
  return level === "account" ? r.TierAccountRule[tier][state] : r.TierAccountRegionRule[tier];
}

export function protectSwitch(level: LitLevel, tier: TierId, event: LitEvent, state: CardState = "open"): boolean {
  const r = GlobalViewProtectedRouteRule;
  const sw =
    level === "account"
      ? r.TierAccountRule[tier][state]
      : level === "region"
        ? r.TierAccountRegionRule[tier]
        : r.TierAccountRegionObjectRule[tier];
  return event === "hover" ? sw.onHover : sw.onClick;
}

// ---------------------------------------------------------------------------
// Detailed (account) view. A hover or a click on an object lights its whole
// path: the objects and the route lits between them. Upstream is towards
// where traffic enters (customer gateways) and towards the internet (NAT,
// internet gateway); downstream is towards the VPCs. A walk goes up only
// from the start and down only from the start, so it never climbs back into
// a sibling's path. Siblings are one hop from the start (VPC peering).
// ---------------------------------------------------------------------------

export type DetailTierId =
  | "CustomerGateway"
  | "VpnGateway"
  | "DirectConnectGateway"
  | "DirectConnect"
  | "CustomerNetworks"
  | "MasterTGW"
  | "SharedTGW"
  | "TgwRouteTable"
  | "Vpc"
  // Another account's VPC peered with this page's: a lone tile right of the row.
  | "PeerVpc"
  | "Subnet"
  | "NatGateway"
  | "InternetGateway"
  // The ingress column's objects, one per kind.
  | "IngressLoadBalancer"
  | "IngressApiGateway"
  | "IngressWafRegional"
  | "IngressCloudFront"
  | "IngressWafGlobal"
  | "IngressShield";

export type DetailTierFlow = { upstreams: DetailTierId[]; downstreams: DetailTierId[]; siblings: DetailTierId[] };

const DETAIL_GATEWAYS: DetailTierId[] = ["CustomerGateway", "VpnGateway", "DirectConnectGateway", "DirectConnect"];

export const DetailViewTierFlow: Record<DetailTierId, DetailTierFlow> = {
  CustomerGateway: { upstreams: [], downstreams: ["VpnGateway", "MasterTGW"], siblings: [] },
  // The DX table: `toDirectConnect` walks it over its own links.
  CustomerNetworks: { upstreams: [], downstreams: ["DirectConnect"], siblings: [] },
  DirectConnect: { upstreams: ["CustomerNetworks"], downstreams: ["DirectConnectGateway", "VpnGateway", "MasterTGW"], siblings: [] },
  // A VPN gateway also meets its VPC directly in an account with no transit
  // gateway, and the subnets whose route tables propagate it route to it.
  VpnGateway: { upstreams: ["CustomerGateway", "DirectConnectGateway", "DirectConnect"], downstreams: ["MasterTGW", "Vpc", "Subnet"], siblings: [] },
  DirectConnectGateway: { upstreams: ["DirectConnect"], downstreams: ["VpnGateway", "MasterTGW"], siblings: [] },
  // Siblings: transit gateway peering, one hop.
  MasterTGW: { upstreams: DETAIL_GATEWAYS, downstreams: ["SharedTGW", "TgwRouteTable"], siblings: ["MasterTGW"] },
  SharedTGW: { upstreams: ["MasterTGW"], downstreams: ["TgwRouteTable"], siblings: [] },
  TgwRouteTable: { upstreams: ["MasterTGW", "SharedTGW"], downstreams: ["Vpc"], siblings: [] },
  Vpc: { upstreams: ["TgwRouteTable", "VpnGateway"], downstreams: [], siblings: ["Vpc", "PeerVpc"] },
  // Its peerings only: the VPCs and subnets of this page that peer with it.
  PeerVpc: { upstreams: [], downstreams: [], siblings: ["Vpc", "Subnet"] },
  // A subnet reaches the route tables through its VPC's attachment.
  Subnet: {
    upstreams: ["TgwRouteTable", "MasterTGW", "SharedTGW", "NatGateway", "InternetGateway", "VpnGateway"],
    downstreams: [],
    siblings: ["Vpc", "PeerVpc"],
  },
  NatGateway: { upstreams: ["InternetGateway"], downstreams: ["Subnet"], siblings: [] },
  InternetGateway: { upstreams: [], downstreams: ["NatGateway", "Subnet"], siblings: [] },
  // Ingress objects: reached from a start by `toIngress`, never by a TGW's
  // walk. Down only to VPCs and subnets, so a hover on one cannot walk the
  // whole transit gateway tree. Siblings are protections (one hop).
  IngressLoadBalancer: { upstreams: [], downstreams: ["Vpc", "Subnet"], siblings: ["IngressWafRegional", "IngressShield"] },
  IngressApiGateway: { upstreams: [], downstreams: ["Vpc", "Subnet"], siblings: ["IngressWafRegional"] },
  IngressWafRegional: { upstreams: [], downstreams: [], siblings: ["IngressLoadBalancer", "IngressApiGateway"] },
  IngressCloudFront: { upstreams: [], downstreams: ["Vpc", "Subnet"], siblings: ["IngressWafGlobal", "IngressShield"] },
  IngressWafGlobal: { upstreams: [], downstreams: [], siblings: ["IngressCloudFront"] },
  IngressShield: { upstreams: [], downstreams: [], siblings: ["IngressLoadBalancer", "IngressCloudFront"] },
};

export const DETAIL_INGRESS_TIERS: readonly DetailTierId[] = [
  "IngressLoadBalancer",
  "IngressApiGateway",
  "IngressWafRegional",
  "IngressCloudFront",
  "IngressWafGlobal",
  "IngressShield",
];

// Objects whose `toIngress` reaches the ingress column.
export const DETAIL_INGRESS_STARTS: readonly DetailTierId[] = ["Vpc", "Subnet", "MasterTGW", "SharedTGW"];

// Which ingress objects a start lights, per kind (an API gateway split by
// endpoint type). The object lights when one of its members qualifies:
//   owned:      the member is in the start (its VPC; for a subnet, its
//               subnet; a private API only knows its VPC).
//   always:     every member qualifies (a regional kind: the start's region).
//   protection: never from a start; only through a lit object it protects.
//   none:       never from this start.
// Only VPCs and subnets light the column; a transit gateway never does.
export type DetailIngressStart = "Vpc" | "Subnet" | "Tgw";
export type DetailIngressLitKind =
  | "LoadBalancer"
  | "ApiPrivate"
  | "ApiPublic"
  | "WafRegional"
  | "CloudFront"
  | "WafGlobal"
  | "Shield";
export type DetailIngressLink = "owned" | "always" | "protection" | "none";

export const DetailViewIngressLitRule: Record<DetailIngressStart, Record<DetailIngressLitKind, DetailIngressLink>> = {
  Vpc: {
    LoadBalancer: "owned",
    ApiPrivate: "owned",
    ApiPublic: "always",
    WafRegional: "protection",
    CloudFront: "always",
    WafGlobal: "protection",
    Shield: "protection",
  },
  Subnet: {
    LoadBalancer: "owned",
    ApiPrivate: "owned",
    ApiPublic: "always",
    WafRegional: "protection",
    CloudFront: "always",
    WafGlobal: "protection",
    Shield: "protection",
  },
  Tgw: {
    LoadBalancer: "none",
    ApiPrivate: "none",
    ApiPublic: "none",
    WafRegional: "none",
    CloudFront: "none",
    WafGlobal: "none",
    Shield: "none",
  },
};

// What each protector protects. A protector lights, with its route, only
// while an object it protects is lit and one of that object's members is
// protected by one of its own. An orphan (nothing protected on the page)
// is shown and never lit.
export type DetailIngressProtector = "WafRegional" | "WafGlobal" | "Shield";
export const DetailViewIngressProtection: Record<DetailIngressProtector, readonly ("LoadBalancer" | "ApiGateway" | "CloudFront")[]> = {
  WafRegional: ["LoadBalancer", "ApiGateway"],
  WafGlobal: ["CloudFront"],
  Shield: ["LoadBalancer", "CloudFront"],
};

export type DetailRouteLit = {
  toUpstreams: boolean;
  toDownstreams: boolean;
  toSiblings: boolean;
  // An open VPC walks up from its subnets too: its traffic to the internet.
  withContents: boolean;
  // A VPC, subnet or transit gateway lights its ingress objects (one hop,
  // DetailViewIngressLitRule), then their protectors (one more hop).
  toIngress: boolean;
  // The Direct Connect paths of the start, or of the transit gateways and VPN
  // gateways its own path reaches.
  toDirectConnect: boolean;
};

const DETAIL_FULL: DetailRouteLit = { toDirectConnect: true, toUpstreams: true, toDownstreams: true, toSiblings: true, withContents: true, toIngress: true };
// An open VPC lights what is upstream of it (its route tables, transit
// gateways and their gateways) and its peers. Never its subnets, NAT or IGW.
const DETAIL_UP: DetailRouteLit = { toDirectConnect: true, toUpstreams: true, toDownstreams: false, toSiblings: true, withContents: false, toIngress: true };
// A click on a collapsed VPC: its ingress objects and its peers.
const DETAIL_INGRESS_ONLY: DetailRouteLit = { toDirectConnect: false, toUpstreams: false, toDownstreams: false, toSiblings: true, withContents: false, toIngress: true };
// Another account's VPC: its peerings, nothing else.
const DETAIL_PEERS_ONLY: DetailRouteLit = { toDirectConnect: false, toUpstreams: false, toDownstreams: false, toSiblings: true, withContents: false, toIngress: false };

// What a transit gateway or a VPC lights depends on whether it is open. A
// collapsed transit gateway lights its path on hover and click (its
// gateways, its other copies, its peers). A collapsed VPC lights its path on
// hover; a click lights its ingress objects and its peers. `null` lights
// only the object.
export type DetailLitState = "leaf" | "tgwCollapsed" | "tgwOpen" | "vpcCollapsed" | "vpcOpen" | "peerVpc";

export const DetailViewRouteLitRule: Record<DetailLitState, Record<LitEvent, DetailRouteLit | null>> = {
  leaf: { hover: DETAIL_FULL, click: DETAIL_FULL },
  tgwCollapsed: { hover: DETAIL_FULL, click: DETAIL_FULL },
  tgwOpen: { hover: DETAIL_FULL, click: DETAIL_FULL },
  vpcCollapsed: { hover: DETAIL_FULL, click: DETAIL_INGRESS_ONLY },
  vpcOpen: { hover: DETAIL_UP, click: DETAIL_UP },
  peerVpc: { hover: DETAIL_PEERS_ONLY, click: DETAIL_PEERS_ONLY },
};

// The row of DetailViewRouteLitRule for one object. `expandable`: a transit
// gateway with a toggle (one of the open account's own).
export function detailLitState(label: string, expandable: boolean, open: boolean, peer = false): DetailLitState {
  if (label === "Vpc" && peer) return "peerVpc";
  if (label === "Vpc") return open ? "vpcOpen" : "vpcCollapsed";
  if (label === "TransitGateway" && expandable) return open ? "tgwOpen" : "tgwCollapsed";
  return "leaf";
}

export function detailTierOf(label: string, tgwMode?: string): DetailTierId | null {
  if (label === "TransitGateway") return tgwMode === "shared" ? "SharedTGW" : "MasterTGW";
  return label in DetailViewTierFlow ? (label as DetailTierId) : null;
}
