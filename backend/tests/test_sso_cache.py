"""The collector's own SSO cache: ~/.aws is read, never written. No AWS."""
from __future__ import annotations

import json
import os
import stat
from pathlib import Path

import botocore.credentials
import botocore.tokens
import pytest

from collector.aws import sso_cache, sso_login


@pytest.fixture(autouse=True)
def _restore_botocore():
    saved = [(r, r._SSO_TOKEN_CACHE_DIR) for r in sso_cache._READERS]
    yield
    for reader, value in saved:
        reader._SSO_TOKEN_CACHE_DIR = value


def _token(path: Path, expires: str) -> None:
    path.write_text(json.dumps({"accessToken": "placeholder-access-token", "expiresAt": expires}), encoding="utf-8")


def _read_only(directory: Path) -> None:
    for f in directory.iterdir():
        f.chmod(stat.S_IRUSR)
    directory.chmod(stat.S_IRUSR | stat.S_IXUSR)


def test_botocore_still_has_the_cache_attributes() -> None:
    # A botocore upgrade that renames these would make it write ~/.aws again.
    assert hasattr(botocore.tokens.SSOTokenProvider, "_SSO_TOKEN_CACHE_DIR")
    assert hasattr(botocore.credentials.SSOProvider, "_SSO_TOKEN_CACHE_DIR")


def test_sync_takes_the_newer_token_and_never_writes_the_host(tmp_path: Path) -> None:
    host, own = tmp_path / "host", tmp_path / "own"
    host.mkdir()
    own.mkdir()
    _token(host / "a.json", "2026-01-02T00:00:00Z")  # host is newer: copied
    _token(host / "b.json", "2026-01-01T00:00:00Z")  # own copy is newer: kept
    _token(own / "b.json", "2026-01-05T00:00:00Z")
    _token(host / "c.json", "2026-01-01T00:00:00Z")  # missing here: copied
    _token(own / "a.json", "2026-01-01T00:00:00Z")
    before = {f.name: (f.read_bytes(), f.stat().st_mtime_ns) for f in host.iterdir()}
    _read_only(host)
    try:
        assert sso_cache.sync_from(host, own) == 2
    finally:
        host.chmod(stat.S_IRWXU)
    assert json.loads((own / "a.json").read_text())["expiresAt"] == "2026-01-02T00:00:00Z"
    assert json.loads((own / "b.json").read_text())["expiresAt"] == "2026-01-05T00:00:00Z"
    assert (own / "c.json").exists()
    assert stat.S_IMODE(os.stat(own / "c.json").st_mode) == 0o600
    assert {f.name: (f.read_bytes(), f.stat().st_mtime_ns) for f in host.iterdir()} == before


def test_prepare_points_botocore_and_the_sign_in_at_our_cache(tmp_path: Path) -> None:
    own = sso_cache.prepare(tmp_path / "own", tmp_path / "no-host")
    assert botocore.tokens.SSOTokenProvider._SSO_TOKEN_CACHE_DIR == str(own)
    assert botocore.credentials.SSOProvider._SSO_TOKEN_CACHE_DIR == str(own)
    assert sso_login.cache_dir() == str(own)
