import assert from "node:assert/strict";
import { test } from "node:test";

import { detailIngressGroups, detailIngressId, ingressLinkAllowed, shieldIngressId, type DetailIngressRow } from "./detailIngress.ts";
import { ingressMapAccountGroups, ingressMapGroups, mapVpcLabel, MAP_VPC_NAME_MAX } from "./ingressMap.ts";

const A = "111111111111";
const row = (r: Partial<DetailIngressRow> & { id: string; label: string }): DetailIngressRow => ({
  accountId: A,
  region: "eu-west-1",
  name: r.id,
  ...r,
});

const rows: DetailIngressRow[] = [
  row({ id: "lb1", label: "LoadBalancer", lbVpc: "vpcA", lbSubnets: ["subA1"] }),
  row({ id: "lb2", label: "LoadBalancer", lbVpc: "vpcA", lbSubnets: ["subA2"] }),
  row({ id: "lbB", label: "LoadBalancer", lbVpc: "vpcB", lbSubnets: ["subB1"] }),
  row({ id: "apiPriv", label: "ApiGateway", endpointType: "PRIVATE", apiVpcs: ["vpcA"] }),
  row({ id: "apiReg", label: "ApiGateway", endpointType: "REGIONAL" }),
  row({ id: "wafR", label: "WafWebAcl", protectedIds: ["lb1", "apiReg", "lbB"] }),
  row({ id: "cf", label: "CloudFront", region: "" }),
  row({ id: "wafG", label: "WafWebAcl", region: "", protectedIds: ["cf"] }),
  row({ id: "shLb", label: "ShieldTier", region: "", shieldTier: "LoadBalancer", protectedIds: ["lb2", "lbB"] }),
];

const column = detailIngressGroups(rows, A, { tgwOpen: true, focusVpc: { id: "vpcA", region: "eu-west-1" } });
const clicked = (id: string) => column.find((g) => g.id === id)!;
const ids = (id: string) => ingressMapGroups(clicked(id), column, rows).map((g) => g.id);

test("a load balancer click: the VPC's load balancers, their web ACL and Shield", () => {
  assert.deepEqual(ids(detailIngressId("LoadBalancer")), ["lb1", "lb2", "shLb", "wafR"]);
});

test("a regional WAF click: its web ACL and what it protects within the column's scope", () => {
  // lbB is another VPC's: not on this map.
  assert.deepEqual(ids(detailIngressId("WafRegional")), ["lb1", "apiReg", "wafR"]);
});

test("a Shield click: the Shield and the protected load balancers of the VPC", () => {
  const groups = ingressMapGroups(clicked(shieldIngressId("LoadBalancer")), column, rows);
  assert.deepEqual(groups.map((g) => g.id), ["lb2", "shLb"]);
  const shield = groups.find((g) => g.id === "shLb")!;
  assert.deepEqual(shield.protects, ["lb2"]);
  assert.equal(shield.container, "regional");
});

test("CloudFront and the global WAF bring each other, in the global container", () => {
  assert.deepEqual(ids(detailIngressId("CloudFront")), ["cf", "wafG"]);
  assert.deepEqual(ids(detailIngressId("WafGlobal")), ["cf", "wafG"]);
  const groups = ingressMapGroups(clicked(detailIngressId("CloudFront")), column, rows);
  assert.ok(groups.every((g) => g.container === "global"));
});

test("one resource per object: a subnet lights only its own load balancer, the VPC every one", () => {
  const groups = ingressMapGroups(clicked(detailIngressId("LoadBalancer")), column, rows);
  const lb1 = groups.find((g) => g.id === "lb1")!;
  const lb2 = groups.find((g) => g.id === "lb2")!;
  const sub = { kind: "Subnet" as const, id: "subA1", vpc: "vpcA", region: "eu-west-1" };
  assert.ok(ingressLinkAllowed(sub, lb1));
  assert.ok(!ingressLinkAllowed(sub, lb2));
  const vpc = { kind: "Vpc" as const, id: "vpcA", region: "eu-west-1" };
  assert.ok(ingressLinkAllowed(vpc, lb1) && ingressLinkAllowed(vpc, lb2));
  // A private API by its VPC, a public one by the region (the global rule).
  const apis = ingressMapGroups(clicked(detailIngressId("ApiGateway")), column, rows);
  const other = { kind: "Vpc" as const, id: "vpcB", region: "eu-west-1" };
  assert.ok(!ingressLinkAllowed(other, apis.find((g) => g.id === "apiPriv")!));
  assert.ok(ingressLinkAllowed(other, apis.find((g) => g.id === "apiReg")!));
  // The web ACL protects only what is on the map.
  assert.deepEqual(apis.find((g) => g.id === "wafR")!.protects, ["apiReg"]);
});

// ---- VPC view layout ----------------------------------------------------

import cytoscape from "cytoscape";
import { BoardScene } from "./boardScene.ts";
import { ingressMapLit, ingressMapStartOf } from "./ingressMapLit.ts";
import { beltOrder } from "./vpcBelt.ts";
import {
  MAP_OFF_CLASS,
  flowIngress,
  ingressFlowOrder,
  ingressMapGroupsFor,
  ingressMapResourceElements,
  layoutIngressMap,
  setMapOpenVpc,
} from "./ingressMap.ts";

const R = "eu-west-1";
const vpcEl = (id: string, cls = "") => ({
  data: { id, parent: "reg", nodeLabel: "Vpc", displayLabel: id, collapsed: true, node: { properties: { region: R } } },
  classes: `Vpc acct-leaf ${cls}`,
});
const mapRows: DetailIngressRow[] = [
  row({ id: "lb1", label: "LoadBalancer", lbVpc: "vB", lbSubnets: ["sB1"] }),
  row({ id: "lb2", label: "LoadBalancer", lbVpc: "vB", lbSubnets: [] }),
  row({ id: "lbA", label: "LoadBalancer", lbVpc: "vA", lbSubnets: ["sA1"] }),
  row({ id: "wafR", label: "WafWebAcl", protectedIds: ["lb1"] }),
];
// The Account view adds a distribution and another account's balancer.
const acctRows: DetailIngressRow[] = [
  ...mapRows,
  row({ id: "cf", label: "CloudFront", region: "" }),
  row({ id: "lbX", label: "LoadBalancer", accountId: "222222222222", lbVpc: "vA" }),
];
const src = { kind: "LoadBalancer", label: "LoadBalancer", accountId: A, rows: mapRows };

function mapGraph(open: string, view: "vpc" | "account" = "vpc") {
  const cy = cytoscape({
    headless: true,
    elements: [
      { data: { id: "reg", nodeLabel: "Region", displayLabel: R }, classes: "Region" },
      vpcEl("vA"),
      vpcEl("vB"),
      vpcEl("vC", MAP_OFF_CLASS),
      { data: { id: "azA", parent: "vA", nodeLabel: "AvailabilityZone", displayLabel: "a" }, classes: "AvailabilityZone" },
      { data: { id: "sA1", parent: "azA", nodeLabel: "Subnet", displayLabel: "sA1" }, classes: "Subnet acct-leaf" },
      { data: { id: "azB", parent: "vB", nodeLabel: "AvailabilityZone", displayLabel: "b" }, classes: "AvailabilityZone" },
      { data: { id: "sB1", parent: "azB", nodeLabel: "Subnet", displayLabel: "sB1" }, classes: "Subnet acct-leaf" },
      { data: { id: "sB2", parent: "azB", nodeLabel: "Subnet", displayLabel: "sB2" }, classes: "Subnet acct-leaf" },
      { data: { id: "peer", source: "vA", target: "vB" }, classes: "VPC_PEERS_WITH" },
    ],
  });
  setMapOpenVpc(cy, open);
  const groups = view === "account" ? ingressMapAccountGroups(acctRows, A) : ingressMapGroupsFor(src, open, R);
  cy.add(ingressMapResourceElements(groups, {}));
  const scene = new BoardScene();
  const map = layoutIngressMap(cy, scene, ["vA", "vB", "vC"], 2000, view);
  return { cy, scene, map };
}

test("the resources are re-picked for the VPC that is open", () => {
  assert.deepEqual(ingressMapGroupsFor(src, "vB", R).map((g) => g.id), ["lb1", "lb2", "wafR"]);
  assert.deepEqual(ingressMapGroupsFor(src, "vA", R).map((g) => g.id), ["lbA"]);
  assert.deepEqual(ingressMapGroupsFor({ ...src, kind: "CloudFront", label: "CloudFront" }, "vA", R), []);
});

test("the open VPC sits on the backbone and the row keeps its order", () => {
  const { cy, scene } = mapGraph("vB");
  const slot = scene.nodes(".vpc-slot");
  assert.equal(slot.length, 1);
  assert.equal(slot[0].data("vpcId"), "vB");
  assert.ok(Math.abs(slot[0].x) < 0.5);
  // Headless Cytoscape ignores `display`: a collapsed VPC is read by its leaves.
  const xOf = (g: typeof cy, id: string) => {
    const n = g.getElementById(id);
    const leaves = n.descendants().filter((d) => d.children().empty());
    return leaves.empty() ? n.position("x") : leaves.reduce((s, d) => s + d.position("x"), 0) / leaves.length;
  };
  assert.ok(xOf(cy, "vA") < 0);
  assert.ok(xOf(cy, "vC") > 0);
  // The backbone: one vertical at x = 0 ending on the slot's icon top.
  const iconTop = slot[0].y - slot[0].h / 2;
  const bone = scene.nodes(".chip-trace").filter((i) => Math.abs(i.x) < 0.5 && i.h > i.w && Math.abs(i.y + i.h / 2 - iconTop) < 0.5);
  assert.equal(bone.length, 1);
  // Opening another VPC moves it to the middle; the order stays.
  const other = mapGraph("vA");
  assert.equal(other.scene.nodes(".vpc-slot")[0].data("vpcId"), "vA");
  assert.ok(xOf(other.cy, "vB") > 0);
  assert.ok(xOf(other.cy, "vC") > xOf(other.cy, "vB"));
});

test("route lits: VPC, interface subnet, protection, peering", () => {
  const { map } = mapGraph("vB");
  const has = (rel: string, a: string, b: string) => map.links.some((l) => l.rel === rel && l.a === a && l.b === b);
  assert.ok(has("vpc", "vB", "lb1") && has("vpc", "vB", "lb2"));
  assert.ok(has("subnet", "sB1", "lb1"));
  assert.ok(!map.links.some((l) => l.rel === "subnet" && l.b === "lb2"));
  assert.ok(has("protect", "wafR", "lb1"));
  assert.ok(has("peer", "vA", "vB"));
  assert.deepEqual([...map.collapsed].sort(), ["vA", "vC"]);
  assert.equal(map.vpcOf.get("sB1"), "vB");
});

test("the flow runs left to right, kind then name, and wraps a kind onto the next row", () => {
  const { cy } = mapGraph("vB");
  const res = ingressFlowOrder(cy.nodes(".acct-ingress").toArray() as never);
  assert.deepEqual(res.map((n) => n.id()), ["wafR", "lb1", "lb2"]);
  const wide = flowIngress(res, 0, 2000);
  assert.equal(wide.length, 1);
  assert.deepEqual(wide[0].kinds.map((k) => k.key), ["WafRegional", "LoadBalancer"]);
  const narrow = flowIngress(res, 0, 260);
  assert.equal(narrow.length, 3);
  // The load balancer kind continues in a new box on the next row.
  assert.deepEqual(narrow.map((r) => r.kinds.map((k) => k.key)), [["WafRegional"], ["LoadBalancer"], ["LoadBalancer"]]);
  for (const r of narrow) for (let i = 1; i < r.objects.length; i++) assert.ok(r.objects[i].x > r.objects[i - 1].x);
});

test("a VPC label on the map is capped: one name length, two lines", () => {
  const long = "a-very-long-vpc-name-that-breaks-the-row";
  const out = mapVpcLabel(`${long}\n10.0.0.0/16\n10.1.0.0/16\n10.2.0.0/16`).split("\n");
  assert.equal(out.length, 2);
  assert.equal(out[0].length, MAP_VPC_NAME_MAX);
  assert.ok(out[0].endsWith("…"));
  assert.equal(out[1], "10.0.0.0/16 +2");
  assert.equal(mapVpcLabel("short\n10.0.0.0/16"), "short\n10.0.0.0/16");
});

test("the Account view: every ingress object of the account, in map order", () => {
  assert.deepEqual(ingressMapAccountGroups(rows, A).map((g) => g.id), ["lb1", "lb2", "lbB", "shLb", "apiPriv", "apiReg", "wafR", "cf", "wafG"]);
  const shield = ingressMapAccountGroups(rows, A).find((g) => g.id === "shLb")!;
  assert.deepEqual(shield.protects, ["lb2", "lbB"]);
  assert.ok(!ingressMapAccountGroups(acctRows, A).some((g) => g.id === "lbX"));
});

test("the Account view: no VPC open, owned objects routed to every VPC that owns them", () => {
  const { scene, map } = mapGraph("", "account");
  assert.equal(scene.nodes(".vpc-slot").length, 0);
  assert.deepEqual([...map.collapsed].sort(), ["vA", "vB", "vC"]);
  const has = (rel: string, a: string, b: string) => map.links.some((l) => l.rel === rel && l.a === a && l.b === b);
  assert.ok(has("vpc", "vB", "lb1") && has("vpc", "vB", "lb2") && has("vpc", "vA", "lbA"));
  // A distribution reaches no VPC; no subnet routes on this tab.
  assert.ok(!map.links.some((l) => l.b === "cf" && l.rel === "vpc"));
  assert.ok(!map.links.some((l) => l.rel === "subnet" || l.rel === "home"));
  assert.ok(has("protect", "wafR", "lb1") && has("peer", "vA", "vB"));
});

test("another account's peer VPCs stay right of the row, off the belt, whichever VPC is open", () => {
  const build = (open: string) => {
    const cy = cytoscape({
      headless: true,
      elements: [
        { data: { id: "reg", nodeLabel: "Region", displayLabel: R }, classes: "Region" },
        vpcEl("vA"),
        vpcEl("vB"),
        { data: { id: "azA", parent: "vA", nodeLabel: "AvailabilityZone", displayLabel: "a" }, classes: "AvailabilityZone" },
        { data: { id: "sA1", parent: "azA", nodeLabel: "Subnet", displayLabel: "sA1" }, classes: "Subnet acct-leaf" },
        { data: { id: "azB", parent: "vB", nodeLabel: "AvailabilityZone", displayLabel: "b" }, classes: "AvailabilityZone" },
        { data: { id: "sB1", parent: "azB", nodeLabel: "Subnet", displayLabel: "sB1" }, classes: "Subnet acct-leaf" },
        {
          data: { id: "px", nodeLabel: "Vpc", displayLabel: "px", collapsed: true, peerVpc: true, accountId: "222222222222", accountName: "other", region: "us-east-1", node: { properties: { region: "us-east-1" } } },
          classes: "Vpc peer-vpc acct-leaf",
        },
        { data: { id: "pp", source: "vA", target: "px" }, classes: "VPC_PEERS_WITH" },
      ],
    });
    setMapOpenVpc(cy, open);
    const scene = new BoardScene();
    // The modal's order: the open VPC turned to the middle.
    const map = layoutIngressMap(cy, scene, beltOrder(["vA", "vB"], open), 2000, "vpc", ["px"]);
    return { cy, scene, map };
  };
  const a = build("vA");
  const b = build("vB");
  const px = (g: typeof a) => g.cy.getElementById("px").position("x");
  // Fixed: the same place whichever VPC the belt has in the middle.
  assert.ok(Math.abs(px(a) - px(b)) < 0.5);
  assert.ok(!a.map.belt!.ids.includes("px"));
  assert.ok(px(a) > a.map.belt!.box.x2);
  // Its boxes are not belt parts, and its peering is a route lit.
  const peerBoxes = a.scene.nodes(".acct-group-account, .acct-group-region").filter((i) => i.data("label") === "other" || i.data("label") === "us-east-1");
  assert.equal(peerBoxes.length, 2);
  assert.ok(peerBoxes.every((i) => i.data("beltPart") !== true));
  assert.ok(a.map.links.some((l) => l.rel === "peer" && l.a === "px" && l.b === "vA") || a.map.links.some((l) => l.rel === "peer" && l.a === "vA" && l.b === "px"));
  // A click on it lights only the peering, the own VPC as a ring if collapsed.
  const lit = ingressMapLit("px", ingressMapStartOf("Vpc", false, true), b.map, "vpc");
  assert.ok(lit.rings.has("vA"));
  assert.equal(lit.pairs.size, 1);
});
