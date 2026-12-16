"""Run one collection cycle once, or as the service: on an interval, or on
Collect now from the map.

The cycle itself (which accounts, what it reads) belongs to the provider; this
module opens and closes the database, keeps time, and reads the map's requests
(``common.collector_control``). An interval of 0, or the map's Manual switch,
means a cycle runs only on Collect now. Collect now during a cycle makes the
cycle stop before its next account (``should_stop``), and a new one starts.
"""
from __future__ import annotations

import logging
import time
from typing import Any, Callable

from common import collector_control, collector_status, memgraph
from common.config import get_settings

logger = logging.getLogger(__name__)

Cycle = Callable[..., Any]
StopCheck = Callable[[], bool]

BOOTSTRAP_MAX_WAIT_SECONDS = 60
# How often the idle loop, and a running cycle, read the map's requests.
CONTROL_POLL_SECONDS = 5.0


def run_once(cycle: Cycle, *, uses_db: bool = True) -> None:
    try:
        if uses_db:
            memgraph.bootstrap_schema()
        cycle()
    finally:
        if uses_db:
            memgraph.close_driver()


def _guarded(cycle: Cycle, on_error: Callable[[], None] | None = None) -> Cycle:
    def run(*args: Any) -> None:
        try:
            cycle(*args)
        except SystemExit:
            raise
        except Exception:  # noqa: BLE001 - a failed cycle is retried on the next tick
            logger.exception("Collection cycle failed; retrying on the next interval")
            if on_error is not None:
                on_error()

    return run


def _with_schema(cycle: Cycle) -> Cycle:
    """Make the constraints before every cycle. A database that came back
    empty, such as a bundled Memgraph without a volume, gets them again."""

    def run(*args: Any) -> Any:
        memgraph.bootstrap_schema()
        return cycle(*args)

    return run


def _control(provider: str) -> collector_control.Control | None:
    try:
        return collector_control.read(provider)
    except Exception as exc:  # noqa: BLE001 - keep the last answer; the database may be back soon
        logger.warning("Cannot read the collection schedule (%s)", type(exc).__name__)
        return None


def _never_finished(provider: str) -> bool:
    try:
        return collector_status.read_status(provider).get("finishedAt") is None
    except Exception:  # noqa: BLE001 - unknown: collect, the map may be empty
        return True


def _stop_check(provider: str, baseline: int, clock: Callable[[], float]) -> StopCheck:
    """True once Collect now is newer than ``baseline``. Reads at most every poll."""
    last_read = clock()
    stopped = False

    def check() -> bool:
        nonlocal last_read, stopped
        if stopped or clock() - last_read < CONTROL_POLL_SECONDS:
            return stopped
        last_read = clock()
        control = _control(provider)
        stopped = control is not None and control.requested_at > baseline
        return stopped

    return check


class Loop:
    """When the next cycle runs. Split out of :func:`run_forever` for tests."""

    def __init__(self, provider: str, interval: int, clock: Callable[[], float] = time.monotonic) -> None:
        self.provider = provider
        self.interval = interval
        self.clock = clock
        self.last_start: float | None = None
        self.started = False
        # A request served before this process started is not a new one.
        control = _control(provider)
        self.seen = control.requested_at if control else 0
        self.control = control or collector_control.Control()

    def due(self) -> bool:
        control = _control(self.provider)
        if control is not None:
            self.control = control
        if self.control.requested_at > self.seen:
            return True
        mode = collector_control.effective(self.control.schedule, self.interval)
        if not self.started:
            # At start: collect when automatic, or when the map was never filled.
            return mode == collector_control.AUTO or _never_finished(self.provider)
        if mode != collector_control.AUTO:
            return False
        return self.last_start is None or self.clock() - self.last_start >= self.interval

    def begin(self) -> StopCheck:
        """A cycle starts now: requests up to here are served by it."""
        self.started = True
        self.seen = max(self.seen, self.control.requested_at)
        self.last_start = self.clock()
        return _stop_check(self.provider, self.seen, self.clock)

    def idle(self) -> None:
        self.started = True


def run_forever(
    cycle: Cycle,
    *,
    provider: str,
    on_error: Callable[[], None] | None = None,
    sleep: Callable[[float], None] = time.sleep,
) -> None:
    """``cycle(should_stop)`` is the provider's scan. ``on_error`` records a
    failed cycle (best effort)."""
    interval = get_settings().scan_interval_seconds
    job = _guarded(_with_schema(cycle), on_error)
    try:
        _bootstrap_until_ready(interval)
        try:
            collector_status.mark_interval(provider, interval)
        except Exception:  # noqa: BLE001 - the end of the first cycle writes it too
            logger.exception("Could not publish the collection interval")
        if interval:
            logger.info("Collecting every %d seconds, or on Collect now", interval)
        else:
            logger.info("Manual collection: waiting for Collect now")
        loop = Loop(provider, interval)
        while True:
            if loop.due():
                job(loop.begin())
                continue
            loop.idle()
            sleep(CONTROL_POLL_SECONDS)
    except KeyboardInterrupt:
        logger.info("Scheduler stopped")
    finally:
        memgraph.close_driver()


def _bootstrap_until_ready(interval: int) -> None:
    """Wait for the database: in a container it may start after the collector."""
    delay = 2.0
    while True:
        try:
            memgraph.bootstrap_schema()
            return
        except Exception as exc:  # noqa: BLE001 - keep waiting, the service stays up
            logger.warning("Database not ready (%s); retrying in %.0f s", type(exc).__name__, delay)
            time.sleep(delay)
            # Short waits: the first cycle should start soon after the database.
            delay = min(delay * 2, BOOTSTRAP_MAX_WAIT_SECONDS, max(interval, 2) if interval else BOOTSTRAP_MAX_WAIT_SECONDS)
