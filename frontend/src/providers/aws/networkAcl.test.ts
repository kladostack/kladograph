import assert from "node:assert/strict";
import { test } from "node:test";

import type { Graph, GraphNode } from "../../types.ts";
import { aclKind, buildNetworkAcls, ruleTraffic } from "./networkAcl.ts";

const n = (id: string, label: string, properties: Record<string, unknown> = {}): GraphNode => ({ id, label, properties });
const uses = (subnet: string, acl: string) => ({ id: `${subnet}-${acl}`, type: "USES_NETWORK_ACL", source: subnet, target: acl, properties: {} });
const entry = (ruleNumber: number, action: string, egress: boolean, rest: Record<string, unknown> = {}) => ({ ruleNumber, action, egress, protocol: "-1", cidr: "0.0.0.0/0", ...rest });

const graph: Graph = {
  nodes: [
    n("s10", "Subnet", { name: "private-10", cidr: "10.0.10.0/24" }),
    n("s2", "Subnet", { name: "public-2", cidr: "10.0.2.0/24", public: true }),
    n("s3", "Subnet", { subnetId: "subnet-3" }),
    n("s4", "Subnet", { name: "private-9" }),
    n("custom", "NetworkAcl", {
      networkAclId: "acl-1",
      name: "app-tier",
      entries: [
        entry(32767, "deny", false),
        entry(200, "deny", false, { protocol: "6", fromPort: 22, toPort: 22 }),
        entry(100, "allow", false, { protocol: "6", fromPort: 443, toPort: 443, cidr: "10.0.0.0/8" }),
        entry(100, "allow", true),
        entry(32768, "deny", true, { cidr: "::/0" }),
      ],
    }),
    n("default", "NetworkAcl", { networkAclId: "acl-2", isDefault: true }),
  ],
  edges: [uses("s10", "custom"), uses("s2", "custom"), uses("s4", "custom"), uses("s3", "default"), uses("gone", "custom"), uses("s3", "gone")],
};

test("a graph with no network ACL gives an empty index", () => {
  assert.equal(buildNetworkAcls({ nodes: [n("s1", "Subnet")], edges: [uses("s1", "custom")] }).size, 0);
});

test("each subnet finds its ACL, and the ACL its subnets by name", () => {
  const acls = buildNetworkAcls(graph);
  assert.deepEqual([...acls.keys()].sort(), ["s10", "s2", "s3", "s4"]);
  const custom = acls.get("s10")!;
  assert.equal(custom, acls.get("s2"));
  assert.deepEqual(custom.subnets.map((s) => [s.name, s.isPublic]), [["private-9", false], ["private-10", false], ["public-2", true]]);
  assert.deepEqual([custom.name, custom.aclId, aclKind(custom)], ["app-tier", "acl-1", "custom"]);
  // With no Name tag, the provider's id is the name, for an ACL and a subnet.
  const plain = acls.get("s3")!;
  assert.deepEqual([plain.name, aclKind(plain), plain.subnets[0].name], ["acl-2", "default", "subnet-3"]);
  assert.deepEqual([plain.ingress, plain.egress], [[], []]);
});

test("the rules are split by direction, in number order, with the final deny last", () => {
  const { ingress, egress } = buildNetworkAcls(graph).get("s10")!;
  assert.deepEqual(ingress.map((r) => [r.number, r.allow, r.traffic, r.cidr, r.meaning]), [
    ["100", true, "TCP 443", "10.0.0.0/8", undefined],
    ["200", false, "TCP 22", "0.0.0.0/0", "anywhere"],
    ["*", false, "all traffic", "0.0.0.0/0", "everything else"],
  ]);
  // The IPv6 final deny has the next number up.
  assert.deepEqual(egress.map((r) => [r.number, r.last]), [["100", false], ["*", true]]);
});

test("traffic in plain words", () => {
  const cases: [Record<string, unknown>, string][] = [
    [{ protocol: "-1" }, "all traffic"],
    [{ protocol: "6", fromPort: 0, toPort: 65535 }, "TCP all ports"],
    [{ protocol: "6" }, "TCP all ports"],
    [{ protocol: "17", fromPort: 53, toPort: 53 }, "UDP 53"],
    [{ protocol: "6", fromPort: 1024, toPort: 65535 }, "TCP 1024-65535"],
    [{ protocol: "50" }, "ESP"],
    [{ protocol: 47 }, "GRE"],
    [{ protocol: "99" }, "protocol 99"],
    [{ protocol: "1", icmpType: -1, icmpCode: -1 }, "ICMP all types"],
    [{ protocol: "1", icmpType: 8, icmpCode: -1 }, "ICMP echo request"],
    [{ protocol: "1", icmpType: 3, icmpCode: 4 }, "ICMP fragmentation needed"],
    [{ protocol: "1", icmpType: 13, icmpCode: -1 }, "ICMP type 13"],
    [{ protocol: "58", icmpType: 1, icmpCode: 4 }, "ICMPv6 type 1 code 4"],
  ];
  for (const [rule, text] of cases) assert.equal(ruleTraffic(rule), text);
});
