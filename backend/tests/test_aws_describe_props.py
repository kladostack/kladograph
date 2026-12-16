"""Describe fields copied onto existing AWS nodes. No cloud calls."""
from __future__ import annotations

from collector.aws.fetch import (
    _collect_api_gateways,
    _collect_cloudfront,
    _collect_customer_gateways,
    _collect_load_balancers,
    _collect_nat_gateways,
    _collect_shield,
    _collect_waf,
    _collect_transit_gateway_peerings,
    _collect_transit_gateways,
    _collect_vpn_connections,
    _collect_vpn_gateways,
    _collect_vpcs,
    _encryption_state,
    _integration_lb,
    _lb_public_ip,
    _nat_address_props,
    _outside_ip_address,
    _rest_integrated_lbs,
    _shield_target,
    _stored,
    _tags,
    _vpn_routes,
    _waf_rule_rows,
    _waf_target,
    _waf_web_acls,
)
from collector.aws.schema import (
    REL_CONNECTS,
    REL_CONTAINS,
    REL_HAS_LOAD_BALANCER,
    REL_IN_AZ,
    REL_IN_REGION,
    REL_HAS_API_GATEWAY,
    REL_INTEGRATES_WITH,
    REL_PROTECTS,
)
from common.topology import Topology


def _node(topo: Topology, label: str, node_id: str):
    for node in topo.nodes:
        if node.label == label and node.id == node_id:
            return node
    raise AssertionError(f"missing {label} {node_id}")


class _Ec2:
    def __init__(self, **payloads: object) -> None:
        self._payloads = payloads

    def can_paginate(self, _method: str) -> bool:
        return False

    def __getattr__(self, name: str):
        if name not in self._payloads:
            raise AttributeError(name)

        def call(**kwargs):
            payload = self._payloads[name]
            if callable(payload):
                return payload(**kwargs)
            return payload

        return call


def test_stored_keeps_false_and_drops_empty() -> None:
    assert _stored(False) is False
    assert _stored(0) == 0
    assert _stored("") is None
    assert _stored([]) is None
    assert _stored({}) is None
    assert _stored(None) is None
    assert _stored("enable") == "enable"


def test_tags_dict_or_none() -> None:
    assert _tags(None) is None
    assert _tags([]) is None
    assert _tags([{"Key": "Name", "Value": ""}, {"Key": "", "Value": "x"}]) is None
    assert _tags([{"Key": "Name", "Value": "app"}, {"Key": "env", "Value": "prod"}]) == {
        "Name": "app",
        "env": "prod",
    }


def test_vpn_routes_and_outside_addresses() -> None:
    assert _vpn_routes(None) is None
    assert _vpn_routes([{"DestinationCidrBlock": "10.1.0.0/16"}]) is None
    assert _vpn_routes(
        [
            {"DestinationCidrBlock": "10.1.0.0/16", "State": "available"},
            {"DestinationCidrBlock": "", "State": "available"},
        ]
    ) == ["10.1.0.0/16 available"]

    one = {"VgwTelemetry": [{"OutsideIpAddress": "203.0.113.9"}]}
    assert _outside_ip_address(one) == "203.0.113.9"

    many = {
        "VgwTelemetry": [
            {"OutsideIpAddress": "203.0.113.9"},
            {"OutsideIpAddress": "203.0.113.10"},
            {"OutsideIpAddress": "203.0.113.9"},
        ],
        "Options": {"TunnelOptions": [{"OutsideIpAddress": "203.0.113.10"}, {"OutsideIpAddress": "198.51.100.4"}]},
    }
    assert _outside_ip_address(many) == ["203.0.113.9", "203.0.113.10", "198.51.100.4"]
    assert _outside_ip_address({"Options": {}}) is None


def test_encryption_state_prefers_state_then_support() -> None:
    assert _encryption_state({}) is None
    assert _encryption_state({"EncryptionSupport": "enable"}) == "enable"
    assert _encryption_state({"EncryptionState": "disabled", "EncryptionSupport": "enable"}) == "disabled"
    assert _encryption_state({"EncryptionState": "", "EncryptionSupport": "enable"}) == "enable"
    assert _encryption_state({"EncryptionState": None}) is None


def test_nat_address_scalars_and_list() -> None:
    assert _nat_address_props(None) == {
        "publicIp": None,
        "privateIp": None,
        "isPrimary": None,
        "addresses": None,
    }
    single = _nat_address_props(
        [{"PublicIp": "203.0.113.5", "PrivateIp": "10.0.0.5", "IsPrimary": False}]
    )
    assert single["publicIp"] == "203.0.113.5"
    assert single["privateIp"] == "10.0.0.5"
    assert single["isPrimary"] is False
    assert single["addresses"] is None

    several = _nat_address_props(
        [
            {"PublicIp": "203.0.113.5", "PrivateIp": "10.0.0.5", "IsPrimary": False},
            {"PrivateIp": "10.0.0.6", "IsPrimary": True},
        ]
    )
    assert several["publicIp"] is None
    assert several["privateIp"] == "10.0.0.6"
    assert several["isPrimary"] is True
    assert several["addresses"] == [
        "203.0.113.5 10.0.0.5 primary=false",
        "10.0.0.6 primary=true",
    ]


def test_collectors_copy_describe_fields_and_skip_secrets() -> None:
    topo = Topology("aws")
    _collect_vpcs(
        _Ec2(
            describe_vpcs={
                "Vpcs": [
                    {
                        "VpcId": "vpc-1",
                        "CidrBlock": "10.0.0.0/16",
                        "InstanceTenancy": "default",
                        "IsDefault": False,
                        "Tags": [{"Key": "Name", "Value": "app"}],
                    }
                ]
            }
        ),
        "eu-central-1",
        "111",
        topo,
    )
    vpc = _node(topo, "Vpc", "111::vpc-1")
    assert vpc.properties["instanceTenancy"] == "default"
    assert vpc.properties["isDefault"] is False
    assert vpc.properties["name"] == "app"
    assert vpc.properties["tags"] == {"Name": "app"}

    _collect_transit_gateways(
        [
            {
                "TransitGatewayId": "tgw-1",
                "OwnerId": "111",
                "State": "available",
                "Description": "hub",
                "Options": {
                    "AmazonSideAsn": 64512,
                    "DefaultRouteTableAssociation": "enable",
                    "DefaultRouteTablePropagation": "enable",
                    "VpnEcmpSupport": "enable",
                    "DnsSupport": "enable",
                    "MulticastSupport": "disable",
                    "EncryptionSupport": "enable",
                },
                "Tags": [{"Key": "Name", "Value": "hub"}],
            }
        ],
        "eu-central-1",
        "111",
        topo,
        {},
    )
    tgw = _node(topo, "TransitGateway", "111::tgw-1")
    assert tgw.properties["asn"] == 64512
    assert "amazonSideAsn" not in tgw.properties
    assert tgw.properties["encryptionState"] == "enable"
    assert tgw.properties["description"] == "hub"
    assert tgw.properties["multicastSupport"] == "disable"
    assert tgw.properties["tags"]["Name"] == "hub"

    _collect_vpn_gateways(
        _Ec2(
            describe_vpn_gateways={
                "VpnGateways": [
                    {
                        "VpnGatewayId": "vgw-1",
                        "State": "available",
                        "AmazonSideAsn": 64513,
                        "Type": "ipsec.1",
                        "Tags": [],
                    }
                ]
            }
        ),
        "111",
        topo,
    )
    vgw = _node(topo, "VpnGateway", "vgw-1")
    assert vgw.properties["amazonSideAsn"] == 64513
    assert vgw.properties["type"] == "ipsec.1"
    assert "tags" not in vgw.properties

    _collect_customer_gateways(_Ec2(describe_customer_gateways={"CustomerGateways": [{
        "CustomerGatewayId": "cgw-1",
        "IpAddress": "198.51.100.8",
        "State": "available",
        "BgpAsn": "65000",
        "Type": "ipsec.1",
        "Tags": [{"Key": "Name", "Value": "branch"}],
    }]}), "111", "eu-central-1", {}, topo)
    cgw = _node(topo, "CustomerGateway", "cgw-1")
    assert cgw.properties["bgpAsn"] == "65000"
    assert cgw.properties["type"] == "ipsec.1"
    assert cgw.properties["tags"] == {"Name": "branch"}

    _collect_vpn_connections(
        _Ec2(
            describe_vpn_connections={
                "VpnConnections": [
                    {
                        "VpnConnectionId": "vpn-1",
                        "State": "available",
                        "CustomerGatewayId": "cgw-1",
                        "CustomerGatewayConfiguration": "secret-config",
                        "Options": {
                            "StaticRoutesOnly": False,
                            "LocalIpv4NetworkCidr": "0.0.0.0/0",
                            "RemoteIpv4NetworkCidr": "",
                            "TunnelOptions": [
                                {"OutsideIpAddress": "203.0.113.9", "PreSharedKey": "aaa"},
                            ],
                        },
                        "Routes": [{"DestinationCidrBlock": "10.2.0.0/16", "State": "available"}],
                        "VgwTelemetry": [{"OutsideIpAddress": "203.0.113.9"}],
                        "Tags": [{"Key": "Name", "Value": "vpn"}],
                    }
                ]
            }
        ),
        "111111111111",
        topo,
    )
    vpn = _node(topo, "VpnConnection", "vpn-1")
    assert vpn.properties["staticRoutesOnly"] is False
    assert vpn.properties["localIpv4NetworkCidr"] == "0.0.0.0/0"
    assert "remoteIpv4NetworkCidr" not in vpn.properties
    assert vpn.properties["vpnRoutes"] == ["10.2.0.0/16 available"]
    assert "routes" not in vpn.properties
    assert vpn.properties["outsideIpAddress"] == "203.0.113.9"
    assert "asn" not in vpn.properties
    assert "CustomerGatewayConfiguration" not in vpn.properties
    assert "PreSharedKey" not in vpn.properties
    assert vpn.properties["tags"] == {"Name": "vpn"}

    _collect_nat_gateways(
        _Ec2(
            describe_nat_gateways={
                "NatGateways": [
                    {
                        "NatGatewayId": "nat-1",
                        "SubnetId": "subnet-1",
                        "State": "available",
                        "ConnectivityType": "public",
                        "NatGatewayAddresses": [
                            {"PublicIp": "203.0.113.5", "PrivateIp": "10.0.0.5", "IsPrimary": True}
                        ],
                        "Tags": [{"Key": "Name", "Value": "nat"}],
                    },
                    {
                        "NatGatewayId": "nat-2",
                        "State": "available",
                        "ConnectivityType": "private",
                        "NatGatewayAddresses": [
                            {"PublicIp": "203.0.113.6", "PrivateIp": "10.0.1.5", "IsPrimary": False},
                            {"PublicIp": "203.0.113.7", "PrivateIp": "10.0.1.6", "IsPrimary": True},
                        ],
                    },
                ]
            }
        ),
        "eu-central-1",
        "111",
        topo,
    )
    nat = _node(topo, "NatGateway", "111::nat-1")
    assert nat.properties["publicIp"] == "203.0.113.5"
    assert nat.properties["isPrimary"] is True
    assert "addresses" not in nat.properties
    assert "availabilityMode" not in nat.properties
    assert nat.properties["connectivityType"] == "public"
    second = _node(topo, "NatGateway", "111::nat-2")
    assert second.properties["publicIp"] == "203.0.113.7"
    assert second.properties["addresses"] == [
        "203.0.113.6 10.0.1.5 primary=false",
        "203.0.113.7 10.0.1.6 primary=true",
    ]


def test_peering_stub_does_not_invent_describe_fields() -> None:
    topo = Topology("aws")
    _collect_transit_gateway_peerings(
        _Ec2(
            describe_transit_gateway_peering_attachments={
                "TransitGatewayPeeringAttachments": [
                    {
                        "State": "available",
                        "RequesterTgwInfo": {
                            "TransitGatewayId": "tgw-local",
                            "OwnerId": "111",
                            "Region": "eu-central-1",
                        },
                        "AccepterTgwInfo": {
                            "TransitGatewayId": "tgw-remote",
                            "OwnerId": "222",
                            "Region": "eu-west-1",
                        },
                    }
                ]
            }
        ),
        topo,
        "eu-central-1",
        {},
        "111",
        {"tgw-local"},
    )
    for node in topo.nodes:
        assert node.label == "TransitGateway"
        for key in (
            "tags",
            "description",
            "encryptionState",
            "dnsSupport",
            "amazonSideAsn",
        ):
            assert key not in node.properties


def _edges(topo: Topology, rel: str, src_label: str, src_id: str, dst_label: str, dst_id: str) -> int:
    return sum(
        1
        for edge in topo.edges
        if (
            edge.type,
            edge.from_label,
            edge.from_id,
            edge.to_label,
            edge.to_id,
        )
        == (rel, src_label, src_id, dst_label, dst_id)
    )


def test_lb_public_ip_skips_internal_and_dedupes() -> None:
    assert _lb_public_ip({"Scheme": "internal", "AvailabilityZones": [
        {"LoadBalancerAddresses": [{"IpAddress": "10.0.0.5"}]}
    ]}) is None
    assert _lb_public_ip({"Scheme": "internet-facing", "AvailabilityZones": []}) is None
    assert _lb_public_ip({
        "Scheme": "internet-facing",
        "AvailabilityZones": [
            {"LoadBalancerAddresses": [{"IpAddress": "203.0.113.10"}, {"PrivateIPv4Address": "10.0.0.5"}]},
            {"LoadBalancerAddresses": [{"IpAddress": "203.0.113.10"}, {"IpAddress": "203.0.113.11"}]},
        ],
    }) == ["203.0.113.10", "203.0.113.11"]
    assert _lb_public_ip({
        "Scheme": "example-scheme",
        "AvailabilityZones": [{"LoadBalancerAddresses": [{"IpAddress": "203.0.113.8"}]}],
    }) == "203.0.113.8"


def test_collect_load_balancers_links_known_parents_and_keeps_orphans() -> None:
    topo = Topology("aws")
    topo.add_node("Account", "111", accountId="111")
    topo.add_node("Region", "eu-central-1", name="eu-central-1")
    topo.add_node("AvailabilityZone", "eu-central-1a", name="eu-central-1a")
    topo.add_node("AvailabilityZone", "eu-central-1b", name="eu-central-1b")
    topo.add_node("Vpc", "111::vpc-1", vpcId="vpc-1", cidr="10.0.0.0/16")
    topo.add_node("Subnet", "111::subnet-a", subnetId="subnet-a", cidr="10.0.1.0/24")
    topo.add_node("Subnet", "111::subnet-b", subnetId="subnet-b", cidr="10.0.2.0/24")
    before = {(node.label, node.id) for node in topo.nodes}

    public = "arn:aws:elasticloadbalancing:eu-central-1:111:loadbalancer/net/pub/abc"
    internal = "arn:aws:elasticloadbalancing:eu-central-1:111:loadbalancer/app/int/def"
    gateway = "arn:aws:elasticloadbalancing:eu-central-1:111:loadbalancer/gwy/gw/ghi"
    orphan = "arn:aws:elasticloadbalancing:eu-central-1:111:loadbalancer/net/orphan/jkl"

    _collect_load_balancers(
        _Ec2(
            describe_load_balancers={
                "LoadBalancers": [
                    {
                        "LoadBalancerArn": public,
                        "LoadBalancerName": "pub",
                        "DNSName": "pub.elb.amazonaws.com",
                        "Scheme": "internet-facing",
                        "State": {"Code": "active"},
                        "Type": "network",
                        "IpAddressType": "ipv4",
                        "VpcId": "vpc-1",
                        "SecurityGroups": ["sg-1"],
                        "AvailabilityZones": [
                            {
                                "ZoneName": "eu-central-1a",
                                "SubnetId": "subnet-a",
                                "LoadBalancerAddresses": [{"IpAddress": "203.0.113.10"}],
                            },
                            {
                                "ZoneName": "eu-central-1b",
                                "SubnetId": "subnet-b",
                                "LoadBalancerAddresses": [{"IpAddress": "203.0.113.11"}],
                            },
                        ],
                    },
                    {
                        "LoadBalancerArn": internal,
                        "LoadBalancerName": "int",
                        "DNSName": "int.elb.amazonaws.com",
                        "Scheme": "internal",
                        "State": {"Code": "provisioning"},
                        "Type": "application",
                        "IpAddressType": "dualstack",
                        "VpcId": "vpc-1",
                        "AvailabilityZones": [
                            {
                                "ZoneName": "eu-central-1a",
                                "SubnetId": "subnet-a",
                                "LoadBalancerAddresses": [{"IpAddress": "10.0.1.20"}],
                            }
                        ],
                    },
                    {
                        "LoadBalancerArn": gateway,
                        "LoadBalancerName": "gw",
                        "DNSName": "gw.elb.amazonaws.com",
                        "Scheme": "internet-facing",
                        "State": {"Code": "active"},
                        "Type": "gateway",
                        "IpAddressType": "ipv4",
                        "VpcId": "vpc-1",
                        "AvailabilityZones": [
                            {"ZoneName": "eu-central-1a", "SubnetId": "subnet-a"}
                        ],
                    },
                    {
                        "LoadBalancerArn": orphan,
                        "LoadBalancerName": "orphan",
                        "Scheme": "internet-facing",
                        "State": {"Code": "active"},
                        "Type": "network",
                        "VpcId": "vpc-missing",
                        "AvailabilityZones": [
                            {"ZoneName": "eu-central-1c", "SubnetId": "subnet-missing"}
                        ],
                    },
                    {"LoadBalancerName": "no-arn", "Type": "application"},
                ]
            }
        ),
        "eu-central-1",
        "111",
        topo,
    )

    added = {(node.label, node.id) for node in topo.nodes} - before
    assert added == {
        ("LoadBalancer", public),
        ("LoadBalancer", internal),
        ("LoadBalancer", gateway),
        ("LoadBalancer", orphan),
    }

    pub = _node(topo, "LoadBalancer", public)
    assert pub.properties["lbArn"] == public
    assert pub.properties["name"] == "pub"
    assert pub.properties["dnsName"] == "pub.elb.amazonaws.com"
    assert pub.properties["scheme"] == "internet-facing"
    assert pub.properties["state"] == "active"
    assert pub.properties["type"] == "network"
    assert pub.properties["ipAddressType"] == "ipv4"
    assert pub.properties["publicIp"] == ["203.0.113.10", "203.0.113.11"]
    assert pub.properties["accountId"] == "111"
    assert pub.properties["region"] == "eu-central-1"
    assert "cidr" not in pub.properties
    assert "SecurityGroups" not in pub.properties
    assert "subnetId" not in pub.properties

    hidden = _node(topo, "LoadBalancer", internal)
    assert hidden.properties["scheme"] == "internal"
    assert hidden.properties["type"] == "application"
    assert hidden.properties["state"] == "provisioning"
    assert hidden.properties["ipAddressType"] == "dualstack"
    assert "publicIp" not in hidden.properties

    gw = _node(topo, "LoadBalancer", gateway)
    assert gw.properties["type"] == "gateway"
    assert "publicIp" not in gw.properties

    assert _edges(topo, REL_CONTAINS, "Account", "111", "LoadBalancer", public) == 1
    assert _edges(topo, REL_IN_REGION, "LoadBalancer", public, "Region", "eu-central-1") == 1
    assert _edges(topo, REL_IN_AZ, "LoadBalancer", public, "AvailabilityZone", "eu-central-1a") == 1
    assert _edges(topo, REL_IN_AZ, "LoadBalancer", public, "AvailabilityZone", "eu-central-1b") == 1
    assert _edges(topo, REL_HAS_LOAD_BALANCER, "Vpc", "111::vpc-1", "LoadBalancer", public) == 1
    assert _edges(topo, REL_HAS_LOAD_BALANCER, "Subnet", "111::subnet-a", "LoadBalancer", public) == 1
    assert _edges(topo, REL_HAS_LOAD_BALANCER, "Subnet", "111::subnet-b", "LoadBalancer", public) == 1
    assert _edges(topo, REL_HAS_LOAD_BALANCER, "Subnet", "111::subnet-a", "LoadBalancer", internal) == 1

    lone = _node(topo, "LoadBalancer", orphan)
    assert lone.properties["name"] == "orphan"
    assert _edges(topo, REL_CONTAINS, "Account", "111", "LoadBalancer", orphan) == 1
    assert _edges(topo, REL_IN_REGION, "LoadBalancer", orphan, "Region", "eu-central-1") == 1
    assert _edges(topo, REL_IN_AZ, "LoadBalancer", orphan, "AvailabilityZone", "eu-central-1c") == 0
    assert _edges(topo, REL_HAS_LOAD_BALANCER, "Vpc", "111::vpc-missing", "LoadBalancer", orphan) == 0
    assert _edges(topo, REL_HAS_LOAD_BALANCER, "Subnet", "111::subnet-missing", "LoadBalancer", orphan) == 0
    assert _node(topo, "Subnet", "111::subnet-a").properties["cidr"] == "10.0.1.0/24"


def test_collect_cloudfront_uses_distribution_id_and_account_contains() -> None:
    topo = Topology("aws")
    topo.add_node("Account", "111", accountId="111")
    topo.add_node("Region", "eu-central-1", name="eu-central-1")
    dist_id = "E1EXAMPLE"
    comment_only = "E2COMMENT"

    _collect_cloudfront(
        _Ec2(
            list_distributions={
                "DistributionList": {
                    "Items": [
                        {
                            "Id": dist_id,
                            "Status": "Deployed",
                            "DomainName": "d111.cloudfront.net",
                            "Comment": "unused when an alias is present",
                            "Aliases": {"Quantity": 1, "Items": ["app.example.com"]},
                            "Origins": {
                                "Items": [
                                    {"Id": "alb-origin", "DomainName": "origin.example.com"},
                                    {"Id": "", "DomainName": "skipped.example.com"},
                                    {"Id": "empty-domain", "DomainName": ""},
                                    {},
                                ]
                            },
                            "OriginGroups": {"Items": [{"Id": "og-1"}]},
                            "DefaultCacheBehavior": {"TargetOriginId": "alb-origin"},
                            "CacheBehaviors": {
                                "Items": [
                                    {"PathPattern": "/api/*", "TargetOriginId": "og-1"},
                                    {"PathPattern": "/skip", "TargetOriginId": ""},
                                ]
                            },
                        },
                        {
                            "Id": comment_only,
                            "Comment": "comment-only",
                            "DomainName": "d222.cloudfront.net",
                            "DefaultCacheBehavior": {"TargetOriginId": "only-origin"},
                            "Origins": {
                                "Items": [{"Id": "only-origin", "DomainName": "only.example.com"}]
                            },
                        },
                        {"DomainName": "noid.cloudfront.net", "Comment": "no id"},
                    ]
                }
            }
        ),
        "111",
        topo,
    )

    added = {node.id for node in topo.nodes if node.label == "CloudFront"}
    assert added == {dist_id, comment_only}
    assert f"111::{dist_id}" not in added

    node = _node(topo, "CloudFront", dist_id)
    assert node.id == dist_id
    assert node.properties["distributionId"] == dist_id
    assert node.properties["name"] == "app.example.com"
    assert node.properties["domainName"] == "d111.cloudfront.net"
    assert node.properties["status"] == "Deployed"
    assert node.properties["accountId"] == "111"
    assert "region" not in node.properties
    assert node.properties["origins"] == [
        {"name": "alb-origin", "domain": "origin.example.com"},
    ]
    assert node.properties["behaviors"] == [
        {"pathPattern": "Default (*)", "target": "alb-origin", "originGroup": False},
        {"pathPattern": "/api/*", "target": "og-1", "originGroup": True},
    ]
    assert _edges(topo, REL_CONTAINS, "Account", "111", "CloudFront", dist_id) == 1
    cf_edges = [
        edge
        for edge in topo.edges
        if edge.from_label == "CloudFront" or edge.to_label == "CloudFront"
    ]
    assert {(edge.type, edge.from_label, edge.to_label) for edge in cf_edges} == {
        (REL_CONTAINS, "Account", "CloudFront")
    }
    assert _edges(topo, REL_IN_REGION, "CloudFront", dist_id, "Region", "eu-central-1") == 0

    named = _node(topo, "CloudFront", comment_only)
    assert named.properties["name"] == "comment-only"
    assert "status" not in named.properties
    assert named.properties["behaviors"] == [
        {"pathPattern": "Default (*)", "target": "only-origin", "originGroup": False},
    ]


def test_collect_api_gateways_keeps_regional_endpoints_and_methods() -> None:
    topo = Topology("aws")
    topo.add_node("Account", "111", accountId="111")
    topo.add_node("Region", "eu-central-1", name="eu-central-1")
    rest_id = "abc123"
    http_id = "http123"
    ws_id = "ws123"
    rest_arn = f"arn:aws:apigateway:eu-central-1::/restapis/{rest_id}"
    http_arn = f"arn:aws:apigateway:eu-central-1::/apis/{http_id}"
    ws_arn = f"arn:aws:apigateway:eu-central-1::/apis/{ws_id}"

    _collect_api_gateways(
        _Ec2(
            get_rest_apis={
                "items": [
                    {
                        "id": rest_id,
                        "name": "orders",
                        "description": "order API",
                        "endpointConfiguration": {"types": ["REGIONAL"]},
                    },
                    {"name": "no-id"},
                ]
            },
            get_resources={
                "items": [
                    {"path": "/orders/{id}", "resourceMethods": {"GET": {}, "DELETE": {}}},
                    {"path": "/orders", "resourceMethods": {"POST": {}, "GET": {}}},
                    {"path": "/", "resourceMethods": {}},
                    {"path": "/skip"},
                ]
            },
            get_stages={"item": [{"stageName": "prod"}, {"stageName": "dev"}, {"stageName": ""}]},
        ),
        _Ec2(
            get_apis={
                "Items": [
                    {
                        "ApiId": http_id,
                        "Name": "pets",
                        "ProtocolType": "HTTP",
                        "ApiEndpoint": "https://http123.execute-api.eu-central-1.amazonaws.com",
                        "Description": "pet API",
                    },
                    {
                        "ApiId": ws_id,
                        "Name": "feed",
                        "ProtocolType": "WEBSOCKET",
                        "ApiEndpoint": "wss://ws123.execute-api.eu-central-1.amazonaws.com",
                    },
                    {"Name": "missing"},
                ]
            },
            get_routes=lambda **kwargs: {
                "Items": (
                    [
                        {"RouteKey": "GET /pets/{id}"},
                        {"RouteKey": "POST /pets"},
                        {"RouteKey": ""},
                    ]
                    if kwargs.get("ApiId") == http_id
                    else [{"RouteKey": "$connect"}, {"RouteKey": "$disconnect"}]
                )
            },
            get_stages=lambda **kwargs: {
                "Items": (
                    [{"StageName": "$default"}, {"StageName": "v1"}]
                    if kwargs.get("ApiId") == http_id
                    else [{"StageName": "$default"}]
                )
            },
        ),
        "eu-central-1",
        "111",
        topo,
    )

    added = {node.id for node in topo.nodes if node.label == "ApiGateway"}
    assert added == {rest_arn, http_arn, ws_arn}
    assert f"111::{rest_id}" not in added

    rest = _node(topo, "ApiGateway", rest_arn)
    assert rest.properties["apiArn"] == rest_arn
    assert rest.properties["apiId"] == rest_id
    assert rest.properties["name"] == "orders"
    assert rest.properties["protocol"] == "REST"
    assert rest.properties["endpointType"] == "REGIONAL"
    assert rest.properties["description"] == "order API"
    assert rest.properties["accountId"] == "111"
    assert rest.properties["region"] == "eu-central-1"
    assert rest.properties["endpoint"] == [
        f"https://{rest_id}.execute-api.eu-central-1.amazonaws.com/prod",
        f"https://{rest_id}.execute-api.eu-central-1.amazonaws.com/dev",
    ]
    assert rest.properties["methods"] == [
        {"method": "GET", "path": "/orders"},
        {"method": "POST", "path": "/orders"},
        {"method": "DELETE", "path": "/orders/{id}"},
        {"method": "GET", "path": "/orders/{id}"},
    ]
    assert _edges(topo, REL_CONTAINS, "Account", "111", "ApiGateway", rest_arn) == 1
    assert _edges(topo, REL_IN_REGION, "ApiGateway", rest_arn, "Region", "eu-central-1") == 1
    rest_edges = [
        edge
        for edge in topo.edges
        if edge.from_id == rest_arn or edge.to_id == rest_arn
    ]
    assert {(edge.type, edge.from_label, edge.to_label) for edge in rest_edges} == {
        (REL_CONTAINS, "Account", "ApiGateway"),
        (REL_IN_REGION, "ApiGateway", "Region"),
    }

    http = _node(topo, "ApiGateway", http_arn)
    assert http.properties["protocol"] == "HTTP"
    assert "endpointType" not in http.properties
    assert http.properties["endpoint"] == [
        "https://http123.execute-api.eu-central-1.amazonaws.com",
        "https://http123.execute-api.eu-central-1.amazonaws.com/v1",
    ]
    assert http.properties["methods"] == [
        {"method": "POST", "path": "/pets"},
        {"method": "GET", "path": "/pets/{id}"},
    ]
    assert _edges(topo, REL_CONTAINS, "Account", "111", "ApiGateway", http_arn) == 1
    assert _edges(topo, REL_IN_REGION, "ApiGateway", http_arn, "Region", "eu-central-1") == 1

    ws = _node(topo, "ApiGateway", ws_arn)
    assert ws.properties["protocol"] == "WEBSOCKET"
    assert ws.properties["name"] == "feed"
    assert ws.properties["endpoint"] == "wss://ws123.execute-api.eu-central-1.amazonaws.com"
    assert ws.properties["methods"] == [
        {"method": "$connect", "path": "$connect"},
        {"method": "$disconnect", "path": "$disconnect"},
    ]


def test_waf_rule_rows_keep_evaluation_order_and_no_statement_contents() -> None:
    rows = _waf_rule_rows(
        {
            "PreProcessFirewallManagerRuleGroups": [
                {"Name": "fms-pre", "Priority": 0, "OverrideAction": {"None": {}}}
            ],
            "Rules": [
                {
                    "Name": "second",
                    "Priority": 2,
                    "Action": {"Block": {}},
                    "Statement": {"ByteMatchStatement": {"SearchString": b"secret"}},
                },
                {
                    "Name": "first",
                    "Priority": 1,
                    "OverrideAction": {"Count": {}},
                    "Statement": {"ManagedRuleGroupStatement": {"Name": "x"}},
                },
            ],
        }
    )
    assert rows == [
        {"name": "fms-pre", "priority": 0, "action": "None", "type": "FirewallManagerRuleGroup"},
        {"name": "first", "priority": 1, "action": "Count", "type": "ManagedRuleGroup"},
        {"name": "second", "priority": 2, "action": "Block", "type": "ByteMatch"},
    ]


def test_waf_web_acls_follows_the_marker_until_an_empty_page() -> None:
    pages = [
        {"WebACLs": [{"Id": "a"}], "NextMarker": "m1"},
        {"WebACLs": [{"Id": "b"}], "NextMarker": "m2"},
        {"WebACLs": [], "NextMarker": "m2"},
    ]
    seen: list[dict] = []

    class Client:
        def list_web_acls(self, **kwargs):
            seen.append(kwargs)
            return pages[len(seen) - 1]

    assert [row["Id"] for row in _waf_web_acls(Client(), "REGIONAL")] == ["a", "b"]
    assert seen[1]["NextMarker"] == "m1"


def test_waf_target_maps_a_stage_to_its_rest_api() -> None:
    stage = "arn:aws:apigateway:eu-west-1::/restapis/abc/stages/prod"
    assert _waf_target("API_GATEWAY", stage) == (
        "ApiGateway",
        "arn:aws:apigateway:eu-west-1::/restapis/abc",
    )


def test_global_acl_has_no_region_and_an_unattached_acl_is_kept() -> None:
    client = _Ec2(
        list_web_acls={"WebACLs": [{"Name": "edge", "Id": "g", "ARN": "arn:g"}]},
        get_web_acl={"WebACL": {"Name": "edge", "Id": "g", "ARN": "arn:g", "Capacity": 5}},
    )
    topo = Topology("aws")
    _collect_waf(client, "global", "CLOUDFRONT", "111111111111", topo)

    props = _node(topo, "WafWebAcl", "arn:g").properties
    assert "region" not in props
    assert props["scope"] == "CLOUDFRONT"
    assert props["capacity"] == 5
    assert _edges(topo, REL_CONTAINS, "Account", "111111111111", "WafWebAcl", "arn:g") == 1


def test_web_acl_skips_a_resource_this_scan_did_not_find() -> None:
    client = _Ec2(
        list_web_acls={"WebACLs": [{"Name": "web", "Id": "r", "ARN": "arn:r"}]},
        get_web_acl={"WebACL": {"Name": "web", "Id": "r", "ARN": "arn:r"}},
        list_resources_for_web_acl={"ResourceArns": ["arn:unknown"]},
    )
    topo = Topology("aws")
    _collect_waf(client, "eu-west-1", "REGIONAL", "111111111111", topo)

    assert [edge for edge in topo.edges if edge.type == REL_PROTECTS] == []
    assert _edges(topo, REL_IN_REGION, "WafWebAcl", "arn:r", "Region", "eu-west-1") == 1


def test_shield_target_reads_each_arn_form() -> None:
    lb = "arn:aws:elasticloadbalancing:eu-west-1:1:loadbalancer/net/n/abc"
    assert _shield_target(lb, {}) == ("LoadBalancer", lb)
    assert _shield_target("arn:aws:cloudfront::1:distribution/E1", {}) == ("CloudFront", "E1")
    assert _shield_target("arn:aws:ec2:eu-west-1:1:eip-allocation/eipalloc-1", {"eipalloc-1": lb}) == (
        "LoadBalancer",
        lb,
    )
    assert _shield_target("arn:aws:ec2:eu-west-1:1:eip-allocation/eipalloc-2", {"eipalloc-1": lb}) is None
    assert _shield_target("arn:aws:route53:::hostedzone/Z1", {}) is None
    assert _shield_target(None, {}) is None


def test_shield_without_a_subscription_writes_nothing() -> None:
    class NotSubscribed(Exception):
        pass

    class Exceptions:
        ResourceNotFoundException = NotSubscribed

    class Client:
        exceptions = Exceptions

        def describe_subscription(self):
            raise NotSubscribed

    topo = Topology("aws")
    _collect_shield(Client(), "111111111111", topo)

    assert topo.nodes == []


def test_shield_matches_an_nlb_through_its_elastic_ip_and_keeps_undrawn_protections() -> None:
    lb = "arn:aws:elasticloadbalancing:eu-west-1:111111111111:loadbalancer/net/n/abc"
    topo = Topology("aws")
    topo.add_node("LoadBalancer", lb, lbArn=lb, allocationIds=["eipalloc-1"])
    client = _Ec2(
        describe_subscription={"Subscription": {"AutoRenew": "ENABLED"}},
        list_protections={
            "Protections": [
                {"Id": "p1", "ResourceArn": "arn:aws:ec2:eu-west-1:111111111111:eip-allocation/eipalloc-1"},
                {"Id": "p2", "ResourceArn": "arn:aws:route53:::hostedzone/Z1"},
            ]
        },
    )
    _collect_shield(client, "111111111111", topo)

    assert _edges(topo, REL_PROTECTS, "ShieldProtection", "p1", "LoadBalancer", lb) == 1
    assert _node(topo, "ShieldProtection", "p2").properties["autoRenew"] == "ENABLED"
    assert len([edge for edge in topo.edges if edge.type == REL_PROTECTS]) == 1


def test_vpn_connects_to_this_accounts_view_of_the_transit_gateway() -> None:
    account = "111111111111"
    topo = Topology("aws")
    _collect_vpn_connections(
        _Ec2(
            describe_vpn_connections={
                "VpnConnections": [
                    {"VpnConnectionId": "vpn-tgw", "CustomerGatewayId": "cgw-1", "TransitGatewayId": "tgw-1"},
                    {"VpnConnectionId": "vpn-vgw", "CustomerGatewayId": "cgw-1", "VpnGatewayId": "vgw-1"},
                ]
            }
        ),
        account,
        topo,
    )

    tgw_links = [edge for edge in topo.edges if edge.to_label == "TransitGateway"]
    assert [(edge.from_id, edge.to_id) for edge in tgw_links] == [("vpn-tgw", f"{account}::tgw-1")]
    assert _edges(topo, REL_CONNECTS, "VpnConnection", "vpn-vgw", "VpnGateway", "vgw-1") == 1


def test_vpn_gateway_shows_the_outside_ips_of_its_live_connections() -> None:
    topo = Topology("aws")
    topo.add_node("VpnGateway", "vgw-1", vgwId="vgw-1")
    topo.add_node("VpnGateway", "vgw-idle", vgwId="vgw-idle")

    def tunnel(address: str) -> dict[str, list[dict[str, str]]]:
        return {"VgwTelemetry": [{"OutsideIpAddress": address}]}

    _collect_vpn_connections(
        _Ec2(
            describe_vpn_connections={
                "VpnConnections": [
                    {"VpnConnectionId": "a", "VpnGatewayId": "vgw-1", "State": "available", **tunnel("203.0.113.1")},
                    {"VpnConnectionId": "b", "VpnGatewayId": "vgw-1", "State": "available", **tunnel("203.0.113.2")},
                    {"VpnConnectionId": "c", "VpnGatewayId": "vgw-1", "State": "deleted", **tunnel("203.0.113.3")},
                    {"VpnConnectionId": "d", "VpnGatewayId": "vgw-other", "State": "available", **tunnel("203.0.113.4")},
                ]
            }
        ),
        "111111111111",
        topo,
    )

    assert _node(topo, "VpnGateway", "vgw-1").properties["outsideIpAddress"] == ["203.0.113.1", "203.0.113.2"]
    assert "outsideIpAddress" not in _node(topo, "VpnGateway", "vgw-idle").properties
    assert not [node for node in topo.nodes if node.label == "VpnGateway" and node.id == "vgw-other"]


_LB_ARN ="arn:aws:elasticloadbalancing:eu-west-1:1:loadbalancer/app/web/abc"


def test_integration_lb_reads_each_uri_form() -> None:
    dns = {"web-1.eu-west-1.elb.amazonaws.com": _LB_ARN}
    listener = "arn:aws:elasticloadbalancing:eu-west-1:1:listener/app/web/abc/def"
    assert _integration_lb(listener, dns) == _LB_ARN
    assert _integration_lb(_LB_ARN, dns) == _LB_ARN
    assert _integration_lb("https://WEB-1.eu-west-1.elb.amazonaws.com/path", dns) == _LB_ARN
    assert _integration_lb("https://example.com/", dns) is None
    assert _integration_lb("https://${stageVariables.host}/", dns) is None
    assert _integration_lb("arn:aws:apigateway:eu-west-1:lambda:path/functions/x", dns) is None
    assert _integration_lb(None, dns) is None


def test_rest_integrations_resolve_a_vpc_link_and_skip_a_stage_variable() -> None:
    def method(**integration):
        return {"methodIntegration": integration}

    resources = [
        {"resourceMethods": {"GET": method(connectionType="VPC_LINK", connectionId="link1", uri="http://x/")}},
        {"resourceMethods": {"PUT": method(connectionType="VPC_LINK", connectionId="${stageVariables.link}")}},
        {"resourceMethods": {"POST": method(type="AWS_PROXY", uri="arn:aws:apigateway:eu:lambda:path/x")}},
        {"resourceMethods": {"GET": {}}},
    ]
    assert _rest_integrated_lbs(resources, {"link1": [_LB_ARN]}, {}) == {_LB_ARN}


def test_api_without_a_balancer_integration_has_no_edge() -> None:
    topo = Topology("aws")
    topo.add_node("LoadBalancer", _LB_ARN, lbArn=_LB_ARN, dnsName="web.example.com")
    http = _Ec2(
        get_apis={"Items": [{"ApiId": "a1", "Name": "linked"}, {"ApiId": "a2", "Name": "lambda"}]},
        get_routes={"Items": []},
        get_stages={"Items": []},
        get_integrations=lambda ApiId: {
            "Items": [{"IntegrationId": "i", "IntegrationUri": "https://web.example.com/" if ApiId == "a1" else "arn:aws:lambda:x"}]
        },
    )
    rest = _Ec2(get_rest_apis={"items": []}, get_vpc_links={"items": []})
    _collect_api_gateways(rest, http, "eu-west-1", "111111111111", topo)

    links = [edge.from_id for edge in topo.edges if edge.type == REL_INTEGRATES_WITH]
    assert links == ["arn:aws:apigateway:eu-west-1::/apis/a1"]


def test_a_private_api_links_to_the_vpc_of_its_endpoint() -> None:
    topo = Topology("aws")
    topo.add_node("Vpc", "111111111111::vpc-1", vpcId="vpc-1")
    rest = _Ec2(
        get_rest_apis={
            "items": [
                {"id": "p1", "name": "private", "endpointConfiguration": {"types": ["PRIVATE"], "vpcEndpointIds": ["vpce-1", "vpce-gone"]}},
                {"id": "r1", "name": "regional", "endpointConfiguration": {"types": ["REGIONAL"]}},
            ]
        },
        get_vpc_links={"items": []},
        get_resources={"items": []},
        get_stages={"item": []},
    )
    http = _Ec2(get_apis={"Items": []})
    ec2 = _Ec2(describe_vpc_endpoints={"VpcEndpoints": [{"VpcEndpointId": "vpce-1", "VpcId": "vpc-1", "PolicyDocument": "{}"}]})
    _collect_api_gateways(rest, http, "eu-west-1", "111111111111", topo, ec2=ec2)

    links = [(edge.from_id, edge.to_id) for edge in topo.edges if edge.type == REL_HAS_API_GATEWAY]
    assert links == [("111111111111::vpc-1", "arn:aws:apigateway:eu-west-1::/restapis/p1")]


def test_no_private_api_means_no_endpoint_call() -> None:
    topo = Topology("aws")
    rest = _Ec2(
        get_rest_apis={"items": [{"id": "r1", "name": "regional", "endpointConfiguration": {"types": ["EDGE"]}}]},
        get_vpc_links={"items": []},
        get_resources={"items": []},
        get_stages={"item": []},
    )
    # No describe_vpc_endpoints payload: calling it would raise.
    _collect_api_gateways(rest, _Ec2(get_apis={"Items": []}), "eu-west-1", "111111111111", topo, ec2=_Ec2())
    assert not [edge for edge in topo.edges if edge.type == REL_HAS_API_GATEWAY]
