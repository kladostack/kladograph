import assert from "node:assert/strict";
import { test } from "node:test";

import type { Graph, GraphNode } from "../../types.ts";
import { buildExplorerTree, expandToDepth, filterExplorer, layoutExplorer, type ExplorerNode } from "./explorerModel.ts";

const n = (id: string, label: string, properties: Record<string, unknown>): GraphNode => ({ id, label, properties: { provider: "aws", ...properties } });
const e = (type: string, source: string, target: string) => ({ id: `${source}-${type}-${target}`, type, source, target, properties: {} });

// Account A owns a TGW attached to vpc-a1; vpc-a2 has no attachment.
// Account B has one VPC and no TGW at all. Account C has nothing but its name.
const GRAPH: Graph = {
  nodes: [
    n("111111111111", "Account", { accountId: "111111111111", name: "alpha-prod" }),
    n("222222222222", "Account", { accountId: "222222222222", name: "beta-dev" }),
    n("333333333333", "Account", { accountId: "333333333333", name: "gamma" }),
    n("111111111111::tgw-1", "TransitGateway", { accountId: "111111111111", tgwId: "tgw-1", name: "core-tgw", ownerAccountId: "111111111111", region: "eu-west-1" }),
    n("att-1", "TransitGatewayAttachment", { attachmentId: "att-1" }),
    n("111111111111::vpc-a1", "Vpc", { accountId: "111111111111", vpcId: "vpc-a1", name: "app", region: "eu-west-1", cidrs: ["10.0.0.0/16"] }),
    n("111111111111::vpc-a2", "Vpc", { accountId: "111111111111", vpcId: "vpc-a2", name: "data", region: "us-east-1", cidrs: ["10.1.0.0/16"] }),
    n("111111111111::subnet-1", "Subnet", { accountId: "111111111111", subnetId: "subnet-1", name: "app-private-a", cidr: "10.0.1.0/24", az: "eu-west-1a" }),
    n("111111111111::subnet-2", "Subnet", { accountId: "111111111111", subnetId: "subnet-2", name: "app-public-a", cidr: "10.0.2.0/24", az: "eu-west-1a", public: true }),
    n("222222222222::vpc-b1", "Vpc", { accountId: "222222222222", vpcId: "vpc-b1", name: "sandbox", region: "eu-west-1", cidrs: ["172.16.0.0/20"] }),
  ],
  edges: [
    e("HAS_ATTACHMENT", "111111111111::tgw-1", "att-1"),
    e("ATTACHES", "att-1", "111111111111::vpc-a1"),
    e("HAS_SUBNET", "111111111111::vpc-a1", "111111111111::subnet-1"),
    e("HAS_SUBNET", "111111111111::vpc-a1", "111111111111::subnet-2"),
  ],
};

const titles = (nodes: ExplorerNode[]) => nodes.map((r) => r.title);

test("every account is a root, with or without a TGW", () => {
  const roots = buildExplorerTree(GRAPH);
  assert.deepEqual(titles(roots), ["alpha-prod", "beta-dev", "gamma"]);
  const alpha = roots[0];
  assert.deepEqual(titles(alpha.children), ["eu-west-1", "us-east-1"]);
  // The TGW sits in its region, ahead of the VPCs.
  assert.deepEqual(titles(alpha.children[0].children), ["core-tgw", "app"]);
  assert.equal(alpha.children[0].children[0].kind, "tgw");
  const app = alpha.children[0].children[1];
  assert.equal(app.title, "app");
  // A VPC card carries its range and subnet count, no tags.
  assert.deepEqual(app.badges, []);
  assert.equal(app.subtitle, "10.0.0.0/16  ·  2 subnets");
  assert.ok(app.text.includes("core-tgw"));
  assert.equal(app.children.length, 2);
  assert.equal(app.used, 512 / 65536);
  assert.equal(roots[1].children[0].children[0].title, "sandbox");
});

test("a shared TGW takes its owner's name", () => {
  const tgw = (account: string, mode: string, name?: string) =>
    n(`${account}::tgw-9`, "TransitGateway", { accountId: account, tgwId: "tgw-9", mode, name, ownerAccountId: "111111111111", region: "eu-west-1" });
  const tree = (owner: string | undefined) =>
    buildExplorerTree({
      nodes: [...GRAPH.nodes.filter((x) => x.label === "Account"), tgw("111111111111", "standalone", owner), tgw("222222222222", "shared")],
      edges: [],
    });
  assert.deepEqual(titles(tree("hub-tgw")[1].children[0].children), ["hub-tgw"]);
  assert.deepEqual(titles(tree(undefined)[1].children[0].children), ["tgw-9"]);
});

test("search drops accounts that match nothing", () => {
  const roots = buildExplorerTree(GRAPH);
  assert.deepEqual(titles(filterExplorer(roots, "sandbox", null).roots), ["beta-dev"]);
  assert.deepEqual(titles(filterExplorer(roots, "core-tgw", null).roots), ["alpha-prod"]);
  assert.deepEqual(titles(filterExplorer(roots, "nothing-here", null).roots), []);
});

test("an IP finds the subnet that holds it and opens the way to it", () => {
  const roots = buildExplorerTree(GRAPH);
  const f = filterExplorer(roots, "10.0.2.7", null);
  assert.deepEqual(titles(f.roots), ["alpha-prod"]);
  assert.ok(f.hits.has("111111111111::subnet-2"));
  assert.ok(!f.hits.has("111111111111::subnet-1"));
  assert.ok(f.expand.has("111111111111::vpc-a1"));
  // The us-east-1 branch has no hit, so it is pruned.
  assert.deepEqual(titles(f.roots[0].children), ["eu-west-1"]);
});

test("a CIDR matches overlapping ranges in any account", () => {
  const roots = buildExplorerTree(GRAPH);
  assert.deepEqual(titles(filterExplorer(roots, "172.16.0.0/12", null).roots), ["beta-dev"]);
  assert.deepEqual(titles(filterExplorer(roots, "10.0.0.0/8", null).roots), ["alpha-prod"]);
});

test("tokens are ANDed and fields narrow them", () => {
  const roots = buildExplorerTree(GRAPH);
  assert.deepEqual(titles(filterExplorer(roots, "alpha data", null).roots), ["alpha-prod"]);
  assert.deepEqual(titles(filterExplorer(roots, "alpha sandbox", null).roots), []);
  assert.deepEqual(titles(filterExplorer(roots, "vpc:app", null).roots), ["alpha-prod"]);
  assert.deepEqual(titles(filterExplorer(roots, "account:app", null).roots), []);
});

test("the account filter narrows before search", () => {
  const roots = buildExplorerTree(GRAPH);
  assert.deepEqual(titles(filterExplorer(roots, "", new Set(["222222222222"])).roots), ["beta-dev"]);
});

test("layout centres a parent on its children", () => {
  const roots = buildExplorerTree(GRAPH);
  const lay = layoutExplorer(roots, expandToDepth(roots, 9));
  const vpc = lay.byId.get("111111111111::vpc-a1")!;
  const s1 = lay.byId.get("111111111111::subnet-1")!;
  const s2 = lay.byId.get("111111111111::subnet-2")!;
  assert.equal(vpc.y + vpc.h / 2, (s1.y + s1.h / 2 + s2.y + s2.h / 2) / 2);
  assert.ok(s1.x > vpc.x);
  assert.equal(lay.connectors.filter((c) => c.from === vpc.node.id).length, 2);
});

test("an account's children lay out from x = 0 at their own column width", () => {
  const roots = buildExplorerTree(GRAPH);
  const account = roots.find((r) => r.accountId === "111111111111")!;
  const lay = layoutExplorer(account.children, expandToDepth(roots, 9), 1);
  const first = lay.cards.filter((c) => c.parentId === null);
  assert.ok(first.length > 0);
  for (const c of first) {
    assert.equal(c.x, 0);
    assert.equal(c.depth, 1);
    assert.equal(c.w, 250);
  }
  assert.ok(!lay.byId.has(account.id));
});

test("siblings of another kind start a little further down", () => {
  const roots = buildExplorerTree(GRAPH);
  const region = roots[0].children[0];
  const lay = layoutExplorer([region], new Set([region.id]), 1);
  const [tgw, vpc] = region.children.map((c) => lay.byId.get(c.id)!);
  assert.equal(vpc.y - (tgw.y + tgw.h), 10 + 20);
});
