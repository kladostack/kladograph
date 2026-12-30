import type { ElementDefinition } from "cytoscape";
import type { Graph, GraphEdge, GraphNode } from "../../types";
import { buildDirectConnect, DX_LABEL, DX_LINK, DX_TABLE_LABELS, DXGW_LABEL } from "./directConnect";
import { buildNetworkAcls } from "./networkAcl";

// Backend labels that are never rendered as their own nodes. Account/backend AZ
// are folded away; per-VPC AZ boxes are synthesized below. Transit gateway
// attachments become direct TGW->VPC/VPN edges.
// A network ACL is an object of its subnets, drawn by securityObjects.ts. A
// Direct Connect virtual interface only links a circuit to what it reaches.
const HIDDEN_LABELS = new Set([
  "Account",
  "AvailabilityZone",
  "TransitGatewayAttachment",
  "NetworkAcl",
  "DirectConnectVif",
]);

// Ingress tiers that can sit under Shield, with the tier title the panel shows.
const SHIELD_TIERS: Record<string, string> = { LoadBalancer: "Load Balancers", CloudFront: "CloudFront" };
// A Shield protection of a resource with no ingress tier (a Route 53 zone,
// an Elastic IP, ...): only the account view shows it.
const SHIELD_OTHER = "Other";

// Gateways drawn as overview trays, one rack per type, and as packages once a
// TGW is focused. TopologyGraph keeps the zone membership; here they need a
// chip-style label for that focused package.
const RACK_MOD_LABELS = new Set([
  "CustomerGateway",
  "VpnGateway",
]);

// Only backbone/connectivity relationships are drawn as edges. Containment
// (Region/VPC/AZ nesting and IGW/NAT living inside a VPC) carries the rest, and
// per-subnet/TGW routing is shown in the detail window instead of as edges. This
// keeps the canvas to a single link between any two directly-related objects.
// HAS_ROUTE_TABLE (TGW -> route table) is an always-on backbone link.
const EDGE_TYPES = new Set(["PEERS_WITH", "USES", "CONNECTS", "HAS_ROUTE_TABLE"]);

// Edges hidden by default and only revealed while a related node is selected
// (subnet routing, VPC peering). EGRESS_TO/INGRESS_TO are directional and must
// keep both directions on the same node pair, so they bypass the pair de-dup.
const REVEAL_TYPES = new Set(["ROUTES_TO", "VPC_PEERS_WITH"]);
const DIRECTED_REVEAL_TYPES = new Set(["EGRESS_TO", "INGRESS_TO"]);

// Higher wins when several relationships collapse onto the same node pair.
const EDGE_PRIORITY: Record<string, number> = {
  PEERS_WITH: 5,
  ATTACHES: 4,
  CONNECTS: 3,
  HAS_ROUTE_TABLE: 3,
  USES: 2,
  VPC_PEERS_WITH: 2,
  ROUTES_TO: 1,
};

function tgwLabel(node: GraphNode): string {
  // TGWs have no Name tag and their resource id is not meaningful to users (a
  // shared TGW is stored per account), so label with "account-alias(region)" and
  // the shared/standalone mode instead. Owner account is shown in the detail window.
  const p = node.properties;
  const lines: string[] = [];
  const alias =
    (p["accountAlias"] as string) || (p["ownerAlias"] as string) || (p["accountId"] as string) || "";
  const region = (p["region"] as string) || "";
  const context = alias && region ? `${alias}(${region})` : region || alias;
  if (context) lines.push(context);
  const mode = p["mode"] as string | undefined;
  if (mode) lines.push(mode);
  if (lines.length === 0) lines.push(nameOrId(node));
  return lines.join("\n");
}

// Provider resource-id properties, in preference order. These names are AWS.
// A later cloud adds its own id properties here instead of a second helper.
const RESOURCE_ID_KEYS = ["lbArn", "subnetId", "vpcId", "natId", "tgwId", "routeTableId", "igwId", "vgwId", "cgwId", "vpnId"];

function resourceId(node: GraphNode): string {
  for (const key of RESOURCE_ID_KEYS) {
    const value = node.properties[key];
    if (typeof value === "string" && value.length > 0) return value;
  }
  return node.id;
}

function nameOrId(node: GraphNode): string {
  const name = node.properties["name"];
  if (typeof name === "string" && name.length > 0) return name;
  // Graph id is account-scoped for shareable resources. Show the provider id.
  return resourceId(node);
}

// Label printed INSIDE the chip body on the chipset overview (no icon, no
// external label there), stacked as: account alias / region / (shared|standalone).
function tgwChipLabel(node: GraphNode): string {
  const p = node.properties;
  const alias =
    (p["accountAlias"] as string) || (p["ownerAlias"] as string) || (p["accountId"] as string) || "";
  const region = (p["region"] as string) || "";
  const mode = p["mode"] as string | undefined;
  const lines = [alias || nameOrId(node)];
  if (region) lines.push(region);
  if (mode) lines.push(`(${mode})`);
  return lines.join("\n");
}

// Label printed INSIDE a racked gateway module, built like a chip's: the name on
// top, then whatever identifies the box underneath. Overview Customer Gateways
// do not use this — that rack prints the name alone.
function modChipLabel(node: GraphNode): string {
  const name = node.properties["name"];
  const named = typeof name === "string" && name.length > 0;
  const lines = [named ? name : resourceId(node)];
  const ip = node.properties["ipAddress"];
  if (typeof ip === "string" && ip) lines.push(ip);
  else if (named) lines.push(resourceId(node));
  return lines.join("\n");
}

// Account-owned name for each `tgwId`. A shared copy often has no Name tag;
// the overview row and the Accounts line both borrow this one.
export function ownedTgwNames(nodes: GraphNode[]): Map<string, string> {
  const names = new Map<string, string>();
  for (const n of nodes) {
    if (n.label !== "TransitGateway" || n.properties["mode"] !== "standalone") continue;
    const tgwId = n.properties["tgwId"];
    if (typeof tgwId !== "string" || !tgwId || names.has(tgwId)) continue;
    const name = n.properties["name"];
    if (typeof name === "string" && name.length > 0) names.set(tgwId, name);
  }
  return names;
}

// The overview transit-gateway row (`trayLabel`). Name on this node, or the
// account-owned copy's name when this one is shared and unnamed. The id is
// `nameOrId`: the provider id, never `<account>::<tgwId>`.
export function overviewTgwLabel(node: GraphNode, ownedNames: ReadonlyMap<string, string>): string {
  if (node.properties["mode"] === "shared") {
    const tgwId = node.properties["tgwId"];
    const owned = typeof tgwId === "string" ? ownedNames.get(tgwId) : undefined;
    if (owned) return owned;
  }
  return nameOrId(node);
}

export interface AccountListItem {
  id: string;
  name: string;
  shared: boolean;
}

// One entry per account with a transit gateway or a VPCs-only card, for the
// toolbar search. A pick opens that account's account view.
export interface AccountSearchItem {
  accountId: string;
  name: string;
}

// Accounts with VPCs and no transit gateway at all, owned or shared: each one
// is a card on the overview's VPCs-only tier, one region card per region its
// VPCs are in. A VPC counts once it has a subnet, so the minimal VPC node a
// peering adds for an account that was never scanned does not make a card.
export const VPC_PORT_LABEL = "VpcPort";
// The port's height: the region card's body under its pill.
export const VPC_PORT_H = 10;

export function vpcPortId(accountId: string, region: string): string {
  return `vpcport::${accountId}::${region}`;
}

// account id -> region -> the ids of its VPCs there.
export function vpcOnlyAccounts(graph: Graph): Map<string, Map<string, Set<string>>> {
  const withTgw = new Set<string>();
  for (const n of graph.nodes) {
    const id = n.properties["accountId"];
    if (n.label === "TransitGateway" && typeof id === "string") withTgw.add(id);
  }
  const vpcs = new Map(graph.nodes.filter((n) => n.label === "Vpc").map((n) => [n.id, n]));
  const out = new Map<string, Map<string, Set<string>>>();
  for (const e of graph.edges) {
    if (e.type !== "HAS_SUBNET") continue;
    const vpc = vpcs.get(e.source);
    const accountId = vpc?.properties["accountId"];
    const region = vpc?.properties["region"];
    if (typeof accountId !== "string" || !accountId || withTgw.has(accountId)) continue;
    if (typeof region !== "string" || !region) continue;
    if (!out.has(accountId)) out.set(accountId, new Map());
    const regions = out.get(accountId)!;
    if (!regions.has(region)) regions.set(region, new Set());
    regions.get(region)!.add(e.source);
  }
  return out;
}

export function buildAccountSearchList(graph: Graph): AccountSearchItem[] {
  const names = new Map<string, string>();
  for (const n of graph.nodes) {
    const id = n.properties["accountId"];
    const name = n.properties["name"];
    if (n.label === "Account" && typeof id === "string" && typeof name === "string" && name) names.set(id, name);
  }
  const aliases = new Map<string, string>();
  for (const node of graph.nodes) {
    if (node.label !== "TransitGateway") continue;
    const p = node.properties;
    const accountId = p["accountId"];
    if (typeof accountId !== "string" || !accountId) continue;
    const alias = (p["accountAlias"] as string) || aliases.get(accountId) || "";
    aliases.set(accountId, alias);
  }
  for (const accountId of vpcOnlyAccounts(graph).keys()) if (!aliases.has(accountId)) aliases.set(accountId, "");
  return [...aliases.entries()]
    .map(([accountId, alias]) => ({ accountId, name: names.get(accountId) || alias || accountId }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.accountId.localeCompare(b.accountId));
}

// Every account in the graph, for the custom-filter picker. `shared` marks the
// accounts on a tier the filter narrows: a shared transit gateway, or VPCs-only.
// Labels that only hold others: a map of nothing else has no resources yet.
const HOLDER_LABELS = new Set(["Account", "Region", "AvailabilityZone"]);

export function hasResources(graph: Graph): boolean {
  return graph.nodes.some((n) => !HOLDER_LABELS.has(n.label));
}

export function buildAccountList(graph: Graph): AccountListItem[] {
  const byId = new Map<string, AccountListItem>();
  const add = (id: unknown, name: unknown) => {
    if (typeof id !== "string" || !id) return;
    const cur = byId.get(id);
    const label = typeof name === "string" && name ? name : "";
    if (!cur) byId.set(id, { id, name: label || id, shared: false });
    else if (label && cur.name === id) cur.name = label;
  };
  for (const n of graph.nodes) {
    if (n.label === "Account") add(n.properties["accountId"], n.properties["name"]);
  }
  for (const n of graph.nodes) {
    if (n.label !== "TransitGateway" || n.properties["mode"] !== "shared") continue;
    const id = n.properties["accountId"];
    add(id, n.properties["accountAlias"]);
    const item = typeof id === "string" ? byId.get(id) : undefined;
    if (item) item.shared = true;
  }
  // The filter narrows the VPCs-only tier the same way.
  for (const id of vpcOnlyAccounts(graph).keys()) {
    add(id, "");
    byId.get(id)!.shared = true;
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

// A TGW route table is labelled by its route-table name (tag) or its
// real resource id, never the account-scoped nodeId.
function routeTableLabel(node: GraphNode): string {
  const p = node.properties;
  const name = p["name"];
  if (typeof name === "string" && name) return name;
  const rtb = p["routeTableId"];
  return typeof rtb === "string" && rtb ? rtb : node.id;
}

function asStringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

// Append the target resource's name to each "<cidr> GW:<target-id>" route line
// (e.g. "10.0.0.0/16 GW:vpc-0a8... (EKS-VPC)") when we have a name for that id.
// The id after "GW:" is looked up in the graph's node-name map; targets without a
// known name (TGW ids, local, prefix lists) are left unchanged.
function enrichRoutes(routes: string[], nameById: Map<string, string>): string[] {
  const marker = " GW:";
  return routes.map((line) => {
    const idx = line.indexOf(marker);
    if (idx === -1) return line;
    const target = line.slice(idx + marker.length).trim();
    const name = nameById.get(target);
    return name ? `${line} (${name})` : line;
  });
}

function azBoxId(vpcId: string, az: string): string {
  return `az::${vpcId}::${az}`;
}

/**
 * Build Cytoscape elements with the container hierarchy
 *   Region -> VPC -> AZ (per VPC) -> Subnet
 * IGW nests inside its VPC and NAT inside its subnet's AZ box, so collapsing a
 * VPC hides absolutely everything under it. TGW/VPN/gateways stay top-level and
 * are linked by backbone edges only (TGW->VPC attachment chains are collapsed to
 * a single ATTACHES edge; TGW<->TGW peering kept as PEERS_WITH).
 */
export function toElements(graph: Graph): ElementDefinition[] {
  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
  const labelOf = (id: string) => nodeById.get(id)?.label;

  // Resource id -> display name, used to annotate route targets (peer VPC, NAT,
  // IGW, VPN gateway, ...) in the detail window. Built from every collected node
  // so names filled in by other accounts' scans are still resolved.
  const nameById = new Map<string, string>();
  for (const n of graph.nodes) {
    const nm = n.properties["name"];
    if (typeof nm === "string" && nm) nameById.set(n.id, nm);
  }

  // --- attachment chains: TGW -> attachment -> (VPC | VPN) ---
  const attToTgw = new Map<string, string>();
  const attToVpc = new Map<string, string>();
  const attToVpn = new Map<string, string>();
  for (const e of graph.edges) {
    if (e.type === "HAS_ATTACHMENT") attToTgw.set(e.target, e.source);
    if (e.type === "ATTACHES" && labelOf(e.source) === "TransitGatewayAttachment") {
      if (labelOf(e.target) === "Vpc") attToVpc.set(e.source, e.target);
      if (labelOf(e.target) === "VpnConnection") attToVpn.set(e.source, e.target);
    }
  }

  const tgwToVpcs = new Map<string, Set<string>>();
  const vpcToTgws = new Map<string, Set<string>>();
  const tgwVpnEdges: [string, string][] = [];
  for (const [att, tgw] of attToTgw) {
    const vpc = attToVpc.get(att);
    if (vpc) {
      if (!tgwToVpcs.has(tgw)) tgwToVpcs.set(tgw, new Set());
      tgwToVpcs.get(tgw)!.add(vpc);
      if (!vpcToTgws.has(vpc)) vpcToTgws.set(vpc, new Set());
      vpcToTgws.get(vpc)!.add(tgw);
    }
    const vpn = attToVpn.get(att);
    if (vpn) tgwVpnEdges.push([tgw, vpn]);
  }

  // --- containment lookups ---
  const subnetToVpc = new Map<string, string>();
  const igwToVpc = new Map<string, string>();
  const natToSubnet = new Map<string, string>();
  // TGW route table -> its owning (logical) TGW, used to show a table only while
  // its transit gateway is expanded.
  const rtToTgw = new Map<string, string>();
  // A VPN gateway does not store an account. The VPC it attaches to does, and
  // that is what the overview tray groups it by.
  const gatewayVpc = new Map<string, string>();
  for (const e of graph.edges) {
    if (e.type === "HAS_SUBNET") subnetToVpc.set(e.target, e.source);
    if (e.type === "HAS_IGW") igwToVpc.set(e.target, e.source);
    if (e.type === "HAS_NATGW") natToSubnet.set(e.target, e.source);
    if (e.type === "HAS_ROUTE_TABLE") rtToTgw.set(e.target, e.source);
    if (e.type === "ATTACHES") {
      const src = nodeById.get(e.source);
      const tgt = nodeById.get(e.target);
      if (
        src &&
        tgt?.label === "Vpc" &&
        src.label === "VpnGateway"
      ) {
        gatewayVpc.set(e.source, e.target);
      }
    }
  }
  const aliasByAccount = new Map<string, string>();
  for (const n of graph.nodes) {
    const id = n.properties["accountId"];
    const alias = n.properties["accountAlias"];
    if (typeof id === "string" && typeof alias === "string" && alias && alias !== id) {
      aliasByAccount.set(id, alias);
    }
  }
  // An account's display name: its Account node's name, else an alias a TGW
  // carries, else the id. A peer VPC of another account shows it.
  const accountName = new Map<string, string>(aliasByAccount);
  for (const n of graph.nodes) {
    const name = n.properties["name"];
    if (n.label === "Account" && typeof name === "string" && name && name !== n.id) accountName.set(n.id, name);
  }
  const withGatewayLocation = (node: GraphNode): GraphNode => {
    if (node.label !== "VpnGateway") return node;
    const vpc = nodeById.get(gatewayVpc.get(node.id) ?? "");
    const accountId = vpc?.properties["accountId"];
    const region = vpc?.properties["region"];
    const accountAlias = typeof accountId === "string" ? aliasByAccount.get(accountId) : undefined;
    if (!accountId && !region && !accountAlias) return node;
    return {
      ...node,
      properties: {
        ...node.properties,
        ...(typeof accountId === "string" ? { accountId } : {}),
        ...(accountAlias ? { accountAlias } : {}),
        ...(typeof region === "string" ? { region } : {}),
      },
    };
  };

  const azOfSubnet = (subnetId: string) => nodeById.get(subnetId)?.properties["az"] as string | undefined;

  // Subnet CIDRs behind each load balancer. The panel reads these; the edges
  // themselves are not drawn (the overview wires the balancer card instead).
  const lbSubnetCidrs = new Map<string, string[]>();
  for (const e of graph.edges) {
    if (e.type !== "HAS_LOAD_BALANCER") continue;
    const subnet = nodeById.get(e.source);
    const lb = nodeById.get(e.target);
    if (subnet?.label !== "Subnet" || lb?.label !== "LoadBalancer") continue;
    const cidr = subnet.properties["cidr"];
    if (typeof cidr !== "string" || !cidr) continue;
    const list = lbSubnetCidrs.get(lb.id) ?? [];
    list.push(cidr);
    lbSubnetCidrs.set(lb.id, list);
  }
  for (const list of lbSubnetCidrs.values()) list.sort();
  // The subnets each load balancer has an interface in (the account view's
  // subnet lighting).
  const lbSubnets = new Map<string, string[]>();
  for (const e of graph.edges) {
    if (e.type !== "HAS_LOAD_BALANCER") continue;
    if (nodeById.get(e.source)?.label !== "Subnet" || nodeById.get(e.target)?.label !== "LoadBalancer") continue;
    lbSubnets.set(e.target, [...(lbSubnets.get(e.target) ?? []), e.source]);
  }
  // The VPC each load balancer is in (the account view's ingress column).
  const lbVpc = new Map<string, string>();
  for (const e of graph.edges) {
    if (e.type !== "HAS_LOAD_BALANCER") continue;
    if (nodeById.get(e.source)?.label === "Vpc" && nodeById.get(e.target)?.label === "LoadBalancer") lbVpc.set(e.target, e.source);
  }
  // The VPCs a private API gateway is reached from (its interface endpoints).
  const apiVpcs = new Map<string, string[]>();
  for (const e of graph.edges) {
    if (e.type !== "HAS_API_GATEWAY") continue;
    if (nodeById.get(e.source)?.label !== "Vpc") continue;
    apiVpcs.set(e.target, [...(apiVpcs.get(e.target) ?? []), e.source]);
  }

  // What protects what. The links are not drawn; the panel reads these, and
  // one Shield object stands for every protection on its tier.
  const webAclOf = new Map<string, string>();
  const shieldOf = new Map<string, string>();
  const aclResources = new Map<string, string[]>();
  const aclTargets = new Map<string, string[]>();
  const apiBalancers = new Map<string, string[]>();
  const shieldTiers = new Map<string, { accountId: string; tier: string; ids: Set<string>; rows: Record<string, unknown>[]; plan: GraphNode }>();
  for (const e of graph.edges) {
    if (e.type === "INTEGRATES_WITH") {
      apiBalancers.set(e.source, [...(apiBalancers.get(e.source) ?? []), nameById.get(e.target) ?? e.target]);
    }
    if (e.type !== "PROTECTS") continue;
    const source = nodeById.get(e.source);
    const target = nodeById.get(e.target);
    if (!source || !target) continue;
    const targetName = nameById.get(target.id) ?? target.id;
    const sourceName = nameById.get(source.id) ?? source.id;
    if (source.label === "WafWebAcl") {
      webAclOf.set(target.id, sourceName);
      aclResources.set(source.id, [...(aclResources.get(source.id) ?? []), targetName]);
      aclTargets.set(source.id, [...(aclTargets.get(source.id) ?? []), target.id]);
      continue;
    }
    const tier = SHIELD_TIERS[target.label];
    const accountId = source.properties["accountId"];
    if (source.label !== "ShieldProtection" || !tier || typeof accountId !== "string") continue;
    shieldOf.set(target.id, sourceName);
    const key = `shield|${accountId}|${target.label}`;
    const group = shieldTiers.get(key) ?? { accountId, tier: target.label, ids: new Set<string>(), rows: [], plan: source };
    group.ids.add(target.id);
    group.rows.push({
      name: sourceName,
      resource: targetName,
      protectionId: source.properties["protectionId"],
      l7AutoResponse: source.properties["l7AutoResponse"],
      healthCheckCount: source.properties["healthCheckCount"],
    });
    shieldTiers.set(key, group);
  }
  // A protection whose resource is not on the map (no PROTECTS edge) joins
  // its account's Shield object of the kind its ARN names, or Other. It is
  // listed, never in `protectedIds`: the account view shows it unlit.
  const guarded = new Set(graph.edges.filter((e) => e.type === "PROTECTS").map((e) => e.source));
  for (const node of graph.nodes) {
    if (node.label !== "ShieldProtection" || guarded.has(node.id)) continue;
    const accountId = node.properties["accountId"];
    if (typeof accountId !== "string") continue;
    const arn = String(node.properties["resourceArn"] ?? "");
    const tier = arn.includes(":elasticloadbalancing:") ? "LoadBalancer" : arn.includes(":cloudfront:") ? "CloudFront" : SHIELD_OTHER;
    const key = `shield|${accountId}|${tier}`;
    const group = shieldTiers.get(key) ?? { accountId, tier, ids: new Set<string>(), rows: [], plan: node };
    group.rows.push({
      name: nameById.get(node.id) ?? node.id,
      resource: arn || "not on the map",
      protectionId: node.properties["protectionId"],
      l7AutoResponse: node.properties["l7AutoResponse"],
      healthCheckCount: node.properties["healthCheckCount"],
    });
    shieldTiers.set(key, group);
  }
  const protectionProps = (id: string) => ({
    ...(webAclOf.has(id) ? { webAclName: webAclOf.get(id) } : {}),
    ...(shieldOf.has(id) ? { shieldProtection: shieldOf.get(id) } : {}),
    ...(apiBalancers.has(id) ? { integratedLoadBalancers: (apiBalancers.get(id) ?? []).sort().join(", ") } : {}),
  });
  const parentBoxForSubnet = (subnetId: string): string | undefined => {
    const vpcId = subnetToVpc.get(subnetId);
    if (!vpcId) return undefined;
    const az = azOfSubnet(subnetId);
    return az ? azBoxId(vpcId, az) : vpcId;
  };

  // --- region membership + standalone tracking ---
  const regionAttachedTgws = new Map<string, Set<string>>();
  const regionHasStandalone = new Map<string, boolean>();
  const vpcRegion = new Map<string, string>();
  for (const n of graph.nodes) {
    if (n.label !== "Vpc") continue;
    const region = n.properties["region"] as string | undefined;
    if (!region) continue;
    vpcRegion.set(n.id, region);
    if (!regionAttachedTgws.has(region)) regionAttachedTgws.set(region, new Set());
    const tgws = vpcToTgws.get(n.id);
    if (tgws && tgws.size > 0) tgws.forEach((t) => regionAttachedTgws.get(region)!.add(t));
    else regionHasStandalone.set(region, true);
  }

  // Region ids that actually exist as nodes (so we never set a VPC's parent to a
  // missing region, e.g. a peer VPC in an unscanned region).
  const regionIds = new Set(graph.nodes.filter((n) => n.label === "Region").map((n) => n.id));

  // Per-VPC list of "subnet-name -> cidr" for the VPC detail window.
  const vpcSubnets = new Map<string, string[]>();
  for (const n of graph.nodes) {
    if (n.label !== "Subnet") continue;
    const vpcId = subnetToVpc.get(n.id);
    if (!vpcId) continue;
    const cidr = (n.properties["cidr"] as string) ?? "";
    const entry = `${nameOrId(n)} \u2192 ${cidr}`.trim();
    if (!vpcSubnets.has(vpcId)) vpcSubnets.set(vpcId, []);
    vpcSubnets.get(vpcId)!.push(entry);
  }

  // A shared TGW is this account's view of a TGW owned by another account, so the
  // same AWS `tgwId` exists once per account. Map "<tgwId>@<account>" -> node id to
  // find the OWNER's copy of a shared TGW (its "parent"), which is what the
  // board wires a shared copy to. Matching on properties rather than
  // rebuilding the backend's node-id format keeps the two decoupled.
  const tgwCopyByAccount = new Map<string, string>();
  // Shared overview rows borrow the account-owned name. Match on tgwId, not
  // the account-scoped node id. An empty owner name leaves the id fallback.
  const standaloneTgwName = ownedTgwNames(graph.nodes);
  for (const n of graph.nodes) {
    if (n.label !== "TransitGateway") continue;
    const tgwId = n.properties["tgwId"];
    const account = n.properties["accountId"];
    if (typeof tgwId === "string" && tgwId && typeof account === "string" && account) {
      tgwCopyByAccount.set(`${tgwId}@${account}`, n.id);
    }
  }
  const parentTgwOf = (n: GraphNode): string | undefined => {
    if ((n.properties["mode"] as string) !== "shared") return undefined;
    const tgwId = n.properties["tgwId"] as string | undefined;
    const owner = n.properties["ownerAccountId"] as string | undefined;
    if (!tgwId || !owner) return undefined;
    const parent = tgwCopyByAccount.get(`${tgwId}@${owner}`);
    return parent && parent !== n.id ? parent : undefined;
  };

  // Attachments are recorded on the copy of the TGW that lives in the attached
  // resource's account, but the gateway hangs off the TGW itself: every link into
  // the TGW zone is pulled onto the owner's copy, and the other accounts' copies
  // reach it over the ownership link.
  const masterTgw = (id: string) => {
    const n = nodeById.get(id);
    if (!n || n.label !== "TransitGateway") return id;
    return parentTgwOf(n) ?? id;
  };
  const dx = buildDirectConnect(graph, masterTgw, tgwVpnEdges);
  const withDirectConnect = (node: GraphNode): GraphNode => {
    const details = dx.gatewayDetails.get(node.id);
    return details ? { ...node, properties: { ...node.properties, ...details } } : node;
  };

  // Which ACL each subnet uses, and the VPCs that keep room for the object.
  const acls = buildNetworkAcls(graph);
  const aclVpcs = new Set([...acls.keys()].map((id) => subnetToVpc.get(id)));
  const groupCount = (n: GraphNode) => Number(n.properties["securityGroupCount"] ?? 0);

  const elements: ElementDefinition[] = [];
  const azBoxes = new Map<string, { vpcId: string; az: string }>();
  const registerAzBox = (vpcId: string, az: string) => {
    azBoxes.set(azBoxId(vpcId, az), { vpcId, az });
  };

  // --- nodes ---
  for (const node of graph.nodes) {
    // The DX table's objects are built from several nodes each, below.
    if (HIDDEN_LABELS.has(node.label) || node.label === DX_LABEL || node.label === DXGW_LABEL) continue;

    if (node.label === "Region") {
      elements.push({
        data: {
          id: node.id,
          nodeLabel: "Region",
          displayLabel: nameOrId(node),
          attachedTgws: Array.from(regionAttachedTgws.get(node.id) ?? []),
          hasStandalone: regionHasStandalone.get(node.id) ?? false,
          node,
        },
        classes: "Region",
      });
      continue;
    }

    if (node.label === "Vpc") {
      const cidrs = asStringList(node.properties["cidrs"]);
      const label = [nameOrId(node), cidrs.join("  ")].filter(Boolean).join("\n");
      const region = vpcRegion.get(node.id);
      const augmented: GraphNode = {
        ...node,
        properties: { ...node.properties, subnets: vpcSubnets.get(node.id) ?? [] },
      };
      elements.push({
        data: {
          id: node.id,
          nodeLabel: "Vpc",
          displayLabel: label,
          parent: region && regionIds.has(region) ? region : undefined,
          collapsed: true,
          // The logical TGWs this VPC is attached to; a VPC is only shown while
          // one of these is expanded, so a region never displays another
          // account's VPCs.
          attachedTgws: Array.from(vpcToTgws.get(node.id) ?? []),
          // Read when the VPC is another account's peer on an account view.
          accountId: typeof node.properties["accountId"] === "string" ? node.properties["accountId"] : undefined,
          accountName: (() => {
            const id = node.properties["accountId"];
            return typeof id === "string" ? accountName.get(id) ?? id : undefined;
          })(),
          region,
          ...((aclVpcs.has(node.id) || groupCount(node) > 0) && { hasSecurityObjects: true }),
          ...(groupCount(node) > 0 && { securityGroupCount: groupCount(node) }),
          node: augmented,
        },
        classes: "Vpc",
      });
      continue;
    }

    if (node.label === "Subnet") {
      const vpcId = subnetToVpc.get(node.id);
      const az = node.properties["az"] as string | undefined;
      let parent = vpcId;
      if (vpcId && az) {
        registerAzBox(vpcId, az);
        parent = azBoxId(vpcId, az);
      }
      const isPublic = node.properties["public"] === true;
      const subnetNode: GraphNode = {
        ...node,
        properties: {
          ...node.properties,
          routes: enrichRoutes(asStringList(node.properties["routes"]), nameById),
        },
      };
      elements.push({
        data: {
          id: node.id,
          nodeLabel: "Subnet",
          displayLabel: (node.properties["cidr"] as string) ?? nameOrId(node),
          parent,
          isPublic,
          ...(acls.has(node.id) && { networkAcl: acls.get(node.id) }),
          ...(groupCount(node) > 0 && { securityGroupCount: groupCount(node) }),
          node: subnetNode,
        },
        classes: `Subnet ${isPublic ? "public" : "private"}`,
      });
      continue;
    }

    if (node.label === "InternetGateway") {
      // An IGW only exists on the canvas INSIDE its VPC, so one whose VPC we do not
      // have is dropped rather than rendered parentless. Both happen for real: an
      // IGW that is attached to nothing has no HAS_IGW edge, and an `igw-` route
      // target in an account we did not collect is synthesized as a bare node. Left
      // in, either lands in the top-level band, where it does not merely show up as
      // a stray icon -- it takes the whole chipset board and the focused racks with
      // it (both need a band of nothing but board material). Its name still resolves
      // in any route line that points at it (`nameById` is built from every node).
      const igwVpc = igwToVpc.get(node.id);
      if (!igwVpc || labelOf(igwVpc) !== "Vpc") continue;
      // Drawn just outside its VPC's box (under it), so it is not a child of
      // the VPC compound: its parent is the VPC's region, and `igwVpc` says
      // which VPC it belongs to. A VPC with no region keeps it as a child.
      const igwRegion = vpcRegion.get(igwVpc);
      const igwParent = igwRegion && regionIds.has(igwRegion) ? igwRegion : igwVpc;
      elements.push({
        data: { id: node.id, nodeLabel: "InternetGateway", displayLabel: nameOrId(node), parent: igwParent, igwVpc, node },
        classes: "InternetGateway",
      });
      continue;
    }

    if (node.label === "NatGateway") {
      const subnetId = natToSubnet.get(node.id);
      // Same rule as the IGW above: one whose subnet is missing is dropped
      // instead of floating at top level. It is drawn just under its zone's
      // box, so it is a child of the VPC, not of the zone compound: `natAz` is
      // its zone box, `natSubnet` the subnet it sits in, whose own routes
      // carry its traffic on to the internet gateway.
      const natAz = subnetId ? parentBoxForSubnet(subnetId) : undefined;
      if (!natAz) continue;
      const parent = (subnetId ? subnetToVpc.get(subnetId) : undefined) ?? natAz;
      if (subnetId) {
        const vpcId = subnetToVpc.get(subnetId);
        const az = azOfSubnet(subnetId);
        if (vpcId && az) registerAzBox(vpcId, az);
      }
      elements.push({
        data: { id: node.id, nodeLabel: "NatGateway", displayLabel: nameOrId(node), parent, natAz, natSubnet: subnetId, node },
        classes: "NatGateway",
      });
      continue;
    }

    if (node.label === "TgwRouteTable") {
      const rtNode: GraphNode = {
        ...node,
        properties: {
          ...node.properties,
          routes: enrichRoutes(asStringList(node.properties["routes"]), nameById),
        },
      };
      elements.push({
        data: {
          id: node.id,
          nodeLabel: "TgwRouteTable",
          displayLabel: routeTableLabel(node),
          ownerTgw: rtToTgw.get(node.id),
          node: rtNode,
        },
        classes: "TgwRouteTable",
      });
      continue;
    }

    // Overview board object. No parent: a balancer is not a child of a VPC,
    // region compound, or availability zone. The card around it is layout output.
    if (node.label === "LoadBalancer") {
      const name = node.properties["name"];
      const arn = node.properties["lbArn"];
      const displayLabel =
        typeof name === "string" && name.trim()
          ? name
          : typeof arn === "string" && arn
            ? arn
            : node.id;
      const augmented: GraphNode = {
        ...node,
        properties: { ...node.properties, subnetCidrs: lbSubnetCidrs.get(node.id) ?? [], ...protectionProps(node.id) },
      };
      elements.push({
        data: {
          id: node.id,
          nodeLabel: "LoadBalancer",
          displayLabel,
          lbVpc: lbVpc.get(node.id) ?? null,
          lbSubnets: lbSubnets.get(node.id) ?? [],
          node: augmented,
        },
        classes: "LoadBalancer tray-card",
      });
      continue;
    }

    // Regional overview object, same placement rules as a load balancer.
    // No parent: the card around it is layout output, not a VPC or region compound.
    if (node.label === "ApiGateway") {
      const name = node.properties["name"];
      const apiId = node.properties["apiId"];
      const displayLabel =
        typeof name === "string" && name.trim()
          ? name
          : typeof apiId === "string" && apiId
            ? apiId
            : node.id;
      elements.push({
        data: {
          id: node.id,
          nodeLabel: "ApiGateway",
          displayLabel,
          apiVpcs: apiVpcs.get(node.id) ?? [],
          node: { ...node, properties: { ...node.properties, ...protectionProps(node.id) } },
        },
        classes: "ApiGateway tray-card",
      });
      continue;
    }

    // Global overview object. No parent and no region: a distribution is not a
    // child of a region, VPC, or availability zone. The card around it is layout output.
    if (node.label === "CloudFront") {
      const name = node.properties["name"];
      const distributionId = node.properties["distributionId"];
      const displayLabel =
        typeof name === "string" && name.trim()
          ? name
          : typeof distributionId === "string" && distributionId
            ? distributionId
            : node.id;
      elements.push({
        data: {
          id: node.id,
          nodeLabel: "CloudFront",
          displayLabel,
          node: { ...node, properties: { ...node.properties, ...protectionProps(node.id) } },
        },
        classes: "CloudFront tray-card",
      });
      continue;
    }

    // Regional or global overview object: `region` decides which ingress tier
    // it joins. No parent: the card around it is layout output.
    if (node.label === "WafWebAcl") {
      const name = node.properties["name"];
      elements.push({
        data: {
          id: node.id,
          nodeLabel: "WafWebAcl",
          displayLabel: typeof name === "string" && name.trim() ? name : node.id,
          // What it protects, by id (the account view's protection lighting).
          protectedIds: aclTargets.get(node.id) ?? [],
          node: { ...node, properties: { ...node.properties, protectedResources: (aclResources.get(node.id) ?? []).sort() } },
        },
        classes: "WafWebAcl tray-card",
      });
      continue;
    }

    // Drawn only as its tier's Shield object, below. Never a row of its own:
    // a parentless node here would cost the board its layout.
    if (node.label === "ShieldProtection") continue;

    // Top-level backbone nodes (TGW, VPN, VGW, CGW).
    const located = withDirectConnect(withGatewayLocation(node));
    const extra: Record<string, unknown> = {};
    let displayLabel = nameOrId(located);
    if (node.label === "TransitGateway") {
      extra.collapsed = true;
      extra.attachedRegions = Array.from(
        new Set(Array.from(tgwToVpcs.get(node.id) ?? []).map((v) => vpcRegion.get(v)).filter(Boolean)),
      );
      displayLabel = tgwLabel(node);
      extra.chipLabel = tgwChipLabel(node);
      // Same string the Accounts row prints. The icon label stays on displayLabel.
      extra.trayLabel = overviewTgwLabel(node, standaloneTgwName);
      extra.tgwMode = (node.properties["mode"] as string) || "";
    } else if (RACK_MOD_LABELS.has(located.label)) {
      // Focused view prints the package label. The overview tray prints the name
      // alone; the rest is in the hover card and the detail window.
      extra.chipLabel = modChipLabel(located);
    }
    elements.push({
      data: { id: located.id, nodeLabel: located.label, displayLabel, node: located, ...extra },
      classes: located.label,
    });
  }

  // --- the DX table's objects ---
  for (const node of dx.objects) {
    elements.push({
      data: {
        id: node.id,
        nodeLabel: node.label,
        displayLabel: nameOrId(node),
        circuits: node.properties["circuitCount"] ?? 1,
        node,
      },
      classes: node.properties["uncollected"] === true ? `${node.label} dx-uncollected` : node.label,
    });
  }

  // --- synthesized per-VPC AZ container nodes ---
  for (const [boxId, { vpcId, az }] of azBoxes) {
    elements.push({
      data: { id: boxId, nodeLabel: "AvailabilityZone", displayLabel: az, parent: vpcId, node: null },
      classes: "AvailabilityZone",
    });
  }

  // One Shield object per account and tier. It has no region: the layout
  // shows it only beside a revealed row it covers.
  for (const [id, group] of shieldTiers) {
    const plan = group.plan.properties;
    const rows = [...group.rows].sort((a, b) => String(a["name"]).localeCompare(String(b["name"])));
    const properties: Record<string, unknown> = {
      accountId: group.accountId,
      tier: SHIELD_TIERS[group.tier] ?? "other resources",
      protections: rows,
      subscriptionStart: plan["subscriptionStart"],
      subscriptionEnd: plan["subscriptionEnd"],
      timeCommitmentSeconds: plan["timeCommitmentSeconds"],
      autoRenew: plan["autoRenew"],
      proactiveEngagementStatus: plan["proactiveEngagementStatus"],
    };
    if (rows.length === 1) properties["name"] = rows[0]["name"];
    elements.push({
      data: {
        id,
        nodeLabel: "ShieldTier",
        displayLabel: "AWS Shield",
        shieldTier: group.tier,
        protectedIds: [...group.ids],
        node: { id, label: "ShieldTier", properties },
      },
      classes: "ShieldTier tray-card",
    });
  }

  // One region port per account and region of the VPCs-only tier. It is the
  // row the region card is built around: invisible, never hovered, and the
  // place that region's board links and ingress routes end.
  const vpcOnly = vpcOnlyAccounts(graph);
  const accountNames = new Map<string, string>();
  for (const n of graph.nodes) {
    const id = n.properties["accountId"];
    const name = n.properties["name"];
    if (n.label === "Account" && typeof id === "string" && typeof name === "string" && name) accountNames.set(id, name);
  }
  for (const [accountId, regions] of vpcOnly) {
    for (const [region, vpcIds] of regions) {
      const id = vpcPortId(accountId, region);
      const properties = { accountId, accountAlias: accountNames.get(accountId) ?? "", region, vpcCount: vpcIds.size };
      elements.push({
        data: {
          id,
          nodeLabel: VPC_PORT_LABEL,
          displayLabel: "",
          trayLabel: region,
          boxH: VPC_PORT_H,
          node: { id, label: VPC_PORT_LABEL, properties },
        },
        classes: `${VPC_PORT_LABEL} tray-card`,
      });
    }
  }

  const rendered = new Set(
    elements
      .filter((e) => e.data && (e.data as any).id && !(e.data as any).source)
      .map((e) => (e.data as any).id as string),
  );

  // --- edges (backbone only, de-duplicated to one per node pair) ---
  type EdgeDef = { id: string; source: string; target: string; type: string; edge: GraphEdge | null };
  const byPair = new Map<string, EdgeDef>();
  const consider = (def: EdgeDef) => {
    if (!rendered.has(def.source) || !rendered.has(def.target) || def.source === def.target) return;
    const key = [def.source, def.target].sort().join("\u0000");
    const existing = byPair.get(key);
    if (!existing || (EDGE_PRIORITY[def.type] ?? 0) > (EDGE_PRIORITY[existing.type] ?? 0)) {
      byPair.set(key, def);
    }
  };

  for (const [tgw, vpcs] of tgwToVpcs) {
    for (const vpc of vpcs) consider({ id: `${tgw}|ATTACHES|${vpc}`, source: tgw, target: vpc, type: "ATTACHES", edge: null });
  }
  for (const [tgw, vpn] of tgwVpnEdges) {
    consider({ id: `${tgw}|ATTACHES|${vpn}`, source: tgw, target: vpn, type: "ATTACHES", edge: null });
  }
  for (const e of graph.edges) {
    if (e.type === "ATTACHES" && labelOf(e.source) === "VpnGateway") {
      consider({ id: e.id, source: e.source, target: e.target, type: "ATTACHES", edge: e });
      continue;
    }
    // Subnet routing edges are kept but hidden by default (styled display:none);
    // they are revealed only while a subnet is selected, to show its gateways.
    if (e.type === "ROUTES_TO") {
      consider({ id: e.id, source: e.source, target: e.target, type: "ROUTES_TO", edge: e });
      continue;
    }
    // VPC peering: hidden by default, revealed when a VPC (or one of its subnets)
    // is selected.
    if (e.type === "VPC_PEERS_WITH") {
      consider({ id: e.id, source: e.source, target: e.target, type: "VPC_PEERS_WITH", edge: e });
      continue;
    }
    if (EDGE_TYPES.has(e.type)) {
      consider({ id: e.id, source: e.source, target: e.target, type: e.type, edge: e });
    }
  }

  for (const def of byPair.values()) {
    const classes = REVEAL_TYPES.has(def.type) ? `${def.type} reveal` : def.type;
    elements.push({
      data: { id: def.id, source: def.source, target: def.target, relType: def.type, edge: def.edge },
      classes,
    });
  }

  // --- board links: the chipset overview's External -> Edge -> TGW chain ---
  // Always hidden. They exist so the board can WIRE these objects along its bus
  // (see layoutChipset) and light a whole path on hover; AWS gives us none of
  // these relations directly, so each is derived here:
  //   external  customer gateway -> the VGW or TGW its VPN terminates on
  //   edge      VPN gateway -> a TGW attached to the same VPC
  //   own       shared TGW -> the owner account's copy of the same TGW
  // One link per pair: two VPNs can share a customer gateway and land on the same
  // TGW, and a VGW can meet a TGW at more than one VPC.
  const boardPairs = new Set<string>();
  const boardLink = (source: string, target: string, kind: string) => {
    if (!rendered.has(source) || !rendered.has(target) || source === target) return;
    const key = [source, target].sort().join("\u0000");
    if (boardPairs.has(key)) return;
    boardPairs.add(key);
    elements.push({
      data: { id: `boardlink::${kind}::${source}::${target}`, source, target, linkKind: kind },
      classes: "board-link",
    });
  };

  const vpnToCgw = new Map<string, string>();
  const vpnToVgw = new Map<string, string>();
  const vgwToVpcs = new Map<string, Set<string>>();
  for (const e of graph.edges) {
    if (e.type === "USES" && labelOf(e.target) === "CustomerGateway") {
      vpnToCgw.set(e.source, e.target);
    }
    if (e.type === "CONNECTS" && labelOf(e.target) === "VpnGateway") {
      vpnToVgw.set(e.source, e.target);
    }
    if (e.type === "ATTACHES" && labelOf(e.source) === "VpnGateway" && labelOf(e.target) === "Vpc") {
      if (!vgwToVpcs.has(e.source)) vgwToVpcs.set(e.source, new Set());
      vgwToVpcs.get(e.source)!.add(e.target);
    }
  }
  const vpnToTgws = new Map<string, Set<string>>();
  for (const [tgw, vpn] of tgwVpnEdges) {
    if (!vpnToTgws.has(vpn)) vpnToTgws.set(vpn, new Set());
    vpnToTgws.get(vpn)!.add(tgw);
  }

  // A VPN terminates on either a VGW or a TGW; its customer gateway is the far
  // (on-premise) end in both cases.
  for (const [vpn, cgw] of vpnToCgw) {
    const vgw = vpnToVgw.get(vpn);
    if (vgw) boardLink(cgw, vgw, "external");
    for (const tgw of vpnToTgws.get(vpn) ?? []) boardLink(cgw, masterTgw(tgw), "external");
  }
  // A VGW has no edge to a TGW in AWS; they meet at the VPC they both attach to.
  // In an account with no transit gateway the VGW ends on its VPC's region port.
  for (const [vgw, vpcs] of vgwToVpcs) {
    for (const vpc of vpcs) {
      for (const tgw of vpcToTgws.get(vpc) ?? []) boardLink(vgw, masterTgw(tgw), "edge");
      const p = nodeById.get(vpc)?.properties ?? {};
      const accountId = p["accountId"];
      const region = p["region"];
      if (typeof accountId === "string" && typeof region === "string" && vpcOnly.get(accountId)?.has(region)) {
        boardLink(vgw, vpcPortId(accountId, region), "edge");
        // The account view has no transit gateway to carry the VGW: it meets
        // its VPC directly.
        boardLink(vgw, vpc, "edge");
      }
    }
  }
  for (const n of graph.nodes) {
    if (n.label !== "TransitGateway") continue;
    const parent = parentTgwOf(n);
    if (parent) boardLink(n.id, parent, "own");
  }
  // Direct Connect: customer networks -> DX -> its gateway -> VGW or TGW.
  // `carries` holds the customer gateways of a VPN over a public interface.
  for (const l of dx.links) {
    if (!rendered.has(l.source) || !rendered.has(l.target)) continue;
    elements.push({
      data: {
        id: `boardlink::${DX_LINK}::${l.source}::${l.target}`,
        source: l.source,
        target: l.target,
        linkKind: DX_LINK,
        carries: l.carries,
        networks: l.networks,
      },
      classes: "board-link",
    });
  }
  // Direct relations between ingress objects. Hidden; the layout routes them
  // once it knows which of the two ends are on the canvas.
  for (const e of graph.edges) {
    if (e.type === "PROTECTS" && labelOf(e.source) === "WafWebAcl") boardLink(e.source, e.target, "protect");
    if (e.type === "INTEGRATES_WITH") boardLink(e.source, e.target, "integrate");
  }
  for (const [id, group] of shieldTiers) {
    for (const target of group.ids) boardLink(id, target, "protect");
  }

  // Directed routing edges (egress to the associated table, ingress from the
  // tables a VPC is propagated into) are hidden until a VPC/Subnet is selected.
  // They keep their own direction, so they are added individually rather than
  // collapsed onto a single link per node pair.
  for (const e of graph.edges) {
    if (!DIRECTED_REVEAL_TYPES.has(e.type)) continue;
    if (!rendered.has(e.source) || !rendered.has(e.target) || e.source === e.target) continue;
    elements.push({
      data: { id: e.id, source: e.source, target: e.target, relType: e.type, edge: e },
      classes: `${e.type} reveal`,
    });
  }

  return elements;
}

// ---- Lazy loading ----
//
// The overview draws only the board rows. Handing Cytoscape the whole graph up
// front made the first load style and draw every VPC, subnet and route table
// (seconds on real data) only to hide them. The overview gets the rows and the
// links between them; a focused transit gateway's part of the rest is added
// when it is opened and removed when the overview comes back.

const OVERVIEW_LABELS = new Set([
  "TransitGateway",
  "CustomerGateway",
  "VpnGateway",
  ...DX_TABLE_LABELS,
  "LoadBalancer",
  "ApiGateway",
  "CloudFront",
  "WafWebAcl",
  "ShieldTier",
  VPC_PORT_LABEL,
]);

type ElementData = {
  id: string;
  source?: string;
  target?: string;
  parent?: string;
  nodeLabel?: string;
  attachedTgws?: string[];
  ownerTgw?: string;
  relType?: string;
  igwVpc?: string;
  accountId?: string;
  accountName?: string;
  region?: string;
};

function dataOf(e: ElementDefinition): ElementData {
  return e.data as ElementData;
}

function isEdge(e: ElementDefinition): boolean {
  return dataOf(e).source !== undefined;
}

export function splitElements(elements: ElementDefinition[]): {
  overview: ElementDefinition[];
  detail: ElementDefinition[];
} {
  const rows = new Set<string>();
  for (const e of elements) {
    const d = dataOf(e);
    if (!isEdge(e) && OVERVIEW_LABELS.has(d.nodeLabel ?? "")) rows.add(d.id);
  }
  const overview: ElementDefinition[] = [];
  const detail: ElementDefinition[] = [];
  for (const e of elements) {
    const d = dataOf(e);
    const onBoard = isEdge(e) ? rows.has(d.source!) && rows.has(d.target!) : rows.has(d.id);
    (onBoard ? overview : detail).push(e);
  }
  return { overview, detail };
}

export interface DetailIndex {
  nodes: Map<string, ElementDefinition>;
  children: Map<string, string[]>;
  edges: ElementDefinition[];
  vpcsByTgw: Map<string, string[]>;
  tablesByTgw: Map<string, string[]>;
  vpcsByAccount: Map<string, string[]>;
}

export function indexDetail(detail: ElementDefinition[]): DetailIndex {
  const index: DetailIndex = {
    nodes: new Map(),
    children: new Map(),
    edges: [],
    vpcsByTgw: new Map(),
    tablesByTgw: new Map(),
    vpcsByAccount: new Map(),
  };
  const push = (map: Map<string, string[]>, key: string, value: string) => {
    const list = map.get(key);
    if (list) list.push(value);
    else map.set(key, [value]);
  };
  for (const e of detail) {
    const d = dataOf(e);
    if (isEdge(e)) {
      index.edges.push(e);
      continue;
    }
    index.nodes.set(d.id, e);
    if (d.parent) push(index.children, d.parent, d.id);
    // An internet gateway comes and goes with its VPC, outside its box.
    if (d.igwVpc && d.igwVpc !== d.parent) push(index.children, d.igwVpc, d.id);
    if (d.nodeLabel === "Vpc") for (const tgw of d.attachedTgws ?? []) push(index.vpcsByTgw, tgw, d.id);
    if (d.nodeLabel === "Vpc" && d.accountId && d.parent) push(index.vpcsByAccount, d.accountId, d.id);
    if (d.nodeLabel === "TgwRouteTable" && d.ownerTgw) push(index.tablesByTgw, d.ownerTgw, d.id);
  }
  return index;
}

// What the focused view of one transit gateway can show (see applyVisibility):
// the VPCs attached to it with everything inside them, their regions, its own
// route tables, and the links among those and the
// board rows already on the canvas.
export function focusSubset(
  index: DetailIndex,
  onCanvas: ReadonlySet<string>,
  tgwId: string,
): ElementDefinition[] {
  return subsetOf(index, onCanvas, index.vpcsByTgw.get(tgwId) ?? [], index.tablesByTgw.get(tgwId) ?? []);
}

// The account view of an account with no transit gateway: every VPC of the
// account, with the same contents, regions, peers and links. No route tables.
export function accountSubset(
  index: DetailIndex,
  onCanvas: ReadonlySet<string>,
  accountId: string,
): ElementDefinition[] {
  return subsetOf(index, onCanvas, index.vpcsByAccount.get(accountId) ?? [], []);
}

function subsetOf(
  index: DetailIndex,
  onCanvas: ReadonlySet<string>,
  vpcIds: readonly string[],
  tableIds: readonly string[],
): ElementDefinition[] {
  // Regions first: a node can only be added after its parent.
  const regions = new Set<string>();
  const ids = new Set<string>();
  const addTree = (id: string) => {
    if (ids.has(id) || !index.nodes.has(id)) return;
    ids.add(id);
    for (const child of index.children.get(id) ?? []) addTree(child);
  };
  for (const vpc of vpcIds) {
    addTree(vpc);
    const region = dataOf(index.nodes.get(vpc)!).parent;
    if (region && index.nodes.has(region)) regions.add(region);
  }
  for (const rt of tableIds) ids.add(rt);
  for (const region of regions) ids.delete(region);
  const peers = peerVpcs(index, ids);
  const present = (id: string) => ids.has(id) || regions.has(id) || onCanvas.has(id) || peers.has(id);
  const out: ElementDefinition[] = [];
  for (const id of regions) out.push(index.nodes.get(id)!);
  for (const id of ids) out.push(index.nodes.get(id)!);
  for (const peer of peers.values()) out.push(peer);
  for (const e of index.edges) {
    const d = dataOf(e);
    const added = (id: string) => ids.has(id) || regions.has(id) || peers.has(id);
    if (present(d.source!) && present(d.target!) && (added(d.source!) || added(d.target!))) out.push(e);
  }
  return out;
}

// Another account's VPCs peered with the loaded ones (a VPC peering, or a
// subnet route through one). Each is a lone tile on the account view: a copy
// with no parent and no contents, so it never joins a region box or opens.
function peerVpcs(index: DetailIndex, ids: ReadonlySet<string>): Map<string, ElementDefinition> {
  const own = new Set<string>();
  for (const id of ids) {
    const d = dataOf(index.nodes.get(id)!);
    if (d.nodeLabel === "Vpc" && d.accountId) own.add(d.accountId);
  }
  const peers = new Map<string, ElementDefinition>();
  const peersOf = new Map<string, Set<string>>();
  for (const e of index.edges) {
    const d = dataOf(e);
    if (d.relType !== "VPC_PEERS_WITH" && d.relType !== "ROUTES_TO") continue;
    for (const [near, far] of [[d.source!, d.target!], [d.target!, d.source!]]) {
      if (!ids.has(near) || ids.has(far)) continue;
      const def = index.nodes.get(far);
      const fd = def ? dataOf(def) : undefined;
      if (!def || fd?.nodeLabel !== "Vpc" || !fd.accountId || own.has(fd.accountId)) continue;
      // The own end: a VPC, or the VPC of a subnet that routes to the peer.
      let end: string | undefined = near;
      for (let d = index.nodes.get(end); d && dataOf(d).nodeLabel !== "Vpc"; d = index.nodes.get(end ?? "")) {
        end = dataOf(d).parent;
      }
      if (end && !index.nodes.has(end)) end = undefined;
      if (!peersOf.has(far)) peersOf.set(far, new Set());
      if (end) peersOf.get(far)!.add(end);
      if (!peers.has(far)) peers.set(far, def);
    }
  }
  for (const [id, def] of peers) {
    const { parent: _parent, ...data } = def.data as ElementData & Record<string, unknown>;
    peers.set(id, {
      ...def,
      data: { ...data, peerVpc: true, peerOf: [...(peersOf.get(id) ?? [])], attachedTgws: [] },
      classes: "Vpc peer-vpc",
    });
  }
  return peers;
}
