"""Direct Connect in the database, and its removal when the setting goes off."""
from __future__ import annotations

import pytest

from common import memgraph

from .conftest import EU_DEV, EU_PROD, HUB_EU, _point_at, count, feed, URI

LABELS = ("DirectConnect", "DirectConnectVif", "DirectConnectGateway")


def _stored() -> dict[str, int]:
    return {label: count(f"MATCH (n:{label}) RETURN count(n) AS c") for label in LABELS}


def _others() -> dict[str, int]:
    rows = memgraph.run_read("MATCH (n) UNWIND labels(n) AS l RETURN l, count(*) AS c")
    nodes = {r["l"]: r["c"] for r in rows if r["l"] not in LABELS and not r["l"].startswith("_")}
    links = memgraph.run_read("MATCH ()-[r]->() RETURN type(r) AS t, count(*) AS c")
    return nodes | {r["t"]: r["c"] for r in links}


@pytest.fixture
def feed_with(db, monkeypatch):
    def run(on: bool, accounts: list[str]) -> None:
        monkeypatch.setenv("COLLECT_DIRECT_CONNECT", str(on).lower())
        _point_at(URI)
        assert all(r["state"] == "ok" for r in feed(accounts).accounts.values())

    return run


# Alone, the hub sees interfaces and gateways of accounts that are not collected.
@pytest.mark.parametrize("accounts", [[HUB_EU], [HUB_EU, EU_DEV, EU_PROD]])
def test_turned_off_the_graph_is_as_if_there_never_was_any(feed_with, accounts: list[str]) -> None:
    feed_with(False, accounts)
    without = _others()
    assert not any(_stored().values())
    feed_with(True, accounts)
    before = _stored()
    assert all(before.values())
    feed_with(False, accounts)
    assert not any(_stored().values())
    assert count("MATCH ()-[r:HAS_VIF|ASSOCIATES_WITH]->() RETURN count(r) AS c") == 0
    assert _others() == without
    feed_with(True, accounts)
    assert _stored() == before
