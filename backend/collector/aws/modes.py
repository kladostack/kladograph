"""The AWS collection cycles: scan, and the source-run dump and feed.

An install only scans, on its interval or on Collect now. ``--dump`` and
``--feed-local`` run from a source checkout, to review what is stored.

Each cycle covers every account (``run.AccountRun``) and, when it uses the
database, ends by writing the collector status. None of them exits on an
account that cannot be opened; that account is in the status instead. A timed
scan (``interval`` set) does not exit on a broken account list either: it
stores the ``account-list-invalid`` alert and tries again next cycle.
"""
from __future__ import annotations

import logging
import threading
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Callable, Iterator, Sequence

from common import collector_status
from common.config import Settings, get_settings

from .. import graph_writer
from ..accounts import AccountListError, load_accounts
from .fetch import PROVIDER, AccountSession, collect
from .run import AccountRun, CycleRestarted, RunReport, SessionSource
from .permissions import OPTIONAL_PARTS
from .samples import SampleSessions, accounts_file, dump_account, require_sample_files, samples_dir
from . import sso_cache, sso_login
from .sessions import DEPLOY_LOCAL, LocalSessions, SessionError, make_sessions

logger = logging.getLogger(__name__)

SCAN = "scan"
DUMP = "dump"
FEED = "feed"
# How often a running cycle publishes how many accounts are done.
PROGRESS_SECONDS = 5.0


def _accounts(*, required: bool) -> list[str] | None:
    """The accounts file. Without one, or with no ids in it, a local run uses
    the AWS config."""
    path = accounts_file()
    if path.is_file() or required:
        ids = load_accounts(path, allow_empty=not required)
        if ids:
            return ids
        logger.info("No accounts in %s; taking the account(s) from the AWS config", path)
        return None
    logger.info("No accounts file at %s; taking the account(s) from the AWS config", path)
    return None


def live_sessions(settings: Settings) -> SessionSource:
    if settings.deploy_mode == DEPLOY_LOCAL:
        # Read ~/.aws only: SSO tokens are read and written in our own cache.
        sso_cache.prepare(Path(settings.aws_sso_cache_dir).expanduser() if settings.aws_sso_cache_dir else None)
    accounts = _accounts(required=settings.deploy_mode == "server")
    region = settings.aws_regions[0] if settings.aws_regions else ""
    return make_sessions(
        settings.deploy_mode,
        accounts,
        profile=settings.aws_profile,
        region=region,
        role_name=settings.aws_role_name,
    )


def _ids(sessions: SessionSource, report: RunReport) -> list[str]:
    try:
        ids = sessions.account_ids()
        _note_one_account(sessions, report)
        return ids
    except SessionError as exc:
        logger.warning("No account to collect (%s): %s", exc.kind, exc.hint)
        report.set_account("current", exc.kind, exc.hint, exc.source, sso_session=exc.sso_session)
        return []


# Why one profile picked the only account, and what to do about it, for the log.
# The map has its own wording (frontend/src/providers/aws/alertNotes.ts).
_ONE_ACCOUNT_LOG = {
    collector_status.ONE_ACCOUNT_CHOSEN_PROFILE: (
        "AWS_PROFILE is set (aws.profile in Helm)",
        "list the accounts to collect, or clear AWS_PROFILE",
    ),
    collector_status.ONE_ACCOUNT_DEFAULT_PROFILE: (
        "the default profile has credentials",
        "list the accounts to collect",
    ),
}


def _note_one_account(sessions: SessionSource, report: RunReport) -> None:
    kind = sessions.one_account_reason() if isinstance(sessions, LocalSessions) else None
    if kind is None:
        return
    reason, fix = _ONE_ACCOUNT_LOG[kind]
    logger.info("No account list and %s, so only the account of that profile is collected; for more, %s", reason, fix)
    report.add_note(kind)


def _publish_logins(pending: list[dict]) -> None:
    """Put pending sign-ins into the stored status at once, mid-cycle."""
    try:
        body = collector_status.stored_body(PROVIDER)
        body["pendingLogins"] = pending
        collector_status.write_status(PROVIDER, body)
    except Exception:  # noqa: BLE001 - the link is also in the log
        logger.exception("Could not publish the pending sign-in")


def _mark_running(accounts: int, *, long_run: bool = False, notes: Sequence[str] = ()) -> None:
    """Tell readers a cycle has started; a first fill of the map is a long one."""
    try:
        long_run = long_run or graph_writer.graph_is_empty(PROVIDER)
        collector_status.mark_running(PROVIDER, accounts=accounts, long_run=long_run, notes=notes)
    except Exception:  # noqa: BLE001 - the cycle itself does not need it
        logger.exception("Could not publish the running cycle")


@contextmanager
def _progress(account_ids: list[str], report: RunReport) -> Iterator[None]:
    """Publish, every few seconds, how many listed accounts the cycle finished.

    A thread, so a slow account still shows the accounts before it. Only a
    changed count is written. The end-of-cycle write drops the entry.
    """
    listed = set(account_ids)
    stop = threading.Event()

    def publish() -> None:
        last = 0
        while not stop.wait(PROGRESS_SECONDS):
            done = sum(1 for a in listed if report.state(a) is not None)
            if done == last:
                continue
            last = done
            try:
                collector_status.mark_progress(PROVIDER, done)
            except Exception:  # noqa: BLE001 - progress is detail; the cycle goes on
                logger.debug("Could not publish the cycle progress", exc_info=True)

    worker = threading.Thread(target=publish, name="cycle-progress", daemon=True)
    worker.start()
    try:
        yield
    finally:
        stop.set()
        # Wait for a write in flight, so it cannot land after the end-of-cycle one.
        worker.join()


def sign_in_expired(sessions: SessionSource, settings: Settings, *, publish: bool) -> None:
    """Local mode: start a sign-in for each expired SSO session, and wait for it."""
    wait = settings.aws_sso_login_wait_seconds
    if sessions.mode != DEPLOY_LOCAL or wait <= 0 or not isinstance(sessions, LocalSessions):
        return
    wanted = sso_login.sso_sessions(sessions.login_profiles())
    expired = [s for s in wanted.values() if sso_login.needs_login(s)]
    if expired:
        sso_login.sign_in(expired, _publish_logins if publish else (lambda _p: None), wait)


def _save(report: RunReport) -> None:
    report.finish_alerts()
    try:
        collector_status.write_status(report.provider, report.to_dict())
    except Exception:  # noqa: BLE001 - the graph is written; the status is detail
        logger.exception("Could not write the collector status")
    problems = [r for r in report.accounts.values() if r["warn"]]
    if problems or report.missing_owners:
        logger.warning(
            "Cycle finished with %d account problem(s) and %d shared transit gateway(s) "
            "missing their owner",
            len(problems),
            len(report.missing_owners),
        )


def _invalid_list(report: RunReport, exc: AccountListError, interval: int | None) -> RunReport:
    """A timed cycle with a broken account list: store the alert, keep running."""
    if interval is None:
        raise exc
    logger.error("%s; retrying on the next cycle", exc)
    report.add_alert(collector_status.ACCOUNT_LIST_INVALID)
    report.finished_at = int(time.time() * 1000)
    _save(report)
    return report


def _writer(report: RunReport, write):
    """Run ``write``; a failure marks the cycle as not saved and still raises."""

    def run(*args, **kwargs):
        try:
            return write(*args, **kwargs)
        except Exception:
            report.add_alert(collector_status.SCAN_NOT_SAVED)
            raise

    return run


def _remove_turned_off(settings: Settings) -> None:
    """Direct Connect turned off leaves nothing of it, whoever owns it."""
    if settings.collect_direct_connect:
        return
    graph_writer.remove_parts(
        PROVIDER,
        labels=("DirectConnect", "DirectConnectVif", "DirectConnectGateway"),
        parts=sorted(OPTIONAL_PARTS),
        previews=("VpnGateway", "TransitGateway"),
        containers=("Account",),
    )


def scan_cycle(interval: int | None = None, should_stop: Callable[[], bool] | None = None) -> RunReport:
    """One scan of every account. ``should_stop`` is asked before each account:
    Collect now during a cycle ends it there, and the scheduler starts again."""
    settings = get_settings()
    regions = settings.aws_regions
    report = RunReport(PROVIDER, settings.deploy_mode, SCAN, interval_seconds=interval)
    try:
        sessions = live_sessions(settings)
    except AccountListError as exc:
        return _invalid_list(report, exc, interval)
    sign_in_expired(sessions, settings, publish=True)
    write = _writer(report, graph_writer.write)

    def handle(session: AccountSession) -> None:
        graph = collect(session, regions)
        report.note_denied(session.account_id, graph)
        write(graph, session.account_id)

    ids = _ids(sessions, report)
    _mark_running(len(ids), notes=report.notes)
    _writer(report, _remove_turned_off)(settings)
    try:
        with _progress(ids, report):
            AccountRun(sessions, regions, handle, report, should_stop=should_stop).run(ids)
    except CycleRestarted:
        # Finished accounts keep what they wrote; the next cycle starts over.
        logger.info("Collect now asked for during the cycle; starting over")
        try:
            collector_status.drop_cycle(PROVIDER)
        except Exception:  # noqa: BLE001 - the next cycle rewrites it
            logger.exception("Could not end the running cycle in the status")
        return report
    _save(report)
    return report


def dump_cycle(*, publish: bool = False) -> RunReport:
    """Write sample files for every account, owners included. No Memgraph."""
    settings = get_settings()
    regions = settings.aws_regions
    sessions = live_sessions(settings)
    report = RunReport(PROVIDER, sessions.mode, DUMP)
    # Without a database (plain dump) the sign-in link is only in the log.
    sign_in_expired(sessions, settings, publish=publish)
    directory = samples_dir()
    # No database to ask: every owner is dumped too, so a feed has its files.
    AccountRun(
        sessions,
        regions,
        lambda session: dump_account(session, regions, directory),
        report,
        has_route_tables=lambda _tgw: False,
    ).run(_ids(sessions, report))
    return report


def feed_cycle(
    *,
    prune: bool,
    account_ids: list[str] | None = None,
    long_run: bool = False,
) -> RunReport:
    """Write the graph from sample files. Does not call AWS."""
    settings = get_settings()
    regions = settings.aws_regions
    report = RunReport(PROVIDER, settings.deploy_mode, FEED)
    if account_ids is None:
        account_ids = load_accounts(accounts_file())
    sessions = SampleSessions(account_ids, samples_dir())
    write = _writer(report, graph_writer.write)

    def handle(session: AccountSession) -> None:
        logger.info("Feeding account %s from %s", session.account_id, sessions.directory)
        write(collect(session, regions), session.account_id, prune=prune)

    _mark_running(len(account_ids), long_run=long_run)
    if prune:
        _remove_turned_off(settings)
    with _progress(account_ids, report):
        AccountRun(sessions, regions, handle, report).run(account_ids)
    _save(report)
    return report


def feed_local(*, prune: bool) -> None:
    """``--feed-local``: abort before any write when a listed account has no files."""
    account_ids = load_accounts(accounts_file())
    require_sample_files(account_ids, samples_dir())
    # A reset rebuilds every listed account, which takes minutes.
    feed_cycle(prune=prune, account_ids=account_ids, long_run=prune)


def record_crash() -> None:
    """A timed scan stopped on an unexpected error: keep the last status, add the alert."""
    try:
        body = collector_status.stored_body(PROVIDER)
        body["alerts"] = [a for a in body.get("alerts", []) if a.get("kind") != collector_status.SCAN_CRASHED]
        body["alerts"].append(collector_status.alert(collector_status.SCAN_CRASHED))
        body["pendingLogins"] = []
        body.pop("cycle", None)
        collector_status.write_status(PROVIDER, body)
    except Exception:  # noqa: BLE001 - the error itself is in the log
        logger.exception("Could not record the failed cycle in the collector status")
