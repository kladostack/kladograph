"""Which stale rows go when a call was denied, against a real Memgraph."""
from __future__ import annotations

import pytest

from collector import graph_writer
from collector.aws.fetch import collect
from collector.aws.samples import load_sample_session

from denied import FailingSession, client_error
from .conftest import EU_DEV, HUB_EU, SOLO, count, feed

STALE = "stale"


@pytest.fixture
def fed(db):
    """Only the accounts these tests scan again."""
    feed([HUB_EU, EU_DEV, SOLO])
    return db


def _rescan(samples, failing: dict[str, Exception], account: str = EU_DEV) -> None:
    regions = sorted({r["r"] for r in graph_writer.memgraph.run_read(
        "MATCH (v:Vpc {_owningAccount: $a}) RETURN DISTINCT v.region AS r", a=account) if r["r"]})
    session = load_sample_session(account, samples / "samples")
    graph_writer.write(collect(FailingSession(session, failing), regions), account)


def _age(label: str) -> int:
    """Add a stale twin of one row, as if its resource was deleted since."""
    key = graph_writer.NODE_ID_KEYS[label]
    graph_writer.memgraph.run_write(
        f"MATCH (n:{label} {{_owningAccount: $a}}) WITH n LIMIT 1 "
        f"CREATE (s:{label} {{{key}: $id, _owningAccount: $a, _lastRun: 'old', provider: 'aws', "
        f"_sections: n._sections}})", a=EU_DEV, id=STALE)
    return _stale(label)


def _stale(label: str) -> int:
    key = graph_writer.NODE_ID_KEYS[label]
    return count(f"MATCH (n:{label} {{{key}: $id}}) RETURN count(n) AS c", id=STALE)


def test_a_denied_call_keeps_its_rows_and_the_rest_is_pruned(fed) -> None:
    assert _age("Subnet") == 1 and _age("NatGateway") == 1
    nats = count("MATCH (n:NatGateway {_owningAccount: $a}) RETURN count(n) AS c", a=EU_DEV)
    denied = {"describe_nat_gateways": client_error("DescribeNatGateways")}
    # Twice: a second denied scan must still know which rows it cannot read.
    for _ in range(2):
        _rescan(fed, denied)
        assert _stale("Subnet") == 0
        assert count("MATCH (n:NatGateway {_owningAccount: $a}) RETURN count(n) AS c", a=EU_DEV) == nats
    _rescan(fed, {})
    assert _stale("NatGateway") == 0


DX_COUNTS = {
    "circuits": "MATCH (n:DirectConnect {_owningAccount: $a}) RETURN count(n) AS c",
    "interfaces": "MATCH (n:DirectConnectVif {_owningAccount: $a}) RETURN count(n) AS c",
    "gateways": "MATCH (n:DirectConnectGateway {_owningAccount: $a}) RETURN count(n) AS c",
    "associations": "MATCH (:DirectConnectGateway)-[r:ASSOCIATES_WITH]->() WHERE r._owningAccount = $a RETURN count(r) AS c",
}
DX_CALLS = {
    "describe_connections": "DescribeConnections",
    "describe_lags": "DescribeLags",
    "describe_virtual_interfaces": "DescribeVirtualInterfaces",
    "describe_direct_connect_gateways": "DescribeDirectConnectGateways",
    "describe_direct_connect_gateway_associations": "DescribeDirectConnectGatewayAssociations",
}


def _dx(account: str) -> dict[str, int]:
    return {name: count(query, a=account) for name, query in DX_COUNTS.items()}


def test_a_denied_direct_connect_scan_removes_what_it_can_no_longer_read(fed) -> None:
    before = _dx(HUB_EU)
    assert all(before.values()) and _age("Subnet") == 1
    vgws = count("MATCH (n:VpnGateway) RETURN count(n) AS c")
    _rescan(fed, {m: TimeoutError() for m in DX_CALLS}, HUB_EU)
    assert _dx(HUB_EU) == before
    _rescan(fed, {m: client_error(op, "AccessDeniedException") for m, op in DX_CALLS.items()}, HUB_EU)
    # What an attachment names stays: one gateway, linked to this account's two transit gateways.
    assert _dx(HUB_EU) == {"circuits": 0, "interfaces": 0, "gateways": 1, "associations": 2}
    assert count("MATCH (n:VpnGateway) RETURN count(n) AS c") == vgws
    # And nothing that was read before looks current.
    (row,) = graph_writer.memgraph.run_read(
        "MATCH (g:DirectConnectGateway {_owningAccount: $a})-[r:ASSOCIATES_WITH]->() "
        "RETURN DISTINCT keys(g) AS g, keys(r) AS r", a=HUB_EU)
    shown = {k for k in (*row["g"], *row["r"]) if not k.startswith("_")}
    assert shown == {"directConnectGatewayId", "provider"}
    _rescan(fed, {}, HUB_EU)
    assert _dx(HUB_EU) == before


def test_one_denied_direct_connect_call_removes_only_its_part(fed) -> None:
    before = _dx(HUB_EU)
    denied = {"describe_virtual_interfaces": client_error("DescribeVirtualInterfaces", "AccessDeniedException")}
    _rescan(fed, denied, HUB_EU)
    assert _dx(HUB_EU) == {**before, "interfaces": 0}


@pytest.mark.parametrize("method, error", [("describe_nat_gateways", TimeoutError())])
def test_any_other_failure_keeps_every_row(fed, method, error) -> None:
    assert _age("Subnet") == 1
    _rescan(fed, {method: error})
    assert _stale("Subnet") == 1


def test_a_row_without_sections_waits_for_a_complete_scan(fed) -> None:
    assert _age("Subnet") == 1
    graph_writer.memgraph.run_write("MATCH (n:Subnet {nodeId: $id}) REMOVE n._sections", id=STALE)
    _rescan(fed, {"describe_nat_gateways": client_error("DescribeNatGateways")})
    assert _stale("Subnet") == 1
    _rescan(fed, {})
    assert _stale("Subnet") == 0


def test_links_survive_while_the_load_balancers_cannot_be_read(fed) -> None:
    account = SOLO
    query = "MATCH ()-[r:PROTECTS]->(:LoadBalancer) WHERE r._owningAccount = $a RETURN count(r) AS c"
    before = count(query, a=account)
    assert before > 0
    denied = {"describe_load_balancers": client_error("DescribeLoadBalancers", "AccessDenied")}
    _rescan(fed, denied, account)
    assert count(query, a=account) == before
