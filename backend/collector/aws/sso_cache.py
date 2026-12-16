"""The collector's own SSO token cache, so it never writes ``~/.aws``.

botocore keeps SSO tokens in ``~/.aws/sso/cache`` and writes there when it
refreshes one. The collector points botocore at a folder of its own instead
(``AWS_SSO_CACHE_DIR``) and, at the start of each cycle, copies in the host's
tokens that are newer than its own. A login on the host (``aws sso login``)
is therefore picked up, a sign-in from the map or a refresh stays in the
collector's folder, and ``~/.aws`` is only ever read.

Each SSO session has its own file (the SHA-1 of the session name), so per
session the newer token wins, whichever side it came from.
"""
from __future__ import annotations

import json
import logging
import os
from datetime import datetime
from pathlib import Path

import botocore.credentials
import botocore.tokens

logger = logging.getLogger(__name__)

# The two botocore readers of the SSO token cache. A test fails if a botocore
# upgrade renames them, rather than silently writing ~/.aws again.
_READERS = (botocore.tokens.SSOTokenProvider, botocore.credentials.SSOProvider)


def host_cache_dir() -> Path:
    return Path(os.path.expanduser(os.path.join("~", ".aws", "sso", "cache")))


def default_cache_dir() -> Path:
    return Path(os.path.expanduser(os.path.join("~", ".cache", "kladograph", "sso")))


def use_private_cache(directory: Path) -> None:
    """Make every botocore SSO token read and write use ``directory``."""
    directory.mkdir(parents=True, exist_ok=True, mode=0o700)
    for reader in _READERS:
        reader._SSO_TOKEN_CACHE_DIR = str(directory)


def _freshness(path: Path) -> float:
    """When the entry stops being valid; the file time when it does not say."""
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        stamp = data.get("expiresAt") or data.get("registrationExpiresAt")
        if stamp:
            return datetime.fromisoformat(str(stamp).replace("Z", "+00:00")).timestamp()
    except (OSError, ValueError, TypeError, AttributeError):
        pass
    try:
        return path.stat().st_mtime
    except OSError:
        return 0.0


def sync_from(host_dir: Path, directory: Path) -> int:
    """Copy host cache entries that are missing here or newer. Reads ``host_dir`` only."""
    if not host_dir.is_dir():
        return 0
    directory.mkdir(parents=True, exist_ok=True, mode=0o700)
    copied = 0
    for source in sorted(host_dir.glob("*.json")):
        target = directory / source.name
        if target.exists() and _freshness(target) >= _freshness(source):
            continue
        try:
            content = source.read_bytes()
        except OSError:
            continue
        fd = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "wb") as handle:
            handle.write(content)
        copied += 1
    if copied:
        logger.info("Picked up %d SSO cache entr%s from the host", copied, "y" if copied == 1 else "ies")
    return copied


def prepare(directory: Path | None = None, host_dir: Path | None = None) -> Path:
    """Point botocore at the collector's cache and bring in newer host tokens."""
    directory = directory or default_cache_dir()
    use_private_cache(directory)
    sync_from(host_dir or host_cache_dir(), directory)
    return directory
