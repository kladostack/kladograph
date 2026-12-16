"""What the last collection cycle could not do, and the map's requests to it.

``GET /collector/status`` is public. The schedule switch and Collect now are
writes, so they live under ``/settings/collector/``.

The map shows a warning while this lists an account that could not be opened,
a shared backbone object whose owner was not collected, or an alert. When the
database itself cannot be read, the answer is still a status: one database
alert and nothing else. No driver error text is served.
"""
from __future__ import annotations

import logging
from typing import Any

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from neo4j.exceptions import AuthError, DriverError, Neo4jError, ServiceUnavailable, SessionExpired

from api.params import Provider, require_settings_writes
from common import collector_control, collector_status

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/collector", tags=["collector"])
settings_router = APIRouter(
    prefix="/settings/collector", tags=["settings"], dependencies=[Depends(require_settings_writes)]
)


class ScheduleIn(BaseModel):
    mode: Literal["auto", "manual"]


class ScheduleOut(BaseModel):
    mode: str
    intervalSeconds: int | None


class RunOut(BaseModel):
    requestedAt: int


def database_alert(exc: Exception) -> str:
    """The alert kind for a failed database read."""
    if isinstance(exc, (ServiceUnavailable, SessionExpired, AuthError, OSError)):
        return collector_status.DATABASE_UNREACHABLE
    text = f"{getattr(exc, 'code', '') or ''} {exc}".lower()
    if "timeout" in text or "timed out" in text:
        return collector_status.DATABASE_TIMEOUT
    return collector_status.DATABASE_UNREACHABLE


@router.get("/status")
def get_status(provider: Provider = "aws") -> dict[str, Any]:
    try:
        return collector_status.read_status(provider)
    except (DriverError, Neo4jError, OSError) as exc:
        logger.warning("Cannot read the collector status: %s", type(exc).__name__)
        return {
            "provider": provider,
            "updatedAt": None,
            "accounts": [],
            "missingOwners": [],
            "alerts": [collector_status.alert(database_alert(exc))],
        }


@settings_router.put("/schedule")
def put_schedule(body: ScheduleIn, provider: Provider = "aws") -> ScheduleOut:
    interval = collector_status.read_status(provider).get("intervalSeconds")
    if body.mode == collector_control.AUTO and interval == 0:
        raise HTTPException(status_code=422, detail="No collection interval is set on this install")
    collector_control.set_schedule(provider, body.mode)
    return ScheduleOut(mode=collector_control.effective(body.mode, interval), intervalSeconds=interval)


@settings_router.post("/run")
def run_now(provider: Provider = "aws") -> RunOut:
    return RunOut(requestedAt=collector_control.request_run(provider))
