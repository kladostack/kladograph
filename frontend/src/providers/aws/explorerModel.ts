import type { Graph, GraphNode } from "../../types";
import { cidrSize, containsIp, mergeRanges, overlaps, parseCidr, parseIp, parsePartialIp, rangeSize, toRange, type Cidr } from "../../ipam/cidr";
import { overviewTgwLabel, ownedTgwNames } from "./graphModel";

// Explorer view model (the Static topology mode): an account -> region -> VPC
// -> subnet tree, with each account's transit gateways on a branch of their
// own, plus a tidy left-to-right layout. Pure data: no DOM.

export type ExplorerKind = "account" | "region" | "tgw" | "vpc" | "subnet";

export type BadgeKind = "tgw" | "igw" | "nat" | "public" | "private" | "default" | "peer";

export interface Badge {
  kind: BadgeKind;
  text: string;
}

export interface ExplorerNode {
  id: string;
  kind: ExplorerKind;
  title: string;
  subtitle?: string;
  accountId: string;
  // Backing node for the detail window. Regions and branches get a synthetic one.
  node: GraphNode;
  cidrs: string[];
  badges: Badge[];
  children: ExplorerNode[];
  // Share of the node's address space its children use (VPC: subnets), 0..1.
  used?: number;
  counts: { vpcs: number; subnets: number; tgws: number };
  // Lowercase text the search matches against.
  text: string;
  parsed: Cidr[];
}

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function nameOr(node: GraphNode, keys: string[]): string {
  const name = str(node.properties["name"]);
  if (name) return name;
  for (const k of keys) {
    const v = str(node.properties[k]);
    if (v) return v;
  }
  return node.id;
}

function cidrsOf(node: GraphNode): string[] {
  const list = node.properties["cidrs"];
  if (Array.isArray(list) && list.length > 0) return list.filter((c): c is string => typeof c === "string");
  const one = str(node.properties["cidr"]);
  return one ? [one] : [];
}

function parsedOf(cidrs: string[]): Cidr[] {
  return cidrs.map(parseCidr).filter((c): c is Cidr => c !== null);
}

function synthetic(id: string, label: string, properties: Record<string, unknown>): GraphNode {
  return { id, label, properties };
}

const byTitle = (a: ExplorerNode, b: ExplorerNode) => a.title.localeCompare(b.title, undefined, { numeric: true });

export function buildExplorerTree(graph: Graph): ExplorerNode[] {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const labelOf = (id: string) => byId.get(id)?.label;

  const subnetsOf = new Map<string, string[]>();
  const natOf = new Map<string, string[]>();
  const attTgw = new Map<string, string>();
  const tgwsOfVpc = new Map<string, Set<string>>();
  const push = <T>(m: Map<string, T[]>, k: string, v: T) => {
    const list = m.get(k);
    if (list) list.push(v);
    else m.set(k, [v]);
  };
  for (const e of graph.edges) {
    if (e.type === "HAS_SUBNET") push(subnetsOf, e.source, e.target);
    else if (e.type === "HAS_NATGW") push(natOf, e.source, e.target);
    else if (e.type === "HAS_ATTACHMENT") attTgw.set(e.target, e.source);
  }
  for (const e of graph.edges) {
    if (e.type !== "ATTACHES" || labelOf(e.source) !== "TransitGatewayAttachment" || labelOf(e.target) !== "Vpc") continue;
    const tgw = attTgw.get(e.source);
    if (!tgw) continue;
    const set = tgwsOfVpc.get(e.target) ?? new Set<string>();
    set.add(tgw);
    tgwsOfVpc.set(e.target, set);
  }

  const accountNode = new Map<string, GraphNode>();
  const vpcsByAccount = new Map<string, GraphNode[]>();
  const tgwsByAccount = new Map<string, GraphNode[]>();
  const aliasOf = new Map<string, string>();
  for (const n of graph.nodes) {
    const acct = str(n.properties["accountId"]);
    if (n.label === "Account") accountNode.set(str(n.properties["accountId"]) || n.id, n);
    else if (n.label === "Vpc" && acct) push(vpcsByAccount, acct, n);
    else if (n.label === "TransitGateway" && acct) {
      push(tgwsByAccount, acct, n);
      const alias = str(n.properties["accountAlias"]);
      if (alias && !aliasOf.has(acct)) aliasOf.set(acct, alias);
    }
  }

  // A shared copy has no name of its own: it takes the owner's, as on the map.
  const ownedNames = ownedTgwNames(graph.nodes);
  const tgwName = (id: string) => {
    const t = byId.get(id);
    return t ? overviewTgwLabel(t, ownedNames) : id;
  };

  const subnetNode = (id: string, accountId: string): ExplorerNode | null => {
    const n = byId.get(id);
    if (!n) return null;
    const p = n.properties;
    const cidrs = cidrsOf(n);
    const az = str(p["az"]);
    const badges: Badge[] = [{ kind: p["public"] ? "public" : "private", text: p["public"] ? "public" : "private" }];
    if ((natOf.get(id) ?? []).length > 0) badges.push({ kind: "nat", text: "NAT" });
    const title = nameOr(n, ["subnetId"]);
    return {
      id,
      kind: "subnet",
      title,
      subtitle: [cidrs.join(" "), az].filter(Boolean).join("  ·  "),
      accountId,
      node: n,
      cidrs,
      badges,
      children: [],
      counts: { vpcs: 0, subnets: 1, tgws: 0 },
      text: [title, str(p["subnetId"]), az, ...cidrs].join(" ").toLowerCase(),
      parsed: parsedOf(cidrs),
    };
  };

  const vpcNode = (n: GraphNode, accountId: string): ExplorerNode => {
    const p = n.properties;
    const cidrs = cidrsOf(n);
    const parsed = parsedOf(cidrs);
    const subnets = (subnetsOf.get(n.id) ?? [])
      .map((id) => subnetNode(id, accountId))
      .filter((s): s is ExplorerNode => s !== null)
      .sort((a, b) => str(a.node.properties["az"]).localeCompare(str(b.node.properties["az"])) || byTitle(a, b));
    // A VPC card reads its range and subnet count only; attachments stay
    // searchable.
    const badges: Badge[] = [];
    const tgwIds = Array.from(tgwsOfVpc.get(n.id) ?? []);
    const total = rangeSize(mergeRanges(parsed.map(toRange)));
    const usedRanges = mergeRanges(subnets.flatMap((s) => s.parsed.map(toRange)));
    const title = nameOr(n, ["vpcId"]);
    return {
      id: n.id,
      kind: "vpc",
      title,
      subtitle: [cidrs.join("  ") || str(p["vpcId"]), `${subnets.length} subnet${subnets.length === 1 ? "" : "s"}`].join("  ·  "),
      accountId,
      node: n,
      cidrs,
      badges,
      children: subnets,
      used: total > 0 ? Math.min(1, rangeSize(usedRanges) / total) : undefined,
      counts: { vpcs: 1, subnets: subnets.length, tgws: 0 },
      text: [title, str(p["vpcId"]), ...cidrs, ...tgwIds.map(tgwName), ...tgwIds.map((t) => str(byId.get(t)?.properties["tgwId"]))]
        .join(" ")
        .toLowerCase(),
      parsed,
    };
  };

  const tgwNode = (n: GraphNode, accountId: string): ExplorerNode => {
    const p = n.properties;
    const shared = str(p["ownerAccountId"]) && str(p["ownerAccountId"]) !== accountId;
    const title = overviewTgwLabel(n, ownedNames);
    const owner = str(p["ownerAlias"]) || str(p["ownerAccountId"]);
    return {
      id: n.id,
      kind: "tgw",
      title,
      subtitle: shared ? `shared by ${owner}` : "owner",
      accountId,
      node: n,
      cidrs: [],
      badges: [],
      children: [],
      counts: { vpcs: 0, subnets: 0, tgws: 1 },
      text: [title, str(p["tgwId"]), owner, str(p["asn"])].join(" ").toLowerCase(),
      parsed: [],
    };
  };

  const ids = new Set<string>([...accountNode.keys(), ...vpcsByAccount.keys(), ...tgwsByAccount.keys()]);
  const roots: ExplorerNode[] = [];
  for (const accountId of ids) {
    const acctGraph = accountNode.get(accountId);
    const name = (acctGraph && str(acctGraph.properties["name"])) || aliasOf.get(accountId) || accountId;
    const children: ExplorerNode[] = [];

    // One TGW per provider id: the account's own copy of a shared TGW.
    const seen = new Set<string>();
    const tgws = (tgwsByAccount.get(accountId) ?? [])
      .filter((t) => {
        const key = str(t.properties["tgwId"]) || t.id;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .map((t) => tgwNode(t, accountId))
      .sort(byTitle);
    // Transit gateways sit in their region, ahead of its VPCs.
    const tgwsByRegion = new Map<string, ExplorerNode[]>();
    for (const t of tgws) push(tgwsByRegion, str(t.node.properties["region"]) || "unknown", t);
    const byRegion = new Map<string, GraphNode[]>();
    for (const v of vpcsByAccount.get(accountId) ?? []) push(byRegion, str(v.properties["region"]) || "unknown", v);
    const regionNames = Array.from(new Set([...byRegion.keys(), ...tgwsByRegion.keys()])).sort((a, b) => a.localeCompare(b));
    const regions = regionNames.map((region): ExplorerNode => {
      const vpcKids = (byRegion.get(region) ?? []).map((v) => vpcNode(v, accountId)).sort(byTitle);
      const tgwKids = tgwsByRegion.get(region) ?? [];
      const id = `x-region|${accountId}|${region}`;
      const subnets = vpcKids.reduce((n, k) => n + k.counts.subnets, 0);
      const parts = [`${vpcKids.length} VPC${vpcKids.length === 1 ? "" : "s"}`, `${subnets} subnets`];
      if (tgwKids.length > 0) parts.unshift(`${tgwKids.length} TGW${tgwKids.length === 1 ? "" : "s"}`);
      return {
        id,
        kind: "region",
        title: region,
        subtitle: parts.join("  ·  "),
        accountId,
        node: synthetic(id, "Region", { name: region, accountId, accountName: name, vpcs: vpcKids.length, subnets, transitGateways: tgwKids.length }),
        cidrs: [],
        badges: [],
        children: [...tgwKids, ...vpcKids],
        counts: { vpcs: vpcKids.length, subnets, tgws: tgwKids.length },
        text: region.toLowerCase(),
        parsed: [],
      };
    });
    children.push(...regions);

    const vpcs = regions.reduce((n, r) => n + r.counts.vpcs, 0);
    const subnets = regions.reduce((n, r) => n + r.counts.subnets, 0);
    roots.push({
      id: `x-account|${accountId}`,
      kind: "account",
      title: name,
      subtitle: name === accountId ? undefined : accountId,
      accountId,
      node: acctGraph ?? synthetic(`x-account|${accountId}`, "Account", { accountId, name }),
      cidrs: [],
      badges: [],
      children,
      counts: { vpcs, subnets, tgws: tgws.length },
      text: `${name} ${accountId}`.toLowerCase(),
      parsed: [],
    });
  }
  roots.sort(byTitle);
  return roots;
}

// ---- Search ----------------------------------------------------------------

type Field = "account" | "vpc" | "subnet" | "tgw" | "region" | "cidr" | "any";

interface Token {
  field: Field;
  text: string;
  cidr: Cidr | null;
  ip: number | null;
}

const FIELD_KIND: Record<Exclude<Field, "any" | "cidr">, ExplorerKind> = {
  account: "account",
  vpc: "vpc",
  subnet: "subnet",
  tgw: "tgw",
  region: "region",
};

export function parseQuery(query: string): Token[] {
  return query
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((raw) => {
      const m = /^(account|vpc|subnet|tgw|region|cidr|ip):(.*)$/i.exec(raw);
      const field = (m ? (m[1].toLowerCase() === "ip" ? "cidr" : m[1].toLowerCase()) : "any") as Field;
      const text = (m ? m[2] : raw).toLowerCase();
      const isCidr = text.includes("/");
      const ip = isCidr ? null : parseIp(text);
      return {
        field,
        text,
        // A partial address ("10.35.100", "10.35.100.x") is the block it names.
        cidr: isCidr ? parseCidr(text) : ip === null ? parsePartialIp(text) : null,
        ip,
      };
    })
    .filter((t) => t.text.length > 0);
}

// The address blocks a query names: each CIDR, and each IP as a /32.
export function queryBlocks(query: string): Cidr[] {
  return parseQuery(query).flatMap((t) => (t.cidr ? [t.cidr] : t.ip !== null ? [{ base: t.ip, len: 32 }] : []));
}

// The query's words that are not an address: reservation notes match these.
export function queryTexts(query: string): string[] {
  return parseQuery(query)
    .filter((t) => !t.cidr && t.ip === null)
    .map((t) => t.text);
}

// Every node id a filtered tree still holds.
export function keptIds(roots: readonly ExplorerNode[]): Set<string> {
  const out = new Set<string>();
  const walk = (n: ExplorerNode) => (out.add(n.id), n.children.forEach(walk));
  roots.forEach(walk);
  return out;
}

function tokenHits(node: ExplorerNode, t: Token): boolean {
  if (t.field !== "any" && t.field !== "cidr" && FIELD_KIND[t.field] !== node.kind) return false;
  if (t.cidr) {
    const c = t.cidr;
    if (node.parsed.some((p) => overlaps(p, c))) return true;
  } else if (t.ip !== null) {
    const ip = t.ip;
    if (node.parsed.some((p) => containsIp(p, ip))) return true;
  }
  if (t.field === "cidr") return node.cidrs.some((c) => c.startsWith(t.text));
  return node.text.includes(t.text);
}

export interface ExplorerFilter {
  roots: ExplorerNode[];
  // Ancestors of the deepest hits: opened so every hit is on screen.
  expand: Set<string>;
  hits: Set<string>;
  tokens: string[];
  accounts: { shown: number; total: number };
}

// Hits beyond this many open the tree only to the top-most hit on each path.
const DEEP_OPEN_LIMIT = 300;

// Accounts that match nothing are removed. Inside a kept account a node that
// hits keeps its whole subtree, and other branches are kept only on the way
// to a hit. An account whose own name hits keeps everything.
export function filterExplorer(
  roots: readonly ExplorerNode[],
  query: string,
  allowedAccounts: ReadonlySet<string> | null,
): ExplorerFilter {
  const tokens = parseQuery(query);
  const scoped = allowedAccounts ? roots.filter((r) => allowedAccounts.has(r.accountId)) : [...roots];
  if (tokens.length === 0) {
    return { roots: scoped, expand: new Set(), hits: new Set(), tokens: [], accounts: { shown: scoped.length, total: roots.length } };
  }

  const hits = new Set<string>();
  const out: ExplorerNode[] = [];
  const deep: ExplorerNode[][] = [];
  const top: ExplorerNode[][] = [];

  for (const root of scoped) {
    const seen = new Array(tokens.length).fill(false);
    // The pruned copy of the node (null when nothing in it hits and nothing
    // above it asked to keep everything), and whether anything in it hits.
    const visit = (node: ExplorerNode, path: ExplorerNode[], keepAll: boolean, under: boolean): { node: ExplorerNode | null; hit: boolean } => {
      let self = false;
      tokens.forEach((t, i) => {
        if (tokenHits(node, t)) {
          self = true;
          seen[i] = true;
        }
      });
      if (self) hits.add(node.id);
      const nextPath = [...path, node];
      const results = node.children.map((c) => visit(c, nextPath, keepAll || self, under || self));
      const childHit = results.some((r) => r.hit);
      if (self && !childHit) deep.push(nextPath.slice(0, -1));
      if (self && !under) top.push(nextPath.slice(0, -1));
      const hit = self || childHit;
      if (!hit && !keepAll) return { node: null, hit };
      const kids = results.map((r) => r.node).filter((k): k is ExplorerNode => k !== null);
      const same = kids.length === node.children.length && kids.every((k, i) => k === node.children[i]);
      return { node: same ? node : { ...node, children: kids }, hit };
    };
    const kept = visit(root, [], false, false).node;
    if (kept && seen.every(Boolean)) out.push(kept);
  }

  const keptIds = new Set(out.map((r) => r.id));
  const paths = (deep.length <= DEEP_OPEN_LIMIT ? deep : top).filter((p) => p.length > 0 && keptIds.has(p[0].id));
  const expand = new Set<string>();
  for (const p of paths) for (const n of p) expand.add(n.id);
  return { roots: out, expand, hits, tokens: tokens.map((t) => t.text), accounts: { shown: out.length, total: roots.length } };
}

// ---- Layout ----------------------------------------------------------------

// Column width per depth: account, region, VPC / TGW, subnet.
export const COL_W = [260, 250, 280, 260];
export const CARD_H: Record<ExplorerKind, number> = {
  account: 58,
  region: 46,
  tgw: 46,
  vpc: 58,
  subnet: 46,
};
export const COL_GAP = 72;
export const V_GAP = 10;
export const ROOT_GAP = 22;
// Extra room where siblings change kind (a region's TGWs, then its VPCs).
export const KIND_GAP = 20;

export interface PlacedCard {
  node: ExplorerNode;
  parentId: string | null;
  depth: number;
  x: number;
  y: number;
  w: number;
  h: number;
  expanded: boolean;
}

export interface Connector {
  id: string;
  from: string;
  to: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface ExplorerLayout {
  cards: PlacedCard[];
  byId: Map<string, PlacedCard>;
  connectors: Connector[];
  width: number;
  height: number;
}

export function colX(depth: number): number {
  let x = 0;
  for (let d = 0; d < depth; d++) x += (COL_W[d] ?? COL_W[COL_W.length - 1]) + COL_GAP;
  return x;
}

// Tidy left-to-right tree: a leaf takes the next free slot of its column; a
// parent is centred on the block of its visible children. `baseDepth` is the
// depth of the roots (1: an account's children, shown without the account);
// their column starts at x = 0 and keeps that depth's width.
export function layoutExplorer(roots: readonly ExplorerNode[], expanded: ReadonlySet<string>, baseDepth = 0): ExplorerLayout {
  const cards: PlacedCard[] = [];
  const connectors: Connector[] = [];
  let cursorY = 0;
  let maxRight = 0;

  const place = (node: ExplorerNode, depth: number, parentId: string | null): PlacedCard => {
    const w = COL_W[depth] ?? COL_W[COL_W.length - 1];
    const h = CARD_H[node.kind];
    const x = colX(depth) - colX(baseDepth);
    maxRight = Math.max(maxRight, x + w);
    const open = expanded.has(node.id) && node.children.length > 0;
    if (!open) {
      const card: PlacedCard = { node, parentId, depth, x, y: cursorY, w, h, expanded: false };
      cursorY += h + V_GAP;
      cards.push(card);
      return card;
    }
    const start = cursorY;
    const kids = node.children.map((c, i) => {
      if (i > 0 && c.kind !== node.children[i - 1].kind) cursorY += KIND_GAP;
      return place(c, depth + 1, node.id);
    });
    const first = kids[0].y + kids[0].h / 2;
    const last = kids[kids.length - 1].y + kids[kids.length - 1].h / 2;
    const mid = (first + last) / 2;
    const y = Math.max(start, mid - h / 2);
    const card: PlacedCard = { node, parentId, depth, x, y, w, h, expanded: true };
    cursorY = Math.max(cursorY, y + h + V_GAP);
    cards.push(card);
    for (const k of kids) {
      connectors.push({ id: `${node.id}>${k.node.id}`, from: node.id, to: k.node.id, x1: x + w, y1: y + h / 2, x2: k.x, y2: k.y + k.h / 2 });
    }
    return card;
  };

  roots.forEach((r, i) => {
    if (i > 0) cursorY += ROOT_GAP;
    place(r, baseDepth, null);
  });
  const byId = new Map(cards.map((c) => [c.node.id, c]));
  return { cards, byId, connectors, width: maxRight, height: Math.max(0, cursorY - V_GAP) };
}

// Every id with children down to `depth` (0 = accounts only open nothing).
export function expandToDepth(roots: readonly ExplorerNode[], depth: number): Set<string> {
  const out = new Set<string>();
  const walk = (nodes: readonly ExplorerNode[], d: number) => {
    if (d >= depth) return;
    for (const n of nodes) {
      if (n.children.length === 0) continue;
      out.add(n.id);
      walk(n.children, d + 1);
    }
  };
  walk(roots, 0);
  return out;
}

export function subtreeIds(node: ExplorerNode): string[] {
  const out: string[] = [];
  const walk = (n: ExplorerNode) => {
    if (n.children.length === 0) return;
    out.push(n.id);
    n.children.forEach(walk);
  };
  walk(node);
  return out;
}

export function addressCount(node: ExplorerNode): number {
  return node.parsed.reduce((n, c) => n + cidrSize(c.len), 0);
}
