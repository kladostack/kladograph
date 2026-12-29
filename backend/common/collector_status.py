"""What the last collection cycle could not do, per provider.

The collector writes one ``_CollectorStatus`` node per provider at the end of
every cycle: accounts it could not open (with a login hint), shared backbone
objects whose owner it could not collect, and critical alerts. It is not
topology: the label is not in ``NODE_ID_KEYS`` and has no ``_owningAccount``,
so the graph endpoints never serve it and a scan never prunes it. The body
holds no credentials and no provider error text.

An alert is a ``kind`` and a ``level``, and the permissions it names, if any. The
UI owns the wording. The collector stores the alerts it can see, :func:`live_alerts` adds the ones only
a reader can see (a stalled collector, no scan yet, a long collection running),
and the API adds the database alerts when the read itself fails.

While a cycle runs the body has a ``cycle`` entry (:func:`mark_running`),
with ``done`` raised as accounts finish (:func:`mark_progress`); the
end-of-cycle write replaces the body without it. A read drops a ``cycle`` that
is too old to be real, so a collector that was killed mid-cycle never reads as
running.

The map's requests to the collector (schedule, Collect now) are properties of
the same node, owned by :mod:`common.collector_control`. A read adds them as
``schedule`` and ``requestedAt``. They are never part of the stored body.
"""
from __future__ import annotations

import json
import time
from typing import Any, Sequence

from . import collector_control, memgraph

LABEL = "_CollectorStatus"

CRITICAL = "critical"
WARNING = "warning"
INFO = "info"

# Alert kinds. The frontend's ALERT_TEXT has the note for each.
ALL_ACCOUNTS_FAILED = "all-accounts-failed"
ACCOUNT_LIST_INVALID = "account-list-invalid"
SCAN_NOT_SAVED = "scan-not-saved"
SCAN_CRASHED = "scan-crashed"
COLLECTOR_STALLED = "collector-stalled"
WAITING_FIRST_SCAN = "waiting-first-scan"
LONG_COLLECTION = "long-collection"
# No account list, so one profile picked the only account: a chosen one, or the default.
ONE_ACCOUNT_CHOSEN_PROFILE = "one-account-chosen-profile"
ONE_ACCOUNT_DEFAULT_PROFILE = "one-account-default-profile"
# The role leaves out the calls for dedicated circuits, which are optional. The
# second one says that there is a gateway for them which nobody could read.
DEDICATED_NOT_ALLOWED = "dedicated-connections-not-allowed"
DEDICATED_GATEWAY_UNREAD = "dedicated-gateway-unread"
DATABASE_UNREACHABLE = "database-unreachable"
DATABASE_TIMEOUT = "database-timeout"

# Info alerts known when a cycle starts. Every other one is found during it.
_START_NOTES = frozenset({ONE_ACCOUNT_CHOSEN_PROFILE, ONE_ACCOUNT_DEFAULT_PROFILE})

# A running cycle is marked, so a long one never reads as a stall. With none
# running, the next cycle starts within one interval of the last finish; the
# grace covers the start itself (session setup, the first status write).
STALL_GRACE_MS = 5 * 60 * 1000
# A cycle older than this is from a collector that stopped mid-cycle.
RUNNING_INTERVALS = 3
RUNNING_MIN_MS = 6 * 60 * 60 * 1000


def alert(kind: str, level: str = CRITICAL, actions: Sequence[str] = ()) -> dict[str, Any]:
    """``actions`` are the permissions an alert is about."""
    return {"kind": kind, "level": level, **({"actions": sorted(actions)} if actions else {})}


def write_status(provider: str, body: dict[str, Any]) -> None:
    ts = int(time.time() * 1000)
    memgraph.run_write(
        f"MERGE (s:{LABEL} {{provider: $provider}}) SET s.body = $body, s.updatedAt = $ts",
        provider=provider,
        body=json.dumps(body, sort_keys=True),
        ts=ts,
    )
    bump_version(ts)


def bump_version(ts: int | None = None) -> None:
    """Its own version: a status change must not reload the graph."""
    ts = ts if ts is not None else int(time.time() * 1000)
    memgraph.run_write("MERGE (m:_Meta {id: 'collector'}) SET m.updatedAt = $ts", ts=ts)


def read_status(provider: str) -> dict[str, Any]:
    rows = memgraph.run_read(
        f"MATCH (s:{LABEL} {{provider: $provider}}) RETURN s.body AS body, s.updatedAt AS updatedAt, "
        "s.schedule AS schedule, s.requestedAt AS requestedAt",
        provider=provider,
    )
    empty: dict[str, Any] = {"provider": provider, "accounts": [], "missingOwners": [], "alerts": []}
    if not rows or not rows[0].get("body"):
        status = {**empty, "updatedAt": None}
    else:
        try:
            body = json.loads(rows[0]["body"])
        except (TypeError, ValueError):
            body = {}
        status = {**empty, **body, "provider": provider, "updatedAt": rows[0].get("updatedAt")}
    row = rows[0] if rows else {}
    interval = status.get("intervalSeconds")
    status["schedule"] = {
        "mode": collector_control.effective(row.get("schedule"), interval),
        "intervalSeconds": interval,
    }
    status["requestedAt"] = int(row.get("requestedAt") or 0) or None
    now = int(time.time() * 1000)
    if "cycle" in status and not _running(status, now):
        status.pop("cycle")
    status["alerts"] = [*status.get("alerts", []), *live_alerts(status, now)]
    return status


def mark_running(provider: str, *, accounts: int, long_run: bool, notes: Sequence[str] = ()) -> None:
    """Put the running cycle into the stored status, at the start of a cycle.

    ``notes`` are the info alerts known at the start. They replace the last
    cycle's, so a note shows, or goes away, without waiting for the cycle to end.
    One found during a cycle stays until the end, or it would blink, and lose its
    acknowledgement, on every cycle."""
    body = stored_body(provider)
    body["alerts"] = [a for a in body["alerts"] if a.get("kind") not in _START_NOTES] + [alert(kind, INFO) for kind in notes]
    body["cycle"] = {
        "startedAt": int(time.time() * 1000),
        "accounts": accounts,
        "done": 0,
        "longRun": long_run,
    }
    write_status(provider, body)


def mark_interval(provider: str, interval: int) -> None:
    """Publish the install's interval at start, before any cycle ends."""
    body = stored_body(provider)
    body["intervalSeconds"] = interval
    write_status(provider, body)


def drop_cycle(provider: str) -> None:
    """A cycle stopped early (Collect now restarted it): it is no longer running."""
    body = stored_body(provider)
    if body.pop("cycle", None) is not None:
        write_status(provider, body)


def mark_progress(provider: str, done: int) -> None:
    """Record how many of the running cycle's accounts are finished."""
    body = stored_body(provider)
    cycle = body.get("cycle")
    if not isinstance(cycle, dict):
        return
    cycle["done"] = done
    write_status(provider, body)


def _running(status: dict[str, Any], now_ms: int) -> bool:
    cycle = status.get("cycle")
    if not isinstance(cycle, dict) or cycle.get("startedAt") is None:
        return False
    interval = int(status.get("intervalSeconds") or 0)
    limit = max(RUNNING_INTERVALS * interval * 1000, RUNNING_MIN_MS)
    return now_ms - int(cycle["startedAt"]) <= limit


def stored_body(provider: str) -> dict[str, Any]:
    """The stored body without the fields a read adds, for a partial rewrite."""
    status = read_status(provider)
    live = {a["kind"] for a in live_alerts(status, int(time.time() * 1000))}
    body = {k: v for k, v in status.items() if k not in ("provider", "updatedAt", "schedule", "requestedAt")}
    body["alerts"] = [a for a in body.get("alerts", []) if a.get("kind") not in live]
    return body


def live_alerts(status: dict[str, Any], now_ms: int) -> list[dict[str, Any]]:
    """Alerts the collector cannot store itself: no scan yet, a long collection, a stall."""
    running = _running(status, now_ms)
    if running and status["cycle"].get("longRun"):
        return [alert(LONG_COLLECTION, INFO)]
    finished = status.get("finishedAt")
    if finished is None:
        return [alert(WAITING_FIRST_SCAN, INFO)]
    interval = status.get("intervalSeconds")
    manual = (status.get("schedule") or {}).get("mode") == collector_control.MANUAL
    if not interval or manual or running or status.get("pendingLogins"):
        return []
    if now_ms - int(finished) > int(interval) * 1000 + STALL_GRACE_MS:
        return [alert(COLLECTOR_STALLED)]
    return []


def current_version() -> int:
    rows = memgraph.run_read("MATCH (m:_Meta {id: 'collector'}) RETURN m.updatedAt AS updatedAt")
    if rows and rows[0].get("updatedAt") is not None:
        return int(rows[0]["updatedAt"])
    return 0
