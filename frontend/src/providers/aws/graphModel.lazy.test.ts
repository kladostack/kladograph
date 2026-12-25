import assert from "node:assert/strict";
import { test } from "node:test";

import type { ElementDefinition } from "cytoscape";

import { hasResources, focusSubset, indexDetail, splitElements } from "./graphModel.ts";

const node = (id: string, nodeLabel: string, extra: Record<string, unknown> = {}): ElementDefinition => ({
  data: { id, nodeLabel, ...extra },
});
const edge = (id: string, source: string, target: string, relType = "X"): ElementDefinition => ({
  data: { id, source, target, relType },
});

const elements = [
  node("tgw-1", "TransitGateway"),
  node("tgw-2", "TransitGateway"),
  node("cgw-1", "CustomerGateway"),
  node("lb-1", "LoadBalancer"),
  node("region-a", "Region"),
  node("vpc-1", "Vpc", { parent: "region-a", attachedTgws: ["tgw-1"] }),
  node("vpc-2", "Vpc", { parent: "region-a", attachedTgws: ["tgw-2"] }),
  node("az-1", "AvailabilityZone", { parent: "vpc-1" }),
  node("subnet-1", "Subnet", { parent: "az-1" }),
  node("rt-1", "TgwRouteTable", { ownerTgw: "tgw-1" }),
  edge("link", "cgw-1", "tgw-1"),
  edge("att-1", "tgw-1", "vpc-1", "ATTACHES"),
  edge("att-2", "tgw-2", "vpc-2", "ATTACHES"),
  edge("lb-vpc", "vpc-1", "lb-1"),
  edge("peer", "vpc-1", "vpc-2", "VPC_PEERS_WITH"),
];

test("the overview holds the board rows and the links between them only", () => {
  const { overview, detail } = splitElements(elements);
  const ids = overview.map((e) => (e.data as { id: string }).id).sort();
  assert.deepEqual(ids, ["cgw-1", "lb-1", "link", "tgw-1", "tgw-2"]);
  assert.equal(overview.length + detail.length, elements.length);
});

test("a focused transit gateway brings its VPC tree, region, tables and links", () => {
  const { overview, detail } = splitElements(elements);
  const onCanvas = new Set(overview.map((e) => (e.data as { id: string }).id));
  const subset = focusSubset(indexDetail(detail), onCanvas, "tgw-1");
  const ids = subset.map((e) => (e.data as { id: string }).id);
  // The region comes before anything inside it.
  assert.equal(ids[0], "region-a");
  for (const id of ["vpc-1", "az-1", "subnet-1", "rt-1", "att-1", "lb-vpc"]) {
    assert.ok(ids.includes(id), id);
  }
  // Another transit gateway's VPC, and links to it, stay out.
  for (const id of ["vpc-2", "att-2", "peer"]) assert.ok(!ids.includes(id), id);
});

test("another account's peered VPC comes in alone, with no parent and no contents", () => {
  const els = [
    node("tgw-1", "TransitGateway"),
    node("region-a", "Region"),
    node("vpc-1", "Vpc", { parent: "region-a", attachedTgws: ["tgw-1"], accountId: "111" }),
    node("az-1", "AvailabilityZone", { parent: "vpc-1" }),
    node("subnet-1", "Subnet", { parent: "az-1" }),
    node("vpc-x", "Vpc", { parent: "region-a", attachedTgws: ["tgw-x"], accountId: "222", accountName: "other" }),
    node("subnet-x", "Subnet", { parent: "vpc-x" }),
    node("vpc-y", "Vpc", { parent: "region-a", attachedTgws: ["tgw-x"], accountId: "222" }),
    edge("att-1", "tgw-1", "vpc-1", "ATTACHES"),
    edge("peer", "vpc-1", "vpc-x", "VPC_PEERS_WITH"),
    edge("route", "subnet-1", "vpc-y", "ROUTES_TO"),
  ];
  const { overview, detail } = splitElements(els);
  const onCanvas = new Set(overview.map((e) => (e.data as { id: string }).id));
  const subset = focusSubset(indexDetail(detail), onCanvas, "tgw-1");
  const byId = new Map(subset.map((e) => [(e.data as { id: string }).id, e]));
  for (const id of ["vpc-x", "vpc-y", "peer", "route"]) assert.ok(byId.has(id), id);
  assert.ok(!byId.has("subnet-x"));
  const x = byId.get("vpc-x")!.data as Record<string, unknown>;
  assert.equal(x.parent, undefined);
  assert.equal(x.peerVpc, true);
  assert.deepEqual(x.peerOf, ["vpc-1"]);
  assert.deepEqual((byId.get("vpc-y")!.data as Record<string, unknown>).peerOf, ["vpc-1"]);
});

test("accounts and regions alone are not resources", () => {
  const node = (label: string) => ({ id: label, label, properties: {} });
  assert.equal(hasResources({ nodes: [], edges: [] }), false);
  assert.equal(hasResources({ nodes: [node("Account"), node("Region")], edges: [] }), false);
  assert.equal(hasResources({ nodes: [node("Account"), node("Vpc")], edges: [] }), true);
});
