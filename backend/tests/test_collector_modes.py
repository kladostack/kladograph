"""The collector cycles: the service scan and the source-run feed."""
from __future__ import annotations

import time

import pytest

from collector.aws import modes
from common.topology import Topology


@pytest.mark.parametrize("mode", ["dump", "feed", "dump-feed"])
def test_a_removed_collector_mode_stops_the_service(monkeypatch, mode):
    from collector import __main__ as cli

    monkeypatch.setenv("COLLECTOR_MODE", mode)
    with pytest.raises(SystemExit, match="was removed"):
        cli.refuse_removed_mode()


@pytest.mark.parametrize("mode", ["", "scan"])
def test_scan_or_no_collector_mode_runs(monkeypatch, mode):
    from collector import __main__ as cli

    monkeypatch.setenv("COLLECTOR_MODE", mode)
    cli.refuse_removed_mode()


class _Saved:
    def __init__(self, monkeypatch):
        self.bodies: list[dict] = []
        monkeypatch.setattr(modes.collector_status, "write_status", lambda _p, body: self.bodies.append(body))
        # No real database: an empty status, and a graph with rows unless a test says not.
        self.graph_rows: list[dict] = [{"hit": 1}]
        monkeypatch.setattr(modes.collector_status.memgraph, "run_read", self._read)

    def _read(self, query: str, **_params):
        return self.graph_rows if "_owningAccount" in query else []

    def kinds(self) -> list[str]:
        return [a["kind"] for a in self.bodies[-1]["alerts"]]


def test_timed_cycle_reports_a_broken_account_list(monkeypatch, tmp_path):
    saved = _Saved(monkeypatch)
    monkeypatch.setattr(modes, "accounts_file", lambda: tmp_path / "missing.yaml")
    monkeypatch.setattr(modes.get_settings(), "deploy_mode", "server")
    report = modes.scan_cycle(interval=600)
    assert report.alerts == ["account-list-invalid"]
    assert saved.kinds() == ["account-list-invalid"]
    assert saved.bodies[-1]["intervalSeconds"] == 600


def test_one_shot_cycle_still_exits_on_a_broken_account_list(monkeypatch, tmp_path):
    _Saved(monkeypatch)
    monkeypatch.setattr(modes, "accounts_file", lambda: tmp_path / "missing.yaml")
    monkeypatch.setattr(modes.get_settings(), "deploy_mode", "server")
    with pytest.raises(SystemExit, match="Account list not found"):
        modes.scan_cycle()


class _Sessions:
    mode = "local"

    def __init__(self, ok: bool):
        self.ok = ok

    def account_ids(self):
        return ["111111111111"]

    def session_for(self, account_id):
        if not self.ok:
            raise modes.SessionError(account_id, "denied", "ask for access")
        return modes.AccountSession(None, account_id, "")


def _scan(monkeypatch, *, ok: bool, write=None, empty: bool = False, graph: Topology | None = None):
    saved = _Saved(monkeypatch)
    if empty:
        saved.graph_rows = []
    monkeypatch.setattr(modes, "live_sessions", lambda _s: _Sessions(ok))
    monkeypatch.setattr(modes, "sign_in_expired", lambda *_a, **_k: None)
    monkeypatch.setattr(modes, "collect", lambda *_a: graph or Topology("aws"))
    monkeypatch.setattr(modes.AccountRun, "_owners_first", lambda *_a: None)
    monkeypatch.setattr(modes.graph_writer, "write", write or (lambda *_a, **_k: None))
    modes.scan_cycle(interval=600)
    return saved


def test_every_account_failing_is_one_alert(monkeypatch):
    assert _scan(monkeypatch, ok=False).kinds() == ["all-accounts-failed"]


def test_a_collected_account_raises_no_alert(monkeypatch):
    assert _scan(monkeypatch, ok=True).kinds() == []


def test_a_missing_permission_is_on_the_collected_account(monkeypatch):
    graph = Topology("aws")
    graph.mark_denied("wafv2:ListWebACLs", ["waf-global"])
    saved = _scan(monkeypatch, ok=True, graph=graph)
    row = saved.bodies[-1]["accounts"][0]
    assert (row["state"], row["missingActions"]) == ("ok", ["wafv2:ListWebACLs"])
    assert saved.kinds() == []


def test_a_failed_graph_write_is_not_saved(monkeypatch):
    def write(*_a, **_k):
        raise RuntimeError("write refused")

    saved = _scan(monkeypatch, ok=True, write=write)
    assert saved.kinds() == ["scan-not-saved", "all-accounts-failed"]


def test_a_crash_keeps_the_last_status_and_adds_the_alert(monkeypatch):
    saved = _Saved(monkeypatch)
    stored = {"provider": "aws", "updatedAt": 5, "accounts": [{"accountId": "1"}], "alerts": [],
              "pendingLogins": [{"ssoSession": "x"}]}
    monkeypatch.setattr(modes.collector_status, "read_status", lambda _p: dict(stored))
    modes.record_crash()
    assert saved.bodies[-1]["accounts"] == [{"accountId": "1"}]
    assert saved.kinds() == ["scan-crashed"]
    assert saved.bodies[-1]["pendingLogins"] == []


def test_a_crash_ends_the_running_cycle(monkeypatch):
    saved = _Saved(monkeypatch)
    stored = {"provider": "aws", "updatedAt": 5, "alerts": [], "cycle": {"startedAt": 1, "accounts": 1}}
    monkeypatch.setattr(modes.collector_status, "read_status", lambda _p: dict(stored))
    modes.record_crash()
    assert "cycle" not in saved.bodies[-1]


def test_a_cycle_is_running_from_start_to_end(monkeypatch):
    saved = _scan(monkeypatch, ok=True)
    first, last = saved.bodies[0], saved.bodies[-1]
    assert first["cycle"]["accounts"] == 1
    assert first["cycle"]["longRun"] is False
    assert "cycle" not in last


def test_the_first_fill_of_an_empty_graph_is_a_long_run(monkeypatch):
    saved = _scan(monkeypatch, ok=True, empty=True)
    assert saved.bodies[0]["cycle"]["longRun"] is True


def test_a_feed_reset_is_a_long_run(monkeypatch):
    saved = _Saved(monkeypatch)
    monkeypatch.setattr(modes, "load_accounts", lambda _p: ["111111111111"])
    monkeypatch.setattr(modes, "require_sample_files", lambda *_a: None)
    monkeypatch.setattr(modes.AccountRun, "run", lambda *_a: None)
    modes.feed_local(prune=True)
    assert saved.bodies[0]["cycle"]["accounts"] == 1
    assert saved.bodies[0]["cycle"]["longRun"] is True
    modes.feed_local(prune=False)
    assert saved.bodies[2]["cycle"]["longRun"] is False


def test_progress_publishes_the_finished_listed_accounts(monkeypatch):
    from collector.aws.run import RunReport

    published: list[int] = []
    monkeypatch.setattr(modes, "PROGRESS_SECONDS", 0.01)
    monkeypatch.setattr(modes.collector_status, "mark_progress", lambda _p, done: published.append(done))
    report = RunReport("aws", "local", modes.SCAN)
    with modes._progress(["111111111111", "222222222222"], report):
        report.set_account("111111111111", "ok")
        report.set_account("333333333333", "ok")  # an owner outside the list
        deadline = time.monotonic() + 2
        while not published and time.monotonic() < deadline:
            time.sleep(0.01)
    assert published == [1]


@pytest.mark.parametrize("text", ["", "# add one line per account\n", "[]\n"])
def test_a_local_account_list_with_no_ids_uses_the_aws_config(monkeypatch, tmp_path, text):
    path = tmp_path / "accounts.yaml"
    path.write_text(text, encoding="utf-8")
    monkeypatch.setattr(modes, "accounts_file", lambda: path)
    assert modes._accounts(required=False) is None
    with pytest.raises(SystemExit, match="No accounts"):
        modes._accounts(required=True)


def test_a_local_account_list_with_ids_is_used(monkeypatch, tmp_path):
    path = tmp_path / "accounts.yaml"
    path.write_text('- "111111111111"\n', encoding="utf-8")
    monkeypatch.setattr(modes, "accounts_file", lambda: path)
    assert modes._accounts(required=False) == ["111111111111"]
