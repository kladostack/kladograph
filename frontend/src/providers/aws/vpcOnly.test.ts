import assert from "node:assert/strict";
import { test } from "node:test";

import type { Graph, GraphNode } from "../../types.ts";
import { coreCardWalk } from "./coreCards.ts";
import { accountSubset, buildAccountList, buildAccountSearchList, indexDetail, splitElements, toElements, vpcOnlyAccounts, vpcPortId } from "./graphModel.ts";
import { detailLitWalk, type DetailLink, type DetailNode } from "./litEngine.ts";
import { DetailViewRouteLitRule } from "./litRules.ts";
import { litWalk } from "./litEngine.ts";
import { cardHeadRule } from "./cardRules.ts";
import { routeRule, tierOfRow, TIER_BY_TITLE, VPC_ONLY_TIER_TITLE } from "./litRules.ts";
import { accountBoardRegions, revealedTierWalk, type OverviewLink, type OverviewNode } from "./overviewWalk.ts";

const n = (id: string, label: string, properties: Record<string, unknown> = {}): GraphNode => ({ id, label, properties });
const e = (id: string, type: string, source: string, target: string) => ({ id, type, source, target, properties: {} });

// "solo" has VPCs and no transit gateway; "hub" has one; "ghost" is only the
// far side of a peering (a VPC node with no subnet).
const graph: Graph = {
  nodes: [
    n("solo", "Account", { accountId: "solo", name: "solo-prod" }),
    n("r1", "Region", { name: "r1" }),
    n("r2", "Region", { name: "r2" }),
    n("solo::vpc-a", "Vpc", { accountId: "solo", region: "r1", vpcId: "vpc-a" }),
    n("solo::vpc-b", "Vpc", { accountId: "solo", region: "r2", vpcId: "vpc-b" }),
    n("solo::subnet-a", "Subnet", { accountId: "solo", region: "r1" }),
    n("solo::subnet-b", "Subnet", { accountId: "solo", region: "r2" }),
    n("vgw-1", "VpnGateway", { accountId: "solo", region: "r1" }),
    n("cgw-1", "CustomerGateway", { accountId: "solo", region: "r1" }),
    n("vpn-1", "VpnConnection", { accountId: "solo", region: "r1" }),
    n("hub::tgw-1", "TransitGateway", { accountId: "hub", region: "r1", mode: "standalone", tgwId: "tgw-1" }),
    n("hub::vpc-h", "Vpc", { accountId: "hub", region: "r1" }),
    n("hub::subnet-h", "Subnet", { accountId: "hub", region: "r1" }),
    n("ghost::vpc-g", "Vpc", { accountId: "ghost", region: "r1" }),
  ],
  edges: [
    e("s-a", "HAS_SUBNET", "solo::vpc-a", "solo::subnet-a"),
    e("s-b", "HAS_SUBNET", "solo::vpc-b", "solo::subnet-b"),
    e("s-h", "HAS_SUBNET", "hub::vpc-h", "hub::subnet-h"),
    e("vgw-att", "ATTACHES", "vgw-1", "solo::vpc-a"),
    e("vpn-cgw", "USES", "vpn-1", "cgw-1"),
    e("vpn-vgw", "CONNECTS", "vpn-1", "vgw-1"),
  ],
};

test("only an account with subnets and no transit gateway is VPCs-only", () => {
  const only = vpcOnlyAccounts(graph);
  assert.deepEqual([...only.keys()], ["solo"]);
  assert.deepEqual([...only.get("solo")!.keys()].sort(), ["r1", "r2"]);
});

test("search lists a VPCs-only account by its name", () => {
  const list = buildAccountSearchList(graph);
  assert.deepEqual(list.map((a) => [a.accountId, a.name]), [["hub", "hub"], ["solo", "solo-prod"]]);
});

test("each region gets a port, and the VPN gateway ends on its VPC's region port and on the VPC", () => {
  const elements = toElements(graph);
  const ports = elements.filter((el) => (el.data as { nodeLabel?: string }).nodeLabel === "VpcPort");
  assert.deepEqual(ports.map((el) => el.data.id).sort(), [vpcPortId("solo", "r1"), vpcPortId("solo", "r2")]);
  const links = elements
    .filter((el) => (el.data as { linkKind?: string }).linkKind)
    .map((el) => [el.data.source, el.data.target, (el.data as { linkKind: string }).linkKind]);
  assert.deepEqual(links.sort(), [
    ["cgw-1", "vgw-1", "external"],
    ["vgw-1", "solo::vpc-a", "edge"],
    ["vgw-1", vpcPortId("solo", "r1"), "edge"],
  ]);
});

test("the tier is its own row in the rules, with the shared tier's chrome", () => {
  assert.equal(TIER_BY_TITLE[VPC_ONLY_TIER_TITLE], "VpcOnly");
  assert.equal(tierOfRow("VpcPort"), "VpcOnly");
  assert.deepEqual(cardHeadRule(VPC_ONLY_TIER_TITLE), cardHeadRule("Shared Transit Gateways"));
});

const port1 = vpcPortId("solo", "r1");
const port2 = vpcPortId("solo", "r2");
const nodes: OverviewNode[] = [
  { id: "cgw-1", label: "CustomerGateway", accountId: "solo", region: "r1", card: "c-cgw" },
  { id: "vgw-1", label: "VpnGateway", accountId: "solo", region: "r1", card: "c-vgw" },
  { id: port1, label: "VpcPort", accountId: "solo", region: "r1", card: "c-solo" },
  { id: port2, label: "VpcPort", accountId: "solo", region: "r2", card: "c-solo" },
  { id: "master", label: "TransitGateway", tgwMode: "standalone", accountId: "hub", region: "r1", card: "c-hub" },
  { id: "lb-1", label: "LoadBalancer", accountId: "solo", region: "r1", leftReserve: true },
  { id: "lb-2", label: "LoadBalancer", accountId: "solo", region: "r2", leftReserve: true },
  { id: "cf-1", label: "CloudFront", accountId: "solo", leftReserve: true },
];
const links: OverviewLink[] = [
  { source: "cgw-1", target: "vgw-1", kind: "external" },
  { source: "vgw-1", target: port1, kind: "edge" },
];
const sorted = (ids: Iterable<string>) => [...ids].sort();

test("a region card lights its VPN path and that region's ingress, never a master", () => {
  const scope = { accountId: "solo", regions: new Set(["r1"]) };
  const lit = litWalk([port1], routeRule("region", "VpcOnly", "click"), nodes, links, scope);
  assert.deepEqual(sorted(lit.ids), sorted(["cf-1", "cgw-1", "lb-1", port1, "vgw-1"]));
  const other = litWalk([port2], routeRule("region", "VpcOnly", "hover"), nodes, links, { accountId: "solo", regions: new Set(["r2"]) });
  assert.deepEqual(sorted(other.ids), sorted(["cf-1", "lb-2", port2]));
});

test("an ingress object revealed by the card steps down to its region port", () => {
  const scope = { accountId: "solo", regions: new Set(["r1"]) };
  const lit = litWalk(["lb-1"], routeRule("object", "LoadBalancer", "hover"), nodes, links, scope, { revealedTier: "shared" });
  assert.ok(lit.ids.has(port1));
  assert.ok(!lit.ids.has(port2));
});

test("the ports are the account's board regions and reveal like a shared card", () => {
  assert.deepEqual(sorted(accountBoardRegions(nodes, "solo")), ["r1", "r2"]);
  const walk = revealedTierWalk(nodes, links, "solo", new Set(["r1"]), "shared");
  assert.ok(walk.has(port1) && walk.has("vgw-1") && walk.has("lb-1"));
});

test("opening a VPN gateway card does not open the VPCs-only card", () => {
  const { open } = coreCardWalk("c-vgw", nodes, links);
  assert.ok(open.has("c-cgw"));
  assert.ok(!open.has("c-solo"));
});

test("the account view of a VPCs-only account loads every VPC of the account and no route table", () => {
  const { overview, detail } = splitElements(toElements(graph));
  const onCanvas = new Set(overview.map((el) => String(el.data.id)));
  const ids = accountSubset(indexDetail(detail), onCanvas, "solo").map((el) => String(el.data.id));
  assert.ok(ids.includes("solo::vpc-a") && ids.includes("solo::vpc-b"));
  assert.ok(!ids.includes("hub::vpc-h"));
  // The VGW's link to its VPC comes in with the VPC.
  assert.ok(ids.some((id) => id.startsWith("boardlink::edge::vgw-1::solo::vpc-a")));
});

test("in the account view a subnet lights its VPN path and a VPC its VGW", () => {
  const nodes: DetailNode[] = [
    { id: "cgw", tier: "CustomerGateway" },
    { id: "vgw", tier: "VpnGateway" },
    { id: "vpc", tier: "Vpc" },
    { id: "sub", tier: "Subnet" },
    { id: "igw", tier: "InternetGateway" },
  ];
  const links: DetailLink[] = [
    { a: "cgw", b: "vgw" },
    { a: "vgw", b: "vpc" },
    { a: "sub", b: "vgw" },
    { a: "sub", b: "igw" },
  ];
  const sub = detailLitWalk("sub", DetailViewRouteLitRule.leaf.click!, nodes, links);
  assert.ok(sub.ids.has("vgw") && sub.ids.has("cgw") && sub.ids.has("igw"));
  const vpc = detailLitWalk("vpc", DetailViewRouteLitRule.vpcOpen.click!, nodes, links, ["sub"]);
  assert.ok(vpc.ids.has("vgw") && vpc.ids.has("cgw"));
});

test("the custom filter narrows a VPCs-only account, never a master", () => {
  const list = buildAccountList(graph);
  assert.equal(list.find((a) => a.id === "solo")?.shared, true);
  assert.equal(list.find((a) => a.id === "solo")?.name, "solo-prod");
  assert.equal(list.find((a) => a.id === "hub"), undefined);
});
