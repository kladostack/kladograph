"""The feed path end to end: sample files -> collect -> writer -> Memgraph."""
from __future__ import annotations

from .conftest import ACCOUNTS, EU_DEV, HUB_EU, SOLO, count, feed


def totals() -> tuple[int, int]:
    return count("MATCH (n) WHERE NOT n:_Meta AND NOT n:_CollectorStatus RETURN count(n) AS c"), \
        count("MATCH ()-[r]->() RETURN count(r) AS c")


def test_every_account_is_written(fed) -> None:
    for account in ACCOUNTS:
        assert count("MATCH (a:Account {accountId: $a}) RETURN count(a) AS c", a=account) == 1
        assert count("MATCH (n {_owningAccount: $a}) RETURN count(n) AS c", a=account) > 0
    assert count("MATCH (t:TransitGateway) RETURN count(t) AS c") > 0
    assert count("MATCH (v:Vpc)-[:HAS_SUBNET]->(:Subnet) RETURN count(DISTINCT v) AS c") > 0
    # The account with no transit gateway still has its VPCs.
    assert count("MATCH (t:TransitGateway {_owningAccount: $a}) RETURN count(t) AS c", a=SOLO) == 0
    assert count("MATCH (v:Vpc {_owningAccount: $a}) RETURN count(v) AS c", a=SOLO) > 0


def test_every_row_is_stamped(fed) -> None:
    assert count("MATCH (n) WHERE NOT n:_Meta AND NOT n:_CollectorStatus AND n.provider IS NULL "
                 "RETURN count(n) AS c") == 0
    assert count("MATCH ()-[r]->() WHERE r.provider IS NULL RETURN count(r) AS c") == 0
    assert count("MATCH (n) WHERE NOT n:_Meta AND NOT n:_CollectorStatus AND n._lastRun IS NULL "
                 "RETURN count(n) AS c") == 0


def test_shared_transit_gateway_has_per_account_copies(fed) -> None:
    owners = count("MATCH (t:TransitGateway {_owningAccount: $a}) RETURN count(t) AS c", a=HUB_EU)
    copies = count("MATCH (t:TransitGateway {_owningAccount: $a}) RETURN count(t) AS c", a=EU_DEV)
    assert owners > 0 and copies > 0
    assert count("MATCH (t:TransitGateway {_owningAccount: $a}) WHERE NOT t.nodeId STARTS WITH $a "
                 "RETURN count(t) AS c", a=EU_DEV) == 0


def test_feed_is_idempotent(fed) -> None:
    before = totals()
    feed()
    assert totals() == before


def test_reset_prunes_only_that_account(fed) -> None:
    other = count("MATCH (n {_owningAccount: $a}) RETURN count(n) AS c", a=HUB_EU)
    regions = count("MATCH (r:Region) RETURN count(r) AS c")
    vpc = fed / "samples"
    removed = sorted(vpc.glob(f"{EU_DEV}-Vpc-*.json"))[0]
    vpc_id = removed.name.split("-Vpc-", 1)[1].removesuffix(".json")
    assert count("MATCH (v:Vpc {vpcId: $v, _owningAccount: $a}) RETURN count(v) AS c", v=vpc_id, a=EU_DEV) == 1
    text = removed.read_text(encoding="utf-8")
    removed.unlink()
    try:
        feed([EU_DEV], prune=True)
        assert count("MATCH (v:Vpc {vpcId: $v, _owningAccount: $a}) RETURN count(v) AS c", v=vpc_id, a=EU_DEV) == 0
        assert count("MATCH (n {_owningAccount: $a}) RETURN count(n) AS c", a=HUB_EU) == other
        assert count("MATCH (r:Region) RETURN count(r) AS c") == regions
    finally:
        removed.write_text(text, encoding="utf-8")


def test_update_keeps_rows_missing_from_the_files(fed) -> None:
    removed = sorted((fed / "samples").glob(f"{EU_DEV}-Vpc-*.json"))[0]
    vpc_id = removed.name.split("-Vpc-", 1)[1].removesuffix(".json")
    text = removed.read_text(encoding="utf-8")
    removed.unlink()
    try:
        feed([EU_DEV], prune=False)
        assert count("MATCH (v:Vpc {vpcId: $v, _owningAccount: $a}) RETURN count(v) AS c", v=vpc_id, a=EU_DEV) == 1
    finally:
        removed.write_text(text, encoding="utf-8")
