"""Sign-in to SSO sessions from the map: device authorization, cache, status. No AWS."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path

import boto3
import pytest
from botocore import UNSIGNED
from botocore.config import Config
from botocore.stub import Stubber

from collector.aws import sso_login
from collector.aws.sso_login import SsoSession

SESSION = SsoSession("example", "https://example.invalid/start", "eu-central-1", ("sso:account:access",), "example-a")
SECRETS = ("placeholder-access-token", "placeholder-refresh-token", "placeholder-client-secret", "placeholder-device-code")


class Clock:
    def __init__(self) -> None:
        self.t = 1_000.0

    def now(self) -> float:
        return self.t

    def sleep(self, seconds: float) -> None:
        self.t += seconds


def _stubbed(monkeypatch, responses) -> Stubber:
    client = boto3.client("sso-oidc", region_name="eu-central-1", config=Config(signature_version=UNSIGNED))
    stub = Stubber(client)
    stub.add_response(
        "register_client",
        {"clientId": "placeholder-client-id", "clientSecret": "placeholder-client-secret", "clientSecretExpiresAt": 2_000_000_000},
        {"clientName": "kladograph", "clientType": "public", "scopes": ["sso:account:access"]},
    )
    stub.add_response(
        "start_device_authorization",
        {
            "deviceCode": "placeholder-device-code",
            "userCode": "ABCD-EFGH",
            "verificationUri": "https://example.invalid/device",
            "verificationUriComplete": "https://example.invalid/device?user_code=ABCD-EFGH",
            "expiresIn": 600,
            "interval": 5,
        },
    )
    for kind, value in responses:
        if kind == "error":
            stub.add_client_error("create_token", service_error_code=value, http_status_code=400)
        else:
            stub.add_response("create_token", value)
    stub.activate()
    monkeypatch.setattr(sso_login.boto3, "client", lambda *_a, **_k: client)
    return stub


def test_approved_sign_in_writes_the_cli_cache_and_publishes_no_secret(monkeypatch, tmp_path: Path) -> None:
    _stubbed(
        monkeypatch,
        [
            ("error", "AuthorizationPendingException"),
            ("ok", {"accessToken": "placeholder-access-token", "expiresIn": 28800, "refreshToken": "placeholder-refresh-token", "tokenType": "Bearer"}),
        ],
    )
    clock = Clock()
    published: list[list[dict]] = []
    done = sso_login.sign_in([SESSION], published.append, 600, directory=str(tmp_path), sleep=clock.sleep, now=clock.now)

    assert done == {"example"}
    assert published[0] == [
        {"ssoSession": "example", "url": "https://example.invalid/device?user_code=ABCD-EFGH", "userCode": "ABCD-EFGH", "expiresAt": 1_600_000}
    ]
    assert published[-1] == []
    assert not any(secret in json.dumps(published) for secret in SECRETS)

    # The file the AWS CLI and botocore read: sha1 of the session name.
    cached = json.loads((tmp_path / f"{hashlib.sha1(b'example').hexdigest()}.json").read_text())
    assert cached["startUrl"] == SESSION.start_url
    assert cached["region"] == "eu-central-1"
    assert cached["accessToken"] == "placeholder-access-token"
    assert cached["refreshToken"] == "placeholder-refresh-token"
    assert cached["clientId"] == "placeholder-client-id"
    assert cached["expiresAt"].endswith("Z")


def test_no_answer_stops_waiting_and_carries_on(monkeypatch, tmp_path: Path) -> None:
    _stubbed(monkeypatch, [("error", "AuthorizationPendingException")] * 3)
    clock = Clock()
    published: list[list[dict]] = []
    done = sso_login.sign_in([SESSION], published.append, 15, directory=str(tmp_path), sleep=clock.sleep, now=clock.now)
    assert done == set()
    assert published[-1] == []
    assert not list(tmp_path.iterdir())


@pytest.mark.parametrize("code", ["AccessDeniedException", "ExpiredTokenException"])
def test_a_denied_or_expired_code_ends_the_sign_in(monkeypatch, tmp_path: Path, code: str) -> None:
    _stubbed(monkeypatch, [("error", code)])
    clock = Clock()
    published: list[list[dict]] = []
    assert sso_login.sign_in([SESSION], published.append, 600, directory=str(tmp_path), sleep=clock.sleep, now=clock.now) == set()
    assert published[-1] == []


def test_sessions_come_from_the_profiles_in_the_config(tmp_path: Path, monkeypatch) -> None:
    config = tmp_path / "config"
    config.write_text(
        "[sso-session example-b]\nsso_start_url = https://example.invalid/b\nsso_region = us-east-1\n"
        "sso_registration_scopes = sso:account:access\n"
        "[sso-session example-a]\nsso_start_url = https://example.invalid/a\nsso_region = eu-central-1\n"
        "[profile one]\nsso_session = example-a\nsso_account_id = 111111111111\nsso_role_name = ReadOnly\n"
        "[profile two]\nsso_session = example-b\nsso_account_id = 222222222222\nsso_role_name = ReadOnly\n"
        "[profile three]\nsso_session = example-a\nsso_account_id = 333333333333\nsso_role_name = ReadOnly\n"
        "[profile saml]\nregion = eu-central-1\n",
        encoding="utf-8",
    )
    monkeypatch.setenv("AWS_CONFIG_FILE", str(config))
    found = sso_login.sso_sessions(["one", "two", "three", "saml"])
    assert sorted(found) == ["example-a", "example-b"]
    assert found["example-b"].scopes == ("sso:account:access",)
    assert found["example-a"].region == "eu-central-1"
    # No token cached for it: it needs a sign-in.
    monkeypatch.setenv("HOME", str(tmp_path))
    assert sso_login.needs_login(found["example-a"])


def test_a_cycle_signs_in_only_expired_sessions_and_merges_the_status(tmp_path: Path, monkeypatch) -> None:
    from collector.aws import modes
    from collector.aws.sessions import LocalSessions
    from common.config import Settings

    config = tmp_path / "config"
    config.write_text(
        "[sso-session example-a]\nsso_start_url = https://example.invalid/a\nsso_region = eu-central-1\n"
        "[sso-session example-b]\nsso_start_url = https://example.invalid/b\nsso_region = us-east-1\n"
        "[profile one]\nsso_session = example-a\nsso_account_id = 111111111111\nsso_role_name = ReadOnly\n"
        "[profile two]\nsso_session = example-b\nsso_account_id = 222222222222\nsso_role_name = ReadOnly\n"
        "[profile other]\nsso_session = example-b\nsso_account_id = 333333333333\nsso_role_name = ReadOnly\n",
        encoding="utf-8",
    )
    monkeypatch.setenv("AWS_CONFIG_FILE", str(config))
    local = LocalSessions(["111111111111", "222222222222"])
    assert local.login_profiles() == ["one", "two"]

    monkeypatch.setattr(sso_login, "needs_login", lambda s: s.name == "example-b")
    started: list[str] = []

    def fake_sign_in(sessions, publish, wait):
        started.extend(s.name for s in sessions)
        publish([{"ssoSession": "example-b", "url": "https://example.invalid/device", "userCode": "ABCD-EFGH", "expiresAt": 1}])
        return set()

    monkeypatch.setattr(sso_login, "sign_in", fake_sign_in)
    stored = {"provider": "aws", "updatedAt": 5, "accounts": [{"accountId": "222222222222", "state": "needs_login"}], "missingOwners": []}
    written: list[dict] = []
    monkeypatch.setattr(modes.collector_status, "read_status", lambda _p: stored)
    monkeypatch.setattr(modes.collector_status, "write_status", lambda _p, body: written.append(body))

    modes.sign_in_expired(local, Settings(AWS_SSO_LOGIN_WAIT_SECONDS=600), publish=True)
    assert started == ["example-b"]
    assert written[0]["accounts"] == stored["accounts"]
    assert written[0]["pendingLogins"][0]["ssoSession"] == "example-b"
    assert "provider" not in written[0] and "updatedAt" not in written[0]

    started.clear()
    modes.sign_in_expired(local, Settings(AWS_SSO_LOGIN_WAIT_SECONDS=0), publish=True)
    assert started == []
