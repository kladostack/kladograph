// Every colour the overview board uses, per theme. The canvas layer, the
// Cytoscape stylesheet and the ghost rows all read from here; no board colour
// is written anywhere else. The values are the reference in doc/developer-guide/colors/aws.md.

import type { Theme } from "../../theme";

export interface BoardPalette {
  canvas: string;
  // Account cards. A card under the pointer or clicked takes `cardHot`, a cool
  // tint that sits apart from the green regions and the orange lit routes.
  cardFill: string;
  cardHot: string;
  cardBorder: string;
  cardBorderHot: string;
  cardBorderTgw: string;
  cardBorderTgwHot: string;
  cardTitle: string;
  // A core card matched by the toolbar search: its border and its width
  // (thicker on the light canvas, where green reads weaker). The search
  // field's `--search-hit` token is the same colour.
  searchHit: string;
  searchHitWidth: number;
  // Tier titles and dividers. `muted` is an empty tier: it reads as disabled.
  tierTitle: string;
  tierRule: string;
  muted: string;
  // Region cards and their name pill.
  regionFill: string;
  regionBorder: string;
  regionHotFill: string;
  regionHotBorder: string;
  pillFill: string;
  pillBorder: string;
  pillText: string;
  // Wiring and lit routes.
  wire: string;
  wireAlpha: number;
  lit: string;
  // The slot an open card left in its card line.
  slotFill: string;
  slotBorder: string;
  // An open card's border, its expander line and bullet: the card's own
  // border, sharpened. Open cards and ingress cards cast a deep shadow.
  openBorder: string;
  openBorderTgw: string;
  openShadow: string;
  // Expand / collapse toggle: closed, then open. `headHot` is the title
  // strip under the pointer: a light tint of the toggle's violet. The
  // toggle on that strip turns `toggleHot*` (closed) / `toggleOpenHotFill`.
  headHot: string;
  toggleHotFill: string;
  toggleHotGlyph: string;
  toggleOpenHotFill: string;
  toggleFill: string;
  toggleBorder: string;
  toggleGlyph: string;
  toggleOpenFill: string;
  toggleOpenGlyph: string;
  // Launch tab on an open transit-gateway card: idle (the open border
  // violet), hover, pressed, and its label and arrow disc.
  launchFill: string;
  launchHot: string;
  launchDown: string;
  launchInk: string;
  // Board rows: plain, then on a hover or click path.
  rowFill: string;
  rowBorder: string;
  rowText: string;
  rowLitFill: string;
  rowLitBorder: string;
  rowLitText: string;
  // Lit objects related to the hovered or clicked one (not the object
  // itself): the lit colours, 20% lighter; a peered VPC 40% lighter.
  // Derived, never written.
  rowPathFill: string;
  rowPathBorder: string;
  rowPeerFill: string;
  rowPeerBorder: string;
  // The ring on a web ACL or Shield and the rows it protects, and the
  // glowing sheath around the orange route between them.
  protectRing: string;
  // A DX's number of circuits.
  countBadge: string;
  // The bars in the security group shield. Its border is `lit`.
  groupBars: string;
  // A network ACL's deny. Its allow is `protectRing`.
  deny: string;
  protectSheath: string;
  protectGlow: string;
  // Detailed view: a highlighter band over every lit VPC peering route, one
  // band however many peerings share a wire. Under the traffic arrows.
  peerHighlight: string;
  // The same band over a lit Direct Connect path, in both views.
  dxHighlight: string;
  // The pulse on that path, and its width either side of the orange. The dark
  // board's is the protected sheath's green. On the light board green is too
  // weak over the band, so it is blue and wider.
  dxPulse: string;
  dxPulseGlow: string;
  dxPulsePad: number;
  peerHighlightAlpha: number;
  peerHighlightW: number;
  // Sheath width either side of the orange, model units, and its glow blur in
  // screen pixels. The light board needs less: green on white reads wider.
  protectSheathPad: number;
  protectGlowBlur: number;
  // Account view: the dashed rectangle around one account's objects in a
  // tier, and one colour per region (a region keeps its colour on the whole
  // page; the list wraps).
  groupAccount: string;
  // Account view traffic, lit on a click: out of a VPC or subnet to its
  // route table (egress), and from the tables in (ingress). Phosphor tones,
  // drawn with a soft glow, well away from the route-lit orange.
  flowEgress: string;
  flowIngress: string;
  // An open VPC's placeholder in the VPC row: the plate behind its icon.
  vpcOpenFill: string;
  // The band under every second tier: the canvas, one small step off.
  tierBand: string;
  groupRegions: readonly string[];
  // A region rectangle's fill: its own border colour at this alpha.
  groupRegionFillAlpha: number;
  // The account view's transit gateway subtree.
  nodeLabel: string;
  vpcLabel: string;
  vpcTint: string;
  azTint: string;
  azLabel: string;
  // Subnet rectangles: fill, border; the label is white on both.
  subnetPublicFill: string;
  subnetPublicBorder: string;
  subnetPrivateFill: string;
  subnetPrivateBorder: string;
  edge: string;
}

type BasePalette = Omit<BoardPalette, "rowPathFill" | "rowPathBorder" | "rowPeerFill" | "rowPeerBorder">;

const LIGHT_BASE: BasePalette = {
  canvas: "#f6f8fb",
  cardFill: "#ffffff",
  cardHot: "#E0E4FF",
  cardBorder: "#8B98A8",
  cardBorderHot: "#6366F1",
  cardBorderTgw: "#5B23FF",
  cardBorderTgwHot: "#3B0FD4",
  cardTitle: "#1e293b",
  searchHit: "#16A34A",
  searchHitWidth: 5,
  tierTitle: "#0f172a",
  tierRule: "#1e293b",
  muted: "#94a3b8",
  regionFill: "#F8FBF8",
  regionBorder: "#B7C6B5",
  regionHotFill: "#E3EDE3",
  regionHotBorder: "#7E967C",
  pillFill: "#D5F0E5",
  pillBorder: "#047857",
  pillText: "#046C4E",
  wire: "#94a3b8",
  wireAlpha: 0.7,
  lit: "#C2410C",
  slotFill: "#e9edf3",
  slotBorder: "#CBD5E1",
  openBorder: "#475569",
  openBorderTgw: "#4A0FFF",
  openShadow: "rgba(16, 39, 64, 0.37)",
  headHot: "#E2D8FF",
  toggleHotFill: "#7C3AED",
  toggleHotGlyph: "#ffffff",
  toggleOpenHotFill: "#9B6BFF",
  toggleFill: "#F1EDFF",
  toggleBorder: "#8B5CF6",
  toggleGlyph: "#6D28D9",
  toggleOpenFill: "#6D28D9",
  toggleOpenGlyph: "#ffffff",
  launchFill: "#4A0FFF",
  launchHot: "#6D3DFF",
  launchDown: "#3300C2",
  launchInk: "#ffffff",
  rowFill: "#ffffff",
  rowBorder: "#94a3b8",
  rowText: "#1e293b",
  rowLitFill: "#FDBA74",
  rowLitBorder: "#C2410C",
  rowLitText: "#7c2d12",
  protectRing: "#16A34A",
  countBadge: "#15803D",
  groupBars: "#7C3AED",
  deny: "#DC2626",
  protectSheath: "#3DFF8F",
  protectGlow: "rgba(34, 230, 120, 0.55)",
  peerHighlight: "#8B5A2B",
  dxHighlight: "#A855F7",
  dxPulse: "#1D4ED8",
  dxPulseGlow: "rgba(37, 99, 235, 0.7)",
  dxPulsePad: 5.5,
  peerHighlightAlpha: 0.55,
  peerHighlightW: 16,
  protectSheathPad: 3.5,
  protectGlowBlur: 6,
  groupAccount: "#475569",
  tierBand: "#ECEFF5",
  vpcOpenFill: "#DDD6FE",
  flowEgress: "#2563EB",
  flowIngress: "#16A34A",
  groupRegions: ["#0E7490", "#7C3AED", "#BE185D", "#1D4ED8", "#4D7C0F", "#A16207", "#0F766E", "#A21CAF"],
  groupRegionFillAlpha: 0.05,
  nodeLabel: "#243b53",
  vpcLabel: "#5A17B8",
  vpcTint: "#7017E6",
  azTint: "#147EBA",
  subnetPublicFill: "#2E7D32",
  subnetPublicBorder: "#1B5E20",
  subnetPrivateFill: "#1E5FBF",
  subnetPrivateBorder: "#154A9E",
  azLabel: "#0F6390",
  edge: "#b0bec5",
};

// Deep blue-slate rather than black, so cards lift off the canvas without
// glare; the same hues as the light board, lifted for a dark ground.
const DARK_BASE: BasePalette = {
  canvas: "#0f1622",
  cardFill: "#172131",
  cardHot: "#262d5c",
  cardBorder: "#3a4a63",
  cardBorderHot: "#818cf8",
  cardBorderTgw: "#8b7cf6",
  cardBorderTgwHot: "#a99cff",
  cardTitle: "#e6edf7",
  searchHit: "#4ADE80",
  searchHitWidth: 3.5,
  tierTitle: "#e6edf7",
  tierRule: "#46566f",
  muted: "#4b5b72",
  regionFill: "#12221c",
  regionBorder: "#2f5545",
  regionHotFill: "#183126",
  regionHotBorder: "#3f7a60",
  pillFill: "#0f3b2e",
  pillBorder: "#34d399",
  pillText: "#a7f3d0",
  wire: "#4b5b72",
  wireAlpha: 0.85,
  lit: "#fb923c",
  slotFill: "#0a0f18",
  slotBorder: "#3a4a63",
  openBorder: "#8FA3C4",
  openBorderTgw: "#A08FFF",
  openShadow: "rgba(0, 0, 0, 0.77)",
  headHot: "#30285e",
  toggleHotFill: "#8b7cf6",
  toggleHotGlyph: "#0f1622",
  toggleOpenHotFill: "#ddd6fe",
  toggleFill: "#231d42",
  toggleBorder: "#8b7cf6",
  toggleGlyph: "#c4b5fd",
  toggleOpenFill: "#a78bfa",
  toggleOpenGlyph: "#0f1622",
  launchFill: "#A08FFF",
  launchHot: "#BCB0FF",
  launchDown: "#8570F2",
  launchInk: "#0f1622",
  rowFill: "#1b2638",
  rowBorder: "#3a4a63",
  rowText: "#e2e8f0",
  rowLitFill: "#7c2d12",
  rowLitBorder: "#fb923c",
  rowLitText: "#ffedd5",
  protectRing: "#4ADE80",
  countBadge: "#4ADE80",
  groupBars: "#C4B5FD",
  deny: "#F97066",
  protectSheath: "#5CFFA3",
  protectGlow: "rgba(92, 255, 163, 0.85)",
  peerHighlight: "#A9743F",
  dxHighlight: "#A855F7",
  dxPulse: "#5CFFA3",
  dxPulseGlow: "rgba(92, 255, 163, 0.85)",
  dxPulsePad: 6,
  peerHighlightAlpha: 0.55,
  peerHighlightW: 16,
  protectSheathPad: 6,
  protectGlowBlur: 14,
  groupAccount: "#94A3B8",
  tierBand: "#151E2D",
  vpcOpenFill: "#3B2F7A",
  flowEgress: "#60A5FA",
  flowIngress: "#4ADE80",
  groupRegions: ["#22D3EE", "#A78BFA", "#F472B6", "#60A5FA", "#A3E635", "#FACC15", "#2DD4BF", "#E879F9"],
  groupRegionFillAlpha: 0.07,
  nodeLabel: "#cbd5e1",
  vpcLabel: "#c4b5fd",
  vpcTint: "#8b5cf6",
  azTint: "#38bdf8",
  subnetPublicFill: "#2E7D32",
  subnetPublicBorder: "#1B5E20",
  subnetPrivateFill: "#1E5FBF",
  subnetPrivateBorder: "#154A9E",
  azLabel: "#7dd3fc",
  edge: "#4b5b72",
};

// A hex colour mixed `amount` of the way towards white.
export function lighten(hex: string, amount: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const ch = (shift: number) => {
    const c = (n >> shift) & 255;
    return Math.round(c + (255 - c) * amount)
      .toString(16)
      .padStart(2, "0");
  };
  return `#${ch(16)}${ch(8)}${ch(0)}`;
}

// A hex colour at an alpha, for a glow.
function withAlpha(hex: string, alpha: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

// How much lighter a related lit object is than the object itself, and a
// peered VPC.
const PATH_LIGHTER = 0.2;
const PEER_LIGHTER = 0.4;

const complete = (b: BasePalette): BoardPalette => ({
  ...b,
  rowPathFill: lighten(b.rowLitFill, PATH_LIGHTER),
  rowPathBorder: lighten(b.rowLitBorder, PATH_LIGHTER),
  rowPeerFill: lighten(b.rowLitFill, PEER_LIGHTER),
  rowPeerBorder: lighten(b.rowLitBorder, PEER_LIGHTER),
});

export const LIGHT_BOARD: BoardPalette = complete(LIGHT_BASE);
export const DARK_BOARD: BoardPalette = complete(DARK_BASE);

// Route colours a reader may change in Settings > General. A key left out
// keeps the theme's own colour; one value serves both themes.
export type RouteColorKey = "flowEgress" | "flowIngress" | "peerHighlight" | "dxHighlight" | "protectSheath";
export type RouteColors = Partial<Record<RouteColorKey, string>>;

export function boardPalette(theme: Theme, colors: RouteColors = {}): BoardPalette {
  const base = theme === "dark" ? DARK_BOARD : LIGHT_BOARD;
  const out: BoardPalette = { ...base };
  for (const [k, v] of Object.entries(colors) as [RouteColorKey, string | undefined][]) if (v) out[k] = v;
  // The sheath's glow follows a chosen sheath colour.
  if (colors.protectSheath) {
    out.protectGlow = withAlpha(colors.protectSheath, theme === "dark" ? 0.85 : 0.55);
    // So does a pulse that shares the sheath's colour.
    if (base.dxPulse === base.protectSheath) {
      out.dxPulse = colors.protectSheath;
      out.dxPulseGlow = out.protectGlow;
    }
  }
  return out;
}
