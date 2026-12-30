"""What a sample file may hold.

A resource that can carry sensitive data is reduced to a keep-list, so a field
AWS adds later stays out by default. Every other type is declared in
``PLAIN_TYPES``, and an undeclared type is refused. All of them then pass a
second net that drops secret-named fields and secret-shaped values.

A kept field is one that ``collect()`` reads, so ``--feed-local`` builds the same
graph. Names, ids, and addresses are stored as AWS returned them.
"""
from __future__ import annotations

import re
from collections.abc import Callable
from typing import Any
from urllib.parse import urlsplit

_SENSITIVE_NAME = re.compile(
    r"pass(word|wd|phrase)|secret|token|credential|pre.?shared|private.?key|api.?key"
    r"|access.?key|auth.?key|authori[sz]ation|user.?data|kubeconfig|cookie"
    r"|certificate.?body|device.?config",
    re.IGNORECASE,
)
_SENSITIVE_VALUE = re.compile(
    r"-----BEGIN [A-Z ]*PRIVATE KEY-----"
    r"|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b"
    r"|\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{5,}"
    r"|\b(?:Bearer|Basic)\s+(?=[A-Za-z0-9+/._=-]*[0-9=])[A-Za-z0-9+/._=-]{12,}"
    r"|[a-z][a-z0-9+.-]*://[^/\s:@]+:[^/\s@]+@"
    r"|<pre_shared_key>"
    r"|\b(?:password|passwd|pwd|client_secret|api[-_]?key)\s*[=:]\s*\S{4,}",
    re.IGNORECASE,
)


def is_sensitive_name(name: Any) -> bool:
    """A field or tag name that says it holds a secret."""
    return isinstance(name, str) and _SENSITIVE_NAME.search(name) is not None


def is_sensitive_value(value: Any) -> bool:
    """A string with the shape of a secret, whatever field it arrived in."""
    if isinstance(value, bytes):
        value = value.decode("utf-8", errors="replace")
    return isinstance(value, str) and _SENSITIVE_VALUE.search(value) is not None


def _kind(value: Any) -> Any:
    """Only the kind of a union such as ``{"ByteMatchStatement": {...}}``."""
    return {next(iter(value)): {}} if isinstance(value, dict) and value else None


def _endpoint(value: Any) -> str | None:
    """A URI without credentials or a query string. An ARN is kept as it is."""
    if not isinstance(value, str) or "://" not in value:
        return value
    try:
        parts = urlsplit(value)
        port = f":{parts.port}" if parts.port else ""
        host = parts.hostname or ""
    except ValueError:
        return None
    return f"{parts.scheme}://{host}{port}{parts.path}"


def _each(spec: Any) -> Callable[[Any], Any]:
    """The same spec for every value of a map whose keys are data."""

    def apply(value: Any) -> Any:
        if not isinstance(value, dict):
            return None
        return {key: _pick(item, spec) for key, item in value.items()}

    return apply


def _pick(value: Any, spec: Any) -> Any:
    if spec is True:
        return value
    if callable(spec):
        return spec(value)
    if isinstance(spec, list):
        return [_pick(item, spec[0]) for item in value] if isinstance(value, list) else None
    if not isinstance(value, dict):
        return None
    return {key: _pick(value[key], inner) for key, inner in spec.items() if key in value}


# Start of an interface's description -> the service that made it, and the name
# or id of the resource that AWS writes after it (None: it writes none).
_NAME = r"([\w.:-]+)"
INTERFACE_SERVICES: dict[str, tuple[str, str | None]] = {
    "ELB ": ("Load balancer", rf"(?:(?:app|net|gwy)/)?{_NAME}"),
    "ENI reserved by ELB for subnet": ("Load balancer", None),
    "RDSNetworkInterface": ("RDS", None),
    "ElastiCache": ("ElastiCache", rf" {_NAME}"),
    "AWS Lambda VPC ENI": ("Lambda", r"-([\w-]+?)(?=-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$|$)"),
    "EFS mount target": ("EFS", r" for (fs-[0-9a-f]+)"),
    "Mount target fsmt-": ("EFS", r"[0-9a-f]+ for file system (fs-[0-9a-f]+)"),
    "VPC Endpoint Interface": ("VPC endpoint", r":? (vpce-[0-9a-f]+)"),
    "Resource Gateway Interface": ("Resource gateway", r" (rgw-[0-9a-f]+)"),
    "Amazon EKS": ("EKS", rf" {_NAME}"),
    "DMSNetworkInterface": ("DMS", None),
    "RedshiftNetworkInterface": ("Redshift", None),
}


def interface_service(description: Any) -> tuple[str, str | None, str] | None:
    """The service, the resource's name, and the part of the text they are in."""
    if not isinstance(description, str):
        return None
    for start, (service, pattern) in INTERFACE_SERVICES.items():
        if description.startswith(start):
            found = re.compile(pattern).match(description, len(start)) if pattern else None
            name = found.group(1) if found and not is_sensitive_value(found.group(1)) else None
            return service, name, description[: found.end()] if found and name else start
    return None


def _service_text(value: Any) -> str | None:
    """The rest of a description can hold anything, so it is dropped."""
    found = interface_service(value)
    return found[2] if found else None


_SG_RULE = {
    "IpProtocol": True,
    "FromPort": True,
    "ToPort": True,
    "IpRanges": [{"CidrIp": True, "Description": True}],
    "Ipv6Ranges": [{"CidrIpv6": True, "Description": True}],
    "PrefixListIds": [{"PrefixListId": True, "Description": True}],
    "UserIdGroupPairs": [{"GroupId": True, "UserId": True, "PeeringStatus": True, "Description": True}],
}

_WAF_RULE = {
    "Name": True,
    "Priority": True,
    "Action": _kind,
    "OverrideAction": _kind,
    "Statement": _kind,
}

# Direct Connect returns the BGP password and router configuration beside these,
# and writes a tag as key and value in lowercase. The same fields as in
# PARSED_MEMBERS (response_filter.py).
_DX_TAGS = [{"key": True, "value": True}]
_DX_CIDRS = [{"cidr": True}]
_DX_CONNECTION = {
    "connectionId": True,
    "connectionName": True,
    "connectionState": True,
    "location": True,
    "bandwidth": True,
    "ownerAccount": True,
    "region": True,
    "lagId": True,
    "vlan": True,
    "awsDeviceV2": True,
    "tags": _DX_TAGS,
}

KEEP: dict[str, dict[str, Any]] = {
    "DirectConnectConnection": _DX_CONNECTION,
    "DirectConnectLag": {
        "lagId": True,
        "lagName": True,
        "lagState": True,
        "location": True,
        "connectionsBandwidth": True,
        "ownerAccount": True,
        "region": True,
        "connections": [_DX_CONNECTION],
        "awsDeviceV2": True,
        "tags": _DX_TAGS,
    },
    "DirectConnectVif": {
        "virtualInterfaceId": True,
        "virtualInterfaceName": True,
        "virtualInterfaceType": True,
        "virtualInterfaceState": True,
        "connectionId": True,
        "vlan": True,
        "ownerAccount": True,
        "region": True,
        "virtualGatewayId": True,
        "directConnectGatewayId": True,
        "asn": True,
        "asnLong": True,
        "amazonSideAsn": True,
        "addressFamily": True,
        "amazonAddress": True,
        "customerAddress": True,
        "bgpPeers": [
            {
                "asn": True,
                "asnLong": True,
                "addressFamily": True,
                "amazonAddress": True,
                "customerAddress": True,
                "bgpPeerState": True,
                "bgpStatus": True,
            }
        ],
        "routeFilterPrefixes": _DX_CIDRS,
        "tags": _DX_TAGS,
    },
    "DirectConnectGateway": {
        "directConnectGatewayId": True,
        "directConnectGatewayName": True,
        "directConnectGatewayState": True,
        "amazonSideAsn": True,
        "ownerAccount": True,
        "tags": _DX_TAGS,
    },
    "DirectConnectGatewayAssociation": {
        "associationId": True,
        "associationState": True,
        "directConnectGatewayId": True,
        "associatedGateway": {"id": True, "type": True, "ownerAccount": True, "region": True},
        "associatedCoreNetwork": {"id": True, "ownerAccount": True},
        "allowedPrefixesToDirectConnectGateway": _DX_CIDRS,
    },
    "CloudFront": {
        "Id": True,
        "Aliases": {"Items": True},
        "Comment": True,
        "DomainName": True,
        "Status": True,
        "WebACLId": True,
        "Origins": {"Items": [{"Id": True, "DomainName": True}]},
        "OriginGroups": {"Items": [{"Id": True}]},
        "DefaultCacheBehavior": {"TargetOriginId": True},
        "CacheBehaviors": {"Items": [{"PathPattern": True, "TargetOriginId": True}]},
    },
    "WafWebAcl": {
        "Id": True,
        "ARN": True,
        "Name": True,
        "Scope": True,
        "Capacity": True,
        "Description": True,
        "ManagedByFirewallManager": True,
        "LabelNamespace": True,
        "DefaultAction": _kind,
        "Rules": [_WAF_RULE],
        "PreProcessFirewallManagerRuleGroups": [_WAF_RULE],
        "PostProcessFirewallManagerRuleGroups": [_WAF_RULE],
    },
    "VpnConnection": {
        "VpnConnectionId": True,
        "State": True,
        "CustomerGatewayId": True,
        "TransitGatewayId": True,
        "VpnGatewayId": True,
        "Routes": True,
        "Tags": True,
        "VgwTelemetry": [{"OutsideIpAddress": True}],
        "Options": {
            "StaticRoutesOnly": True,
            "LocalIpv4NetworkCidr": True,
            "RemoteIpv4NetworkCidr": True,
            "OutsideIpAddressType": True,
            "TransportTransitGatewayAttachmentId": True,
            "TunnelOptions": [{"OutsideIpAddress": True}],
        },
    },
    "ApiGateway": {
        "id": True,
        "ApiId": True,
        "name": True,
        "Name": True,
        "description": True,
        "Description": True,
        "endpointConfiguration": {"types": True, "vpcEndpointIds": True},
        "ApiEndpoint": True,
        "ProtocolType": True,
    },
    "ApiGatewayResource": {
        "id": True,
        "parentId": True,
        "path": True,
        "pathPart": True,
        "restApiId": True,
        "resourceMethods": _each(
            {"methodIntegration": {"connectionType": True, "connectionId": True, "uri": _endpoint}}
        ),
    },
    "ApiGatewayStage": {"stageName": True, "restApiId": True},
    "ApiGatewayHttpStage": {"StageName": True, "ApiId": True},
    "ApiGatewayRoute": {"RouteId": True, "RouteKey": True, "ApiId": True},
    "ApiGatewayIntegration": {"IntegrationId": True, "IntegrationUri": _endpoint, "ApiId": True},
    "ApiGatewayVpcLink": {"id": True, "targetArns": True},
    # Only what links a private API to its VPC. Never the endpoint policy.
    "VpcEndpoint": {"VpcEndpointId": True, "VpcId": True, "VpcEndpointType": True, "ServiceName": True},
    # ACL entries and security group rules are the one stored rule content
    # (COLLECT_SECURITY_RULES).
    "SecurityGroup": {
        "GroupId": True,
        "GroupName": True,
        "Description": True,
        "VpcId": True,
        "OwnerId": True,
        "Tags": True,
        "IpPermissions": [_SG_RULE],
        "IpPermissionsEgress": [_SG_RULE],
    },
    "SecurityGroupVpcAssociation": {"GroupId": True, "VpcId": True, "State": True},
    # Links a subnet to its groups, and names what uses them. Addresses, DNS
    # names, and tags stay out.
    "NetworkInterface": {
        "NetworkInterfaceId": True,
        "SubnetId": True,
        "InterfaceType": True,
        "Description": _service_text,
        "Attachment": {"InstanceId": True},
        "Groups": [{"GroupId": True}],
    },
    "PrefixList": {
        "PrefixListId": True,
        "PrefixListName": True,
        "AddressFamily": True,
        "OwnerId": True,
        "Tags": True,
    },
    "PrefixListEntries": {"PrefixListId": True, "Entries": [{"Cidr": True, "Description": True}]},
    "NetworkAcl": {
        "NetworkAclId": True,
        "VpcId": True,
        "IsDefault": True,
        "OwnerId": True,
        "Tags": True,
        "Associations": [{"SubnetId": True}],
        "Entries": [
            {
                "RuleNumber": True,
                "RuleAction": True,
                "Egress": True,
                "Protocol": True,
                "CidrBlock": True,
                "Ipv6CidrBlock": True,
                "PortRange": {"From": True, "To": True},
                "IcmpTypeCode": {"Type": True, "Code": True},
            }
        ],
    },
}

# Network objects with no rule, policy, or credential field. They still pass the net.
PLAIN_TYPES: frozenset[str] = frozenset(
    {
        "Account",
        "AvailabilityZone",
        "CustomerGateway",
        "InternetGateway",
        "LoadBalancer",
        "NatGateway",
        "RouteTable",
        "ShieldProtection",
        "ShieldSubscription",
        "Subnet",
        "TgwRouteTable",
        "TransitGateway",
        "TransitGatewayAttachment",
        "TransitGatewayPeeringAttachment",
        "TransitGatewayRoute",
        "TransitGatewayRouteTablePropagation",
        "Vpc",
        "VpcPeeringConnection",
        "VpnGateway",
        "WafWebAclResources",
    }
)


def _is_secret_tag(item: Any) -> bool:
    # Most services write ``Key``, Direct Connect writes ``key``.
    return isinstance(item, dict) and (is_sensitive_name(item.get("Key")) or is_sensitive_name(item.get("key")))


def _scrub(value: Any) -> Any:
    """Drop secret-named fields, tags, and secret-shaped values at any depth."""
    if isinstance(value, dict):
        return {
            key: _scrub(item)
            for key, item in value.items()
            if not is_sensitive_name(key) and not is_sensitive_value(item)
        }
    if isinstance(value, list):
        return [
            _scrub(item)
            for item in value
            if not _is_secret_tag(item) and not is_sensitive_value(item)
        ]
    return value


def safe_item(resource_type: str, item: dict[str, Any]) -> dict[str, Any]:
    """The part of a describe item that may be written to disk."""
    if resource_type in KEEP:
        return _scrub(_pick(item, KEEP[resource_type]))
    if resource_type in PLAIN_TYPES:
        return _scrub(item)
    raise ValueError(f"No sample field policy for {resource_type}")
