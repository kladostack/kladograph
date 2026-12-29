"""One collection cycle over every account, owners of shared transit gateways first.

A transit gateway shared into an account shows that account no route tables:
the owner's scan writes the per-account route-table copies. So before an
account is collected, each shared-in TGW whose route tables are not in the
graph yet has its owner collected first, in the same cycle, wherever the owner
sits in the list (or outside it: the session source is asked for any id).
Several owners are fine. An owner that cannot be opened is reported, and the
account is still collected; its links to those route tables appear once the
owner has been collected.

Nothing here exits the process: an account that cannot be opened is recorded
in the :class:`RunReport` and retried on the next cycle.
"""
from __future__ import annotations

import logging
import time
from dataclasses import dataclass, field
from typing import Any, Callable, Protocol

from common.collector_status import (
    ALL_ACCOUNTS_FAILED,
    DEDICATED_GATEWAY_UNREAD,
    DEDICATED_NOT_ALLOWED,
    INFO,
    WARNING,
    alert,
)
from common.topology import Topology

from .direct_connect import gateway_ids
from .fetch import AccountSession, _has_route_table_data, _paginate
from .sessions import DEPLOY_LOCAL, FAILED, NO_PROFILE, OK, SessionError

logger = logging.getLogger(__name__)


class CycleRestarted(Exception):
    """Collect now was asked for while this cycle ran: stop before the next account."""


class SessionSource(Protocol):
    mode: str

    def account_ids(self) -> list[str]: ...

    def session_for(self, account_id: str) -> AccountSession: ...


@dataclass
class RunReport:
    """What a cycle could not do. No credentials, no provider error text."""

    provider: str
    deploy_mode: str
    run_mode: str
    accounts: dict[str, dict[str, Any]] = field(default_factory=dict)
    missing_owners: dict[str, dict[str, Any]] = field(default_factory=dict)
    finished_at: int = 0
    # Account -> permissions its scan lacked. The account itself was collected.
    missing_actions: dict[str, list[str]] = field(default_factory=dict)
    # Permissions of optional parts that some account lacked. No account problem.
    optional_actions: set[str] = field(default_factory=set)
    # Direct Connect gateways some account read, and those known only by id.
    gateways_read: set[str] = field(default_factory=set)
    gateways_named: set[str] = field(default_factory=set)
    # Critical alert kinds (common.collector_status), in the order found.
    alerts: list[str] = field(default_factory=list)
    # Info alert kinds: how the cycle was set up, not a problem.
    notes: list[str] = field(default_factory=list)
    # Seconds between timed cycles, 0 for manual; unset for a one-shot run.
    interval_seconds: int | None = None

    def add_alert(self, kind: str) -> None:
        if kind not in self.alerts:
            self.alerts.append(kind)

    def add_note(self, kind: str) -> None:
        if kind not in self.notes:
            self.notes.append(kind)

    def note_denied(self, account_id: str, graph: Topology) -> None:
        """Remember what a scan of ``account_id`` was not allowed to read."""
        if graph.missing_actions:
            self.missing_actions[account_id] = graph.missing_actions
        self.optional_actions.update(graph.optional_actions)
        read, named = gateway_ids(graph.nodes)
        self.gateways_read |= read
        self.gateways_named |= named

    def _optional_alerts(self) -> list[dict[str, Any]]:
        """One for all accounts. Another account may have read a gateway that
        this one only knows by id, so it is settled at the end of the cycle."""
        if not self.optional_actions:
            return []
        if self.gateways_named - self.gateways_read:
            return [alert(DEDICATED_GATEWAY_UNREAD, WARNING, sorted(self.optional_actions))]
        return [alert(DEDICATED_NOT_ALLOWED, INFO, sorted(self.optional_actions))]

    def finish_alerts(self) -> None:
        """A cycle that had accounts and opened none is an outage, not a gap."""
        if self.accounts and not any(r["state"] == OK for r in self.accounts.values()):
            self.add_alert(ALL_ACCOUNTS_FAILED)

    def set_account(
        self,
        account_id: str,
        state: str,
        hint: str = "",
        source: str = "",
        *,
        warn: bool = True,
        sso_session: str = "",
    ) -> None:
        row = {
            "accountId": account_id,
            "state": state,
            "hint": hint,
            "source": source,
            "warn": warn and state != OK,
        }
        if sso_session:
            row["ssoSession"] = sso_session
        self.accounts[account_id] = row

    def state(self, account_id: str) -> str | None:
        row = self.accounts.get(account_id)
        return row["state"] if row else None

    def add_missing_owner(self, tgw_id: str, owner: str, shared_into: str) -> None:
        row = self.missing_owners.setdefault(
            tgw_id, {"tgwId": tgw_id, "ownerAccountId": owner, "sharedInto": []}
        )
        if shared_into not in row["sharedInto"]:
            row["sharedInto"].append(shared_into)

    def merge(self, other: "RunReport") -> None:
        """Add ``other``'s findings; an account problem already here wins."""
        for account_id, row in other.accounts.items():
            if self.state(account_id) in (None, OK):
                self.accounts[account_id] = row
        for tgw_id, row in other.missing_owners.items():
            for shared in row["sharedInto"]:
                self.add_missing_owner(tgw_id, row["ownerAccountId"], shared)
        for account_id, actions in other.missing_actions.items():
            self.missing_actions.setdefault(account_id, actions)
        self.optional_actions |= other.optional_actions
        self.gateways_read |= other.gateways_read
        self.gateways_named |= other.gateways_named
        for kind in other.alerts:
            self.add_alert(kind)
        for kind in other.notes:
            self.add_note(kind)

    def _account_row(self, row: dict[str, Any]) -> dict[str, Any]:
        actions = self.missing_actions.get(row["accountId"])
        return {**row, "missingActions": sorted(actions)} if actions else row

    def to_dict(self) -> dict[str, Any]:
        body: dict[str, Any] = {
            "provider": self.provider,
            "deployMode": self.deploy_mode,
            "runMode": self.run_mode,
            "finishedAt": self.finished_at,
            "accounts": [self._account_row(r) for r in sorted(self.accounts.values(), key=lambda r: r["accountId"])],
            "missingOwners": sorted(self.missing_owners.values(), key=lambda r: r["tgwId"]),
            "alerts": [
                *(alert(kind) for kind in self.alerts),
                *(alert(kind, INFO) for kind in self.notes),
                *self._optional_alerts(),
            ],
        }
        if self.interval_seconds is not None:
            body["intervalSeconds"] = self.interval_seconds
        return body


def shared_in_tgws(session: AccountSession, regions: list[str]) -> dict[str, list[str]]:
    """Owner account -> ids of the TGWs it shares into ``session``'s account."""
    owners: dict[str, list[str]] = {}
    for region in regions:
        try:
            tgws = _paginate(session.client("ec2", region), "describe_transit_gateways", "TransitGateways")
        except Exception as exc:  # noqa: BLE001 - the scan itself reports region failures
            logger.debug("Could not list transit gateways in %s: %s", region, type(exc).__name__)
            continue
        for tgw in tgws:
            tgw_id, owner = tgw.get("TransitGatewayId"), tgw.get("OwnerId")
            if tgw_id and owner and owner != session.account_id:
                owners.setdefault(owner, []).append(tgw_id)
    return owners


class AccountRun:
    """Visit accounts, owners first. ``handle`` collects and writes one account."""

    def __init__(
        self,
        sessions: SessionSource,
        regions: list[str],
        handle: Callable[[AccountSession], None],
        report: RunReport,
        *,
        resolve_owners: bool = True,
        has_route_tables: Callable[[str], bool] = _has_route_table_data,
        should_stop: Callable[[], bool] | None = None,
    ) -> None:
        self.sessions = sessions
        self.regions = regions
        self.handle = handle
        self.report = report
        self.resolve_owners = resolve_owners
        self.has_route_tables = has_route_tables
        self.should_stop = should_stop
        self._active: set[str] = set()

    def run(self, account_ids: list[str]) -> RunReport:
        for account_id in account_ids:
            self.visit(account_id)
        self.report.finished_at = int(time.time() * 1000)
        return self.report

    def visit(self, account_id: str) -> bool:
        """Collect ``account_id`` once per cycle. True when it was collected."""
        state = self.report.state(account_id)
        if state is not None:
            return state == OK
        if account_id in self._active:
            return False
        if self.should_stop is not None and self.should_stop():
            raise CycleRestarted
        self._active.add(account_id)
        try:
            return self._collect(account_id)
        finally:
            self._active.discard(account_id)

    def _collect(self, account_id: str) -> bool:
        try:
            session = self.sessions.session_for(account_id)
        except SessionError as exc:
            # Local mode scans the accounts this machine has profiles for; one
            # without a profile is not a problem unless an owner is missing.
            quiet = exc.kind == NO_PROFILE and self.sessions.mode == DEPLOY_LOCAL
            (logger.info if quiet else logger.warning)(
                "Skipping account %s (%s%s): %s",
                account_id,
                exc.kind,
                f", {exc.cause}" if exc.cause else "",
                exc.hint,
            )
            self.report.set_account(
                account_id, exc.kind, exc.hint, exc.source, warn=not quiet, sso_session=exc.sso_session
            )
            return False
        if self.resolve_owners:
            self._owners_first(session)
        try:
            self.handle(session)
        except Exception:  # noqa: BLE001 - one account failing must not stop the cycle
            logger.exception("Failed to collect account %s", account_id)
            self.report.set_account(account_id, FAILED, "see the collector log")
            return False
        self.report.set_account(account_id, OK)
        return True

    def _owners_first(self, session: AccountSession) -> None:
        for owner, tgw_ids in sorted(shared_in_tgws(session, self.regions).items()):
            waiting = [t for t in tgw_ids if self.report.state(owner) != OK and not self.has_route_tables(t)]
            if not waiting:
                continue
            if owner in self._active:
                # Already being collected further up; the next cycle links them.
                continue
            logger.info(
                "Account %s uses transit gateway(s) %s owned by %s; collecting the owner first",
                session.account_id, ", ".join(waiting), owner,
            )
            if self.visit(owner):
                continue
            for tgw_id in waiting:
                logger.warning(
                    "Transit gateway %s is shared into %s by %s, which could not be collected; "
                    "its route tables are missing until it is",
                    tgw_id, session.account_id, owner,
                )
                self.report.add_missing_owner(tgw_id, owner, session.account_id)
