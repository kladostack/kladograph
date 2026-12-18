"""The account list the collector works through (``ACCOUNTS_FILE``).

The file is a YAML list of account ids and nothing else::

    - "111111111111"
    - "222222222222"
    # add one line per account

How each account is opened is not in the file: local mode finds the profile
in the AWS config file, server mode assumes ``AWS_ROLE_NAME``. Order does not
matter to the collector.
"""
from __future__ import annotations

import re
from pathlib import Path

import yaml

_ACCOUNT_ID = re.compile(r"^\d{12}$")


class AccountListError(SystemExit):
    """The account list is missing, unreadable, empty, or not a list of ids.

    A one-shot run still exits on it. A timed cycle reports it as an alert and
    tries again on the next cycle, since the file may be fixed meanwhile.
    """


def parse_accounts(text: str, source: str = "accounts file") -> list[str]:
    """Parse the list. Duplicates keep the first place."""
    try:
        # BaseLoader keeps every scalar a string: an unquoted id with a
        # leading zero must not become a number.
        data = yaml.load(text, Loader=yaml.BaseLoader)
    except yaml.YAMLError as exc:
        raise AccountListError(f"Cannot parse {source}: {exc}") from None
    if data is None:
        return []
    if not isinstance(data, list):
        raise AccountListError(f"{source} must be a YAML list of account ids")
    ids: list[str] = []
    for item in data:
        account_id = item.strip() if isinstance(item, str) else ""
        if not _ACCOUNT_ID.match(account_id):
            raise AccountListError(f"Invalid account id in {source}: {item!r} (expected 12 digits)")
        if account_id not in ids:
            ids.append(account_id)
    return ids


def load_accounts(path: Path, *, allow_empty: bool = False) -> list[str]:
    if not path.is_file():
        raise AccountListError(f"Account list not found: {path}")
    try:
        text = path.read_text(encoding="utf-8")
    except OSError as exc:
        raise AccountListError(f"Cannot read account list {path}: {type(exc).__name__}") from None
    ids = parse_accounts(text, str(path))
    if not ids and not allow_empty:
        raise AccountListError(f"No accounts in {path}")
    return ids
