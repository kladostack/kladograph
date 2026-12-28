import assert from "node:assert/strict";
import { test } from "node:test";

import type { Graph, GraphNode } from "../../types.ts";
import {
  buildSecurityScopes,
  countText,
  groupChain,
  groupName,
  groupsInScope,
  inUse,
  indexSecurityGroups,
  rangeMatcher,
  searchSecurityGroups,
  SECURITY_FILTERS,
  shortSubnetNames,
  subnetsByVpc,
  trafficOf,
  usersOf,
  type PeerCard,
  type PrefixList,
  type SecurityGroup,
  type SecurityGroupsAnswer,
  type SecurityRule,
} from "./securityGroups.ts";

const A = "111111111111";
const OTHER = "222222222222";
const id = (name: string, account = A) => `${account}::sg-${name}`;

const tcp = (port: number, peer: Partial<SecurityRule>, to = port): SecurityRule => ({ protocol: "tcp", fromPort: port, toPort: to, ...peer });
const cidr = (range: string) => ({ cidr: range });
const named = (name: string, account = A) => ({ groupNodeId: id(name, account) });
const listed = (list: string) => ({ prefixListId: `pl-${list}` });
const ALL_OUT: SecurityRule = { protocol: "-1", cidr: "0.0.0.0/0" };

function group(name: string, over: Partial<SecurityGroup> = {}): SecurityGroup {
  return { nodeId: id(name), groupId: `sg-${name}`, name, accountId: A, ingress: [], egress: [ALL_OUT], inVpc: true, openToInternet: false, subnets: [], loadBalancers: [], ...over };
}
const inSubnet = (subnet: string, ...users: [id: string, kind: string, name?: string][]) => ({
  id: subnet,
  users: users.map(([eni, kind, name]) => ({ id: eni, kind, ...(name && { name }) })),
});
const list = (name: string, over: Partial<PrefixList> = {}): PrefixList => ({
  nodeId: `${A}::pl-${name}`,
  prefixListId: `pl-${name}`,
  name,
  kind: "customer",
  entryCount: 1,
  openToInternet: false,
  ranges: [{ cidr: "203.0.113.0/24" }],
  ...over,
});

const subnet = (name: string, range: string, isPublic = false) => ({ id: name, name, cidr: range, isPublic });
const SUBNETS = new Map([subnet("web-a", "10.0.1.0/24", true), subnet("db-a", "10.0.2.0/24")].map((s) => [s.id, s]));

function build(groups: SecurityGroup[], over: Partial<SecurityGroupsAnswer> = {}) {
  // The API's own links: one per group that a rule names.
  const links = groups.flatMap((g) => {
    const to = new Set([...(g.ingress ?? []), ...(g.egress ?? [])].flatMap((r) => r.groupNodeId ?? []));
    const text = (rules: SecurityRule[] | undefined, peer: string) => (rules ?? []).filter((r) => r.groupNodeId === peer).map((r) => `${r.protocol} ${r.fromPort}`).join(", ");
    return [...to].map((target) => ({ source: g.nodeId, target, ingress: text(g.ingress, target), egress: text(g.egress, target) }));
  });
  const answer: SecurityGroupsAnswer = { vpc: "vpc", groups, prefixLists: [], links, references: {}, ...over };
  return { answer, index: indexSecurityGroups(answer, SUBNETS) };
}
const card = (cards: PeerCard[], name: string) => cards.find((c) => c.name === name)!;

// ---- The graph ----

const n = (nodeId: string, label: string, properties: Record<string, unknown> = {}): GraphNode => ({ id: nodeId, label, properties });
const has = (vpc: string, sub: string) => ({ id: `${vpc}-${sub}`, type: "HAS_SUBNET", source: vpc, target: sub, properties: {} });

test("only a VPC or subnet with groups can open the window", () => {
  const graph: Graph = {
    nodes: [
      n("v1", "Vpc", { name: "app", securityGroupCount: 3 }),
      n("v2", "Vpc", { vpcId: "vpc-2" }),
      n("s10", "Subnet", { name: "private-10", securityGroupCount: 2, cidr: "10.0.1.0/24" }),
      n("s9", "Subnet", { name: "private-9", public: true }),
    ],
    edges: [has("v1", "s10"), has("v1", "s9"), has("v2", "gone")],
  };
  const scopes = buildSecurityScopes(graph);
  assert.deepEqual([...scopes.keys()], ["v1", "s10"]);
  assert.deepEqual(scopes.get("v1"), { vpcId: "v1", vpcName: "app", subnet: null, count: 3 });
  assert.deepEqual([scopes.get("s10")!.vpcName, scopes.get("s10")!.subnet!.name, scopes.get("s10")!.count], ["app", "private-10", 2]);
  // Numbers in names sort as numbers.
  assert.deepEqual(subnetsByVpc(graph).get("v1")!.map((s) => s.name), ["private-9", "private-10"]);
  // Without the collector's flag the graph has no count at all.
  assert.equal(buildSecurityScopes({ nodes: [n("v1", "Vpc"), n("s1", "Subnet")], edges: [has("v1", "s1")] }).size, 0);
});

// ---- One group ----

test("a resource counts once over its subnets, and one with no name goes by its interface", () => {
  const g = group("wide", {
    subnets: [
      inSubnet("web-a", ["eni-1", "Lambda", "orders"], ["eni-2", "RDS"]),
      inSubnet("db-a", ["eni-3", "Lambda", "orders"], ["eni-4", "RDS"], ["eni-5", "EC2", "i-10"], ["eni-6", "EC2", "i-9"]),
    ],
    loadBalancers: [{ id: "arn:lb", name: "front" }, { id: "arn:unnamed" }],
  });
  assert.deepEqual(usersOf(g).map((u) => `${u.kind} ${u.name}`), [
    "EC2 i-9", "EC2 i-10", "Lambda orders", "Load balancer arn:unnamed", "Load balancer front", "RDS eni-2", "RDS eni-4",
  ]);
  assert.equal(usersOf(g), usersOf(g));
  assert.ok(inUse(g) && !inUse(group("idle")));
  assert.equal(groupName(group("x", { name: undefined })), "sg-x");
  assert.equal(countText(1200), "1,200");
});

test("the filters, and the groups in scope with the most used first", () => {
  const busy = group("busy", { subnets: [inSubnet("web-a", ["eni-1", "EC2", "i-1"], ["eni-2", "EC2", "i-2"])] });
  const one = group("one", { subnets: [inSubnet("db-a", ["eni-3", "EC2", "i-3"])], openToInternet: true });
  const far = group("far", { inVpc: false, subnets: [inSubnet("elsewhere", ["eni-4", "EC2", "i-4"])] });
  const { answer } = build([one, group("idle"), far, busy]);
  assert.deepEqual(groupsInScope(answer, null).map(groupName), ["busy", "one", "idle"]);
  assert.deepEqual(groupsInScope(answer, "db-a").map(groupName), ["one"]);
  const pass = Object.fromEntries(SECURITY_FILTERS.map((f) => [f.id, answer.groups.filter(f.pass).map(groupName)]));
  assert.deepEqual(pass, { all: ["one", "idle", "far", "busy"], used: ["one", "far", "busy"], unused: ["idle"], open: ["one"] });
  // Every group of a subnet is in use, so those two filters say nothing there.
  assert.deepEqual(SECURITY_FILTERS.filter((f) => f.inSubnet).map((f) => f.id), ["all", "open"]);
});

test("a rule's traffic in plain words", () => {
  assert.equal(trafficOf(tcp(443, {})), "TCP 443");
  assert.equal(trafficOf({ protocol: "-1" }), "all traffic");
  assert.equal(trafficOf({}), "all traffic");
  assert.equal(trafficOf({ protocol: "icmp", fromPort: 8, toPort: -1 }), "ICMP echo request");
  assert.equal(trafficOf({ protocol: "udp", fromPort: 0, toPort: 65535 }), "UDP all ports");
  assert.equal(trafficOf({ protocol: "50" }), "ESP");
});

test("subnet names lose what they share and the region", () => {
  const short = shortSubnetNames([subnet("app-private-eu-central-1a", ""), subnet("app-public-eu-central-1b", "")], "eu-central-1");
  assert.deepEqual([...short.values()], ["private-1a", "public-1b"]);
  assert.deepEqual([...shortSubnetNames([subnet("only-one", "")]).values()], ["only-one"]);
});

// ---- The chain ----

test("each peer is one box with all its traffic, anywhere first", () => {
  const g = group("web", {
    ingress: [tcp(22, cidr("10.0.0.0/8")), tcp(443, cidr("0.0.0.0/0")), tcp(80, cidr("0.0.0.0/0")), tcp(443, cidr("0.0.0.0/0")), tcp(443, cidr("::/0")), tcp(443, listed("offices")), tcp(9000, named("web"))],
  });
  const { index } = build([g], { prefixLists: [list("offices", { entryCount: 1200 })] });
  const chain = groupChain(index, g);
  assert.deepEqual(chain.from.map((c) => [c.kind, c.name, c.traffic.join(", ")]), [
    ["any", "Anywhere", "TCP 443, TCP 80"],
    ["any", "Anywhere", "TCP 443"],
    ["range", "10.0.0.0/8", "TCP 22"],
    ["list", "offices", "TCP 443"],
  ]);
  assert.deepEqual(chain.from.slice(0, 2).map((c) => c.detail), ["0.0.0.0/0", "::/0, IPv6"]);
  assert.deepEqual(chain.self, ["TCP 9000"]);
  // Every rule keeps its own row, also the ones to itself.
  assert.equal(chain.inbound.length, 7);
  assert.deepEqual(chain.inbound.slice(5).map((r) => r.note), ["1,200 ranges", "this group"]);
});

test("a group named by a rule can be known, deleted, or not collected", () => {
  const g = group("web", { ingress: [tcp(1, named("gone")), tcp(2, named("theirs", OTHER)), tcp(3, named("far")), tcp(4, named("seen"))] });
  const { index } = build([g, group("seen", { description: "Known" })], {
    references: {
      [id("gone")]: { state: "missing", groupId: "sg-gone", accountId: A },
      [id("theirs", OTHER)]: { state: "not-collected", groupId: "sg-theirs", accountId: OTHER },
      [id("far")]: { state: "found", groupId: "sg-far", name: "far-name" },
    },
  });
  const { from, inbound } = groupChain(index, g);
  assert.deepEqual(from.map((c) => [c.kind, c.name, !!c.group]), [["group", "far-name", false], ["group", "seen", true], ["uncollected", "sg-theirs", false], ["deleted", "sg-gone", false]]);
  assert.equal(card(from, "sg-gone").detail, "Deleted. The rule matches nothing.");
  assert.equal(card(from, "sg-theirs").detail, `In account ${OTHER}, not collected`);
  assert.deepEqual(inbound.map((r) => r.note), ["deleted", `account ${OTHER}`, "", ""]);
});

test("a prefix list says whose it is, and that its ranges are missing", () => {
  const g = group("web", { ingress: [tcp(1, listed("s3")), tcp(2, listed("shared")), tcp(3, listed("empty")), tcp(4, listed("unknown"))] });
  const { index } = build([g], {
    prefixLists: [list("s3", { kind: "aws" }), list("shared", { kind: "shared", ownerAccountId: OTHER, openToInternet: true }), list("empty", { entryCount: undefined, ranges: undefined })],
  });
  const { from } = groupChain(index, g);
  assert.deepEqual(from.map((c) => c.kindText), ["AWS-managed prefix list", `Prefix list shared by account ${OTHER}`, "Customer-managed prefix list", "Prefix list"]);
  assert.deepEqual(from.map((c) => c.open), [false, true, false, false]);
  assert.equal(card(from, "empty").detail, "Its IP ranges are not collected");
  assert.equal(from[3].name, "pl-unknown");
});

// Whether `web`, in 10.0.1.0/24, may be reached by `client`'s own outbound rules.
const blocked = (egress: SecurityRule[], wanted = tcp(443, named("client")), lists: PrefixList[] = [], home = "web-a") => {
  const web = group("web", { ingress: [wanted], subnets: [inSubnet(home, ["eni-1", "EC2", "i-1"])] });
  const { index } = build([web, group("client", { egress })], { prefixLists: lists });
  return card(groupChain(index, web).from, "client").blocked;
};

test("a group whose own egress does not reach this one is marked blocked", () => {
  assert.equal(blocked([ALL_OUT]), false);
  assert.equal(blocked([]), true);
  assert.equal(blocked([tcp(443, named("web"))]), false);
  assert.equal(blocked([tcp(443, named("db"))]), true);
  // Another port, another protocol, and a range of ports that holds it.
  assert.equal(blocked([tcp(80, cidr("0.0.0.0/0"))]), true);
  assert.equal(blocked([{ protocol: "udp", fromPort: 443, toPort: 443, cidr: "0.0.0.0/0" }]), true);
  assert.equal(blocked([tcp(400, cidr("0.0.0.0/0"), 500)]), false);
  assert.equal(blocked([{ protocol: "tcp", cidr: "0.0.0.0/0" }]), false);
  // A range counts when it holds part of a subnet the group is used in.
  assert.equal(blocked([tcp(443, cidr("10.0.1.128/25"))]), false);
  assert.equal(blocked([tcp(443, cidr("10.0.2.0/24"))]), true);
});

test("ICMP is compared by its type", () => {
  const echo = (type: number, peer: Partial<SecurityRule>): SecurityRule => ({ protocol: "icmp", fromPort: type, toPort: -1, ...peer });
  assert.equal(blocked([echo(8, cidr("0.0.0.0/0"))], echo(8, named("client"))), false);
  assert.equal(blocked([echo(0, cidr("0.0.0.0/0"))], echo(8, named("client"))), true);
});

test("what cannot be checked is never called blocked", () => {
  const out = [tcp(443, listed("l"))];
  assert.equal(blocked(out, undefined, [list("l")]), true);
  assert.equal(blocked(out, undefined, [list("l", { ranges: [{ cidr: "10.0.1.0/24" }] })]), false);
  assert.equal(blocked(out, undefined, []), false, "a list that is not collected");
  assert.equal(blocked(out, undefined, [list("l", { entryCount: 1001 })]), false, "a list that was cut");
  assert.equal(blocked(out, undefined, [list("l", { openToInternet: true })]), false);
  assert.equal(blocked([tcp(443, cidr("10.0.2.0/24"))], undefined, [], "unknown"), false, "a subnet with no range");
});

test("the outbound side lists the groups that accept this one, when its own egress lets it out", () => {
  const app = group("app", { egress: [tcp(5432, named("db")), tcp(443, cidr("0.0.0.0/0"))] });
  const db = group("db", { ingress: [{ ...tcp(5432, named("app")), description: "Queries" }] });
  const cache = group("cache", { ingress: [tcp(6379, named("app"))] });
  const api = group("api", { ingress: [tcp(443, named("app")), tcp(8443, named("app"))] });
  const chain = groupChain(build([app, db, cache, api]).index, app);
  // The cache accepts it too, on a port its own egress does not open.
  assert.deepEqual(chain.to.map((c) => [c.name, c.traffic.join(", ")]), [["api", "TCP 443"], ["db", "TCP 5432"], ["Anywhere", "TCP 443"]]);
  assert.equal(chain.acceptedCount, 2);
  assert.deepEqual(chain.accepted.map((r) => [r.peer, r.traffic, r.description]), [["api", "TCP 443", ""], ["db", "TCP 5432", "Queries"]]);
  // A hovered box lights the outbound rule that reaches it.
  assert.deepEqual(chain.outbound.map((r) => [...r.reaches]), [[id("db")], [id("api")]]);
});

test("an accepting group whose rules are not loaded is listed with the link's traffic", () => {
  const app = group("app");
  const { index } = build([app], {
    links: [{ source: id("far", OTHER), target: id("app"), ingress: "tcp 443, all" }, { source: id("app"), target: id("app"), ingress: "tcp 1" }],
    references: { [id("far", OTHER)]: { state: "found", groupId: "sg-far", name: "far" } },
  });
  const chain = groupChain(index, app);
  assert.deepEqual(chain.to.map((c) => [c.name, c.traffic]), [["far", ["TCP 443", "all traffic"]], ["Anywhere", ["all traffic"]]]);
  assert.equal(chain.accepted.length, 2);
});

test("a group with no rules has an empty chain", () => {
  const bare = group("bare", { ingress: undefined, egress: undefined });
  const chain = groupChain(build([bare]).index, bare);
  assert.deepEqual([chain.from, chain.to, chain.self, chain.inbound, chain.outbound, chain.acceptedCount], [[], [], [], [], [], 0]);
});

// ---- Search ----

test("a full address finds the ranges that hold it, and never anywhere", () => {
  const v4 = rangeMatcher("10.0.1.7");
  assert.deepEqual(["10.0.1.0/24", "10.0.0.0/8", "10.0.2.0/24", "0.0.0.0/0", "2001:db8::/32"].map(v4), [true, true, false, false, false]);
  const v6 = rangeMatcher("2001:db8::1");
  assert.deepEqual(["2001:db8::/32", "2001:db8::1", "2001:db9::/32", "::/0", "10.0.0.0/8"].map(v6), [true, true, false, false, false]);
  assert.equal(rangeMatcher("10.0")("10.0.1.0/24"), true);
  assert.equal(rangeMatcher("0.0.0.0")("0.0.0.0/0"), true, "typed out, anywhere is found");
  // Not an address: compared as text.
  assert.equal(rangeMatcher("1::2::3")("2001:db8::/32"), false);
  assert.equal(rangeMatcher("zz::1")("2001:db8::/32"), false);
});

test("the search reads names, ranges, and the ranges of prefix lists", () => {
  const web = group("web", { ingress: [tcp(443, cidr("0.0.0.0/0")), tcp(22, cidr("10.0.0.0/8"))] });
  const api = group("api", { ingress: [tcp(443, listed("offices"))] });
  const { answer, index } = build([web, api, group("db")], { prefixLists: [list("offices")] });
  const find = (query: string) => answer.groups.filter(searchSecurityGroups(index, query).matches).map(groupName);
  assert.deepEqual(find("  "), ["web", "api", "db"]);
  assert.deepEqual(find(" WE "), ["web"]);
  assert.deepEqual(find("10.1.2.3"), ["web"]);
  assert.deepEqual(find("203.0.113.9"), ["api"]);
  assert.deepEqual(find("nothing"), []);
  const hit = searchSecurityGroups(index, "203.0.113.9");
  assert.deepEqual([...hit.lists], [`${A}::pl-offices`]);
  assert.equal(hit.range!("203.0.113.0/24"), true);
  // Too short to mark ranges inside the boxes.
  assert.equal(searchSecurityGroups(index, "20").range, null);
  assert.equal(searchSecurityGroups(index, "20").lists.size, 0);
});
