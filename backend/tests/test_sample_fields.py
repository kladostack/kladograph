"""Sample files hold no secret. No AWS and no Memgraph."""
from __future__ import annotations

import json
from pathlib import Path

import pytest

from collector.aws.fetch import _integration_lb, _rest_integrated_lbs, _stored, _tag_name, _tags
from collector.aws.sample_fields import KEEP, PLAIN_TYPES, safe_item
from collector.aws.samples import _SAMPLE_TYPES, SampleSink

PLACEHOLDER = "placeholder-secret"

SECRET_ITEMS = {
    "VpnConnection": {
        "VpnConnectionId": "vpn-1",
        "CustomerGatewayConfiguration": f"<pre_shared_key>{PLACEHOLDER}</pre_shared_key>",
        "Options": {
            "StaticRoutesOnly": False,
            "TunnelOptions": [{"OutsideIpAddress": "203.0.113.9", "PreSharedKey": PLACEHOLDER}],
        },
    },
    "CloudFront": {
        "Id": "E1",
        "Origins": {
            "Items": [
                {
                    "Id": "o1",
                    "DomainName": "origin.example.com",
                    "CustomHeaders": {"Items": [{"HeaderName": "X-Token", "HeaderValue": PLACEHOLDER}]},
                }
            ]
        },
        "DefaultCacheBehavior": {"TargetOriginId": "o1", "TrustedKeyGroups": {"Items": [PLACEHOLDER]}},
    },
    "WafWebAcl": {
        "Id": "a1",
        "ARN": "arn:aws:wafv2:eu-west-1:1:regional/webacl/a/a1",
        "Name": "acl",
        "DefaultAction": {"Allow": {"CustomRequestHandling": {"InsertHeaders": [{"Value": PLACEHOLDER}]}}},
        "Rules": [
            {
                "Name": "r1",
                "Priority": 1,
                "Action": {"Block": {"CustomResponse": {"ResponseHeaders": [{"Value": PLACEHOLDER}]}}},
                "Statement": {"ByteMatchStatement": {"SearchString": PLACEHOLDER}},
            }
        ],
        "CustomResponseBodies": {"b": {"Content": PLACEHOLDER}},
    },
    "ApiGateway": {"id": "api1", "name": "api", "policy": PLACEHOLDER, "tags": {"note": PLACEHOLDER}},
    "ApiGatewayStage": {"stageName": "live", "restApiId": "api1", "variables": {"note": PLACEHOLDER}},
    "ApiGatewayHttpStage": {"StageName": "live", "ApiId": "api1", "StageVariables": {"note": PLACEHOLDER}},
    "ApiGatewayRoute": {"RouteId": "r1", "RouteKey": "GET /a", "ApiId": "api1", "AuthorizerId": PLACEHOLDER},
    "ApiGatewayResource": {
        "id": "res1",
        "path": "/a",
        "restApiId": "api1",
        "resourceMethods": {
            "GET": {
                "authorizerId": PLACEHOLDER,
                "methodIntegration": {
                    "connectionType": "VPC_LINK",
                    "connectionId": "link1",
                    "uri": f"https://user:{PLACEHOLDER}@web.example.com/path?key={PLACEHOLDER}",
                    "requestParameters": {"integration.request.header.X": f"'{PLACEHOLDER}'"},
                },
            }
        },
    },
    "ApiGatewayIntegration": {
        "IntegrationId": "i1",
        "ApiId": "api1",
        "IntegrationUri": f"https://web.example.com/path?token={PLACEHOLDER}",
        "CredentialsArn": PLACEHOLDER,
        "RequestParameters": {"overwrite:header.x": PLACEHOLDER},
    },
    "ApiGatewayVpcLink": {"id": "link1", "targetArns": ["arn:aws:x"], "tags": {"note": PLACEHOLDER}},
    "VpcEndpoint": {
        "VpcEndpointId": "vpce-1",
        "VpcId": "vpc-1",
        "VpcEndpointType": "Interface",
        "ServiceName": "com.amazonaws.eu-west-1.execute-api",
        "PolicyDocument": PLACEHOLDER,
        "DnsEntries": [{"DnsName": PLACEHOLDER}],
    },
}


@pytest.mark.parametrize("resource_type", sorted(SECRET_ITEMS))
def test_no_secret_reaches_the_sample_file(tmp_path: Path, resource_type: str) -> None:
    sink = SampleSink("111111111111", tmp_path)
    sink.record(resource_type, "item", "eu-west-1", SECRET_ITEMS[resource_type])

    assert PLACEHOLDER not in next(tmp_path.glob("*.json")).read_text(encoding="utf-8")


def test_the_fields_the_map_reads_survive() -> None:
    vpn = safe_item("VpnConnection", SECRET_ITEMS["VpnConnection"])
    assert vpn["Options"] == {"StaticRoutesOnly": False, "TunnelOptions": [{"OutsideIpAddress": "203.0.113.9"}]}

    acl = safe_item("WafWebAcl", SECRET_ITEMS["WafWebAcl"])
    assert acl["DefaultAction"] == {"Allow": {}}
    assert acl["Rules"] == [
        {"Name": "r1", "Priority": 1, "Action": {"Block": {}}, "Statement": {"ByteMatchStatement": {}}}
    ]

    cloudfront = safe_item("CloudFront", SECRET_ITEMS["CloudFront"])
    assert cloudfront["Origins"]["Items"] == [{"Id": "o1", "DomainName": "origin.example.com"}]

    method = safe_item("ApiGatewayResource", SECRET_ITEMS["ApiGatewayResource"])["resourceMethods"]["GET"]
    assert method == {
        "methodIntegration": {
            "connectionType": "VPC_LINK",
            "connectionId": "link1",
            "uri": "https://web.example.com/path",
        }
    }


def test_real_names_and_addresses_are_kept() -> None:
    item = {
        "NatGatewayId": "nat-1",
        "Tags": [{"Key": "Name", "Value": "example-account-nat"}],
        "NatGatewayAddresses": [{"PublicIp": "203.0.113.9"}],
    }
    assert safe_item("NatGateway", item) == item


def test_every_sample_type_declares_a_policy() -> None:
    assert not set(KEEP) & PLAIN_TYPES
    assert set(_SAMPLE_TYPES) == set(KEEP) | PLAIN_TYPES


def test_an_undeclared_type_is_refused() -> None:
    with pytest.raises(ValueError):
        safe_item("SomethingNew", {"Id": "1"})


def test_the_net_covers_plain_types() -> None:
    body = safe_item(
        "Vpc",
        {
            "VpcId": "vpc-1",
            "ClientToken": PLACEHOLDER,
            "Nested": [{"Password": PLACEHOLDER}],
            "Tags": [{"Key": "api-token", "Value": PLACEHOLDER}, {"Key": "Name", "Value": "core"}],
            "Note": "AKIAIOSFODNN7EXAMPLE",
            "Link": "https://user:example@host.example.com/",
        },
    )
    assert body == {"VpcId": "vpc-1", "Nested": [{}], "Tags": [{"Key": "Name", "Value": "core"}]}


def test_a_secret_tag_is_dropped_whatever_case_its_field_names_have() -> None:
    tags = [{"key": "vpn-password", "value": PLACEHOLDER}, {"key": "Name", "value": "core"}]
    assert safe_item("Vpc", {"tags": tags}) == {"tags": [{"key": "Name", "value": "core"}]}


def test_ordinary_words_are_not_treated_as_secrets() -> None:
    item = {"VpcId": "vpc-1", "Note": "Basic authentication required", "KeyName": "core"}
    assert safe_item("Vpc", item) == item


def test_the_graph_drops_secret_tags_and_values() -> None:
    assert _tags([{"Key": "db-password", "Value": PLACEHOLDER}, {"Key": "Team", "Value": "core"}]) == {"Team": "core"}
    assert _tags([{"Key": "Note", "Value": "password=examplevalue"}]) is None
    assert _tag_name([{"Key": "Name", "Value": "Basic dXNlcjpwYXNzd29yZA=="}]) is None
    assert _stored("AKIAIOSFODNN7EXAMPLE") is None
    assert _stored("web") == "web"


def test_filtered_integrations_still_link_to_their_load_balancers() -> None:
    arn = "arn:aws:elasticloadbalancing:eu-west-1:1:loadbalancer/app/web/abc"
    dns = {"web-1.eu-west-1.elb.amazonaws.com": arn}
    url = "http://web-1.eu-west-1.elb.amazonaws.com/path?key=value"

    rest = safe_item(
        "ApiGatewayResource",
        {
            "id": "res1",
            "path": "/a",
            "resourceMethods": {
                "GET": {"methodIntegration": {"uri": url}},
                "PUT": {"methodIntegration": {"connectionType": "VPC_LINK", "connectionId": "link1"}},
            },
        },
    )
    link = safe_item("ApiGatewayVpcLink", {"id": "link1", "targetArns": ["other-arn"]})
    found = _rest_integrated_lbs([rest], {link["id"]: link["targetArns"]}, dns)
    assert found == {arn, "other-arn"}

    http = safe_item("ApiGatewayIntegration", {"IntegrationId": "i1", "IntegrationUri": url})
    assert _integration_lb(http["IntegrationUri"], dns) == arn
    listener = safe_item(
        "ApiGatewayIntegration",
        {"IntegrationId": "i2", "IntegrationUri": "arn:aws:elasticloadbalancing:eu-west-1:1:listener/app/web/abc/def"},
    )
    assert _integration_lb(listener["IntegrationUri"], dns) == arn
