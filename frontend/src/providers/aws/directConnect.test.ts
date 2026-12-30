import assert from "node:assert/strict";
import { test } from "node:test";

import type { Graph } from "../../types";
import { buildDirectConnect, DXGW_LABEL, dxOfPage, mergeNetworks, NETWORKS_ID, NOT_COLLECTED, sortDxs } from "./directConnect.ts";

const A = "111111111111";
const n = (id: string, label: string, properties: Record<string, unknown> = {}) => ({ id, label, properties });
const e = (source: string, target: string, type: string, properties: Record<string, unknown> = {}) => ({ id: `${source}-${type}-${target}`, source, target, type, properties });
const build = (nodes: unknown[], edges: unknown[], vpns: [string, string][] = []) =>
  buildDirectConnect({ nodes, edges } as unknown as Graph, (id) => id.replace("copy", "tgw"), vpns);
const link = (m: ReturnType<typeof build>, source: string, target: string) => m.links.find((l) => l.source === source && l.target === target);
const circuit = (id: string, location: string, extra = {}) => n(id, "DirectConnect", { directConnectId: id, location, accountId: A, state: "available", ...extra });

test("no Direct Connect data gives no table", () => {
  const m = build([n("v", "Vpc")], []);
  assert.deepEqual([m.objects, m.links], [[], []]);
});

test("circuits in one location are one object, with every circuit of a LAG counted", () => {
  const m = build([circuit("c1", "LOC1"), circuit("lag", "LOC1", { kind: "lag", circuitCount: 2, circuits: ["c2|two|down|10Gbps|dev"] }), circuit("c3", "LOC2")], []);
  const dx = m.objects.filter((o) => o.label === "DirectConnect");
  assert.deepEqual(dx.map((o) => [o.properties.name, o.properties.circuitCount]), [["LOC1", 3], ["LOC2", 1]]);
  assert.ok((dx[0].properties.connections as string[]).some((l) => l.includes("two") && l.includes("down")));
  assert.ok(link(m, NETWORKS_ID, dx[0].id) && link(m, NETWORKS_ID, dx[1].id));
});

test("a transit interface links its DX to the gateway, and the gateway to the owner's transit gateway", () => {
  const m = build(
    [
      circuit("c1", "LOC1"),
      n("vif", "DirectConnectVif", { vifId: "vif", connectionId: "c1", type: "transit" }),
      n("gw", DXGW_LABEL, { directConnectGatewayId: "gw", name: "gw", accountId: A, coreNetworks: ["net-1|" + A] }),
      n("tgw", "TransitGateway"),
      n("rt", "TgwRouteTable", { routes: ["10.0.0.0/8 GW:gw", "10.1.0.0/16 GW:vpc-1"] }),
    ],
    [e("c1", "vif", "HAS_VIF"), e("vif", "gw", "CONNECTS"), e("gw", "copy", "ASSOCIATES_WITH", { state: "associated", allowedPrefixes: "10.0.0.0/8" }), e("tgw", "rt", "HAS_ROUTE_TABLE")],
  );
  // The copy is not on the page, so the association is read by the owner's id.
  assert.ok(link(m, `dx|${A}|LOC1`, "gw"));
  const m2 = build(
    [n("gw", DXGW_LABEL, { directConnectGatewayId: "gw" }), n("copy", "TransitGateway"), n("tgw", "TransitGateway"), n("rt", "TgwRouteTable", { routes: ["10.0.0.0/8 GW:gw"] })],
    [e("gw", "copy", "ASSOCIATES_WITH"), e("tgw", "rt", "HAS_ROUTE_TABLE")],
  );
  assert.deepEqual(link(m2, "gw", "tgw")!.networks, [{ cidr: "10.0.0.0/8", unsure: false }]);
  assert.deepEqual(m.objects.find((o) => o.id === "gw")!.properties.cloudWan, [`net-1, account ${A}`]);
  // Known by its id only: it still shows, and says why.
  const bare = m2.objects.find((o) => o.id === "gw")!.properties;
  assert.equal(bare.name, "gw");
  assert.ok(String(bare.note).length > 0);
  // No circuit, so nothing to stand behind one.
  assert.ok(!m2.objects.some((o) => o.id === NETWORKS_ID));
});

test("a circuit of an account that is not collected is made from the interface on it", () => {
  const m = build([n("vif", "DirectConnectVif", { vifId: "vif", connectionId: "dxcon-x", type: "private", state: "never-seen" }), n("vgw", "VpnGateway", { vgwId: "vgw" })], [e("vif", "vgw", "CONNECTS")]);
  const ghost = m.objects.find((o) => o.id === "dx|uncollected|dxcon-x")!;
  assert.equal(ghost.properties.accountAlias, NOT_COLLECTED);
  assert.equal(ghost.properties.uncollected, true);
  assert.ok(link(m, ghost.id, "vgw"));
});

test("a VPN gateway's ranges are unsure beside a VPN, without the VPN's static routes", () => {
  const nodes = [
    circuit("c1", "LOC1"),
    n("vif", "DirectConnectVif", { vifId: "vif", connectionId: "c1", type: "private" }),
    n("vgw", "VpnGateway", { vgwId: "vgw" }),
    n("s", "Subnet", { routes: ["10.0.0.0/8 GW:vgw", "10.9.0.0/16 GW:vgw"] }),
  ];
  const edges = [e("vif", "vgw", "CONNECTS")];
  const dx = `dx|${A}|LOC1`;
  assert.deepEqual(link(build(nodes, edges), dx, "vgw")!.networks.map((x) => x.unsure), [false, false]);
  const vpn = build([...nodes, n("vpn", "VpnConnection", { vpnId: "vpn", vpnRoutes: ["10.9.0.0/16 available"] })], [...edges, e("vpn", "vgw", "CONNECTS")]);
  assert.deepEqual(link(vpn, dx, "vgw")!.networks, [{ cidr: "10.0.0.0/8", unsure: true }]);
});

test("a VPN runs over a public interface that advertises its customer gateway's address", () => {
  const nodes = (address: string) => [
    circuit("c1", "LOC1"),
    n("vif", "DirectConnectVif", { vifId: "vif", connectionId: "c1", type: "public", advertisedPrefixes: ["198.51.100.0/24"] }),
    n("cgw", "CustomerGateway", { ipAddress: address }),
    n("vpn", "VpnConnection", { vpnId: "vpn" }),
    n("tgw", "TransitGateway"),
  ];
  const edges = [e("c1", "vif", "HAS_VIF"), e("vpn", "cgw", "USES")];
  const dx = `dx|${A}|LOC1`;
  assert.deepEqual(link(build(nodes("198.51.100.7"), edges, [["tgw", "vpn"]]), dx, "tgw")!.carries, ["cgw"]);
  assert.equal(link(build(nodes("203.0.113.7"), edges, [["tgw", "vpn"]]), dx, "tgw"), undefined);
});

test("a certain range wins over the same unsure one", () => {
  assert.deepEqual(mergeNetworks([{ cidr: "10.0.0.0/8", unsure: true }, { cidr: "10.0.0.0/8", unsure: false }]), [{ cidr: "10.0.0.0/8", unsure: false }]);
});

test("a page shows what its gateways reach, and the account's own objects", () => {
  const links = [
    { source: NETWORKS_ID, target: "dx1" },
    { source: NETWORKS_ID, target: "dx2" },
    { source: "dx1", target: "gw" },
    { source: "gw", target: "tgw" },
    { source: "dx2", target: "vgw" },
  ];
  assert.deepEqual([...dxOfPage(new Set(["tgw"]), [], links)].sort(), ["dx1", "gw", NETWORKS_ID].sort());
  assert.ok(dxOfPage(new Set(), ["dx2"], links).has("dx2"));
  assert.equal(dxOfPage(new Set(["other"]), [], links).size, 0);
});

test("DXs of one account and region stand together", () => {
  const row = (id: string, account: string, region: string) => ({ id, kind: "DirectConnect", account, region, name: id });
  assert.deepEqual(sortDxs([row("c", "b", "r1"), row("b", "a", "r2"), row("a", "a", "r1")]).map((r) => r.id), ["a", "b", "c"]);
});

test("a VPN over a transit interface adds its ranges to the gateway its attachment names", () => {
  const nodes = [
    n("gw1", "DirectConnectGateway", { directConnectGatewayId: "gw1", name: "one", accountId: A }),
    n("gw2", "DirectConnectGateway", { directConnectGatewayId: "gw2", name: "two", accountId: A }),
    n("tgw", "TransitGateway"),
    n("att", "TransitGatewayAttachment", { resourceId: "gw2" }),
    n("cgw", "CustomerGateway"),
    n("vpn", "VpnConnection", { vpnId: "vpn", name: "private-vpn", transportAttachmentId: "att", vpnRoutes: ["10.9.0.0/16 available"] }),
    n("rt", "TgwRouteTable", { routes: ["10.8.0.0/16 GW:vpn"] }),
  ];
  const edges = [e("gw1", "tgw", "ASSOCIATES_WITH"), e("gw2", "tgw", "ASSOCIATES_WITH"), e("vpn", "cgw", "USES"), e("tgw", "rt", "HAS_ROUTE_TABLE")];
  const m = build(nodes, edges, [["tgw", "vpn"]]);
  assert.deepEqual(link(m, "gw1", "tgw")!.networks, []);
  assert.deepEqual(link(m, "gw2", "tgw")!.networks.map((x) => x.cidr), ["10.8.0.0/16", "10.9.0.0/16"]);
  assert.deepEqual(m.gatewayDetails.get("cgw")!.directConnect, ["VPN private-vpn runs over two"]);
});

test("a gateway nobody may read says so, and keeps its link", () => {
  const m = build([n("gw", "DirectConnectGateway", { directConnectGatewayId: "gw" }), n("tgw", "TransitGateway")], [e("gw", "tgw", "ASSOCIATES_WITH")]);
  const p = m.objects.find((o) => o.id === "gw")!.properties;
  assert.deepEqual([p.name, p.accountAlias], ["gw", "Account not known"]);
  assert.match(String(p.note), /Only this gateway's id is known/);
  assert.ok(link(m, "gw", "tgw"));
});
