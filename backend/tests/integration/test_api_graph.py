"""The read API over a graph the feed wrote."""
from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from .conftest import ACCOUNTS


@pytest.fixture
def client(fed):
    from api.main import app

    with TestClient(app) as c:
        yield c


def test_health(client) -> None:
    assert client.get("/health").json() == {"status": "ok"}


def test_graph_shape(client) -> None:
    body = client.get("/graph").json()
    assert set(body) == {"nodes", "edges"}
    assert body["nodes"] and body["edges"]
    labels = {n["label"] for n in body["nodes"]}
    assert {"Account", "Vpc", "Subnet", "TransitGateway"} <= labels
    assert not labels & {"_Meta", "_FilterCategory", "_CollectorStatus", "_IpamPool", "_IpamReservation"}
    ids = {n["id"] for n in body["nodes"]}
    for node in body["nodes"]:
        assert set(node) == {"id", "label", "properties"}
        assert not any(k.startswith("_") for k in node["properties"])
    for edge in body["edges"]:
        assert set(edge) == {"id", "type", "source", "target", "properties"}
        assert edge["source"] in ids and edge["target"] in ids
        assert not any(k.startswith("_") for k in edge["properties"])
    accounts = {n["id"] for n in body["nodes"] if n["label"] == "Account"}
    assert set(ACCOUNTS) <= accounts


def test_other_provider_is_empty(client) -> None:
    # Over HTTP an unknown provider is refused; the query itself still filters.
    from api.main import get_graph

    assert client.get("/graph", params={"provider": "azure"}).status_code == 422
    assert get_graph(provider="azure") == {"nodes": [], "edges": []}


def test_expand(client) -> None:
    graph = client.get("/graph").json()
    vpc = next(n for n in graph["nodes"] if n["label"] == "Vpc")
    body = client.get(f"/expand/{vpc['id']}").json()
    ids = {n["id"] for n in body["nodes"]}
    assert vpc["id"] in ids
    assert any(n["label"] == "Subnet" for n in body["nodes"])
    assert client.get("/expand/does-not-exist").status_code == 404


def test_collector_status(client) -> None:
    body = client.get("/collector/status").json()
    assert body["provider"] == "aws"
    rows = {r["accountId"]: r["state"] for r in body.get("accounts", [])}
    assert {a: "ok" for a in ACCOUNTS}.items() <= rows.items()


def test_collect_control_round_trip(client) -> None:
    from common import collector_status

    collector_status.mark_interval("aws", 600)
    assert client.put("/settings/collector/schedule", json={"mode": "manual"}).status_code == 200
    requested = client.post("/settings/collector/run").json()["requestedAt"]
    body = client.get("/collector/status").json()
    assert body["schedule"] == {"mode": "manual", "intervalSeconds": 600}
    assert body["requestedAt"] == requested
    # The control lives on the status node: never served as topology.
    labels = {n["label"] for n in client.get("/graph").json()["nodes"]}
    assert "_CollectorStatus" not in labels
    # A cycle's status write keeps the control.
    collector_status.write_status("aws", collector_status.stored_body("aws"))
    assert client.get("/collector/status").json()["schedule"]["mode"] == "manual"
