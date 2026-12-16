"""Storage for user-defined IP address pools (IPAM root ranges).

A pool is a named CIDR block the IPAM view sorts network ranges into, so it
can show what is used and what is free. Pools are user settings, not
topology: the label is not in ``NODE_ID_KEYS``, so the graph endpoints never
return them, and they carry no ``_owningAccount``, so a scan never prunes them.
"""
from __future__ import annotations

import time
from typing import Any

from . import memgraph
from .settings_ids import check_free, owner_guard

LABEL = "_IpamPool"


def list_pools(provider: str) -> list[dict[str, Any]]:
    rows = memgraph.run_read(
        f"MATCH (p:{LABEL}) WHERE p.provider = $provider "
        "RETURN p.id AS id, p.name AS name, p.cidr AS cidr, p.description AS description "
        "ORDER BY p.cidr",
        provider=provider,
    )
    return [
        {"id": r["id"], "name": r["name"], "cidr": r["cidr"], "description": r.get("description") or ""}
        for r in rows
    ]


def upsert_pool(provider: str, pool: dict[str, Any]) -> None:
    check_free(LABEL, pool["id"], provider)
    memgraph.run_write(
        f"MERGE (p:{LABEL} {{id: $id}}) " + owner_guard("p") +
        "SET p.provider = $provider, p.name = $name, p.cidr = $cidr, p.description = $description",
        id=pool["id"],
        provider=provider,
        name=pool["name"],
        cidr=pool["cidr"],
        description=pool.get("description") or "",
    )
    touch()


def delete_pool(provider: str, pool_id: str) -> bool:
    rows = memgraph.run_read(
        f"MATCH (p:{LABEL} {{id: $id}}) WHERE p.provider = $provider RETURN count(p) AS c",
        id=pool_id,
        provider=provider,
    )
    if not rows or rows[0]["c"] == 0:
        return False
    memgraph.run_write(
        f"MATCH (p:{LABEL} {{id: $id}}) WHERE p.provider = $provider DELETE p",
        id=pool_id,
        provider=provider,
    )
    touch()
    return True


def current_version() -> int:
    rows = memgraph.run_read("MATCH (m:_Meta {id: 'ipam'}) RETURN m.updatedAt AS updatedAt")
    if rows and rows[0].get("updatedAt") is not None:
        return int(rows[0]["updatedAt"])
    return 0


def touch() -> None:
    # Its own version: a pool or reservation edit must not reload the graph.
    memgraph.run_write(
        "MERGE (m:_Meta {id: 'ipam'}) SET m.updatedAt = $ts",
        ts=int(time.time() * 1000),
    )
