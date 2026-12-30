import assert from "node:assert/strict";
import { test } from "node:test";

import { dxLinkKey, NETWORKS_ID } from "./directConnect.ts";
import { detailLitWalk, pairKey, type DetailLink, type DetailNode } from "./litEngine.ts";
import { litWalk } from "./litEngine.ts";
import {
  CLICK_ONLY,
  GlobalViewProtectedRouteRule,
  NO_LIT,
  cardSwitch,
  colorSwitch,
  protectSwitch,
  revealRule,
  routeRule,
  DetailViewRouteLitRule,
  detailLitState,
  type RouteLit,
} from "./litRules.ts";
import { sharedTgwWalk, type OverviewLink, type OverviewNode } from "./overviewWalk.ts";

const nodes: OverviewNode[] = [
  { id: "cgw", label: "CustomerGateway", accountId: "owner", region: "r1" },
  { id: "vgw", label: "VpnGateway", accountId: "owner", region: "r1" },
  { id: "master", label: "TransitGateway", tgwMode: "standalone", accountId: "owner", region: "r1" },
  { id: "shared-a", label: "TransitGateway", tgwMode: "shared", accountId: "a", region: "r1" },
  { id: "shared-b", label: "TransitGateway", tgwMode: "shared", accountId: "b", region: "r1" },
  { id: "lb-owner", label: "LoadBalancer", accountId: "owner", region: "r1", leftReserve: true },
  { id: "lb-a", label: "LoadBalancer", accountId: "a", region: "r1", leftReserve: true },
  { id: "cf-a", label: "CloudFront", accountId: "a", leftReserve: true },
];
const links: OverviewLink[] = [
  { source: "cgw", target: "vgw", kind: "external" },
  { source: "vgw", target: "master", kind: "edge" },
  { source: "shared-a", target: "master", kind: "own" },
  { source: "shared-b", target: "master", kind: "own" },
];
const scopeOf = (accountId: string, ...regions: string[]) => ({ accountId, regions: new Set(regions) });
const sorted = (ids: Set<string>) => [...ids].sort();

test("the shared object rule is the shared transit gateway walk", () => {
  const rule = routeRule("object", "SharedTGW", "hover");
  const lit = litWalk(["shared-a"], rule, nodes, links, scopeOf("a", "r1"));
  assert.deepEqual(sorted(lit.ids), sorted(sharedTgwWalk("shared-a", nodes, links)));
  assert.deepEqual(sorted(lit.ids), ["cf-a", "cgw", "lb-a", "master", "shared-a", "vgw"]);
  assert.deepEqual([...(lit.sources ?? [])], ["shared-a"]);
});

test("flipping one value changes the walk", () => {
  const rule = routeRule("object", "MasterTGW", "click");
  const both = litWalk(["master"], rule, nodes, links, scopeOf("owner", "r1"));
  assert.ok(both.ids.has("shared-a") && both.ids.has("cgw") && both.ids.has("lb-owner"));
  const upOnly: RouteLit = { ...rule, toDownstreams: false, throughPath: false };
  const up = litWalk(["master"], upOnly, nodes, links, scopeOf("owner", "r1"));
  assert.ok(!up.ids.has("shared-a") && up.ids.has("cgw") && up.ids.has("lb-owner"));
});

test("membership is taken from the starts only", () => {
  // A VPN gateway's path reaches the master, but not the master's own ingress table.
  const lit = litWalk(["vgw"], routeRule("object", "VpnGateway", "hover"), nodes, links, scopeOf("owner", "r1"));
  assert.ok(lit.ids.has("master") && lit.ids.has("shared-b"));
  assert.ok(!lit.ids.has("lb-owner"));
});

test("exclude keeps the starts and drops the rest of that tier", () => {
  const rule: RouteLit = { ...NO_LIT, self: true, toDownstreams: true, thenUpstreams: true, exclude: ["LoadBalancer", "CloudFront"] };
  const lit = litWalk(["lb-a"], rule, nodes, links, scopeOf("a", "r1"), { revealedTier: "shared" });
  assert.deepEqual(sorted(lit.ids), ["cgw", "lb-a", "master", "shared-a", "vgw"]);
});

test("an ingress object steps only into the tier that revealed the table", () => {
  const rule = routeRule("object", "LoadBalancer", "hover");
  const viaShared = litWalk(["lb-a"], rule, nodes, links, scopeOf("a", "r1"), { revealedTier: "shared" });
  assert.deepEqual(sorted(viaShared.ids), ["lb-a", "shared-a"]);
  const viaMaster = litWalk(["lb-a"], rule, nodes, links, scopeOf("a", "r1"), { revealedTier: "master" });
  assert.deepEqual(sorted(viaMaster.ids), ["lb-a"]);
});

test("an ingress object lights only its direct downstream, not the path beyond", () => {
  const lit = litWalk(["lb-a"], routeRule("object", "LoadBalancer", "click"), nodes, links, scopeOf("a", "r1"), {
    revealedTier: "shared",
  });
  assert.ok(lit.ids.has("shared-a"));
  assert.ok(!lit.ids.has("master") && !lit.ids.has("vgw"));
});

test("an ingress region card lights its route, not its objects", () => {
  for (const tier of ["LoadBalancer", "ApiGateway", "WafRegional", "CloudFront", "WafGlobal"] as const) {
    const rule = routeRule("region", tier, "click");
    assert.equal(rule.fromCard, true, tier);
    assert.equal(rule.self, false, tier);
  }
  const lit = litWalk(["lb-a"], routeRule("region", "LoadBalancer", "hover"), nodes, links, scopeOf("a", "r1"), {
    revealedTier: "shared",
  });
  assert.deepEqual(sorted(lit.ids), ["shared-a"]);
});

test("a core region card still lights its objects' paths", () => {
  const rule = routeRule("region", "MasterTGW", "hover");
  assert.equal(rule.fromCard, false);
  assert.equal(rule.self, true);
});

test("the current switches: ingress regions light on hover and click", () => {
  assert.equal(cardSwitch("region", "LoadBalancer").hover, true);
  assert.equal(cardSwitch("region", "LoadBalancer").click, true);
  assert.equal(cardSwitch("region", "WafRegional").click, true);
  assert.equal(cardSwitch("region", "CloudFront").click, true);
  assert.equal(cardSwitch("account", "MasterTGW", "collapsed").click, false);
  assert.equal(cardSwitch("object", "Shield").clickOutside, true);
});

test("an open master body lights its peerings and no object", () => {
  const lit = litWalk(["master"], routeRule("account", "MasterTGW", "hover", "open"), nodes, links, scopeOf("owner", "r1"));
  assert.equal(lit.ids.size, 0);
  assert.deepEqual([...(lit.sources ?? [])], ["master"]);
});

test("the click-only preset lights on a click and not on a hover", () => {
  assert.deepEqual(CLICK_ONLY, { hover: false, click: true, clickOutside: true });
});

test("the current reveal rules: transit gateways reveal, core rows clear, ingress keeps", () => {
  assert.equal(revealRule("object", "MasterTGW", "click"), "master");
  assert.equal(revealRule("object", "SharedTGW", "hover"), "shared");
  assert.equal(revealRule("object", "VpnGateway", "click"), "clear");
  assert.equal(revealRule("object", "LoadBalancer", "hover"), "keep");
  assert.equal(revealRule("region", "CloudFront", "click"), "wholeAccount");
  assert.equal(revealRule("region", "CustomerGateway", "hover"), "clear");
  assert.equal(revealRule("region", "CustomerGateway", "click"), "keep");
  assert.equal(revealRule("account", "MasterTGW", "hover", "collapsed"), "master");
  assert.equal(revealRule("account", "MasterTGW", "hover", "open"), "clear");
  assert.equal(revealRule("account", "MasterTGW", "click", "open"), "keep");
});

test("every card takes its colour on hover and click today", () => {
  assert.deepEqual(colorSwitch("account", "SharedTGW", "collapsed"), { hover: true, click: true });
  assert.deepEqual(colorSwitch("region", "WafRegional"), { hover: true, click: true });
});

test("protected routes light from protectors and protected objects only, at object level", () => {
  for (const tier of ["WafRegional", "WafGlobal", "Shield", "LoadBalancer", "ApiGateway", "CloudFront"] as const) {
    assert.equal(protectSwitch("object", tier, "hover"), true, tier);
    assert.equal(protectSwitch("object", tier, "click"), true, tier);
    assert.equal(protectSwitch("region", tier, "hover"), false, tier);
    assert.equal(protectSwitch("account", tier, "click", "open"), false, tier);
  }
  assert.equal(protectSwitch("object", "MasterTGW", "hover"), false);
  assert.equal(GlobalViewProtectedRouteRule.hoverOverSelection, true);
});

test("the walk leaves protected-route sources to the caller", () => {
  const lit = litWalk(["lb-a"], routeRule("object", "LoadBalancer", "hover"), nodes, links);
  assert.equal(lit.protectSources, null);
});

// Account view: one CGW -> VGW -> master TGW -> shared copy -> table -> two
// VPCs, a subnet with a NAT and an internet gateway, a second CGW on a second
// VGW, and a peer VPC.
const dNodes: DetailNode[] = [
  { id: "cgw", tier: "CustomerGateway" },
  { id: "cgw2", tier: "CustomerGateway" },
  { id: "vgw", tier: "VpnGateway" },
  { id: "vgw2", tier: "VpnGateway" },
  { id: "master", tier: "MasterTGW" },
  { id: "tgw", tier: "SharedTGW" },
  { id: "rt", tier: "TgwRouteTable" },
  { id: "vpcA", tier: "Vpc" },
  { id: "vpcB", tier: "Vpc" },
  { id: "peer", tier: "Vpc" },
  { id: "sub", tier: "Subnet" },
  { id: "nat", tier: "NatGateway" },
  { id: "igw", tier: "InternetGateway" },
];
const dLinks: DetailLink[] = [
  { a: "cgw", b: "vgw" },
  { a: "cgw2", b: "vgw2" },
  { a: "vgw", b: "master" },
  { a: "vgw2", b: "master" },
  { a: "tgw", b: "master" },
  { a: "tgw", b: "rt" },
  { a: "vpcA", b: "rt" },
  { a: "rt", b: "vpcB" },
  { a: "vpcA", b: "peer" },
  { a: "sub", b: "rt" },
  { a: "sub", b: "nat" },
  { a: "nat", b: "igw" },
];

test("account view: a collapsed VPC's hover lights its whole path up to the customer gateways and its peer", () => {
  const lit = detailLitWalk("vpcA", DetailViewRouteLitRule.vpcCollapsed.hover!, dNodes, dLinks);
  for (const id of ["rt", "tgw", "master", "vgw", "vgw2", "cgw", "cgw2", "peer"]) assert.ok(lit.ids.has(id), id);
  // Up only: the table's other VPC is not on this VPC's path.
  assert.ok(!lit.ids.has("vpcB"));
  assert.ok(lit.pairs.has(pairKey("rt", "tgw")));
  assert.ok(lit.pairs.has(pairKey("cgw", "vgw")));
  assert.ok(!lit.pairs.has(pairKey("rt", "vpcB")));
});

test("account view: an open VPC lights only its upstream, not its subnets or peers", () => {
  for (const event of ["hover", "click"] as const) {
    const lit = detailLitWalk("vpcA", DetailViewRouteLitRule.vpcOpen[event]!, dNodes, dLinks, ["sub"]);
    for (const id of ["rt", "tgw", "master", "vgw", "cgw"]) assert.ok(lit.ids.has(id), id);
    for (const id of ["sub", "nat", "igw"]) assert.ok(!lit.ids.has(id), id);
    // Its peers, one hop, marked as peers (drawn lighter).
    assert.ok(lit.ids.has("peer") && lit.pairs.has(pairKey("vpcA", "peer")));
    assert.deepEqual([...lit.peers], ["peer"]);
  }
});

test("account view: a click on a collapsed TGW lights its path, a collapsed VPC only its ingress", () => {
  const tgw = detailLitWalk("master", DetailViewRouteLitRule.tgwCollapsed.click!, dNodes, dLinks);
  for (const id of ["vgw", "vgw2", "cgw", "cgw2", "tgw"]) assert.ok(tgw.ids.has(id), id);
  // A collapsed VPC's click lights only its own regional ingress objects.
  const nodes = [...dNodes, { id: "lb", tier: "IngressLoadBalancer" as const }, { id: "lb-other", tier: "IngressLoadBalancer" as const }];
  const links = [...dLinks, { a: "vpcA", b: "lb" }, { a: "vpcB", b: "lb-other" }];
  const lit = detailLitWalk("vpcA", DetailViewRouteLitRule.vpcCollapsed.click!, nodes, links);
  assert.deepEqual([...lit.ids].sort(), ["lb", "peer", "vpcA"]);
  // An open VPC: its upstream and its regional ingress objects.
  const open = detailLitWalk("vpcA", DetailViewRouteLitRule.vpcOpen.click!, nodes, links, ["sub"]);
  for (const id of ["rt", "tgw", "lb"]) assert.ok(open.ids.has(id), id);
  assert.ok(!open.ids.has("lb-other") && !open.ids.has("sub"));
  assert.ok(DetailViewRouteLitRule.tgwOpen.click);
  assert.equal(detailLitState("Vpc", false, true), "vpcOpen");
  assert.equal(detailLitState("TransitGateway", false, false), "leaf");
  assert.equal(detailLitState("TransitGateway", true, false), "tgwCollapsed");
});

test("account view: a subnet lights the tables, the TGW and the internet path", () => {
  const lit = detailLitWalk("sub", DetailViewRouteLitRule.leaf.hover!, dNodes, dLinks);
  for (const id of ["rt", "tgw", "master", "vgw", "cgw", "nat", "igw"]) assert.ok(lit.ids.has(id), id);
  assert.ok(!lit.ids.has("vpcA") && !lit.ids.has("vpcB"));
});

test("account view: a gateway goes down without climbing back to another gateway", () => {
  const lit = detailLitWalk("vgw", DetailViewRouteLitRule.leaf.click!, dNodes, dLinks);
  for (const id of ["cgw", "master", "tgw", "rt", "vpcA", "vpcB"]) assert.ok(lit.ids.has(id), id);
  assert.ok(!lit.ids.has("vgw2") && !lit.ids.has("cgw2"));
  // A table does not walk down into subnets.
  assert.ok(!lit.ids.has("sub"));
});

test("account view: a VPC lights its ingress objects, then their protectors; orphans stay unlit", () => {
  const nodes: DetailNode[] = [
    ...dNodes,
    { id: "lb", tier: "IngressLoadBalancer" },
    { id: "waf", tier: "IngressWafRegional" },
    { id: "shield", tier: "IngressShield" },
    { id: "cf", tier: "IngressCloudFront" },
    { id: "wafG", tier: "IngressWafGlobal" },
  ];
  // wafG protects nothing on the page: no link.
  const links: DetailLink[] = [
    ...dLinks,
    { a: "vpcA", b: "lb" },
    { a: "vpcA", b: "cf" },
    { a: "vpcB", b: "cf" },
    { a: "sub", b: "cf" },
    { a: "waf", b: "lb" },
    { a: "shield", b: "lb" },
  ];
  const vpc = detailLitWalk("vpcA", DetailViewRouteLitRule.vpcCollapsed.click!, nodes, links);
  assert.deepEqual([...vpc.ids].sort(), ["cf", "lb", "peer", "shield", "vpcA", "waf"]);
  assert.ok(vpc.pairs.has(pairKey("lb", "waf")) && vpc.pairs.has(pairKey("lb", "shield")));
  const sub = detailLitWalk("sub", DetailViewRouteLitRule.leaf.hover!, nodes, links);
  assert.ok(sub.ids.has("cf") && !sub.ids.has("lb") && !sub.ids.has("wafG"));
  // A transit gateway has no link into the column: it lights none of it.
  const tgw = detailLitWalk("master", DetailViewRouteLitRule.tgwOpen.hover!, nodes, links);
  for (const id of ["lb", "cf", "waf", "shield", "wafG"]) assert.ok(!tgw.ids.has(id), id);
  // A VPC's upstream walk reaches the TGW but never pulls in its ingress.
  const vpcB = detailLitWalk("vpcB", DetailViewRouteLitRule.vpcCollapsed.hover!, nodes, links);
  assert.ok(vpcB.ids.has("master") && vpcB.ids.has("cf") && !vpcB.ids.has("lb"));
  // An ingress object's hover never walks into the transit gateway tree.
  const lb = detailLitWalk("lb", DetailViewRouteLitRule.leaf.hover!, nodes, links);
  assert.ok(lb.ids.has("vpcA") && lb.ids.has("waf") && lb.ids.has("shield"));
  assert.ok(!lb.ids.has("master") && !lb.ids.has("rt"));
});

test("account view: a transit gateway lights its peer, one hop", () => {
  const nodes: DetailNode[] = [...dNodes, { id: "peerTgw", tier: "MasterTGW" }, { id: "peerPeer", tier: "MasterTGW" }];
  const links: DetailLink[] = [...dLinks, { a: "master", b: "peerTgw" }, { a: "peerTgw", b: "peerPeer" }];
  const lit = detailLitWalk("master", DetailViewRouteLitRule.tgwCollapsed.hover!, nodes, links);
  assert.ok(lit.ids.has("peerTgw") && !lit.ids.has("peerPeer"));
  assert.ok(lit.pairs.has(pairKey("master", "peerTgw")));
});

test("account view: another account's peer VPC lights only its peerings", () => {
  const nodes = [...dNodes, { id: "xpeer", tier: "PeerVpc" as const }, { id: "lb", tier: "IngressLoadBalancer" as const }];
  const links = [...dLinks, { a: "vpcA", b: "xpeer" }, { a: "sub", b: "xpeer" }, { a: "xpeer", b: "lb" }];
  assert.equal(detailLitState("Vpc", false, false, true), "peerVpc");
  for (const event of ["hover", "click"] as const) {
    const lit = detailLitWalk("xpeer", DetailViewRouteLitRule.peerVpc[event]!, nodes, links);
    assert.deepEqual([...lit.ids].sort(), ["sub", "vpcA", "xpeer"]);
    assert.deepEqual([...lit.pairs].sort(), [pairKey("sub", "xpeer"), pairKey("vpcA", "xpeer")].sort());
    assert.deepEqual([...lit.peers], ["vpcA"]);
  }
  // An own VPC reaches it as a peer.
  const own = detailLitWalk("vpcA", DetailViewRouteLitRule.vpcCollapsed.click!, nodes, links);
  assert.ok(own.ids.has("xpeer") && own.peers.has("xpeer"));
});

const dxLinks = [
  { source: NETWORKS_ID, target: "dx1" },
  { source: NETWORKS_ID, target: "dx2" },
  { source: "dx1", target: "gw" },
  { source: "gw", target: "master" },
  { source: "dx2", target: "master", carries: ["cgw"] },
];
const dxNodes: DetailNode[] = [
  ...dNodes,
  { id: "dx1", tier: "DirectConnect" },
  { id: "dx2", tier: "DirectConnect" },
  { id: "gw", tier: "DirectConnectGateway" },
  { id: NETWORKS_ID, tier: "CustomerNetworks" },
];
const dxLit = (id: string) => detailLitWalk(id, DetailViewRouteLitRule.leaf.hover!, dxNodes, dLinks, [], undefined, dxLinks);

test("Direct Connect: a DX lights its own path, not the other DX behind the same networks", () => {
  const lit = dxLit("dx1");
  for (const id of ["gw", "master", "tgw", NETWORKS_ID]) assert.ok(lit.ids.has(id), id);
  assert.ok(!lit.ids.has("dx2") && !lit.ids.has("cgw"));
  assert.ok(lit.pairs.has(dxLinkKey({ source: "gw", target: "master" })));
});

test("Direct Connect: a customer gateway lights the circuit its VPN runs over, and the reverse", () => {
  const cgw = dxLit("cgw");
  assert.ok(cgw.ids.has("dx2") && cgw.ids.has(NETWORKS_ID) && !cgw.ids.has("dx1"));
  const dx = dxLit("dx2");
  assert.ok(dx.ids.has("cgw") && dx.pairs.has(pairKey("cgw", "master")));
});

test("Direct Connect: Customer Networks lights every path, and a subnet goes in by its transit gateway", () => {
  const all = dxLit(NETWORKS_ID);
  for (const l of dxLinks) assert.ok(all.pairs.has(dxLinkKey(l)), l.target);
  assert.ok(dxLit("vpcA").ids.has("gw"));
});

test("Direct Connect: a path that lights a VPN gateway follows that gateway's circuits too", () => {
  const nodes: DetailNode[] = [...dxNodes, { id: "vgwDx", tier: "VpnGateway" }, { id: "dx3", tier: "DirectConnect" }];
  const links = [...dLinks, { a: "vgwDx", b: "master" }];
  const circuits = [...dxLinks, { source: NETWORKS_ID, target: "dx3" }, { source: "dx3", target: "vgwDx" }];
  const lit = (id: string) => detailLitWalk(id, DetailViewRouteLitRule.leaf.hover!, nodes, links, [], undefined, circuits);
  for (const id of ["vpcA", "sub", "master"]) for (const dx of ["dx1", "dx3"]) assert.ok(lit(id).ids.has(dx), `${id} ${dx}`);
  // The gateway itself keeps to its own.
  assert.ok(lit("vgwDx").ids.has("dx3") && !lit("vgwDx").ids.has("dx1"));
});
