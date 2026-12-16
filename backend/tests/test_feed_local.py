"""Replay local samples through collect(). No AWS and no Memgraph."""
from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path

import pytest

from collector.aws.fetch import collect
from collector.aws.samples import (
    SampleSink,
    load_sample_session,
    require_sample_files,
    resource_type_from_filename,
)
from common.topology import Topology

_ACCOUNT = "111111111111"
_REGION = "eu-central-1"
_TGW = "tgw-0123456789abcdef0"
_RTB = "tgw-rtb-0123456789abcdef0"
_VPC = "vpc-0123456789abcdef0"


_LB = f"arn:aws:elasticloadbalancing:{_REGION}:{_ACCOUNT}:loadbalancer/app/web/abc"
_DIST = "E2EXAMPLE"
_REGIONAL_ACL = f"arn:aws:wafv2:{_REGION}:{_ACCOUNT}:regional/webacl/web/acl-regional"
_GLOBAL_ACL = f"arn:aws:wafv2:us-east-1:{_ACCOUNT}:global/webacl/edge/acl-global"


def _list_web_acls(Scope: str, **_kwargs):
    if Scope == "CLOUDFRONT":
        return {"WebACLs": [{"Name": "edge", "Id": "acl-global", "ARN": _GLOBAL_ACL}]}
    return {"WebACLs": [{"Name": "web", "Id": "acl-regional", "ARN": _REGIONAL_ACL}]}


def _get_web_acl(Name: str, Id: str, Scope: str):
    arn = _GLOBAL_ACL if Scope == "CLOUDFRONT" else _REGIONAL_ACL
    return {
        "WebACL": {
            "Name": Name,
            "Id": Id,
            "ARN": arn,
            "Capacity": 700,
            "DefaultAction": {"Allow": {}},
            "Rules": [
                {
                    "Name": "admin",
                    "Priority": 0,
                    "Action": {"Block": {}},
                    # A blob on the wire, so a dump has to survive it.
                    "Statement": {"ByteMatchStatement": {"SearchString": b"/admin"}},
                }
            ],
        }
    }


def _web_acl_resources(WebACLArn: str, ResourceType: str):
    if ResourceType == "APPLICATION_LOAD_BALANCER":
        return {"ResourceArns": [_LB]}
    return {"ResourceArns": [f"arn:aws:apigateway:{_REGION}::/restapis/abc123/stages/prod"]}


class _Flex:
    def __init__(self, **handlers: object) -> None:
        self._handlers = handlers

    def can_paginate(self, _method: str) -> bool:
        return False

    def __getattr__(self, name: str):
        def call(**kwargs):
            handler = self._handlers.get(name)
            if handler is None:
                return {}
            if callable(handler):
                return handler(**kwargs)
            return handler

        return call


class _RecordingSession:
    def __init__(self) -> None:
        self.account_id = _ACCOUNT
        self.account_name = "example"
        self._clients = {
            "ec2": _Flex(
                describe_transit_gateways={
                    "TransitGateways": [
                        {
                            "TransitGatewayId": _TGW,
                            "OwnerId": _ACCOUNT,
                            "State": "available",
                            "Options": {"AmazonSideAsn": 64512},
                            "Tags": [{"Key": "Name", "Value": "core"}],
                        }
                    ]
                },
                describe_vpcs={
                    "Vpcs": [
                        {
                            "VpcId": _VPC,
                            "CidrBlock": "10.1.0.0/16",
                            "Tags": [{"Key": "Name", "Value": "app"}],
                        }
                    ]
                },
                describe_transit_gateway_route_tables={
                    "TransitGatewayRouteTables": [
                        {
                            "TransitGatewayRouteTableId": _RTB,
                            "TransitGatewayId": _TGW,
                            "DefaultAssociationRouteTable": True,
                            "DefaultPropagationRouteTable": False,
                            "Tags": [{"Key": "Name", "Value": "default"}],
                        }
                    ]
                },
                search_transit_gateway_routes={
                    "Routes": [
                        {
                            "DestinationCidrBlock": "10.1.0.0/16",
                            "State": "active",
                            "Type": "static",
                            "TransitGatewayAttachments": [
                                {"ResourceId": _VPC, "ResourceType": "vpc"}
                            ],
                        }
                    ]
                },
                get_transit_gateway_route_table_propagations={
                    "TransitGatewayRouteTablePropagations": [
                        {
                            "ResourceType": "vpc",
                            "ResourceId": _VPC,
                            "TransitGatewayAttachmentId": "tgw-attach-0123456789abcdef0",
                            "State": "enabled",
                        }
                    ]
                },
            ),
            "elbv2": _Flex(
                describe_load_balancers={
                    "LoadBalancers": [
                        {
                            "LoadBalancerArn": _LB,
                            "LoadBalancerName": "web",
                            "Type": "application",
                        }
                    ]
                },
            ),
            "cloudfront": _Flex(
                list_distributions={
                    "DistributionList": {"Items": [{"Id": _DIST, "WebACLId": _GLOBAL_ACL}]}
                },
            ),
            "wafv2": _Flex(
                list_web_acls=_list_web_acls,
                get_web_acl=_get_web_acl,
                list_resources_for_web_acl=_web_acl_resources,
            ),
            "shield": _Flex(
                describe_subscription={
                    "Subscription": {
                        "StartTime": datetime(2026, 1, 1, tzinfo=timezone.utc),
                        "AutoRenew": "ENABLED",
                    }
                },
                list_protections={
                    "Protections": [
                        {"Id": "prot-lb", "Name": "web", "ResourceArn": _LB},
                        {"Id": "prot-cf", "ResourceArn": f"arn:aws:cloudfront::{_ACCOUNT}:distribution/{_DIST}"},
                    ]
                },
            ),
            "apigateway": _Flex(
                get_rest_apis={
                    "items": [
                        {
                            "id": "abc123",
                            "name": "pets",
                            "description": "pet store",
                            "endpointConfiguration": {"types": ["REGIONAL"]},
                        }
                    ]
                },
                get_resources={
                    "items": [
                        {
                            "id": "res1",
                            "path": "/pets",
                            "resourceMethods": {
                                "GET": {
                                    "methodIntegration": {
                                        "connectionType": "VPC_LINK",
                                        "connectionId": "link1",
                                    }
                                }
                            },
                        }
                    ]
                },
                get_stages={"item": [{"stageName": "prod"}]},
                get_vpc_links={"items": [{"id": "link1", "targetArns": [_LB]}]},
            ),
            "apigatewayv2": _Flex(
                get_apis={
                    "Items": [
                        {
                            "ApiId": "http123",
                            "Name": "hooks",
                            "ProtocolType": "HTTP",
                            "ApiEndpoint": "https://http123.execute-api.eu-central-1.amazonaws.com",
                            "Description": "hooks",
                        }
                    ]
                },
                get_routes={"Items": [{"RouteId": "route1", "RouteKey": "POST /hooks"}]},
                get_integrations={
                    "Items": [{"IntegrationId": "int1", "IntegrationUri": _LB.replace(":loadbalancer/", ":listener/") + "/l1"}]
                },
                get_stages={"Items": [{"StageName": "$default"}]},
            ),
        }

    def client(self, service: str, _region: str):
        return self._clients[service]


def _snapshot(topo: Topology) -> tuple[list, list]:
    nodes = sorted(
        (
            node.label,
            node.id,
            node.owning_account,
            json.dumps(node.properties, sort_keys=True, default=str),
        )
        for node in topo.nodes
    )
    edges = sorted(
        (
            edge.type,
            edge.from_label,
            edge.from_id,
            edge.to_label,
            edge.to_id,
            edge.owning_account,
            json.dumps(edge.properties, sort_keys=True, default=str),
        )
        for edge in topo.edges
    )
    return nodes, edges


def _body(directory: Path, resource_type: str) -> dict:
    matches = list(directory.glob(f"{_ACCOUNT}-{resource_type}-*.json"))
    assert len(matches) == 1
    return json.loads(matches[0].read_text(encoding="utf-8"))


def test_resource_type_from_filename_prefers_the_longer_name() -> None:
    account = "111111111111"
    assert (
        resource_type_from_filename(
            account,
            "111111111111-TransitGatewayRoute-tgw-rtb-1-10.0.0.0-16-vpc-1.json",
        )
        == "TransitGatewayRoute"
    )
    assert (
        resource_type_from_filename(account, "111111111111-TransitGateway-tgw-1.json")
        == "TransitGateway"
    )
    assert (
        resource_type_from_filename(account, "111111111111-WafWebAclResources-acl-API_GATEWAY.json")
        == "WafWebAclResources"
    )
    assert (
        resource_type_from_filename(account, "111111111111-WafWebAcl-acl.json") == "WafWebAcl"
    )
    assert (
        resource_type_from_filename(
            account,
            "111111111111-TransitGatewayRouteTablePropagation-tgw-rtb-1-tgw-attach-1.json",
        )
        == "TransitGatewayRouteTablePropagation"
    )


def test_require_sample_files_rejects_an_account_with_no_files(tmp_path: Path) -> None:
    with pytest.raises(SystemExit):
        require_sample_files(["111111111111"], tmp_path)
    (tmp_path / "111111111111-Vpc-vpc-1.json").write_text("{}\n", encoding="utf-8")
    require_sample_files(["111111111111"], tmp_path)


def test_replay_matches_the_recording_collect(tmp_path: Path) -> None:
    session = _RecordingSession()
    sink = SampleSink(session.account_id, tmp_path)
    sink.record("Account", session.account_id, "global", {"name": session.account_name})
    recorded = collect(session, [_REGION], sink)
    sink.record("Vpc", "vpc-stray", "us-west-2", {"VpcId": "vpc-stray", "CidrBlock": "10.9.0.0/16"})

    route = _body(tmp_path, "TransitGatewayRoute")
    assert route["TransitGatewayRouteTableId"] == _RTB
    propagation = _body(tmp_path, "TransitGatewayRouteTablePropagation")
    assert propagation["TransitGatewayRouteTableId"] == _RTB
    assert _body(tmp_path, "ApiGatewayResource")["restApiId"] == "abc123"
    assert _body(tmp_path, "ApiGatewayStage")["restApiId"] == "abc123"
    assert _body(tmp_path, "ApiGatewayRoute")["ApiId"] == "http123"
    assert _body(tmp_path, "ApiGatewayHttpStage")["ApiId"] == "http123"
    assert _body(tmp_path, "Account")["name"] == "example"

    replayed_session = load_sample_session(session.account_id, tmp_path)
    assert replayed_session.account_name == "example"
    replayed = collect(replayed_session, [_REGION])

    assert _snapshot(recorded) == _snapshot(replayed)
    assert all(node.id != "vpc-stray" and "vpc-stray" not in node.id for node in replayed.nodes)

    rest = next(node for node in replayed.nodes if node.properties.get("apiId") == "abc123")
    assert rest.properties["endpoint"] == "https://abc123.execute-api.eu-central-1.amazonaws.com/prod"
    assert rest.properties["methods"] == [{"method": "GET", "path": "/pets"}]
    http = next(node for node in replayed.nodes if node.properties.get("apiId") == "http123")
    assert http.properties["endpoint"] == "https://http123.execute-api.eu-central-1.amazonaws.com"
    assert http.properties["methods"] == [{"method": "POST", "path": "/hooks"}]
    table = next(node for node in replayed.nodes if node.label == "TgwRouteTable")
    assert table.properties["routes"] == ["10.1.0.0/16 GW:vpc-0123456789abcdef0"]


def test_replay_keeps_web_acls_and_shield_links(tmp_path: Path) -> None:
    session = _RecordingSession()
    sink = SampleSink(_ACCOUNT, tmp_path)
    sink.record("Account", _ACCOUNT, "global", {"name": session.account_name})
    live = collect(session, [_REGION], sink)
    replayed = collect(load_sample_session(_ACCOUNT, tmp_path), [_REGION])

    links = {
        (edge.from_label, edge.to_label, edge.to_id)
        for edge in replayed.edges
        if edge.type == "PROTECTS"
    }
    assert links == {
        ("WafWebAcl", "LoadBalancer", _LB),
        ("WafWebAcl", "ApiGateway", f"arn:aws:apigateway:{_REGION}::/restapis/abc123"),
        ("WafWebAcl", "CloudFront", _DIST),
        ("ShieldProtection", "LoadBalancer", _LB),
        ("ShieldProtection", "CloudFront", _DIST),
    }
    assert {n.id for n in replayed.nodes if n.label == "WafWebAcl"} == {_REGIONAL_ACL, _GLOBAL_ACL}
    assert {edge.from_id for edge in replayed.edges if edge.type == "INTEGRATES_WITH"} == {
        f"arn:aws:apigateway:{_REGION}::/restapis/abc123",
        f"arn:aws:apigateway:{_REGION}::/apis/http123",
    }
    assert _snapshot(replayed) == _snapshot(live)


def test_dump_made_before_waf_and_shield_still_feeds(tmp_path: Path) -> None:
    sink = SampleSink(_ACCOUNT, tmp_path)
    collect(_RecordingSession(), [_REGION], sink)
    for pattern in ("WafWebAcl", "ShieldProtection", "ShieldSubscription"):
        for path in tmp_path.glob(f"{_ACCOUNT}-{pattern}*.json"):
            path.unlink()

    topo = collect(load_sample_session(_ACCOUNT, tmp_path), [_REGION])

    assert not [n for n in topo.nodes if n.label in ("WafWebAcl", "ShieldProtection")]


def _run_cli(monkeypatch: pytest.MonkeyPatch, *argv: str) -> None:
    from collector.__main__ import main

    monkeypatch.setattr("sys.argv", ["collector", *argv])
    main()


def test_feed_local_without_a_mode_exits(monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]) -> None:
    with pytest.raises(SystemExit) as exc:
        _run_cli(monkeypatch, "--feed-local")
    assert exc.value.code == 2
    error = capsys.readouterr().err
    assert "--reset" in error
    assert "--update" in error


def test_feed_local_rejects_both_modes(monkeypatch: pytest.MonkeyPatch) -> None:
    with pytest.raises(SystemExit) as exc:
        _run_cli(monkeypatch, "--feed-local", "--reset", "--update")
    assert exc.value.code == 2


def test_reset_without_feed_local_exits(monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]) -> None:
    with pytest.raises(SystemExit) as exc:
        _run_cli(monkeypatch, "--once", "--reset")
    assert exc.value.code == 2
    assert "--feed-local" in capsys.readouterr().err


@pytest.mark.parametrize(
    ("flag", "prune"),
    [("--update", False), ("--reset", True)],
)
def test_feed_local_passes_the_chosen_writer(monkeypatch: pytest.MonkeyPatch, flag: str, prune: bool) -> None:
    seen: dict[str, bool] = {}

    def fake(*, prune: bool) -> None:
        seen["prune"] = prune

    monkeypatch.setattr("collector.aws.modes.feed_local", fake)
    monkeypatch.setattr("collector.scheduler.run_once", lambda cycle, **_kw: cycle())
    _run_cli(monkeypatch, "--feed-local", flag)
    assert seen == {"prune": prune}


def _ingress(topo: Topology) -> list[tuple[str, str]]:
    return sorted((e.from_id, e.to_id) for e in topo.edges if e.type == "INGRESS_TO")


def test_static_route_to_a_vpc_is_ingress_without_propagation() -> None:
    session = _RecordingSession()
    session._clients["ec2"]._handlers["get_transit_gateway_route_table_propagations"] = {
        "TransitGatewayRouteTablePropagations": []
    }
    edges = _ingress(collect(session, [_REGION]))
    assert len(edges) == 1
    assert edges[0][1].endswith(_VPC)


def test_blackhole_route_is_not_ingress() -> None:
    session = _RecordingSession()
    ec2 = session._clients["ec2"]._handlers
    ec2["get_transit_gateway_route_table_propagations"] = {"TransitGatewayRouteTablePropagations": []}
    ec2["search_transit_gateway_routes"]["Routes"][0]["State"] = "blackhole"
    assert _ingress(collect(session, [_REGION])) == []


def test_route_and_propagation_give_one_ingress() -> None:
    assert len(_ingress(collect(_RecordingSession(), [_REGION]))) == 1
