"""Thin wrapper around the neo4j Bolt driver for Memgraph access."""
from __future__ import annotations

import logging
from contextlib import contextmanager
from typing import Any, Iterator

from neo4j import Driver, GraphDatabase, Query, RoutingControl

from .config import get_settings
from .schema import NODE_ID_KEYS

logger = logging.getLogger(__name__)

_driver: Driver | None = None


def get_driver() -> Driver:
    """Return a process-wide Bolt driver (lazily created)."""
    global _driver
    if _driver is None:
        settings = get_settings()
        logger.info("Connecting to Memgraph at %s", settings.memgraph_uri)
        _driver = GraphDatabase.driver(
            settings.memgraph_uri, auth=settings.memgraph_auth
        )
    return _driver


def close_driver() -> None:
    """Close the process-wide Bolt driver and its connection pool.

    ``with session()`` returns one borrowed connection to the pool. It does
    not shut the pool down. Call this when the process is finished with
    Memgraph (collector exit, API shutdown), not after each query.
    """
    global _driver
    if _driver is not None:
        _driver.close()
        _driver = None


@contextmanager
def session() -> Iterator[Any]:
    driver = get_driver()
    with driver.session() as sess:
        yield sess


def _bounded(query: str) -> Query:
    """Attach the configured timeout. ``0`` leaves the server's own limit."""
    timeout = get_settings().memgraph_query_timeout_seconds
    if timeout <= 0:
        return Query(query)
    return Query(query, timeout=timeout)


def run_write(query: str, **params: Any) -> None:
    """Run one data write in a managed transaction.

    ``execute_query`` consumes the result, so a rejected write raises here
    instead of being dropped when the session closes. Counters are not
    checked: a ``MERGE`` that only updates an existing node is still success.
    Schema changes (constraints) cannot use this path on Memgraph. Use
    :func:`run_autocommit` for those.
    """
    get_driver().execute_query(
        _bounded(query),
        parameters_=params or None,
        routing_=RoutingControl.WRITE,
    )


def run_read(query: str, **params: Any) -> list[dict[str, Any]]:
    records, _, _ = get_driver().execute_query(
        _bounded(query),
        parameters_=params or None,
        routing_=RoutingControl.READ,
    )
    return [record.data() for record in records]


def run_autocommit(query: str, **params: Any) -> None:
    """Run one auto-commit query and consume its result.

    Memgraph refuses constraint changes inside the managed transaction that
    ``execute_query`` opens. ``consume()`` is what makes a failure raise;
    closing the session does not.
    """
    with session() as sess:
        sess.run(_bounded(query), **params).consume()


# Constraints this module creates outside NODE_ID_KEYS (user settings).
_EXTRA_CONSTRAINT_LABELS = frozenset({"_FilterCategory", "_IpamPool", "_IpamReservation"})


def _unique_constraints() -> list[tuple[str, str]]:
    """(label, property) of every single-property unique constraint."""
    with session() as sess:
        rows = [r.data() for r in sess.run(_bounded("SHOW CONSTRAINT INFO"))]
    return [
        (row["label"], row["properties"][0])
        for row in rows
        if row.get("constraint type") == "unique" and len(row.get("properties") or []) == 1
    ]


def _drop_unregistered_constraints() -> None:
    """Drop unique constraints left behind by a label the schema no longer has."""
    try:
        existing = _unique_constraints()
    except Exception as exc:  # noqa: BLE001 - listing is best-effort
        logger.debug("Could not list constraints: %s", exc)
        return
    for label, prop in existing:
        if label in NODE_ID_KEYS or label in _EXTRA_CONSTRAINT_LABELS:
            continue
        try:
            run_autocommit(f"DROP CONSTRAINT ON (n:{label}) ASSERT n.{prop} IS UNIQUE")
            logger.info("Dropped constraint for removed label %s.%s", label, prop)
        except Exception as exc:  # noqa: BLE001 - constraint may already be gone
            logger.debug("Constraint %s.%s not dropped: %s", label, prop, exc)


def bootstrap_schema() -> None:
    """Create a uniqueness constraint and an index for every node id property.

    The constraint makes the ``MERGE`` upserts in the writer idempotent. It does
    not create an index in Memgraph, so without one every upsert and every lookup
    by id reads all nodes of the label. This is safe to run repeatedly.
    """
    # These id properties used to be unique. A shared resource keeps the same
    # provider id in every account, so the unique key is now `nodeId`
    # ("<account>::<provider id>"). The names below are the AWS properties.
    stale = (
        ("TransitGateway", "tgwId"),
        ("Vpc", "vpcId"),
        ("Subnet", "subnetId"),
        ("NatGateway", "natId"),
    )
    for label, old_key in stale:
        try:
            run_autocommit(f"DROP CONSTRAINT ON (n:{label}) ASSERT n.{old_key} IS UNIQUE")
        except Exception as exc:  # noqa: BLE001 - constraint may not exist
            logger.debug("No stale %s.%s constraint to drop: %s", label, old_key, exc)

    _drop_unregistered_constraints()

    for label, id_key in NODE_ID_KEYS.items():
        query = (
            f"CREATE CONSTRAINT ON (n:{label}) "
            f"ASSERT n.{id_key} IS UNIQUE"
        )
        try:
            run_autocommit(query)
        except Exception as exc:  # noqa: BLE001 - constraint may already exist
            logger.debug("Constraint for %s.%s not created: %s", label, id_key, exc)
        try:
            run_autocommit(f"CREATE INDEX ON :{label}({id_key})")
        except Exception as exc:  # noqa: BLE001 - index may already exist
            logger.debug("Index for %s.%s not created: %s", label, id_key, exc)
    # User settings, not topology, so not in NODE_ID_KEYS.
    for label in sorted(_EXTRA_CONSTRAINT_LABELS):
        try:
            run_autocommit(f"CREATE CONSTRAINT ON (n:{label}) ASSERT n.id IS UNIQUE")
        except Exception as exc:  # noqa: BLE001 - constraint may already exist
            logger.debug("Constraint for %s.id not created: %s", label, exc)
    # Category names; the API backfills the key and makes this one too.
    try:
        run_autocommit("CREATE CONSTRAINT ON (n:_FilterCategory) ASSERT n.nameKey IS UNIQUE")
    except Exception as exc:  # noqa: BLE001 - constraint may already exist
        logger.debug("Constraint for _FilterCategory.nameKey not created: %s", exc)
    logger.info("Schema bootstrap complete (%d constraints)", len(NODE_ID_KEYS))
