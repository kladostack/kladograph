import { LIGHT_BOARD, type BoardPalette } from "./providers/aws/boardPalette";
import { DRAWN_ICONS, getAccountViewIcon, getIconPath } from "./providers/aws/icons";
import type { LayoutName } from "./types";

type StyleRule = { selector: string; style: Record<string, unknown> };

// Link color per relationship type (used by the stylesheet and the legend).
export const EDGE_COLORS: Record<string, string> = {
  ATTACHES: "#7017E6",
  PEERS_WITH: "#E7157B",
  ROUTES_TO: "#00A4A6",
  VPC_PEERS_WITH: "#E07B00",
  TGW_VGW: "#0F9D58",
  CONNECTS: "#C7137A",
  USES: "#DD3522",
  HAS_IGW: "#7D8998",
  HAS_NATGW: "#1B8F4F",
  HAS_ROUTE_TABLE: "#7017E6",
  EGRESS_TO: "#0EA5A6",
  INGRESS_TO: "#C2410C",
};

const LEAF_SIZE = 50;

// Chip size for the Dynamic view's chipset overview (the initial all-TGW page).
// The layout in TopologyGraph builds the board around these, so they live here
// as the single source of truth for both the stylesheet and the layout.
export const CHIP_W = 180;
export const CHIP_H = 96;

// Gateway rows on an overview tier. Compact enough to sit in a wrapping grid.
// A click never resizes one: its details are in the hover card and the panel.
export const CGW_BOX_W = 220;
export const CGW_BOX_H = 44;
// The DX table's objects on the overview. Customer Networks is one thin
// upright rectangle in both views.
export const DXGW_BOX_W = 190;
export const DX_BOX_W = 170;
export const NETWORKS_W = 46;
export const NETWORKS_H = 300;
// Object names in overview rows, the same size as the card titles.
export const ROW_FONT = 20;
// A Shield object: half a row wide, as tall as the tier's account card.
export const SHIELD_W = CGW_BOX_W / 2;
// Account view core objects: an icon with the name under it, in a column
// ACCT_CELL_W wide. The layout reads both (accountBoard.ts).
export const ACCT_ICON_SIZE = 48;
export const ACCT_CELL_W = 160;
// The name plate under the icon. The board layer draws it (a fixed width, so
// routes can end on its left edge) and the name on top of it (layerText.ts).
export const ACCT_PLATE_W = ACCT_CELL_W - 8;
export const ACCT_PLATE_H = 24;
export const ACCT_PLATE_GAP = 6;
export const ACCT_NAME_FONT = 13;
// A subnet's range, centred on its rectangle (drawn by the board layer).
export const SUBNET_FONT = 10;
// A collapsed VPC's icon, and an expanded VPC's padding (the layout wires the
// inside of the box and needs to know where its top edge is).
export const VPC_ICON_SIZE = 54;
// A collapsed VPC is a compound node: its tile is the icon plus this padding
// on each side. Explicit, so an open VPC's placeholder can match it exactly.
export const VPC_TILE_PAD = 10;
// A detailed view ingress object: exactly a collapsed VPC's tile.
export const INGRESS_TILE = VPC_ICON_SIZE + 2 * VPC_TILE_PAD;
// A disabled ingress column object: muted, not hidden.
export const INGRESS_IDLE_OPACITY = 0.4;
// The clickable badge in its top right corner.
const INGRESS_BADGE = 22;
const CLICK_BADGE = "/icons/hand-click.svg";
const INGRESS_ICON_LABELS = ["LoadBalancer", "ApiGateway", "WafWebAcl", "CloudFront", "ShieldTier"];
export const VPC_BOX_PAD = 34;
export const AZ_BOX_PAD = 24;


// Rows that are not CGW_BOX_W wide, by node label.
const ROW_W: Record<string, number> = {
  ShieldTier: SHIELD_W,
  DirectConnectGateway: DXGW_BOX_W,
  DirectConnect: DX_BOX_W,
  CustomerNetworks: NETWORKS_W,
};

export function cgwBoxWidth(ele: { data: (name: string) => unknown }): number {
  return ROW_W[String(ele.data("nodeLabel"))] ?? CGW_BOX_W;
}

export function cgwBoxHeight(ele: { data: (name: string) => unknown }): number {
  const fixed = ele.data("boxH");
  if (typeof fixed === "number") return fixed;
  if (ele.data("nodeLabel") === "CustomerNetworks") return NETWORKS_H;
  return CGW_BOX_H;
}

// Text on the overview board and its rows: the app's UI face (loaded in
// main.tsx, weights 400 / 600 / 700).
export const BOARD_FONT = '"Atkinson Hyperlegible Next", system-ui, -apple-system, "Segoe UI", sans-serif';

// Colours come from the theme's palette (providers/aws/boardPalette.ts). The
// caller memoizes the result per theme: a new stylesheet restyles every element.
// A web ACL or Shield and the rows it directly protects, while one of them is
// hovered or selected (TopologyGraph `markProtection`).
export const PROTECT_CLASS = "protect-on";

export function getStylesheet(p: BoardPalette = LIGHT_BOARD, font: string = BOARD_FONT): StyleRule[] {
  const base: StyleRule[] = [
    // Generic fallback.
    {
      selector: "node",
      style: {
        "font-size": 8,
        "font-family": "Segoe UI, system-ui, sans-serif",
        color: p.nodeLabel,
        label: "data(displayLabel)",
        "text-wrap": "wrap",
        // Always set. When no rule sets opacity, Cytoscape reads it as null, and
        // any change between null and a value re-sorts every element by z-order:
        // a whole-graph cost on every highlight that is added or removed.
        opacity: 1,
      },
    },

    // ---- Backbone / leaf nodes with icons (uniform size) ----
    {
      selector: ".TransitGateway, .InternetGateway, .NatGateway, .VpnConnection, .VpnGateway, .CustomerGateway",
      style: {
        width: LEAF_SIZE,
        height: LEAF_SIZE,
        "z-index": 3,
        shape: "round-rectangle",
        "background-color": "#ffffff",
        "background-image": (ele: any) => getIconPath(ele.data("nodeLabel")) ?? "none",
        "background-fit": "contain",
        "background-opacity": 0,
        "border-width": 0,
        "text-valign": "bottom",
        "text-halign": "center",
        "text-margin-y": 3,
        "font-weight": 600,
      },
    },
    {
      // TGW is a collapsible backbone node: prefix its label with + / - .
      selector: ".TransitGateway",
      style: {
        width: LEAF_SIZE + 6,
        height: LEAF_SIZE + 6,
        label: (ele: any) =>
          `${ele.data("collapsed") ? "[+]" : "[-]"} ${ele.data("displayLabel")}`,
        "font-weight": 700,
        "font-size": 9,
      },
    },

    // ---- Chipset overview (initial all-TGW page of the Dynamic view) ----
    {
      // Overview tier rows. White rows, name only,
      // and a height the layout grows when the row is opened.
      selector: ".tray-card",
      style: {
        width: (ele: { data: (name: string) => unknown }) => cgwBoxWidth(ele),
        height: (ele: { data: (name: string) => unknown }) => cgwBoxHeight(ele),
        shape: "round-rectangle",
        "corner-radius": 8,
        "background-image": "none",
        "background-opacity": 1,
        "background-color": p.rowFill,
        "border-width": 2,
        "border-color": p.rowBorder,
        label: "data(displayLabel)",
        // `left` draws the label outside the node. `left-inside` keeps it in the box.
        "text-valign": "center",
        "text-halign": "left-inside",
        "text-justification": "left",
        // Padding is added to the drawn width and height, so it makes the next
        // box overlap this one. Inset the label with a margin instead.
        padding: 0,
        "text-margin-x": 12,
        "text-margin-y": 0,
        "text-wrap": "ellipsis",
        "text-max-width": CGW_BOX_W - 28,
        // The card titles' size (ROW_FONT). The name itself is drawn by the
        // board layer (see the label rule at the end); these values still set
        // its colour and opacity per state.
        "font-family": font,
        "font-size": ROW_FONT,
        "font-weight": 600,
        color: p.rowText,
        "text-outline-width": 0,
        "z-index": 6,
        "overlay-opacity": 0,
      },
    },
    {
      // Account view objects, in both tables: the tier icon on a small white
      // tile, its name centred on the plate under it (the plate is drawn by
      // the board layer). Account and region are in the hover card and the
      // detail window, not on the board.
      selector: ".acct-obj",
      style: {
        width: ACCT_ICON_SIZE,
        height: ACCT_ICON_SIZE,
        shape: "round-rectangle",
        "corner-radius": 10,
        "background-image": (ele: any) => getAccountViewIcon(ele.data("nodeLabel")) ?? "none",
        "background-fit": "none",
        "background-width": "70%",
        "background-height": "70%",
        "background-position-x": "50%",
        "background-position-y": "50%",
        "background-clip": "none",
        "background-opacity": 1,
        "background-color": p.rowFill,
        "border-width": 1.5,
        "border-color": p.rowBorder,
        label: (ele: any) =>
          String((ele.data("nodeLabel") === "TransitGateway" ? ele.data("trayLabel") : null) ?? ele.data("displayLabel") ?? ""),
        "text-valign": "bottom",
        "text-halign": "center",
        "text-justification": "center",
        padding: 0,
        "text-margin-x": 0,
        // The name's line centred on the plate.
        "text-margin-y": ACCT_PLATE_GAP + (ACCT_PLATE_H - ACCT_NAME_FONT * 1.2) / 2,
        "text-wrap": "ellipsis",
        "text-max-width": ACCT_PLATE_W - 14,
        "font-family": font,
        "font-size": ACCT_NAME_FONT,
        "font-weight": 600,
        color: p.rowText,
        "text-outline-width": 0,
        "z-index": 6,
        "overlay-opacity": 0,
      },
    },
    {
      // Account view ingress column: a collapsed VPC's tile, no name, its
      // icon centred and a hand badge in the top right corner that marks it
      // as clickable. Colours are the core table's (`.acct-obj`).
      selector: ".acct-ingress",
      style: {
        width: INGRESS_TILE,
        height: INGRESS_TILE,
        label: "",
      },
    },
    // Two images per label: the icon, then the badge (Cytoscape takes lists
    // for these, one entry per image).
    ...INGRESS_ICON_LABELS.map((label) => ({
      selector: `.acct-ingress[nodeLabel = "${label}"]`,
      style: {
        "background-image": [getAccountViewIcon(label) ?? "none", CLICK_BADGE],
        "background-fit": ["none", "none"],
        "background-width": ["70%", `${INGRESS_BADGE}px`],
        "background-height": ["70%", `${INGRESS_BADGE}px`],
        "background-position-x": ["50%", `${INGRESS_TILE - INGRESS_BADGE - 3}px`],
        "background-position-y": ["50%", "3px"],
        "background-clip": ["none", "none"],
        "background-image-opacity": [1, 1],
      } as any,
    })),
    {
      // Customer Networks: a thin upright rectangle, its name drawn along it.
      selector: ".CustomerNetworks.acct-obj",
      style: {
        width: NETWORKS_W,
        height: (ele: { data: (name: string) => unknown }) => cgwBoxHeight(ele),
        "background-image": "none",
      },
    },
    {
      // A circuit of an account that is not collected: muted and dashed.
      selector: ".dx-uncollected",
      style: { "border-style": "dashed", "border-color": p.muted, "background-image-opacity": 0.5, color: p.muted },
    },
    {
      // Account view NAT gateway: its name on a core-table plate (drawn by
      // the board layer), with the core-table name style.
      selector: ".NatGateway.acct-leaf",
      style: {
        "text-valign": "bottom",
        "text-halign": "center",
        "text-margin-y": ACCT_PLATE_GAP + (ACCT_PLATE_H - ACCT_NAME_FONT * 1.2) / 2,
        "text-wrap": "ellipsis",
        "text-max-width": ACCT_PLATE_W - 14,
        "font-family": font,
        "font-size": ACCT_NAME_FONT,
        "font-weight": 600,
        color: p.rowText,
        "text-outline-width": 0,
      },
    },
    {
      // Half a row wide and tall: the label sits in the middle of the object.
      selector: ".ShieldTier.tray-card",
      style: {
        width: SHIELD_W,
        "text-halign": "center",
        "text-justification": "center",
        "text-margin-x": 0,
        "text-wrap": "wrap",
        "text-max-width": SHIELD_W - 16,
        "background-image": DRAWN_ICONS.ShieldTier,
        "background-fit": "none",
        "background-width": 48,
        "background-height": 48,
        "background-position-x": "50%",
        "background-position-y": 10,
        "background-clip": "none",
      },
    },
    {
      // The row shows the name. displayLabel on a transit gateway is the icon text.
      selector: ".TransitGateway.tray-card",
      style: { label: "data(trayLabel)" },
    },
    // ---- TGW route tables (per-account) ----
    // ---- Subnets: flat rectangles (green public / blue private) ----
    {
      selector: ".Subnet",
      style: {
        width: 84,
        height: 54,
        shape: "round-rectangle",
        "corner-radius": 6,
        "background-image": "none",
        "background-opacity": 1,
        "background-color": (ele: any) => (ele.data("isPublic") ? p.subnetPublicFill : p.subnetPrivateFill),
        "border-width": 1.5,
        "border-color": (ele: any) => (ele.data("isPublic") ? p.subnetPublicBorder : p.subnetPrivateBorder),
        label: "data(displayLabel)",
        "text-valign": "center",
        "text-halign": "center",
        "text-wrap": "ellipsis",
        "text-max-width": 76,
        color: "#ffffff",
        "font-weight": 700,
        "font-size": 9,
        "text-outline-width": 0,
      },
    },

    // ---- Containers: Region -> VPC -> AZ ----
    {
      selector: ".Region",
      // Only a container: the board layer draws its dashed rectangle and name.
      style: {
        shape: "round-rectangle",
        "background-opacity": 0,
        "min-width": 120,
        "min-height": 80,
        "border-width": 0,
        label: "",
        padding: "18px",
        // Not an object: a click inside it reaches the canvas.
        events: "no",
      },
    },
    {
      // Common VPC label (name + CIDRs) with a +/- collapse marker.
      selector: ".Vpc",
      style: {
        label: "data(displayLabel)",
        "text-wrap": "wrap",
        "font-size": 10,
        "font-weight": 700,
        color: p.vpcLabel,
      },
    },
    {
      // Collapsed VPC: shown as the AWS VPC icon (a single object).
      selector: ".Vpc[?collapsed]",
      style: {
        shape: "round-rectangle",
        width: VPC_ICON_SIZE,
        padding: VPC_TILE_PAD,
        height: VPC_ICON_SIZE,
        "background-color": "#ffffff",
        "background-image": DRAWN_ICONS.Vpc,
        "background-fit": "contain",
        "background-opacity": 0,
        "border-width": 0,
        "text-valign": "bottom",
        "text-halign": "center",
        "text-margin-y": 3,
      },
    },
    {
      // Expanded VPC: a rectangle container that holds its AZ boxes.
      selector: ".Vpc[!collapsed]",
      style: {
        shape: "round-rectangle",
        "background-color": p.vpcTint,
        "background-opacity": 0.05,
        "background-image": "none",
        "min-width": 90,
        "min-height": 60,
        "border-width": 2,
        "border-color": p.vpcTint,
        // Its name stays on the placeholder in the VPC row. The padding leaves
        // room inside the top edge for the container's connection lines; the
        // layout adds the height of the wiring bundle (`bundleH`).
        label: "",
        padding: (ele: any) => `${VPC_BOX_PAD + (Number(ele.data("bundleH")) || 0)}px`,
      },
    },
    {
      // Ingress map: the open VPC is framed by the layout's `Subnets` box.
      // Same padding, so nothing moves.
      selector: ".Vpc[!collapsed].imap-vpc",
      style: { "border-width": 0, "background-opacity": 0 },
    },
    {
      // Account view VPC-tier icons (collapsed VPC, NAT, internet gateway):
      // the core-table tile with the icon inside, so hover and the lit path
      // change the tile's colour like a core-table object's.
      selector: ".NatGateway.acct-leaf, .InternetGateway.acct-leaf, .Vpc.acct-leaf[?collapsed]",
      style: {
        shape: "round-rectangle",
        "corner-radius": 10,
        "background-fit": "none",
        "background-width": "70%",
        "background-height": "70%",
        "background-position-x": "50%",
        "background-position-y": "50%",
        "background-clip": "none",
        "background-opacity": 1,
        "background-color": p.rowFill,
        "border-width": 1.5,
        "border-color": p.rowBorder,
      },
    },
    // The detailed view turns the NAT and internet gateway glyphs a quarter
    // clockwise.
    { selector: ".NatGateway.acct-leaf", style: { "background-image": DRAWN_ICONS.NatGatewayDetail } },
    { selector: ".InternetGateway.acct-leaf", style: { "background-image": DRAWN_ICONS.InternetGatewayDetail } },
    {
      selector: ".AvailabilityZone",
      style: {
        shape: "round-rectangle",
        "background-color": p.azTint,
        "background-opacity": 0.05,
        "border-width": 1.5,
        "border-style": "dashed",
        "border-color": p.azTint,
        label: "data(displayLabel)",
        // Inside the box, along its top edge.
        "text-valign": "top",
        "text-halign": "center",
        "font-size": 9,
        "font-weight": 600,
        color: p.azLabel,
        // Room under the objects for the zone's under bus (subnet -> NAT).
        padding: `${AZ_BOX_PAD}px`,
        "text-margin-y": 14,
      },
    },

    // ---- Edges ----
    {
      selector: "edge",
      style: {
        width: 1.5,
        "curve-style": "bezier",
        "line-color": p.edge,
        "target-arrow-color": p.edge,
        "target-arrow-shape": "triangle",
        "arrow-scale": 0.8,
        opacity: 0.9,
      },
    },
    {
      // The detailed view carries these on its wiring (backbone, tier lines,
      // leads), never as a direct line across the page.
      selector: "edge.ATTACHES, edge.HAS_ROUTE_TABLE, edge.USES, edge.CONNECTS",
      style: { display: "none" },
    },
    {
      selector: "edge.ATTACHES",
      style: { width: 3, "line-color": EDGE_COLORS.ATTACHES, "target-arrow-color": EDGE_COLORS.ATTACHES },
    },
    {
      selector: "edge.PEERS_WITH",
      style: {
        width: 3,
        "line-style": "dashed",
        "line-color": EDGE_COLORS.PEERS_WITH,
        "target-arrow-color": EDGE_COLORS.PEERS_WITH,
        "source-arrow-color": EDGE_COLORS.PEERS_WITH,
        "source-arrow-shape": "triangle",
      },
    },
    {
      // Reveal-on-select edges (subnet routing, VPC peering) are hidden until a
      // related node is selected. The fixed dash pattern lets us animate
      // line-dash-offset for a "traffic flowing to the target" effect.
      selector: "edge.reveal",
      style: {
        display: "none",
        "line-style": "dashed",
        "line-dash-pattern": [6, 4],
        width: 2,
      },
    },

    {
      // Links on the chipset overview are never drawn as direct lines -- they would
      // cut straight through the packages. These classes mark the relations the
      // layout turns into routed traces on the board layer: peerings, and the
      // derived board links (ownership, TGW <-> edge gateway, edge <-> external
      // gateway). The raw edges themselves stay hidden, board links always.
      selector: "edge.chip-link, edge.board-link",
      style: { display: "none" },
    },

    {
      // Chipset hover focus: everything off the hovered object's path drops back,
      // and everything on it stays at full strength. Pure class toggles (no inline
      // styles, no animation) so it is instant.
      selector: ".chip-dim",
      style: { opacity: 0.12, "text-opacity": 0.12 },
    },

    // ---- Selection / highlight ----
    { selector: "node:selected", style: { "border-width": 3, "border-color": "#f59e0b" } },
    {
      selector: "edge:selected",
      style: { width: 4, "line-color": "#f59e0b", "target-arrow-color": "#f59e0b", "z-index": 20 },
    },
    { selector: ".faded", style: { opacity: 0.12, "text-opacity": 0.12 } },
    // Half-faded: used for non-selected TGWs so they stay visible and clickable.
    { selector: ".dimmed", style: { opacity: 0.45, "text-opacity": 0.5 } },
    {
      // Account view ingress column: an object no hovered or selected VPC
      // enables is muted. The lit rules below bring a lit one back to full.
      selector: ".acct-ingress.ingress-idle",
      style: { opacity: INGRESS_IDLE_OPACITY },
    },
    { selector: ".highlighted", style: { opacity: 1, "text-opacity": 1 } },
    {
      // A clicked gateway keeps the same orange as hover until the selection
      // is cleared. Hover does not repaint while that selection is active.
      selector:
        ".tray-card.highlighted, .tray-card:selected, .left-reserve.highlighted, .acct-obj:selected, .acct-obj.highlighted, .acct-obj.acct-path-hot",
      style: {
        "background-color": p.rowLitFill,
        "border-color": p.rowLitBorder,
        "border-width": 3,
        color: p.rowLitText,
        opacity: 1,
        "text-opacity": 1,
      },
    },
    {
      // Hover is colour only, and this rule is last so it wins while the pointer
      // is on the card. Leaving removes the class in the same turn.
      selector: ".tray-card.hovered, .left-reserve.hovered, .acct-obj.hovered",
      style: {
        "background-color": p.rowLitFill,
        "border-color": p.rowLitBorder,
        "border-width": 3,
        color: p.rowLitText,
        opacity: 1,
        "text-opacity": 1,
      },
    },
    {
      // Account view: the VPC tier's objects (collapsed VPC, subnet, NAT,
      // internet gateway) take the core-table colours when hovered, selected
      // or on the lit path. The tile behind an icon becomes visible.
      selector:
        ".Subnet.acct-leaf.hovered, .NatGateway.acct-leaf.hovered, .InternetGateway.acct-leaf.hovered, .Vpc.acct-leaf[?collapsed].hovered, .Subnet.acct-leaf:selected, .NatGateway.acct-leaf:selected, .InternetGateway.acct-leaf:selected, .Vpc.acct-leaf[?collapsed]:selected, .Subnet.acct-leaf.highlighted, .NatGateway.acct-leaf.highlighted, .InternetGateway.acct-leaf.highlighted, .Vpc.acct-leaf[?collapsed].highlighted, .Subnet.acct-leaf.acct-path-hot, .NatGateway.acct-leaf.acct-path-hot, .InternetGateway.acct-leaf.acct-path-hot, .Vpc.acct-leaf[?collapsed].acct-path-hot",
      style: {
        "background-color": p.rowLitFill,
        "background-opacity": 1,
        "border-color": p.rowLitBorder,
        "border-width": 3,
        color: p.rowLitText,
        opacity: 1,
        "text-opacity": 1,
      },
    },
    {
      // Protection: a green ring outside the row and the path's orange fill,
      // on the protector and on every object it protects, so the related
      // objects read as lit too. The row keeps its own border. Never dimmed.
      selector: `.tray-card.${PROTECT_CLASS}`,
      style: {
        "background-color": p.rowLitFill,
        color: p.rowLitText,
        "outline-width": 4,
        "outline-color": p.protectRing,
        "outline-offset": 3,
        "outline-opacity": 1,
        opacity: 1,
        "text-opacity": 1,
      },
    },
    {
      // Every lit object related to the hovered or selected one: the same lit
      // colours, 20% lighter. The object itself keeps them (last rule).
      selector:
        ".tray-card.highlighted, .tray-card.lit-path, .left-reserve.highlighted, .left-reserve.lit-path, .acct-obj.highlighted, .acct-obj.acct-path-hot, .Subnet.acct-leaf.highlighted, .NatGateway.acct-leaf.highlighted, .InternetGateway.acct-leaf.highlighted, .Vpc.acct-leaf[?collapsed].highlighted, .Subnet.acct-leaf.acct-path-hot, .NatGateway.acct-leaf.acct-path-hot, .InternetGateway.acct-leaf.acct-path-hot, .Vpc.acct-leaf[?collapsed].acct-path-hot",
      style: { "background-color": p.rowPathFill, "border-color": p.rowPathBorder },
    },
    {
      selector: `.tray-card.${PROTECT_CLASS}`,
      style: { "background-color": p.rowPathFill },
    },
    {
      // A peered VPC on the lit path: 40% lighter.
      selector: ".acct-obj.lit-peer, .Vpc.acct-leaf[?collapsed].lit-peer",
      style: { "background-color": p.rowPeerFill, "border-color": p.rowPeerBorder },
    },
    {
      // The hovered or selected object itself: the full lit colours.
      selector:
        ".tray-card.lit-self, .left-reserve.lit-self, .tray-card.hover-self, .left-reserve.hover-self, .acct-obj.lit-self, .acct-obj.hovered, .Subnet.acct-leaf.lit-self, .NatGateway.acct-leaf.lit-self, .InternetGateway.acct-leaf.lit-self, .Vpc.acct-leaf[?collapsed].lit-self, .Subnet.acct-leaf.hovered, .NatGateway.acct-leaf.hovered, .InternetGateway.acct-leaf.hovered, .Vpc.acct-leaf[?collapsed].hovered",
      style: { "background-color": p.rowLitFill, "border-color": p.rowLitBorder },
    },
    {
      // Ingress map peer ring: a collapsed VPC on a lit peering, or an
      // ingress object of a subnet's VPC, is not lit; the peering highlight
      // runs around its tile instead (an outline, so no geometry change).
      selector: ".Vpc.imap-peer, .imap-res.imap-peer",
      style: {
        "outline-width": 5,
        "outline-color": p.peerHighlight,
        "outline-offset": 3,
        "outline-opacity": 1,
      } as any,
    },
    {
      // Ingress map: a VPC with no subnet, nothing to open. Muted, inert.
      selector: ".Vpc.imap-off",
      style: { opacity: INGRESS_IDLE_OPACITY },
    },
    {
      // Ingress map: one resource per tile, its name under it in the row
      // gap, no hand badge. Late, so the account view's label rules do not
      // override it. The hover card carries a name too long for the gap.
      selector: ".acct-ingress.imap-res",
      style: {
        label: "data(displayLabel)",
        "font-size": 10,
        "font-weight": 700,
        color: p.vpcLabel,
        "text-valign": "bottom",
        "text-halign": "center",
        "text-margin-y": 2,
        "text-wrap": "ellipsis",
        "text-max-width": INGRESS_TILE + 24,
        "background-image-opacity": [1, 0],
      } as any,
    },
    {
      // An object inside a collapsed core card. The layout still measures it,
      // so it has to stay `:visible`, and it must not change `display`,
      // `opacity` (to 0) or `events`: each of those makes Cytoscape re-sort
      // every element in the graph. It is transparent and 1px instead, so it
      // never catches the pointer. Last, so no highlight brings it back.
      // A VPCs-only region port is drawn the same way: its region card is
      // what the reader sees and points at.
      selector: ".card-tucked, .lr-off, .VpcPort",
      style: {
        "background-opacity": 0,
        "border-opacity": 0,
        "text-opacity": 0,
        width: 1,
        height: 1,
      },
    },
    // Object names the board layer draws (layerText.ts), not Cytoscape's
    // resampled label textures. Last, so no state rule brings a label back.
    // The Shield tile and the ingress map's resources keep their own.
    { selector: ".tray-card, .Subnet, .acct-obj, .NatGateway.acct-leaf", style: { label: "" } },
    { selector: ".ShieldTier.tray-card", style: { label: "data(displayLabel)" } },
    { selector: ".acct-ingress.imap-res", style: { label: "data(displayLabel)" } },
  ];

  const edgeColorRules: StyleRule[] = Object.entries(EDGE_COLORS)
    .filter(([type]) => type !== "ATTACHES" && type !== "PEERS_WITH")
    .map(([type, color]) => ({
      selector: `edge.${type}`,
      style: { "line-color": color, "target-arrow-color": color },
    }));

  // After the per-type colours, which it overrides.
  const litEdge: StyleRule = {
    // Detailed view: a VPC peering, or a subnet's route to another VPC, is
    // lit as a plain line in the board's lit orange. No moving dashes.
    selector: "edge.reveal.acct-lit-edge",
    style: {
      "line-style": "solid",
      "line-color": p.lit,
      "target-arrow-color": p.lit,
      "source-arrow-color": p.lit,
      width: 3,
    },
  };
  return [...base, ...edgeColorRules, litEdge];
}

export function layoutFor(_name: LayoutName): Record<string, unknown> {
  // Only the organic (fcose) layout is supported. Tuned so backbone TGWs spread
  // apart (long peering edges) while children inside AZ/VPC boxes stay compact
  // (strong compound gravity, small separation, tight tiling of edgeless nodes).
  return {
    name: "fcose",
    quality: "proof",
    randomize: true,
    animate: true,
    animationDuration: 500,
    nodeDimensionsIncludeLabels: true,
    uniformNodeDimensions: false,
    nodeSeparation: 55,
    idealEdgeLength: (edge: any) => (edge.hasClass("PEERS_WITH") ? 220 : 70),
    nodeRepulsion: 4500,
    gravity: 0.35,
    gravityRangeCompound: 2.0,
    gravityCompound: 3.0,
    nestingFactor: 0.4,
    tile: true,
    tilingPaddingVertical: 6,
    tilingPaddingHorizontal: 6,
    packComponents: true,
    numIter: 2500,
    fit: true,
    padding: 45,
  };
}
