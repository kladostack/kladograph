"""Owner-first ordering, missing owners, and session classification. No AWS."""
from __future__ import annotations

from typing import Any

import pytest
from botocore.exceptions import ClientError, NoCredentialsError, SSOTokenLoadError

from collector.aws import sessions as sess
from collector.aws.run import AccountRun, RunReport
from collector.aws.sessions import DENIED, NEEDS_LOGIN, NO_PROFILE, OK, SessionError

REGIONS = ["eu-central-1"]


class FakeEc2:
    def __init__(self, tgws: list[dict[str, Any]]) -> None:
        self.tgws = tgws

    def can_paginate(self, _method: str) -> bool:
        return False

    def describe_transit_gateways(self, **_kw: Any) -> dict[str, Any]:
        return {"TransitGateways": self.tgws}


class FakeSession:
    def __init__(self, account_id: str, tgws: list[dict[str, Any]]) -> None:
        self.account_id = account_id
        self.account_name = account_id
        self._tgws = tgws

    def client(self, service: str, _region: str) -> FakeEc2:
        assert service == "ec2"
        return FakeEc2(self._tgws)


class FakeSessions:
    mode = "server"

    def __init__(self, tgws: dict[str, list[tuple[str, str]]], broken: dict[str, str] | None = None) -> None:
        # account -> [(tgwId, ownerId)] it can see
        self.tgws = tgws
        self.broken = broken or {}

    def account_ids(self) -> list[str]:
        return list(self.tgws)

    def session_for(self, account_id: str) -> FakeSession:
        if account_id in self.broken:
            raise SessionError(account_id, self.broken[account_id], "log in")
        visible = self.tgws.get(account_id)
        if visible is None:
            raise SessionError(account_id, NO_PROFILE, "no profile")
        return FakeSession(
            account_id, [{"TransitGatewayId": t, "OwnerId": o} for t, o in visible]
        )


def _run(sessions: FakeSessions, ids: list[str], has_rt=lambda _t: False) -> tuple[list[str], RunReport]:
    order: list[str] = []
    report = RunReport("aws", sessions.mode, "scan")
    AccountRun(sessions, REGIONS, lambda s: order.append(s.account_id), report, has_route_tables=has_rt).run(ids)
    return order, report


def test_shared_account_listed_first_collects_its_owner_first() -> None:
    sessions = FakeSessions(
        {
            "222222222222": [("tgw-a", "111111111111")],
            "333333333333": [("tgw-a", "111111111111")],
            "111111111111": [("tgw-a", "111111111111")],
        }
    )
    order, report = _run(sessions, ["222222222222", "333333333333", "111111111111"])
    assert order == ["111111111111", "222222222222", "333333333333"]
    assert not report.missing_owners
    assert all(row["state"] == OK for row in report.accounts.values())


def test_two_owners_and_an_owner_outside_the_list() -> None:
    sessions = FakeSessions(
        {
            "333333333333": [("tgw-a", "111111111111"), ("tgw-b", "222222222222")],
            "111111111111": [("tgw-a", "111111111111")],
            "222222222222": [("tgw-b", "222222222222")],
        }
    )
    order, _ = _run(sessions, ["333333333333"])
    assert order == ["111111111111", "222222222222", "333333333333"]


def test_owner_with_route_tables_already_in_the_graph_is_not_pulled_forward() -> None:
    sessions = FakeSessions({"222222222222": [("tgw-a", "111111111111")], "111111111111": []})
    order, _ = _run(sessions, ["222222222222", "111111111111"], has_rt=lambda _t: True)
    assert order == ["222222222222", "111111111111"]


@pytest.mark.parametrize("kind", [NEEDS_LOGIN, DENIED])
def test_unreachable_owner_is_reported_and_the_scan_continues(kind: str) -> None:
    sessions = FakeSessions(
        {"222222222222": [("tgw-a", "111111111111")], "444444444444": []},
        broken={"111111111111": kind},
    )
    order, report = _run(sessions, ["222222222222", "444444444444"])
    assert order == ["222222222222", "444444444444"]
    assert report.missing_owners == {
        "tgw-a": {"tgwId": "tgw-a", "ownerAccountId": "111111111111", "sharedInto": ["222222222222"]}
    }
    assert report.accounts["111111111111"]["state"] == kind
    assert report.accounts["111111111111"]["warn"] is True


def test_owners_sharing_with_each_other_do_not_loop() -> None:
    sessions = FakeSessions(
        {
            "111111111111": [("tgw-b", "222222222222")],
            "222222222222": [("tgw-a", "111111111111")],
        }
    )
    order, report = _run(sessions, ["111111111111", "222222222222"])
    assert sorted(order) == ["111111111111", "222222222222"]
    assert not report.missing_owners


def test_a_failing_account_is_recorded_and_the_rest_run() -> None:
    sessions = FakeSessions({"111111111111": [], "222222222222": []})
    report = RunReport("aws", "server", "scan")
    seen: list[str] = []

    def handle(session: FakeSession) -> None:
        if session.account_id == "111111111111":
            raise RuntimeError("boom")
        seen.append(session.account_id)

    AccountRun(sessions, REGIONS, handle, report).run(["111111111111", "222222222222"])
    assert seen == ["222222222222"]
    assert report.accounts["111111111111"]["state"] == "failed"
    assert "boom" not in str(report.to_dict())


def test_local_no_profile_is_quiet() -> None:
    sessions = FakeSessions({})
    sessions.mode = "local"
    _, report = _run(sessions, ["111111111111"])
    assert report.accounts["111111111111"]["state"] == NO_PROFILE
    assert report.accounts["111111111111"]["warn"] is False


def _client_error(code: str) -> ClientError:
    return ClientError({"Error": {"Code": code, "Message": "x"}}, "GetCallerIdentity")


@pytest.mark.parametrize(
    ("exc", "kind"),
    [
        (SSOTokenLoadError(error_msg="expired"), NEEDS_LOGIN),
        (NoCredentialsError(), NEEDS_LOGIN),
        (_client_error("ExpiredToken"), NEEDS_LOGIN),
        (_client_error("AccessDenied"), DENIED),
        (_client_error("Throttling"), "failed"),
        (_client_error("UnauthorizedException"), NEEDS_LOGIN),
        (_client_error("ForbiddenException"), DENIED),
    ],
)
def test_error_kinds(exc: Exception, kind: str) -> None:
    assert sess._error_kind(exc) == kind


def test_local_profiles_are_matched_from_the_config_file(tmp_path, monkeypatch) -> None:
    config = tmp_path / "config"
    config.write_text(
        "[profile example-sso]\n"
        "sso_session = example\nsso_account_id = 111111111111\nsso_role_name = ReadOnly\n"
        "[profile example-role]\n"
        "role_arn = arn:aws:iam::222222222222:role/ReadOnly\nsource_profile = example-sso\n"
        "[sso-session example]\nsso_start_url = https://example.invalid/start\nsso_region = eu-central-1\n",
        encoding="utf-8",
    )
    monkeypatch.setenv("AWS_CONFIG_FILE", str(config))
    monkeypatch.setenv("AWS_SHARED_CREDENTIALS_FILE", str(tmp_path / "none"))
    local = sess.LocalSessions(["111111111111", "222222222222", "333333333333"])
    assert local._profile_for("111111111111") == "example-sso"
    assert local._profile_for("222222222222") == "example-role"
    # One login per sso-session covers every profile in it.
    assert local._login_hint("example-sso") == "aws sso login --sso-session example"
    assert "SAML" in local._login_hint("example-role")
    assert "role ReadOnly" in local._hint(DENIED, "example-sso")
    assert local._sso_session == {"example-sso": "example"}


def test_session_errors_carry_the_sso_session_and_cause(tmp_path, monkeypatch, caplog) -> None:
    config = tmp_path / "config"
    config.write_text(
        "[profile example-a]\nsso_session = example\nsso_account_id = 111111111111\nsso_role_name = ReadOnly\n"
        "[sso-session example]\nsso_start_url = https://example.invalid/start\nsso_region = eu-central-1\n",
        encoding="utf-8",
    )
    monkeypatch.setenv("AWS_CONFIG_FILE", str(config))
    monkeypatch.setenv("AWS_SHARED_CREDENTIALS_FILE", str(tmp_path / "none"))
    local = sess.LocalSessions(["111111111111"])

    class Sts:
        def get_caller_identity(self):
            raise ClientError(
                {"Error": {"Code": "ForbiddenException", "Message": "secret-looking text"}}, "GetRoleCredentials"
            )

    monkeypatch.setattr(sess.boto3.session.Session, "client", lambda self, *_a, **_k: Sts())
    report = RunReport("aws", "local", "scan")
    with caplog.at_level("WARNING"):
        AccountRun(local, REGIONS, lambda _s: None, report, resolve_owners=False).run(["111111111111"])
    row = report.accounts["111111111111"]
    assert row["state"] == DENIED
    assert row["ssoSession"] == "example"
    assert "ForbiddenException" in caplog.text
    assert "secret-looking" not in caplog.text
    assert "secret-looking" not in str(report.to_dict())


def test_server_assumes_the_one_role_name_in_every_account() -> None:
    server = sess.ServerSessions.__new__(sess.ServerSessions)
    server.role_name = "NetworkMapReadOnly"
    assert server._role_arn("111111111111") == "arn:aws:iam::111111111111:role/NetworkMapReadOnly"
    assert server._role_arn("222222222222") == "arn:aws:iam::222222222222:role/NetworkMapReadOnly"


def test_server_mode_needs_an_accounts_file() -> None:
    with pytest.raises(SystemExit):
        sess.make_sessions("server", None, role_name="NetworkMapReadOnly")
    assert sess.make_sessions("server", ["111111111111"], role_name="").role_name == ""
    with pytest.raises(SystemExit):
        sess.make_sessions("cloud", None)


def test_server_checks_its_own_identity_once(monkeypatch) -> None:
    accounts = ["111111111111", "222222222222"]
    server = sess.ServerSessions.__new__(sess.ServerSessions)
    server.accounts = accounts
    server.role_name = "Example"
    server._base_account = None
    server._base_error = None
    calls: list[int] = []

    class Sts:
        def get_caller_identity(self):
            calls.append(1)
            raise NoCredentialsError()

    class Base:
        def client(self, _name):
            return Sts()

    server._base = Base()
    for account_id in accounts:
        with pytest.raises(SessionError) as exc:
            server.session_for(account_id)
        assert exc.value.kind == NEEDS_LOGIN
        assert exc.value.account_id == account_id
    assert len(calls) == 1


def _server_with_identity(arn: str) -> tuple[sess.ServerSessions, list[str]]:
    server = sess.ServerSessions.__new__(sess.ServerSessions)
    server.accounts = ["111111111111", "222222222222"]
    server.role_name = "Example"
    server.region = None
    server._base_account = None
    server._base_role = None
    server._base_error = None
    assumed: list[str] = []

    class Sts:
        def get_caller_identity(self):
            return {"Account": "111111111111", "Arn": arn}

    class Base:
        def client(self, _name):
            return Sts()

    server._base = Base()
    server._assumed = lambda role_arn: (assumed.append(role_arn), Base())[1]
    return server, assumed


def test_server_uses_its_own_identity_when_it_already_is_the_role(monkeypatch) -> None:
    monkeypatch.setattr(sess, "_resolve_account_alias", lambda _s: "")
    server, assumed = _server_with_identity(
        "arn:aws:sts::111111111111:assumed-role/Example/botocore-session-1"
    )
    own = server.session_for("111111111111")
    assert own.boto_session is server._base
    assert assumed == []
    server.session_for("222222222222")
    assert assumed == ["arn:aws:iam::222222222222:role/Example"]


def test_server_assumes_the_role_when_the_identity_is_another_role(monkeypatch) -> None:
    monkeypatch.setattr(sess, "_resolve_account_alias", lambda _s: "")
    server, assumed = _server_with_identity(
        "arn:aws:sts::111111111111:assumed-role/kladograph-collector/botocore-session-1"
    )
    server.session_for("111111111111")
    assert assumed == ["arn:aws:iam::111111111111:role/Example"]


def test_server_with_no_role_name_reads_only_its_own_account(monkeypatch) -> None:
    monkeypatch.setattr(sess, "_resolve_account_alias", lambda _s: "")
    server, assumed = _server_with_identity(
        "arn:aws:sts::111111111111:assumed-role/ExampleReadOnly/botocore-session-1"
    )
    server.role_name = ""
    own = server.session_for("111111111111")
    assert own.boto_session is server._base
    with pytest.raises(SessionError) as exc:
        server.session_for("222222222222")
    assert exc.value.kind == sess.DENIED
    assert "111111111111" in exc.value.hint
    assert assumed == []
