"""Settings records (filters, pools, reservations) belong to one provider.

Their ids are unique across providers, so a write under one provider must
never take over a record of another. ``check_free`` refuses it up front, and
``owner_guard`` keeps the write itself from changing the record if two
requests race.
"""
from __future__ import annotations

from . import memgraph


class IdTaken(Exception):
    """The id is already used by a record of another provider."""


def check_free(label: str, record_id: str, provider: str) -> None:
    rows = memgraph.run_read(
        f"MATCH (o:{label} {{id: $id}}) WHERE o.provider IS NOT NULL AND o.provider <> $provider "
        "RETURN count(o) AS taken",
        id=record_id,
        provider=provider,
    )
    if rows and rows[0]["taken"]:
        raise IdTaken(record_id)


def owner_guard(alias: str) -> str:
    """Cypher between ``MERGE`` and ``SET``: go on only for this provider's record."""
    return f"WITH {alias} WHERE {alias}.provider IS NULL OR {alias}.provider = $provider "
