"""Collector status store and its read endpoint. No Memgraph."""
from __future__ import annotations

import json

from fastapi.testclient import TestClient

from common import collector_status


def test_status_round_trip(monkeypatch) -> None:
    store: dict[str, object] = {}

    def write(query: str, **params) -> None:
        if "_CollectorStatus" in query:
            store["body"] = params["body"]
            store["updatedAt"] = params["ts"]
        else:
            assert "_Meta {id: 'collector'}" in query

    def read(query: str, **_params):
        return [store] if store else []

    monkeypatch.setattr(collector_status.memgraph, "run_write", write)
    monkeypatch.setattr(collector_status.memgraph, "run_read", read)

    assert collector_status.read_status("aws")["accounts"] == []
    body = {"accounts": [{"accountId": "111111111111", "state": "needs_login"}], "missingOwners": []}
    collector_status.write_status("aws", body)
    assert json.loads(store["body"]) == body
    got = collector_status.read_status("aws")
    assert got["accounts"][0]["state"] == "needs_login"
    assert got["provider"] == "aws"


def test_status_endpoint_is_a_read_outside_settings(monkeypatch) -> None:
    from api.main import app

    monkeypatch.setattr(
        "api.collector.collector_status.read_status",
        lambda provider: {"provider": provider, "accounts": [], "missingOwners": []},
    )
    response = TestClient(app).get("/collector/status?provider=aws")
    assert response.status_code == 200
    assert response.json()["provider"] == "aws"


def test_graph_query_excludes_the_status_label(monkeypatch) -> None:
    from api import main

    queries: list[str] = []
    monkeypatch.setattr(main.memgraph, "run_read", lambda q, **_p: queries.append(q) or [])
    main.get_graph("aws")
    assert "NOT n:_CollectorStatus" in queries[0]


def test_no_status_yet_is_waiting_for_the_first_scan() -> None:
    assert collector_status.live_alerts({"updatedAt": None}, 0) == [{"kind": "waiting-first-scan", "level": "info"}]


def test_a_sign_in_before_the_first_cycle_still_waits_for_it() -> None:
    assert collector_status.live_alerts({"updatedAt": 1}, 0)[0]["kind"] == "waiting-first-scan"


def test_a_long_run_replaces_the_first_scan_note_and_the_stall() -> None:
    minute = 60_000
    cycle = {"startedAt": 0, "accounts": 40, "longRun": True}
    assert collector_status.live_alerts({"updatedAt": 1, "cycle": cycle}, minute) == [
        {"kind": "long-collection", "level": "info"}
    ]
    status = {"updatedAt": 1, "finishedAt": 0, "intervalSeconds": 600, "cycle": {**cycle, "longRun": False}}
    assert collector_status.live_alerts(status, 60 * minute) == []


def test_a_cycle_too_old_to_be_real_is_not_running(monkeypatch) -> None:
    hour = 3_600_000
    body = {"finishedAt": 0, "cycle": {"startedAt": 0, "accounts": 1, "longRun": True}}
    row = {"body": json.dumps(body), "updatedAt": 1}
    monkeypatch.setattr(collector_status.memgraph, "run_read", lambda q, **_p: [row])
    monkeypatch.setattr(collector_status.time, "time", lambda: 5 * hour / 1000)
    assert collector_status.read_status("aws")["alerts"] == [{"kind": "long-collection", "level": "info"}]
    monkeypatch.setattr(collector_status.time, "time", lambda: 7 * hour / 1000)
    status = collector_status.read_status("aws")
    assert "cycle" not in status
    assert status["alerts"] == []


def test_a_stalled_collector_is_critical() -> None:
    minute = 60_000
    status = {"updatedAt": 1, "finishedAt": 0, "intervalSeconds": 600}
    assert collector_status.live_alerts(status, 15 * minute) == []
    assert collector_status.live_alerts(status, 16 * minute)[0]["kind"] == "collector-stalled"
    long = {**status, "intervalSeconds": 10800}
    assert collector_status.live_alerts(long, 185 * minute) == []
    assert collector_status.live_alerts(long, 186 * minute)[0]["kind"] == "collector-stalled"


def test_no_stall_while_waiting_for_a_sign_in_or_for_a_one_shot_run() -> None:
    status = {"updatedAt": 1, "finishedAt": 0, "intervalSeconds": 600}
    assert collector_status.live_alerts({**status, "pendingLogins": [{"ssoSession": "x"}]}, 10**9) == []
    assert collector_status.live_alerts({"updatedAt": 1, "finishedAt": 0}, 10**9) == []


def test_read_adds_live_alerts_and_stored_body_drops_them(monkeypatch) -> None:
    body = {"finishedAt": 0, "intervalSeconds": 600, "alerts": [{"kind": "scan-not-saved", "level": "critical"}]}
    row = {"body": json.dumps(body), "updatedAt": 1}
    monkeypatch.setattr(collector_status.memgraph, "run_read", lambda q, **_p: [row])
    kinds = [a["kind"] for a in collector_status.read_status("aws")["alerts"]]
    assert kinds == ["scan-not-saved", "collector-stalled"]
    assert [a["kind"] for a in collector_status.stored_body("aws")["alerts"]] == ["scan-not-saved"]


def test_status_endpoint_reports_an_unreachable_database(monkeypatch) -> None:
    from neo4j.exceptions import ClientError, ServiceUnavailable

    from api.main import app

    def down(_provider):
        raise ServiceUnavailable("connection refused to secret-host")

    monkeypatch.setattr("api.collector.collector_status.read_status", down)
    body = TestClient(app).get("/collector/status?provider=aws").json()
    assert body["alerts"] == [{"kind": "database-unreachable", "level": "critical"}]
    assert "secret-host" not in json.dumps(body)

    def slow(_provider):
        raise ClientError("Query execution timeout")

    monkeypatch.setattr("api.collector.collector_status.read_status", slow)
    body = TestClient(app).get("/collector/status?provider=aws").json()
    assert body["alerts"][0]["kind"] == "database-timeout"


def _memory_store(monkeypatch) -> dict[str, object]:
    store: dict[str, object] = {}

    def write(query: str, **params) -> None:
        if "_CollectorStatus" in query:
            store["body"] = params["body"]
            store["updatedAt"] = params["ts"]

    monkeypatch.setattr(collector_status.memgraph, "run_write", write)
    monkeypatch.setattr(collector_status.memgraph, "run_read", lambda q, **_p: [store] if store else [])
    return store


def test_progress_updates_the_running_cycle_only(monkeypatch) -> None:
    store = _memory_store(monkeypatch)
    collector_status.mark_progress("aws", 3)
    assert store == {}
    collector_status.mark_running("aws", accounts=76, long_run=True)
    assert collector_status.read_status("aws")["cycle"]["done"] == 0
    collector_status.mark_progress("aws", 12)
    cycle = collector_status.read_status("aws")["cycle"]
    assert (cycle["done"], cycle["accounts"], cycle["longRun"]) == (12, 76, True)


def test_a_starting_cycle_replaces_the_notes_and_keeps_the_problems(monkeypatch) -> None:
    _memory_store(monkeypatch)
    note = {"kind": "one-account-chosen-profile", "level": "info"}
    problem = {"kind": "scan-not-saved", "level": "critical"}
    collector_status.write_status("aws", {"finishedAt": 1, "alerts": [problem]})
    collector_status.mark_running("aws", accounts=1, long_run=False, notes=[note["kind"]])
    assert collector_status.read_status("aws")["alerts"] == [problem, note]
    collector_status.mark_progress("aws", 1)
    assert collector_status.read_status("aws")["alerts"] == [problem, note]
    collector_status.mark_running("aws", accounts=2, long_run=False)
    assert collector_status.read_status("aws")["alerts"] == [problem]


def test_a_note_found_during_a_cycle_stays_while_the_next_one_runs(monkeypatch) -> None:
    # A note that goes away for a while loses its acknowledgement on the map.
    _memory_store(monkeypatch)
    note = collector_status.alert(collector_status.DEDICATED_NOT_ALLOWED, collector_status.INFO, ["b", "a"])
    assert note["actions"] == ["a", "b"]
    collector_status.write_status("aws", {"finishedAt": 1, "alerts": [note]})
    collector_status.mark_running("aws", accounts=1, long_run=False)
    assert collector_status.read_status("aws")["alerts"] == [note]
