// Direct Connect on the map. Turns the stored circuits, virtual interfaces and
// gateway associations into what the DX table draws: one object per location,
// the links between it and the gateways, and the ranges behind each link.
// Pure: it takes the API graph and returns plain records.
//
// A link always points from the customer's side to the cloud's: networks -> DX
// -> Direct Connect gateway -> VPN gateway or transit gateway. A virtual
// interface is wiring: it is a link, and its details show at both ends.

import { cidrSize, parseCidr, parseIp } from "../../ipam/cidr";
import type { Graph, GraphNode } from "../../types";

export const DX_LABEL = "DirectConnect";
export const DXGW_LABEL = "DirectConnectGateway";
// The one object that stands for everything behind the circuits.
export const NETWORKS_LABEL = "CustomerNetworks";
export const NETWORKS_ID = "dx|networks";
export const DX_LINK = "dx";
export const DX_TABLE_LABELS: readonly string[] = [DXGW_LABEL, DX_LABEL, NETWORKS_LABEL];
export const NOT_COLLECTED = "Account not collected";
const NOT_KNOWN = "Account not known";

// `unsure`: a VPN on the same gateway may be what brings the range.
export interface DxNetwork {
  cidr: string;
  unsure: boolean;
}

export interface DxLink {
  source: string;
  target: string;
  networks: DxNetwork[];
  // The customer gateways of the VPNs that run over a public interface. Set
  // only on a link worked out from their addresses, which is drawn dashed.
  carries: string[];
}

// A lit link, among the ids and pairs of a lit path. A public interface's own
// ranges count only for a path that starts at its circuit or beyond.
export const dxLinkKey = (l: { source: string; target: string }): string => `dxlink|${l.source}|${l.target}`;
export const dxPublicKey = (dx: string): string => `dxpublic|${dx}`;

export interface DirectConnectModel {
  objects: GraphNode[];
  links: DxLink[];
  // Details for the gateways at the cloud end, by node id.
  gatewayDetails: Map<string, Record<string, unknown>>;
}

const text = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
const uniq = <T>(items: Iterable<T>): T[] => [...new Set(items)];
const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

// IPv4 only: a customer gateway with an IPv6 address must be listed as itself.
function covers(prefix: string, address: string): boolean {
  if (prefix === address || prefix === `${address}/128`) return true;
  const range = parseCidr(prefix);
  const ip = parseIp(address);
  if (!range || ip === null || range.len === 0) return false;
  return ip >= range.base && ip < range.base + cidrSize(range.len);
}

// Every range once. Certain wins over unsure.
export function mergeNetworks(networks: Iterable<DxNetwork>): DxNetwork[] {
  const byCidr = new Map<string, boolean>();
  for (const n of networks) byCidr.set(n.cidr, (byCidr.get(n.cidr) ?? true) && n.unsure);
  return [...byCidr].map(([cidr, unsure]) => ({ cidr, unsure })).sort((a, b) => natural(a.cidr, b.cidr));
}

const networkLine = (n: DxNetwork) => (n.unsure ? `${n.cidr} (may come through the VPN)` : n.cidr);

// One line per interface: what it is, and what state it is in.
function vifLine(vif: GraphNode): string {
  const p = vif.properties;
  const bgp = uniq(list(p["bgpPeers"]).map((peer) => peer.split("|")[5]).filter((s) => s));
  return [
    text(p["name"]) || text(p["vifId"]) || vif.id,
    text(p["type"]),
    text(p["vlan"]) && `VLAN ${text(p["vlan"])}`,
    text(p["state"]),
    bgp.length > 0 && `BGP ${bgp.join(", ")}`,
  ]
    .filter(Boolean)
    .join(", ");
}

export function buildDirectConnect(
  graph: Graph,
  // A transit gateway's own copy in its owner account.
  masterTgw: (id: string) => string,
  tgwVpns: readonly [string, string][],
): DirectConnectModel {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const labelOf = (id: string) => byId.get(id)?.label;
  const of = (label: string) => graph.nodes.filter((n) => n.label === label);
  const circuits = of(DX_LABEL);
  const gateways = of(DXGW_LABEL);
  const vifs = of("DirectConnectVif");
  const none: DirectConnectModel = { objects: [], links: [], gatewayDetails: new Map() };
  if (circuits.length + gateways.length + vifs.length === 0) return none;

  const nameOf = (id: string) => {
    const p = byId.get(id)?.properties ?? {};
    return text(p["name"]) || text(p["tgwId"]) || id;
  };

  // --- one object per account and location ---
  const objectOfCircuit = new Map<string, string>();
  const locations = new Map<string, GraphNode[]>();
  for (const c of circuits) {
    const p = c.properties;
    const place = text(p["location"]) || text(p["directConnectId"]) || c.id;
    const id = `dx|${text(p["accountId"])}|${place}`;
    objectOfCircuit.set(c.id, id);
    locations.set(id, [...(locations.get(id) ?? []), c]);
  }

  // --- virtual interfaces: which object each runs on, and what it reaches ---
  const circuitOfVif = new Map<string, string>();
  const targetsOfVif = new Map<string, string[]>();
  for (const e of graph.edges) {
    if (e.type === "HAS_VIF") circuitOfVif.set(e.target, e.source);
    if (e.type === "CONNECTS" && labelOf(e.source) === "DirectConnectVif") {
      targetsOfVif.set(e.source, [...(targetsOfVif.get(e.source) ?? []), e.target]);
    }
  }
  const circuitById = new Map(circuits.map((c) => [text(c.properties["directConnectId"]), c.id]));
  const ghosts = new Map<string, GraphNode>();
  const objectOfVif = (vif: GraphNode): string | null => {
    const connection = text(vif.properties["connectionId"]);
    const circuit = circuitOfVif.get(vif.id) ?? circuitById.get(connection);
    const known = circuit ? objectOfCircuit.get(circuit) : undefined;
    if (known) return known;
    if (!connection) return null;
    const id = `dx|uncollected|${connection}`;
    ghosts.set(id, {
      id,
      label: DX_LABEL,
      properties: {
        name: connection,
        directConnectId: connection,
        accountAlias: NOT_COLLECTED,
        uncollected: true,
        note: "This circuit belongs to an account that is not collected. Only its id is known, from the virtual interface that runs on it.",
      },
    });
    return id;
  };

  // --- links ---
  const links = new Map<string, DxLink>();
  const link = (source: string, target: string, networks: DxNetwork[] = [], carries: string[] = []) => {
    const key = `${source}\u0000${target}`;
    const old = links.get(key);
    if (!old) {
      links.set(key, { source, target, networks: mergeNetworks(networks), carries });
      return;
    }
    // A reported link beside one worked out from addresses is a reported link.
    const reported = old.carries.length === 0 || carries.length === 0;
    old.carries = reported ? [] : uniq([...old.carries, ...carries]);
    old.networks = mergeNetworks([...old.networks, ...networks]);
  };
  const lines = new Map<string, string[]>();
  const say = (id: string, line: string) => lines.set(id, uniq([...(lines.get(id) ?? []), line]));

  // Ranges routed to a gateway, from the route tables that name it.
  const routed = new Map<string, Set<string>>();
  const readRoutes = (scope: string, routes: unknown) => {
    for (const route of list(routes)) {
      const at = route.indexOf(" GW:");
      if (at < 0) continue;
      const key = `${scope}|${route.slice(at + 4).trim()}`;
      if (!routed.has(key)) routed.set(key, new Set());
      routed.get(key)!.add(route.slice(0, at).trim());
    }
  };
  for (const n of of("Subnet")) readRoutes("subnet", n.properties["routes"]);
  for (const e of graph.edges) {
    if (e.type === "HAS_ROUTE_TABLE") readRoutes(masterTgw(e.source), byId.get(e.target)?.properties["routes"]);
  }
  const rangesOf = (scope: string, target: string) => [...(routed.get(`${scope}|${target}`) ?? [])];

  // The VPNs of each gateway: a VPN gateway with one cannot say which way a
  // learned route came in, except for the VPN's own static routes.
  const customerOf = new Map<string, string>();
  const vpnGatewayOf = new Map<string, string>();
  for (const e of graph.edges) {
    if (labelOf(e.source) !== "VpnConnection") continue;
    if (e.type === "USES" && labelOf(e.target) === "CustomerGateway") customerOf.set(e.source, e.target);
    if (e.type === "CONNECTS" && labelOf(e.target) === "VpnGateway") vpnGatewayOf.set(e.source, e.target);
  }
  const staticRoutes = (vpn: string) => list(byId.get(vpn)?.properties["vpnRoutes"]).map((r) => r.split(/[\s|]/)[0]);
  const vgwNetworks = (vgw: string): DxNetwork[] => {
    const vpns = [...vpnGatewayOf].filter(([, g]) => g === vgw).map(([vpn]) => vpn);
    const own = new Set(vpns.flatMap(staticRoutes));
    return rangesOf("subnet", text(byId.get(vgw)?.properties["vgwId"]) || vgw)
      .filter((cidr) => !own.has(cidr))
      .map((cidr) => ({ cidr, unsure: vpns.length > 0 }));
  };
  const certain = (cidrs: string[]): DxNetwork[] => cidrs.map((cidr) => ({ cidr, unsure: false }));

  for (const e of graph.edges) {
    if (e.type !== "ASSOCIATES_WITH" || labelOf(e.source) !== DXGW_LABEL) continue;
    const prefixes = text(e.properties?.["allowedPrefixes"]);
    const state = text(e.properties?.["state"]);
    const detail = [state, prefixes && `allows ${prefixes.split(",").join(", ")}`].filter(Boolean).join(", ");
    const dxgwId = text(byId.get(e.source)?.properties["directConnectGatewayId"]) || e.source;
    if (labelOf(e.target) === "VpnGateway") {
      link(e.source, e.target, vgwNetworks(e.target));
      say(e.source, `${nameOf(e.target)}${detail && `: ${detail}`}`);
      say(e.target, `${nameOf(e.source)}${detail && `: ${detail}`}`);
    }
    if (labelOf(e.target) === "TransitGateway") {
      const tgw = masterTgw(e.target);
      link(e.source, tgw, certain(rangesOf(tgw, dxgwId)));
      say(e.source, `${nameOf(tgw)}${detail && `: ${detail}`}`);
      say(tgw, `${nameOf(e.source)}${detail && `: ${detail}`}`);
    }
  }

  // A VPN over a transit interface runs over the gateway's Direct Connect
  // attachment, so its ranges are behind that same link.
  for (const vpn of of("VpnConnection")) {
    const transport = text(vpn.properties["transportAttachmentId"]);
    if (!transport) continue;
    const vpnId = text(vpn.properties["vpnId"]) || vpn.id;
    // The attachment names the Direct Connect gateway behind it.
    const resource = text(byId.get(transport)?.properties["resourceId"]);
    for (const tgw of uniq(tgwVpns.filter(([, v]) => v === vpn.id).map(([t]) => masterTgw(t)))) {
      const over = [...links.values()].filter((l) => l.target === tgw && labelOf(l.source) === DXGW_LABEL);
      const named = over.filter((l) => text(byId.get(l.source)?.properties["directConnectGatewayId"]) === resource);
      // With no resource id to match, one candidate is still certain.
      const dx = named[0] ?? (over.length === 1 ? over[0] : undefined);
      if (!dx) continue;
      dx.networks = mergeNetworks([...dx.networks, ...certain([...rangesOf(tgw, vpnId), ...staticRoutes(vpn.id)])]);
      const cgw = customerOf.get(vpn.id);
      if (cgw) say(cgw, `VPN ${nameOf(vpn.id)} runs over ${nameOf(dx.source)}`);
    }
  }

  const vifsOf = new Map<string, string[]>();
  const publicOf = new Map<string, string[]>();
  const noteVif = (id: string, line: string) => vifsOf.set(id, uniq([...(vifsOf.get(id) ?? []), line]));
  for (const vif of vifs) {
    const dx = objectOfVif(vif);
    const line = vifLine(vif);
    const targets = targetsOfVif.get(vif.id) ?? [];
    for (const target of targets) {
      noteVif(target, line);
      if (dx) link(dx, target, labelOf(target) === "VpnGateway" ? vgwNetworks(target) : []);
    }
    if (dx) noteVif(dx, targets.length > 0 ? `${line} → ${targets.map(nameOf).join(", ")}` : line);
    if (!dx) continue;
    const prefixes = list(vif.properties["advertisedPrefixes"]);
    if (prefixes.length === 0) continue;
    publicOf.set(dx, uniq([...(publicOf.get(dx) ?? []), ...prefixes]));
    // A VPN whose customer gateway address is advertised here runs over it.
    for (const [vpn, cgw] of customerOf) {
      const address = text(byId.get(cgw)?.properties["ipAddress"]);
      if (!address || !prefixes.some((prefix) => covers(prefix, address))) continue;
      const vpnId = text(byId.get(vpn)?.properties["vpnId"]) || vpn;
      const vgw = vpnGatewayOf.get(vpn);
      const ends: [string, string[]][] = [
        ...(vgw ? [[vgw, staticRoutes(vpn)] as [string, string[]]] : []),
        ...uniq(tgwVpns.filter(([, v]) => v === vpn).map(([t]) => masterTgw(t))).map(
          (tgw) => [tgw, [...rangesOf(tgw, vpnId), ...staticRoutes(vpn)]] as [string, string[]],
        ),
      ];
      for (const [end, cidrs] of ends) {
        link(dx, end, certain(cidrs), [cgw]);
        say(cgw, `VPN ${nameOf(vpn)} runs over ${line}`);
      }
    }
  }

  // --- objects ---
  const objects: GraphNode[] = [];
  for (const [id, members] of locations) {
    const first = members[0].properties;
    const count = members.reduce((n, c) => n + Math.max(1, Number(c.properties["circuitCount"] ?? 1) || 1), 0);
    const states = uniq(members.map((c) => text(c.properties["state"])).filter((s) => s));
    objects.push({
      id,
      label: DX_LABEL,
      properties: {
        name: text(first["location"]) || text(first["name"]) || text(first["directConnectId"]) || members[0].id,
        location: first["location"],
        accountId: first["accountId"],
        accountAlias: first["accountAlias"] || (first["accountId"] ? undefined : NOT_KNOWN),
        region: uniq(members.map((c) => text(c.properties["region"])).filter((r) => r)).sort()[0],
        state: states.join(", ") || undefined,
        circuitCount: count,
        connections: members
          .flatMap((c) => {
            const p = c.properties;
            const lag = text(p["kind"]) === "lag";
            const own = [text(p["name"]) || text(p["directConnectId"]) || c.id, lag && "LAG", text(p["bandwidth"]), text(p["state"])];
            const parts = list(p["circuits"]).map((line) => {
              const [circuit, name, state, bandwidth] = line.split("|");
              return ["\u2022 " + (name || circuit), bandwidth, state].filter(Boolean).join(", ");
            });
            return [own.filter(Boolean).join(", "), ...parts];
          }),
        tags: members.length === 1 ? first["tags"] : undefined,
      },
    });
  }
  objects.push(...ghosts.values());
  for (const g of gateways) {
    const p = g.properties;
    const known = !!text(p["accountId"]);
    objects.push({
      ...g,
      properties: {
        ...p,
        name: text(p["name"]) || text(p["directConnectGatewayId"]) || g.id,
        cloudWan: list(p["coreNetworks"]).map((line) => {
          const [network, owner] = line.split("|");
          return owner ? `${network}, account ${owner}` : network;
        }),
        ...(known ? {} : { accountAlias: NOT_KNOWN, note: "Only this gateway's id is known, because no collected account may read its details." }),
      },
    });
  }
  // Every circuit ends at the customer's side, whatever runs on it. With no
  // circuit known there is nothing to draw it behind.
  for (const o of objects) {
    if (o.label === DX_LABEL) link(NETWORKS_ID, o.id, certain(publicOf.get(o.id) ?? []));
  }
  if (objects.some((o) => o.label === DX_LABEL)) objects.push({ id: NETWORKS_ID, label: NETWORKS_LABEL, properties: { name: "Customer Networks" } });

  const model: DirectConnectModel = { objects, links: [...links.values()], gatewayDetails: new Map() };
  for (const o of objects) {
    if (o.id === NETWORKS_ID) o.properties["customerNetworks"] = networkLines(model, null, nameOf);
    else {
      o.properties["virtualInterfaces"] = vifsOf.get(o.id);
      o.properties["associations"] = lines.get(o.id);
      o.properties["customerNetworks"] = networksAt(model.links, o.id).map(networkLine);
    }
  }
  const onMap = new Set(objects.map((o) => o.id));
  for (const id of new Set([...vifsOf.keys(), ...lines.keys(), ...model.links.map((l) => l.target)])) {
    if (onMap.has(id)) continue;
    model.gatewayDetails.set(id, {
      virtualInterfaces: vifsOf.get(id),
      directConnect: lines.get(id),
      customerNetworks: networksAt(model.links, id).map(networkLine),
    });
  }
  return model;
}

// The ranges on every path through one object. A public interface's own ranges
// belong to its circuit, so only the circuit lists them.
export function networksAt(links: readonly DxLink[], id: string): DxNetwork[] {
  const out: DxNetwork[] = [];
  for (const l of links) {
    if (l.source === id || l.target === id) out.push(...l.networks);
    // A circuit to a gateway: the ranges are on the gateway's far side.
    if (l.source === id) out.push(...links.filter((next) => next.source === l.target).flatMap((next) => next.networks));
  }
  return mergeNetworks(out);
}

// Customer Networks' own list: each range, and the gateways that route to it.
// `shown` limits it to the objects of one page.
export function networkLines(model: DirectConnectModel, shown: ReadonlySet<string> | null, nameOf: (id: string) => string): string[] {
  const via = new Map<string, { unsure: boolean; names: Set<string> }>();
  for (const l of model.links) {
    if (shown && (!shown.has(l.source) || !shown.has(l.target))) continue;
    const name = l.source === NETWORKS_ID ? (model.objects.find((o) => o.id === l.target)?.properties["name"] as string) : nameOf(l.target);
    for (const n of l.networks) {
      const row = via.get(n.cidr) ?? { unsure: true, names: new Set<string>() };
      row.unsure = row.unsure && n.unsure;
      row.names.add(name);
      via.set(n.cidr, row);
    }
  }
  return [...via]
    .sort((a, b) => natural(a[0], b[0]))
    .map(([cidr, row]) => `${networkLine({ cidr, unsure: row.unsure })} → ${[...row.names].sort(natural).join(", ")}`);
}

// --- order in the DX table ---

export interface DxRow {
  id: string;
  // The node label.
  kind: string;
  account: string;
  region: string;
  name: string;
}

// DXs by account, region, name.
export function sortDxs<T extends DxRow>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => natural(a.account, b.account) || natural(a.region, b.region) || natural(a.name, b.name) || natural(a.id, b.id));
}

// Direct Connect gateways: accounts in the order of the DXs they use, then the
// same within an account. One with no DX comes last.
export function sortDxgws<T extends DxRow>(rows: readonly T[], dxs: readonly DxRow[], links: readonly { source: string; target: string }[]): T[] {
  const place = new Map(dxs.map((d, i) => [d.id, i]));
  const first = (id: string) => Math.min(dxs.length, ...links.filter((l) => l.target === id).map((l) => place.get(l.source) ?? dxs.length));
  const ofAccount = new Map<string, number>();
  for (const r of rows) ofAccount.set(r.account, Math.min(ofAccount.get(r.account) ?? Infinity, first(r.id)));
  return [...rows].sort(
    (a, b) =>
      ofAccount.get(a.account)! - ofAccount.get(b.account)! ||
      natural(a.account, b.account) ||
      first(a.id) - first(b.id) ||
      natural(a.name, b.name) ||
      natural(a.id, b.id),
  );
}

// The part of the DX table one account's page shows: everything its gateways
// reach, plus its own circuits and Direct Connect gateways. Empty: no table.
export function dxOfPage(
  gateways: ReadonlySet<string>,
  own: Iterable<string>,
  links: readonly { source: string; target: string }[],
): Set<string> {
  const shown = new Set<string>(own);
  const queue = [...gateways, ...shown];
  while (queue.length > 0) {
    const id = queue.pop()!;
    for (const l of links) {
      if (l.target !== id || l.source === NETWORKS_ID || shown.has(l.source)) continue;
      shown.add(l.source);
      queue.push(l.source);
    }
  }
  if (links.some((l) => l.source === NETWORKS_ID && shown.has(l.target))) shown.add(NETWORKS_ID);
  return shown;
}
