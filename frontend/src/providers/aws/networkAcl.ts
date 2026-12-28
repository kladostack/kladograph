import type { Graph, GraphNode } from "../../types";

// Network ACLs as the map reads them: which ACL a subnet uses, the other
// subnets with the same one, and its rules in plain words. The graph holds
// ACLs only when the collector collects them, so an empty index is normal.

// AWS numbers the final deny above every rule a user can write (32766 at most).
const LAST_RULE_FROM = 32767;

export interface AclRule {
  // The rule number, or `*` for the final deny.
  number: string;
  last: boolean;
  allow: boolean;
  traffic: string;
  cidr: string;
  // What an all-addresses range means on this row.
  meaning?: string;
}

export interface AclSubnet {
  id: string;
  name: string;
  cidr: string;
  isPublic: boolean;
}

export interface NetworkAcl {
  id: string;
  // The provider id, `acl-...`.
  aclId: string;
  // Its Name tag, else its provider id.
  name: string;
  isDefault: boolean;
  subnets: AclSubnet[];
  ingress: AclRule[];
  egress: AclRule[];
}

// Subnet node id -> the ACL it uses.
export type NetworkAcls = ReadonlyMap<string, NetworkAcl>;

const PROTOCOL: Record<string, string> = {
  "1": "ICMP",
  "6": "TCP",
  "17": "UDP",
  "47": "GRE",
  "50": "ESP",
  "51": "AH",
  "58": "ICMPv6",
  "132": "SCTP",
};
const WITH_PORTS = new Set(["6", "17", "132"]);

// ICMP `type/code`, or the type alone when every code matches.
const ICMP: Record<string, Record<string, string>> = {
  "1": { "0": "echo reply", "3": "unreachable", "3/4": "fragmentation needed", "8": "echo request", "11": "time exceeded" },
  "58": { "1": "unreachable", "2": "packet too big", "128": "echo request", "129": "echo reply" },
};

const EVERYONE = new Set(["0.0.0.0/0", "::/0"]);

const text = (value: unknown): string => (typeof value === "string" ? value : typeof value === "number" ? String(value) : "");
const num = (value: unknown): number | null => (typeof value === "number" ? value : null);

function icmpText(protocol: string, type: number | null, code: number | null): string {
  if (type === null || type === -1) return "all types";
  const anyCode = code === null || code === -1;
  const known = ICMP[protocol]?.[anyCode ? `${type}` : `${type}/${code}`];
  return known ?? (anyCode ? `type ${type}` : `type ${type} code ${code}`);
}

function portText(from: number | null, to: number | null): string {
  if (from === null || to === null || (from === 0 && to === 65535)) return "all ports";
  return from === to ? `${from}` : `${from}-${to}`;
}

// Also reads a security group rule (securityGroups.ts).
export function ruleTraffic(entry: Record<string, unknown>): string {
  const protocol = text(entry["protocol"]);
  if (protocol === "-1") return "all traffic";
  const name = PROTOCOL[protocol] ?? `protocol ${protocol}`;
  if (ICMP[protocol]) return `${name} ${icmpText(protocol, num(entry["icmpType"]), num(entry["icmpCode"]))}`;
  if (WITH_PORTS.has(protocol)) return `${name} ${portText(num(entry["fromPort"]), num(entry["toPort"]))}`;
  return name;
}

function toRule(entry: Record<string, unknown>): AclRule {
  const number = num(entry["ruleNumber"]) ?? 0;
  const last = number >= LAST_RULE_FROM;
  const cidr = text(entry["cidr"]);
  return {
    number: last ? "*" : String(number),
    last,
    allow: entry["action"] === "allow",
    traffic: ruleTraffic(entry),
    cidr,
    ...(EVERYONE.has(cidr) && { meaning: last ? "everything else" : "anywhere" }),
  };
}

function rulesOf(node: GraphNode, egress: boolean): AclRule[] {
  const entries = node.properties["entries"];
  if (!Array.isArray(entries)) return [];
  return (entries as Record<string, unknown>[])
    .filter((e) => (e["egress"] === true) === egress)
    .sort((a, b) => (num(a["ruleNumber"]) ?? 0) - (num(b["ruleNumber"]) ?? 0))
    .map(toRule);
}

export function buildNetworkAcls(graph: Graph): NetworkAcls {
  const nodes = new Map<string, GraphNode>();
  const acls = new Map<string, NetworkAcl>();
  for (const n of graph.nodes) {
    if (n.label === "Subnet") nodes.set(n.id, n);
    if (n.label !== "NetworkAcl") continue;
    const aclId = text(n.properties["networkAclId"]) || n.id;
    acls.set(n.id, {
      id: n.id,
      aclId,
      name: text(n.properties["name"]) || aclId,
      isDefault: n.properties["isDefault"] === true,
      subnets: [],
      ingress: rulesOf(n, false),
      egress: rulesOf(n, true),
    });
  }
  const bySubnet = new Map<string, NetworkAcl>();
  if (acls.size === 0) return bySubnet;
  for (const e of graph.edges) {
    if (e.type !== "USES_NETWORK_ACL") continue;
    const acl = acls.get(e.target);
    const subnet = nodes.get(e.source);
    if (!acl || !subnet) continue;
    const p = subnet.properties;
    acl.subnets.push({
      id: subnet.id,
      name: text(p["name"]) || text(p["subnetId"]) || subnet.id,
      cidr: text(p["cidr"]),
      isPublic: p["public"] === true,
    });
    bySubnet.set(subnet.id, acl);
  }
  for (const acl of acls.values()) acl.subnets.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  return bySubnet;
}

export const aclKind = (acl: NetworkAcl): "default" | "custom" => (acl.isDefault ? "default" : "custom");
