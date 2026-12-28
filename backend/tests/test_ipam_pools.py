"""User-defined IP pools: storage, validation, and isolation from the graph."""
from __future__ import annotations

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

import common.ipam_pools as ipam_pools
from api.ipam import IpPoolIn, delete_pool, list_pools, put_pool
from api.main import expand, get_graph
from common import memgraph


@pytest.fixture
def db(monkeypatch):
    store: dict[str, dict] = {}
    writes: list[tuple[str, dict]] = []

    def read(query: str, **params):
        if "AS taken" in query:
            hit = store.get(params["id"])
            return [{"taken": int(bool(hit and hit["provider"] != params["provider"]))}]
        if "count(p)" in query:
            hit = store.get(params["id"])
            return [{"c": int(bool(hit and hit["provider"] == params["provider"]))}]
        rows = [dict(p) for p in store.values() if p["provider"] == params["provider"]]
        return sorted(rows, key=lambda r: r["cidr"])

    def write(query: str, **params):
        writes.append((query, params))
        if query.startswith("MERGE (p:_IpamPool"):
            store[params["id"]] = dict(params)
        elif "DELETE p" in query:
            store.pop(params["id"], None)

    monkeypatch.setattr(ipam_pools.memgraph, "run_read", read)
    monkeypatch.setattr(ipam_pools.memgraph, "run_write", write)
    return store, writes


def test_put_list_delete_round_trip(db) -> None:
    store, writes = db
    got = put_pool("p1", IpPoolIn(name="Corporate", cidr="10.1.2.3/8"), provider="aws")
    assert got.cidr == "10.0.0.0/8"
    assert [p.name for p in list_pools(provider="aws")] == ["Corporate"]
    assert list_pools(provider="azure") == []
    assert any("_Meta {id: 'ipam'}" in q for q, _ in writes)
    assert not any("'topology'" in q for q, _ in writes)
    delete_pool("p1", provider="aws")
    assert store == {}
    with pytest.raises(HTTPException) as exc:
        delete_pool("p1", provider="aws")
    assert exc.value.status_code == 404


def test_duplicate_cidr_or_name_is_rejected(db) -> None:
    put_pool("p1", IpPoolIn(name="Corporate", cidr="10.0.0.0/8"), provider="aws")
    with pytest.raises(HTTPException):
        put_pool("p2", IpPoolIn(name="Other", cidr="10.0.0.0/8"), provider="aws")
    with pytest.raises(HTTPException):
        put_pool("p2", IpPoolIn(name="corporate", cidr="172.16.0.0/12"), provider="aws")
    # Saving the same pool again is fine.
    put_pool("p1", IpPoolIn(name="Corporate", cidr="10.0.0.0/8", description="all of ten"), provider="aws")


def test_validation_rejects_a_bad_cidr() -> None:
    with pytest.raises(ValidationError):
        IpPoolIn(name="x", cidr="10.0.0/8")
    with pytest.raises(ValidationError):
        IpPoolIn(name="  ", cidr="10.0.0.0/8")


def test_graph_queries_exclude_pools(monkeypatch) -> None:
    queries: list[str] = []

    def capture(query: str, **_params):
        queries.append(query)
        return [{"c": 1}] if "count(n)" in query else []

    monkeypatch.setattr("api.main.memgraph.run_read", capture)
    get_graph(provider="aws")
    expand("vpc-1", provider="aws")
    assert "NOT n:_IpamPool" in queries[0]
    neighbours = next(q for q in queries if "(n)-[r]-(m)" in q)
    assert "NOT m:_IpamPool" in neighbours


def test_bootstrap_creates_the_pool_constraint(monkeypatch) -> None:
    queries: list[str] = []
    monkeypatch.setattr(memgraph, "run_autocommit", lambda q, **_p: queries.append(q))
    monkeypatch.setattr(memgraph, "_unique_constraints", lambda: [("_IpamPool", "id")])
    memgraph.bootstrap_schema()
    assert any("_IpamPool" in q and "n.id IS UNIQUE" in q and q.startswith("CREATE") for q in queries)
    assert not any("_IpamPool" in q for q in queries if q.startswith("DROP"))


def test_pool_routes_follow_the_settings_rule() -> None:
    from api.main import app
    from tests.routes import served_routes

    routes = served_routes(app)
    assert ("GET", "/ipam/pools") in routes
    assert ("PUT", "/settings/ipam/pools/{pool_id}") in routes
    assert ("DELETE", "/settings/ipam/pools/{pool_id}") in routes


def test_a_pool_id_of_another_provider_is_never_taken_over(db) -> None:
    store, _ = db
    put_pool("p1", IpPoolIn(name="Corporate", cidr="10.0.0.0/8"), provider="aws")
    with pytest.raises(HTTPException) as err:
        put_pool("p1", IpPoolIn(name="Other", cidr="172.16.0.0/12"), provider="azure")
    assert err.value.status_code == 409
    assert store["p1"]["provider"] == "aws"
    assert store["p1"]["cidr"] == "10.0.0.0/8"
