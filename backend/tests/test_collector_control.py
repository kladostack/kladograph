"""The schedule switch and Collect now: store, API, scheduler loop, restart. No Memgraph."""
from __future__ import annotations

import json
import time

import pytest
from fastapi.testclient import TestClient

from collector import scheduler
from collector.aws import modes
from collector.aws.run import AccountRun, CycleRestarted, RunReport
from common import collector_control, collector_status


class FakeNode:
    """The one ``_CollectorStatus`` node, for the write and read queries used here."""

    def __init__(self, monkeypatch, **props) -> None:
        self.props: dict = dict(props)
        self.bumps = 0
        monkeypatch.setattr(collector_status.memgraph, "run_write", self.write)
        monkeypatch.setattr(collector_status.memgraph, "run_read", self.read)

    def write(self, query: str, **params) -> None:
        if "_Meta" in query:
            self.bumps += 1
        elif "s.schedule = $schedule" in query:
            self.props["schedule"] = params["schedule"]
        elif "s.requestedAt = $ts" in query:
            self.props["requestedAt"] = params["ts"]
        elif "s.body = $body" in query:
            self.props["body"] = params["body"]
            self.props["updatedAt"] = params["ts"]

    def read(self, query: str, **_params):
        if "_CollectorStatus" not in query:
            return []
        return [dict(self.props)] if self.props else []


def test_an_interval_of_zero_is_manual_whatever_is_stored() -> None:
    assert collector_control.effective(None, 0) == "manual"
    assert collector_control.effective("auto", 0) == "manual"
    assert collector_control.effective(None, 600) == "auto"
    assert collector_control.effective("manual", 600) == "manual"
    assert collector_control.effective("bogus", None) == "auto"


def test_writes_bump_the_collector_version(monkeypatch) -> None:
    node = FakeNode(monkeypatch)
    collector_control.set_schedule("aws", "manual")
    ts = collector_control.request_run("aws")
    assert node.props == {"schedule": "manual", "requestedAt": ts}
    assert node.bumps == 2
    assert collector_control.read("aws") == collector_control.Control("manual", ts)
    with pytest.raises(ValueError):
        collector_control.set_schedule("aws", "hourly")


def test_a_status_read_carries_the_schedule_and_never_stores_it(monkeypatch) -> None:
    node = FakeNode(monkeypatch, body=json.dumps({"finishedAt": 1, "intervalSeconds": 600}), schedule="manual",
                    requestedAt=7)
    status = collector_status.read_status("aws")
    assert status["schedule"] == {"mode": "manual", "intervalSeconds": 600}
    assert status["requestedAt"] == 7
    # Manual never stalls, however old the last cycle is.
    assert status["alerts"] == []
    collector_status.mark_progress("aws", 1)  # no cycle: nothing written
    collector_status.mark_interval("aws", 0)
    stored = json.loads(node.props["body"])
    assert "schedule" not in stored and "requestedAt" not in stored
    assert stored["intervalSeconds"] == 0


def test_a_stopped_cycle_is_no_longer_running(monkeypatch) -> None:
    started = int(time.time() * 1000)
    node = FakeNode(monkeypatch, body=json.dumps({"finishedAt": 1, "cycle": {"startedAt": started, "accounts": 3}}))
    collector_status.drop_cycle("aws")
    assert "cycle" not in json.loads(node.props["body"])


def _client(monkeypatch, interval: int | None):
    from api.main import app

    calls: list = []
    monkeypatch.setattr("api.collector.collector_status.read_status", lambda _p: {"intervalSeconds": interval})
    monkeypatch.setattr("api.collector.collector_control.set_schedule", lambda p, m: calls.append((p, m)))
    monkeypatch.setattr("api.collector.collector_control.request_run", lambda p: calls.append(p) or 42)
    return TestClient(app), calls


def test_schedule_and_run_endpoints(monkeypatch) -> None:
    client, calls = _client(monkeypatch, 600)
    assert client.put("/settings/collector/schedule", json={"mode": "manual"}).json() == {
        "mode": "manual", "intervalSeconds": 600,
    }
    assert client.post("/settings/collector/run").json() == {"requestedAt": 42}
    assert client.put("/settings/collector/schedule", json={"mode": "weekly"}).status_code == 422
    assert calls == [("aws", "manual"), "aws"]


def test_auto_is_refused_without_an_interval(monkeypatch) -> None:
    client, calls = _client(monkeypatch, 0)
    assert client.put("/settings/collector/schedule", json={"mode": "auto"}).status_code == 422
    assert calls == []


def test_collector_writes_are_refused_when_settings_are_read_only(monkeypatch) -> None:
    from common.config import get_settings

    client, calls = _client(monkeypatch, 600)
    monkeypatch.setattr(get_settings(), "allow_settings_writes", False)
    assert client.put("/settings/collector/schedule", json={"mode": "manual"}).status_code == 403
    assert client.post("/settings/collector/run").status_code == 403
    assert calls == []


class Clock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


def _loop(monkeypatch, *, interval: int, control: collector_control.Control, finished: bool = True):
    state = {"control": control}
    monkeypatch.setattr(scheduler.collector_control, "read", lambda _p: state["control"])
    monkeypatch.setattr(
        scheduler.collector_status, "read_status", lambda _p: {"finishedAt": 1 if finished else None}
    )
    clock = Clock()
    return scheduler.Loop("aws", interval, clock), state, clock


def test_auto_collects_at_start_and_then_every_interval(monkeypatch) -> None:
    loop, _state, clock = _loop(monkeypatch, interval=600, control=collector_control.Control())
    assert loop.due()
    loop.begin()
    clock.now += 599
    assert not loop.due()
    clock.now += 1
    assert loop.due()


def test_manual_waits_for_collect_now(monkeypatch) -> None:
    loop, state, clock = _loop(monkeypatch, interval=0, control=collector_control.Control(requested_at=5))
    # An old request, served before this process started, is not a new one.
    assert not loop.due()
    loop.idle()
    clock.now += 10_000
    assert not loop.due()
    state["control"] = collector_control.Control(requested_at=9)
    assert loop.due()
    loop.begin()
    assert not loop.due()


def test_manual_still_fills_an_empty_map_at_start(monkeypatch) -> None:
    loop, _state, _clock = _loop(monkeypatch, interval=0, control=collector_control.Control(), finished=False)
    assert loop.due()


def test_the_switch_applies_without_a_restart(monkeypatch) -> None:
    loop, state, clock = _loop(monkeypatch, interval=600, control=collector_control.Control("manual"))
    assert not loop.due()
    loop.idle()
    state["control"] = collector_control.Control("auto")
    assert loop.due()  # never collected in this process: now
    loop.begin()
    state["control"] = collector_control.Control("manual")
    clock.now += 10_000
    assert not loop.due()


def test_collect_now_during_a_cycle_stops_it_at_the_next_poll(monkeypatch) -> None:
    loop, state, clock = _loop(monkeypatch, interval=600, control=collector_control.Control())
    loop.due()
    should_stop = loop.begin()
    assert not should_stop()
    state["control"] = collector_control.Control(requested_at=50)
    assert not should_stop()  # read at most once per poll
    clock.now += scheduler.CONTROL_POLL_SECONDS
    assert should_stop()
    assert loop.due()  # the new cycle starts at once


def test_run_forever_runs_the_cycle_with_its_stop_check(monkeypatch) -> None:
    ran: list = []
    monkeypatch.setattr(scheduler.memgraph, "bootstrap_schema", lambda: None)
    monkeypatch.setattr(scheduler.memgraph, "close_driver", lambda: None)
    monkeypatch.setattr(scheduler.collector_status, "mark_interval", lambda _p, _i: None)
    monkeypatch.setattr(scheduler.collector_control, "read", lambda _p: collector_control.Control())
    monkeypatch.setattr(scheduler.get_settings(), "scan_interval_seconds", 600)

    def stop(_seconds: float) -> None:
        raise KeyboardInterrupt

    scheduler.run_forever(lambda should_stop: ran.append(callable(should_stop)), provider="aws", sleep=stop)
    assert ran == [True]


class _Sessions:
    mode = "server"

    def account_ids(self):
        return ["111111111111", "222222222222"]

    def session_for(self, account_id):
        return modes.AccountSession(None, account_id, "")


def test_account_run_stops_before_the_next_account(monkeypatch) -> None:
    monkeypatch.setattr(AccountRun, "_owners_first", lambda *_a: None)
    done: list[str] = []
    asks = iter([False, True])
    run = AccountRun(_Sessions(), [], lambda s: done.append(s.account_id), RunReport("aws", "server", "scan"),
                     should_stop=lambda: next(asks))
    with pytest.raises(CycleRestarted):
        run.run(["111111111111", "222222222222"])
    assert done == ["111111111111"]


def test_a_restarted_scan_ends_its_cycle_without_a_report(monkeypatch) -> None:
    written: list[dict] = []
    dropped: list[str] = []
    monkeypatch.setattr(modes, "live_sessions", lambda _s: _Sessions())
    monkeypatch.setattr(modes, "sign_in_expired", lambda *_a, **_k: None)
    monkeypatch.setattr(modes, "collect", lambda *_a: object())
    monkeypatch.setattr(modes, "_mark_running", lambda *_a, **_k: None)
    monkeypatch.setattr(modes.AccountRun, "_owners_first", lambda *_a: None)
    monkeypatch.setattr(modes.graph_writer, "write", lambda *_a, **_k: None)
    monkeypatch.setattr(modes.collector_status, "write_status", lambda _p, body: written.append(body))
    monkeypatch.setattr(modes.collector_status, "drop_cycle", dropped.append)
    report = modes.scan_cycle(600, should_stop=lambda: True)
    assert report.accounts == {}
    assert written == []
    assert dropped == ["aws"]
