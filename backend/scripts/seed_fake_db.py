#!/usr/bin/env python3
"""Fill a THROWAWAY Memgraph with the fake sample accounts. It deletes everything first.

Used by the end-to-end tests, and handy for a quick local map with no AWS:

    uv run python scripts/seed_fake_db.py --uri bolt://localhost:7688 --wipe

The fake files are written to a temporary folder, so `.local/` and your
accounts.yaml are left alone. `--wipe` is required because every node in that
database is deleted, user settings included. Never point it at a database
you want to keep.
"""
from __future__ import annotations

import argparse
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND))

REGIONS = "eu-central-1,eu-west-1,us-east-1"


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--uri", required=True, help="Bolt URI of the throwaway database, e.g. bolt://localhost:7688")
    p.add_argument("--wipe", action="store_true", help="confirm that every node in that database is deleted")
    p.add_argument("--seed", type=int, default=42, help="generator seed; the same seed gives the same accounts")
    p.add_argument("--wait", type=float, default=60, help="seconds to wait for the database to answer")
    p.add_argument("--security-rules", action="store_true", help="also load network ACLs and security groups (COLLECT_SECURITY_RULES)")
    p.add_argument("--no-direct-connect", action="store_true", help="leave Direct Connect out (COLLECT_DIRECT_CONNECT=false)")
    a = p.parse_args()
    if not a.wipe:
        p.error("--wipe is required: this deletes everything in the database at --uri")

    with tempfile.TemporaryDirectory(prefix="kladograph-fake-") as tmp:
        samples, accounts = Path(tmp, "samples"), Path(tmp, "accounts.yaml")
        os.environ.update(MEMGRAPH_URI=a.uri, SAMPLES_DIR=str(samples), ACCOUNTS_FILE=str(accounts),
                          AWS_REGIONS=REGIONS, COLLECT_SECURITY_RULES=str(a.security_rules).lower(),
                          COLLECT_DIRECT_CONNECT=str(not a.no_direct_connect).lower())
        subprocess.run([sys.executable, str(BACKEND / "scripts/gen_fake_samples.py"), "--seed", str(a.seed),
                        "--write-accounts"], cwd=BACKEND, env=os.environ, check=True, stdout=subprocess.DEVNULL)

        from collector.accounts import load_accounts
        from collector.aws import modes
        from common import memgraph
        from common.config import get_settings

        get_settings.cache_clear()
        assert get_settings().memgraph_uri == a.uri
        deadline = time.monotonic() + a.wait
        while True:
            try:
                memgraph.get_driver().verify_connectivity()
                break
            except Exception as exc:  # noqa: BLE001 - keep waiting until the deadline
                if time.monotonic() > deadline:
                    print(f"error: no database at {a.uri}: {type(exc).__name__}", file=sys.stderr)
                    return 1
                time.sleep(1)
        memgraph.run_write("MATCH (n) DETACH DELETE n")
        memgraph.bootstrap_schema()
        ids = load_accounts(accounts)
        report = modes.feed_cycle(prune=True, account_ids=ids)
        memgraph.close_driver()
    failed = [k for k, r in report.accounts.items() if r["state"] != "ok"]
    if failed:
        print(f"error: {len(failed)} account(s) failed: {', '.join(failed)}", file=sys.stderr)
        return 1
    print(f"Seeded {len(ids)} fake accounts into {a.uri}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
