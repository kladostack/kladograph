"""A denied call keeps its own part of the scan, and is named by its IAM action."""
from __future__ import annotations

import json
from pathlib import Path

import pytest

from collector.aws import permissions
from collector.aws.fetch import collect
from collector.aws.samples import SampleAccountSession

from denied import FailingSession, client_error

ACCOUNT = "111111111111"
REGIONS = ["eu-central-1", "us-east-1"]
POLICY = Path(__file__).resolve().parents[2] / "deploy/iam/read-only-role-permissions.json"


def _session(failing: dict[str, Exception], region: str | None = None) -> FailingSession:
    items = {
        ("eu-central-1", "Vpc"): [{"VpcId": "vpc-1", "CidrBlock": "10.0.0.0/16"}],
        ("eu-central-1", "Subnet"): [{"SubnetId": "subnet-1", "VpcId": "vpc-1", "CidrBlock": "10.0.0.0/24"}],
    }
    return FailingSession(SampleAccountSession(ACCOUNT, ACCOUNT, items), failing, region)


def test_every_action_is_in_the_role_policy() -> None:
    granted = set(json.loads(POLICY.read_text(encoding="utf-8"))["Statement"][0]["Action"])
    # The account alias is read before a scan, and its absence changes only a name.
    assert set(permissions.ACTIONS.values()) == granted - {"iam:ListAccountAliases"}


def test_only_a_refused_call_names_an_action() -> None:
    assert permissions.denied_action(client_error("GetRestApis", "AccessDeniedException")) == "apigateway:GET"
    assert permissions.denied_action(client_error("DescribeVpcs", "RequestLimitExceeded")) is None
    assert permissions.denied_action(TimeoutError()) is None


def test_a_complete_scan_keeps_nothing() -> None:
    topo = collect(_session({}), REGIONS)
    assert (topo.missing_actions, topo.kept_sections, topo.incomplete) == ([], [], [])


def test_a_denied_call_keeps_its_part_in_its_region_and_the_scan_goes_on() -> None:
    failing = {"describe_nat_gateways": client_error("DescribeNatGateways")}
    topo = collect(_session(failing, "eu-central-1"), REGIONS)
    assert topo.missing_actions == ["ec2:DescribeNatGateways"]
    assert topo.kept_sections == ["eu-central-1/nat-gateways"]
    assert topo.incomplete == []
    assert {n.label for n in topo.nodes} >= {"Vpc", "Subnet"}


def test_a_denied_call_also_keeps_the_parts_built_from_it() -> None:
    failing = {"describe_load_balancers": client_error("DescribeLoadBalancers", "AccessDenied")}
    topo = collect(_session(failing, "eu-central-1"), REGIONS)
    assert set(topo.kept_sections) == {
        "eu-central-1/load-balancers", "eu-central-1/rest-apis", "eu-central-1/http-apis",
        "eu-central-1/waf", "shield",
    }


def test_unread_route_tables_leave_the_subnet_routes_unset() -> None:
    topo = collect(_session({"describe_route_tables": client_error("DescribeRouteTables")}), REGIONS)
    subnet = next(n for n in topo.nodes if n.label == "Subnet")
    assert "public" not in subnet.properties and "routes" not in subnet.properties
    assert "eu-central-1/subnets" in topo.kept_sections


@pytest.mark.parametrize("error", [TimeoutError(), client_error("DescribeVpcs", "RequestLimitExceeded")])
def test_any_other_failure_is_incomplete(error: Exception) -> None:
    topo = collect(_session({"describe_vpcs": error}, "eu-central-1"), REGIONS)
    assert topo.incomplete == ["region eu-central-1"]
    assert topo.missing_actions == []
