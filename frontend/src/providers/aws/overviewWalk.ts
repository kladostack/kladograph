// Overview tray highlight. Tier 1 is the most upstream. Board links only
// (own, edge, external). Peering and same-tier neighbours stay out.
// A node placed in the reserved left side is `leftReserve`. The walk
// includes those by account and region. A left-reserve node with no
// region belongs to the whole account, including on a one-region reveal.
// The walk does not branch on the label.

import { litWalk } from "./litEngine";
import { NO_LIT, type RouteLit } from "./litRules";

// Objects of the ingress table, and of the ddos-protection table beside it.
// One with a region follows that region. One without is global for its account.
export const INGRESS_LABELS: readonly string[] = ["LoadBalancer", "ApiGateway", "WafWebAcl", "CloudFront", "ShieldTier"];

// Rows an account's region cards are built around on the transit-gateway
// tiers: a transit gateway, or a VPCs-only account's region port.
export const BACKBONE_LABELS: readonly string[] = ["TransitGateway", "VpcPort"];

export type OverviewNode = {
  id: string;
  label: string;
  tgwMode?: string;
  accountId?: string;
  region?: string;
  leftReserve?: boolean;
  // Core-table account card the object sits in.
  card?: string;
};

export type OverviewLink = {
  source: string;
  target: string;
  kind: string;
  // Direct Connect only: the customer gateways of the VPNs the link carries.
  carries?: readonly string[];
};

export function overviewTier(label: string, tgwMode?: string): number {
  if (label === "TransitGateway") return tgwMode === "shared" ? 6 : 5;
  if (label === "VpcPort") return 7;
  switch (label) {
    case "CustomerGateway":
      return 1;
    case "VpnGateway":
      return 2;
    default:
      return 0;
  }
}

function nodeOf(nodes: readonly OverviewNode[], id: string): OverviewNode | undefined {
  return nodes.find((n) => n.id === id);
}

const THROUGH: RouteLit = { ...NO_LIT, self: true, throughPath: true };
const UP: RouteLit = { ...NO_LIT, self: true, toUpstreams: true };

// The walks below are the rule engine (litEngine.ts) with fixed rules. The
// board handlers read their rules from litRules.ts; these stay for the core
// cards and as the reference the tests hold the engine to.

// Board links in both directions, the whole path. Ingress membership is not
// part of it.
export function overviewWalk(
  startId: string,
  nodes: readonly OverviewNode[],
  links: readonly OverviewLink[],
): Set<string> {
  return litWalk([startId], THROUGH, nodes, links).ids;
}

// Upstream only. A shared copy climbs ownership to the account-owned
// gateway, then both continue to lower tiers. Ownership is not descended,
// so other accounts' copies stay off this path.
export function overviewWalkUpstream(
  startId: string,
  nodes: readonly OverviewNode[],
  links: readonly OverviewLink[],
): Set<string> {
  return litWalk([startId], UP, nodes, links).ids;
}

// Shared transit-gateway row. The upstream walk, plus left-reserve objects
// of this copy's account and region.
export function sharedTgwWalk(
  startId: string,
  nodes: readonly OverviewNode[],
  links: readonly OverviewLink[],
): Set<string> {
  const start = nodeOf(nodes, startId);
  const scope = start?.accountId && start.region ? { accountId: start.accountId, regions: new Set([start.region]) } : null;
  return litWalk([startId], UP, nodes, links, scope).ids;
}

// Regions of one account that exist on the board: transit gateways and
// ingress objects that have one. CloudFront is not a region. The global pill
// is layout text, so this set never comes from that label.
export function accountBoardRegions(
  nodes: readonly OverviewNode[],
  accountId: string,
): Set<string> {
  const regions = new Set<string>();
  if (!accountId) return regions;
  for (const n of nodes) {
    if (n.accountId !== accountId) continue;
    if (!BACKBONE_LABELS.includes(n.label) && !INGRESS_LABELS.includes(n.label)) continue;
    if (n.region) regions.add(n.region);
  }
  return regions;
}

export type RevealedTier = "shared" | "master";

// Region or account card on the tier that revealed the left side: upstream
// from that account's transit gateways of the tier in these regions, plus the
// left-side objects of the account in these regions. A global one
// (CloudFront, a global web ACL, Shield) is included for the whole account.
export function revealedTierWalk(
  nodes: readonly OverviewNode[],
  links: readonly OverviewLink[],
  accountId: string,
  regions: ReadonlySet<string>,
  tier: RevealedTier,
): Set<string> {
  // A VPCs-only region port reveals the way a shared copy does.
  const mode = (n: OverviewNode) => (n.tgwMode === "shared" || n.label === "VpcPort" ? "shared" : "master");
  const starts = nodes
    .filter((n) => BACKBONE_LABELS.includes(n.label) && mode(n) === tier && n.accountId === accountId)
    .filter((n) => !!n.region && regions.has(n.region))
    .map((n) => n.id);
  return litWalk(starts, UP, nodes, links, { accountId, regions }).ids;
}

// Shared-tier region card (one region) or account card (the regions on
// that card).
export function sharedCardWalk(
  nodes: readonly OverviewNode[],
  links: readonly OverviewLink[],
  accountId: string,
  regions: ReadonlySet<string>,
): Set<string> {
  return revealedTierWalk(nodes, links, accountId, regions, "shared");
}
