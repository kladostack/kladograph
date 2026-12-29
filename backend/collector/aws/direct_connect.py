"""Shapes Direct Connect answers into properties and links. No calls are made here.

Every field may be missing and every state may be new: a value is passed on as it
came, and nothing here raises on one it does not know. Lists of parts are stored
as text with a fixed order, ``a|b|c``, and an empty place for a missing value.
"""
from __future__ import annotations

from typing import Any

from .sample_fields import is_sensitive_value

# AWS keeps listing these for a while after they are gone.
_GONE = frozenset({"deleted", "disassociated"})

# AssociatedGateway.type -> node label, and the id prefix for an unknown type.
_GATEWAY_LABELS = {"virtualPrivateGateway": "VpnGateway", "transitGateway": "TransitGateway"}
_GATEWAY_PREFIXES = {"vgw-": "VpnGateway", "tgw-": "TransitGateway"}


# What a gateway and an association hold only while the role may read them.
GATEWAY_DETAIL = ("accountId", "accountAlias", "name", "state", "amazonSideAsn", "coreNetworks", "tags")
ASSOCIATION_DETAIL = ("state", "allowedPrefixes")


def is_gone(state: Any) -> bool:
    return state in _GONE


def _line(*values: Any) -> str:
    return "|".join("" if v is None or is_sensitive_value(v) else str(v) for v in values)


def _asn(item: dict[str, Any]) -> Any:
    # The long form holds every ASN. The short one is 0 for a 4-byte ASN.
    return item.get("asnLong") or item.get("asn")


def connection_props(item: dict[str, Any]) -> dict[str, Any]:
    return {
        "kind": "connection",
        "name": item.get("connectionName"),
        "state": item.get("connectionState"),
        "location": item.get("location"),
        "bandwidth": item.get("bandwidth"),
        "vlan": item.get("vlan"),
        "awsDevice": item.get("awsDeviceV2"),
    }


def lag_props(item: dict[str, Any]) -> dict[str, Any]:
    """One object for the whole group. ``circuits`` holds one line per member:
    ``id|name|state|bandwidth|AWS device``."""
    members = [m for m in item.get("connections") or [] if not is_gone(m.get("connectionState"))]
    return {
        "kind": "lag",
        "name": item.get("lagName"),
        "state": item.get("lagState"),
        "location": item.get("location"),
        "bandwidth": item.get("connectionsBandwidth"),
        "awsDevice": item.get("awsDeviceV2"),
        "circuitCount": len(members),
        "circuits": [
            _line(
                m.get("connectionId"),
                m.get("connectionName"),
                m.get("connectionState"),
                m.get("bandwidth"),
                m.get("awsDeviceV2"),
            )
            for m in members
        ],
    }


def interface_props(item: dict[str, Any]) -> dict[str, Any]:
    """``bgpPeers`` holds ``ASN|family|customer address|Amazon address|state|status``."""
    return {
        "name": item.get("virtualInterfaceName"),
        "type": item.get("virtualInterfaceType"),
        "state": item.get("virtualInterfaceState"),
        "connectionId": item.get("connectionId"),
        "vlan": item.get("vlan"),
        "asn": _asn(item),
        "amazonSideAsn": item.get("amazonSideAsn"),
        "addressFamily": item.get("addressFamily"),
        "customerAddress": item.get("customerAddress"),
        "amazonAddress": item.get("amazonAddress"),
        "bgpPeers": [
            _line(
                _asn(p),
                p.get("addressFamily"),
                p.get("customerAddress"),
                p.get("amazonAddress"),
                p.get("bgpPeerState"),
                p.get("bgpStatus"),
            )
            for p in item.get("bgpPeers") or []
        ],
        # Public interfaces only: the ranges the customer advertises.
        "advertisedPrefixes": _cidrs(item.get("routeFilterPrefixes")),
    }


def gateway_props(item: dict[str, Any]) -> dict[str, Any]:
    return {
        "name": item.get("directConnectGatewayName"),
        "state": item.get("directConnectGatewayState"),
        "amazonSideAsn": item.get("amazonSideAsn"),
    }


def _cidrs(rows: list[dict[str, Any]] | None) -> list[str]:
    return [row["cidr"] for row in rows or [] if row.get("cidr")]


def association_props(item: dict[str, Any]) -> dict[str, Any]:
    # A relationship holds plain values, so the prefixes are one text.
    return {
        "state": item.get("associationState"),
        "allowedPrefixes": ",".join(_cidrs(item.get("allowedPrefixesToDirectConnectGateway"))),
    }


def associated_label(gateway: dict[str, Any]) -> str | None:
    """The label of an association's other end. None for a kind that is not drawn."""
    label = _GATEWAY_LABELS.get(str(gateway.get("type") or ""))
    return label or _GATEWAY_PREFIXES.get(str(gateway.get("id") or "")[:4])


def core_network(item: dict[str, Any]) -> str | None:
    """``id|owner`` of an associated Cloud WAN network, which is not collected."""
    network = item.get("associatedCoreNetwork") or {}
    return _line(network.get("id"), network.get("ownerAccount")) if network.get("id") else None


def gateway_ids(nodes: list[Any]) -> tuple[set[str], set[str]]:
    """The gateways a scan read, and the ones it knows only by id."""
    gateways = [n for n in nodes if n.label == "DirectConnectGateway"]
    # A gateway that was not read holds its id and nothing else.
    read = {n.id for n in gateways if any(v is not None for k, v in n.properties.items() if k != "directConnectGatewayId")}
    return read, {n.id for n in gateways} - read
