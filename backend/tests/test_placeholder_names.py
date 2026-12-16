"""A scan never writes a guess onto another account's nodes.

The writer merges with ``SET n += props``, so a placeholder that carried the id
as a name, or this scan's region for a peer in another region, would overwrite
what that account's own scan stored, until it was scanned again.
"""
from __future__ import annotations

from collector.aws.fetch import (
    _collect_transit_gateway_peerings,
    _collect_vpc_peerings,
    _ensure_logical_tgw,
    _peer_vpc_for,
    _tgw_key,
    _view_key,
    _vpc_peering_index,
)
from common.topology import Topology

OWNER = "111111111111"
SHARED = "222222222222"
TGW = "tgw-0example"


def _node(topo: Topology, label: str, node_id: str):
    for node in topo.nodes:
        if node.label == label and node.id == node_id:
            return node
    raise AssertionError(f"missing {label} {node_id}")


def test_shared_copy_has_no_name_without_a_known_alias() -> None:
    topo = Topology("aws")
    aliases = {OWNER: "owner-account"}
    _ensure_logical_tgw(topo, SHARED, TGW, "eu-west-1", aliases, OWNER)
    account = _node(topo, "Account", SHARED)
    tgw = _node(topo, "TransitGateway", _tgw_key(SHARED, TGW))
    assert "name" not in account.properties
    assert "accountAlias" not in tgw.properties
    assert tgw.properties["ownerAlias"] == "owner-account"


def test_shared_copy_uses_a_configured_alias() -> None:
    topo = Topology("aws")
    aliases = {OWNER: "owner-account", SHARED: "shared-account"}
    _ensure_logical_tgw(topo, SHARED, TGW, "eu-west-1", aliases, OWNER)
    assert _node(topo, "Account", SHARED).properties["name"] == "shared-account"
    assert _node(topo, "TransitGateway", _tgw_key(SHARED, TGW)).properties["accountAlias"] == "shared-account"


class _Ec2:
    def __init__(self, peerings: list[dict]) -> None:
        self._peerings = peerings

    def can_paginate(self, _method: str) -> bool:
        return False

    def describe_transit_gateway_peering_attachments(self, **_kwargs):
        return {"TransitGatewayPeeringAttachments": self._peerings}


def test_remote_peer_side_has_no_alias_without_a_known_one() -> None:
    topo = Topology("aws")
    peering = {
        "TransitGatewayAttachmentId": "tgw-attach-0example",
        "State": "available",
        "RequesterTgwInfo": {"TransitGatewayId": TGW, "OwnerId": OWNER, "Region": "eu-west-1"},
        "AccepterTgwInfo": {"TransitGatewayId": "tgw-0remote", "OwnerId": SHARED, "Region": "us-east-1"},
    }
    _collect_transit_gateway_peerings(
        _Ec2([peering]), topo, "eu-west-1", {OWNER: "owner-account"}, OWNER, {TGW}
    )
    assert "accountAlias" not in _node(topo, "TransitGateway", _tgw_key(SHARED, "tgw-0remote")).properties
    assert _node(topo, "TransitGateway", _tgw_key(OWNER, TGW)).properties["accountAlias"] == "owner-account"


class _PeeringEc2:
    def can_paginate(self, _method: str) -> bool:
        return False

    def describe_vpc_peering_connections(self, **_kwargs):
        return {
            "VpcPeeringConnections": [
                {
                    "VpcPeeringConnectionId": "pcx-0example",
                    "Status": {"Code": "active"},
                    "RequesterVpcInfo": {"VpcId": "vpc-0own", "OwnerId": OWNER, "CidrBlock": "10.0.0.0/24", "Region": "eu-central-1"},
                    "AccepterVpcInfo": {"VpcId": "vpc-0peer", "OwnerId": SHARED, "CidrBlock": "10.1.0.0/24", "Region": "us-east-1"},
                }
            ]
        }


def test_a_peer_vpc_keeps_its_own_account_and_region() -> None:
    index = _vpc_peering_index(_PeeringEc2(), "eu-central-1")
    assert _peer_vpc_for(index, "pcx-0example", "vpc-0own")["region"] == "us-east-1"
    topo = Topology("aws")
    _collect_vpc_peerings(topo, index)
    peer = _node(topo, "Vpc", _view_key(SHARED, "vpc-0peer"))
    assert peer.owning_account == SHARED
    assert peer.properties["region"] == "us-east-1"
