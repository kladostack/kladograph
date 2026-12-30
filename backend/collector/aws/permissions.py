"""Calls the read-only role is not allowed to make, and what a denied one keeps.

A scan is split into parts. Every row is stamped with the part that wrote it,
so a denied call keeps the old rows of its own part only, and the rest of the
account is still cleaned up. Only the action is reported, never the provider's
error text.
"""
from __future__ import annotations

from botocore.exceptions import ClientError

# ForbiddenException: the SSO user has no access to that role in that account.
DENIED_CODES = {"AccessDenied", "AccessDeniedException", "UnauthorizedOperation", "ForbiddenException"}

# API operation -> the IAM action that allows it, for every call a scan makes.
# The same actions are in deploy/iam/read-only-role-permissions.json.
ACTIONS: dict[str, str] = {
    "DescribeAvailabilityZones": "ec2:DescribeAvailabilityZones",
    "DescribeCustomerGateways": "ec2:DescribeCustomerGateways",
    "DescribeInternetGateways": "ec2:DescribeInternetGateways",
    "DescribeNatGateways": "ec2:DescribeNatGateways",
    "DescribeRouteTables": "ec2:DescribeRouteTables",
    "DescribeSubnets": "ec2:DescribeSubnets",
    "DescribeTransitGatewayAttachments": "ec2:DescribeTransitGatewayAttachments",
    "DescribeTransitGatewayPeeringAttachments": "ec2:DescribeTransitGatewayPeeringAttachments",
    "DescribeTransitGatewayRouteTables": "ec2:DescribeTransitGatewayRouteTables",
    "DescribeTransitGateways": "ec2:DescribeTransitGateways",
    "DescribeVpcEndpoints": "ec2:DescribeVpcEndpoints",
    "DescribeVpcPeeringConnections": "ec2:DescribeVpcPeeringConnections",
    "DescribeVpcs": "ec2:DescribeVpcs",
    "DescribeVpnConnections": "ec2:DescribeVpnConnections",
    "DescribeVpnGateways": "ec2:DescribeVpnGateways",
    "GetTransitGatewayRouteTablePropagations": "ec2:GetTransitGatewayRouteTablePropagations",
    "SearchTransitGatewayRoutes": "ec2:SearchTransitGatewayRoutes",
    "DescribeLoadBalancers": "elasticloadbalancing:DescribeLoadBalancers",
    "GetRestApis": "apigateway:GET",
    "GetResources": "apigateway:GET",
    "GetStages": "apigateway:GET",
    "GetVpcLinks": "apigateway:GET",
    "GetApis": "apigateway:GET",
    "GetRoutes": "apigateway:GET",
    "GetIntegrations": "apigateway:GET",
    "ListDistributions": "cloudfront:ListDistributions",
    "GetWebACL": "wafv2:GetWebACL",
    "ListResourcesForWebACL": "wafv2:ListResourcesForWebACL",
    "ListWebACLs": "wafv2:ListWebACLs",
    "DescribeSubscription": "shield:DescribeSubscription",
    "ListProtections": "shield:ListProtections",
    "DescribeConnections": "directconnect:DescribeConnections",
    "DescribeLags": "directconnect:DescribeLags",
    "DescribeVirtualInterfaces": "directconnect:DescribeVirtualInterfaces",
    "DescribeDirectConnectGateways": "directconnect:DescribeDirectConnectGateways",
    "DescribeDirectConnectGatewayAssociations": "directconnect:DescribeDirectConnectGatewayAssociations",
}

# Calls made only with COLLECT_SECURITY_RULES. Their policy is optional and on
# its own, in deploy/iam/read-only-role-security-rules.json.
SECURITY_RULE_ACTIONS: dict[str, str] = {
    "DescribeNetworkAcls": "ec2:DescribeNetworkAcls",
    "DescribeSecurityGroups": "ec2:DescribeSecurityGroups",
    "DescribeSecurityGroupVpcAssociations": "ec2:DescribeSecurityGroupVpcAssociations",
    "DescribeNetworkInterfaces": "ec2:DescribeNetworkInterfaces",
    "DescribeManagedPrefixLists": "ec2:DescribeManagedPrefixLists",
    "GetManagedPrefixListEntries": "ec2:GetManagedPrefixListEntries",
}

# The parts of a scan.
CLOUDFRONT = "cloudfront"
WAF_GLOBAL = "waf-global"
SHIELD = "shield"
TGWS = "transit-gateways"
TGW_ATTACHMENTS = "transit-gateway-attachments"
TGW_PEERINGS = "transit-gateway-peerings"
TGW_ROUTE_TABLES = "transit-gateway-route-tables"
ROUTE_TABLES = "route-tables"
VPC_PEERINGS = "vpc-peerings"
ZONES = "availability-zones"
VPCS = "vpcs"
SUBNETS = "subnets"
NETWORK_ACLS = "network-acls"
SECURITY_GROUPS = "security-groups"
SECURITY_GROUP_VPCS = "security-group-vpcs"
NETWORK_INTERFACES = "network-interfaces"
PREFIX_LISTS = "prefix-lists"
INTERNET_GATEWAYS = "internet-gateways"
NAT_GATEWAYS = "nat-gateways"
VPN_GATEWAYS = "vpn-gateways"
CUSTOMER_GATEWAYS = "customer-gateways"
VPN_CONNECTIONS = "vpn-connections"
LOAD_BALANCERS = "load-balancers"
REST_APIS = "rest-apis"
HTTP_APIS = "http-apis"
WAF = "waf"
DX_LAGS = "direct-connect-lags"
DX_CONNECTIONS = "direct-connect-connections"
DX_INTERFACES = "direct-connect-interfaces"
DX_GATEWAYS = "direct-connect-gateways"
DX_ASSOCIATIONS = "direct-connect-associations"

# Parts read once per account, not once per region.
_GLOBAL_PARTS = {CLOUDFRONT, WAF_GLOBAL, SHIELD, DX_GATEWAYS, DX_ASSOCIATIONS}

# Parts a role may leave out. A denied call is no problem of the account, and it
# keeps nothing: a circuit nobody can read any more must not look live.
OPTIONAL_PARTS = frozenset({DX_LAGS, DX_CONNECTIONS, DX_INTERFACES, DX_GATEWAYS, DX_ASSOCIATIONS})

# Denied part -> other parts whose rows are built from its answer. Without it
# they write fewer links than there are, so their old rows are kept too. A part in
# OPTIONAL_PARTS has no row here.
KEPT_WITH: dict[str, tuple[str, ...]] = {
    TGWS: (TGW_PEERINGS, TGW_ROUTE_TABLES),
    TGW_ATTACHMENTS: (SUBNETS, TGW_ROUTE_TABLES),
    ROUTE_TABLES: (SUBNETS,),
    VPC_PEERINGS: (SUBNETS,),
    ZONES: (LOAD_BALANCERS,),
    VPCS: (LOAD_BALANCERS, REST_APIS),
    SUBNETS: (LOAD_BALANCERS,),
    LOAD_BALANCERS: (REST_APIS, HTTP_APIS, WAF, SHIELD),
    REST_APIS: (WAF,),
    # Only the prefix lists that a rule names are read.
    SECURITY_GROUPS: (PREFIX_LISTS,),
    CLOUDFRONT: (SHIELD,),
}


def section(part: str, region: str) -> str:
    """The stamp of one part: a denied call in one region keeps nothing in another."""
    return part if part in _GLOBAL_PARTS else f"{region}/{part}"


def kept_sections(part: str, region: str) -> list[str]:
    if part in OPTIONAL_PARTS:
        return []
    return [section(p, region) for p in (part, *KEPT_WITH.get(part, ()))]


def denied_action(exc: Exception) -> str | None:
    """The IAM action a call was refused for. None for every other failure."""
    if not isinstance(exc, ClientError):
        return None
    if exc.response.get("Error", {}).get("Code", "") not in DENIED_CODES:
        return None
    name = exc.operation_name
    return ACTIONS.get(name) or SECURITY_RULE_ACTIONS.get(name, name)
