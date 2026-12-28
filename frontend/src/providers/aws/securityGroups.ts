import { containsIp, overlaps, parseCidr, parseIp } from "../../ipam/cidr";
import type { Graph } from "../../types";
import { ruleTraffic, type AclSubnet } from "./networkAcl";

// Security groups as their window reads them: what each group's rules name,
// which groups accept it, and the search. The groups come from the API when the
// window opens. The graph holds only how many a VPC or a subnet has.

// ---- The answer of GET /aws/security-groups ----

export interface SecurityRule {
  protocol?: string;
  fromPort?: number;
  toPort?: number;
  description?: string;
  // Exactly one of the three.
  cidr?: string;
  prefixListId?: string;
  groupNodeId?: string;
}

export interface SecurityGroup {
  nodeId: string;
  groupId: string;
  name?: string;
  description?: string;
  accountId: string;
  region?: string;
  ingress?: SecurityRule[];
  egress?: SecurityRule[];
  // False: a group of another VPC, one rule away.
  inVpc: boolean;
  openToInternet: boolean;
  // The interfaces that use it in each subnet. `name` is the name or id of the
  // resource behind one, absent when AWS gives none.
  subnets: { id: string; users: { id: string; kind: string; name?: string }[] }[];
  loadBalancers: { id: string; name?: string }[];
}

export interface PrefixList {
  nodeId: string;
  prefixListId: string;
  name?: string;
  ownerAccountId?: string;
  kind: "aws" | "customer" | "shared";
  // Absent when the ranges could not be read.
  entryCount?: number;
  openToInternet?: boolean;
  ranges?: { cidr: string; description?: string }[];
}

export interface SecurityGroupsAnswer {
  vpc: string;
  groups: SecurityGroup[];
  prefixLists: PrefixList[];
  // `source` has a rule that names `target`; the traffic per direction.
  links: { source: string; target: string; ingress?: string; egress?: string }[];
  references: Record<string, { state: "found" | "missing" | "not-collected"; name?: string; groupId: string; accountId?: string }>;
}

// ---- What the graph knows before the window opens ----

// One VPC or subnet with security groups, by its node id.
export interface SecurityScope {
  vpcId: string;
  vpcName: string;
  // Null for the VPC itself.
  subnet: AclSubnet | null;
  count: number;
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");
// One collator for every sort: `localeCompare` with options makes one per call,
// which took most of the time in a VPC with hundreds of groups.
const NAMES = new Intl.Collator(undefined, { numeric: true });
export const byName = (a: { name: string }, b: { name: string }) => NAMES.compare(a.name, b.name);

export function buildSecurityScopes(graph: Graph): ReadonlyMap<string, SecurityScope> {
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  const out = new Map<string, SecurityScope>();
  const countOf = (id: string) => Number(nodes.get(id)?.properties["securityGroupCount"] ?? 0);
  const vpcName = (id: string) => text(nodes.get(id)?.properties["name"]) || text(nodes.get(id)?.properties["vpcId"]) || id;
  for (const n of graph.nodes) {
    if (n.label === "Vpc" && countOf(n.id) > 0) out.set(n.id, { vpcId: n.id, vpcName: vpcName(n.id), subnet: null, count: countOf(n.id) });
  }
  if (out.size === 0) return out;
  for (const [vpcId, subnets] of subnetsByVpc(graph)) {
    for (const subnet of subnets) {
      if (countOf(subnet.id) > 0) out.set(subnet.id, { vpcId, vpcName: vpcName(vpcId), subnet, count: countOf(subnet.id) });
    }
  }
  return out;
}

export function subnetsByVpc(graph: Graph): Map<string, AclSubnet[]> {
  const nodes = new Map(graph.nodes.filter((n) => n.label === "Subnet").map((n) => [n.id, n]));
  const out = new Map<string, AclSubnet[]>();
  for (const e of graph.edges) {
    const p = e.type === "HAS_SUBNET" ? nodes.get(e.target)?.properties : undefined;
    if (!p) continue;
    const list = out.get(e.source) ?? [];
    list.push({ id: e.target, name: text(p["name"]) || text(p["subnetId"]) || e.target, cidr: text(p["cidr"]), isPublic: p["public"] === true });
    out.set(e.source, list);
  }
  for (const list of out.values()) list.sort(byName);
  return out;
}

// ---- One group ----

export const groupName = (g: SecurityGroup): string => g.name || g.groupId;

export interface GroupUser {
  key: string;
  kind: string;
  name: string;
}
const LOAD_BALANCER = "Load balancer";
const USERS = new WeakMap<SecurityGroup, GroupUser[]>();

// What uses the group, by kind and name. A resource with an interface in each
// of several subnets counts once. One with no name goes by its interface.
export function usersOf(g: SecurityGroup): GroupUser[] {
  const known = USERS.get(g);
  if (known) return known;
  const found = new Map<string, GroupUser>();
  const add = (kind: string, name: string) => found.set(`${kind}|${name}`, { key: `${kind}|${name}`, kind, name });
  for (const s of g.subnets) for (const u of s.users) add(u.kind, u.name ?? u.id);
  // Also a load balancer whose interfaces could not be read.
  for (const lb of g.loadBalancers) add(LOAD_BALANCER, lb.name ?? lb.id);
  const users = [...found.values()].sort((a, b) => NAMES.compare(a.kind, b.kind) || NAMES.compare(a.name, b.name));
  USERS.set(g, users);
  return users;
}
export const inUse = (g: SecurityGroup): boolean => usersOf(g).length > 0;

export type SecurityFilter = "all" | "used" | "unused" | "open";
// `inSubnet`: also offered while the window is on one subnet, where every group is in use.
export const SECURITY_FILTERS: readonly { id: SecurityFilter; name: string; inSubnet: boolean; pass: (g: SecurityGroup) => boolean }[] = [
  { id: "all", name: "All", inSubnet: true, pass: () => true },
  { id: "used", name: "In use", inSubnet: false, pass: inUse },
  { id: "unused", name: "Unused", inSubnet: false, pass: (g) => !inUse(g) },
  { id: "open", name: "Open to internet", inSubnet: true, pass: (g) => g.openToInternet },
];

// ---- Rules ----

const EVERYONE = new Set(["0.0.0.0/0", "::/0"]);
const isAny = (rule: SecurityRule) => rule.cidr !== undefined && EVERYONE.has(rule.cidr);

// Security group rules name the common protocols, network ACLs number them.
const PROTOCOL_NUMBER: Record<string, string> = { icmp: "1", tcp: "6", udp: "17", icmpv6: "58" };
const protocolOf = (rule: SecurityRule) => PROTOCOL_NUMBER[rule.protocol ?? ""] ?? rule.protocol ?? "-1";

// For ICMP the ports hold the type and the code.
export const trafficOf = (rule: SecurityRule): string =>
  ruleTraffic({ protocol: protocolOf(rule), fromPort: rule.fromPort, toPort: rule.toPort, icmpType: rule.fromPort, icmpCode: rule.toPort });

function trafficMeets(a: SecurityRule, b: SecurityRule): boolean {
  const pa = protocolOf(a);
  const pb = protocolOf(b);
  if (pa === "-1" || pb === "-1") return true;
  if (pa !== pb) return false;
  const whole = (r: SecurityRule) => r.fromPort === undefined || r.fromPort === -1;
  if (whole(a) || whole(b)) return true;
  // ICMP: the same type. Ports: the two ranges overlap.
  if (pa === "1" || pa === "58") return a.fromPort === b.fromPort;
  return a.fromPort! <= (b.toPort ?? b.fromPort!) && b.fromPort! <= (a.toPort ?? a.fromPort!);
}

export interface SecurityIndex {
  groups: ReadonlyMap<string, SecurityGroup>;
  lists: ReadonlyMap<string, PrefixList>;
  references: SecurityGroupsAnswer["references"];
  // Group node id -> the groups whose inbound rules name it.
  acceptedBy: ReadonlyMap<string, { source: string; traffic: string }[]>;
  subnets: ReadonlyMap<string, AclSubnet>;
}

export function indexSecurityGroups(answer: SecurityGroupsAnswer, subnets: ReadonlyMap<string, AclSubnet>): SecurityIndex {
  const acceptedBy = new Map<string, { source: string; traffic: string }[]>();
  for (const l of answer.links) {
    if (!l.ingress || l.source === l.target) continue;
    const list = acceptedBy.get(l.target) ?? [];
    list.push({ source: l.source, traffic: l.ingress });
    acceptedBy.set(l.target, list);
  }
  return {
    groups: new Map(answer.groups.map((g) => [g.nodeId, g])),
    lists: new Map(answer.prefixLists.map((p) => [p.nodeId, p])),
    references: answer.references,
    acceptedBy,
    subnets,
  };
}

// A prefix list's node id is one account's view of it, like a group's.
const listKey = (rule: SecurityRule, owner: SecurityGroup) => `${owner.accountId}::${rule.prefixListId}`;
const peerKey = (rule: SecurityRule, owner: SecurityGroup): string => rule.cidr ?? rule.groupNodeId ?? listKey(rule, owner);

// Whether an outbound rule of `from` lets `traffic` go to the members of `to`.
// A range counts when it holds part of a subnet they are in. What cannot be
// checked counts as allowed: a wrong "blocked" is worse than none.
function reaches(index: SecurityIndex, rule: SecurityRule, from: SecurityGroup, to: { id: string; group?: SecurityGroup }, traffic: SecurityRule): boolean {
  if (!trafficMeets(rule, traffic)) return false;
  if (rule.groupNodeId) return rule.groupNodeId === to.id;
  if (isAny(rule)) return true;
  const list = rule.prefixListId ? index.lists.get(listKey(rule, from)) : undefined;
  if (rule.prefixListId && (!list?.ranges || list.openToInternet || list.ranges.length < (list.entryCount ?? 0))) return true;
  const homes = (to.group?.subnets ?? []).map((s) => parseCidr(index.subnets.get(s.id)?.cidr ?? ""));
  if (homes.length === 0 || homes.includes(null)) return true;
  return (list?.ranges?.map((r) => r.cidr) ?? [rule.cidr!]).some((cidr) => {
    const range = parseCidr(cidr);
    return !range || homes.some((home) => overlaps(range, home!));
  });
}

// ---- What the window draws ----

export type PeerKind = "any" | "group" | "range" | "list" | "uncollected" | "deleted";
const PEER_ORDER: Record<PeerKind, number> = { any: 0, group: 1, range: 2, list: 3, uncollected: 4, deleted: 5 };

// One box: everything a side's rules say about one peer.
export interface PeerCard {
  key: string;
  kind: PeerKind;
  // "Security group", "IP range", or the kind of prefix list.
  kindText: string;
  name: string;
  detail: string;
  traffic: string[];
  // Its rules are loaded, so it can be the one step.
  group?: SecurityGroup;
  list?: PrefixList;
  // Makes the group open to the internet.
  open: boolean;
  blocked: boolean;
}

export interface RuleLine {
  key: string;
  traffic: string;
  peer: string;
  note: string;
  description: string;
  // Own outbound rules: the accepting groups that this rule lets out to.
  reaches: ReadonlySet<string>;
}

export interface GroupChain {
  group: SecurityGroup;
  // The traffic the group's members accept from each other.
  self: string[];
  from: PeerCard[];
  to: PeerCard[];
  inbound: RuleLine[];
  outbound: RuleLine[];
  accepted: RuleLine[];
  acceptedCount: number;
}

const NONE: ReadonlySet<string> = new Set();
export const countText = (n: number): string => n.toLocaleString("en-US");

function listKindText(list: PrefixList | undefined): string {
  if (!list) return "Prefix list";
  if (list.kind === "aws") return "AWS-managed prefix list";
  return list.kind === "customer" ? "Customer-managed prefix list" : `Prefix list shared by account ${list.ownerAccountId ?? "unknown"}`;
}

function groupPeer(index: SecurityIndex, id: string): Pick<PeerCard, "kind" | "kindText" | "name" | "detail" | "group"> {
  const group = index.groups.get(id);
  const ref = index.references[id];
  const name = (group && groupName(group)) || ref?.name || ref?.groupId || id.split("::").pop()!;
  const kindText = "Security group";
  if (!group && ref?.state === "missing") return { kind: "deleted", kindText, name, detail: "Deleted. The rule matches nothing." };
  if (!group && ref?.state === "not-collected") return { kind: "uncollected", kindText, name, detail: `In account ${ref.accountId ?? "unknown"}, not collected` };
  return { kind: "group", kindText, name, detail: group?.description ?? "", group };
}

function peerOf(index: SecurityIndex, rule: SecurityRule, owner: SecurityGroup): Omit<PeerCard, "key" | "traffic" | "blocked"> {
  if (rule.groupNodeId) return { ...groupPeer(index, rule.groupNodeId), open: false };
  if (rule.prefixListId) {
    const list = index.lists.get(listKey(rule, owner));
    const detail = list?.entryCount === undefined ? "Its IP ranges are not collected" : "";
    return { kind: "list", kindText: listKindText(list), name: list?.name || rule.prefixListId, detail, list, open: list?.openToInternet === true };
  }
  const cidr = rule.cidr ?? "";
  if (isAny(rule)) return { kind: "any", kindText: "IP range", name: "Anywhere", detail: cidr.includes(":") ? `${cidr}, IPv6` : cidr, open: true };
  return { kind: "range", kindText: "IP range", name: cidr, detail: "", open: false };
}

function peerCards(index: SecurityIndex, rules: SecurityRule[], owner: SecurityGroup): PeerCard[] {
  const out = new Map<string, PeerCard>();
  for (const rule of rules) {
    const key = peerKey(rule, owner);
    if (key === owner.nodeId) continue;
    const card = out.get(key) ?? { key, ...peerOf(index, rule, owner), traffic: [], blocked: false };
    const traffic = trafficOf(rule);
    if (!card.traffic.includes(traffic)) card.traffic.push(traffic);
    out.set(key, card);
  }
  return [...out.values()].sort((a, b) => PEER_ORDER[a.kind] - PEER_ORDER[b.kind]);
}

function ruleLine(index: SecurityIndex, rule: SecurityRule, owner: SecurityGroup, reached: ReadonlySet<string> = NONE): RuleLine {
  const peer = peerOf(index, rule, owner);
  const note: Record<PeerKind, string> = {
    any: "anywhere",
    group: rule.groupNodeId === owner.nodeId ? "this group" : "",
    range: "",
    list: peer.list?.entryCount === undefined ? "" : `${countText(peer.list.entryCount)} ranges`,
    uncollected: `account ${index.references[rule.groupNodeId ?? ""]?.accountId ?? "unknown"}`,
    deleted: "deleted",
  };
  return {
    key: peerKey(rule, owner),
    traffic: trafficOf(rule),
    peer: peer.kind === "any" ? rule.cidr! : peer.name,
    note: note[peer.kind],
    description: rule.description ?? "",
    reaches: reached,
  };
}

// The API's own traffic text, used for a group whose rules are not loaded.
const linkTraffic = (t: string): string[] => t.split(", ").map((x) => (x === "all" ? "all traffic" : x.toUpperCase()));

export function groupChain(index: SecurityIndex, group: SecurityGroup): GroupChain {
  const ingress = group.ingress ?? [];
  const egress = group.egress ?? [];
  const own = (r: SecurityRule) => r.groupNodeId === group.nodeId;

  const from = peerCards(index, ingress, group).map((card) => {
    const source = card.group;
    if (!source) return card;
    const wanted = ingress.filter((r) => r.groupNodeId === card.key);
    const target = { id: group.nodeId, group };
    return { ...card, blocked: !wanted.some((w) => (source.egress ?? []).some((r) => reaches(index, r, source, target, w))) };
  });

  // Outbound needs two yeses: this group's outbound rule, and the other
  // group's inbound rule.
  const reached = egress.map(() => new Set<string>());
  const accepting: PeerCard[] = [];
  const accepted: RuleLine[] = [];
  for (const { source: id, traffic } of index.acceptedBy.get(group.nodeId) ?? []) {
    const other = index.groups.get(id);
    const wanted: SecurityRule[] = (other?.ingress ?? []).filter((r) => r.groupNodeId === group.nodeId);
    const rules = wanted.length > 0 ? wanted : [{ protocol: "-1" }];
    const open = rules.filter((w) => {
      const hits = egress.map((r) => reaches(index, r, group, { id, group: other }, w));
      hits.forEach((hit, i) => hit && reached[i].add(id));
      return hits.includes(true);
    });
    if (open.length === 0) continue;
    const texts = wanted.length > 0 ? open.map(trafficOf) : linkTraffic(traffic);
    const card = { key: id, ...groupPeer(index, id), traffic: [...new Set(texts)], open: false, blocked: false };
    accepting.push(card);
    texts.forEach((t, i) => accepted.push({ key: id, traffic: t, peer: card.name, note: "", description: wanted.length > 0 ? open[i].description ?? "" : "", reaches: NONE }));
  }
  accepting.sort(byName);
  accepted.sort((a, b) => NAMES.compare(a.peer, b.peer));
  const taken = new Set(accepting.map((c) => c.key));

  return {
    group,
    self: [...new Set(ingress.filter(own).map(trafficOf))],
    from,
    to: [...accepting, ...peerCards(index, egress, group).filter((c) => !taken.has(c.key))],
    inbound: ingress.map((r) => ruleLine(index, r, group)),
    outbound: egress.map((r, i) => ruleLine(index, r, group, reached[i])),
    accepted,
    acceptedCount: accepting.length,
  };
}

// ---- Search ----

// A full IPv6 address as a number, or null.
function parseIp6(value: string): bigint | null {
  const halves = value.split("::");
  if (!value.includes(":") || halves.length > 2) return null;
  const words = (s: string) => (s ? s.split(":") : []);
  const head = words(halves[0]);
  const tail = halves.length === 2 ? words(halves[1]) : [];
  const gap = 8 - head.length - tail.length;
  if (halves.length === 2 ? gap < 1 : gap !== 0) return null;
  const all = [...head, ...Array<string>(gap).fill("0"), ...tail];
  if (!all.every((w) => /^[0-9a-f]{1,4}$/i.test(w))) return null;
  return all.reduce((n, w) => n * 65536n + BigInt(`0x${w}`), 0n);
}

// Whether a range matches the search text. A full address also finds the
// ranges that hold it. "Anywhere" never counts, or every group would match.
export function rangeMatcher(query: string): (cidr: string) => boolean {
  const v4 = parseIp(query);
  const v6 = v4 === null ? parseIp6(query) : null;
  return (cidr) => {
    if (EVERYONE.has(cidr)) return query.length > 3 && cidr.startsWith(query);
    if (v4 !== null) {
      const range = parseCidr(cidr);
      return range !== null && containsIp(range, v4);
    }
    if (v6 !== null) {
      const [net, len] = cidr.split("/");
      const base = parseIp6(net);
      const shift = BigInt(128 - Number(len ?? 128));
      return base !== null && base >> shift === v6 >> shift;
    }
    return cidr.toLowerCase().includes(query);
  };
}

export interface SecuritySearch {
  matches: (g: SecurityGroup) => boolean;
  // Null while the text is too short to look inside the lists' boxes.
  range: ((cidr: string) => boolean) | null;
  // The prefix lists that hold a matching range, by node id.
  lists: ReadonlySet<string>;
}

const MARK_FROM = 3;

export function searchSecurityGroups(index: SecurityIndex, input: string): SecuritySearch {
  const query = input.trim().toLowerCase();
  if (!query) return { matches: () => true, range: null, lists: NONE };
  const range = rangeMatcher(query);
  const lists = new Set([...index.lists.values()].filter((p) => p.ranges?.some((r) => range(r.cidr))).map((p) => p.nodeId));
  const named = (g: SecurityGroup) => (r: SecurityRule) => (r.cidr !== undefined ? range(r.cidr) : r.prefixListId !== undefined && lists.has(listKey(r, g)));
  return {
    matches: (g) => groupName(g).toLowerCase().includes(query) || [...(g.ingress ?? []), ...(g.egress ?? [])].some(named(g)),
    range: query.length >= MARK_FROM ? range : null,
    lists: query.length >= MARK_FROM ? lists : NONE,
  };
}

// The groups in scope, most used first.
export function groupsInScope(answer: SecurityGroupsAnswer, subnetId: string | null): SecurityGroup[] {
  const used = new Map(answer.groups.map((g) => [g.nodeId, usersOf(g).length]));
  return answer.groups
    .filter((g) => (subnetId ? g.subnets.some((s) => s.id === subnetId) : g.inVpc))
    .sort((a, b) => used.get(b.nodeId)! - used.get(a.nodeId)! || NAMES.compare(groupName(a), groupName(b)));
}

// Subnet names for the small tags: without what every one of them starts with,
// and without the region (`private-1a`).
export function shortSubnetNames(subnets: readonly AclSubnet[], region = ""): Map<string, string> {
  const names = subnets.map((s) => s.name);
  let common = names.length > 1 ? names[0] : "";
  for (const n of names) while (!n.startsWith(common)) common = common.slice(0, -1);
  const cut = common.lastIndexOf("-") + 1;
  const place = region.replace(/\d+$/, "");
  return new Map(subnets.map((s) => [s.id, s.name.slice(cut).replace(place, "") || s.name]));
}
