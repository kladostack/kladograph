"""Provider is stamped on write and used as a filter on read."""
from __future__ import annotations

import pytest
from fastapi import HTTPException

import collector.graph_writer as graph_writer
from api.main import expand, get_graph
from common.topology import Topology


def test_write_stamps_provider_and_prune_ignores_other_providers(monkeypatch) -> None:
    calls: list[tuple[str, dict]] = []

    def capture(query: str, **params: object) -> None:
        calls.append((query, params))

    monkeypatch.setattr(graph_writer.memgraph, "run_write", capture)
    # No reservations, so the post-write cleanup only reads.
    monkeypatch.setattr(graph_writer.memgraph, "run_read", lambda _q, **_p: [])
    topo = Topology("aws")
    topo.add_node("Region", "eu-central-1")
    topo.add_edge("HAS_AZ", "Region", "eu-central-1", "AvailabilityZone", "eu-central-1a")

    graph_writer.write(topo, "111")

    node_query, node_params = calls[0]
    edge_query, edge_params = calls[1]
    prune_edges, prune_edge_params = calls[2]
    prune_nodes, prune_node_params = calls[3]
    meta_query, meta_params = calls[4]

    assert "n.provider = $provider" in node_query
    assert node_params["provider"] == "aws"
    assert "r.provider = $provider" in edge_query
    assert edge_params["provider"] == "aws"
    assert "r.provider IS NULL OR r.provider = $provider" in prune_edges
    assert prune_edge_params["provider"] == "aws"
    assert "n.provider IS NULL OR n.provider = $provider" in prune_nodes
    assert prune_node_params["provider"] == "aws"
    assert "provider" not in meta_query
    assert "provider" not in meta_params


def test_write_can_skip_prune(monkeypatch) -> None:
    calls: list[str] = []

    def capture(query: str, **_params: object) -> None:
        calls.append(query)

    monkeypatch.setattr(graph_writer.memgraph, "run_write", capture)
    # No reservations, so the post-write cleanup only reads.
    monkeypatch.setattr(graph_writer.memgraph, "run_read", lambda _q, **_p: [])
    topo = Topology("aws")
    topo.add_node("Vpc", "111111111111::vpc-1", vpcId="vpc-1")

    graph_writer.write(topo, "111111111111", prune=False)

    assert len(calls) == 2
    assert all("DELETE" not in query for query in calls)


def test_graph_keeps_unstamped_rows_for_the_selected_provider(monkeypatch) -> None:
    calls: list[tuple[str, dict]] = []

    def capture(query: str, **params: object) -> list:
        calls.append((query, params))
        return []

    monkeypatch.setattr("api.main.memgraph.run_read", capture)
    assert get_graph(provider="aws") == {"nodes": [], "edges": []}

    node_query, node_params = calls[0]
    edge_query, edge_params = calls[1]
    assert "n.provider IS NULL OR n.provider = $provider" in node_query
    assert node_params["provider"] == "aws"
    assert "r.provider IS NULL OR r.provider = $provider" in edge_query
    assert edge_params["provider"] == "aws"


def test_expand_is_limited_to_the_selected_provider(monkeypatch) -> None:
    calls: list[tuple[str, dict]] = []

    def capture(query: str, **params: object) -> list:
        calls.append((query, params))
        if "count(n)" in query:
            return [{"c": 0}]
        return []

    monkeypatch.setattr("api.main.memgraph.run_read", capture)
    with pytest.raises(HTTPException) as exc:
        expand("vpc-1", provider="aws")
    assert exc.value.status_code == 404

    assert calls[0][1]["provider"] == "aws"
    assert "n.provider IS NULL OR n.provider = $provider" in calls[0][0]
    assert calls[1][1]["provider"] == "aws"


def test_unknown_provider_is_refused_before_any_query(monkeypatch) -> None:
    # /filters seeds a default per provider, so a free value would let any
    # viewer add rows through a read.
    from fastapi.testclient import TestClient

    import api.main as main
    from common import memgraph

    calls: list[str] = []
    monkeypatch.setattr(memgraph, "run_read", lambda q, **_p: calls.append(q) or [])
    monkeypatch.setattr(memgraph, "run_write", lambda q, **_p: calls.append(q))
    client = TestClient(main.app)
    for path in ("/graph", "/expand/x", "/filters", "/ipam/pools", "/ipam/reservations", "/collector/status"):
        assert client.get(f"{path}?provider=not-a-cloud").status_code == 422, path
    assert client.delete("/settings/filters/c1?provider=not-a-cloud").status_code == 422
    assert calls == []
    assert client.get("/graph").status_code == 200
