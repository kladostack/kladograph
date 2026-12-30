// Applies one route lit rule (litRules.ts) to the overview snapshot. Pure: the
// board handlers pick the rule, this decides which objects it lights.
//
// Steps:
// - Board links (own, edge, external) join core tiers. A step from X to Y is
//   upstream when Y's tier is in X's flow `upstreams`, downstream when it is in
//   `downstreams`.
// - Ingress objects join the transit gateways of their account and region
//   (membership). Membership is taken from the start objects, and by
//   `thenUpstreams` from the transit gateways reached downstream, never deeper:
//   a gateway reached further along does not pull in its own account's table.
//   An ingress object steps down only to transit gateways of the tier that
//   revealed the table.
// - An object on the reserved left side whose label has no tier counts as
//   ingress.

import {
  DETAIL_INGRESS_STARTS,
  DETAIL_INGRESS_TIERS,
  DetailViewTierFlow,
  GlobalViewTierFlow,
  INGRESS_TIERS,
  RevealTargetTiers,
  tierOfRow,
  type DetailRouteLit,
  type DetailTierFlow,
  type DetailTierId,
  type RouteLit,
  type TierFlow,
  DX_TIERS,
  type TierId,
} from "./litRules";
import { DX_LINK, dxLinkKey, dxPublicKey, NETWORKS_ID } from "./directConnect";
import type { OverviewLink, OverviewNode } from "./overviewWalk";

const BOARD_LINK_KINDS = new Set(["own", "edge", "external"]);

// The account and regions membership is read in.
export type LitScope = { accountId: string; regions: ReadonlySet<string> };
export type LitContext = { revealedTier?: "master" | "shared" };
export type LitResult = {
  ids: Set<string>;
  // Relation sources: the starts, when the rule lights their relations.
  sources: Set<string> | null;
  // Routes also end at each revealed ingress account card's edge.
  ingressCards: boolean;
  // Protected-route sources: set by the caller from the protected route rule.
  protectSources: Set<string> | null;
};

export function nodeTier(n: OverviewNode): TierId | null {
  return tierOfRow(n.label, n.tgwMode, n.region);
}

function inTiers(n: OverviewNode, tiers: readonly TierId[]): boolean {
  const tier = nodeTier(n);
  if (tier) return tiers.includes(tier);
  return !!n.leftReserve && tiers.some((t) => INGRESS_TIERS.includes(t));
}

export type DxWalkLink = { source: string; target: string; carries?: readonly string[] };
export type DxWalkStart = { id: string; as: "gateway" | "object" | "customer" };

// The Direct Connect paths of some starts, one way at a time, so a path never
// spreads sideways to a neighbour's circuits. Links point from the customer's
// side to the cloud's. A gateway climbs to Customer Networks. An object of the
// DX table goes both ways. A customer gateway starts at the circuits its VPN
// runs over. `keys` are the lit links, `gateways` the ends reached from above.
export function dxWalk(
  starts: readonly DxWalkStart[],
  links: readonly DxWalkLink[],
): { ids: Set<string>; keys: Set<string>; gateways: Set<string>; customers: [string, string][] } {
  const ids = new Set<string>();
  const keys = new Set<string>();
  const gateways = new Set<string>();
  const customers: [string, string][] = [];
  // The circuits hang under Customer Networks. A gateway is where links end.
  const above = new Set(links.filter((l) => l.source === NETWORKS_ID).map((l) => l.target));
  const sources = new Set(links.map((l) => l.source));
  const isGateway = (id: string) => !above.has(id) && !sources.has(id);
  const climb = (id: string, dir: "up" | "down", seen: Set<string>) => {
    if (seen.has(id)) return;
    seen.add(id);
    for (const l of links) {
      if ((dir === "up" ? l.target : l.source) !== id) continue;
      const next = dir === "up" ? l.source : l.target;
      keys.add(dxLinkKey(l));
      ids.add(next);
      if (dir === "down") {
        for (const cgw of l.carries ?? []) customers.push([cgw, next]);
        if (isGateway(next)) gateways.add(next);
      }
      climb(next, dir, seen);
    }
  };
  const up = new Set<string>();
  const down = new Set<string>();
  for (const { id, as } of starts) {
    if (as === "customer") {
      for (const l of links) {
        if (!l.carries?.includes(id)) continue;
        keys.add(dxLinkKey(l));
        ids.add(l.source).add(l.target);
        climb(l.source, "up", up);
      }
      continue;
    }
    climb(id, "up", up);
    if (as === "gateway") continue;
    climb(id, "down", down);
    if (id === NETWORKS_ID) for (const dx of above) keys.add(dxPublicKey(dx));
    else if (above.has(id)) keys.add(dxPublicKey(id));
  }
  return { ids, keys, gateways, customers };
}

export function litWalk(
  starts: readonly string[],
  rule: RouteLit,
  nodes: readonly OverviewNode[],
  links: readonly OverviewLink[],
  scope: LitScope | null = null,
  ctx: LitContext = {},
  flow: Record<TierId, TierFlow> = GlobalViewTierFlow,
): LitResult {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const adjacent = new Map<string, string[]>();
  for (const link of links) {
    if (!BOARD_LINK_KINDS.has(link.kind)) continue;
    for (const [a, b] of [
      [link.source, link.target],
      [link.target, link.source],
    ]) {
      const list = adjacent.get(a) ?? [];
      list.push(b);
      adjacent.set(a, list);
    }
  }
  const flowOf = (id: string): TierFlow | null => {
    const n = byId.get(id);
    const tier = n ? nodeTier(n) : null;
    return tier ? flow[tier] : null;
  };
  const isUp = (from: string, to: string) => {
    const f = flowOf(from);
    const n = byId.get(to);
    return !!f && !!n && inTiers(n, f.upstreams);
  };
  const isDown = (from: string, to: string) => {
    const f = flowOf(from);
    const n = byId.get(to);
    return !!f && !!n && inTiers(n, f.downstreams);
  };
  // Every object reachable from the seeds by steps `allow` accepts, at most
  // `depth` steps out.
  const walk = (
    seeds: Iterable<string>,
    allow: (from: string, to: string) => boolean,
    depth = Infinity,
  ): Set<string> => {
    const seen = new Set<string>(seeds);
    let frontier = [...seen];
    for (let step = 0; step < depth && frontier.length; step++) {
      const next: string[] = [];
      for (const id of frontier) {
        for (const other of adjacent.get(id) ?? []) {
          if (seen.has(other) || !allow(id, other)) continue;
          seen.add(other);
          next.push(other);
        }
      }
      frontier = next;
    }
    return seen;
  };
  const depth = rule.direct ? 1 : Infinity;
  const inScope = (n: OverviewNode) =>
    !!scope && n.accountId === scope.accountId && (!n.region || scope.regions.has(n.region));
  // The ingress objects a transit gateway's flow takes upstream, in scope.
  const membersUp = (id: string, into: Set<string>) => {
    const f = flowOf(id);
    if (!f || !scope || scope.regions.size === 0) return;
    for (const n of nodes) {
      if (!n.leftReserve || !inScope(n)) continue;
      if (inTiers(n, f.upstreams)) into.add(n.id);
    }
  };
  // The transit gateways of the revealing tier an ingress object steps into.
  const membersDown = (id: string, into: Set<string>) => {
    const f = flowOf(id);
    const start = byId.get(id);
    if (!f || !start || !scope || !ctx.revealedTier) return;
    if (!INGRESS_TIERS.includes(nodeTier(start) as TierId)) return;
    const targets = RevealTargetTiers[ctx.revealedTier].filter((t) => f.downstreams.includes(t));
    if (targets.length === 0) return;
    for (const n of nodes) {
      if (!targets.includes(nodeTier(n) as TierId) || n.accountId !== scope.accountId) continue;
      if (n.region && scope.regions.has(n.region)) into.add(n.id);
    }
  };

  const reached = new Set<string>();
  const add = (set: Iterable<string>) => {
    for (const id of set) reached.add(id);
  };
  if (rule.throughPath) add(walk(starts, (a, b) => isUp(a, b) || isDown(a, b)));
  if (rule.toUpstreams) {
    add(walk(starts, isUp, depth));
    for (const id of starts) membersUp(id, reached);
  }
  if (rule.toDownstreams) {
    const down = walk(starts, isDown, depth);
    for (const id of starts) membersDown(id, down);
    add(down);
    if (rule.thenUpstreams) {
      for (const id of down) {
        if (starts.includes(id)) continue;
        add(walk([id], isUp));
        membersUp(id, reached);
      }
    }
  }

  // Direct Connect: from the starts themselves, or from the gateway a shared
  // copy or a VPCs-only port hangs under.
  const dxKeys = new Set<string>();
  if (rule.toDirectConnect) {
    const dxLinks = links.filter((l) => l.kind === DX_LINK && byId.has(l.source) && byId.has(l.target));
    const entries: DxWalkStart[] = [];
    if (dxLinks.length > 0) {
      for (const id of starts) {
        const tier = byId.has(id) ? nodeTier(byId.get(id)!) : null;
        if (tier === null) continue;
        if (DX_TIERS.includes(tier)) entries.push({ id, as: "object" });
        else if (tier === "CustomerGateway") entries.push({ id, as: "customer" });
        else if (tier === "VpnGateway" || tier === "MasterTGW") entries.push({ id, as: "gateway" });
        else if (tier === "SharedTGW" || tier === "VpcOnly") {
          for (const up of adjacent.get(id) ?? []) {
            const t = byId.has(up) ? nodeTier(byId.get(up)!) : null;
            if (t === (tier === "SharedTGW" ? "MasterTGW" : "VpnGateway")) entries.push({ id: up, as: "gateway" });
          }
        }
        // And by every VPN gateway its path lights, as in the detailed view.
        if (tier === "MasterTGW" || tier === "SharedTGW" || tier === "VpcOnly") {
          for (const other of reached) {
            if (byId.has(other) && nodeTier(byId.get(other)!) === "VpnGateway") entries.push({ id: other, as: "gateway" });
          }
        }
      }
    }
    const dx = dxWalk(entries, dxLinks);
    add(dx.ids);
    for (const [cgw] of dx.customers) if (byId.has(cgw)) reached.add(cgw);
    for (const gw of dx.gateways) {
      for (const id of adjacent.get(gw) ?? []) {
        const t = byId.has(id) ? nodeTier(byId.get(id)!) : null;
        if (t === "SharedTGW" || t === "VpcOnly") reached.add(id);
      }
    }
    for (const key of dx.keys) dxKeys.add(key);
  }

  const startSet = new Set(starts);
  const ids = new Set<string>();
  for (const id of reached) {
    if (startSet.has(id)) continue;
    const n = byId.get(id);
    if (n && rule.exclude.length > 0 && inTiers(n, rule.exclude)) continue;
    ids.add(id);
  }
  if (rule.self) for (const id of starts) ids.add(id);
  for (const key of dxKeys) ids.add(key);
  return {
    ids,
    sources: rule.toSiblings ? new Set(starts) : null,
    ingressCards: rule.toIngressCards,
    protectSources: null,
  };
}

// Detailed (account) view: one object's whole path. Links are undirected;
// the tier flow says which way a step goes. Returns the objects reached and
// the pairs (`pairKey`) walked, which are the route lits to draw.
export type DetailNode = { id: string; tier: DetailTierId | null };
export type DetailLink = { a: string; b: string };
// `peers`: the VPCs reached as siblings (peerings), drawn a step lighter.
export type DetailLit = { ids: Set<string>; pairs: Set<string>; peers: Set<string> };

export const pairKey = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);

export function detailLitWalk(
  start: string,
  rule: DetailRouteLit,
  nodes: readonly DetailNode[],
  links: readonly DetailLink[],
  contents: readonly string[] = [],
  flow: Record<DetailTierId, DetailTierFlow> = DetailViewTierFlow,
  dxLinks: readonly DxWalkLink[] = [],
): DetailLit {
  const tier = new Map(nodes.map((n) => [n.id, n.tier]));
  const adjacent = new Map<string, string[]>();
  for (const { a, b } of links) {
    if (a === b) continue;
    for (const [x, y] of [
      [a, b],
      [b, a],
    ]) {
      const list = adjacent.get(x) ?? [];
      list.push(y);
      adjacent.set(x, list);
    }
  }
  const step = (key: "upstreams" | "downstreams" | "siblings") => (from: string, to: string) => {
    const f = tier.get(from);
    const t = tier.get(to);
    return !!f && !!t && flow[f][key].includes(t);
  };
  const ids = new Set<string>([start]);
  const pairs = new Set<string>();
  const walk = (seeds: readonly string[], allow: (a: string, b: string) => boolean, depth = Infinity) => {
    const seen = new Set(seeds);
    let frontier = [...seeds];
    for (let d = 0; d < depth && frontier.length; d++) {
      const next: string[] = [];
      for (const id of frontier) {
        for (const other of adjacent.get(id) ?? []) {
          if (!allow(id, other)) continue;
          pairs.add(pairKey(id, other));
          ids.add(other);
          if (seen.has(other)) continue;
          seen.add(other);
          next.push(other);
        }
      }
      frontier = next;
    }
  };
  const seeds = rule.withContents ? [start, ...contents] : [start];
  if (rule.withContents) for (const id of contents) ids.add(id);
  if (rule.toUpstreams) walk(seeds, step("upstreams"));
  if (rule.toDownstreams) walk([start], step("downstreams"));
  const peers = new Set<string>();
  if (rule.toSiblings) {
    const before = new Set(ids);
    walk([start], step("siblings"), 1);
    for (const id of ids) if (!before.has(id) && (tier.get(id) === "Vpc" || tier.get(id) === "PeerVpc")) peers.add(id);
  }
  if (rule.toIngress) {
    // A link from a start to an ingress object exists only where
    // DetailViewIngressLitRule allows it; then each reached object's
    // protectors, one hop.
    const isIngress = (id: string) => DETAIL_INGRESS_TIERS.includes(tier.get(id) as DetailTierId);
    const startTier = tier.get(start);
    if (startTier && DETAIL_INGRESS_STARTS.includes(startTier)) {
      const before = new Set(ids);
      walk([start], (a, b) => a === start && isIngress(b), 1);
      const reached = [...ids].filter((id) => !before.has(id) && isIngress(id));
      walk(reached, (a, b) => isIngress(b) && step("siblings")(a, b), 1);
    }
  }
  if (rule.toDirectConnect && dxLinks.length > 0) {
    const own = tier.get(start);
    const near = seeds.flatMap((id) => adjacent.get(id) ?? []);
    const entries: DxWalkStart[] = [];
    if (own && DX_TIERS.includes(own as TierId)) entries.push({ id: start, as: "object" });
    else if (own === "CustomerGateway") entries.push({ id: start, as: "customer" });
    else if (own === "VpnGateway") entries.push({ id: start, as: "gateway" });
    // Anything lower goes in by every gateway its path lights, and by a VPN
    // gateway it is attached to itself. A transit gateway leaves its peers out.
    else {
      if (own === "MasterTGW") entries.push({ id: start, as: "gateway" });
      else for (const id of ids) if (tier.get(id) === "MasterTGW") entries.push({ id, as: "gateway" });
      for (const id of new Set([...ids, ...near])) if (tier.get(id) === "VpnGateway") entries.push({ id, as: "gateway" });
    }
    const dx = dxWalk(entries, dxLinks);
    for (const id of dx.ids) if (tier.has(id)) ids.add(id);
    for (const key of dx.keys) pairs.add(key);
    const join = (a: string, b: string) => {
      ids.add(b);
      pairs.add(pairKey(a, b));
    };
    for (const [cgw, gw] of dx.customers) if (tier.has(cgw)) join(gw, cgw);
    for (const gw of dx.gateways) for (const id of adjacent.get(gw) ?? []) if (tier.get(id) === "SharedTGW") join(gw, id);
  }
  return { ids, pairs, peers };
}
