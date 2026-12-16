"""Account list parsing and the configurable sample and account paths."""
from __future__ import annotations

from pathlib import Path

import pytest

from collector.accounts import load_accounts, parse_accounts
from collector.aws import samples
from common.config import get_settings


def test_parse_is_a_plain_list_of_ids() -> None:
    text = """
# comments are fine
- "111111111111"
- 222222222222
- 012345678901
- "111111111111"
"""
    # Unquoted ids stay text, so a leading zero survives.
    assert parse_accounts(text) == ["111111111111", "222222222222", "012345678901"]


@pytest.mark.parametrize(
    "text",
    [
        "accounts:\n  - \"111111111111\"\n",  # a map, not a list
        '- id: "111111111111"\n',  # entries are ids only
        "- 1111\n",  # not 12 digits
        "- [\n",
    ],
)
def test_parse_rejects_bad_files(text: str) -> None:
    with pytest.raises(SystemExit):
        parse_accounts(text)


def test_load_rejects_missing_and_empty(tmp_path: Path) -> None:
    with pytest.raises(SystemExit, match="not found"):
        load_accounts(tmp_path / "accounts.yaml")
    empty = tmp_path / "accounts.yaml"
    empty.write_text("[]\n", encoding="utf-8")
    with pytest.raises(SystemExit, match="No accounts"):
        load_accounts(empty)


def test_the_account_list_template_parses() -> None:
    path = Path(__file__).resolve().parents[2] / "deploy" / "accounts.example.yaml"
    assert load_accounts(path)


@pytest.fixture
def fresh_settings(monkeypatch: pytest.MonkeyPatch, tmp_path: Path):
    monkeypatch.chdir(tmp_path)
    monkeypatch.delenv("SAMPLES_DIR", raising=False)
    monkeypatch.delenv("ACCOUNTS_FILE", raising=False)
    get_settings.cache_clear()
    yield tmp_path
    get_settings.cache_clear()


def test_paths_resolve_against_the_working_directory(fresh_settings: Path) -> None:
    assert samples.samples_dir() == fresh_settings / ".local" / "aws-resource-samples"
    assert samples.accounts_file() == fresh_settings / "accounts.yaml"


def test_paths_follow_env(fresh_settings: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SAMPLES_DIR", str(fresh_settings / "dumps"))
    monkeypatch.setenv("ACCOUNTS_FILE", "conf/accounts.yaml")
    get_settings.cache_clear()
    assert samples.samples_dir() == fresh_settings / "dumps"
    assert samples.accounts_file() == fresh_settings / "conf" / "accounts.yaml"


def test_sink_creates_the_samples_directory(fresh_settings: Path) -> None:
    sink = samples.SampleSink("111111111111")
    sink.record("Account", "111111111111", "global", {"name": "example"})
    assert (fresh_settings / ".local" / "aws-resource-samples").is_dir()
    assert sink.written == 1
