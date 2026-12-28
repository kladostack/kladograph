// The account view's ingress column: one object per kind of ingress resource
// of the account, left of the VPC tier, in a regional and a global container.
// Data plus pure helpers: the layout places the objects and draws their
// route lits, TopologyGraph adds them as Cytoscape nodes. Which start lights
// which object is `DetailViewIngressLitRule` (litRules.ts).

import {
  DetailViewIngressLitRule,
  DetailViewIngressProtection,
  type DetailIngressLitKind,
  type DetailIngressProtector,
  type DetailIngressStart,
  type DetailTierId,
} from "./litRules";

export type DetailIngressKind =
  | "LoadBalancer"
  | "ApiGateway"
  | "WafRegional"
  | "CloudFront"
  | "WafGlobal";

export type DetailIngressContainer = "regional" | "global";

// One ingress resource as the column reads it.
export interface DetailIngressRow {
  id: string;
  label: string;
  accountId: string;
  region: string;
  name: string;
  // A load balancer's VPC and subnets.
  lbVpc?: string | null;
  lbSubnets?: readonly string[];
  // The VPCs a private API gateway is reached from.
  apiVpcs?: readonly string[];
  // An API gateway's endpoint type (EDGE, REGIONAL, PRIVATE; none for HTTP).
  endpointType?: string | null;
  // What a web ACL or an AWS Shield object protects.
  protectedIds?: readonly string[];
  // An AWS Shield object's kind: LoadBalancer, CloudFront, or Other (a
  // protected resource the column has no kind for).
  shieldTier?: string | null;
}

export interface DetailIngressState {
  // A transit gateway of the account is open AND has at least one VPC on
  // the page. With no VPC there is no ingress column at all.
  tgwOpen: boolean;
  // The VPC the regional objects follow: the open VPC, else the selected one.
  focusVpc: { id: string; region: string } | null;
}

const apiType = (r: DetailIngressRow) => String(r.endpointType ?? "").toUpperCase();
const isPrivateApi = (r: DetailIngressRow) => apiType(r).includes("PRIVATE");

// One kind of the column: its container, and which of the account's
// resources it stands for in the current state (none: the kind is left
// out). Table order is the column order, top down: the overview's ingress
// table order.
export interface DetailIngressRuleRow {
  kind: DetailIngressKind;
  // Node label: the icon and the detail window badge.
  label: string;
  title: string;
  container: DetailIngressContainer;
  members: (r: DetailIngressRow, s: DetailIngressState) => boolean;
  // The lit kind of one member (DetailViewIngressLitRule's column).
  litKind: (r: DetailIngressRow) => DetailIngressLitKind;
  // The walk tier of this kind's object.
  tier: DetailTierId;
}

export const DetailViewIngressRule: readonly DetailIngressRuleRow[] = [
  {
    kind: "LoadBalancer",
    label: "LoadBalancer",
    title: "Load Balancers",
    container: "regional",
    members: (r, s) => r.label === "LoadBalancer" && !!s.focusVpc && r.lbVpc === s.focusVpc.id,
    litKind: () => "LoadBalancer",
    tier: "IngressLoadBalancer",
  },
  {
    // Like a load balancer, with a focus VPC: the private APIs reached from
    // it, and every other API (edge, regional, HTTP) of its region. Only a
    // private one belongs to the VPC.
    kind: "ApiGateway",
    label: "ApiGateway",
    title: "API Gateways",
    container: "regional",
    members: (r, s) =>
      r.label === "ApiGateway" &&
      !!s.focusVpc &&
      (isPrivateApi(r) ? (r.apiVpcs ?? []).includes(s.focusVpc.id) : r.region === s.focusVpc.region),
    litKind: (r) => (isPrivateApi(r) ? "ApiPrivate" : "ApiPublic"),
    tier: "IngressApiGateway",
  },
  {
    kind: "WafRegional",
    label: "WafWebAcl",
    title: "WAF Regional",
    container: "regional",
    members: (r, s) => r.label === "WafWebAcl" && !!r.region && !!s.focusVpc && r.region === s.focusVpc.region,
    litKind: () => "WafRegional",
    tier: "IngressWafRegional",
  },
  {
    kind: "CloudFront",
    label: "CloudFront",
    title: "CloudFront",
    container: "global",
    members: (r, s) => r.label === "CloudFront" && s.tgwOpen,
    litKind: () => "CloudFront",
    tier: "IngressCloudFront",
  },
  {
    kind: "WafGlobal",
    label: "WafWebAcl",
    title: "WAF Global",
    container: "global",
    members: (r, s) => r.label === "WafWebAcl" && !r.region && s.tgwOpen,
    litKind: () => "WafGlobal",
    tier: "IngressWafGlobal",
  },
];

// AWS Shield is a sibling: left of the load balancer or CloudFront object
// in the same container. Only an account Shield with no protection of
// either type at all takes a row of its own (Other, in the global box).
export const SHIELD_LABEL = "ShieldTier";
export const SHIELD_OTHER = "Other";
export const shieldIngressId = (kind: DetailIngressKind | typeof SHIELD_OTHER) => `acct-ingress|Shield|${kind}`;

// Node id of one kind's object.
export const detailIngressId = (kind: DetailIngressKind) => `acct-ingress|${kind}`;
export const DETAIL_INGRESS_CLASS = "acct-ingress";
// A column object no hovered or selected VPC enables.
export const INGRESS_IDLE_CLASS = "ingress-idle";

// One lit kind's members of an object, as the link rule reads them.
export interface DetailIngressPart {
  litKind: DetailIngressLitKind;
  // VPCs and subnets that own a member. `byVpc`: the members' subnets are
  // not known (a private API), so a subnet goes by its VPC.
  vpcs: string[];
  subnets: string[];
  byVpc: boolean;
  regions: string[];
}

export interface DetailIngressGroup {
  // A Shield object's kind is the kind it protects, or Other.
  kind: DetailIngressKind | typeof SHIELD_OTHER;
  id: string;
  label: string;
  title: string;
  container: DetailIngressContainer;
  members: string[];
  names: string[];
  // The members' regions, sorted.
  regions: string[];
  // The walk tier of the object.
  tier: DetailTierId;
  // What a start's link to this object is read from.
  parts: DetailIngressPart[];
  // A protector: the objects on the page it protects (a route lit to each).
  protects: string[];
  // A Shield object: the kind it stands beside. None: a row of its own.
  beside?: DetailIngressKind;
}

// How much the column holds: objects in the main row, containers, and
// whether a Shield object stands beside one.
export interface DetailIngressColumn {
  objects: number;
  containers: number;
  shields: boolean;
}

export function ingressColumnOf(groups: readonly DetailIngressGroup[]): DetailIngressColumn {
  const main = groups.filter((g) => !g.beside);
  return { objects: main.length, containers: new Set(main.map((g) => g.container)).size, shields: main.length < groups.length };
}

// One start of a route lit into the column.
export interface DetailIngressStartRef {
  kind: DetailIngressStart;
  id: string;
  // A subnet's VPC.
  vpc?: string;
  // The start's region (none for a transit gateway).
  region?: string;
}

// Whether a start lights an object: one of its parts qualifies under
// DetailViewIngressLitRule.
export function ingressLinkAllowed(start: DetailIngressStartRef, group: DetailIngressGroup): boolean {
  return group.parts.some((p) => {
    const link = DetailViewIngressLitRule[start.kind][p.litKind];
    if (link === "always") return !start.region || group.container === "global" || p.regions.includes(start.region);
    if (link !== "owned") return false;
    if (start.kind === "Tgw") return true;
    if (start.kind === "Vpc") return p.vpcs.includes(start.id);
    return p.byVpc ? !!start.vpc && p.vpcs.includes(start.vpc) : p.subnets.includes(start.id);
  });
}

const uniq = (list: readonly string[]) => [...new Set(list.filter((x) => x))].sort();

export function partsOf(rule: DetailIngressRuleRow, hits: readonly DetailIngressRow[]): DetailIngressPart[] {
  const byKind = new Map<DetailIngressLitKind, DetailIngressRow[]>();
  for (const r of hits) {
    const k = rule.litKind(r);
    byKind.set(k, [...(byKind.get(k) ?? []), r]);
  }
  return [...byKind].map(([litKind, rows]) => ({
    litKind,
    vpcs: uniq(rows.flatMap((r) => (r.label === "LoadBalancer" ? [r.lbVpc ?? ""] : [...(r.apiVpcs ?? [])]))),
    subnets: uniq(rows.flatMap((r) => [...(r.lbSubnets ?? [])])),
    byVpc: litKind === "ApiPrivate",
    regions: uniq(rows.map((r) => r.region)),
  }));
}

const PROTECTOR_OF: Partial<Record<DetailIngressKind, DetailIngressProtector>> = {
  WafRegional: "WafRegional",
  WafGlobal: "WafGlobal",
};

export function detailIngressGroups(
  rows: readonly DetailIngressRow[],
  accountId: string,
  state: DetailIngressState,
): DetailIngressGroup[] {
  if (!state.tgwOpen) return [];
  const own = rows.filter((r) => r.accountId === accountId);
  const kinds: (DetailIngressGroup & { kind: DetailIngressKind })[] = [];
  const hitsOf = new Map<DetailIngressKind, DetailIngressRow[]>();
  for (const rule of DetailViewIngressRule) {
    const hits = own.filter((r) => rule.members(r, state)).sort((a, b) => a.name.localeCompare(b.name));
    if (hits.length === 0) continue;
    hitsOf.set(rule.kind, hits);
    kinds.push({
      kind: rule.kind,
      id: detailIngressId(rule.kind),
      label: rule.label,
      title: rule.title,
      container: rule.container,
      members: hits.map((r) => r.id),
      names: hits.map((r) => r.name),
      regions: uniq(hits.map((r) => r.region)),
      tier: rule.tier,
      parts: partsOf(rule, hits),
      protects: [],
    });
  }
  // The shown objects a protector's members protect.
  const protectsOf = (protector: DetailIngressProtector, protectors: readonly DetailIngressRow[]) => {
    const guarded = new Set(protectors.flatMap((r) => [...(r.protectedIds ?? [])]));
    return kinds
      .filter((g) => (DetailViewIngressProtection[protector] as readonly string[]).includes(g.kind))
      .filter((g) => g.members.some((m) => guarded.has(m)))
      .map((g) => g.id);
  };
  for (const g of kinds) {
    const protector = PROTECTOR_OF[g.kind];
    if (protector) g.protects = protectsOf(protector, hitsOf.get(g.kind) ?? []);
  }

  // The account's Shield is one thing. While it protects any load balancer
  // or distribution (on the map or not), it is shown ONLY as the sibling of
  // those shown kinds. Only a Shield with no protection of either type at
  // all is shown on its own (Other: last row of the global box), unlit.
  const shieldRows = own.filter((r) => r.label === SHIELD_LABEL);
  const typed = shieldRows.filter((r) => r.shieldTier === "LoadBalancer" || r.shieldTier === "CloudFront");
  const shieldGroups = new Map<string, DetailIngressGroup>();
  const shieldGroup = (
    kind: DetailIngressKind | typeof SHIELD_OTHER,
    title: string,
    container: DetailIngressContainer,
    shields: readonly DetailIngressRow[],
    kindGroup: DetailIngressGroup | undefined,
  ): DetailIngressGroup => {
    const guardedIds = new Set(shields.flatMap((r) => [...(r.protectedIds ?? [])]));
    const guarded = kindGroup ? kindGroup.members.filter((m) => guardedIds.has(m)) : [];
    return {
      kind,
      id: shieldIngressId(kind),
      label: SHIELD_LABEL,
      title: `AWS Shield: ${title}`,
      container,
      members: shields.map((r) => r.id),
      names: kindGroup ? kindGroup.names.filter((_, i) => guardedIds.has(kindGroup.members[i])) : [],
      regions: kindGroup ? kindGroup.regions : [],
      tier: "IngressShield",
      parts: [],
      protects: kindGroup && guarded.length > 0 ? [kindGroup.id] : [],
      beside: kindGroup && kind !== SHIELD_OTHER ? (kind as DetailIngressKind) : undefined,
    };
  };
  if (typed.length > 0) {
    for (const kind of ["LoadBalancer", "CloudFront"] as const) {
      const kindGroup = kinds.find((g) => g.kind === kind);
      const shields = typed.filter((r) => r.shieldTier === kind);
      if (!kindGroup || shields.length === 0) continue;
      shieldGroups.set(kind, shieldGroup(kind, kindGroup.title, kindGroup.container, shields, kindGroup));
    }
  } else if (shieldRows.length > 0) {
    shieldGroups.set(SHIELD_OTHER, shieldGroup(SHIELD_OTHER, "other resources", "global", shieldRows, undefined));
  }

  // Column order: each kind, then its Shield beside it; a Shield of its
  // own last.
  const out: DetailIngressGroup[] = [];
  for (const rule of DetailViewIngressRule) {
    const g = kinds.find((k) => k.kind === rule.kind);
    if (g) out.push(g);
    const shield = shieldGroups.get(rule.kind);
    if (shield) out.push(shield);
  }
  const other = shieldGroups.get(SHIELD_OTHER);
  if (other) out.push(other);
  return out;
}

// The column objects one VPC enables (hovered, else selected): the objects
// it lights by DetailViewIngressLitRule, and their protectors. With no VPC
// every object is disabled (shown muted).
export function ingressEnabledFor(vpc: DetailIngressStartRef | null, groups: readonly DetailIngressGroup[]): Set<string> {
  const on = new Set<string>();
  if (!vpc) return on;
  for (const g of groups) if (ingressLinkAllowed(vpc, g)) on.add(g.id);
  for (const g of groups) if (g.protects.some((id) => on.has(id))) on.add(g.id);
  return on;
}
