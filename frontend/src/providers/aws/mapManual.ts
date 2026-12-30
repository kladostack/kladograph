// The AWS map manual: what each line, arrow and object on the map means. Data only; the shell's MapManual draws it. Colours come from the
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
  // The line itself is dashed.
  dashed?: boolean;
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
}

export interface ManualSection {
  title: string;
  rows: ManualRow[];
}

const OBJECTS: [label: string, name: string, text: string][] = [
  ["CustomerGateway", "Customer Gateway", "Your side of a VPN connection."],
  ["VpnGateway", "VPN Gateway", "The AWS end of a VPN connection, attached to a VPC."],
  ["DirectConnectGateway", "Direct Connect Gateway (DXGW)", "Joins Direct Connect circuits to VPN Gateways and transit gateways."],
  ["DirectConnect", "Direct Connect (DX)", "Your circuits in one location. A number says how many. A dashed one was not collected itself, only named by a virtual interface."],
  ["CustomerNetworks", "Customer Networks", "Your own networks behind the circuits. The number counts the known ranges, and how many a lit path reaches."],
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

// `securityGroups`, `networkAcls`: the graph holds some, so the map can show them.
export function awsMapManual(p: BoardPalette, { securityGroups = false, networkAcls = false } = {}): ManualSection[] {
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
        {
          name: "Direct Connect",
          text: "A lit path to your own networks, under its own highlight.",
          swatch: { color: p.lit, highlight: { color: p.dxHighlight, alpha: p.peerHighlightAlpha } },
        },
        {
          name: "VPN over Direct Connect",
          text: "A lit VPN that runs over a public virtual interface. Dashed, because the map worked it out: the customer gateway's address is in that interface's ranges.",
          swatch: { color: p.lit, dashed: true, highlight: { color: p.dxHighlight, alpha: p.peerHighlightAlpha } },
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
        { name: "Direct Connect", text: "A pulse on a lit path, from a gateway to your own networks.", swatch: { color: p.dxPulse } },
      ],
    },
    {
      title: "Objects",
      rows: [
        ...OBJECTS.map(([label, name, text]) => ({ name, text, icon: iconOf(label) })),
        ...(securityGroups
          ? [{ name: "Security groups", text: "Detailed view: the groups of the selected subnet, or of the selected open VPC. A click opens their rules.", icon: DRAWN_ICONS.SecurityGroup }]
          : []),
        ...(networkAcls
          ? [{ name: "Network ACL", text: "Detailed view: the rules in front of the selected subnet. A click opens them.", icon: DRAWN_ICONS.NetworkAcl }]
          : []),
        { name: "Hand badge", text: "Detailed view: an ingress object. A click opens its ingress map. Muted: not clickable.", icon: "/icons/hand-click.svg" },
      ],
    },
  ];
}
