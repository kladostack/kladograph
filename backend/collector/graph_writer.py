"""Persist a collected :class:`Topology` into Memgraph.

Each run is stamped with a unique ``_lastRun`` marker and the ``_owningAccount``
that is responsible for a node/edge. A run scans a single account, so pruning is
scoped to that account: only nodes/edges owned by the scanned account and not
touched by the current run are removed. This lets an operator collect accounts
one at a time (owner first, then each sharing account) without a later run wiping
data another account is responsible for. Shared containers (Region/AZ) are never
account-pruned since several accounts contribute to them.
"""
from __future__ import annotations

import logging
import time
import uuid
from collections import defaultdict

from common import ipam_reservations, memgraph
from common.schema import NODE_ID_KEYS
from common.topology import Topology

logger = logging.getLogger(__name__)

# Shared containers written by every account in a region; excluded from
# account-scoped pruning so one account's run never deletes another's.
_SHARED_LABELS = ("Region", "AvailabilityZone")


def write(topo: Topology, account_id: str, *, prune: bool = True) -> None:
    """Upsert ``topo`` for ``account_id``.

    ``prune`` removes this account's rows that this run did not write. A live
    scan and ``--feed-local --reset`` leave it on. ``--feed-local --update``
    turns it off, so rows already in the database stay.
    """
    run_id = uuid.uuid4().hex
    logger.info("Writing topology to Memgraph (run %s, account %s)", run_id, account_id)

    _write_nodes(topo, run_id, account_id)
    _write_edges(topo, run_id, account_id)
    if prune and topo.incomplete:
        logger.warning(
            "Collection of account %s was incomplete (%s): keeping its existing rows this cycle",
            account_id,
            ", ".join(topo.incomplete),
        )
        prune = False
    if prune:
        _prune(run_id, account_id, topo.provider)
    else:
        logger.info("Leaving existing rows in place (account %s)", account_id)
    # A reservation is only valid while no collected range touches it.
    ipam_reservations.clear_conflicts(topo.provider)
    _write_meta(run_id)

    logger.info("Topology write complete (run %s)", run_id)


def graph_is_empty(provider: str) -> bool:
    """No topology row for ``provider`` yet: the first fill of the map."""
    rows = memgraph.run_read(
        "MATCH (n) WHERE n.provider = $provider AND n._owningAccount IS NOT NULL RETURN 1 AS hit LIMIT 1",
        provider=provider,
    )
    return not rows


def _write_nodes(topo: Topology, run_id: str, account_id: str) -> None:
    by_label: dict[str, list[dict]] = defaultdict(list)
    for node in topo.nodes:
        by_label[node.label].append(
            {
                "id": node.id,
                "props": node.properties,
                "owner": node.owning_account or account_id,
            }
        )

    for label, rows in by_label.items():
        id_key = NODE_ID_KEYS[label]
        query = (
            f"UNWIND $rows AS row "
            f"MERGE (n:{label} {{{id_key}: row.id}}) "
            f"SET n += row.props, n._lastRun = $run_id, n._owningAccount = row.owner, "
            f"n.provider = $provider"
        )
        memgraph.run_write(query, rows=rows, run_id=run_id, provider=topo.provider)
        logger.debug("Upserted %d %s nodes", len(rows), label)


def _write_edges(topo: Topology, run_id: str, account_id: str) -> None:
    # Group by (rel_type, from_label, to_label) so each group is one MERGE shape.
    grouped: dict[tuple[str, str, str], list[dict]] = defaultdict(list)
    for edge in topo.edges:
        grouped[(edge.type, edge.from_label, edge.to_label)].append(
            {
                "from_id": edge.from_id,
                "to_id": edge.to_id,
                "props": edge.properties,
                "owner": edge.owning_account or account_id,
            }
        )

    for (rel_type, from_label, to_label), rows in grouped.items():
        from_key = NODE_ID_KEYS[from_label]
        to_key = NODE_ID_KEYS[to_label]
        query = (
            f"UNWIND $rows AS row "
            f"MATCH (a:{from_label} {{{from_key}: row.from_id}}) "
            f"MATCH (b:{to_label} {{{to_key}: row.to_id}}) "
            f"MERGE (a)-[r:{rel_type}]->(b) "
            f"SET r += row.props, r._lastRun = $run_id, r._owningAccount = row.owner, "
            f"r.provider = $provider"
        )
        memgraph.run_write(query, rows=rows, run_id=run_id, provider=topo.provider)
        logger.debug("Upserted %d %s edges", len(rows), rel_type)


def _prune(run_id: str, account_id: str, provider: str) -> None:
    # Only remove this account's own stale elements for this provider. A row
    # written before `provider` existed has no value; this scan still owns it.
    # Edges are pruned first so a deleted node is not left with dangling references.
    memgraph.run_write(
        "MATCH ()-[r]->() WHERE r._owningAccount = $account AND "
        "(r.provider IS NULL OR r.provider = $provider) AND "
        "(r._lastRun IS NULL OR r._lastRun <> $run_id) DELETE r",
        run_id=run_id,
        account=account_id,
        provider=provider,
    )
    shared = " OR ".join(f"n:{label}" for label in _SHARED_LABELS)
    memgraph.run_write(
        f"MATCH (n) WHERE NOT n:_Meta AND NOT ({shared}) AND n._owningAccount = $account "
        "AND (n.provider IS NULL OR n.provider = $provider) "
        "AND (n._lastRun IS NULL OR n._lastRun <> $run_id) DETACH DELETE n",
        run_id=run_id,
        account=account_id,
        provider=provider,
    )


def _write_meta(run_id: str) -> None:
    """Record when the topology last changed so the API can stream updates."""
    memgraph.run_write(
        "MERGE (m:_Meta {id: 'topology'}) SET m.lastRun = $run_id, m.updatedAt = $ts",
        run_id=run_id,
        ts=int(time.time() * 1000),
    )
