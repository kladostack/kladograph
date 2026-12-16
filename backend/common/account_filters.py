"""Storage for user-defined account filters.

A filter category (for example "Environment") holds named values (for example
"prod"), and each value holds a set of account ids. Categories are user
settings, not topology: the label is not in ``NODE_ID_KEYS``, so the graph
endpoints never return them, and they carry no ``_owningAccount``, so a scan
never prunes them. Account ids are a plain list, so a filter outlives an
account that is not scanned yet or was pruned.
"""
from __future__ import annotations

import logging
import threading
import time
from typing import Any

from . import memgraph
from .settings_ids import check_free, owner_guard

LABEL = "_FilterCategory"

# Every provider has an Environment category. It is created once with these
# tags; after that its tags are the user's to change. It cannot be deleted
# or renamed.
DEFAULT_NAME = "Environment"
DEFAULT_TAGS = (("development", "green"), ("staging", "amber"), ("production", "red"))

logger = logging.getLogger(__name__)

# Providers whose default category this process has already made sure of.
_defaults_checked: set[str] = set()
# Category writes check the names, then write. One at a time, so two saves
# of the same new name cannot both pass the check.
write_lock = threading.Lock()


def name_key(name: str) -> str:
    """What makes two names the same: case and spacing do not count."""
    return " ".join(name.split()).casefold()


def _stored_key(provider: str, name: str) -> str:
    # Unique in the database, so a second API process cannot add a copy either.
    return f"{provider}|{name_key(name)}"


class DuplicateName(Exception):
    """The database refused a category name that is already taken."""


# The first page load sends several reads of /filters at once, each on its
# own worker thread. Without this lock every one of them saw no default and
# seeded one.
_defaults_lock = threading.Lock()
# Holds True once this process has repaired old copies and made the constraints.
_schema_ready: list[bool] = []


def list_categories(provider: str) -> list[dict[str, Any]]:
    rows = memgraph.run_read(
        f"MATCH (c:{LABEL}) WHERE c.provider = $provider "
        "RETURN c.id AS id, c.name AS name, c.values AS values, coalesce(c.isDefault, false) AS isDefault, "
        "c.knownAccountIds AS knownAccountIds "
        "ORDER BY isDefault DESC, toLower(c.name)",
        provider=provider,
    )
    return [
        {
            "id": r["id"],
            "name": r["name"],
            "values": r["values"] or [],
            "isDefault": bool(r["isDefault"]),
            # None: no baseline yet, so no account counts as new.
            "knownAccountIds": r.get("knownAccountIds"),
        }
        for r in rows
    ]


def ensure_default(provider: str) -> None:
    """Make sure the provider has its default Environment category.

    An existing category of that name becomes the default as it is, tags
    untouched; otherwise one is created with the default tags. Runs its
    queries once per provider per process.
    """
    if provider in _defaults_checked:
        return
    with _defaults_lock:
        if provider in _defaults_checked:
            return
        _ensure_schema()
        _seed_default(provider)
        _defaults_checked.add(provider)


def ensure_schema() -> None:
    """Repair old copies and make the constraints, once per process."""
    if _schema_ready:
        return
    with _defaults_lock:
        _ensure_schema()


def _ensure_schema() -> None:
    if _schema_ready:
        return
    _repair_duplicates()
    _backfill_name_keys()
    _ensure_constraints()
    _schema_ready.append(True)


def _repair_duplicates() -> None:
    # Older versions could seed the default twice before the collector made
    # the unique constraint, and the constraint then could not be made. The
    # copies hold the same id, and every upsert set them alike, so one stays.
    memgraph.run_write(
        f"MATCH (c:{LABEL}) WITH c.id AS id, collect(c) AS cs WHERE size(cs) > 1 "
        "UNWIND cs[1..] AS extra DETACH DELETE extra"
    )


def _backfill_name_keys() -> None:
    # Categories written before the name key get one. A name already taken
    # by another category is given a number, so the constraint can be made
    # and nothing is lost.
    rows = memgraph.run_read(
        f"MATCH (c:{LABEL}) RETURN c.id AS id, c.provider AS provider, c.name AS name, "
        "c.nameKey AS nameKey, coalesce(c.isDefault, false) AS isDefault "
        "ORDER BY isDefault DESC, c.id"
    )
    taken: set[str] = set()
    for r in rows:
        provider, name = r["provider"] or "aws", r["name"] or r["id"]
        new_name, n = name, 1
        while _stored_key(provider, new_name) in taken:
            n += 1
            new_name = f"{name} {n}"
        key = _stored_key(provider, new_name)
        taken.add(key)
        if key != r["nameKey"] or new_name != name:
            memgraph.run_write(
                f"MATCH (c:{LABEL} {{id: $id}}) SET c.name = $name, c.nameKey = $key",
                id=r["id"],
                name=new_name,
                key=key,
            )


def _ensure_constraints() -> None:
    # The collector makes the id one too, but the API may answer before the
    # first cycle. With them, a second API process seeding or saving at once
    # fails its write instead of adding a copy.
    for prop in ("id", "nameKey"):
        try:
            memgraph.run_autocommit(f"CREATE CONSTRAINT ON (n:{LABEL}) ASSERT n.{prop} IS UNIQUE")
        except Exception as exc:  # noqa: BLE001 - it may already exist
            logger.debug("Constraint for %s.%s not created: %s", LABEL, prop, exc)


def _seed_default(provider: str) -> None:
    rows = memgraph.run_read(
        f"MATCH (c:{LABEL}) WHERE c.provider = $provider "
        "RETURN c.id AS id, c.name AS name, coalesce(c.isDefault, false) AS isDefault",
        provider=provider,
    )
    if not any(r["isDefault"] for r in rows):
        same = next((r for r in rows if name_key(r["name"] or "") == name_key(DEFAULT_NAME)), None)
        if same:
            memgraph.run_write(f"MATCH (c:{LABEL} {{id: $id}}) SET c.isDefault = true", id=same["id"])
        else:
            memgraph.run_write(
                f"MERGE (c:{LABEL} {{id: $id}}) "
                "SET c.provider = $provider, c.name = $name, c.nameKey = $key, c.values = $values, "
                "c.isDefault = true",
                id=f"default-environment-{provider}",
                provider=provider,
                name=DEFAULT_NAME,
                key=_stored_key(provider, DEFAULT_NAME),
                values=[
                    {"id": f"default-{name}", "name": name, "color": color, "accountIds": []}
                    for name, color in DEFAULT_TAGS
                ],
            )
        _touch()


def upsert_category(provider: str, category: dict[str, Any]) -> None:
    """Create or replace one category as a whole.

    ``knownAccountIds`` is the baseline: the accounts that were on the map
    when the category went into use or were acknowledged later. An account
    outside it with no tag in the category is a new account to remind about.
    """
    check_free(LABEL, category["id"], provider)
    try:
        memgraph.run_write(
            f"MERGE (c:{LABEL} {{id: $id}}) " + owner_guard("c") +
            "SET c.provider = $provider, c.name = $name, c.nameKey = $key, c.values = $values, "
            "c.knownAccountIds = $known",
            id=category["id"],
            provider=provider,
            name=category["name"],
            key=_stored_key(provider, category["name"]),
            values=category["values"],
            known=category.get("knownAccountIds"),
        )
    except Exception as exc:
        if "constraint" in str(exc).lower():
            raise DuplicateName(category["name"]) from exc
        raise
    _touch()


def delete_category(provider: str, category_id: str) -> bool:
    rows = memgraph.run_read(
        f"MATCH (c:{LABEL} {{id: $id}}) WHERE c.provider = $provider RETURN count(c) AS c",
        id=category_id,
        provider=provider,
    )
    if not rows or rows[0]["c"] == 0:
        return False
    memgraph.run_write(
        f"MATCH (c:{LABEL} {{id: $id}}) WHERE c.provider = $provider DELETE c",
        id=category_id,
        provider=provider,
    )
    _touch()
    return True


def current_version() -> int:
    rows = memgraph.run_read("MATCH (m:_Meta {id: 'filters'}) RETURN m.updatedAt AS updatedAt")
    if rows and rows[0].get("updatedAt") is not None:
        return int(rows[0]["updatedAt"])
    return 0


def _touch() -> None:
    # Its own version, not the topology's: a filter edit must not make every
    # open browser reload the graph and rebuild the board.
    memgraph.run_write(
        "MERGE (m:_Meta {id: 'filters'}) SET m.updatedAt = $ts",
        ts=int(time.time() * 1000),
    )
