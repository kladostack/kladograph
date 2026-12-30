"""Marker secrets in the AWS responses, through scan, dump, feed, and API at DEBUG."""
from __future__ import annotations

import logging

import pytest
from fastapi.testclient import TestClient

from collector.aws import modes
from common import memgraph

from canary import ACCOUNT, MARKER, REGION, VPN_ID, Aws
from .conftest import URI, _point_at, count, wipe

# The stream never ends, and the path with a parameter is read for every node.
_NOT_READ = {"/stream", "/expand/{node_id}"}


@pytest.fixture
def aws(db, monkeypatch, tmp_path, caplog):
    from collector.__main__ import configure_logging

    monkeypatch.delenv("AWS_PROFILE", raising=False)
    monkeypatch.setenv("AWS_CONFIG_FILE", str(tmp_path / "none"))
    _point_at(URI, SAMPLES_DIR=str(tmp_path / "samples"), AWS_REGIONS=REGION)
    core = logging.getLogger("botocore")
    saved = core.level
    configure_logging("DEBUG")
    caplog.set_level(logging.DEBUG)
    stub = Aws()
    monkeypatch.setattr(modes, "live_sessions", lambda _settings: stub.source())
    yield stub
    core.setLevel(saved)


def _database() -> str:
    """Every label, property, and relationship, hidden ones too."""
    nodes = memgraph.run_read("MATCH (n) RETURN labels(n) AS l, properties(n) AS p")
    links = memgraph.run_read("MATCH ()-[r]->() RETURN type(r) AS t, properties(r) AS p")
    return repr(nodes) + repr(links)


def _api() -> str:
    """The body of every GET the API serves."""
    from api.main import app
    from routes import served_routes

    with TestClient(app) as client:
        paths = {path for method, path in served_routes(app) if method == "GET"} - _NOT_READ
        assert {"/graph", "/collector/status"} <= paths
        bodies = [client.get(path).text for path in sorted(paths)]
        for node in client.get("/graph").json()["nodes"]:
            answer = client.get(f"/expand/{node['id']}")
            assert answer.status_code == 200
            bodies.append(answer.text)
    return "".join(bodies)


def _check(caplog) -> None:
    assert count("MATCH (v:VpnConnection {vpnId: $id}) RETURN count(v) AS c", id=VPN_ID) == 1
    # The LAG stands for its circuit, and every id of the stub is the same word.
    path = (
        "MATCH (:DirectConnect {kind: 'lag'})-[:HAS_VIF]->(:DirectConnectVif)-[:CONNECTS]->(:DirectConnectGateway) "
        "RETURN count(*) AS c"
    )
    assert count(path) == 1
    assert MARKER not in _database()
    assert MARKER not in _api()
    assert caplog.records and MARKER not in caplog.text


def test_a_scan_leaks_no_marker(aws: Aws, caplog) -> None:
    report = modes.scan_cycle()
    assert report.accounts[ACCOUNT]["state"] == "ok"
    assert any(MARKER.encode() in body for body in aws.sent)
    _check(caplog)


def test_a_dump_and_its_feed_leak_no_marker(aws: Aws, caplog, tmp_path) -> None:
    modes.dump_cycle()
    files = [p.read_text(encoding="utf-8") for p in (tmp_path / "samples").iterdir()]
    assert files and not any(MARKER in text for text in files)
    wipe()
    memgraph.bootstrap_schema()
    report = modes.feed_cycle(prune=True, account_ids=[ACCOUNT])
    assert report.accounts[ACCOUNT]["state"] == "ok"
    _check(caplog)


def test_a_marker_in_the_graph_would_be_found(aws: Aws) -> None:
    # The checks above are worth something only if they can fail.
    modes.scan_cycle()
    memgraph.run_write("MATCH (a:Account {accountId: $a}) SET a.name = $m", a=ACCOUNT, m=MARKER)
    assert MARKER in _database()
    assert MARKER in _api()
