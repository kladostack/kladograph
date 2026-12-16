import assert from "node:assert/strict";
import { test } from "node:test";

import { cidrText } from "../../ipam/cidr.ts";
import type { Graph, GraphNode } from "../../types.ts";
import { buildExplorerTree } from "./explorerModel.ts";
import { buildIpam, countKinds, DEFAULT_POOLS, filterKinds, ipRows, type ReservationDef } from "./ipamModel.ts";
import { suggest } from "./ipamSuggest.ts";

const n = (id: string, label: string, properties: Record<string, unknown>): GraphNode => ({ id, label, properties });
const e = (type: string, source: string, target: string) => ({ id: `${source}-${target}`, type, source, target, properties: {} });

const GRAPH: Graph = {
  nodes: [
    n("111111111111", "Account", { accountId: "111111111111", name: "alpha" }),
    n("a::vpc-1", "Vpc", { accountId: "111111111111", name: "app", region: "eu-west-1", cidr: "10.0.0.0/16", cidrs: ["10.0.0.0/16"] }),
    n("a::s1", "Subnet", { accountId: "111111111111", name: "priv-a", cidr: "10.0.0.0/24", public: false }),
    n("a::s2", "Subnet", { accountId: "111111111111", name: "priv-b", cidr: "10.0.1.0/24", public: false }),
    n("a::s3", "Subnet", { accountId: "111111111111", name: "pub-a", cidr: "10.0.128.0/24", public: true }),
    n("a::vpc-2", "Vpc", { accountId: "111111111111", name: "empty", region: "eu-west-1", cidr: "10.8.0.0/16", cidrs: ["10.8.0.0/16"] }),
  ],
  edges: [e("HAS_SUBNET", "a::vpc-1", "a::s1"), e("HAS_SUBNET", "a::vpc-1", "a::s2"), e("HAS_SUBNET", "a::vpc-1", "a::s3")],
};

const model = (res: ReservationDef[] = []) => buildIpam(buildExplorerTree(GRAPH), DEFAULT_POOLS, res);
const text = (c: { base: number; len: number } | null) => (c ? cidrText(c) : null);

test("a subnet follows the subnets of the same kind", () => {
  const m = model();
  assert.equal(text(suggest(m, { purpose: "subnet", vpcId: "a::vpc-1", subnetPublic: false, len: 24 }).best), "10.0.2.0/24");
  const pub = suggest(m, { purpose: "subnet", vpcId: "a::vpc-1", subnetPublic: true, len: 24 });
  assert.equal(text(pub.best), "10.0.129.0/24");
  assert.match(pub.reason, /public subnets/);
  assert.ok(pub.alternatives.length > 0);
  assert.ok(!pub.alternatives.some((c) => cidrText(c) === "10.0.129.0/24"));
});

test("with nothing to follow it is the first free block", () => {
  const r = suggest(model(), { purpose: "subnet", vpcId: "a::vpc-2", subnetPublic: true, len: 24 });
  assert.equal(text(r.best), "10.8.0.0/24");
  assert.match(r.reason, /first free/);
});

test("reserved space is never suggested", () => {
  const m = model([{ id: "r1", cidr: "10.0.2.0/24", purpose: "subnet" }]);
  const r = suggest(m, { purpose: "subnet", vpcId: "a::vpc-1", subnetPublic: false, len: 24 });
  assert.equal(text(r.best), "10.0.3.0/24");
  assert.ok(!r.alternatives.some((c) => cidrText(c) === "10.0.2.0/24"));
});

test("extending a VPC takes the block right next to it", () => {
  const r = suggest(model(), { purpose: "vpc-extend", vpcId: "a::vpc-1", len: 16 });
  assert.equal(text(r.best), "10.1.0.0/16");
  assert.match(r.reason, /right after/);
});

test("a new VPC follows the account's ranges and a new account the last range", () => {
  const m = model();
  assert.equal(text(suggest(m, { purpose: "vpc", poolId: "rfc1918-0", accountId: "111111111111", len: 16 }).best), "10.9.0.0/16");
  assert.equal(text(suggest(m, { purpose: "account", poolId: "rfc1918-0", len: 16 }).best), "10.9.0.0/16");
});

test("IP rows are in address order with VPC children", () => {
  const m = model([{ id: "r1", cidr: "10.0.64.0/24", purpose: "subnet" }, { id: "r2", cidr: "10.20.0.0/16", purpose: "vpc" }]);
  const ten = m.pools.find((p) => p.id === "rfc1918-0")!;
  const rows = ipRows(ten, m);
  assert.equal(rows[0].kind, "vpc");
  assert.ok(rows.some((r) => r.kind === "reserved" && cidrText(r.cidr) === "10.20.0.0/16"));
  const kids = rows[0].children;
  assert.deepEqual(kids.slice(0, 2).map((k) => k.kind), ["subnet", "subnet"]);
  assert.ok(kids.some((k) => k.kind === "reserved"));
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i - 1].cidr.base <= rows[i].cidr.base);
});

test("IP rows filter by kind; without VPC ranges their children stand alone", () => {
  const m = model([{ id: "r1", cidr: "10.0.64.0/24", purpose: "subnet" }]);
  const rows = ipRows(m.pools.find((p) => p.id === "rfc1918-0")!, m);
  const c = countKinds(rows);
  assert.equal(c.vpc, 2);
  assert.equal(c.subnet, 3);
  assert.equal(c.reserved, 1);
  const subnets = filterKinds(rows, new Set(["subnet"]));
  assert.deepEqual(subnets.map((r) => r.kind), ["subnet", "subnet", "subnet"]);
  const vpcs = filterKinds(rows, new Set(["vpc", "reserved"]));
  assert.ok(vpcs.every((r) => r.kind === "vpc"));
  assert.deepEqual(vpcs[0].children.map((k) => k.kind), ["reserved"]);
  assert.equal(filterKinds(rows, new Set(["vpc", "subnet", "free", "reserved"])).length, rows.length);
});
