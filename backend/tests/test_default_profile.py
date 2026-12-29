"""Local mode with no account list: which accounts are collected, and what the map says when there are none. No AWS."""
from __future__ import annotations

from pathlib import Path

import pytest

from collector.aws import modes
from collector.aws.fetch import AccountSession
from collector.aws.run import RunReport
from collector.aws.sessions import NEEDS_LOGIN, NO_PROFILE, LocalSessions, ServerSessions, SessionError

SSO_PROFILE = """[sso-session example]
sso_start_url = https://example.invalid/start
sso_region = eu-central-1

[{name}]
sso_session = example
sso_account_id = 111111111111
sso_role_name = ReadOnly
region = eu-central-1
"""


@pytest.fixture
def aws_config(monkeypatch, tmp_path: Path) -> Path:
    for key in ("AWS_PROFILE", "AWS_DEFAULT_PROFILE", "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN"):
        monkeypatch.delenv(key, raising=False)
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setenv("AWS_CONFIG_FILE", str(tmp_path / "config"))
    monkeypatch.setenv("AWS_SHARED_CREDENTIALS_FILE", str(tmp_path / "credentials"))
    monkeypatch.setenv("AWS_EC2_METADATA_DISABLED", "true")
    monkeypatch.setenv("AWS_DEFAULT_REGION", "eu-central-1")
    return tmp_path / "config"


def _error(profile: str = "") -> SessionError:
    with pytest.raises(SessionError) as caught:
        LocalSessions(None, profile).account_ids()
    return caught.value


def _two_accounts(config: Path, extra: str = "") -> None:
    second = SSO_PROFILE.format(name="profile example-b").split("\n\n", 1)[1].replace("111111111111", "222222222222")
    config.write_text(extra + SSO_PROFILE.format(name="profile example-a") + "\n" + second)


def test_no_list_and_no_default_uses_every_account_in_the_config(aws_config: Path) -> None:
    _two_accounts(aws_config)
    sessions = LocalSessions(None)
    # The sign-in step asks first, before the account ids are read.
    assert sessions.login_profiles() == ["example-a", "example-b"]
    assert sessions.account_ids() == ["111111111111", "222222222222"]


def test_a_default_profile_with_only_a_region_does_not_count(aws_config: Path) -> None:
    _two_accounts(aws_config, "[default]\nregion = eu-central-1\n\n")
    assert LocalSessions(None).account_ids() == ["111111111111", "222222222222"]


def test_an_invalid_account_id_in_the_config_is_left_out(aws_config: Path) -> None:
    _two_accounts(aws_config)
    aws_config.write_text(aws_config.read_text().replace("222222222222", "FIXME"))
    assert LocalSessions(None).account_ids() == ["111111111111"]


def test_default_credentials_keep_collecting_one_account(aws_config: Path) -> None:
    _two_accounts(aws_config)
    (aws_config.parent / "credentials").write_text(
        "[default]\naws_access_key_id = placeholder\naws_secret_access_key = placeholder\n"
    )
    sessions = LocalSessions(None)
    assert sessions.login_profiles() == ["default"]
    assert sessions.accounts is None


def test_a_chosen_profile_is_the_only_one_used(aws_config: Path) -> None:
    _two_accounts(aws_config)
    sessions = LocalSessions(None, "example-b")
    assert sessions.login_profiles() == ["example-b"]
    assert sessions.accounts is None


def test_profiles_without_an_account_ask_for_a_list(aws_config: Path) -> None:
    aws_config.write_text("[profile example-a]\nregion = eu-central-1\n")
    error = _error()
    assert error.kind == NO_PROFILE
    assert "profile default is missing" in error.hint
    assert "accounts" in error.hint and "aws.profile" in error.hint


def test_unknown_profile_is_reported_not_raised(aws_config: Path) -> None:
    aws_config.write_text(SSO_PROFILE.format(name="profile example-a"))
    error = _error("example-b")
    assert error.kind == NO_PROFILE
    assert "profile example-b is missing" in error.hint


def test_no_profile_at_all_points_to_the_mount(aws_config: Path) -> None:
    error = _error()
    assert error.kind == NO_PROFILE
    assert "mounted" in error.hint


def test_default_profile_without_a_sign_in_still_needs_a_login(aws_config: Path) -> None:
    aws_config.write_text(SSO_PROFILE.format(name="default"))
    error = _error()
    assert error.kind == NEEDS_LOGIN
    assert "aws sso login" in error.hint


def test_an_empty_aws_profile_as_compose_passes_it_is_no_profile(aws_config: Path, monkeypatch) -> None:
    import os

    from collector.aws.sessions import make_sessions

    _two_accounts(aws_config)
    monkeypatch.setenv("AWS_PROFILE", "")
    sessions = make_sessions("local", None, profile="")
    assert "AWS_PROFILE" not in os.environ
    assert sessions.account_ids() == ["111111111111", "222222222222"]


# -- the notice for one account picked by a profile --------------------------
KEYS = "aws_access_key_id = placeholder\naws_secret_access_key = placeholder\n"
CHOSEN, DEFAULT = "one-account-chosen-profile", "one-account-default-profile"


@pytest.fixture
def opens_first_account(monkeypatch) -> None:
    monkeypatch.setattr(LocalSessions, "current", lambda _self: AccountSession(None, "111111111111", "example"))


def _notes(sessions) -> list[str]:
    report = RunReport("aws", sessions.mode, modes.SCAN)
    modes._ids(sessions, report)
    assert [a["level"] for a in report.to_dict()["alerts"]] == ["info"] * len(report.notes)
    return report.notes


@pytest.mark.parametrize("profile, credentials, kind, reason", [
    ("example-a", "", CHOSEN, "AWS_PROFILE is set"),
    ("", f"[default]\n{KEYS}", DEFAULT, "the default profile has credentials"),
])
def test_one_account_because_of_a_profile_is_noted_and_logged(
    aws_config: Path, opens_first_account, caplog, profile, credentials, kind, reason,
) -> None:
    _two_accounts(aws_config)
    (aws_config.parent / "credentials").write_text(credentials)
    with caplog.at_level("INFO"):
        assert _notes(LocalSessions(None, profile)) == [kind]
    assert reason in caplog.text and "list the accounts" in caplog.text


def test_a_profile_with_credentials_and_no_account_may_be_another_one(aws_config: Path, opens_first_account) -> None:
    aws_config.write_text(SSO_PROFILE.format(name="profile example-a"))
    assert _notes(LocalSessions(None, "example-a")) == []
    (aws_config.parent / "credentials").write_text(f"[example-c]\n{KEYS}")
    assert _notes(LocalSessions(None, "example-a")) == [CHOSEN]


def test_the_only_profile_leaves_nothing_out(aws_config: Path, opens_first_account) -> None:
    (aws_config.parent / "credentials").write_text(f"[default]\n{KEYS}")
    assert _notes(LocalSessions(None)) == []


def test_no_note_with_a_list_every_account_or_server_mode(aws_config: Path, opens_first_account) -> None:
    _two_accounts(aws_config)
    assert _notes(LocalSessions(["111111111111"], "example-a")) == []
    assert _notes(LocalSessions(None)) == []
    assert _notes(ServerSessions(["111111111111"], "ReadOnly")) == []


def test_no_note_when_the_profile_does_not_open(aws_config: Path) -> None:
    _two_accounts(aws_config)
    report = RunReport("aws", "local", modes.SCAN)
    assert modes._ids(LocalSessions(None, "example-x"), report) == []
    assert report.notes == []
