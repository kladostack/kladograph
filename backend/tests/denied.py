"""A sample session whose chosen calls fail, for the missing-permission tests."""
from __future__ import annotations

from typing import Any

from botocore.exceptions import ClientError


def client_error(operation: str, code: str = "UnauthorizedOperation") -> ClientError:
    return ClientError({"Error": {"Code": code, "Message": "secret detail"}}, operation)


class _Client:
    def __init__(self, inner: Any, failing: dict[str, Exception]) -> None:
        self._inner = inner
        self._failing = failing

    def __getattr__(self, name: str) -> Any:
        if name in self._failing:
            error = self._failing[name]

            def fail(**_kwargs: Any) -> None:
                raise error

            return fail
        return getattr(self._inner, name)


class FailingSession:
    """``session`` with some client methods raising, in one region or in all."""

    def __init__(self, session: Any, failing: dict[str, Exception], region: str | None = None) -> None:
        self._session = session
        self._failing = failing
        self._region = region
        self.account_id = session.account_id
        self.account_name = session.account_name

    def client(self, service: str, region: str) -> Any:
        inner = self._session.client(service, region)
        if self._region is not None and region != self._region:
            return inner
        return _Client(inner, self._failing)
