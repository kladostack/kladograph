import assert from "node:assert/strict";
import { test } from "node:test";

import {
  detailIngressGroups,
  detailIngressId,
  ingressLinkAllowed,
  shieldIngressId,
  type DetailIngressGroup,
  type DetailIngressRow,
} from "./detailIngress.ts";

const A = "111111111111";
const row = (r: Partial<DetailIngressRow> & { id: string; label: string }): DetailIngressRow => ({
  accountId: A,
  region: "eu-west-1",
  name: r.id,
  ...r,
});

const rows: DetailIngressRow[] = [
  row({ id: "lb1", label: "LoadBalancer", lbVpc: "vpcA", lbSubnets: ["subA1"] }),
  row({ id: "lb2", label: "LoadBalancer", lbVpc: "vpcB", lbSubnets: ["subB1"] }),
  row({ id: "apiPriv", label: "ApiGateway", endpointType: "PRIVATE", apiVpcs: ["vpcA"] }),
  row({ id: "apiReg", label: "ApiGateway", endpointType: "REGIONAL" }),
  row({ id: "wafR", label: "WafWebAcl", protectedIds: ["lb1"] }),
  row({ id: "wafOrphan", label: "WafWebAcl", region: "", protectedIds: [] }),
  row({ id: "cf", label: "CloudFront", region: "" }),
  row({ id: "shLb", label: "ShieldTier", region: "", shieldTier: "LoadBalancer", protectedIds: ["lb1"] }),
  row({ id: "shOther", label: "ShieldTier", region: "", shieldTier: "Other", protectedIds: [] }),
];

const byId = (groups: DetailIngressGroup[], id: string) => groups.find((g) => g.id === id)!;
const groupsFor = (vpc: string | null) =>
  detailIngressGroups(rows, A, { tgwOpen: true, focusVpc: vpc ? { id: vpc, region: "eu-west-1" } : null });

test("a VPC lights its own load balancer and private API, every public API and CloudFront", () => {
  const g = groupsFor("vpcA");
  const vpcA = { kind: "Vpc" as const, id: "vpcA", region: "eu-west-1" };
  const vpcB = { kind: "Vpc" as const, id: "vpcB", region: "eu-west-1" };
  assert.ok(ingressLinkAllowed(vpcA, byId(g, detailIngressId("LoadBalancer"))));
  assert.ok(!ingressLinkAllowed(vpcB, byId(g, detailIngressId("LoadBalancer"))));
  // The API object holds a private and a regional API: the regional one
  // lights for any VPC of its region.
  assert.ok(ingressLinkAllowed(vpcB, byId(g, detailIngressId("ApiGateway"))));
  assert.ok(!ingressLinkAllowed({ ...vpcB, region: "us-east-1" }, byId(g, detailIngressId("ApiGateway"))));
  assert.ok(ingressLinkAllowed({ ...vpcB, region: "us-east-1" }, byId(g, detailIngressId("CloudFront"))));
  // Protectors never light from a start.
  assert.ok(!ingressLinkAllowed(vpcA, byId(g, detailIngressId("WafRegional"))));
  assert.ok(!ingressLinkAllowed(vpcA, byId(g, shieldIngressId("LoadBalancer"))));
});

test("a subnet lights a load balancer only with an interface in it; a private API by its VPC", () => {
  const g = groupsFor("vpcA");
  const lb = byId(g, detailIngressId("LoadBalancer"));
  assert.ok(ingressLinkAllowed({ kind: "Subnet", id: "subA1", vpc: "vpcA", region: "eu-west-1" }, lb));
  assert.ok(!ingressLinkAllowed({ kind: "Subnet", id: "subA2", vpc: "vpcA", region: "eu-west-1" }, lb));
  const onlyPrivate = detailIngressGroups(
    rows.filter((r) => r.id !== "apiReg"),
    A,
    { tgwOpen: true, focusVpc: { id: "vpcA", region: "eu-west-1" } },
  );
  const api = byId(onlyPrivate, detailIngressId("ApiGateway"));
  assert.ok(ingressLinkAllowed({ kind: "Subnet", id: "subA2", vpc: "vpcA", region: "eu-west-1" }, api));
  assert.ok(!ingressLinkAllowed({ kind: "Subnet", id: "subB1", vpc: "vpcB", region: "eu-west-1" }, api));
});

test("a transit gateway lights no ingress object; only VPCs and subnets do", () => {
  const g = groupsFor("vpcA");
  const tgw = { kind: "Tgw" as const, id: "tgw" };
  for (const group of g) assert.ok(!ingressLinkAllowed(tgw, group), group.id);
});

test("protectors protect only what they cover on the page; orphans protect nothing", () => {
  const g = groupsFor("vpcA");
  assert.deepEqual(byId(g, detailIngressId("WafRegional")).protects, [detailIngressId("LoadBalancer")]);
  assert.deepEqual(byId(g, detailIngressId("WafGlobal")).protects, []);
  const shield = byId(g, shieldIngressId("LoadBalancer"));
  assert.equal(shield.beside, "LoadBalancer");
  assert.deepEqual(shield.protects, [detailIngressId("LoadBalancer")]);
  // The account's Shield protects a balancer: it is only a sibling, never
  // a row of its own for its other protections.
  assert.equal(g.find((x) => x.id === shieldIngressId("Other")), undefined);
  // A web ACL covering a balancer of another VPC protects nothing here; the
  // Shield beside the balancer is shown, unlit.
  const b = groupsFor("vpcB");
  assert.deepEqual(byId(b, detailIngressId("WafRegional")).protects, []);
  const lbShieldB = byId(b, shieldIngressId("LoadBalancer"));
  assert.equal(lbShieldB.beside, "LoadBalancer");
  assert.deepEqual(lbShieldB.protects, []);
  // Its kind not shown: no Shield at all.
  const noLb = detailIngressGroups(rows.filter((r) => r.label !== "LoadBalancer"), A, {
    tgwOpen: true,
    focusVpc: { id: "vpcA", region: "eu-west-1" },
  });
  assert.ok(noLb.every((x) => x.label !== "ShieldTier"));
  // No balancer or distribution protection at all: one Shield of its own,
  // last row of the global box, unlit.
  const alone = detailIngressGroups(rows.filter((r) => r.id !== "shLb"), A, {
    tgwOpen: true,
    focusVpc: { id: "vpcA", region: "eu-west-1" },
  });
  const other = alone[alone.length - 1];
  assert.equal(other.id, shieldIngressId("Other"));
  assert.equal(other.container, "global");
  assert.equal(other.beside, undefined);
  assert.deepEqual(other.protects, []);
});

test("with no focus VPC only the global box shows", () => {
  const g = groupsFor(null);
  assert.ok(g.every((x) => x.container === "global"));
  assert.ok(g.some((x) => x.id === detailIngressId("CloudFront")));
});

test("a VPC enables the objects it lights and their protectors; none without a VPC", async () => {
  const { ingressEnabledFor } = await import("./detailIngress.ts");
  const g = groupsFor("vpcA");
  assert.equal(ingressEnabledFor(null, g).size, 0);
  const on = ingressEnabledFor({ kind: "Vpc", id: "vpcA", region: "eu-west-1" }, g);
  for (const id of [detailIngressId("LoadBalancer"), detailIngressId("ApiGateway"), detailIngressId("CloudFront"), detailIngressId("WafRegional"), shieldIngressId("LoadBalancer")]) {
    assert.ok(on.has(id), id);
  }
  // The global web ACL protects nothing on the page.
  assert.ok(!on.has(detailIngressId("WafGlobal")));
});
