"""Query parameters shared by every router."""
from __future__ import annotations

from typing import Annotated

from fastapi import Depends, HTTPException

from common.config import get_settings
from common.schema import PROVIDERS
from common.settings_ids import IdTaken


def _provider(provider: str = "aws") -> str:
    # Only known providers: a read such as /filters seeds a default per
    # provider, so a free value would let any viewer add rows.
    if provider not in PROVIDERS:
        raise HTTPException(status_code=422, detail=f"Unknown provider '{provider}'")
    return provider


Provider = Annotated[str, Depends(_provider)]


def require_settings_writes() -> None:
    # The whole /settings/ prefix, the access probe included: the map reads
    # its 403 as read only, the same answer an auth proxy gives.
    if not get_settings().allow_settings_writes:
        raise HTTPException(status_code=403, detail="Settings are read only on this install")


def id_taken(exc: IdTaken) -> HTTPException:
    return HTTPException(status_code=409, detail=f"Id '{exc}' belongs to another provider")
