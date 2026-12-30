"""Fetch AWS network resources and build a normalized topology graph.

The per-account work is factored behind :class:`AccountSession`; where a
session comes from (a local profile or an assumed role) is ``sessions.py``.
"""
from __future__ import annotations

import logging
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any, Iterator
from urllib.parse import urlsplit

import boto3
from botocore.config import Config

from common import memgraph
from common.config import get_settings
from common.topology import Topology

from . import direct_connect as dx
from . import permissions as part
from . import schema
from . import security_groups as sg
from .response_filter import filter_client
from .sample_fields import is_sensitive_name, is_sensitive_value

logger = logging.getLogger(__name__)

# Stamped on every node and edge this collector writes.
PROVIDER = schema.PROVIDER

# CloudFront, WAF's CLOUDFRONT scope, and Shield are global services served
# from this endpoint. It is not a region node on what they return.
GLOBAL_API_REGION = "us-east-1"
WAF_SCOPE_REGIONAL = "REGIONAL"
WAF_SCOPE_CLOUDFRONT = "CLOUDFRONT"
# Region label of a global item in a sample file.
GLOBAL_SAMPLE_REGION = "global"
# Low-rate APIs (Shield, global WAF) throttle a busy scan. Adaptive retries
# slow this client down and try again instead of losing the call.
CLIENT_CONFIG = Config(retries={"mode": "adaptive", "total_max_attempts": 10})
# Only the resource types the map draws. Other types can use a web ACL too.
_WAF_RESOURCE_TYPES = ("APPLICATION_LOAD_BALANCER", "API_GATEWAY")


# ---------------------------------------------------------------------------
# Account session
# ---------------------------------------------------------------------------
class AccountSession:
    """Wraps a boto3 Session plus the resolved account id."""

    def __init__(self, boto_session: boto3.session.Session, account_id: str, account_name: str) -> None:
        self.boto_session = boto_session
        self.account_id = account_id
        self.account_name = account_name

    def client(self, service: str, region: str):
        client = self.boto_session.client(service, region_name=region, config=CLIENT_CONFIG)
        return filter_client(service, client)


def _resolve_account_alias(boto_session: boto3.session.Session) -> str | None:
    try:
        aliases = boto_session.client("iam").list_account_aliases().get("AccountAliases", [])
        return aliases[0] if aliases else None
    except Exception as exc:  # noqa: BLE001 - alias lookup is best-effort
        logger.debug("Could not resolve account alias: %s", exc)
        return None


def _view_key(account_scope: str, resource_id: str) -> str:
    """Identity of one account's view of a shareable resource.

    The cloud uses one id and shows that same id to every account the resource
    is shared into. The graph node is ``<account>::<id>`` (or
    ``<account>::<name>`` when the resource has no id). Each account can be
    scanned and pruned on its own. On AWS the id is a VPC, subnet, NAT, or
    transit gateway id.
    """
    return f"{account_scope}::{resource_id}"


def _tgw_key(account_scope: str, tgw_id: str) -> str:
    """Account-scoped identity for a transit gateway node."""
    return _view_key(account_scope, tgw_id)


def _rt_key(account_scope: str, rtb_id: str) -> str:
    """Account-scoped identity for a per-account TGW route table copy."""
    return _view_key(account_scope, rtb_id)


def _tag_pair(tag: dict[str, Any]) -> tuple[Any, Any]:
    """Most services write ``Key`` and ``Value``, Direct Connect writes them in lowercase."""
    return tag.get("Key", tag.get("key")), tag.get("Value", tag.get("value"))


def _tag_name(tags: list[dict[str, str]] | None) -> str | None:
    for tag in tags or []:
        key, value = _tag_pair(tag)
        if key == "Name":
            return None if is_sensitive_value(value) else value
    return None


def _stored(value: Any) -> Any:
    """Drop missing or empty values. Keep False and 0."""
    if value is None or is_sensitive_value(value):
        return None
    if isinstance(value, str) and not value:
        return None
    if isinstance(value, (list, dict)) and not value:
        return None
    return value


def _iso(value: Any) -> str | None:
    """A timestamp as text. A live call has a datetime; a sample file has its text."""
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    return _stored(value)


def _tags(tags: list[dict[str, Any]] | None) -> dict[str, str] | None:
    """AWS Tags list as key -> value, or None when nothing usable is present."""
    if not tags:
        return None
    out: dict[str, str] = {}
    for tag in tags:
        key, value = _tag_pair(tag)
        if not key or value is None or value == "":
            continue
        if is_sensitive_name(key) or is_sensitive_value(value):
            continue
        out[str(key)] = str(value)
    return out or None


def _encryption_state(options: dict[str, Any]) -> Any:
    """EncryptionState when it has a value, else EncryptionSupport. Omit otherwise."""
    if "EncryptionState" in options:
        value = _stored(options.get("EncryptionState"))
        if value is not None:
            return value
    if "EncryptionSupport" in options:
        return _stored(options.get("EncryptionSupport"))
    return None


def _vpn_routes(routes: list[dict[str, Any]] | None) -> list[str] | None:
    lines: list[str] = []
    for route in routes or []:
        dest = route.get("DestinationCidrBlock")
        state = route.get("State")
        if not dest or not state:
            continue
        lines.append(f"{dest} {state}")
    return lines or None


def _outside_ips(vpn: dict[str, Any]) -> list[str]:
    """AWS-side public addresses from telemetry, plus tunnel options, deduped."""
    found: list[str] = []

    def add(value: Any) -> None:
        if isinstance(value, str) and value and value not in found:
            found.append(value)

    for item in vpn.get("VgwTelemetry") or []:
        add(item.get("OutsideIpAddress"))
    for item in (vpn.get("Options") or {}).get("TunnelOptions") or []:
        add(item.get("OutsideIpAddress"))
    return found


def _outside_ip_address(vpn: dict[str, Any]) -> str | list[str] | None:
    found = _outside_ips(vpn)
    if not found:
        return None
    if len(found) == 1:
        return found[0]
    return found


def _nat_address_line(row: dict[str, Any]) -> str | None:
    parts: list[str] = []
    public = _stored(row.get("PublicIp"))
    private = _stored(row.get("PrivateIp"))
    if public:
        parts.append(str(public))
    if private:
        parts.append(str(private))
    if row.get("IsPrimary") is not None:
        parts.append(f"primary={str(bool(row.get('IsPrimary'))).lower()}")
    return " ".join(parts) or None


def _nat_address_props(addresses: list[dict[str, Any]] | None) -> dict[str, Any]:
    """Primary (or first) address as scalars. A list only when there are several."""
    rows = list(addresses or [])
    if not rows:
        return {"publicIp": None, "privateIp": None, "isPrimary": None, "addresses": None}
    chosen = next((row for row in rows if row.get("IsPrimary") is True), rows[0])
    primary = chosen.get("IsPrimary")
    props: dict[str, Any] = {
        "publicIp": _stored(chosen.get("PublicIp")),
        "privateIp": _stored(chosen.get("PrivateIp")),
        "isPrimary": primary if primary is not None else None,
        "addresses": None,
    }
    if len(rows) > 1:
        lines = [line for line in (_nat_address_line(row) for row in rows) if line]
        props["addresses"] = lines or None
    return props


def _lb_public_ip(lb: dict[str, Any]) -> str | list[str] | None:
    """Public addresses from ``LoadBalancerAddresses``. Internal balancers have none.

    One address is a string. Several are a list, in API order, without duplicates.
    """
    if lb.get("Scheme") == "internal":
        return None
    ips: list[str] = []
    seen: set[str] = set()
    for zone in lb.get("AvailabilityZones") or []:
        for addr in zone.get("LoadBalancerAddresses") or []:
            ip = addr.get("IpAddress")
            if not ip or ip in seen:
                continue
            seen.add(ip)
            ips.append(ip)
    if not ips:
        return None
    if len(ips) == 1:
        return ips[0]
    return ips


def _lb_allocation_ids(lb: dict[str, Any]) -> list[str] | None:
    """Elastic IP allocations of a balancer. Shield protects an NLB through these."""
    ids = [
        addr["AllocationId"]
        for zone in lb.get("AvailabilityZones") or []
        for addr in zone.get("LoadBalancerAddresses") or []
        if addr.get("AllocationId")
    ]
    return ids or None


def _has_node(topo: Topology, label: str, node_id: str) -> bool:
    return any(node.label == label and node.id == node_id for node in topo.nodes)


def _paginate(client, method: str, result_key: str, **kwargs) -> list[dict[str, Any]]:
    """Return all items for a describe call, using a paginator when available."""
    if client.can_paginate(method):
        paginator = client.get_paginator(method)
        items: list[dict[str, Any]] = []
        for page in paginator.paginate(**kwargs):
            items.extend(page.get(result_key, []))
        return items
    response = getattr(client, method)(**kwargs)
    return response.get(result_key, [])


@contextmanager
def _part(topo: Topology, name: str, region: str = "") -> Iterator[None]:
    """One part of the scan. Its rows carry its stamp. A denied call ends the
    part here and keeps its old rows, or none of an optional part; any other
    error goes to the caller."""
    with topo.section(part.section(name, region)):
        try:
            yield
        except Exception as exc:  # noqa: BLE001 - re-raised unless the call was denied
            action = part.denied_action(exc)
            if action is None:
                raise
            if name in part.OPTIONAL_PARTS:
                logger.info("Not allowed to call %s (%s), which is optional", action, part.section(name, region))
                topo.mark_optional_denied(action)
                return
            logger.warning("Not allowed to call %s (%s)", action, part.section(name, region))
            topo.mark_denied(action, part.kept_sections(name, region))


def _detail_failed(topo: Topology, exc: Exception, what: str) -> None:
    """A call for detail failed inside a part that goes on without it."""
    action = part.denied_action(exc)
    if action is None:
        logger.error("%s failed", what, exc_info=exc)
        topo.mark_incomplete(what)
        return
    logger.warning("Not allowed to call %s (%s)", action, what)
    topo.mark_denied(action)


def _record(
    sink: Any,
    resource_type: str,
    item_id: str | None,
    region: str,
    item: dict[str, Any],
) -> None:
    """Pass one describe item to an optional sample sink, which filters it.

    A normal scan leaves the sink unset. This then returns without writing a
    file and without changing the item the graph is built from.
    """
    if sink is None or not item_id:
        return
    sink.record(resource_type, str(item_id), region, item)


def _with_parent(item: dict[str, Any], key: str, value: str) -> dict[str, Any]:
    """Copy ``item`` with ``key`` set when AWS only passed that id as a parameter.

    A replay reads the parent id from the saved item. The file name is not a
    safe place for it: characters such as ``/`` in a CIDR are sanitized.
    """
    if item.get(key):
        return item
    copied = dict(item)
    copied[key] = value
    return copied


# ---------------------------------------------------------------------------
# Collection entry points
# ---------------------------------------------------------------------------
def collect(session: AccountSession, regions: list[str], sink: Any = None) -> Topology:
    """Collect the full topology for one account across the given regions.

    ``sink`` records each describe item, filtered. A normal scan leaves it unset,
    builds the same graph, and writes no sample files. Owners of shared transit
    gateways are collected first by the caller (``run.AccountRun``).
    """
    topo = Topology(PROVIDER)
    topo.add_node("Account", session.account_id, accountId=session.account_id, name=session.account_name)

    # Known account-id -> alias map (config), plus the account we are scanning.
    aliases = dict(get_settings().account_aliases)
    aliases.setdefault(session.account_id, session.account_name)

    # CloudFront is global. One client per account; the endpoint region is not
    # a region node on the distribution.
    try:
        with _part(topo, part.CLOUDFRONT):
            _collect_cloudfront(
                session.client("cloudfront", GLOBAL_API_REGION),
                session.account_id,
                topo,
                sink,
            )
    except Exception:  # noqa: BLE001 - a failed call must not skip the regional scan
        logger.exception("Failed to collect CloudFront distributions")
        topo.mark_incomplete("cloudfront")
    try:
        with _part(topo, part.WAF_GLOBAL):
            _collect_waf(
                session.client("wafv2", GLOBAL_API_REGION),
                GLOBAL_SAMPLE_REGION,
                WAF_SCOPE_CLOUDFRONT,
                session.account_id,
                topo,
                sink,
            )
    except Exception:  # noqa: BLE001 - a failed call must not skip the regional scan
        logger.exception("Failed to collect global web ACLs")
        topo.mark_incomplete("waf-global")

    # Direct Connect gateways that transit gateway attachments name.
    named: list[NamedGateway] = []
    direct_connect = get_settings().collect_direct_connect
    for region in regions:
        logger.info("Scanning account %s region %s", session.account_id, region)
        try:
            _collect_region(session, region, topo, aliases, sink, named)
        except Exception:  # noqa: BLE001 - one region failing must not abort the run
            logger.exception("Failed to scan region %s", region)
            topo.mark_incomplete(f"region {region}")

        if direct_connect:
            _collect_direct_connect(session, region, topo, aliases, sink)
    if direct_connect:
        _collect_direct_connect_gateways(session, regions, topo, aliases, named, sink)

    # After the regions, so a protection links only to balancers this scan found.
    try:
        with _part(topo, part.SHIELD):
            _collect_shield(session.client("shield", GLOBAL_API_REGION), session.account_id, topo, sink)
    except Exception:  # noqa: BLE001 - Shield is detail; the scan is already complete
        logger.exception("Failed to collect Shield protections")
        topo.mark_incomplete("shield")

    logger.info(
        "Collected %d nodes and %d edges for account %s",
        len(topo.nodes),
        len(topo.edges),
        session.account_id,
    )
    return topo


def _collect_region(
    session: AccountSession,
    region: str,
    topo: Topology,
    aliases: dict[str, str],
    sink: Any = None,
    named: list[NamedGateway] | None = None,
) -> None:
    ec2 = session.client("ec2", region)
    account_id = session.account_id

    topo.add_node("Region", region, name=region)

    # Each part below is on its own: a denied call leaves its result empty, keeps
    # the old rows it feeds (permissions.KEPT_WITH), and the scan goes on.
    # Describe TGWs and their attachments up front: the route-table collection
    # needs them, and subnets need the attachment ->
    # route-table associations to draw egress links.
    tgws: list[dict[str, Any]] | None = None
    with _part(topo, part.TGWS, region):
        tgws = _paginate(ec2, "describe_transit_gateways", "TransitGateways")
    attachments: list[dict[str, Any]] = []
    with _part(topo, part.TGW_ATTACHMENTS, region):
        attachments = _paginate(
            ec2, "describe_transit_gateway_attachments", "TransitGatewayAttachments"
        )

    # Build the routing index first so subnets can carry their routes.
    routing: RoutingIndex | None = None
    with _part(topo, part.ROUTE_TABLES, region):
        routing = _build_routing_index(ec2, region, sink)
    # vpc-id -> the TGW route table its attachment is associated with (egress).
    assoc_by_vpc = _tgw_association_index(attachments)
    # pcx-id -> its two VPC sides, so a subnet's peering routes link to the exact
    # peer VPC that subnet routes to (not every peering the parent VPC has).
    pcx_index: dict[str, list[dict[str, Any]]] = {}
    with _part(topo, part.VPC_PEERINGS, region):
        pcx_index = _vpc_peering_index(ec2, region, sink)

    with _part(topo, part.ZONES, region):
        _collect_azs(ec2, region, topo, sink)
    with _part(topo, part.VPCS, region):
        _collect_vpcs(ec2, region, account_id, topo, sink)
    with _part(topo, part.SUBNETS, region):
        _collect_subnets(ec2, region, account_id, topo, routing, assoc_by_vpc, pcx_index, sink)
    if get_settings().collect_security_rules:
        _collect_security_rules(ec2, region, account_id, topo, sink)
    with _part(topo, part.VPC_PEERINGS, region):
        _collect_vpc_peerings(topo, pcx_index)
    owned_tgw_ids: list[str] = []
    if tgws is not None:
        with _part(topo, part.TGWS, region):
            owned_tgw_ids, local_tgw_ids = _collect_transit_gateways(
                tgws, region, account_id, topo, aliases, sink
            )
        # Without the list, a shared-in side would be linked to the owner's copy.
        with _part(topo, part.TGW_PEERINGS, region):
            _collect_transit_gateway_peerings(
                ec2, topo, region, aliases, account_id, local_tgw_ids, sink
            )
    with _part(topo, part.TGW_ATTACHMENTS, region):
        _collect_transit_gateway_attachments(attachments, topo, account_id, region, sink)
        if named is not None:
            named.extend(_named_gateways(attachments, account_id, region))
    with _part(topo, part.INTERNET_GATEWAYS, region):
        _collect_internet_gateways(ec2, account_id, topo, region, sink)
    with _part(topo, part.NAT_GATEWAYS, region):
        _collect_nat_gateways(ec2, region, account_id, topo, sink)
    with _part(topo, part.VPN_GATEWAYS, region):
        _collect_vpn_gateways(ec2, account_id, topo, region, sink)
    with _part(topo, part.CUSTOMER_GATEWAYS, region):
        _collect_customer_gateways(ec2, account_id, region, aliases, topo, sink)
    with _part(topo, part.VPN_CONNECTIONS, region):
        _collect_vpn_connections(ec2, account_id, topo, region, sink)
    with _part(topo, part.TGW_ROUTE_TABLES, region):
        _collect_tgw_route_tables(
            ec2, owned_tgw_ids, region, account_id, topo, aliases, attachments, sink
        )
    # After VPCs, subnets, and zones exist, so a balancer links only to nodes
    # this scan already proved. A failed call must not skip the writes above.
    try:
        with _part(topo, part.LOAD_BALANCERS, region):
            _collect_load_balancers(session.client("elbv2", region), region, account_id, topo, sink)
    except Exception:  # noqa: BLE001 - ELBv2 may be unavailable
        logger.exception("Failed to collect load balancers in %s", region)
        topo.mark_incomplete(f"load balancers {region}")
    # Regional, like a load balancer. A failed REST call must not skip HTTP APIs.
    _collect_api_gateways(
        session.client("apigateway", region),
        session.client("apigatewayv2", region),
        region,
        account_id,
        topo,
        sink,
        ec2=session.client("ec2", region),
    )
    # After balancers and APIs, so a web ACL links only to objects this scan found.
    try:
        with _part(topo, part.WAF, region):
            _collect_waf(
                session.client("wafv2", region), region, WAF_SCOPE_REGIONAL, account_id, topo, sink
            )
    except Exception:  # noqa: BLE001 - WAF may be unavailable
        logger.exception("Failed to collect web ACLs in %s", region)
        topo.mark_incomplete(f"waf {region}")


def _has_route_table_data(tgw_id: str) -> bool:
    """Whether any TGW route table for ``tgw_id`` already exists in Memgraph."""
    try:
        rows = memgraph.run_read(
            "MATCH (rt:TgwRouteTable {tgwId: $tgwId}) RETURN count(rt) AS c", tgwId=tgw_id
        )
    except Exception as exc:  # noqa: BLE001 - fail open so a DB hiccup never blocks
        logger.warning("Could not verify existing route-table data for %s: %s", tgw_id, exc)
        return True
    return bool(rows) and (rows[0].get("c") or 0) > 0


def _tgw_association_index(attachments: list[dict[str, Any]]) -> dict[str, str]:
    """Map each attached VPC id to the route table its attachment is associated with.

    Uses the ``Association`` field on ``describe_transit_gateway_attachments``; the
    owner scan sees every account's attachment, and a member account sees its own.
    """
    index: dict[str, str] = {}
    for att in attachments:
        if att.get("ResourceType") != "vpc":
            continue
        vpc_id = att.get("ResourceId")
        rtb_id = (att.get("Association") or {}).get("TransitGatewayRouteTableId")
        if vpc_id and rtb_id:
            index[vpc_id] = rtb_id
    return index


def _collect_azs(ec2, region: str, topo: Topology, sink: Any = None) -> None:
    for az in ec2.describe_availability_zones().get("AvailabilityZones", []):
        name = az.get("ZoneName")
        _record(sink, "AvailabilityZone", name or az.get("ZoneId"), region, az)
        topo.add_node("AvailabilityZone", name, name=name, zoneId=az.get("ZoneId"), region=region)
        topo.add_edge(schema.REL_HAS_AZ, "Region", region, "AvailabilityZone", name)


def _collect_vpcs(ec2, region: str, account_id: str, topo: Topology, sink: Any = None) -> None:
    for vpc in _paginate(ec2, "describe_vpcs", "Vpcs"):
        vpc_id = vpc.get("VpcId")
        _record(sink, "Vpc", vpc_id, region, vpc)
        if not vpc_id:
            continue
        # A VPC can have several associated CIDR blocks.
        cidrs = [
            assoc.get("CidrBlock")
            for assoc in vpc.get("CidrBlockAssociationSet", [])
            if assoc.get("CidrBlockState", {}).get("State") == "associated"
        ]
        cidrs = [c for c in cidrs if c] or ([vpc.get("CidrBlock")] if vpc.get("CidrBlock") else [])
        node_id = _view_key(account_id, vpc_id)
        topo.add_node(
            "Vpc",
            node_id,
            vpcId=vpc_id,
            name=_tag_name(vpc.get("Tags")),
            cidr=vpc.get("CidrBlock"),
            cidrs=cidrs,
            accountId=account_id,
            region=region,
            instanceTenancy=_stored(vpc.get("InstanceTenancy")),
            isDefault=_stored(vpc.get("IsDefault")),
            tags=_tags(vpc.get("Tags")),
        )
        topo.add_edge(schema.REL_CONTAINS, "Account", account_id, "Vpc", node_id)
        topo.add_edge(schema.REL_IN_REGION, "Vpc", node_id, "Region", region)


def _collect_subnets(
    ec2,
    region: str,
    account_id: str,
    topo: Topology,
    routing: "RoutingIndex | None",
    assoc_by_vpc: dict[str, str],
    pcx_index: dict[str, list[dict[str, Any]]],
    sink: Any = None,
) -> None:
    for subnet in _paginate(ec2, "describe_subnets", "Subnets"):
        subnet_id = subnet.get("SubnetId")
        vpc_id = subnet.get("VpcId")
        _record(sink, "Subnet", subnet_id, region, subnet)
        if not subnet_id or not vpc_id:
            continue
        az = subnet.get("AvailabilityZone")

        # Without the route tables, the routes and the public flag are unknown:
        # they stay unset, so the write keeps the stored ones.
        routes = routing.routes_for(subnet_id, vpc_id) if routing else []
        # For the detail list, show a peering route against the peer VPC it reaches
        # (dest CIDR -> vpc-...) rather than the opaque pcx-... id, so the frontend
        # can also resolve and append the peer VPC's name.
        route_lines = []
        for r in routes:
            target = r.target_id
            if (target or "").startswith("pcx-"):
                peer = _peer_vpc_for(pcx_index, target, vpc_id)
                if peer:
                    target = peer["vpcId"]
            route_lines.append(f"{r.cidr} GW:{target}")
        is_public = any(
            r.cidr in ("0.0.0.0/0", "::/0") and (r.target_id or "").startswith("igw-")
            for r in routes
        )

        subnet_key = _view_key(account_id, subnet_id)
        vpc_key = _view_key(account_id, vpc_id)
        topo.add_node(
            "Subnet",
            subnet_key,
            subnetId=subnet_id,
            name=_tag_name(subnet.get("Tags")),
            cidr=subnet.get("CidrBlock"),
            az=az,
            public=is_public if routing else None,
            routes=route_lines if routing else None,
            accountId=account_id,
            region=region,
            tags=_tags(subnet.get("Tags")),
        )
        topo.add_edge(schema.REL_HAS_SUBNET, "Vpc", vpc_key, "Subnet", subnet_key)
        if az:
            topo.add_edge(schema.REL_IN_AZ, "Subnet", subnet_key, "AvailabilityZone", az)

        # Connectivity: draw each subnet route to a real target node.
        for route in routes:
            label = _route_target_label(route.target_id)
            if label is None:
                # A VPC-peering route (dest CIDR -> pcx-...): link this subnet to
                # the specific peer VPC it actually routes to, so a subnet only
                # shows the peerings its own route table uses -- not every peering
                # the parent VPC happens to have.
                if (route.target_id or "").startswith("pcx-"):
                    peer = _peer_vpc_for(pcx_index, route.target_id, vpc_id)
                    if peer:
                        # The peer's own region: this scan's region would move a
                        # cross-region peer into the wrong region on every write.
                        _ensure_min_vpc(
                            topo, peer["vpcId"], peer.get("ownerId") or account_id, peer.get("region")
                        )
                        topo.add_edge(
                            schema.REL_ROUTES_TO,
                            "Subnet",
                            subnet_key,
                            "Vpc",
                            _view_key(peer.get("ownerId") or account_id, peer["vpcId"]),
                            cidr=route.cidr,
                            state=route.state,
                        )
                continue
            # A TGW route target is redirected to the TGW route table the VPC's
            # attachment is associated with (its egress path), so the subnet links
            # to the route table rather than straight to the transit gateway. The
            # route table copy is created by the owner scan; if the association is
            # unknown here (e.g. AWS does not expose it to a non-owner) the subnet
            # egress is simply omitted and the VPC-level EGRESS_TO edge stands in.
            if label == "TransitGateway":
                assoc_rtb = assoc_by_vpc.get(vpc_id)
                if not assoc_rtb:
                    continue
                rt_copy = _rt_key(account_id, assoc_rtb)
                topo.add_edge(
                    schema.REL_EGRESS_TO, "Subnet", subnet_key, "TgwRouteTable", rt_copy,
                    cidr=route.cidr, state=route.state,
                )
                continue
            target_node_id = route.target_id
            target_props = {schema.NODE_ID_KEYS[label]: route.target_id}
            if label == "NatGateway":
                target_node_id = _view_key(account_id, route.target_id)
                target_props = {"natId": route.target_id}
            topo.add_node(label, target_node_id, **target_props)
            topo.add_edge(
                schema.REL_ROUTES_TO, "Subnet", subnet_key, label, target_node_id,
                cidr=route.cidr, state=route.state,
            )


def _vpc_peering_index(
    ec2, region: str = "", sink: Any = None
) -> dict[str, list[dict[str, Any]]]:
    """Map each usable VPC peering connection id to its two VPC sides.

    Used both to draw VPC_PEERS_WITH edges and to resolve a subnet route whose
    target is a ``pcx-...`` connection to the peer VPC on the other side.
    """
    index: dict[str, list[dict[str, Any]]] = {}
    for pcx in _paginate(ec2, "describe_vpc_peering_connections", "VpcPeeringConnections"):
        pcx_id = pcx.get("VpcPeeringConnectionId")
        _record(sink, "VpcPeeringConnection", pcx_id, region, pcx)
        status = (pcx.get("Status") or {}).get("Code")
        if status not in ("active", "provisioning", "pending-acceptance"):
            continue
        if not pcx_id:
            continue
        sides: list[dict[str, Any]] = []
        for info in (pcx.get("RequesterVpcInfo") or {}, pcx.get("AccepterVpcInfo") or {}):
            vpc_id = info.get("VpcId")
            if vpc_id:
                sides.append(
                    {
                        "vpcId": vpc_id,
                        "cidr": info.get("CidrBlock"),
                        "ownerId": info.get("OwnerId"),
                        "region": info.get("Region"),
                    }
                )
        if sides:
            index[pcx_id] = sides
    return index


def _peer_vpc_for(
    pcx_index: dict[str, list[dict[str, Any]]], pcx_id: str, own_vpc_id: str
) -> dict[str, Any] | None:
    """The VPC on the other side of ``pcx_id`` (the one that is not ``own_vpc_id``)."""
    for side in pcx_index.get(pcx_id, []):
        if side.get("vpcId") and side["vpcId"] != own_vpc_id:
            return side
    return None


def _collect_vpc_peerings(topo: Topology, pcx_index: dict[str, list[dict[str, Any]]]) -> None:
    """VPC-to-VPC peering connections as VPC_PEERS_WITH edges.

    The peer VPC may live in another region/account and therefore not be
    collected on its own; a minimal Vpc node is created so the link can be drawn.
    """
    for sides in pcx_index.values():
        side_keys: list[str] = []
        for side in sides:
            owner = side.get("ownerId")
            if not owner:
                continue
            side_key = _view_key(owner, side["vpcId"])
            side_keys.append(side_key)
            # Owned by its own account, so this scan does not claim another
            # account's VPC and its prune never touches it.
            topo.add_node(
                "Vpc",
                side_key,
                owning_account=owner,
                vpcId=side["vpcId"],
                accountId=owner,
                cidr=side.get("cidr"),
                region=side.get("region"),
            )
        if len(side_keys) == 2:
            topo.add_edge(
                schema.REL_VPC_PEERS_WITH, "Vpc", side_keys[0], "Vpc", side_keys[1]
            )


def _collect_transit_gateways(
    tgws: list[dict[str, Any]],
    region: str,
    account_id: str,
    topo: Topology,
    aliases: dict[str, str],
    sink: Any = None,
) -> tuple[list[str], set[str]]:
    """Collect this account's transit gateways.

    Returns ``(owned_ids, local_ids)`` where ``owned_ids`` are TGW resource ids
    actually owned by this account (used for route lookups) and ``local_ids`` are
    all TGW resource ids visible here (owned or shared-in), used to scope peering.
    """
    owned: list[str] = []
    local_ids: set[str] = set()
    for tgw in tgws:
        tgw_id = tgw.get("TransitGatewayId")
        _record(sink, "TransitGateway", tgw_id, region, tgw)
        if not tgw_id:
            continue
        owner = tgw.get("OwnerId")
        options = tgw.get("Options") or {}
        asn = options.get("AmazonSideAsn")
        # Shared when the TGW is owned by a different account than the one we are
        # scanning (it was shared into us, e.g. via AWS RAM).
        shared = bool(owner) and owner != account_id
        local_ids.add(tgw_id)
        node_id = _tgw_key(account_id, tgw_id)
        topo.add_node(
            "TransitGateway",
            node_id,
            tgwId=tgw_id,
            name=_tag_name(tgw.get("Tags")),
            accountId=account_id,
            accountAlias=aliases.get(account_id) or account_id,
            ownerAccountId=owner,
            ownerAlias=aliases.get(owner) if owner else None,
            asn=asn,
            mode="shared" if shared else "standalone",
            region=region,
            state=tgw.get("State"),
            defaultRouteTableAssociation=_stored(options.get("DefaultRouteTableAssociation")),
            defaultRouteTablePropagation=_stored(options.get("DefaultRouteTablePropagation")),
            vpnEcmpSupport=_stored(options.get("VpnEcmpSupport")),
            dnsSupport=_stored(options.get("DnsSupport")),
            multicastSupport=_stored(options.get("MulticastSupport")),
            encryptionState=_encryption_state(options),
            description=_stored(tgw.get("Description")),
            tags=_tags(tgw.get("Tags")),
        )
        # This account's view "contains" its TGW node (whether owned or shared-in).
        topo.add_edge(schema.REL_CONTAINS, "Account", account_id, "TransitGateway", node_id)
        if owner == account_id:
            owned.append(tgw_id)
    return owned, local_ids


@dataclass(frozen=True)
class NamedGateway:
    """A Direct Connect gateway known only from a transit gateway attachment."""

    gateway_id: str
    tgw_id: str
    tgw_owner: str
    region: str
    # It belongs to the scanned account.
    own: bool


def _named_gateways(attachments: list[dict[str, Any]], account_id: str, region: str) -> list[NamedGateway]:
    return [
        NamedGateway(
            att["ResourceId"],
            att["TransitGatewayId"],
            att.get("TransitGatewayOwnerId") or account_id,
            region,
            (att.get("ResourceOwnerId") or account_id) == account_id,
        )
        for att in attachments
        if att.get("ResourceType") == "direct-connect-gateway"
        and att.get("ResourceId")
        and att.get("TransitGatewayId")
        and att.get("State") not in ("deleting", "deleted")
    ]


def _collect_transit_gateway_attachments(
    attachments: list[dict[str, Any]],
    topo: Topology,
    account_id: str,
    region: str = "",
    sink: Any = None,
) -> None:
    for att in attachments:
        att_id = att.get("TransitGatewayAttachmentId")
        tgw_id = att.get("TransitGatewayId")
        res_type = att.get("ResourceType")
        res_id = att.get("ResourceId")
        _record(sink, "TransitGatewayAttachment", att_id, region, att)

        # Peering attachments carry no usable ResourceId here; the peer TGW id
        # only appears in describe_transit_gateway_peering_attachments, handled
        # separately in _collect_transit_gateway_peerings.
        if res_type == "peering":
            continue

        # Scope the attachment to the *resource owner*'s logical TGW, not the
        # scanning account. On a shared TGW the owner scan sees every account's
        # attachment; linking each one to <owner>::<tgw> keeps a logical TGW
        # attached only to its own account's VPCs (so expanding it never pulls in
        # another account's VPCs). Ownership follows the resource owner too, so
        # account-scoped pruning stays consistent across scans.
        owner = att.get("ResourceOwnerId") or account_id

        topo.add_node(
            "TransitGatewayAttachment",
            att_id,
            owning_account=owner,
            attachmentId=att_id,
            type=res_type,
            resourceId=res_id,
            state=att.get("State"),
            tags=_tags(att.get("Tags")),
        )
        topo.add_edge(
            schema.REL_HAS_ATTACHMENT,
            "TransitGateway",
            _tgw_key(owner, tgw_id),
            "TransitGatewayAttachment",
            att_id,
            owning_account=owner,
        )
        if res_type == "vpc":
            topo.add_edge(
                schema.REL_ATTACHES,
                "TransitGatewayAttachment",
                att_id,
                "Vpc",
                _view_key(owner, res_id),
                owning_account=owner,
            )
        elif res_type == "vpn":
            topo.add_edge(
                schema.REL_ATTACHES,
                "TransitGatewayAttachment",
                att_id,
                "VpnConnection",
                res_id,
                owning_account=owner,
            )


def _collect_transit_gateway_peerings(
    ec2,
    topo: Topology,
    region: str,
    aliases: dict[str, str],
    account_id: str,
    local_ids: set[str],
    sink: Any = None,
) -> None:
    """Capture TGW-to-TGW peering as first-class PEERS_WITH links.

    The generic attachment API returns an empty ResourceId for peering, so the
    peer transit gateway id must come from the peering-attachment API instead.
    The peer TGW may live in another region/account; it is still added as a node
    (with whatever region/owner info is available) so the link can be shown.

    A side that is one of this account's own TGWs is scoped to the scanning
    account (so it matches the node created in ``_collect_transit_gateways``); the
    remote side is scoped to its owner account.
    """
    try:
        peerings = _paginate(
            ec2, "describe_transit_gateway_peering_attachments", "TransitGatewayPeeringAttachments"
        )
    except Exception as exc:  # noqa: BLE001 - peering API may be unavailable/denied
        _detail_failed(topo, exc, f"transit gateway peerings {region}")
        return

    def _side_node_id(info: dict[str, Any]) -> str | None:
        tgw_id = info.get("TransitGatewayId")
        if not tgw_id:
            return None
        owner = info.get("OwnerId")
        is_local = tgw_id in local_ids
        scope = account_id if is_local else (owner or account_id)
        node_id = _tgw_key(scope, tgw_id)
        props: dict[str, Any] = {
            "tgwId": tgw_id,
            "region": info.get("Region") or region,
            "accountId": scope,
            "accountAlias": aliases.get(scope),
            "ownerAccountId": owner,
            "ownerAlias": aliases.get(owner) if owner else None,
        }
        if is_local:
            props["mode"] = "shared" if owner and owner != account_id else "standalone"
        # A remote peer belongs to its own account; scoping ownership to it keeps
        # account-scoped pruning from fighting over the node across scans.
        topo.add_node("TransitGateway", node_id, owning_account=scope, **props)
        return node_id

    for peer in peerings:
        _record(
            sink,
            "TransitGatewayPeeringAttachment",
            peer.get("TransitGatewayAttachmentId"),
            region,
            peer,
        )
        if peer.get("State") in ("deleted", "deleting", "failed", "rejected"):
            continue
        req_node = _side_node_id(peer.get("RequesterTgwInfo", {}) or {})
        acc_node = _side_node_id(peer.get("AccepterTgwInfo", {}) or {})
        if not req_node or not acc_node:
            continue
        topo.add_edge(schema.REL_PEERS_WITH, "TransitGateway", req_node, "TransitGateway", acc_node)


def _collect_security_rules(ec2, region: str, account_id: str, topo: Topology, sink: Any = None) -> None:
    """Network ACLs, security groups, and prefix lists, each on its own.

    They are detail on what the scan already has: a failure must not skip the rest.
    """
    prefix_lists: set[str] = set()
    for name, collect_part in (
        (part.NETWORK_ACLS, lambda: _collect_network_acls(ec2, region, account_id, topo, sink)),
        (
            part.SECURITY_GROUPS,
            lambda: prefix_lists.update(_collect_security_groups(ec2, region, account_id, topo, sink)),
        ),
        (part.SECURITY_GROUP_VPCS, lambda: _collect_security_group_vpcs(ec2, region, account_id, topo, sink)),
        (part.NETWORK_INTERFACES, lambda: _collect_security_group_use(ec2, region, account_id, topo, sink)),
        (part.PREFIX_LISTS, lambda: _collect_prefix_lists(ec2, region, account_id, prefix_lists, topo, sink)),
    ):
        try:
            with _part(topo, name, region):
                collect_part()
        except Exception:  # noqa: BLE001 - the region goes on without this part
            logger.exception("Failed to collect %s in %s", name, region)
            topo.mark_incomplete(f"{name} {region}")


def _collect_security_groups(
    ec2, region: str, account_id: str, topo: Topology, sink: Any = None
) -> set[str]:
    """Every group with its rules. Returns the ids of the prefix lists they name."""
    groups = _paginate(ec2, "describe_security_groups", "SecurityGroups")
    seen = {group.get("GroupId") for group in groups}
    prefix_lists: set[str] = set()

    def group_key(pair: dict[str, Any]) -> str:
        # A group this account can see has its own node here. Any other one is
        # its owner's, and stays an id when that account is not collected.
        group_id = pair["GroupId"]
        return _view_key(account_id if group_id in seen else pair.get("UserId") or account_id, group_id)

    for group in groups:
        group_id = group.get("GroupId")
        _record(sink, "SecurityGroup", group_id, region, group)
        if not group_id:
            continue
        node_id = _view_key(account_id, group_id)
        ingress = sg.rule_rows(group.get("IpPermissions"), group_key, _stored)
        egress = sg.rule_rows(group.get("IpPermissionsEgress"), group_key, _stored)
        topo.add_node(
            "SecurityGroup",
            node_id,
            groupId=group_id,
            name=_stored(group.get("GroupName")),
            description=_stored(group.get("Description")),
            vpcId=_stored(group.get("VpcId")),
            ownerAccountId=_stored(group.get("OwnerId")),
            accountId=account_id,
            region=region,
            # Written when empty too: a write merges, so the last removed rule
            # would stay otherwise.
            ingress=ingress,
            egress=egress,
            tags=_tags(group.get("Tags")),
        )
        if group.get("VpcId"):
            topo.add_edge(
                schema.REL_HAS_SECURITY_GROUP, "Vpc", _view_key(account_id, group["VpcId"]), "SecurityGroup", node_id
            )
        for peer, traffic in sg.references(ingress, egress, "groupNodeId").items():
            topo.add_edge(schema.REL_REFERENCES, "SecurityGroup", node_id, "SecurityGroup", peer, **traffic)
        for prefix_list, traffic in sg.references(ingress, egress, "prefixListId").items():
            prefix_lists.add(prefix_list)
            topo.add_edge(
                schema.REL_REFERENCES,
                "SecurityGroup",
                node_id,
                "PrefixList",
                _view_key(account_id, prefix_list),
                **traffic,
            )
    return prefix_lists


def _collect_security_group_vpcs(
    ec2, region: str, account_id: str, topo: Topology, sink: Any = None
) -> None:
    """The other VPCs a group is associated with."""
    for item in _paginate(ec2, "describe_security_group_vpc_associations", "SecurityGroupVpcAssociations"):
        group_id, vpc_id = item.get("GroupId"), item.get("VpcId")
        if not group_id or not vpc_id:
            continue
        _record(sink, "SecurityGroupVpcAssociation", f"{group_id}-{vpc_id}", region, item)
        if item.get("State") == "associated":
            topo.add_edge(
                schema.REL_HAS_SECURITY_GROUP,
                "Vpc",
                _view_key(account_id, vpc_id),
                "SecurityGroup",
                _view_key(account_id, group_id),
            )


def _collect_security_group_use(
    ec2, region: str, account_id: str, topo: Topology, sink: Any = None
) -> None:
    """Which groups each subnet uses, and through which resources."""
    enis = _paginate(ec2, "describe_network_interfaces", "NetworkInterfaces")
    for eni in enis:
        _record(sink, "NetworkInterface", eni.get("NetworkInterfaceId"), region, eni)
    for (subnet_id, group_id), users in sg.group_users(enis).items():
        topo.add_edge(
            schema.REL_USES_SECURITY_GROUP,
            "Subnet",
            _view_key(account_id, subnet_id),
            "SecurityGroup",
            _view_key(account_id, group_id),
            users=users,
        )


def _collect_prefix_lists(
    ec2, region: str, account_id: str, wanted: set[str], topo: Topology, sink: Any = None
) -> None:
    """The prefix lists that a security group rule names, with their ranges."""
    if not wanted:
        return
    for item in _paginate(ec2, "describe_managed_prefix_lists", "PrefixLists"):
        list_id = item.get("PrefixListId")
        if list_id not in wanted:
            continue
        _record(sink, "PrefixList", list_id, region, item)
        contents: dict[str, Any] = {}
        try:
            entries = _paginate(ec2, "get_managed_prefix_list_entries", "Entries", PrefixListId=list_id)
            _record(sink, "PrefixListEntries", list_id, region, {"PrefixListId": list_id, "Entries": entries})
            contents = {
                "entryCount": len(entries),
                # Of the whole list, before the cut.
                "openToInternet": any(entry.get("Cidr") in sg.ANYWHERE for entry in entries),
                "ranges": [
                    {
                        key: value
                        for key, value in (
                            ("cidr", entry.get("Cidr")),
                            ("description", _stored(entry.get("Description"))),
                        )
                        if value is not None
                    }
                    for entry in entries[: sg.MAX_RANGES]
                ],
            }
        except Exception as exc:  # noqa: BLE001 - the list keeps its name without its ranges
            _detail_failed(topo, exc, f"prefix list entries {region}")
        topo.add_node(
            "PrefixList",
            _view_key(account_id, list_id),
            prefixListId=list_id,
            name=_stored(item.get("PrefixListName")),
            addressFamily=_stored(item.get("AddressFamily")),
            ownerAccountId=_stored(item.get("OwnerId")),
            kind=sg.prefix_list_kind(item.get("OwnerId"), account_id),
            accountId=account_id,
            region=region,
            tags=_tags(item.get("Tags")),
            **contents,
        )


def _network_acl_entry(entry: dict[str, Any]) -> dict[str, Any]:
    """One rule as a flat row, only with the fields it has."""
    ports = entry.get("PortRange") or {}
    icmp = entry.get("IcmpTypeCode") or {}
    row = {
        "ruleNumber": entry.get("RuleNumber"),
        "action": entry.get("RuleAction"),
        "egress": bool(entry.get("Egress")),
        "protocol": entry.get("Protocol"),
        "cidr": entry.get("CidrBlock") or entry.get("Ipv6CidrBlock"),
        "fromPort": ports.get("From"),
        "toPort": ports.get("To"),
        "icmpType": icmp.get("Type"),
        "icmpCode": icmp.get("Code"),
    }
    return {key: value for key, value in row.items() if value is not None}


def _collect_network_acls(
    ec2, region: str, account_id: str, topo: Topology, sink: Any = None
) -> None:
    for acl in _paginate(ec2, "describe_network_acls", "NetworkAcls"):
        acl_id = acl.get("NetworkAclId")
        _record(sink, "NetworkAcl", acl_id, region, acl)
        if not acl_id:
            continue
        node_id = _view_key(account_id, acl_id)
        # The order AWS checks them in: the lowest number first.
        entries = sorted(
            (_network_acl_entry(entry) for entry in acl.get("Entries") or []),
            key=lambda row: (row["egress"], row.get("ruleNumber", 0)),
        )
        topo.add_node(
            "NetworkAcl",
            node_id,
            networkAclId=acl_id,
            name=_tag_name(acl.get("Tags")),
            isDefault=bool(acl.get("IsDefault")),
            vpcId=_stored(acl.get("VpcId")),
            ownerAccountId=_stored(acl.get("OwnerId")),
            accountId=account_id,
            region=region,
            entries=entries or None,
            tags=_tags(acl.get("Tags")),
        )
        if acl.get("VpcId"):
            topo.add_edge(
                schema.REL_HAS_NETWORK_ACL, "Vpc", _view_key(account_id, acl["VpcId"]), "NetworkAcl", node_id
            )
        for association in acl.get("Associations") or []:
            subnet_id = association.get("SubnetId")
            if subnet_id:
                topo.add_edge(
                    schema.REL_USES_NETWORK_ACL,
                    "Subnet",
                    _view_key(account_id, subnet_id),
                    "NetworkAcl",
                    node_id,
                )


def _collect_internet_gateways(
    ec2, account_id: str, topo: Topology, region: str = "", sink: Any = None
) -> None:
    for igw in _paginate(ec2, "describe_internet_gateways", "InternetGateways"):
        igw_id = igw.get("InternetGatewayId")
        _record(sink, "InternetGateway", igw_id, region, igw)
        topo.add_node(
            "InternetGateway",
            igw_id,
            igwId=igw_id,
            name=_tag_name(igw.get("Tags")),
            tags=_tags(igw.get("Tags")),
        )
        for attachment in igw.get("Attachments", []):
            vpc_id = attachment.get("VpcId")
            if not vpc_id:
                continue
            topo.add_edge(
                schema.REL_HAS_IGW, "Vpc", _view_key(account_id, vpc_id), "InternetGateway", igw_id
            )


def _collect_nat_gateways(
    ec2, region: str, account_id: str, topo: Topology, sink: Any = None
) -> None:
    for nat in _paginate(ec2, "describe_nat_gateways", "NatGateways"):
        nat_id = nat.get("NatGatewayId")
        _record(sink, "NatGateway", nat_id, region, nat)
        if not nat_id:
            continue
        subnet_id = nat.get("SubnetId")
        nat_key = _view_key(account_id, nat_id)
        addresses = _nat_address_props(nat.get("NatGatewayAddresses"))
        topo.add_node(
            "NatGateway",
            nat_key,
            natId=nat_id,
            name=_tag_name(nat.get("Tags")),
            subnetId=subnet_id,
            state=nat.get("State"),
            accountId=account_id,
            region=region,
            publicIp=addresses["publicIp"],
            privateIp=addresses["privateIp"],
            isPrimary=addresses["isPrimary"],
            addresses=addresses["addresses"],
            connectivityType=_stored(nat.get("ConnectivityType")),
            availabilityMode=_stored(nat.get("AvailabilityMode")),
            tags=_tags(nat.get("Tags")),
        )
        if subnet_id:
            topo.add_edge(
                schema.REL_HAS_NATGW,
                "Subnet",
                _view_key(account_id, subnet_id),
                "NatGateway",
                nat_key,
            )


def _cf_name(item: dict[str, Any]) -> str | None:
    """First alias, otherwise the comment. The id is the fallback when both are absent."""
    for alias in (item.get("Aliases") or {}).get("Items") or []:
        name = _stored(alias)
        if name:
            return str(name)
    comment = _stored(item.get("Comment"))
    return str(comment) if comment else None


def _cf_origins(item: dict[str, Any]) -> list[dict[str, str]] | None:
    """Origin name is the Origins item Id. Drop an entry that lacks a name or domain."""
    rows: list[dict[str, str]] = []
    for origin in (item.get("Origins") or {}).get("Items") or []:
        name = _stored(origin.get("Id"))
        domain = _stored(origin.get("DomainName"))
        if not name or not domain:
            continue
        rows.append({"name": str(name), "domain": str(domain)})
    return rows or None


def _cf_origin_group_ids(item: dict[str, Any]) -> set[str]:
    ids: set[str] = set()
    for group in (item.get("OriginGroups") or {}).get("Items") or []:
        group_id = _stored(group.get("Id"))
        if group_id:
            ids.add(str(group_id))
    return ids


def _cf_behavior(
    behavior: dict[str, Any] | None, groups: set[str], *, default: bool
) -> dict[str, Any] | None:
    if not behavior:
        return None
    target = _stored(behavior.get("TargetOriginId"))
    if default:
        path = "Default (*)"
    else:
        path = _stored(behavior.get("PathPattern"))
    if not path or not target:
        return None
    target_id = str(target)
    return {
        "pathPattern": str(path),
        "target": target_id,
        "originGroup": target_id in groups,
    }


def _cf_behaviors(item: dict[str, Any]) -> list[dict[str, Any]] | None:
    groups = _cf_origin_group_ids(item)
    rows: list[dict[str, Any]] = []
    default = _cf_behavior(item.get("DefaultCacheBehavior"), groups, default=True)
    if default:
        rows.append(default)
    for behavior in (item.get("CacheBehaviors") or {}).get("Items") or []:
        row = _cf_behavior(behavior, groups, default=False)
        if row:
            rows.append(row)
    return rows or None


def _cloudfront_items(client) -> list[dict[str, Any]]:
    """Items from list_distributions. The list is nested under DistributionList."""
    if client.can_paginate("list_distributions"):
        items: list[dict[str, Any]] = []
        for page in client.get_paginator("list_distributions").paginate():
            listing = page.get("DistributionList") or {}
            items.extend(listing.get("Items") or [])
        return items
    listing = client.list_distributions().get("DistributionList") or {}
    return list(listing.get("Items") or [])


def _cf_web_acl_arn(item: dict[str, Any]) -> str | None:
    """The WAFv2 web ACL ARN. A classic WAF id is not a node on this map."""
    value = _stored(item.get("WebACLId"))
    if isinstance(value, str) and value.startswith("arn:") and ":wafv2:" in value:
        return value
    return None


def _collect_cloudfront(client, account_id: str, topo: Topology, sink: Any = None) -> None:
    """Distributions for one account. No region, VPC, or subnet edges."""
    for item in _cloudfront_items(client):
        dist_id = _stored(item.get("Id"))
        dist_id = str(dist_id) if dist_id else None
        _record(sink, "CloudFront", dist_id, "global", item)
        if not dist_id:
            continue
        topo.add_node(
            "CloudFront",
            dist_id,
            distributionId=dist_id,
            name=_cf_name(item),
            domainName=_stored(item.get("DomainName")),
            status=_stored(item.get("Status")),
            accountId=account_id,
            origins=_cf_origins(item),
            behaviors=_cf_behaviors(item),
            webAclArn=_cf_web_acl_arn(item),
        )
        topo.add_edge(schema.REL_CONTAINS, "Account", account_id, "CloudFront", dist_id)
        # The distribution is what names its web ACL. The writer drops this
        # edge when the ACL itself could not be read.
        topo.add_edge(schema.REL_PROTECTS, "WafWebAcl", _cf_web_acl_arn(item), "CloudFront", dist_id)


def _collect_load_balancers(
    elbv2, region: str, account_id: str, topo: Topology, sink: Any = None
) -> None:
    """ELBv2 application, network, and gateway balancers. Not classic ELB."""
    for lb in _paginate(elbv2, "describe_load_balancers", "LoadBalancers"):
        arn = lb.get("LoadBalancerArn")
        _record(sink, "LoadBalancer", arn, region, lb)
        if not arn:
            continue
        state = lb.get("State") or {}
        topo.add_node(
            "LoadBalancer",
            arn,
            lbArn=arn,
            name=_stored(lb.get("LoadBalancerName")),
            dnsName=_stored(lb.get("DNSName")),
            scheme=_stored(lb.get("Scheme")),
            state=_stored(state.get("Code")),
            type=_stored(lb.get("Type")),
            ipAddressType=_stored(lb.get("IpAddressType")),
            publicIp=_lb_public_ip(lb),
            allocationIds=_lb_allocation_ids(lb),
            accountId=account_id,
            region=region,
        )
        topo.add_edge(schema.REL_CONTAINS, "Account", account_id, "LoadBalancer", arn)
        topo.add_edge(schema.REL_IN_REGION, "LoadBalancer", arn, "Region", region)

        if get_settings().collect_security_rules:
            for group_id in lb.get("SecurityGroups") or []:
                topo.add_edge(
                    schema.REL_USES_SECURITY_GROUP,
                    "LoadBalancer",
                    arn,
                    "SecurityGroup",
                    _view_key(account_id, group_id),
                )

        vpc_id = lb.get("VpcId")
        if vpc_id and _has_node(topo, "Vpc", _view_key(account_id, vpc_id)):
            topo.add_edge(
                schema.REL_HAS_LOAD_BALANCER,
                "Vpc",
                _view_key(account_id, vpc_id),
                "LoadBalancer",
                arn,
            )

        seen_subnets: set[str] = set()
        for zone in lb.get("AvailabilityZones") or []:
            zone_name = zone.get("ZoneName")
            if zone_name and _has_node(topo, "AvailabilityZone", zone_name):
                topo.add_edge(
                    schema.REL_IN_AZ, "LoadBalancer", arn, "AvailabilityZone", zone_name
                )
            subnet_id = zone.get("SubnetId")
            if not subnet_id or subnet_id in seen_subnets:
                continue
            seen_subnets.add(subnet_id)
            subnet_key = _view_key(account_id, subnet_id)
            if _has_node(topo, "Subnet", subnet_key):
                topo.add_edge(
                    schema.REL_HAS_LOAD_BALANCER,
                    "Subnet",
                    subnet_key,
                    "LoadBalancer",
                    arn,
                )


def _one_or_list(values: list[str]) -> str | list[str] | None:
    unique: list[str] = []
    seen: set[str] = set()
    for value in values:
        if not value or value in seen:
            continue
        seen.add(value)
        unique.append(value)
    if not unique:
        return None
    if len(unique) == 1:
        return unique[0]
    return unique


def _optional_items(topo: Topology, client, method: str, result_key: str, **kwargs) -> list[dict[str, Any]]:
    """Paginated items for one API. A denied or missing call leaves the API stored."""
    try:
        return _paginate(client, method, result_key, **kwargs)
    except Exception as exc:  # noqa: BLE001 - methods are detail; the API itself still belongs on the map
        _detail_failed(topo, exc, f"api gateway {method}")
        return []


def _rest_api_arn(region: str, api_id: str) -> str:
    return f"arn:aws:apigateway:{region}::/restapis/{api_id}"


def _http_api_arn(region: str, api_id: str) -> str:
    return f"arn:aws:apigateway:{region}::/apis/{api_id}"


def _execute_api_host(api_id: str, region: str) -> str:
    return f"https://{api_id}.execute-api.{region}.amazonaws.com"


def _endpoint_type(api: dict[str, Any]) -> str | None:
    types = (api.get("endpointConfiguration") or {}).get("types") or []
    names = [item.strip() for item in types if isinstance(item, str) and item.strip()]
    if not names:
        return None
    if len(names) == 1:
        return names[0]
    return ", ".join(names)


def _rest_endpoints(
    api_id: str, region: str, stages: list[dict[str, Any]]
) -> str | list[str] | None:
    host = _execute_api_host(api_id, region)
    names = [
        stage.get("stageName").strip()
        for stage in stages
        if isinstance(stage.get("stageName"), str) and stage.get("stageName").strip()
    ]
    if not names:
        return host
    return _one_or_list([f"{host}/{name}" for name in names])


def _http_endpoints(
    api_endpoint: str | None, stages: list[dict[str, Any]]
) -> str | list[str] | None:
    endpoint = _stored(api_endpoint)
    if not isinstance(endpoint, str):
        return None
    endpoint = endpoint.rstrip("/")
    named: list[str] = []
    has_default = False
    for stage in stages:
        name = stage.get("StageName")
        if not isinstance(name, str) or not name.strip():
            continue
        if name == "$default":
            has_default = True
        else:
            named.append(f"{endpoint}/{name.strip()}")
    if not named:
        return endpoint
    urls = ([endpoint] if has_default else []) + named
    return _one_or_list(urls)


def _rest_methods(resources: list[dict[str, Any]]) -> list[dict[str, str]] | None:
    rows: list[dict[str, str]] = []
    for resource in resources:
        path = resource.get("path")
        methods = resource.get("resourceMethods") or {}
        if not isinstance(path, str) or not path or not isinstance(methods, dict):
            continue
        for method in methods:
            if not isinstance(method, str) or not method.strip():
                continue
            rows.append({"method": method.strip(), "path": path})
    rows.sort(key=lambda row: (row["path"], row["method"]))
    return rows or None


def _route_methods(routes: list[dict[str, Any]]) -> list[dict[str, str]] | None:
    rows: list[dict[str, str]] = []
    for route in routes:
        key = route.get("RouteKey")
        if not isinstance(key, str) or not key.strip():
            continue
        method, sep, path = key.strip().partition(" ")
        if sep:
            rows.append({"method": method, "path": path})
        else:
            rows.append({"method": method, "path": method})
    rows.sort(key=lambda row: (row["path"], row["method"]))
    return rows or None


def _lbs_by_dns(topo: Topology) -> dict[str, str]:
    """Balancer ARN by DNS name, for an integration that names a balancer by URL."""
    return {
        str(node.properties["dnsName"]).lower(): node.id
        for node in topo.nodes
        if node.label == "LoadBalancer" and node.properties.get("dnsName")
    }


def _integration_lb(uri: Any, lbs_by_dns: dict[str, str]) -> str | None:
    """The balancer an integration URI names. A stage variable names nothing yet."""
    if not isinstance(uri, str) or not uri:
        return None
    if ":listener/" in uri:
        head, tail = uri.split(":listener/", 1)
        return f"{head}:loadbalancer/{'/'.join(tail.split('/')[:3])}"
    if ":loadbalancer/" in uri:
        return uri
    host = urlsplit(uri).hostname
    return lbs_by_dns.get(host.lower()) if host else None


def _rest_integrated_lbs(
    resources: list[dict[str, Any]],
    vpc_links: dict[str, list[str]],
    lbs_by_dns: dict[str, str],
) -> set[str]:
    """Balancers behind a REST API's methods, through a VPC link or by URL."""
    found: set[str] = set()
    for resource in resources:
        methods = resource.get("resourceMethods")
        if not isinstance(methods, dict):
            continue
        for method in methods.values():
            integration = (method or {}).get("methodIntegration") or {}
            if integration.get("connectionType") == "VPC_LINK":
                found.update(vpc_links.get(str(integration.get("connectionId")), []))
                continue
            lb = _integration_lb(integration.get("uri"), lbs_by_dns)
            if lb:
                found.add(lb)
    return found


def _link_integrations(topo: Topology, api_arn: str, lb_arns: set[str]) -> None:
    for lb_arn in sorted(lb_arns):
        if _has_node(topo, "LoadBalancer", lb_arn):
            topo.add_edge(schema.REL_INTEGRATES_WITH, "ApiGateway", api_arn, "LoadBalancer", lb_arn)


def _collect_api_gateways(
    rest,
    http,
    region: str,
    account_id: str,
    topo: Topology,
    sink: Any = None,
    ec2: Any = None,
) -> None:
    """REST, HTTP, and WebSocket APIs in one region. Not a global service."""
    try:
        with _part(topo, part.REST_APIS, region):
            _collect_rest_apis(rest, region, account_id, topo, sink, ec2)
    except Exception:  # noqa: BLE001 - a failed REST call must not skip HTTP APIs
        logger.exception("Failed to collect REST APIs in %s", region)
        topo.mark_incomplete(f"rest apis {region}")
    try:
        with _part(topo, part.HTTP_APIS, region):
            _collect_http_apis(http, region, account_id, topo, sink)
    except Exception:  # noqa: BLE001 - a failed HTTP call must not undo REST APIs
        logger.exception("Failed to collect HTTP APIs in %s", region)
        topo.mark_incomplete(f"http apis {region}")


def _vpc_endpoint_vpcs(topo: Topology, ec2, region: str, sink: Any = None) -> dict[str, str]:
    """Interface endpoint id -> its VPC id, for private REST APIs. Never the policy."""
    out: dict[str, str] = {}
    if ec2 is None:
        return out
    try:
        endpoints = _paginate(ec2, "describe_vpc_endpoints", "VpcEndpoints")
    except Exception as exc:  # noqa: BLE001 - a denied call leaves the APIs without a VPC
        _detail_failed(topo, exc, f"vpc endpoints {region}")
        return out
    for endpoint in endpoints:
        endpoint_id = endpoint.get("VpcEndpointId")
        _record(sink, "VpcEndpoint", endpoint_id, region, endpoint)
        vpc_id = endpoint.get("VpcId")
        if endpoint_id and vpc_id:
            out[str(endpoint_id)] = str(vpc_id)
    return out


def _private_api_vpcs(api: dict[str, Any], endpoint_vpcs: dict[str, str]) -> list[str]:
    """VPC ids a PRIVATE REST API is reached from, through its interface endpoints."""
    config = api.get("endpointConfiguration") or {}
    if "PRIVATE" not in (config.get("types") or []):
        return []
    vpcs: list[str] = []
    for endpoint_id in config.get("vpcEndpointIds") or []:
        vpc_id = endpoint_vpcs.get(str(endpoint_id))
        if vpc_id and vpc_id not in vpcs:
            vpcs.append(vpc_id)
    return vpcs


def _collect_rest_apis(
    client, region: str, account_id: str, topo: Topology, sink: Any = None, ec2: Any = None
) -> None:
    lbs_by_dns = _lbs_by_dns(topo)
    # Described only when a private API needs it.
    endpoint_vpcs: dict[str, str] | None = None
    vpc_links: dict[str, list[str]] = {}
    for link in _optional_items(topo, client, "get_vpc_links", "items"):
        link_id = link.get("id")
        _record(sink, "ApiGatewayVpcLink", link_id, region, link)
        if link_id:
            vpc_links[str(link_id)] = list(link.get("targetArns") or [])
    for api in _paginate(client, "get_rest_apis", "items"):
        api_id = _stored(api.get("id"))
        api_id = str(api_id) if api_id else None
        _record(sink, "ApiGateway", api_id, region, api)
        if not api_id:
            continue
        arn = _rest_api_arn(region, api_id)
        # `embed` is what returns each method's integration.
        resources = _optional_items(topo, client, "get_resources", "items", restApiId=api_id, embed=["methods"])
        stages = _optional_items(topo, client, "get_stages", "item", restApiId=api_id)
        for resource in resources:
            resource_id = resource.get("id")
            _record(
                sink,
                "ApiGatewayResource",
                f"{api_id}-{resource_id}" if resource_id else None,
                region,
                _with_parent(resource, "restApiId", api_id),
            )
        for stage in stages:
            stage_name = stage.get("stageName")
            _record(
                sink,
                "ApiGatewayStage",
                f"{api_id}-{stage_name}" if stage_name else None,
                region,
                _with_parent(stage, "restApiId", api_id),
            )
        topo.add_node(
            "ApiGateway",
            arn,
            apiArn=arn,
            apiId=api_id,
            name=_stored(api.get("name")),
            protocol="REST",
            endpointType=_endpoint_type(api),
            endpoint=_rest_endpoints(api_id, region, stages),
            methods=_rest_methods(resources),
            description=_stored(api.get("description")),
            accountId=account_id,
            region=region,
        )
        topo.add_edge(schema.REL_CONTAINS, "Account", account_id, "ApiGateway", arn)
        topo.add_edge(schema.REL_IN_REGION, "ApiGateway", arn, "Region", region)
        _link_integrations(topo, arn, _rest_integrated_lbs(resources, vpc_links, lbs_by_dns))
        if "PRIVATE" in ((api.get("endpointConfiguration") or {}).get("types") or []):
            if endpoint_vpcs is None:
                endpoint_vpcs = _vpc_endpoint_vpcs(topo, ec2, region, sink)
            for vpc_id in _private_api_vpcs(api, endpoint_vpcs):
                vpc_key = _view_key(account_id, vpc_id)
                if _has_node(topo, "Vpc", vpc_key):
                    topo.add_edge(schema.REL_HAS_API_GATEWAY, "Vpc", vpc_key, "ApiGateway", arn)


def _collect_http_apis(client, region: str, account_id: str, topo: Topology, sink: Any = None) -> None:
    """API Gateway v2. ProtocolType is HTTP or WEBSOCKET. Both are regional."""
    lbs_by_dns = _lbs_by_dns(topo)
    for api in _paginate(client, "get_apis", "Items"):
        api_id = _stored(api.get("ApiId"))
        api_id = str(api_id) if api_id else None
        _record(sink, "ApiGateway", api_id, region, api)
        if not api_id:
            continue
        arn = _http_api_arn(region, api_id)
        protocol = _stored(api.get("ProtocolType")) or "HTTP"
        routes = _optional_items(topo, client, "get_routes", "Items", ApiId=api_id)
        stages = _optional_items(topo, client, "get_stages", "Items", ApiId=api_id)
        integrations = _optional_items(topo, client, "get_integrations", "Items", ApiId=api_id)
        for integration in integrations:
            integration_id = integration.get("IntegrationId")
            _record(
                sink,
                "ApiGatewayIntegration",
                f"{api_id}-{integration_id}" if integration_id else None,
                region,
                _with_parent(integration, "ApiId", api_id),
            )
        for route in routes:
            route_id = route.get("RouteId") or route.get("RouteKey")
            _record(
                sink,
                "ApiGatewayRoute",
                f"{api_id}-{route_id}" if route_id else None,
                region,
                _with_parent(route, "ApiId", api_id),
            )
        for stage in stages:
            stage_name = stage.get("StageName")
            _record(
                sink,
                "ApiGatewayHttpStage",
                f"{api_id}-{stage_name}" if stage_name else None,
                region,
                _with_parent(stage, "ApiId", api_id),
            )
        topo.add_node(
            "ApiGateway",
            arn,
            apiArn=arn,
            apiId=api_id,
            name=_stored(api.get("Name")),
            protocol=protocol,
            endpoint=_http_endpoints(api.get("ApiEndpoint"), stages),
            methods=_route_methods(routes),
            description=_stored(api.get("Description")),
            accountId=account_id,
            region=region,
        )
        topo.add_edge(schema.REL_CONTAINS, "Account", account_id, "ApiGateway", arn)
        topo.add_edge(schema.REL_IN_REGION, "ApiGateway", arn, "Region", region)
        lb_arns = {_integration_lb(row.get("IntegrationUri"), lbs_by_dns) for row in integrations}
        _link_integrations(topo, arn, {lb for lb in lb_arns if lb})


def _single_key(value: Any) -> str | None:
    """The one key of a WAF union such as ``{"Block": {}}``."""
    if isinstance(value, dict) and value:
        return str(next(iter(value)))
    return None


def _waf_rule_row(rule: dict[str, Any], kind: str | None = None) -> dict[str, Any] | None:
    """One rule's summary. A statement's contents are not stored."""
    name = _stored(rule.get("Name"))
    if not name:
        return None
    statement = _single_key(rule.get("Statement"))
    rule_type = kind or (statement.removesuffix("Statement") if statement else None)
    row = {
        "name": str(name),
        "priority": rule.get("Priority"),
        "action": _single_key(rule.get("Action")) or _single_key(rule.get("OverrideAction")),
        "type": rule_type,
    }
    return {key: value for key, value in row.items() if value is not None}


def _waf_rule_rows(acl: dict[str, Any]) -> list[dict[str, Any]] | None:
    """Rules in evaluation order. Firewall Manager groups run before and after them."""
    def ordered(key: str) -> list[dict[str, Any]]:
        return sorted(acl.get(key) or [], key=lambda rule: rule.get("Priority", 0))

    fms = "FirewallManagerRuleGroup"
    rows = [
        *(_waf_rule_row(rule, fms) for rule in ordered("PreProcessFirewallManagerRuleGroups")),
        *(_waf_rule_row(rule) for rule in ordered("Rules")),
        *(_waf_rule_row(rule, fms) for rule in ordered("PostProcessFirewallManagerRuleGroups")),
    ]
    return [row for row in rows if row] or None


def _waf_web_acls(client, scope: str) -> list[dict[str, Any]]:
    """Every web ACL in a scope.

    wafv2 has no paginators. It can return ``NextMarker`` on the last page too,
    so an empty page is the end.
    """
    rows: list[dict[str, Any]] = []
    marker: str | None = None
    while True:
        kwargs: dict[str, Any] = {"Scope": scope, "Limit": 100}
        if marker:
            kwargs["NextMarker"] = marker
        page = client.list_web_acls(**kwargs)
        found = page.get("WebACLs") or []
        rows.extend(found)
        marker = page.get("NextMarker")
        if not found or not marker:
            return rows


def _waf_detail(topo: Topology, client, summary: dict[str, Any], scope: str) -> dict[str, Any] | None:
    """Rules and capacity, or None when the ACL cannot be read."""
    try:
        return client.get_web_acl(Name=summary.get("Name"), Scope=scope, Id=summary.get("Id"))["WebACL"]
    except Exception as exc:  # noqa: BLE001 - the ACL itself still belongs on the map
        _detail_failed(topo, exc, "web ACL detail")
        return None


def _waf_target(resource_type: str, resource_arn: str) -> tuple[str, str]:
    """Node for one associated resource. WAF names a REST API by its stage."""
    if resource_type == "API_GATEWAY":
        return "ApiGateway", resource_arn.split("/stages/", 1)[0]
    return "LoadBalancer", resource_arn


def _collect_waf_resources(
    client, acl_id: str, arn: str, region: str, topo: Topology, sink: Any = None
) -> None:
    for resource_type in _WAF_RESOURCE_TYPES:
        try:
            found = client.list_resources_for_web_acl(WebACLArn=arn, ResourceType=resource_type)
        except Exception as exc:  # noqa: BLE001 - one type failing must not hide the other
            _detail_failed(topo, exc, f"web ACL resources {region}")
            continue
        resource_arns = found.get("ResourceArns") or []
        _record(
            sink,
            "WafWebAclResources",
            f"{acl_id}-{resource_type}",
            region,
            {"WebACLArn": arn, "ResourceType": resource_type, "ResourceArns": resource_arns},
        )
        for resource_arn in resource_arns:
            label, target = _waf_target(resource_type, resource_arn)
            if _has_node(topo, label, target):
                topo.add_edge(schema.REL_PROTECTS, "WafWebAcl", arn, label, target)


def _collect_waf(
    client, region: str, scope: str, account_id: str, topo: Topology, sink: Any = None
) -> None:
    """Web ACLs of one scope. An ACL with no association is still an object.

    A CLOUDFRONT-scope ACL has no ``region`` property, like a distribution. Its
    links come from the distributions (see ``_collect_cloudfront``). ``region``
    here is the sample label of that scope.
    """
    regional = scope == WAF_SCOPE_REGIONAL
    for summary in _waf_web_acls(client, scope):
        detail = _waf_detail(topo, client, summary, scope)
        acl = detail or summary
        acl_id = _stored(acl.get("Id"))
        arn = _stored(acl.get("ARN"))
        _record(sink, "WafWebAcl", acl_id, region, _with_parent(acl, "Scope", scope))
        if not arn:
            continue
        rules = _waf_rule_rows(acl)
        topo.add_node(
            "WafWebAcl",
            arn,
            webAclArn=arn,
            webAclId=acl_id,
            name=_stored(acl.get("Name")),
            scope=scope,
            capacity=_stored(acl.get("Capacity")),
            defaultAction=_single_key(acl.get("DefaultAction")),
            description=_stored(acl.get("Description")),
            managedByFirewallManager=_stored(acl.get("ManagedByFirewallManager")),
            labelNamespace=_stored(acl.get("LabelNamespace")),
            ruleCount=len(rules or []) if detail else None,
            rules=rules,
            accountId=account_id,
            region=region if regional else None,
        )
        topo.add_edge(schema.REL_CONTAINS, "Account", account_id, "WafWebAcl", arn)
        if regional:
            topo.add_edge(schema.REL_IN_REGION, "WafWebAcl", arn, "Region", region)
            _collect_waf_resources(client, str(acl_id), arn, region, topo, sink)


def _shield_target(
    resource_arn: str | None, lb_by_allocation: dict[str, str]
) -> tuple[str, str] | None:
    """The drawn object a protection names. None for anything the map does not draw."""
    if not resource_arn:
        return None
    if ":distribution/" in resource_arn:
        return "CloudFront", resource_arn.rsplit("/", 1)[-1]
    if ":eip-allocation/" in resource_arn:
        lb_arn = lb_by_allocation.get(resource_arn.rsplit("/", 1)[-1])
        return ("LoadBalancer", lb_arn) if lb_arn else None
    if ":loadbalancer/" in resource_arn:
        return "LoadBalancer", resource_arn
    return None


def _shield_subscription_props(subscription: dict[str, Any]) -> dict[str, Any]:
    return {
        "subscriptionStart": _iso(subscription.get("StartTime")),
        "subscriptionEnd": _iso(subscription.get("EndTime")),
        "timeCommitmentSeconds": _stored(subscription.get("TimeCommitmentInSeconds")),
        "autoRenew": _stored(subscription.get("AutoRenew")),
        "proactiveEngagementStatus": _stored(subscription.get("ProactiveEngagementStatus")),
    }


def _collect_shield(client, account_id: str, topo: Topology, sink: Any = None) -> None:
    """Shield Advanced protections. An account without the subscription has none."""
    try:
        subscription = client.describe_subscription().get("Subscription")
        protections = _paginate(client, "list_protections", "Protections") if subscription else []
    except client.exceptions.ResourceNotFoundException:
        logger.info("Account %s has no Shield Advanced subscription", account_id)
        return
    if not subscription:
        return
    _record(sink, "ShieldSubscription", account_id, GLOBAL_SAMPLE_REGION, subscription)
    plan = _shield_subscription_props(subscription)
    lb_by_allocation = {
        allocation: node.id
        for node in topo.nodes
        if node.label == "LoadBalancer"
        for allocation in node.properties.get("allocationIds") or []
    }
    for protection in protections:
        protection_id = _stored(protection.get("Id"))
        _record(sink, "ShieldProtection", protection_id, GLOBAL_SAMPLE_REGION, protection)
        if not protection_id:
            continue
        resource_arn = _stored(protection.get("ResourceArn"))
        automatic = protection.get("ApplicationLayerAutomaticResponseConfiguration") or {}
        topo.add_node(
            "ShieldProtection",
            protection_id,
            protectionId=protection_id,
            name=_stored(protection.get("Name")),
            resourceArn=resource_arn,
            protectionArn=_stored(protection.get("ProtectionArn")),
            healthCheckCount=len(protection.get("HealthCheckIds") or []),
            l7AutoResponse=_stored(automatic.get("Status")),
            accountId=account_id,
            **plan,
        )
        topo.add_edge(schema.REL_CONTAINS, "Account", account_id, "ShieldProtection", protection_id)
        target = _shield_target(resource_arn, lb_by_allocation)
        if target and _has_node(topo, *target):
            topo.add_edge(schema.REL_PROTECTS, "ShieldProtection", protection_id, *target)


def _collect_vpn_gateways(
    ec2, account_id: str, topo: Topology, region: str = "", sink: Any = None
) -> None:
    for vgw in ec2.describe_vpn_gateways().get("VpnGateways", []):
        vgw_id = vgw.get("VpnGatewayId")
        _record(sink, "VpnGateway", vgw_id, region, vgw)
        topo.add_node(
            "VpnGateway",
            vgw_id,
            vgwId=vgw_id,
            name=_tag_name(vgw.get("Tags")),
            state=vgw.get("State"),
            amazonSideAsn=_stored(vgw.get("AmazonSideAsn")),
            type=_stored(vgw.get("Type")),
            tags=_tags(vgw.get("Tags")),
        )
        for attachment in vgw.get("VpcAttachments", []):
            vpc_id = attachment.get("VpcId")
            if vpc_id and attachment.get("State") in (None, "attached", "attaching"):
                topo.add_edge(
                    schema.REL_ATTACHES, "VpnGateway", vgw_id, "Vpc", _view_key(account_id, vpc_id)
                )


def _collect_customer_gateways(
    ec2, account_id: str, region: str, aliases: dict[str, str], topo: Topology, sink: Any = None
) -> None:
    alias = aliases.get(account_id)
    for cgw in ec2.describe_customer_gateways().get("CustomerGateways", []):
        cgw_id = cgw.get("CustomerGatewayId")
        _record(sink, "CustomerGateway", cgw_id, region, cgw)
        topo.add_node(
            "CustomerGateway",
            cgw_id,
            cgwId=cgw_id,
            name=_tag_name(cgw.get("Tags")),
            ipAddress=cgw.get("IpAddress"),
            accountId=account_id,
            accountAlias=alias,
            region=region,
            state=cgw.get("State"),
            bgpAsn=cgw.get("BgpAsn"),
            type=_stored(cgw.get("Type")),
            tags=_tags(cgw.get("Tags")),
        )


def _collect_vpn_connections(
    ec2, account_id: str, topo: Topology, region: str = "", sink: Any = None
) -> None:
    vgw_ips: dict[str, list[str]] = {}
    for vpn in ec2.describe_vpn_connections().get("VpnConnections", []):
        vpn_id = vpn.get("VpnConnectionId")
        _record(sink, "VpnConnection", vpn_id, region, vpn)
        options = vpn.get("Options") or {}
        topo.add_node(
            "VpnConnection",
            vpn_id,
            vpnId=vpn_id,
            name=_tag_name(vpn.get("Tags")),
            state=vpn.get("State"),
            staticRoutesOnly=_stored(options.get("StaticRoutesOnly")),
            localIpv4NetworkCidr=_stored(options.get("LocalIpv4NetworkCidr")),
            remoteIpv4NetworkCidr=_stored(options.get("RemoteIpv4NetworkCidr")),
            vpnRoutes=_vpn_routes(vpn.get("Routes")),
            outsideIpAddress=_outside_ip_address(vpn),
            # A private IP VPN runs over the Direct Connect attachment it names.
            outsideIpAddressType=_stored(options.get("OutsideIpAddressType")),
            transportAttachmentId=_stored(options.get("TransportTransitGatewayAttachmentId")),
            tags=_tags(vpn.get("Tags")),
        )
        topo.add_edge(schema.REL_USES, "VpnConnection", vpn_id, "CustomerGateway", vpn.get("CustomerGatewayId"))
        if vpn.get("TransitGatewayId"):
            # This account's view of the gateway, owned or shared in.
            topo.add_edge(
                schema.REL_CONNECTS,
                "VpnConnection",
                vpn_id,
                "TransitGateway",
                _tgw_key(account_id, vpn["TransitGatewayId"]),
            )
        if vpn.get("VpnGatewayId"):
            topo.add_edge(schema.REL_CONNECTS, "VpnConnection", vpn_id, "VpnGateway", vpn["VpnGatewayId"])
            # AWS lists a removed connection for a while; its addresses are gone.
            if vpn.get("State") not in ("deleting", "deleted"):
                vgw_ips.setdefault(vpn["VpnGatewayId"], []).extend(_outside_ips(vpn))

    # A VGW has no address of its own, and a VpnConnection is never drawn.
    for vgw_id, addresses in vgw_ips.items():
        if _has_node(topo, "VpnGateway", vgw_id):
            topo.add_node("VpnGateway", vgw_id, outsideIpAddress=_one_or_list(addresses))


# ---------------------------------------------------------------------------
# Direct Connect
# ---------------------------------------------------------------------------
def _dx_pages(client, method: str, result_key: str) -> list[dict[str, Any]]:
    """Every item of a call that has pages and that botocore has no paginator for."""
    items: list[dict[str, Any]] = []
    token: dict[str, str] = {}
    while True:
        page = getattr(client, method)(**token)
        items.extend(page.get(result_key) or [])
        following = page.get("nextToken")
        if not following or following == token.get("nextToken"):
            return items
        token = {"nextToken": following}


def _add_dx_node(
    topo: Topology,
    label: str,
    node_id: str,
    owner: str,
    aliases: dict[str, str],
    item: dict[str, Any],
    props: dict[str, Any],
) -> None:
    """Two accounts can see one object. It is stamped with its real owner."""
    topo.add_node(
        label,
        node_id,
        owning_account=owner,
        **{schema.NODE_ID_KEYS[label]: node_id},
        accountId=owner,
        accountAlias=aliases.get(owner),
        tags=_tags(item.get("tags")),
        **{key: _stored(value) for key, value in props.items()},
    )


def _collect_direct_connect(
    session: AccountSession, region: str, topo: Topology, aliases: dict[str, str], sink: Any = None
) -> None:
    """The circuits, LAGs, and virtual interfaces of one region."""
    account_id = session.account_id
    # Circuit in a LAG -> the LAG, which stands for it.
    lag_of: dict[str, str] = {}
    try:
        client = session.client("directconnect", region)
        with _part(topo, part.DX_LAGS, region):
            for lag in _dx_pages(client, "describe_lags", "lags"):
                lag_id = lag.get("lagId")
                _record(sink, "DirectConnectLag", lag_id, region, lag)
                if not lag_id or dx.is_gone(lag.get("lagState")):
                    continue
                lag_of.update({c["connectionId"]: lag_id for c in lag.get("connections") or [] if c.get("connectionId")})
                owner = lag.get("ownerAccount") or account_id
                _add_dx_node(
                    topo, "DirectConnect", lag_id, owner, aliases, lag, {"region": region, **dx.lag_props(lag)}
                )
        with _part(topo, part.DX_CONNECTIONS, region):
            for item in _dx_pages(client, "describe_connections", "connections"):
                circuit = item.get("connectionId")
                _record(sink, "DirectConnectConnection", circuit, region, item)
                if not circuit or circuit in lag_of or dx.is_gone(item.get("connectionState")):
                    continue
                owner = item.get("ownerAccount") or account_id
                _add_dx_node(
                    topo, "DirectConnect", circuit, owner, aliases, item,
                    {"region": region, **dx.connection_props(item)},
                )
        with _part(topo, part.DX_INTERFACES, region):
            for vif in _dx_pages(client, "describe_virtual_interfaces", "virtualInterfaces"):
                _collect_direct_connect_vif(vif, region, account_id, topo, aliases, lag_of, sink)
    except Exception:  # noqa: BLE001 - a failed call must not skip the rest of the scan
        logger.exception("Failed to collect Direct Connect in %s", region)
        topo.mark_incomplete(f"direct connect {region}")


def _collect_direct_connect_vif(
    vif: dict[str, Any],
    region: str,
    account_id: str,
    topo: Topology,
    aliases: dict[str, str],
    lag_of: dict[str, str],
    sink: Any = None,
) -> None:
    vif_id = vif.get("virtualInterfaceId")
    _record(sink, "DirectConnectVif", vif_id, region, vif)
    if not vif_id or dx.is_gone(vif.get("virtualInterfaceState")):
        return
    owner = vif.get("ownerAccount") or account_id
    _add_dx_node(topo, "DirectConnectVif", vif_id, owner, aliases, vif, {"region": region, **dx.interface_props(vif)})
    circuit = vif.get("connectionId")
    # A hosted interface is seen from both accounts, so its links follow its owner.
    links = (
        (schema.REL_HAS_VIF, "DirectConnect", lag_of.get(circuit, circuit), "DirectConnectVif", vif_id),
        (schema.REL_CONNECTS, "DirectConnectVif", vif_id, "DirectConnectGateway", vif.get("directConnectGatewayId")),
        (schema.REL_CONNECTS, "DirectConnectVif", vif_id, "VpnGateway", vif.get("virtualGatewayId")),
    )
    for link in links:
        topo.add_edge(*link, owning_account=owner)


def _collect_direct_connect_gateways(
    session: AccountSession,
    regions: list[str],
    topo: Topology,
    aliases: dict[str, str],
    named: list[NamedGateway],
    sink: Any = None,
) -> None:
    """The account's gateways and what they are associated with. They are global,
    and any region answers for them, so the first one of the scan is asked."""
    account_id = session.account_id
    gateway_ids: list[str] | None = None
    try:
        client = session.client("directconnect", regions[0] if regions else GLOBAL_API_REGION)
        with _part(topo, part.DX_GATEWAYS):
            gateways = _paginate(client, "describe_direct_connect_gateways", "directConnectGateways")
            gateway_ids = []
            for item in gateways:
                gateway_id = item.get("directConnectGatewayId")
                _record(sink, "DirectConnectGateway", gateway_id, GLOBAL_SAMPLE_REGION, item)
                if not gateway_id or dx.is_gone(item.get("directConnectGatewayState")):
                    continue
                gateway_ids.append(gateway_id)
                owner = item.get("ownerAccount") or account_id
                _add_dx_node(topo, "DirectConnectGateway", gateway_id, owner, aliases, item, dx.gateway_props(item))
        with _part(topo, part.DX_ASSOCIATIONS):
            for gateway_id in gateway_ids or []:
                _collect_direct_connect_associations(client, gateway_id, account_id, regions, topo, aliases, sink)
    except Exception:  # noqa: BLE001 - a failed call must not skip the rest of the scan
        logger.exception("Failed to collect Direct Connect gateways")
        topo.mark_incomplete("direct connect gateways")
        return
    if gateway_ids is None:
        _add_named_gateways(topo, named)


def _collect_direct_connect_associations(
    client,
    gateway_id: str,
    account_id: str,
    regions: list[str],
    topo: Topology,
    aliases: dict[str, str],
    sink: Any = None,
) -> None:
    networks: list[str] = []
    for item in _paginate(
        client,
        "describe_direct_connect_gateway_associations",
        "directConnectGatewayAssociations",
        directConnectGatewayId=gateway_id,
    ):
        _record(sink, "DirectConnectGatewayAssociation", item.get("associationId"), GLOBAL_SAMPLE_REGION, item)
        if dx.is_gone(item.get("associationState")):
            continue
        network = dx.core_network(item)
        if network:
            networks.append(network)
        other = item.get("associatedGateway") or {}
        label, other_id = dx.associated_label(other), other.get("id")
        if not label or not other_id:
            continue
        owner = other.get("ownerAccount") or account_id
        # Its own scan fills in a gateway of another account. Until then, or when
        # that account is not collected, this is all there is to link to.
        if owner != account_id and other.get("region") in regions:
            if label == "TransitGateway":
                _ensure_logical_tgw(topo, owner, other_id, other["region"], aliases, owner)
            else:
                topo.add_node(
                    label,
                    other_id,
                    owning_account=owner,
                    vgwId=other_id,
                    accountId=owner,
                    accountAlias=aliases.get(owner),
                    region=other["region"],
                )
        topo.add_edge(
            schema.REL_ASSOCIATES_WITH,
            "DirectConnectGateway",
            gateway_id,
            label,
            _tgw_key(owner, other_id) if label == "TransitGateway" else other_id,
            **{key: _stored(value) for key, value in dx.association_props(item).items()},
        )
    if networks:
        topo.add_node("DirectConnectGateway", gateway_id, coreNetworks=networks)


def _add_named_gateways(topo: Topology, named: list[NamedGateway]) -> None:
    """The gateways could not be read, but an attachment proves that one is there.

    Stored with its id only, in the attachment's section. This account owns the
    row, not the gateway's owner, whose own scan cannot read it and would prune it.
    What was read of an own gateway before is cleared. Another account's may be
    readable from there, so its details are left alone.
    """
    for gateway in named:
        with topo.section(part.section(part.TGW_ATTACHMENTS, gateway.region)):
            topo.add_node(
                "DirectConnectGateway",
                gateway.gateway_id,
                cleared=dx.GATEWAY_DETAIL if gateway.own else (),
                directConnectGatewayId=gateway.gateway_id,
            )
            topo.add_edge(
                schema.REL_ASSOCIATES_WITH,
                "DirectConnectGateway",
                gateway.gateway_id,
                "TransitGateway",
                _tgw_key(gateway.tgw_owner, gateway.tgw_id),
                cleared=dx.ASSOCIATION_DETAIL if gateway.own else (),
            )


# Route target id prefix -> node label. Used to turn a route target into a real
# node so Subnet-[:ROUTES_TO]->target points at an actual resource.
_ROUTE_TARGET_LABELS: dict[str, str] = {
    "igw-": "InternetGateway",
    "vgw-": "VpnGateway",
    "nat-": "NatGateway",
    "tgw-": "TransitGateway",
}


def _route_target_label(target_id: str | None) -> str | None:
    if not target_id:
        return None
    for prefix, node_label in _ROUTE_TARGET_LABELS.items():
        if target_id.startswith(prefix):
            return node_label
    return None


# ---------------------------------------------------------------------------
# Routing index (route tables -> per-subnet effective routes)
# ---------------------------------------------------------------------------
@dataclass
class Route:
    cidr: str
    target_id: str
    state: str | None


class RoutingIndex:
    """Maps each subnet to the routes of its effective route table.

    A subnet uses its explicitly associated route table, or the VPC's main route
    table when there is no explicit association.
    """

    def __init__(self) -> None:
        self._by_subnet: dict[str, list[Route]] = {}
        self._main_by_vpc: dict[str, list[Route]] = {}

    def add_table(self, routes: list[Route], subnet_ids: list[str], vpc_id: str | None, main: bool) -> None:
        for subnet_id in subnet_ids:
            self._by_subnet[subnet_id] = routes
        if main and vpc_id:
            self._main_by_vpc[vpc_id] = routes

    def routes_for(self, subnet_id: str, vpc_id: str | None) -> list[Route]:
        if subnet_id in self._by_subnet:
            return self._by_subnet[subnet_id]
        if vpc_id and vpc_id in self._main_by_vpc:
            return self._main_by_vpc[vpc_id]
        return []


def _parse_route(route: dict[str, Any]) -> Route | None:
    cidr = (
        route.get("DestinationCidrBlock")
        or route.get("DestinationIpv6CidrBlock")
        or route.get("DestinationPrefixListId")
    )
    if not cidr:
        return None
    # Ordered so the most specific target wins; "local" is kept for detail views.
    target_id = (
        route.get("TransitGatewayId")
        or route.get("NatGatewayId")
        or route.get("VpcPeeringConnectionId")
        or route.get("GatewayId")
        or route.get("NetworkInterfaceId")
    )
    if not target_id:
        return None
    return Route(cidr=cidr, target_id=target_id, state=route.get("State"))


def _build_routing_index(ec2, region: str = "", sink: Any = None) -> RoutingIndex:
    index = RoutingIndex()
    for rt in _paginate(ec2, "describe_route_tables", "RouteTables"):
        _record(sink, "RouteTable", rt.get("RouteTableId"), region, rt)
        routes = [r for r in (_parse_route(x) for x in rt.get("Routes", [])) if r]
        subnet_ids = [a["SubnetId"] for a in rt.get("Associations", []) if a.get("SubnetId")]
        main = any(a.get("Main") for a in rt.get("Associations", []))
        index.add_table(routes, subnet_ids, rt.get("VpcId"), main)
    return index


def _ensure_logical_tgw(
    topo: Topology,
    owner_account: str,
    tgw_id: str,
    region: str,
    aliases: dict[str, str],
    real_owner: str,
) -> str:
    """Upsert the per-account logical TGW node and return its node id.

    Called from the owner scan to synthesize a lightweight preview of every
    account that shares the TGW. ``real_owner`` is the TGW's actual AWS owner, so
    the copy for any other account is flagged ``shared``. A minimal Account node is
    created too, so the CONTAINS edge has both endpoints.
    """
    node_id = _tgw_key(owner_account, tgw_id)
    shared = owner_account != real_owner
    topo.add_node(
        "Account",
        owner_account,
        owning_account=owner_account,
        accountId=owner_account,
        # Only a known alias: the id as a name would overwrite the account's own.
        name=aliases.get(owner_account),
    )
    topo.add_node(
        "TransitGateway",
        node_id,
        owning_account=owner_account,
        tgwId=tgw_id,
        accountId=owner_account,
        accountAlias=aliases.get(owner_account),
        ownerAccountId=real_owner,
        ownerAlias=aliases.get(real_owner) if real_owner else None,
        mode="shared" if shared else "standalone",
        region=region,
    )
    topo.add_edge(
        schema.REL_CONTAINS,
        "Account",
        owner_account,
        "TransitGateway",
        node_id,
        owning_account=owner_account,
    )
    return node_id


def _ensure_min_vpc(topo: Topology, vpc_id: str, owner_account: str, region: str | None) -> None:
    """Upsert a minimal VPC node (owned by its account) if not already present.

    During the owner scan this previews VPCs that belong to other accounts and are
    attached to the shared TGW; those accounts fill in the details (AZs, subnets,
    CIDRs) when they are collected. ``add_node`` merges, so it never clobbers
    already-collected VPC properties.
    """
    topo.add_node(
        "Vpc",
        _view_key(owner_account, vpc_id),
        owning_account=owner_account,
        vpcId=vpc_id,
        accountId=owner_account,
        region=region,
    )


def _collect_tgw_route_tables(
    ec2,
    owned_tgw_ids: list[str],
    region: str,
    account_id: str,
    topo: Topology,
    aliases: dict[str, str],
    attachments: list[dict[str, Any]],
    sink: Any = None,
) -> None:
    """Model each owned TGW's route tables as per-account copies.

    For every route table on an owned (readable) transit gateway we create a
    per-account ``TgwRouteTable`` copy under each logical TGW that has an
    attachment in it. VPC attachments become EGRESS_TO
    (associated table, outbound) and INGRESS_TO (propagated tables, inbound) edges.
    Needs ec2:DescribeTransitGatewayRouteTables/-Propagations and, for reachable
    CIDRs, ec2:SearchTransitGatewayRoutes; missing permissions degrade gracefully.
    """
    # vpc-id -> owning account, from the attachment list (owner scan sees all).
    owner_by_vpc = {
        a.get("ResourceId"): (a.get("ResourceOwnerId") or account_id)
        for a in attachments
        if a.get("ResourceType") == "vpc" and a.get("ResourceId")
    }

    for tgw_id in owned_tgw_ids:
        try:
            rtbs = _paginate(
                ec2,
                "describe_transit_gateway_route_tables",
                "TransitGatewayRouteTables",
                Filters=[{"Name": "transit-gateway-id", "Values": [tgw_id]}],
            )
        except Exception as exc:  # noqa: BLE001 - route tables are best-effort
            _detail_failed(topo, exc, f"transit gateway route tables {region}")
            continue
        if not rtbs:
            continue

        rtb_meta: dict[str, dict[str, Any]] = {}
        rtb_routes: dict[str, list[str]] = {}
        # VPCs an active route in the table sends traffic to (static or propagated).
        rtb_route_vpcs: dict[str, set[str]] = {}
        for rtb in rtbs:
            rtb_id = rtb.get("TransitGatewayRouteTableId")
            _record(sink, "TgwRouteTable", rtb_id, region, rtb)
            if not rtb_id:
                continue
            name = _tag_name(rtb.get("Tags"))
            tags = _tags(rtb.get("Tags"))
            rtb_meta[rtb_id] = {
                "name": name,
                "defaultAssociation": rtb.get("DefaultAssociationRouteTable"),
                "defaultPropagation": rtb.get("DefaultPropagationRouteTable"),
                "tags": tags,
            }
            try:
                rtb_routes[rtb_id], rtb_route_vpcs[rtb_id] = _search_tgw_route_table(
                    ec2, rtb_id, region, sink
                )
            except Exception as exc:  # noqa: BLE001 - reachable CIDRs are best-effort
                _detail_failed(topo, exc, f"transit gateway routes {region}")
                rtb_routes[rtb_id] = []
                rtb_route_vpcs[rtb_id] = set()

        def ensure_copy(owner: str, rtb_id: str) -> str | None:
            if rtb_id not in rtb_meta:
                return None
            copy_id = _rt_key(owner, rtb_id)
            meta = rtb_meta[rtb_id]
            topo.add_node(
                "TgwRouteTable",
                copy_id,
                owning_account=account_id,
                routeTableId=rtb_id,
                tgwId=tgw_id,
                accountId=owner,
                accountAlias=aliases.get(owner) or owner,
                region=region,
                name=meta.get("name"),
                defaultAssociation=meta.get("defaultAssociation"),
                defaultPropagation=meta.get("defaultPropagation"),
                routes=(rtb_routes.get(rtb_id) or [])[:200] or None,
                tags=meta.get("tags"),
            )
            tgw_key = _ensure_logical_tgw(topo, owner, tgw_id, region, aliases, account_id)
            topo.add_edge(
                schema.REL_HAS_ROUTE_TABLE,
                "TransitGateway",
                tgw_key,
                "TgwRouteTable",
                copy_id,
                owning_account=account_id,
            )
            return copy_id

        # Association (egress): each VPC attachment uses exactly one route table.
        for att in attachments:
            if att.get("TransitGatewayId") != tgw_id or att.get("ResourceType") != "vpc":
                continue
            vpc_id = att.get("ResourceId")
            if not vpc_id:
                continue
            owner = att.get("ResourceOwnerId") or account_id
            _ensure_min_vpc(topo, vpc_id, owner, region)
            assoc_rtb = (att.get("Association") or {}).get("TransitGatewayRouteTableId")
            copy_id = ensure_copy(owner, assoc_rtb) if assoc_rtb else None
            if copy_id:
                topo.add_edge(
                    schema.REL_EGRESS_TO,
                    "Vpc",
                    _view_key(owner, vpc_id),
                    "TgwRouteTable",
                    copy_id,
                    owning_account=account_id,
                )

        # Ingress: a table sends traffic into a VPC when it propagates the VPC's
        # attachment or holds an active route (static or propagated) to it.
        def add_ingress(rtb_id: str, vpc_id: str) -> None:
            owner = owner_by_vpc.get(vpc_id, account_id)
            _ensure_min_vpc(topo, vpc_id, owner, region)
            copy_id = ensure_copy(owner, rtb_id)
            if copy_id:
                topo.add_edge(
                    schema.REL_INGRESS_TO,
                    "TgwRouteTable",
                    copy_id,
                    "Vpc",
                    _view_key(owner, vpc_id),
                    owning_account=account_id,
                )

        for rtb in rtbs:
            rtb_id = rtb.get("TransitGatewayRouteTableId")
            if not rtb_id:
                continue
            for vpc_id in sorted(rtb_route_vpcs.get(rtb_id) or ()):
                add_ingress(rtb_id, vpc_id)
            try:
                props = _paginate(
                    ec2,
                    "get_transit_gateway_route_table_propagations",
                    "TransitGatewayRouteTablePropagations",
                    TransitGatewayRouteTableId=rtb_id,
                )
            except Exception as exc:  # noqa: BLE001 - propagations are best-effort
                _detail_failed(topo, exc, f"transit gateway propagations {region}")
                continue
            for prop in props:
                prop_key = prop.get("TransitGatewayAttachmentId") or prop.get("ResourceId")
                prop_id = f"{rtb_id}-{prop_key}" if prop_key else None
                _record(
                    sink,
                    "TransitGatewayRouteTablePropagation",
                    prop_id,
                    region,
                    _with_parent(prop, "TransitGatewayRouteTableId", rtb_id),
                )
                if prop.get("ResourceType") != "vpc":
                    continue
                vpc_id = prop.get("ResourceId")
                if vpc_id:
                    add_ingress(rtb_id, vpc_id)


def _search_tgw_route_table(
    ec2, rtb_id: str, region: str = "", sink: Any = None
) -> tuple[list[str], set[str]]:
    """Reachable "<cidr> GW:<next-hop>" lines for one TGW route table, and the
    VPCs its active routes point at."""
    result = ec2.search_transit_gateway_routes(
        TransitGatewayRouteTableId=rtb_id,
        Filters=[{"Name": "state", "Values": ["active", "blackhole"]}],
    )
    lines: list[str] = []
    vpcs: set[str] = set()
    seen: set[tuple[str, str]] = set()
    for route in result.get("Routes", []):
        cidr = route.get("DestinationCidrBlock")
        if not cidr:
            continue
        atts = route.get("TransitGatewayAttachments", [])
        if route.get("State") == "active":
            vpcs.update(
                a["ResourceId"] for a in atts if a.get("ResourceType") == "vpc" and a.get("ResourceId")
            )
        next_hop = atts[0].get("ResourceId") if atts else route.get("Type", "n/a")
        _record(
            sink,
            "TransitGatewayRoute",
            f"{rtb_id}-{cidr}-{next_hop}",
            region,
            _with_parent(route, "TransitGatewayRouteTableId", rtb_id),
        )
        key = (cidr, str(next_hop))
        if key in seen:
            continue
        seen.add(key)
        lines.append(f"{cidr} GW:{next_hop}")
    return lines, vpcs
