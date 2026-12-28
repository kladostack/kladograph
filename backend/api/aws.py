"""AWS reads the map makes on demand. All of them are read-only.

    GET /aws/security-groups?vpc={id}  - one VPC's security groups

Security groups are not in /graph: there can be thousands (ON_DEMAND_LABELS).
"""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException

from common import memgraph

router = APIRouter(prefix="/aws", tags=["aws"])

_ANYWHERE = frozenset({"0.0.0.0/0", "::/0"})

# Where a group named by a rule stands: it is in the graph, its account has
# groups in the graph but not this one, or its account is not collected.
FOUND = "found"
MISSING = "missing"
NOT_COLLECTED = "not-collected"


def _clean(props: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in props.items() if not k.startswith("_")}


def _users(text: str | None) -> list[dict[str, str]]:
    """``<interface id>|<kind>|<name>,...`` as maps. ``name`` is left out when AWS gives none."""
    rows = (dict(zip(("id", "kind", "name"), part.split("|", 2))) for part in (text or "").split(",") if part)
    return [{key: value for key, value in row.items() if value} for row in rows]


def _is_open(group: dict[str, Any], open_lists: set[str]) -> bool:
    return any(
        row.get("cidr") in _ANYWHERE or row.get("prefixListId") in open_lists for row in group.get("ingress") or []
    )


@router.get("/security-groups")
def security_groups(vpc: str) -> dict[str, Any]:
    """The groups of one VPC, and every group one rule away from them.

    ``groups`` holds both kinds, and ``inVpc`` tells them apart. ``links`` are the
    rules that name a group, from either side. ``references`` says what each group
    named by a rule is, also when it is not in ``groups``.
    """
    if not memgraph.run_read("MATCH (v:Vpc {nodeId: $vpc}) RETURN 1 AS hit", vpc=vpc):
        raise HTTPException(status_code=404, detail=f"VPC {vpc} not found")
    own = [
        row["id"]
        for row in memgraph.run_read(
            "MATCH (:Vpc {nodeId: $vpc})-[:HAS_SECURITY_GROUP]->(g:SecurityGroup) RETURN DISTINCT g.nodeId AS id",
            vpc=vpc,
        )
    ]
    near = memgraph.run_read(
        "UNWIND $ids AS id MATCH (:SecurityGroup {nodeId: id})-[:REFERENCES]-(o:SecurityGroup) "
        "RETURN DISTINCT o.nodeId AS id",
        ids=own,
    )
    in_vpc = set(own)
    ids = [*own, *(row["id"] for row in near if row["id"] not in in_vpc)]

    nodes = memgraph.run_read(
        "UNWIND $ids AS id MATCH (g:SecurityGroup {nodeId: id}) RETURN properties(g) AS props", ids=ids
    )
    subnets = memgraph.run_read(
        "UNWIND $ids AS id MATCH (s:Subnet)-[r:USES_SECURITY_GROUP]->(:SecurityGroup {nodeId: id}) "
        "RETURN id, s.nodeId AS subnet, r.users AS users",
        ids=ids,
    )
    balancers = memgraph.run_read(
        "UNWIND $ids AS id MATCH (l:LoadBalancer)-[:USES_SECURITY_GROUP]->(:SecurityGroup {nodeId: id}) "
        "RETURN id, l.lbArn AS lb, l.name AS name",
        ids=ids,
    )
    lists = [
        _clean(row["props"])
        for row in memgraph.run_read(
            "UNWIND $ids AS id MATCH (:SecurityGroup {nodeId: id})-[:REFERENCES]->(p:PrefixList) "
            "WITH DISTINCT p RETURN properties(p) AS props",
            ids=ids,
        )
    ]
    links = memgraph.run_read(
        "UNWIND $ids AS id MATCH (:SecurityGroup {nodeId: id})-[r:REFERENCES]-(:SecurityGroup) "
        "WITH DISTINCT r RETURN startNode(r).nodeId AS source, endNode(r).nodeId AS target, "
        "r.ingress AS ingress, r.egress AS egress",
        ids=ids,
    )

    # A list's id is one account's view of it, like a group's.
    open_lists = {(p.get("accountId"), p.get("prefixListId")) for p in lists if p.get("openToInternet")}
    groups: dict[str, dict[str, Any]] = {}
    for row in nodes:
        props = _clean(row["props"])
        groups[props["nodeId"]] = {
            **props,
            "inVpc": props["nodeId"] in in_vpc,
            "openToInternet": _is_open(props, {pl for account, pl in open_lists if account == props.get("accountId")}),
            "subnets": [],
            "loadBalancers": [],
        }
    for row in subnets:
        groups[row["id"]]["subnets"].append({"id": row["subnet"], "users": _users(row["users"])})
    for row in balancers:
        groups[row["id"]]["loadBalancers"].append({"id": row["lb"], "name": row["name"]})
    return {
        "vpc": vpc,
        "groups": sorted(groups.values(), key=lambda g: (not g["inVpc"], g.get("name") or "", g["nodeId"])),
        "prefixLists": sorted(lists, key=lambda p: (p.get("name") or "", p["nodeId"])),
        "links": links,
        "references": _references(list(groups.values()), links),
    }


def _references(groups: list[dict[str, Any]], links: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    """Node id -> what the map can say about a group that a rule names."""
    named: dict[str, str | None] = {}
    for group in groups:
        for row in [*(group.get("ingress") or []), *(group.get("egress") or [])]:
            if row.get("groupNodeId"):
                named[row["groupNodeId"]] = row.get("groupAccountId")
    for link in links:
        named.setdefault(link["source"], None)
    known = {
        row["id"]: row
        for row in memgraph.run_read(
            "UNWIND $ids AS id MATCH (g:SecurityGroup {nodeId: id}) RETURN id, g.name AS name, "
            "g.groupId AS groupId, g.vpcId AS vpcId, g.accountId AS accountId",
            ids=list(named),
        )
    }
    collected = {
        row["account"]
        for row in memgraph.run_read(
            "UNWIND $accounts AS account MATCH (g:SecurityGroup {accountId: account}) RETURN DISTINCT account",
            accounts=sorted({account for node_id, account in named.items() if account and node_id not in known}),
        )
    }
    out: dict[str, dict[str, Any]] = {}
    for node_id, account in named.items():
        if row := known.get(node_id):
            out[node_id] = {"state": FOUND, **{k: v for k, v in row.items() if k != "id" and v is not None}}
        else:
            out[node_id] = {
                "state": MISSING if account in collected else NOT_COLLECTED,
                "groupId": node_id.rsplit("::", 1)[-1],
                "accountId": account,
            }
    return out
