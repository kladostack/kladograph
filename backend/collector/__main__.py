"""CLI entry point for the collector.

Usage:
    python -m collector            # scan on SCAN_INTERVAL_SECONDS or Collect now (services)
    python -m collector --once     # one scan, then exit (development)
    python -m collector --dump     # write local JSON once; do not open Memgraph
    python -m collector --feed-local --update  # insert/update from local JSON
    python -m collector --feed-local --reset   # replace those accounts from local JSON

``--dump`` and ``--feed-local`` are for a source checkout: review what is
stored, then build the map from the reviewed files. An install only scans.

``--local`` / ``--server`` override ``DEPLOY_MODE``.
"""
from __future__ import annotations

import argparse
import logging
import os
import signal
import sys

from common.config import get_settings

from . import scheduler


def refuse_removed_mode() -> None:
    """COLLECTOR_MODE is gone. A leftover dump or feed must not silently scan."""
    mode = os.environ.get("COLLECTOR_MODE", "").strip()
    if mode and mode != "scan":
        raise SystemExit(
            f"COLLECTOR_MODE {mode!r} was removed: the service only scans. "
            "Run --dump and --feed-local from a source checkout instead."
        )


def configure_logging(level: str) -> None:
    logging.basicConfig(
        level=level.upper(),
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )
    # At DEBUG botocore logs whole response bodies, and a VPN connection's holds
    # its pre-shared keys. So it stays at errors whatever the level. Its warning
    # for an expired sign-in is a traceback, and the collector reports that itself.
    logging.getLogger("botocore").setLevel(logging.ERROR)


def main() -> None:
    parser = argparse.ArgumentParser(description="AWS network topology collector")
    deploy = parser.add_mutually_exclusive_group()
    deploy.add_argument(
        "--local",
        action="store_const",
        const="local",
        dest="deploy_mode",
        help="Open accounts through profiles in the AWS config file (DEPLOY_MODE=local).",
    )
    deploy.add_argument(
        "--server",
        action="store_const",
        const="server",
        dest="deploy_mode",
        help=(
            "Assume a role in every account of ACCOUNTS_FILE with the process "
            "identity, as on EKS (DEPLOY_MODE=server)."
        ),
    )
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument(
        "--once",
        action="store_true",
        help="Run a single collection cycle and exit (useful for local testing).",
    )
    mode.add_argument(
        "--dump",
        action="store_true",
        help=(
            "Describe every account once and write filtered items under "
            "SAMPLES_DIR (default .local/aws-resource-samples/ in the working "
            "directory, created if missing). Does not open Memgraph."
        ),
    )
    mode.add_argument(
        "--feed-local",
        action="store_true",
        help=(
            "Write Memgraph from SAMPLES_DIR for each account in ACCOUNTS_FILE "
            "(default accounts.yaml in the working directory). Requires "
            "--reset or --update. Does not call AWS."
        ),
    )
    feed_mode = parser.add_mutually_exclusive_group()
    feed_mode.add_argument(
        "--reset",
        action="store_true",
        help=(
            "With --feed-local, delete this account's rows that are not in "
            "the sample files. Same writer as a live scan."
        ),
    )
    feed_mode.add_argument(
        "--update",
        action="store_true",
        help=(
            "With --feed-local, insert and update from the sample files and "
            "leave every other row in place."
        ),
    )
    parser.add_argument(
        "--log-level",
        default="INFO",
        help="Logging level (default: INFO).",
    )
    args = parser.parse_args()
    if args.feed_local and not args.reset and not args.update:
        parser.error(
            "--feed-local requires --reset or --update. "
            "--reset deletes this account's rows that are not in the sample files. "
            "--update only inserts and updates, and leaves every other row in place."
        )
    if (args.reset or args.update) and not args.feed_local:
        parser.error("--reset and --update are only valid with --feed-local.")

    configure_logging(args.log_level)

    # As PID 1 in a container, Python ignores SIGTERM unless it is handled.
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))

    if args.deploy_mode:
        os.environ["DEPLOY_MODE"] = args.deploy_mode
        get_settings.cache_clear()

    from .aws import modes

    if args.dump:
        scheduler.run_once(modes.dump_cycle, uses_db=False)
    elif args.feed_local:
        scheduler.run_once(lambda: modes.feed_local(prune=args.reset))
    elif args.once:
        scheduler.run_once(modes.scan_cycle)
    else:
        refuse_removed_mode()
        interval = get_settings().scan_interval_seconds
        logging.getLogger(__name__).info("Deploy mode %s", get_settings().deploy_mode)
        scheduler.run_forever(
            lambda should_stop: modes.scan_cycle(interval, should_stop),
            provider=modes.PROVIDER,
            on_error=modes.record_crash,
        )


if __name__ == "__main__":
    main()
