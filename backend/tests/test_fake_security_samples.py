"""The fake accounts with long security rule sets on every subnet."""
from __future__ import annotations

import importlib.util
import sys
from collections import defaultdict
from pathlib import Path

import pytest

from collector.aws.security_groups import interface_owner

PEERS = ("IpRanges", "Ipv6Ranges", "PrefixListIds", "UserIdGroupPairs")


@pytest.fixture(scope="module")
def rich():
    path = Path(__file__).resolve().parents[1] / "scripts/gen_fake_samples.py"
    spec = importlib.util.spec_from_file_location("gen_fake_samples", path)
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    builder = module.Builder("example", 42)
    builder.build()
    assert module.check(builder) == []
    accounts = [a for a in builder.accounts if a.code == module.RICH_RULES_CODE]
    assert len(accounts) > 1
    return accounts


def items(account, rtype):
    return [item for kind, _id, _region, item in account.items if kind == rtype]


def test_every_subnet_has_groups_with_many_rules_and_kinds_of_resource(rich):
    for account in rich:
        groups = {g["GroupId"]: g for g in items(account, "SecurityGroup") if "-platform-" in g["GroupName"]}
        kinds = defaultdict(set)
        for eni in items(account, "NetworkInterface"):
            for used in eni["Groups"]:
                kinds[eni["SubnetId"], used["GroupId"]].add(interface_owner(eni)[0])
        for vpc in account.vpcs:
            own = [g for g in groups.values() if g["VpcId"] == vpc.id]
            assert len(own) == 3
            for group in own:
                peers = [(field, p) for rule in group["IpPermissions"] for field in PEERS for p in rule[field]]
                assert len(peers) > 10
                assert {"PrefixListIds", "UserIdGroupPairs"} <= {field for field, _ in peers}
                assert all(len(kinds[s.id, group["GroupId"]]) > 5 for s in vpc.subnets)


def test_every_subnet_has_an_acl_with_more_than_ten_entries(rich):
    for account in rich:
        used = {a["SubnetId"]: acl for acl in items(account, "NetworkAcl") for a in acl["Associations"]}
        assert set(used) == {s.id for vpc in account.vpcs for s in vpc.subnets}
        for acl in used.values():
            keys = [(e["Egress"], e["RuleNumber"]) for e in acl["Entries"]]
            assert len(keys) > 10 and len(keys) == len(set(keys))
