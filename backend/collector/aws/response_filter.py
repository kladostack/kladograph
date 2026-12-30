"""The response fields a client may parse, for a service that sends secrets.

Direct Connect returns the BGP password and the router configuration in the same
response as the virtual interface, and has no call without them. So the client's
own copy of the response model is cut down to the members listed here, and
botocore's parser leaves every other field out of what it returns. A field AWS
adds later stays out too.
"""
from __future__ import annotations

from collections.abc import Iterator
from typing import Any

from botocore.model import ListShape, MapShape, Shape, StructureShape

# Service -> response structure -> the members that are parsed. A structure that
# is not listed is parsed as empty. A service that is not listed is not filtered.
PARSED_MEMBERS: dict[str, dict[str, frozenset[str]]] = {
    "directconnect": {
        "Connections": frozenset({"connections", "nextToken"}),
        "Lags": frozenset({"lags", "nextToken"}),
        "VirtualInterfaces": frozenset({"virtualInterfaces", "nextToken"}),
        "DescribeDirectConnectGatewaysResult": frozenset({"directConnectGateways", "nextToken"}),
        "DescribeDirectConnectGatewayAssociationsResult": frozenset(
            {"directConnectGatewayAssociations", "nextToken"}
        ),
        "Connection": frozenset(
            {
                "connectionId",
                "connectionName",
                "connectionState",
                "location",
                "bandwidth",
                "ownerAccount",
                "region",
                "lagId",
                "vlan",
                "awsDeviceV2",
                "tags",
            }
        ),
        "Lag": frozenset(
            {
                "lagId",
                "lagName",
                "lagState",
                "location",
                "connectionsBandwidth",
                "ownerAccount",
                "region",
                "connections",
                "awsDeviceV2",
                "tags",
            }
        ),
        "VirtualInterface": frozenset(
            {
                "virtualInterfaceId",
                "virtualInterfaceName",
                "virtualInterfaceType",
                "virtualInterfaceState",
                "connectionId",
                "vlan",
                "ownerAccount",
                "region",
                "virtualGatewayId",
                "directConnectGatewayId",
                "asn",
                "asnLong",
                "amazonSideAsn",
                "addressFamily",
                "amazonAddress",
                "customerAddress",
                "bgpPeers",
                "routeFilterPrefixes",
                "tags",
            }
        ),
        "BGPPeer": frozenset(
            {
                "asn",
                "asnLong",
                "addressFamily",
                "amazonAddress",
                "customerAddress",
                "bgpPeerState",
                "bgpStatus",
            }
        ),
        "DirectConnectGateway": frozenset(
            {
                "directConnectGatewayId",
                "directConnectGatewayName",
                "directConnectGatewayState",
                "amazonSideAsn",
                "ownerAccount",
                "tags",
            }
        ),
        "DirectConnectGatewayAssociation": frozenset(
            {
                "associationId",
                "associationState",
                "directConnectGatewayId",
                "associatedGateway",
                "associatedCoreNetwork",
                "allowedPrefixesToDirectConnectGateway",
            }
        ),
        "AssociatedGateway": frozenset({"id", "type", "ownerAccount", "region"}),
        "AssociatedCoreNetwork": frozenset({"id", "ownerAccount"}),
        "RouteFilterPrefix": frozenset({"cidr"}),
        "Tag": frozenset({"key", "value"}),
    },
}


class ResponseFilterError(RuntimeError):
    """A client would still parse a field that is not listed. It is not used."""


def _structures(shape: Shape | None, inside: tuple[str, ...] = ()) -> Iterator[StructureShape]:
    """Every structure at any depth of a response, each time it appears."""
    if isinstance(shape, ListShape):
        yield from _structures(shape.member, inside)
    elif isinstance(shape, MapShape):
        yield from _structures(shape.value, inside)
    elif isinstance(shape, StructureShape) and shape.name not in inside:
        yield shape
        for member in shape.members.values():
            yield from _structures(member, (*inside, shape.name))


def response_structures(service_model: Any) -> Iterator[StructureShape]:
    """Every structure in every response of a service. A name can come up more
    than once, and each one holds its own copy of the members."""
    for name in service_model.operation_names:
        yield from _structures(service_model.operation_model(name).output_shape)


def filter_client(service: str, client: Any) -> Any:
    """``client``, parsing only the listed members when its service has a list.

    Call it on a new client, before its first request.
    """
    allowed = PARSED_MEMBERS.get(service)
    if allowed is None:
        return client
    # A separate model, because a shape keeps the members it has already read.
    model = client.meta.service_model
    shapes = model._service_description["shapes"]
    for name in {shape.name for shape in response_structures(type(model)(model._service_description))}:
        keep = allowed.get(name, frozenset())
        members = shapes[name]["members"]
        shapes[name]["members"] = type(members)((k, v) for k, v in members.items() if k in keep)
    # botocore's model is private, so ask the client itself whether it worked.
    for shape in response_structures(model):
        if not set(shape.members) <= allowed.get(shape.name, frozenset()):
            raise ResponseFilterError(f"{service} response {shape.name} is not filtered")
    return client
