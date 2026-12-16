"""What the map asks of the collector: the schedule, and Collect now.

Kept on the provider's ``_CollectorStatus`` node as two properties beside the
body the collector writes: ``schedule`` (``auto``, ``manual``, or unset for the
install default) and ``requestedAt`` (ms of the last Collect now). The API
writes them under ``/settings/``. The collector reads them between cycles, and
between accounts while a cycle runs. Each write bumps the collector version,
so the map hears it on the stream like any status change.
"""
from __future__ import annotations

import time
from dataclasses import dataclass

from . import collector_status, memgraph

AUTO = "auto"
MANUAL = "manual"
SCHEDULES = (AUTO, MANUAL)


@dataclass(frozen=True)
class Control:
    schedule: str | None = None
    requested_at: int = 0


def effective(schedule: str | None, interval: int | None) -> str:
    """The schedule in force. An interval of 0 is manual whatever is stored."""
    if interval == 0:
        return MANUAL
    return schedule if schedule in SCHEDULES else AUTO


def read(provider: str) -> Control:
    rows = memgraph.run_read(
        f"MATCH (s:{collector_status.LABEL} {{provider: $provider}}) "
        "RETURN s.schedule AS schedule, s.requestedAt AS requestedAt",
        provider=provider,
    )
    if not rows:
        return Control()
    row = rows[0]
    schedule = row.get("schedule")
    return Control(
        schedule=schedule if schedule in SCHEDULES else None,
        requested_at=int(row.get("requestedAt") or 0),
    )


def set_schedule(provider: str, schedule: str) -> None:
    if schedule not in SCHEDULES:
        raise ValueError(f"Unknown schedule {schedule!r}")
    memgraph.run_write(
        f"MERGE (s:{collector_status.LABEL} {{provider: $provider}}) SET s.schedule = $schedule",
        provider=provider,
        schedule=schedule,
    )
    collector_status.bump_version()


def request_run(provider: str) -> int:
    """Ask for a collection now. A running cycle starts over at its next account."""
    ts = int(time.time() * 1000)
    memgraph.run_write(
        f"MERGE (s:{collector_status.LABEL} {{provider: $provider}}) SET s.requestedAt = $ts",
        provider=provider,
        ts=ts,
    )
    collector_status.bump_version()
    return ts
