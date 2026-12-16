"""Storage for IPAM reservations: address blocks held for a planned use.

A reservation is a user setting, like a pool: the label is not in
``NODE_ID_KEYS`` and carries no ``_owningAccount``, so the graph endpoints
never return it and a scan never prunes it. It only lives until the address
space is really used: after every topology write, ``clear_conflicts`` drops
each reservation that any collected range overlaps (inside it, covering it,
or in part), in any account.
"""
from __future__ import annotations

import ipaddress
import logging
import time
from collections.abc import Iterable
from typing import Any

from . import ipam_pools, memgraph
from .settings_ids import check_free, owner_guard
from .schema import ADDRESS_CONTAINER_LABELS, ADDRESS_RANGE_PROPS

logger = logging.getLogger(__name__)

LABEL = "_IpamReservation"
PURPOSES = ("account", "vpc", "vpc-extend", "subnet")

_FIELDS = ("id", "cidr", "purpose", "accountId", "vpcId", "note", "createdAt")

Network = ipaddress.IPv4Network | ipaddress.IPv6Network
# A collected range and whether it holds subnets (a VPC on AWS).
InUse = tuple[Network, bool]


def list_reservations(provider: str) -> list[dict[str, Any]]:
    rows = memgraph.run_read(
        f"MATCH (r:{LABEL}) WHERE r.provider = $provider "
        "RETURN r.id AS id, r.cidr AS cidr, r.purpose AS purpose, r.accountId AS accountId, "
        "r.vpcId AS vpcId, r.note AS note, r.createdAt AS createdAt ORDER BY r.cidr",
        provider=provider,
    )
    return [
        {
            "id": r["id"],
            "cidr": r["cidr"],
            "purpose": r["purpose"],
            "accountId": r.get("accountId") or "",
            "vpcId": r.get("vpcId") or "",
            "note": r.get("note") or "",
            "createdAt": int(r.get("createdAt") or 0),
        }
        for r in rows
    ]


def upsert_reservation(provider: str, res: dict[str, Any]) -> None:
    check_free(LABEL, res["id"], provider)
    memgraph.run_write(
        f"MERGE (r:{LABEL} {{id: $id}}) " + owner_guard("r") +
        "SET r.provider = $provider, r.cidr = $cidr, r.purpose = $purpose, r.accountId = $accountId, "
        "r.vpcId = $vpcId, r.note = $note, r.createdAt = $createdAt",
        provider=provider,
        **{k: res.get(k) if k != "createdAt" else int(res.get(k) or 0) for k in _FIELDS},
    )
    ipam_pools.touch()


def delete_reservation(provider: str, res_id: str) -> bool:
    rows = memgraph.run_read(
        f"MATCH (r:{LABEL} {{id: $id}}) WHERE r.provider = $provider RETURN count(r) AS c",
        id=res_id,
        provider=provider,
    )
    if not rows or rows[0]["c"] == 0:
        return False
    memgraph.run_write(
        f"MATCH (r:{LABEL} {{id: $id}}) WHERE r.provider = $provider DELETE r",
        id=res_id,
        provider=provider,
    )
    ipam_pools.touch()
    return True


def _networks(values: Iterable[Any]) -> list[Network]:
    out: list[Network] = []
    for v in values:
        for text in v if isinstance(v, list) else [v]:
            if not isinstance(text, str) or not text:
                continue
            try:
                out.append(ipaddress.ip_network(text.strip(), strict=False))
            except ValueError:
                continue
    return out


def in_use_networks(provider: str) -> list[InUse]:
    """Every address range the graph holds for ``provider``, every account."""
    out: list[InUse] = []
    for label, props in ADDRESS_RANGE_PROPS.items():
        container = label in ADDRESS_CONTAINER_LABELS
        for prop in props:
            rows = memgraph.run_read(
                f"MATCH (n:{label}) WHERE (n.provider IS NULL OR n.provider = $provider) "
                f"AND n.{prop} IS NOT NULL RETURN n.{prop} AS v",
                provider=provider,
            )
            out.extend((n, container) for n in _networks(r["v"] for r in rows))
    return out


def overlapping(cidr: str, used: Iterable[InUse], purpose: str = "") -> bool:
    """True when a single address of ``cidr`` is in a collected range.

    The one exception: a subnet reservation lying wholly inside a range that
    holds subnets (its VPC) is where it belongs; only subnets, or a range it
    crosses, conflict with it.
    """
    try:
        net = ipaddress.ip_network(cidr, strict=False)
    except ValueError:
        return False
    for n, container in used:
        if net.version != n.version or not net.overlaps(n):
            continue
        if purpose == "subnet" and container and net.subnet_of(n) and net != n:  # type: ignore[arg-type]
            continue
        return True
    return False


def clear_conflicts(provider: str) -> int:
    """Delete every reservation a collected range overlaps. Returns the count."""
    reservations = list_reservations(provider)
    if not reservations:
        return 0
    used = in_use_networks(provider)
    stale = [r["id"] for r in reservations if overlapping(r["cidr"], used, r["purpose"])]
    if not stale:
        return 0
    memgraph.run_write(
        f"MATCH (r:{LABEL}) WHERE r.provider = $provider AND r.id IN $ids DELETE r",
        provider=provider,
        ids=stale,
    )
    ipam_pools.touch()
    logger.info("Cleared %d IPAM reservation(s) now in use", len(stale))
    return len(stale)


def now_ms() -> int:
    return int(time.time() * 1000)
