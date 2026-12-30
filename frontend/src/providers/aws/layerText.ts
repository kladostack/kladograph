// Object names the board layer draws instead of Cytoscape (BoardLayer.objectText).
//
// Cytoscape draws labels from textures cached at power-of-two zooms and
// resamples them, which reads doubled and soft next to the layer's own text.
// Each kind of object whose name the layer draws is one row here; the
// stylesheet's last rules give those objects no Cytoscape label. Colour and
// opacity stay the node's style, so the state rules still apply to the name.

import { DX_TABLE_LABELS, NETWORKS_LABEL } from "./directConnect";
import { ACCT_NAME_FONT, ACCT_PLATE_GAP, ACCT_PLATE_H, ACCT_PLATE_W, ROW_FONT, SUBNET_FONT } from "../../style";
import { INGRESS_LABELS } from "./overviewWalk";

// What a rule reads from a node: the part of a Cytoscape node it needs.
export interface TextNode {
  hasClass(name: string): boolean;
  data(name: string): unknown;
  position(): { x: number; y: number };
  width(): number;
  height(): number;
}

export interface LayerTextRule {
  name: string;
  match: (n: TextNode) => boolean;
  weight: number;
  size: number;
  align: CanvasTextAlign;
  // Where the text starts (left) or is centred (center), on its middle line.
  anchor: (n: TextNode) => { x: number; y: number };
  maxW: (n: TextNode) => number;
  // Reads from bottom to top, with the networks' number after the name.
  upright?: boolean;
  // Where a DX with several circuits shows how many, and how large.
  badge?: (n: TextNode) => { x: number; y: number; r: number; size: number };
}

// The circuits behind one object, when there is more than one.
export function circuitCount(n: TextNode): number {
  const count = Number(n.data("circuits") ?? 1);
  return count > 1 ? count : 0;
}

// Overview rows, account view objects and subnets: every label class the
// table can match, for the layer's candidate set.
export const LAYER_TEXT_CANDIDATES = [
  "TransitGateway",
  "VpcPort",
  "CustomerGateway",
  "VpnGateway",
  ...DX_TABLE_LABELS,
  ...INGRESS_LABELS,
  "TgwRouteTable",
  "Subnet",
  "NatGateway",
]
  .map((label) => `.${label}`)
  .join(", ");

const nameOf = (n: TextNode) =>
  String((n.hasClass("TransitGateway") ? n.data("trayLabel") : n.data("displayLabel")) ?? "");

const ROW_BADGE_R = 17;
const PLATE_BADGE_R = 10;

export const LAYER_TEXT: readonly LayerTextRule[] = [
  {
    // Customer Networks, along its upright rectangle in both views.
    name: "upright",
    match: (n) => n.hasClass(NETWORKS_LABEL),
    weight: 600,
    size: 19,
    align: "center",
    anchor: (n) => n.position(),
    maxW: (n) => n.height() - 16,
    upright: true,
  },
  {
    // A gateway row on the overview (and the ingress table): left in the box.
    name: "row",
    match: (n) => n.hasClass("tray-card") && !n.hasClass("ShieldTier"),
    weight: 600,
    size: ROW_FONT,
    align: "left",
    anchor: (n) => ({ x: n.position().x - n.width() / 2 + 12, y: n.position().y }),
    maxW: (n) => n.width() - 28 - (circuitCount(n) ? 2 * ROW_BADGE_R : 0),
    badge: (n) => ({ x: n.position().x + n.width() / 2 - 7 - ROW_BADGE_R, y: n.position().y, r: ROW_BADGE_R, size: 15 }),
  },
  {
    // A subnet's range, centred on its flat rectangle.
    name: "subnet",
    match: (n) => n.hasClass("Subnet"),
    weight: 700,
    size: SUBNET_FONT,
    align: "center",
    anchor: (n) => n.position(),
    maxW: (n) => n.width() - 8,
  },
  {
    // An account view object's name, on the plate under its icon.
    name: "plate",
    match: (n) =>
      (n.hasClass("acct-obj") && !n.hasClass("acct-ingress")) || (n.hasClass("NatGateway") && n.hasClass("acct-leaf")),
    weight: 600,
    size: ACCT_NAME_FONT,
    align: "center",
    anchor: (n) => ({ x: n.position().x, y: n.position().y + n.height() / 2 + ACCT_PLATE_GAP + ACCT_PLATE_H / 2 }),
    maxW: (n) => ACCT_PLATE_W - 14 - (circuitCount(n) ? 4 * PLATE_BADGE_R : 0),
    badge: (n) => ({
      x: n.position().x + ACCT_PLATE_W / 2 - 5 - PLATE_BADGE_R,
      y: n.position().y + n.height() / 2 + ACCT_PLATE_GAP + ACCT_PLATE_H / 2,
      r: PLATE_BADGE_R,
      size: 11,
    }),
  },
];

export function layerTextRule(n: TextNode): LayerTextRule | null {
  for (const rule of LAYER_TEXT) if (rule.match(n)) return rule;
  return null;
}

export function layerTextLabel(n: TextNode): string {
  return nameOf(n);
}
