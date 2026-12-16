"""The shared collector loop: schema before every cycle, short startup waits."""
from __future__ import annotations

import pytest

from collector import scheduler


def test_every_cycle_makes_the_schema_first(monkeypatch):
    calls: list[str] = []
    monkeypatch.setattr(scheduler.memgraph, "bootstrap_schema", lambda: calls.append("schema"))
    job = scheduler._with_schema(lambda: calls.append("cycle"))
    job()
    job()
    assert calls == ["schema", "cycle", "schema", "cycle"]


def test_startup_wait_is_capped(monkeypatch):
    waits: list[float] = []
    tries = iter([RuntimeError("down")] * 8 + [None])

    def bootstrap():
        exc = next(tries)
        if exc:
            raise exc

    monkeypatch.setattr(scheduler.memgraph, "bootstrap_schema", bootstrap)
    monkeypatch.setattr(scheduler.time, "sleep", waits.append)
    scheduler._bootstrap_until_ready(10800)
    assert max(waits) == pytest.approx(scheduler.BOOTSTRAP_MAX_WAIT_SECONDS)
    assert waits[0] == pytest.approx(2.0)
