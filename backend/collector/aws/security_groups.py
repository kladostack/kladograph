"""Security groups and the prefix lists their rules name.

Collected only with COLLECT_SECURITY_RULES. A group belongs to network
interfaces, not to subnets, so the subnet link is worked out from the interfaces.
An interface is no node: the link keeps its id and what it belongs to, no address.
"""
from __future__ import annotations

from collections import defaultdict
from typing import Any

from .sample_fields import interface_service

ANYWHERE = frozenset({"0.0.0.0/0", "::/0"})
# Ranges stored per prefix list. The count and the open flag cover all of them.
MAX_RANGES = 1000

# InterfaceType -> what the interface belongs to. Any other type goes by the
# service in its description, else keeps its name.
_KIND_BY_TYPE = {
    "load_balancer": "Load balancer",
    "network_load_balancer": "Load balancer",
    "gateway_load_balancer": "Load balancer",
    "lambda": "Lambda",
    "vpc_endpoint": "VPC endpoint",
    "gateway_load_balancer_endpoint": "VPC endpoint",
    "api_gateway_managed": "API Gateway",
    "transit_gateway": "Transit gateway",
    "natGateway": "NAT gateway",
    "nat_gateway": "NAT gateway",
}
# The network card of a virtual machine or of a service that uses plain ones.
_PLAIN_TYPES = frozenset({"", "interface", "efa", "efa-only", "trunk", "branch"})


def interface_owner(eni: dict[str, Any]) -> tuple[str, str]:
    """What uses an interface: its kind in the words the map shows, and its name
    or id. The name is empty when AWS does not give one."""
    kind = str(eni.get("InterfaceType") or "")
    service, name, _ = interface_service(eni.get("Description")) or ("", None, "")
    instance = (eni.get("Attachment") or {}).get("InstanceId")
    if kind not in _PLAIN_TYPES:
        return _KIND_BY_TYPE.get(kind) or service or kind, name or ""
    if service:
        return service, name or ""
    return ("EC2", str(instance)) if instance else ("Other", "")


def group_users(enis: list[dict[str, Any]]) -> dict[tuple[str, str], str]:
    """(subnet id, group id) -> the interfaces that use the group, in one text.

    ``<interface id>|<kind>|<name>``, comma separated. A relationship holds plain
    values, not a list or a map.
    """
    users: dict[tuple[str, str], list[str]] = defaultdict(list)
    for eni in enis:
        subnet_id = eni.get("SubnetId")
        text = "|".join((str(eni.get("NetworkInterfaceId") or ""), *interface_owner(eni)))
        for group in eni.get("Groups") or []:
            if subnet_id and group.get("GroupId"):
                users[(subnet_id, group["GroupId"])].append(text)
    return {key: ",".join(sorted(texts)) for key, texts in users.items()}


def rule_rows(permissions: list[dict[str, Any]] | None, group_key, clean) -> list[dict[str, Any]]:
    """One flat row per rule: the traffic, and exactly one peer.

    ``group_key`` gives a referenced group its node id. ``clean`` drops empty
    and secret-shaped text. For ICMP, AWS puts the type and code in the ports.
    """
    rows: list[dict[str, Any]] = []
    for permission in permissions or []:
        traffic = {
            "protocol": permission.get("IpProtocol"),
            "fromPort": permission.get("FromPort"),
            "toPort": permission.get("ToPort"),
        }

        def add(peer: dict[str, Any], source: dict[str, Any]) -> None:
            row = {**traffic, **peer, "description": clean(source.get("Description"))}
            rows.append({key: value for key, value in row.items() if value is not None})

        for item in permission.get("IpRanges") or []:
            add({"cidr": item.get("CidrIp")}, item)
        for item in permission.get("Ipv6Ranges") or []:
            add({"cidr": item.get("CidrIpv6")}, item)
        for item in permission.get("PrefixListIds") or []:
            add({"prefixListId": item.get("PrefixListId")}, item)
        for item in permission.get("UserIdGroupPairs") or []:
            group_id = item.get("GroupId")
            if not group_id:
                continue
            add(
                {
                    "groupId": group_id,
                    "groupNodeId": group_key(item),
                    "groupAccountId": item.get("UserId"),
                    "peeringStatus": item.get("PeeringStatus"),
                },
                item,
            )
    return rows


def traffic_text(row: dict[str, Any]) -> str:
    protocol = str(row.get("protocol"))
    if protocol == "-1":
        return "all"
    first, last = row.get("fromPort"), row.get("toPort")
    if first is None or first == -1:
        return protocol
    return f"{protocol} {first}" if last in (first, None, -1) else f"{protocol} {first}-{last}"


def references(
    ingress: list[dict[str, Any]], egress: list[dict[str, Any]], key: str
) -> dict[str, dict[str, str]]:
    """Peer id -> its traffic in each direction, for the rows that name one.

    Two nodes have one relationship of a type, so both directions share it. An
    empty text is written too: it clears a direction whose rules are gone.
    """
    found: dict[str, dict[str, list[str]]] = {}
    for direction, rows in (("ingress", ingress), ("egress", egress)):
        for row in rows:
            if row.get(key):
                texts = found.setdefault(row[key], {"ingress": [], "egress": []})[direction]
                if (text := traffic_text(row)) not in texts:
                    texts.append(text)
    return {peer: {d: ", ".join(texts) for d, texts in sides.items()} for peer, sides in found.items()}


def prefix_list_kind(owner_id: Any, account_id: str) -> str:
    if owner_id == "AWS":
        return "aws"
    return "customer" if owner_id == account_id else "shared"
