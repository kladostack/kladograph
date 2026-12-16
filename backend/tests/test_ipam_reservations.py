"""IPAM reservations: storage, validation, and clearing on any overlap."""
from __future__ import annotations

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

import collector.graph_writer as graph_writer
import common.ipam_reservations as res
from api.ipam import ReservationIn, delete_reservation, list_reservations, put_reservation
from api.main import get_graph
from common.topology import Topology


@pytest.fixture
def db(monkeypatch):
    """In-memory reservations plus collected ranges keyed by label and prop."""
    store: dict[str, dict] = {}
    ranges: dict[tuple[str, str], list] = {}
    writes: list[str] = []

    def read(query: str, **params):
        if "AS taken" in query:
            hit = store.get(params["id"])
            return [{"taken": int(bool(hit and hit["provider"] != params["provider"]))}]
        if "count(r)" in query:
            hit = store.get(params["id"])
            return [{"c": int(bool(hit and hit["provider"] == params["provider"]))}]
        if "_IpamReservation" in query:
            rows = [dict(r) for r in store.values() if r["provider"] == params["provider"]]
            return sorted(rows, key=lambda r: r["cidr"])
        for (label, prop), values in ranges.items():
            if f"(n:{label})" in query and f"n.{prop} AS v" in query:
                return [{"v": v} for v in values]
        return []

    def write(query: str, **params):
        writes.append(query)
        if query.startswith("MERGE (r:_IpamReservation"):
            store[params["id"]] = dict(params)
        elif "r.id IN $ids" in query:
            for i in params["ids"]:
                store.pop(i, None)
        elif "DELETE r" in query:
            store.pop(params["id"], None)

    monkeypatch.setattr(res.memgraph, "run_read", read)
    monkeypatch.setattr(res.memgraph, "run_write", write)
    return store, ranges, writes


def test_put_list_delete_round_trip(db) -> None:
    store, _, writes = db
    got = put_reservation("r1", ReservationIn(cidr="10.20.1.7/24", purpose="subnet", note="test-r1"), provider="aws")
    assert got.cidr == "10.20.1.0/24"
    assert got.createdAt > 0
    assert [r.cidr for r in list_reservations(provider="aws")] == ["10.20.1.0/24"]
    assert list_reservations(provider="azure") == []
    assert any("_Meta {id: 'ipam'}" in q for q in writes)
    assert not any("'topology'" in q for q in writes)
    # Saving again keeps the reservation time.
    again = put_reservation("r1", ReservationIn(cidr="10.20.1.0/24", purpose="subnet", note="x"), provider="aws")
    assert again.createdAt == got.createdAt
    delete_reservation("r1", provider="aws")
    assert store == {}
    with pytest.raises(HTTPException) as exc:
        delete_reservation("r1", provider="aws")
    assert exc.value.status_code == 404


def test_validation() -> None:
    with pytest.raises(ValidationError):
        ReservationIn(cidr="not-a-cidr", purpose="subnet")
    with pytest.raises(ValidationError):
        ReservationIn(cidr="2001:db8::/48", purpose="subnet")
    with pytest.raises(ValidationError):
        ReservationIn(cidr="10.0.0.0/24", purpose="nope")  # type: ignore[arg-type]


def test_overlap_with_use_or_another_reservation_is_refused(db) -> None:
    _, ranges, _ = db
    ranges[("Subnet", "cidr")] = ["10.30.0.0/24"]
    with pytest.raises(HTTPException) as exc:
        put_reservation("r1", ReservationIn(cidr="10.30.0.0/16", purpose="vpc"), provider="aws")
    assert exc.value.status_code == 409
    put_reservation("r1", ReservationIn(cidr="10.31.0.0/16", purpose="vpc"), provider="aws")
    with pytest.raises(HTTPException) as exc:
        put_reservation("r2", ReservationIn(cidr="10.31.4.0/24", purpose="subnet"), provider="aws")
    assert exc.value.status_code == 409


@pytest.mark.parametrize(
    ("used", "cleared"),
    [
        ("10.10.0.0/20", True),  # inside the reservation
        ("10.10.0.0/18", True),  # covers it
        ("10.10.31.255/32", True),  # a single address
        ("10.10.32.0/20", False),  # next to it, no shared address
    ],
)
def test_any_collected_overlap_clears_the_whole_reservation(db, used, cleared) -> None:
    store, ranges, _ = db
    put_reservation("r1", ReservationIn(cidr="10.10.0.0/19", purpose="vpc"), provider="aws")
    put_reservation("r2", ReservationIn(cidr="10.99.0.0/24", purpose="subnet"), provider="aws")
    ranges[("Vpc", "cidrs")] = [[used]]
    assert res.clear_conflicts("aws") == (1 if cleared else 0)
    assert ("r1" not in store) is cleared
    assert "r2" in store


def test_writer_clears_reservations_after_a_write(db, monkeypatch) -> None:
    store, ranges, _ = db
    put_reservation("r1", ReservationIn(cidr="10.40.0.0/19", purpose="vpc"), provider="aws")
    ranges[("Vpc", "cidr")] = ["10.40.0.0/20"]
    topo = Topology("aws")
    topo.add_node("Vpc", "111111111111::vpc-1", vpcId="vpc-1", cidr="10.40.0.0/20")
    graph_writer.write(topo, "111111111111", prune=False)
    assert store == {}


def test_graph_queries_exclude_reservations(monkeypatch) -> None:
    queries: list[str] = []

    def read(query: str, **_params):
        queries.append(query)
        return []

    monkeypatch.setattr("api.main.memgraph.run_read", read)
    get_graph(provider="aws")
    assert "NOT n:_IpamReservation" in queries[0]


def test_a_subnet_reservation_inside_its_vpc_is_kept(db) -> None:
    store, ranges, _ = db
    ranges[("Vpc", "cidrs")] = [["10.50.0.0/16"]]
    ranges[("Subnet", "cidr")] = ["10.50.0.0/24"]
    put_reservation("r1", ReservationIn(cidr="10.50.1.0/24", purpose="subnet"), provider="aws")
    # The same block for a VPC is inside a collected VPC: refused.
    with pytest.raises(HTTPException):
        put_reservation("r2", ReservationIn(cidr="10.50.2.0/24", purpose="vpc"), provider="aws")
    assert res.clear_conflicts("aws") == 0
    # A subnet created over it clears it.
    ranges[("Subnet", "cidr")] = ["10.50.0.0/24", "10.50.1.0/25"]
    assert res.clear_conflicts("aws") == 1
    assert store == {}


def test_a_reservation_id_of_another_provider_is_never_taken_over(db) -> None:
    store, _ranges, _writes = db
    put_reservation("r1", ReservationIn(cidr="10.20.1.0/24", purpose="subnet"), provider="aws")
    with pytest.raises(HTTPException) as err:
        put_reservation("r1", ReservationIn(cidr="10.30.0.0/24", purpose="subnet"), provider="azure")
    assert err.value.status_code == 409
    assert store["r1"]["provider"] == "aws"
    assert store["r1"]["cidr"] == "10.20.1.0/24"
