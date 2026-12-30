"""Direct Connect secrets are never parsed, and no IAM policy asks for more of them."""
from __future__ import annotations

import json
import logging
from fnmatch import fnmatchcase
from pathlib import Path

import pytest
from botocore import xform_name

from collector.aws import response_filter
from collector.aws.response_filter import PARSED_MEMBERS, ResponseFilterError, filter_client, response_structures

from canary import MARKER, REGION, Aws

IAM = Path(__file__).resolve().parents[2] / "deploy/iam"
KEPT = PARSED_MEMBERS["directconnect"]
SECRET_MEMBERS = {
    "authKey", "customerRouterConfig", "macSecKeys", "ckn", "secretARN", "encryptionMode", "loa", "loaContent",
}
# Both return a router configuration or a letter of authorization, and nothing the map needs.
FORBIDDEN_ACTIONS = ("directconnect:DescribeRouterConfiguration", "directconnect:DescribeLoa")

# Long enough for every id Direct Connect checks the length of.
PARAMETER = "placeholder-" * 2


@pytest.fixture
def aws(monkeypatch, tmp_path) -> Aws:
    monkeypatch.delenv("AWS_PROFILE", raising=False)
    monkeypatch.setenv("AWS_CONFIG_FILE", str(tmp_path / "none"))
    return Aws()


def _call(client, model, operation: str) -> dict:
    """Any call, with a placeholder for each parameter it requires."""
    shape = model.operation_model(operation).input_shape
    needed = {
        name: [PARAMETER] if shape.members[name].type_name == "list" else PARAMETER
        for name in (shape.required_members if shape else [])
    }
    answer = getattr(client, xform_name(operation))(**needed)
    answer.pop("ResponseMetadata")
    return answer


def _read_operations(model) -> list[str]:
    return [name for name in model.operation_names if name.startswith(("Describe", "List"))]


def _keys(value) -> set[str]:
    if isinstance(value, dict):
        return set(value).union(*map(_keys, value.values()))
    return set().union(*map(_keys, value)) if isinstance(value, list) else set()


def test_no_secret_member_is_listed() -> None:
    assert not SECRET_MEMBERS & set().union(*KEPT.values())


def test_every_listed_member_exists_in_the_model(aws: Aws) -> None:
    # A botocore upgrade that renames one would silently empty that field.
    found = {shape.name: set(shape.members) for shape in response_structures(aws.direct_connect)}
    assert {name: keep - found.get(name, set()) for name, keep in KEPT.items() if keep - found.get(name, set())} == {}


def test_the_stub_really_sends_the_secrets(aws: Aws) -> None:
    # Without the filter the parser returns them, nested BGP peers included.
    client = aws.boto.client("directconnect", region_name=REGION)
    interface = client.describe_virtual_interfaces()["virtualInterfaces"][0]
    assert MARKER in interface["authKey"]
    assert MARKER in interface["customerRouterConfig"]
    assert MARKER in interface["bgpPeers"][0]["authKey"]
    assert MARKER in client.describe_connections()["connections"][0]["macSecKeys"][0]["ckn"]


def test_no_direct_connect_call_returns_a_secret(aws: Aws, caplog) -> None:
    client = aws.session().client("directconnect", REGION)
    operations = _read_operations(aws.direct_connect)
    assert "DescribeVirtualInterfaces" in operations and "DescribeLoa" in operations
    for operation in operations:
        answer = _call(client, aws.direct_connect, operation)
        assert MARKER in aws.sent[-1].decode("utf-8", "replace"), operation
        assert MARKER not in repr(answer), operation
        assert not _keys(answer) & (SECRET_MEMBERS | {"addedLater"}), operation


def test_the_listed_members_are_parsed(aws: Aws) -> None:
    client = aws.session().client("directconnect", REGION)
    interface = client.describe_virtual_interfaces()["virtualInterfaces"][0]
    assert set(interface) == KEPT["VirtualInterface"]
    assert set(interface["bgpPeers"][0]) == KEPT["BGPPeer"]
    lag = client.describe_lags()["lags"][0]
    assert set(lag) == KEPT["Lag"]
    assert set(lag["connections"][0]) == KEPT["Connection"]
    gateways = client.describe_direct_connect_gateways()["directConnectGateways"]
    assert set(gateways[0]) == KEPT["DirectConnectGateway"]
    association = client.describe_direct_connect_gateway_associations()["directConnectGatewayAssociations"][0]
    assert set(association) == KEPT["DirectConnectGatewayAssociation"]
    assert set(association["associatedGateway"]) == KEPT["AssociatedGateway"]
    assert set(association["associatedCoreNetwork"]) == KEPT["AssociatedCoreNetwork"]


def test_a_second_client_of_the_session_is_filtered_too(aws: Aws) -> None:
    for region in (REGION, "eu-central-1"):
        client = aws.session().client("directconnect", region)
        assert MARKER not in repr(client.describe_virtual_interfaces())


def test_a_client_that_is_not_filtered_is_refused(aws: Aws) -> None:
    client = aws.boto.client("directconnect", region_name=REGION)
    # It has read its members already, so cutting the model down comes too late.
    client.describe_virtual_interfaces()
    with pytest.raises(ResponseFilterError):
        filter_client("directconnect", client)


def test_other_services_are_not_filtered(aws: Aws) -> None:
    client = aws.boto.client("ec2", region_name=REGION)
    before = len(client.meta.service_model.shape_for("VpnConnection").members)
    assert filter_client("ec2", client) is client
    assert len(client.meta.service_model.shape_for("VpnConnection").members) == before
    assert set(response_filter.PARSED_MEMBERS) == {"directconnect"}


@pytest.mark.parametrize("level", ["DEBUG", "debug", "INFO", "NOTSET"])
def test_no_botocore_logger_reaches_debug(aws: Aws, level: str, monkeypatch, caplog) -> None:
    from collector import __main__ as cli

    root, core = logging.getLogger(), logging.getLogger("botocore")
    saved = root.level, core.level
    monkeypatch.setattr("sys.argv", ["collector", "--once", "--log-level", level])
    monkeypatch.setattr(cli.scheduler, "run_once", lambda *_a, **_k: None)
    monkeypatch.setattr(cli.signal, "signal", lambda *_a: None)
    try:
        cli.main()
        # basicConfig keeps an existing root handler's level, as pytest installs one.
        root.setLevel(level.upper())
        # An unfiltered client, so only the log level keeps the body out.
        aws.boto.client("directconnect", region_name=REGION).describe_virtual_interfaces()
        names = [n for n in logging.root.manager.loggerDict if n == "botocore" or n.startswith("botocore.")]
        assert "botocore.parsers" in names
        assert [n for n in names if logging.getLogger(n).isEnabledFor(logging.DEBUG)] == []
        assert MARKER not in caplog.text
    finally:
        root.setLevel(saved[0])
        core.setLevel(saved[1])


def _as_list(value) -> list:
    return value if isinstance(value, list) else [value]


def _granted(policy: dict, action: str) -> bool:
    """Whether a statement allows ``action``, by name or by wildcard."""
    for statement in _as_list(policy["Statement"]):
        if statement["Effect"] != "Allow":
            continue
        # NotAction allows everything it does not name.
        if "NotAction" in statement:
            return True
        if any(fnmatchcase(action.lower(), a.lower()) for a in _as_list(statement["Action"])):
            return True
    return False


@pytest.mark.parametrize("path", sorted(IAM.glob("**/*.json")), ids=lambda p: p.name)
@pytest.mark.parametrize("action", FORBIDDEN_ACTIONS)
def test_no_policy_grants_a_call_that_returns_secrets(path: Path, action: str) -> None:
    assert not _granted(json.loads(path.read_text(encoding="utf-8")), action)


@pytest.mark.parametrize(
    "action", ["directconnect:DescribeLoa", "directconnect:describe*", "directconnect:*", "*", "directconnect:?escribeLoa"]
)
def test_a_wildcard_counts_as_a_grant(action: str) -> None:
    assert _granted({"Statement": {"Effect": "Allow", "Action": action}}, "directconnect:DescribeLoa")
    assert not _granted({"Statement": [{"Effect": "Allow", "Action": ["ec2:Describe*"]}]}, "directconnect:DescribeLoa")


def test_the_policies_are_found() -> None:
    assert "read-only-role-permissions.json" in {p.name for p in IAM.glob("**/*.json")}
