"""Integration tests: the real writer and API against a real Memgraph.

They run only with `-m integration` and INTEGRATION_MEMGRAPH_URI set, and they
DELETE EVERYTHING in that database. Point it at a throwaway container, never
at a database that holds anything you want to keep:

    docker run -d --rm -p 7688:7687 --name memgraph-it memgraph/memgraph:3.13.2
    INTEGRATION_MEMGRAPH_URI=bolt://localhost:7688 uv run pytest -m integration
"""
from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

import pytest

from common import account_filters, memgraph
from common.config import get_settings

URI = os.environ.get("INTEGRATION_MEMGRAPH_URI", "")
BACKEND = Path(__file__).resolve().parents[2]
REGIONS = "eu-central-1,eu-west-1,us-east-1"

# Two hubs that own the transit gateways, three accounts they are shared into
# (EU and US hub), and the account with no transit gateway.
HUB_EU, HUB_US = "999990000001", "999990000002"
EU_DEV, EU_PROD, US_DEV = "999990000101", "999990000104", "999990000129"
SOLO = "999990000301"
ACCOUNTS = [HUB_EU, HUB_US, EU_DEV, EU_PROD, US_DEV, SOLO]


def pytest_collection_modifyitems(items: list[pytest.Item]) -> None:
    here = Path(__file__).parent
    for item in items:
        if here in Path(item.fspath).parents:
            item.add_marker(pytest.mark.integration)


def _point_at(uri: str, **env: str) -> None:
    os.environ["MEMGRAPH_URI"] = uri
    os.environ.update(env)
    get_settings.cache_clear()
    memgraph.close_driver()


def wipe() -> None:
    # Guard: never wipe a database the test was not pointed at.
    assert get_settings().memgraph_uri == URI, "settings do not point at INTEGRATION_MEMGRAPH_URI"
    memgraph.run_write("MATCH (n) DETACH DELETE n")
    # The default category went with it, so the next reader has to seed it again.
    account_filters._defaults_checked.clear()


@pytest.fixture(scope="session")
def samples(tmp_path_factory: pytest.TempPathFactory) -> Path:
    """Fake sample files, written once per session by the project's generator."""
    if not URI:
        pytest.skip("INTEGRATION_MEMGRAPH_URI is not set")
    root = tmp_path_factory.mktemp("fake")
    env = {**os.environ, "SAMPLES_DIR": str(root / "samples"), "ACCOUNTS_FILE": str(root / "accounts.yaml")}
    subprocess.run([sys.executable, "scripts/gen_fake_samples.py", "--seed", "42", "--write-accounts"],
                   cwd=BACKEND, env=env, check=True, capture_output=True)
    return root


@pytest.fixture
def db(samples: Path):
    """An empty database, schema bootstrapped, settings pointed at the samples."""
    saved = {k: os.environ.get(k) for k in ("MEMGRAPH_URI", "SAMPLES_DIR", "ACCOUNTS_FILE", "AWS_REGIONS")}
    _point_at(URI, SAMPLES_DIR=str(samples / "samples"), ACCOUNTS_FILE=str(samples / "accounts.yaml"),
              AWS_REGIONS=REGIONS)
    wipe()
    memgraph.bootstrap_schema()
    yield samples
    memgraph.close_driver()
    for k, v in saved.items():
        if v is None:
            os.environ.pop(k, None)
        else:
            os.environ[k] = v
    get_settings.cache_clear()


def feed(accounts: list[str] = ACCOUNTS, *, prune: bool = True):
    from collector.aws import modes

    return modes.feed_cycle(prune=prune, account_ids=accounts)


def count(query: str, **params) -> int:
    return memgraph.run_read(query, **params)[0]["c"]


@pytest.fixture
def fed(db: Path) -> Path:
    report = feed()
    failed = {a: r for a, r in report.accounts.items() if r["state"] != "ok"}
    assert not failed, failed
    return db
