"""User settings through the API: filters, IP pools, reservations."""
from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from common import memgraph

from .conftest import EU_DEV


@pytest.fixture
def client(fed):
    from api.main import app

    with TestClient(app) as c:
        yield c


def topology_version() -> str | None:
    rows = memgraph.run_read("MATCH (m:_Meta {id: 'topology'}) RETURN m.lastRun AS v")
    return rows[0]["v"] if rows else None


def test_filter_roundtrip(client) -> None:
    before = topology_version()
    defaults = client.get("/filters").json()
    assert any(c["isDefault"] for c in defaults)
    body = {"name": "it-team", "values": [{"id": "it-a", "name": "Alpha", "accountIds": [EU_DEV]}]}
    put = client.put("/settings/filters/it-team", json=body)
    assert put.status_code == 200, put.text
    listed = {c["id"]: c for c in client.get("/filters").json()}
    assert listed["it-team"]["values"][0]["accountIds"] == [EU_DEV]
    # Names are unique, ignoring case and spacing.
    dup = client.put("/settings/filters/it-other", json={"name": " IT-Team ", "values": []})
    assert dup.status_code == 409
    # A filter write never reloads the map.
    assert topology_version() == before
    assert client.delete("/settings/filters/it-team").status_code == 204
    assert client.delete("/settings/filters/it-team").status_code == 404
    default = next(c for c in defaults if c["isDefault"])
    assert client.delete(f"/settings/filters/{default['id']}").status_code == 409


def test_pool_roundtrip(client) -> None:
    put = client.put("/settings/ipam/pools/it-pool", json={"name": "it-pool", "cidr": "10.250.1.0/16"})
    assert put.status_code == 200, put.text
    assert put.json()["cidr"] == "10.250.0.0/16"
    assert any(p["id"] == "it-pool" for p in client.get("/ipam/pools").json())
    assert client.put("/settings/ipam/pools/bad", json={"name": "bad", "cidr": "nope"}).status_code == 422
    assert client.delete("/settings/ipam/pools/it-pool").status_code == 204
    assert not any(p["id"] == "it-pool" for p in client.get("/ipam/pools").json())


def test_reservation_roundtrip(client) -> None:
    body = {"cidr": "172.31.250.0/24", "purpose": "vpc", "accountId": EU_DEV, "note": "it"}
    put = client.put("/settings/ipam/reservations/it-res", json=body)
    assert put.status_code == 200, put.text
    assert any(r["id"] == "it-res" for r in client.get("/ipam/reservations").json())
    assert client.delete("/settings/ipam/reservations/it-res").status_code == 204


def test_settings_survive_a_feed(client) -> None:
    from .conftest import feed

    client.put("/settings/ipam/pools/it-keep", json={"name": "it-keep", "cidr": "10.251.0.0/16"})
    feed([EU_DEV], prune=True)
    assert any(p["id"] == "it-keep" for p in client.get("/ipam/pools").json())


def test_another_provider_never_takes_over_a_record(client) -> None:
    # Only one provider is accepted over HTTP today, so the storage layer is
    # called directly with a second one.
    from common import ipam_pools
    from common.settings_ids import IdTaken, owner_guard

    assert client.put("/settings/ipam/pools/it-own", json={"name": "it-own", "cidr": "10.250.0.0/16"}).status_code == 200
    with pytest.raises(IdTaken):
        ipam_pools.upsert_pool("other-cloud", {"id": "it-own", "name": "x", "cidr": "10.251.0.0/16"})
    # The write's own guard holds even when the up-front check is skipped.
    memgraph.run_write(
        "MERGE (p:_IpamPool {id: $id}) " + owner_guard("p") + "SET p.provider = $provider, p.cidr = $cidr",
        id="it-own", provider="other-cloud", cidr="10.252.0.0/16",
    )
    pools = {p["id"]: p for p in client.get("/ipam/pools").json()}
    assert pools["it-own"]["cidr"] == "10.250.0.0/16"
    assert client.delete("/settings/ipam/pools/it-own").status_code == 204
