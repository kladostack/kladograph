"""Network ACLs, security groups, and prefix lists. No AWS and no Memgraph."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from collector.aws import permissions
from collector.aws import security_groups as sg
from collector.aws.fetch import collect
from collector.aws.sample_fields import INTERFACE_SERVICES, interface_service, safe_item
from collector.aws.samples import SampleAccountSession, SampleSink, load_sample_session
from common.config import get_settings

from denied import FailingSession, client_error

ACCOUNT, OTHER = "111111111111", "222222222222"
REGION = "eu-central-1"
POLICY = Path(__file__).resolve().parents[2] / "deploy/iam/read-only-role-security-rules.json"
LABELS = {"NetworkAcl", "SecurityGroup", "PrefixList"}
PRIVATE = "placeholder-private"
UUID = "00000000-0000-4000-8000-000000000000"


def _items() -> dict[tuple[str, str], list[dict[str, Any]]]:
    return {
        (REGION, "Vpc"): [{"VpcId": "vpc-1", "CidrBlock": "10.0.0.0/16"}, {"VpcId": "vpc-2", "CidrBlock": "10.1.0.0/16"}],
        (REGION, "Subnet"): [{"SubnetId": "subnet-1", "VpcId": "vpc-1", "CidrBlock": "10.0.0.0/24"}],
        (REGION, "NetworkAcl"): [{
            "NetworkAclId": "acl-1", "VpcId": "vpc-1", "IsDefault": True, "OwnerId": ACCOUNT,
            "Associations": [{"SubnetId": "subnet-1", "NetworkAclId": "acl-1"}],
            "Entries": [
                {"RuleNumber": 100, "RuleAction": "allow", "Egress": False, "Protocol": "6", "CidrBlock": "10.0.0.0/8",
                 "PortRange": {"From": 443, "To": 443}},
                {"RuleNumber": 32767, "RuleAction": "deny", "Egress": False, "Protocol": "-1", "CidrBlock": "0.0.0.0/0"},
            ],
        }],
        (REGION, "SecurityGroup"): [
            {"GroupId": "sg-web", "GroupName": "web", "VpcId": "vpc-1", "OwnerId": ACCOUNT,
             "IpPermissions": [
                 {"IpProtocol": "tcp", "FromPort": 443, "ToPort": 443,
                  "IpRanges": [{"CidrIp": "0.0.0.0/0", "Description": "Everyone"}],
                  "Ipv6Ranges": [{"CidrIpv6": "::/0"}],
                  "PrefixListIds": [{"PrefixListId": "pl-1"}],
                  "UserIdGroupPairs": [{"GroupId": "sg-far", "UserId": OTHER, "PeeringStatus": "active"}]}],
             "IpPermissionsEgress": [
                 {"IpProtocol": "tcp", "FromPort": 5432, "ToPort": 5432,
                  "UserIdGroupPairs": [{"GroupId": "sg-db", "UserId": ACCOUNT}]}]},
            {"GroupId": "sg-db", "GroupName": "db", "VpcId": "vpc-1", "OwnerId": ACCOUNT,
             "IpPermissions": [], "IpPermissionsEgress": []},
        ],
        (REGION, "SecurityGroupVpcAssociation"): [
            {"GroupId": "sg-db", "VpcId": "vpc-2", "State": "associated"},
            {"GroupId": "sg-web", "VpcId": "vpc-2", "State": "disassociated"}],
        (REGION, "NetworkInterface"): [
            {"NetworkInterfaceId": "eni-2", "SubnetId": "subnet-1", "InterfaceType": "interface",
             "Description": "RDSNetworkInterface", "Groups": [{"GroupId": "sg-db"}]},
            {"NetworkInterfaceId": "eni-1", "SubnetId": "subnet-1", "InterfaceType": "interface",
             "Attachment": {"InstanceId": "i-1"}, "Groups": [{"GroupId": "sg-db"}, {"GroupId": "sg-web"}]}],
        (REGION, "PrefixList"): [
            {"PrefixListId": "pl-1", "PrefixListName": "offices", "OwnerId": ACCOUNT, "AddressFamily": "IPv4"},
            {"PrefixListId": "pl-unused", "PrefixListName": "unused", "OwnerId": ACCOUNT}],
        (REGION, "PrefixListEntries"): [
            {"PrefixListId": "pl-1", "Entries": [{"Cidr": "203.0.113.0/24", "Description": "Office"}]},
            {"PrefixListId": "pl-unused", "Entries": [{"Cidr": "198.51.100.0/24"}]}],
    }


@pytest.fixture(autouse=True)
def flag(monkeypatch):
    """COLLECT_SECURITY_RULES for one test, on unless the test turns it off."""

    def turn(value: str | None) -> None:
        if value is None:
            monkeypatch.delenv("COLLECT_SECURITY_RULES", raising=False)
        else:
            monkeypatch.setenv("COLLECT_SECURITY_RULES", value)
        get_settings.cache_clear()

    turn("true")
    yield turn
    monkeypatch.undo()
    get_settings.cache_clear()


def _collect(failing: dict[str, Exception] | None = None, sink: Any = None):
    session = SampleAccountSession(ACCOUNT, ACCOUNT, _items())
    return collect(FailingSession(session, failing or {}), [REGION], sink)


def _node(topo, label: str, node_id: str) -> dict[str, Any]:
    return next(n.properties for n in topo.nodes if n.label == label and n.id == f"{ACCOUNT}::{node_id}")


def _edges(topo, rel: str) -> dict[tuple[str, str], dict[str, Any]]:
    return {(e.from_id.split("::")[-1], e.to_id.split("::")[-1]): e.properties for e in topo.edges if e.type == rel}


# -- the flag ----------------------------------------------------------------
def test_the_optional_policy_grants_exactly_the_calls_the_flag_adds() -> None:
    statement = json.loads(POLICY.read_text(encoding="utf-8"))["Statement"]
    assert len(statement) == 1
    assert set(permissions.SECURITY_RULE_ACTIONS.values()) == set(statement[0]["Action"])
    assert not set(permissions.SECURITY_RULE_ACTIONS) & set(permissions.ACTIONS)


@pytest.mark.parametrize("value", [None, "false"])
def test_without_the_flag_no_call_is_made(flag, value) -> None:
    flag(value)
    calls = ("describe_network_acls", "describe_security_groups", "describe_security_group_vpc_associations",
             "describe_network_interfaces", "describe_managed_prefix_lists", "get_managed_prefix_list_entries")
    topo = _collect({name: AssertionError(name) for name in calls})
    assert topo.incomplete == [] and topo.missing_actions == []
    assert not {n.label for n in topo.nodes} & LABELS
    assert not {e.type for e in topo.edges} & {"USES_SECURITY_GROUP", "USES_NETWORK_ACL"}


def test_with_the_flag_both_kinds_are_collected() -> None:
    topo = _collect()
    assert {n.label for n in topo.nodes} >= LABELS
    assert topo.incomplete == [] and topo.missing_actions == []


# -- what is built -----------------------------------------------------------
def test_a_network_acl_has_its_entries_and_its_subnets() -> None:
    topo = _collect()
    entries = _node(topo, "NetworkAcl", "acl-1")["entries"]
    assert [(e["ruleNumber"], e["action"]) for e in entries] == [(100, "allow"), (32767, "deny")]
    assert set(_edges(topo, "HAS_NETWORK_ACL")) == {("vpc-1", "acl-1")}
    assert set(_edges(topo, "USES_NETWORK_ACL")) == {("subnet-1", "acl-1")}


def test_a_rule_is_one_row_per_peer() -> None:
    rows = _node(_collect(), "SecurityGroup", "sg-web")["ingress"]
    traffic = {"protocol": "tcp", "fromPort": 443, "toPort": 443}
    assert rows == [
        {**traffic, "cidr": "0.0.0.0/0", "description": "Everyone"},
        {**traffic, "cidr": "::/0"},
        {**traffic, "prefixListId": "pl-1"},
        # Not a group this account can see, so it is its owner's.
        {**traffic, "groupId": "sg-far", "groupNodeId": f"{OTHER}::sg-far", "groupAccountId": OTHER,
         "peeringStatus": "active"},
    ]


def test_an_empty_rule_list_is_written_so_removed_rules_go() -> None:
    group = _node(_collect(), "SecurityGroup", "sg-db")
    assert group["ingress"] == [] and group["egress"] == []


def test_groups_link_to_vpcs_subnets_groups_and_prefix_lists() -> None:
    topo = _collect()
    assert set(_edges(topo, "HAS_SECURITY_GROUP")) == {("vpc-1", "sg-web"), ("vpc-1", "sg-db"), ("vpc-2", "sg-db")}
    uses = _edges(topo, "USES_SECURITY_GROUP")
    assert uses[("subnet-1", "sg-db")]["users"] == "eni-1|EC2|i-1,eni-2|RDS|"
    assert uses[("subnet-1", "sg-web")]["users"] == "eni-1|EC2|i-1"
    refs = _edges(topo, "REFERENCES")
    assert refs[("sg-web", "sg-db")] == {"ingress": "", "egress": "tcp 5432"}
    assert refs[("sg-web", "sg-far")] == {"ingress": "tcp 443", "egress": ""}
    assert refs[("sg-web", "pl-1")] == {"ingress": "tcp 443", "egress": ""}


def test_only_a_prefix_list_that_a_rule_names_is_stored() -> None:
    topo = _collect()
    assert [n.id for n in topo.nodes if n.label == "PrefixList"] == [f"{ACCOUNT}::pl-1"]
    stored = _node(topo, "PrefixList", "pl-1")
    assert stored["ranges"] == [{"cidr": "203.0.113.0/24", "description": "Office"}]
    assert (stored["entryCount"], stored["openToInternet"]) == (1, False)


def test_a_long_prefix_list_is_cut_but_counted_and_checked_whole() -> None:
    items = _items()
    ranges = [{"Cidr": f"10.{i // 250}.{i % 250}.0/24"} for i in range(sg.MAX_RANGES)]
    items[(REGION, "PrefixListEntries")][0]["Entries"] = [*ranges, {"Cidr": "0.0.0.0/0"}]
    stored = _node(collect(SampleAccountSession(ACCOUNT, ACCOUNT, items), [REGION]), "PrefixList", "pl-1")
    assert len(stored["ranges"]) == sg.MAX_RANGES
    assert stored["entryCount"] == sg.MAX_RANGES + 1
    assert stored["openToInternet"] is True


@pytest.mark.parametrize("row, text", [
    ({"protocol": "-1"}, "all"),
    ({"protocol": "tcp", "fromPort": 443, "toPort": 443}, "tcp 443"),
    ({"protocol": "tcp", "fromPort": 1024, "toPort": 65535}, "tcp 1024-65535"),
    ({"protocol": "icmp", "fromPort": 8, "toPort": -1}, "icmp 8"),
    ({"protocol": "icmp", "fromPort": -1, "toPort": -1}, "icmp"),
    ({"protocol": "50"}, "50"),
])
def test_traffic_text(row, text) -> None:
    assert sg.traffic_text(row) == text


def test_prefix_list_kind() -> None:
    assert [sg.prefix_list_kind(o, ACCOUNT) for o in ("AWS", ACCOUNT, OTHER)] == ["aws", "customer", "shared"]


# -- a call that fails -------------------------------------------------------
@pytest.mark.parametrize("method, operation, kept", [
    ("describe_network_acls", "DescribeNetworkAcls", {"network-acls"}),
    ("describe_security_groups", "DescribeSecurityGroups", {"security-groups", "prefix-lists"}),
    ("describe_security_group_vpc_associations", "DescribeSecurityGroupVpcAssociations", {"security-group-vpcs"}),
    ("describe_network_interfaces", "DescribeNetworkInterfaces", {"network-interfaces"}),
    ("describe_managed_prefix_lists", "DescribeManagedPrefixLists", {"prefix-lists"}),
    ("get_managed_prefix_list_entries", "GetManagedPrefixListEntries", {"prefix-lists"}),
])
def test_a_denied_call_names_its_action_and_keeps_only_its_part(method, operation, kept) -> None:
    topo = _collect({method: client_error(operation)})
    assert topo.missing_actions == [permissions.SECURITY_RULE_ACTIONS[operation]]
    assert set(topo.kept_sections) == {f"{REGION}/{part}" for part in kept}
    assert topo.incomplete == []
    assert {n.label for n in topo.nodes} >= {"Vpc", "Subnet"}


def test_a_prefix_list_without_its_ranges_keeps_its_name() -> None:
    topo = _collect({"get_managed_prefix_list_entries": client_error("GetManagedPrefixListEntries")})
    stored = _node(topo, "PrefixList", "pl-1")
    assert stored["name"] == "offices"
    # Not written, so the ranges of an earlier scan stay.
    assert not {"ranges", "entryCount", "openToInternet"} & set(stored)


def test_any_other_failure_is_incomplete_and_the_rest_goes_on() -> None:
    topo = _collect({"describe_network_acls": TimeoutError()})
    assert topo.incomplete == [f"network-acls {REGION}"]
    assert "SecurityGroup" in {n.label for n in topo.nodes}


# -- who uses an interface ---------------------------------------------------
DESCRIPTIONS = [
    ("ELB app/example-alb/0123456789abcdef", "Load balancer", "example-alb"),
    ("ELB net/example-nlb/0123456789abcdef", "Load balancer", "example-nlb"),
    ("ELB gwy/example-gwlb/0123456789abcdef", "Load balancer", "example-gwlb"),
    ("ELB example-classic", "Load balancer", "example-classic"),
    ("ENI reserved by ELB for subnet", "Load balancer", None),
    ("RDSNetworkInterface", "RDS", None),
    ("ElastiCache example-cache-001", "ElastiCache", "example-cache-001"),
    (f"AWS Lambda VPC ENI-example-orders-{UUID}", "Lambda", "example-orders"),
    ("AWS Lambda VPC ENI-example-orders", "Lambda", "example-orders"),
    ("EFS mount target for fs-0123abcd (fsmt-0123abcd)", "EFS", "fs-0123abcd"),
    ("Mount target fsmt-0123abcd for file system fs-0123abcd", "EFS", "fs-0123abcd"),
    ("VPC Endpoint Interface vpce-0123abcd", "VPC endpoint", "vpce-0123abcd"),
    ("VPC Endpoint Interface: vpce-0123abcd", "VPC endpoint", "vpce-0123abcd"),
    ("Resource Gateway Interface rgw-0123abcd", "Resource gateway", "rgw-0123abcd"),
    ("Amazon EKS example-cluster", "EKS", "example-cluster"),
    ("DMSNetworkInterface", "DMS", None),
    ("RedshiftNetworkInterface", "Redshift", None),
]


def test_every_service_has_a_description_here() -> None:
    seen = {start for start in INTERFACE_SERVICES for text, _, _ in DESCRIPTIONS if text.startswith(start)}
    assert seen == set(INTERFACE_SERVICES)


@pytest.mark.parametrize("text, kind, name", DESCRIPTIONS)
def test_a_description_gives_the_kind_and_the_name(text, kind, name) -> None:
    found = interface_service(text)
    assert found is not None and found[:2] == (kind, name)
    assert sg.interface_owner({"InterfaceType": "interface", "Description": text}) == (kind, name or "")
    # A sample file keeps enough of the text to give the same answer.
    # A Lambda description ends with its id, so nothing follows it.
    rest = "" if kind == "Lambda" else f" {PRIVATE}"
    kept = safe_item("NetworkInterface", {"NetworkInterfaceId": "eni-1", "Description": text + rest})
    assert PRIVATE not in json.dumps(kept) and UUID not in json.dumps(kept)
    assert interface_service(kept["Description"])[:2] == (kind, name)


@pytest.mark.parametrize("eni, owner", [
    ({"InterfaceType": "interface", "Attachment": {"InstanceId": "i-1"}}, ("EC2", "i-1")),
    ({"InterfaceType": "efa", "Attachment": {"InstanceId": "i-1"}}, ("EC2", "i-1")),
    ({"InterfaceType": "interface", "Description": PRIVATE}, ("Other", "")),
    ({}, ("Other", "")),
    ({"InterfaceType": "network_load_balancer", "Description": "ELB net/example-nlb/0123"}, ("Load balancer", "example-nlb")),
    ({"InterfaceType": "transit_gateway", "Description": "text"}, ("Transit gateway", "")),
    ({"InterfaceType": "natGateway"}, ("NAT gateway", "")),
    ({"InterfaceType": "api_gateway_managed"}, ("API Gateway", "")),
    # A type AWS adds later is shown as AWS writes it.
    ({"InterfaceType": "new_type"}, ("new_type", "")),
    ({"InterfaceType": "new_type", "Description": "EFS mount target for fs-0123abcd"}, ("EFS", "fs-0123abcd")),
])
def test_interface_owner(eni, owner) -> None:
    assert sg.interface_owner(eni) == owner


# -- what a file and the graph may hold --------------------------------------
def _private_interface() -> dict[str, Any]:
    return {
        "NetworkInterfaceId": "eni-9", "SubnetId": "subnet-1", "InterfaceType": "interface",
        "Description": f"ElastiCache example-cache {PRIVATE}", "Groups": [{"GroupId": "sg-db", "GroupName": PRIVATE}],
        "Attachment": {"InstanceId": "i-9", "AttachmentId": PRIVATE, "InstanceOwnerId": PRIVATE},
        "MacAddress": PRIVATE, "PrivateDnsName": PRIVATE, "PrivateIpAddress": PRIVATE,
        "PrivateIpAddresses": [{"PrivateIpAddress": PRIVATE, "Association": {"PublicIp": PRIVATE, "PublicDnsName": PRIVATE}}],
        "Ipv6Addresses": [{"Ipv6Address": PRIVATE}], "Association": {"PublicIp": PRIVATE},
        "TagSet": [{"Key": "Name", "Value": PRIVATE}], "RequesterId": PRIVATE,
    }


def test_an_interface_file_holds_no_address_dns_name_mac_or_tag() -> None:
    assert safe_item("NetworkInterface", _private_interface()) == {
        "NetworkInterfaceId": "eni-9", "SubnetId": "subnet-1", "InterfaceType": "interface",
        "Description": "ElastiCache example-cache", "Attachment": {"InstanceId": "i-9"}, "Groups": [{"GroupId": "sg-db"}],
    }


def test_the_graph_holds_no_private_field_of_any_item() -> None:
    items = _items()
    items[(REGION, "NetworkInterface")].append(_private_interface())
    for kind in ("NetworkAcl", "SecurityGroup", "SecurityGroupVpcAssociation", "PrefixList"):
        for item in items[(REGION, kind)]:
            item["AddedLater"] = PRIVATE
    topo = collect(SampleAccountSession(ACCOUNT, ACCOUNT, items), [REGION])
    assert "eni-9|ElastiCache|example-cache" in _edges(topo, "USES_SECURITY_GROUP")[("subnet-1", "sg-db")]["users"]
    assert PRIVATE not in repr(topo.nodes) + repr(topo.edges)


@pytest.mark.parametrize("kind", ["NetworkAcl", "SecurityGroup", "SecurityGroupVpcAssociation", "PrefixList", "PrefixListEntries"])
def test_a_field_added_later_stays_out_of_a_file(kind) -> None:
    item = {**_items()[(REGION, kind)][0], "AddedLater": PRIVATE}
    assert PRIVATE not in json.dumps(safe_item(kind, item))


def test_a_dump_gives_the_same_graph_back(tmp_path: Path) -> None:
    live = _collect(sink=(sink := SampleSink(ACCOUNT, tmp_path)))
    sink.record("Account", ACCOUNT, "global", {"accountId": ACCOUNT, "accountName": ACCOUNT})
    again = collect(load_sample_session(ACCOUNT, tmp_path), [REGION])

    def rows(topo) -> set[str]:
        nodes = {repr((n.label, n.id, sorted(n.properties.items(), key=str))) for n in topo.nodes if n.label in LABELS}
        return nodes | {repr((e.type, e.from_id, e.to_id, e.properties)) for e in topo.edges if "SECURITY" in e.type or e.type == "REFERENCES"}

    assert rows(live) == rows(again)
