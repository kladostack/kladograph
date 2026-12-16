import assert from "node:assert/strict";
import { test } from "node:test";

import { ingressMapLit, ingressMapStartOf, type IngressMapLitInput } from "./ingressMapLit.ts";
import { pairKey } from "./litEngine.ts";

const input: IngressMapLitInput = {
  links: [
    { rel: "vpc", a: "vB", b: "lb1" },
    { rel: "vpc", a: "vB", b: "lb2" },
    { rel: "subnet", a: "sB1", b: "lb1" },
    { rel: "protect", a: "waf", b: "lb1" },
    { rel: "protect", a: "waf", b: "lb2" },
    { rel: "peer", a: "vA", b: "vB" },
    { rel: "home", a: "sB1", b: "vB" },
    { rel: "home", a: "sB2", b: "vB" },
  ],
  vpcOf: new Map([
    ["sB1", "vB"],
    ["sB2", "vB"],
  ]),
  collapsed: new Set(["vA"]),
};
const lit = (id: string, label: string, ingress = false) => ingressMapLit(id, ingressMapStartOf(label, ingress), input);
const sorted = (s: Set<string>) => [...s].sort();

test("an ingress object: its direct relatives, its VPC, the subnets it has an interface in", () => {
  const l = lit("lb1", "LoadBalancer", true);
  assert.deepEqual(sorted(l.ids), ["lb1", "sB1", "vB", "waf"]);
  assert.ok(l.pairs.has(pairKey("vB", "lb1")) && l.pairs.has(pairKey("sB1", "lb1")) && l.pairs.has(pairKey("waf", "lb1")));
  // Not the protector's other protected object, not the peering.
  assert.ok(!l.ids.has("lb2") && !l.pairs.has(pairKey("vA", "vB")));
  assert.equal(l.rings.size, 0);
  // No interface: up to the VPC only.
  assert.deepEqual(sorted(lit("lb2", "LoadBalancer", true).ids), ["lb2", "vB", "waf"]);
});

test("a VPC: itself and its peerings; a collapsed peer gets a ring, not a fill", () => {
  const l = lit("vB", "Vpc");
  assert.deepEqual(sorted(l.ids), ["vB"]);
  assert.deepEqual(sorted(l.pairs), [pairKey("vA", "vB")]);
  assert.deepEqual(sorted(l.rings), ["vA"]);
});

test("a subnet: its VPC and its route there, objects with an interface in it; peers and the VPC's other objects get a ring", () => {
  const l = lit("sB1", "Subnet");
  assert.deepEqual(sorted(l.ids), ["lb1", "sB1", "vB"]);
  assert.ok(l.pairs.has(pairKey("sB1", "vB")) && l.pairs.has(pairKey("vA", "vB")) && l.pairs.has(pairKey("sB1", "lb1")));
  assert.ok(!l.pairs.has(pairKey("vB", "lb2")));
  assert.deepEqual(sorted(l.rings), ["lb2", "vA"]);
  const other = lit("sB2", "Subnet");
  assert.deepEqual(sorted(other.ids), ["sB2", "vB"]);
  assert.deepEqual(sorted(other.rings), ["lb1", "lb2", "vA"]);
});

test("a gateway is not on the map: it starts nothing", () => {
  assert.equal(ingressMapStartOf("NatGateway", false), null);
  assert.equal(ingressMapStartOf("InternetGateway", false), null);
});

// ---- Account view -------------------------------------------------------

const acct: IngressMapLitInput = {
  links: [
    { rel: "vpc", a: "vB", b: "lb1" },
    { rel: "vpc", a: "vA", b: "lbA" },
    { rel: "protect", a: "waf", b: "lb1" },
    { rel: "protect", a: "waf", b: "lbA" },
    { rel: "protect", a: "wafG", b: "cf" },
    { rel: "peer", a: "vA", b: "vB" },
  ],
  vpcOf: new Map(),
  collapsed: new Set(["vA", "vB"]),
};
const acctLit = (id: string, label: string, ingress = false) => ingressMapLit(id, ingressMapStartOf(label, ingress), acct, "account");

test("Account view: a load balancer lights its VPC and its protector", () => {
  const l = acctLit("lb1", "LoadBalancer", true);
  assert.deepEqual(sorted(l.ids), ["lb1", "vB", "waf"]);
  assert.ok(!l.ids.has("lbA") && !l.ids.has("vA"));
});

test("Account view: a web ACL lights what it protects and their VPCs", () => {
  const l = acctLit("waf", "WafWebAcl", true);
  assert.deepEqual(sorted(l.ids), ["lb1", "lbA", "vA", "vB", "waf"]);
  assert.ok(l.pairs.has(pairKey("vB", "lb1")) && l.pairs.has(pairKey("vA", "lbA")));
  assert.deepEqual(sorted(acctLit("wafG", "WafWebAcl", true).ids), ["cf", "wafG"]);
});

test("Account view: a VPC lights its own objects, their protectors, a ring on its peer", () => {
  const l = acctLit("vB", "Vpc");
  assert.deepEqual(sorted(l.ids), ["lb1", "vB", "waf"]);
  assert.ok(l.pairs.has(pairKey("waf", "lb1")) && !l.pairs.has(pairKey("waf", "lbA")));
  assert.deepEqual(sorted(l.rings), ["vA"]);
});
