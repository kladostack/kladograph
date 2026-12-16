// What a hover or a click lights in the ingress map, per tab (VPC view,
// Account view). A rule table (IngressMapViewLitRule) read by one helper; the links are the route
// lits the layout drew (`rel` data), so lighting and wiring cannot disagree.
// Values: doc/developer-guide/lighting/aws.md.

import { pairKey } from "./litEngine";

// The map's tabs.
export type IngressMapTab = "vpc" | "account";

// What kind of object a hover or click starts on.
export type IngressMapStart = "Ingress" | "Vpc" | "Subnet" | "PeerVpc";

// One route lit of the map. `a` is the start side: the VPC or subnet for
// `vpc` / `subnet` / `home`, the protector for `protect`, either VPC for
// `peer`. `home` is a subnet's own route to its VPC.
export type IngressMapRel = "vpc" | "subnet" | "protect" | "peer" | "home";
export interface IngressMapLink {
  rel: IngressMapRel;
  a: string;
  b: string;
}

export interface IngressMapLitRuleRow {
  // `linked`: the VPC an ingress object has a route lit to. `own`: the
  // object's own VPC.
  vpc: "none" | "linked" | "own";
  // Subnets the ingress object has an interface in.
  subnets: "none" | "interface";
  // Ingress objects with an interface in this subnet (`interface`), or on a
  // `vpc` link from this VPC (`linked`).
  ingress: "none" | "interface" | "linked";
  // Protector <-> protected, one hop.
  relatives: "none" | "direct";
  // The VPCs the reached relatives are linked to.
  relativesVpc: boolean;
  // The protectors of the lit ingress objects, one hop.
  protectorsOfLit: boolean;
  // The (own) VPC's peering routes; a collapsed peer gets a ring, not a fill.
  peers: boolean;
  // The subnet's own route to its VPC, and the VPC.
  home: boolean;
  // Ingress objects linked to the own VPC and not lit otherwise: a ring.
  vpcIngress: "none" | "ring";
}

const NONE: IngressMapLitRuleRow = {
  vpc: "none",
  subnets: "none",
  ingress: "none",
  relatives: "none",
  relativesVpc: false,
  protectorsOfLit: false,
  peers: false,
  home: false,
  vpcIngress: "none",
};

export const IngressMapViewLitRule: Record<IngressMapTab, Record<IngressMapStart, IngressMapLitRuleRow>> = {
  vpc: {
    Ingress: { ...NONE, vpc: "linked", subnets: "interface", relatives: "direct" },
    Vpc: { ...NONE, peers: true },
    Subnet: { ...NONE, vpc: "own", ingress: "interface", peers: true, home: true, vpcIngress: "ring" },
    // Another account's VPC: its peerings only.
    PeerVpc: { ...NONE, peers: true },
  },
  // No subnets on this tab; every VPC is collapsed, so a peer is a ring.
  account: {
    Ingress: { ...NONE, vpc: "linked", relatives: "direct", relativesVpc: true },
    Vpc: { ...NONE, ingress: "linked", protectorsOfLit: true, peers: true },
    Subnet: NONE,
    PeerVpc: { ...NONE, peers: true },
  },
};

export interface IngressMapLitInput {
  links: readonly IngressMapLink[];
  // A subnet -> its VPC.
  vpcOf: ReadonlyMap<string, string>;
  // VPCs drawn as collapsed tiles: lit as a peer, they take a ring.
  collapsed: ReadonlySet<string>;
}

export interface IngressMapLit {
  ids: Set<string>;
  pairs: Set<string>;
  // Collapsed peer VPCs, and a subnet's VPC's other ingress objects:
  // outlined, not lit.
  rings: Set<string>;
}

export function ingressMapLit(
  id: string,
  start: IngressMapStart | null,
  input: IngressMapLitInput,
  tab: IngressMapTab = "vpc",
): IngressMapLit {
  const out: IngressMapLit = { ids: new Set([id]), pairs: new Set(), rings: new Set() };
  if (!start) return out;
  const rule = IngressMapViewLitRule[tab][start];
  const use = (l: IngressMapLink, other: string) => {
    out.pairs.add(pairKey(l.a, l.b));
    out.ids.add(other);
  };
  const ownVpc = input.vpcOf.get(id) ?? null;
  const relatives = new Set<string>();
  const linkedIngress = new Set<string>();
  for (const l of input.links) {
    if (l.rel === "protect" && rule.relatives === "direct" && (l.a === id || l.b === id)) {
      const other = l.a === id ? l.b : l.a;
      use(l, other);
      relatives.add(other);
    }
    if (l.rel === "vpc" && rule.ingress === "linked" && l.a === id) {
      use(l, l.b);
      linkedIngress.add(l.b);
    }
    if (l.rel === "vpc" && rule.vpc === "linked" && l.b === id) use(l, l.a);
    if (l.rel === "subnet" && l.b === id && rule.subnets === "interface") {
      use(l, l.a);
      const vpc = input.vpcOf.get(l.a);
      if (vpc) out.ids.add(vpc);
    }
    if (l.rel === "subnet" && l.a === id && rule.ingress === "interface") use(l, l.b);
    if (l.rel === "home" && l.a === id && rule.home) use(l, l.b);
  }
  if (rule.relativesVpc) {
    for (const l of input.links) if (l.rel === "vpc" && relatives.has(l.b)) use(l, l.a);
  }
  if (rule.protectorsOfLit) {
    for (const l of input.links) if (l.rel === "protect" && linkedIngress.has(l.b)) use(l, l.a);
  }
  if (rule.vpc === "own" && ownVpc) out.ids.add(ownVpc);
  if (rule.vpcIngress === "ring" && ownVpc) {
    for (const l of input.links) if (l.rel === "vpc" && l.a === ownVpc && !out.ids.has(l.b)) out.rings.add(l.b);
  }
  if (rule.peers) {
    const vpc = start === "Vpc" || start === "PeerVpc" ? id : ownVpc;
    for (const l of input.links) {
      if (l.rel !== "peer" || !vpc || (l.a !== vpc && l.b !== vpc)) continue;
      const peer = l.a === vpc ? l.b : l.a;
      out.pairs.add(pairKey(l.a, l.b));
      if (input.collapsed.has(peer)) out.rings.add(peer);
      else out.ids.add(peer);
    }
  }
  return out;
}

// The rule row an object starts on, by its label; an ingress resource is
// always `Ingress`. None: the object lights itself only.
const START_BY_LABEL: Record<string, IngressMapStart> = {
  Vpc: "Vpc",
  Subnet: "Subnet",
};
export function ingressMapStartOf(label: string, ingress: boolean, peer = false): IngressMapStart | null {
  if (peer) return "PeerVpc";
  return ingress ? "Ingress" : (START_BY_LABEL[label] ?? null);
}
