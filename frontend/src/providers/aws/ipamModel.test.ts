import assert from "node:assert/strict";
import { test } from "node:test";

import { cidrText, parseCidr } from "../../ipam/cidr.ts";
import type { Graph, GraphNode } from "../../types.ts";
import { buildExplorerTree, filterExplorer, keptIds, queryBlocks, queryTexts } from "./explorerModel.ts";
import { buildIpam, cellUse, DEFAULT_POOLS, gridCells, rangesToOpen, rowsInScope, scopeFree, searchShowsChild, type IpamSearch } from "./ipamModel.ts";

const n = (id: string, label: string, properties: Record<string, unknown>): GraphNode => ({ id, label, properties });
const e = (type: string, source: string, target: string) => ({ id: `${source}-${target}`, type, source, target, properties: {} });

const GRAPH: Graph = {
  nodes: [
    n("111111111111", "Account", { accountId: "111111111111", name: "alpha" }),
    n("222222222222", "Account", { accountId: "222222222222", name: "beta" }),
    n("a::vpc-1", "Vpc", { accountId: "111111111111", name: "app", region: "eu-west-1", cidrs: ["10.0.0.0/16"] }),
    n("a::sub-1", "Subnet", { accountId: "111111111111", name: "app-a", cidr: "10.0.0.0/24" }),
    n("b::vpc-2", "Vpc", { accountId: "222222222222", name: "clash", region: "eu-west-1", cidrs: ["10.0.128.0/17", "100.64.0.0/16"] }),
  ],
  edges: [e("HAS_SUBNET", "a::vpc-1", "a::sub-1")],
};

test("ranges land in their pool and the rest is outside every pool", () => {
  const m = buildIpam(buildExplorerTree(GRAPH), DEFAULT_POOLS);
  const ten = m.pools.find((p) => p.cidr && cidrText(p.cidr) === "10.0.0.0/8")!;
  assert.equal(ten.ranges.length, 2);
  assert.equal(ten.usedSize, 65536);
  assert.equal(cidrText(ten.free[0]), "10.1.0.0/16");
  const out = m.pools.find((p) => p.id === "unpooled")!;
  assert.equal(cidrText(out.ranges[0].cidr), "100.64.0.0/16");
});

test("overlapping VPCs of two accounts are a conflict", () => {
  const m = buildIpam(buildExplorerTree(GRAPH), DEFAULT_POOLS);
  assert.equal(m.conflicts.length, 1);
  assert.deepEqual(m.conflicts[0].overlap.map(cidrText), ["10.0.128.0/17"]);
});

test("inside a VPC the free space is the subnet gaps", () => {
  const m = buildIpam(buildExplorerTree(GRAPH), DEFAULT_POOLS);
  const vpc = m.ranges.find((r) => r.name === "app")!;
  assert.equal(cidrText(vpc.free[0]), "10.0.1.0/24");
  const f = scopeFree(parseCidr("10.0.0.0/20")!, m);
  assert.equal(f.inVpc?.name, "app");
  assert.equal(cidrText(f.free[0]), "10.0.1.0/24");
});

test("grid cells carry coverage, owner and conflicts", () => {
  const m = buildIpam(buildExplorerTree(GRAPH), DEFAULT_POOLS);
  const cells = gridCells(parseCidr("10.0.0.0/16")!, m);
  assert.equal(cells.length, 256);
  assert.equal(cells[0].subnet, 1);
  assert.equal(cells[1].vpc, 1);
  assert.equal(cells[1].subnet, 0);
  assert.equal(cells[0].owner, "111111111111");
  assert.ok(cells[200].conflict);
  assert.ok(!cells[2].conflict);
});

test("one VPC shared into two accounts is not a conflict", () => {
  const shared: Graph = {
    nodes: [
      n("a::vpc-9", "Vpc", { accountId: "111111111111", vpcId: "vpc-9", name: "shared", cidrs: ["10.9.0.0/16"] }),
      n("b::vpc-9", "Vpc", { accountId: "222222222222", vpcId: "vpc-9", name: "shared", cidrs: ["10.9.0.0/16"] }),
    ],
    edges: [],
  };
  assert.equal(buildIpam(buildExplorerTree(shared), DEFAULT_POOLS).conflicts.length, 0);
});

test("default VPCs overlap by design and are not conflicts", () => {
  const defaults: Graph = {
    nodes: [
      n("a::vpc-d1", "Vpc", { accountId: "111111111111", vpcId: "vpc-d1", isDefault: true, cidrs: ["172.31.0.0/16"] }),
      n("b::vpc-d2", "Vpc", { accountId: "222222222222", vpcId: "vpc-d2", isDefault: true, cidrs: ["172.31.0.0/16"] }),
    ],
    edges: [],
  };
  assert.equal(buildIpam(buildExplorerTree(defaults), DEFAULT_POOLS).conflicts.length, 0);
});

test("the map scope narrows the list to the rows it touches", () => {
  const m = buildIpam(buildExplorerTree(GRAPH), DEFAULT_POOLS);
  const low = rowsInScope(m, parseCidr("10.0.0.0/18")!);
  assert.deepEqual([...low.ranges], ["a::vpc-1|10.0.0.0/16"]);
  assert.deepEqual([...low.accounts], ["rfc1918-0|111111111111"]);
  assert.deepEqual([...low.pools], ["rfc1918-0"]);
  const empty = rowsInScope(m, parseCidr("10.5.0.0/16")!);
  assert.equal(empty.ranges.size, 0);
  assert.deepEqual([...empty.pools], ["rfc1918-0"]);
  assert.equal(rowsInScope(m, parseCidr("192.168.0.0/24")!).pools.has("rfc1918-0"), false);
});

test("cell use is the VPC share at pool level and the subnet share in a VPC", () => {
  const m = buildIpam(buildExplorerTree(GRAPH), DEFAULT_POOLS);
  const cells = gridCells(parseCidr("10.0.0.0/16")!, m);
  assert.equal(cellUse(cells[1], false), 1);
  assert.equal(cellUse(cells[1], true), 0);
  assert.equal(cellUse(cells[0], true), 1);
});

test("reserved space is never free and is flagged on the map", () => {
  const res = [{ id: "r1", cidr: "10.1.0.0/16", purpose: "vpc" as const }, { id: "r2", cidr: "10.0.1.0/24", purpose: "subnet" as const }];
  const m = buildIpam(buildExplorerTree(GRAPH), DEFAULT_POOLS, res);
  const ten = m.pools.find((p) => p.cidr && cidrText(p.cidr) === "10.0.0.0/8")!;
  assert.equal(ten.reserved.length, 2);
  assert.equal(cidrText(ten.free[0]), "10.2.0.0/15");
  const app = m.ranges.find((r) => r.name === "app")!;
  assert.equal(cidrText(app.free[0]), "10.0.2.0/23");
  assert.equal(cidrText(scopeFree(parseCidr("10.0.0.0/20")!, m).free[0]), "10.0.2.0/23");
  const cells = gridCells(parseCidr("10.0.0.0/16")!, m);
  assert.equal(cells[1].reserved, 1);
  assert.equal(cells[2].reserved, 0);
});

test("a subnet CIDR search finds the subnet and opens its VPC range", () => {
  const roots = buildExplorerTree(GRAPH);
  const m = buildIpam(roots, DEFAULT_POOLS);
  const q = "10.0.0.0/25";
  const f = filterExplorer(roots, q, null);
  const search: IpamSearch = { hits: f.hits, kept: keptIds(f.roots), blocks: queryBlocks(q), texts: queryTexts(q) };
  assert.ok(search.hits.has("a::sub-1"));
  const app = m.ranges.find((r) => r.name === "app")!;
  assert.deepEqual(rangesToOpen(m, search), [app.id]);
  assert.ok(searchShowsChild(search, { kind: "subnet", id: "a::sub-1", cidr: app.subnets[0].cidr }, app.vpcId));
  // The free block after the subnet holds none of the searched addresses.
  assert.ok(!searchShowsChild(search, { kind: "free", cidr: app.free[0] }, app.vpcId));
});

test("a name search keeps every row of a matching VPC", () => {
  const roots = buildExplorerTree(GRAPH);
  const m = buildIpam(roots, DEFAULT_POOLS);
  const f = filterExplorer(roots, "app", null);
  const search: IpamSearch = { hits: f.hits, kept: keptIds(f.roots), blocks: queryBlocks("app"), texts: queryTexts("app") };
  const app = m.ranges.find((r) => r.name === "app")!;
  assert.ok(searchShowsChild(search, { kind: "free", cidr: app.free[0] }, app.vpcId));
  assert.ok(!search.kept.has("b::vpc-2"));
});

test("a partial address searches the block it names, free and reserved rows included", () => {
  const roots = buildExplorerTree(GRAPH);
  const m = buildIpam(roots, DEFAULT_POOLS, [{ id: "r1", cidr: "10.0.5.0/24", purpose: "subnet", note: "db fleet" }]);
  for (const q of ["10.0.5", "10.0.5.x", "10.0.5.*"]) {
    assert.deepEqual(queryBlocks(q).map(cidrText), ["10.0.5.0/24"], q);
  }
  assert.deepEqual(queryBlocks("10.7").map(cidrText), ["10.7.0.0/16"]);
  assert.deepEqual(queryBlocks("10"), []);
  const q = "10.0.5.x";
  const f = filterExplorer(roots, q, null);
  const search: IpamSearch = { hits: f.hits, kept: keptIds(f.roots), blocks: queryBlocks(q), texts: queryTexts(q) };
  const app = m.ranges.find((r) => r.name === "app")!;
  assert.ok(search.kept.has(app.vpcId));
  assert.deepEqual(rangesToOpen(m, search), [app.id]);
  const res = m.reservations[0];
  assert.ok(searchShowsChild(search, { kind: "reserved", cidr: res.cidr, reservation: res }, app.vpcId));
  // A note finds its reservation too.
  const byNote: IpamSearch = { hits: new Set(), kept: new Set([app.vpcId]), blocks: [], texts: queryTexts("fleet") };
  assert.ok(searchShowsChild(byNote, { kind: "reserved", cidr: res.cidr, reservation: res }, app.vpcId));
  assert.ok(!searchShowsChild(byNote, { kind: "free", cidr: app.free[0] }, app.vpcId));
});
