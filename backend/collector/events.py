"""Placeholder for near-real-time, event-driven collection.

Phase 1 relies on interval polling (see :mod:`collector.scheduler`). This module
is the designed extension point for a later phase: subscribe to an SQS queue fed
by EventBridge rules on EC2/VPC/TGW/VPN API calls (via CloudTrail), and on each
event run a targeted re-scan instead of a full sweep.

Intentionally not wired up yet.
"""
from __future__ import annotations

import logging

logger = logging.getLogger(__name__)


def run_consumer() -> None:  # pragma: no cover - not implemented in phase 1
    raise NotImplementedError(
        "Event-driven collection is a future phase; use the interval scheduler for now."
    )
