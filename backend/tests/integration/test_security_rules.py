"""Security groups and network ACLs: the API, and removal when the flag goes off."""
from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from collector import graph_writer
from collector.aws.fetch import collect
from collector.aws.samples import load_sample_session
from common import memgraph

from denied import FailingSession, client_error
from .conftest import EU_DEV, EU_PROD, HUB_EU, _point_at, count, feed, URI

LABELS = ("NetworkAcl", "SecurityGroup", "PrefixList")
RELS = ("USES_NETWORK_ACL", "USES_SECURITY_GROUP", "REFERENCES", "HAS_SECURITY_GROUP", "HAS_NETWORK_ACL")
ACCOUNTS = [HUB_EU, EU_DEV, EU_PROD]


@pytest.fixture
def flag(db, monkeypatch):
    """Turns COLLECT_SECURITY_RULES on or off for the next feed."""

    def turn(on: bool) -> None:
        monkeypatch.setenv("COLLECT_SECURITY_RULES", str(on).lower())
        _point_at(URI)

    return turn


@pytest.fixture
def fed(db, flag):
    flag(True)
    report = feed(ACCOUNTS)
    assert all(r["state"] == "ok" for r in report.accounts.values())
    return db


@pytest.fixture
def client(fed):
    from api.main import app

    with TestClient(app) as c:
        yield c


def _labels() -> dict[str, int]:
    return {label: count(f"MATCH (n:{label}) RETURN count(n) AS c") for label in LABELS}


def _rels() -> dict[str, int]:
    return {rel: count(f"MATCH ()-[r:{rel}]->() RETURN count(r) AS c") for rel in RELS}


def _app_vpc(account: str = EU_PROD) -> str:
    return memgraph.run_read(
        "MATCH (v:Vpc {accountId: $a}) WHERE v.name ENDS WITH '-app-vpc' RETURN v.nodeId AS id", a=account)[0]["id"]


def test_turning_the_flag_off_removes_everything_it_collected(fed, flag) -> None:
    assert all(_labels().values()) and all(_rels().values())
    subnets = count("MATCH (n:Subnet) RETURN count(n) AS c")
    flag(False)
    feed(ACCOUNTS)
    assert not any(_labels().values()), _labels()
    assert not any(_rels().values()), _rels()
    assert count("MATCH (n:Subnet) RETURN count(n) AS c") == subnets


def test_a_denied_call_keeps_the_groups_and_a_removed_one_goes(fed) -> None:
    def rescan(failing) -> None:
        session = load_sample_session(EU_DEV, fed / "samples")
        graph_writer.write(collect(FailingSession(session, failing), ["eu-central-1"]), EU_DEV)

    def stale() -> int:
        return count("MATCH (g:SecurityGroup {nodeId: 'stale'}) RETURN count(g) AS c")

    memgraph.run_write(
        "MATCH (g:SecurityGroup {_owningAccount: $a}) WITH g LIMIT 1 CREATE (:SecurityGroup {nodeId: 'stale', "
        "_owningAccount: $a, _lastRun: 'old', provider: 'aws', _sections: g._sections})", a=EU_DEV)
    rescan({"describe_security_groups": client_error("DescribeSecurityGroups")})
    assert stale() == 1
    rescan({})
    assert stale() == 0


def test_the_graph_leaves_groups_out_and_counts_them(client) -> None:
    body = client.get("/graph").json()
    labels = {n["label"] for n in body["nodes"]}
    assert "NetworkAcl" in labels and not labels & {"SecurityGroup", "PrefixList"}
    assert not {e["type"] for e in body["edges"]} & {"USES_SECURITY_GROUP", "HAS_SECURITY_GROUP", "REFERENCES"}
    vpc = _app_vpc()
    shown = next(n for n in body["nodes"] if n["id"] == vpc)["properties"]["securityGroupCount"]
    groups = client.get("/aws/security-groups", params={"vpc": vpc}).json()["groups"]
    assert shown == sum(g["inVpc"] for g in groups)
    expanded = client.get(f"/expand/{vpc}").json()
    assert not {n["label"] for n in expanded["nodes"]} & {"SecurityGroup", "PrefixList"}


def test_without_the_flag_the_graph_has_no_count(db, flag) -> None:
    from api.main import app

    flag(False)
    feed(ACCOUNTS)
    with TestClient(app) as client:
        body = client.get("/graph").json()
        assert not any("securityGroupCount" in n["properties"] for n in body["nodes"])
        assert "NetworkAcl" not in {n["label"] for n in body["nodes"]}
        assert client.get("/aws/security-groups", params={"vpc": _app_vpc()}).json() == {
            "vpc": _app_vpc(), "groups": [], "prefixLists": [], "links": [], "references": {}}


def test_security_groups_of_one_vpc(client) -> None:
    vpc = _app_vpc()
    body = client.get("/aws/security-groups", params={"vpc": vpc}).json()
    assert set(body) == {"vpc", "groups", "prefixLists", "links", "references"}
    own = [g for g in body["groups"] if g["inVpc"]]
    assert [g["name"] for g in own] == sorted(g["name"] for g in own)
    assert body["groups"][: len(own)] == own
    assert not any(k.startswith("_") for g in body["groups"] for k in g)
    # Every name starts with the VPC's own: `<vpc>-db`.
    prefix = memgraph.run_read("MATCH (v:Vpc {nodeId: $v}) RETURN v.name AS n", v=vpc)[0]["n"].removesuffix("-vpc")
    by_name = {g["name"].removeprefix(f"{prefix}-"): g for g in own}

    # One group on every subnet, through many kinds, and some with no name.
    wide = by_name["shared-services"]
    subnets = count("MATCH (:Vpc {nodeId: $v})-[:HAS_SUBNET]->(s) RETURN count(s) AS c", v=vpc)
    assert len(wide["subnets"]) == subnets
    users = [u for s in wide["subnets"] for u in s["users"]]
    assert {u["kind"] for u in users} == {
        "EC2", "Lambda", "EFS", "EKS", "VPC endpoint", "RDS", "ElastiCache", "DMS", "Redshift", "Other"}
    assert all(u["id"].startswith("eni-") for u in users)
    assert all(("name" in u) == (u["kind"] not in {"RDS", "DMS", "Redshift", "Other"}) for u in users)

    # The database names the backup, whose own egress does not name it back.
    link = next(k for k in body["links"]
                if (k["source"], k["target"]) == (by_name["db"]["nodeId"], by_name["backup"]["nodeId"]))
    assert link["ingress"] and not link["egress"]
    assert not any((k["source"], k["target"]) == (by_name["backup"]["nodeId"], by_name["db"]["nodeId"]) for k in body["links"])

    named = {row["groupNodeId"] for g in body["groups"] for way in ("ingress", "egress") for row in g[way] if "groupNodeId" in row}
    assert named <= set(body["references"])
    assert {r["state"] for r in body["references"].values()} <= {"found", "missing", "not-collected"}
    assert all(p["entryCount"] >= len(p["ranges"]) for p in body["prefixLists"])


def test_a_group_lists_its_load_balancers(client) -> None:
    row = memgraph.run_read(
        "MATCH (l:LoadBalancer)-[:USES_SECURITY_GROUP]->(g:SecurityGroup)<-[:HAS_SECURITY_GROUP]-(v:Vpc) "
        "RETURN l.lbArn AS id, l.name AS name, g.nodeId AS g, v.nodeId AS vpc LIMIT 1")[0]
    groups = client.get("/aws/security-groups", params={"vpc": row["vpc"]}).json()["groups"]
    group = next(g for g in groups if g["nodeId"] == row["g"])
    assert {"id": row["id"], "name": row["name"]} in group["loadBalancers"]


def test_open_to_the_internet_also_through_a_prefix_list(client) -> None:
    groups = client.get("/aws/security-groups", params={"vpc": _app_vpc()}).json()
    lists = {(p["accountId"], p["prefixListId"]) for p in groups["prefixLists"] if p.get("openToInternet")}
    for g in groups["groups"]:
        direct = any(r.get("cidr") in ("0.0.0.0/0", "::/0") for r in g["ingress"])
        listed = any((g["accountId"], r.get("prefixListId")) in lists for r in g["ingress"])
        assert g["openToInternet"] == (direct or listed), g["name"]
    assert any(g["openToInternet"] for g in groups["groups"])


def test_an_unknown_vpc_is_not_found(client) -> None:
    assert client.get("/aws/security-groups", params={"vpc": "nope"}).status_code == 404
    assert client.get("/aws/security-groups").status_code == 422
