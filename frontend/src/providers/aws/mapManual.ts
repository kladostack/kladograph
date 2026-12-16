// The AWS map manual: what each line, arrow, object and key on the map
// means. Data only; the shell's MapManual draws it. Colours come from the
// board palette, so a swatch always matches what the map draws.

import type { BoardPalette } from "./boardPalette";
import { DRAWN_ICONS, getAccountViewIcon } from "./icons";

// A drawn sample of a line: its colour, how many parallel lines, an optional
// glowing sheath under it, a via pad, or dashed arrows (traffic).
export interface ManualSwatch {
  color: string;
  alpha?: number;
  lines?: number;
  weight?: number;
  sheath?: string;
  // A translucent highlighter band over the line.
  highlight?: { color: string; alpha: number };
  via?: boolean;
  // Traffic: a row of dashed arrows, as the board draws a lit flow.
  arrow?: boolean;
  // The arrows run right to left.
  reverse?: boolean;
}

export interface ManualRow {
  name: string;
  text: string;
  swatch?: ManualSwatch;
  icon?: string;
  // A key or a gesture, printed as a key cap.
  keys?: string[];
}

export interface ManualSection {
  title: string;
  rows: ManualRow[];
}

const OBJECTS: [label: string, name: string, text: string][] = [
  ["CustomerGateway", "Customer Gateway", "Your side of a VPN connection."],
  ["VpnGateway", "VPN Gateway", "The AWS end of a VPN connection, attached to a VPC."],
  ["DirectConnectGateway", "Direct Connect Gateway", "Joins Direct Connect circuits to transit gateways."],
  ["TransitGateway", "Transit Gateway", "The account's backbone: VPCs and gateways attach to it."],
  ["TgwRouteTable", "Route Table", "A transit gateway route table: where attached traffic is sent."],
  ["Vpc", "VPC", "A virtual network. Its toggle opens its zones and subnets."],
  ["NatGateway", "NAT Gateway", "Lets private subnets reach the internet."],
  ["InternetGateway", "Internet Gateway", "A VPC's two-way door to the internet."],
  ["LoadBalancer", "Load Balancer", "Spreads incoming traffic over targets in a VPC."],
  ["ApiGateway", "API Gateway", "A managed entry point for APIs."],
  ["WafWebAcl", "Web ACL (WAF)", "Filters web traffic in front of what it protects."],
  ["CloudFront", "CloudFront", "A content delivery network in front of origins."],
  ["ShieldTier", "AWS Shield", "DDoS protection for the objects beside it."],
];

const iconOf = (label: string): string | undefined =>
  label === "Vpc" ? DRAWN_ICONS.Vpc : label === "NatGateway" || label === "InternetGateway" ? DRAWN_ICONS[label] : getAccountViewIcon(label);

export function awsMapManual(p: BoardPalette): ManualSection[] {
  return [
    {
      title: "Routes",
      rows: [
        { name: "Protected path", text: "A lit route to or from an object protected by a web ACL or AWS Shield.", swatch: { color: p.lit, sheath: p.protectSheath } },
        { name: "Connection", text: "A lit route: a direct relation between two objects on the hovered or clicked path.", swatch: { color: p.lit } },
        {
          name: "VPC peering",
          text: "Detailed view: a lit VPC peering, or a route to a peer VPC, under one highlight however many peerings share the wire.",
          swatch: { color: p.lit, highlight: { color: p.peerHighlight, alpha: p.peerHighlightAlpha } },
        },
        { name: "Physical wiring", text: "Idle wiring: stubs, row and connection lines, and a via where two meet.", swatch: { color: p.wire, alpha: p.wireAlpha, weight: 2, via: true } },
        { name: "Connection backbone", text: "Detailed view: the three vertical lines down the middle (egress, route lit, ingress).", swatch: { color: p.wire, alpha: p.wireAlpha, weight: 2, lines: 3 } },
        { name: "Ingress backbone", text: "Detailed view: the one line beside the ingress column, joined to the VPC connection line.", swatch: { color: p.wire, alpha: p.wireAlpha, weight: 2 } },
      ],
    },
    {
      title: "Traffic",
      rows: [
        { name: "Egress", text: "Shown on a click: traffic from a VPC or subnet up to its route table.", swatch: { color: p.flowEgress, arrow: true } },
        { name: "Ingress", text: "Shown on a click: traffic from a route table down to a VPC or subnet.", swatch: { color: p.flowIngress, arrow: true, reverse: true } },
      ],
    },
    {
      title: "Objects",
      rows: OBJECTS.map(([label, name, text]) => ({ name, text, icon: iconOf(label) })),
    },
    {
      title: "Shortcuts",
      rows: [
        { name: "Select", text: "Click an object to light its path and read it in Resource Detail.", keys: ["Click"] },
        { name: "Open or close", text: "Detailed view: a transit gateway or a VPC opens and closes from its toggle only.", keys: ["Toggle"] },
        { name: "Hand badge", text: "Detailed view: an ingress object; a click opens its ingress map (the resources one by one in rows, the VPC row under them, one VPC open; a click on another VPC opens it, a peered collapsed VPC is outlined; the Account view tab shows every ingress object over the closed VPCs). Muted: not clickable.", icon: "/icons/hand-click.svg" },
        { name: "Scroll", text: "Mouse wheel or a two-finger touchpad slide moves the view up and down (a slide moves it sideways too). Hold Shift to turn the mouse wheel sideways.", keys: ["Wheel"] },
        { name: "Zoom", text: "Ctrl (Cmd on a Mac) with the mouse wheel, or a touchpad pinch, zooms in and out at the pointer.", keys: ["Ctrl", "Wheel"] },
        { name: "Pan", text: "Drag the empty canvas to move the view any way.", keys: ["Drag"] },
        { name: "See through", text: "Hold to see and click through Resource Detail and this window.", keys: ["Alt"] },
        { name: "Step back", text: "Steps back the window or panel opened or used last: docks it, then rolls it up. Then the next one, then clears the selection.", keys: ["Esc"] },
        { name: "Magnifier", text: "The magnifier tile turns on a round lens that shows the map under the pointer larger. Hover and click work as usual on the object at its centre. Escape or the tile again turns it off.", keys: ["Esc"] },
        { name: "Leave isolate", text: "Global view: after Isolate open card, Escape (or Exit isolate) puts the whole board back exactly as it was.", keys: ["Esc"] },
        { name: "Close settings", text: "The browser's Back closes the settings window.", keys: ["Back"] },
      ],
    },
  ];
}
