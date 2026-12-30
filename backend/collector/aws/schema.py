"""AWS node labels, id properties, and relationship types.

The shared registry in ``common/schema.py`` merges ``NODE_ID_KEYS`` for the
writer and for uniqueness constraints. Relationship constants stay here.
"""
from __future__ import annotations

# The `provider` value stamped on every node and edge this collector writes.
PROVIDER = "aws"

# Node label -> the property that uniquely identifies a node of that label.
# Every node is upserted with MERGE on (label, id_key), so these must be unique.
#
# VPC/subnet routing is captured on the subnet itself (its `routes` list and
# public/private flag) and as Subnet-[:ROUTES_TO]->target edges. TGW route tables
# are modeled as nodes (TgwRouteTable) because they are shared across accounts
# and shown per account.
#
# A resource the cloud shows to more than one account under one provider id
# uses `nodeId` ("<account>::<provider id>"). The provider id stays on its own
# property for display (`vpcId`, `subnetId`, `natId`, `tgwId`, `routeTableId`).
# Region and AvailabilityZone stay one shared node on purpose.
NODE_ID_KEYS: dict[str, str] = {
    "Account": "accountId",
    "Region": "name",
    "AvailabilityZone": "name",
    # A participant account lists the same vpc-id as the owner.
    "Vpc": "nodeId",
    # AWS RAM: the same subnet-id is listed by the owner and by every
    # account the subnet is shared into.
    "Subnet": "nodeId",
    # A shared TGW keeps the same resource id (tgwId) across every account it
    # is shared into. The real resource id is still stored on `tgwId`.
    "TransitGateway": "nodeId",
    # A shared TGW's route tables are collected once (from the owner account) but
    # shown per account. Each logical TGW gets its own account-scoped copy
    # ("<account>::<rtbId>").
    "TgwRouteTable": "nodeId",
    "TransitGatewayAttachment": "attachmentId",
    "VpnConnection": "vpnId",
    "VpnGateway": "vgwId",
    "CustomerGateway": "cgwId",
    "InternetGateway": "igwId",
    # Visible in a shared subnet to every participant, under the same nat-id.
    "NatGateway": "nodeId",
    # One account owns the balancer. The ARN is the id; it is not shared the
    # way a VPC, subnet, NAT, or transit gateway is.
    "LoadBalancer": "lbArn",
    # One account owns the API. The ARN is the id; it is not shared the way a
    # VPC, subnet, NAT, or transit gateway is. REST and HTTP/WebSocket APIs
    # use different ARN shapes, so the two kinds do not collide.
    "ApiGateway": "apiArn",
    # One account owns the distribution. The distribution id is the node id;
    # it is not shared the way a VPC, subnet, NAT, or transit gateway is.
    "CloudFront": "distributionId",
    # One account owns the web ACL. The ARN carries the scope and the region.
    "WafWebAcl": "webAclArn",
    # One Shield Advanced protection of one resource, in one account.
    "ShieldProtection": "protectionId",
    # A shared subnet's ACL belongs to the VPC owner. Collected only with
    # COLLECT_SECURITY_RULES.
    "NetworkAcl": "nodeId",
    # With COLLECT_SECURITY_RULES. Another account can see a shared group or
    # prefix list under the same id.
    "SecurityGroup": "nodeId",
    "PrefixList": "nodeId",
    # Two accounts can see one circuit or interface (hosted). It keeps AWS's id,
    # as an attachment does, and belongs to its real owner. A connection, or a
    # LAG with its circuits, is one DirectConnect.
    "DirectConnect": "directConnectId",
    # Global: it has no region.
    "DirectConnectGateway": "directConnectGatewayId",
    # A virtual interface. Never drawn, like a VpnConnection.
    "DirectConnectVif": "vifId",
}

# Labels /graph leaves out: there can be thousands, and the map reads them for
# one VPC at a time (api/aws.py).
ON_DEMAND_LABELS: frozenset[str] = frozenset({"SecurityGroup", "PrefixList"})

# (label, relationship) -> the property /graph adds with the number of
# on-demand nodes behind it, so the map knows what there is to load.
ON_DEMAND_COUNTS: dict[tuple[str, str], str] = {
    ("Vpc", "HAS_SECURITY_GROUP"): "securityGroupCount",
    ("Subnet", "USES_SECURITY_GROUP"): "securityGroupCount",
}

# Label -> properties holding an address range in use (a CIDR string or a
# list of them). IPAM reservations are cleared against these after a write.
# Peer-VPC stubs carry `cidr` too: another account's range is still in use.
ADDRESS_RANGE_PROPS: dict[str, tuple[str, ...]] = {
    "Vpc": ("cidr", "cidrs"),
    "Subnet": ("cidr",),
}

# Labels whose range holds subnets: a subnet reservation inside one is
# expected, not a conflict.
ADDRESS_CONTAINER_LABELS: frozenset[str] = frozenset({"Vpc"})

# Relationship types used in the AWS topology graph.
REL_CONTAINS = "CONTAINS"
REL_HAS_AZ = "HAS_AZ"
REL_IN_REGION = "IN_REGION"
REL_HAS_SUBNET = "HAS_SUBNET"
REL_IN_AZ = "IN_AZ"
REL_ROUTES_TO = "ROUTES_TO"
REL_HAS_ATTACHMENT = "HAS_ATTACHMENT"
REL_ATTACHES = "ATTACHES"
REL_PEERS_WITH = "PEERS_WITH"
# Each logical TGW owns its per-account route table copies.
REL_HAS_ROUTE_TABLE = "HAS_ROUTE_TABLE"
# Per-VPC/subnet routing through a TGW route table: egress = the associated
# table used for outbound lookups; ingress = tables the VPC is propagated into.
REL_EGRESS_TO = "EGRESS_TO"
REL_INGRESS_TO = "INGRESS_TO"
REL_VPC_PEERS_WITH = "VPC_PEERS_WITH"
REL_HAS_IGW = "HAS_IGW"
REL_HAS_NATGW = "HAS_NATGW"
# An ELBv2 load balancer placed in a VPC, and in each subnet that places it.
REL_HAS_LOAD_BALANCER = "HAS_LOAD_BALANCER"
# A private REST API reached through an interface endpoint in a VPC.
REL_HAS_API_GATEWAY = "HAS_API_GATEWAY"
# A WAF web ACL or a Shield protection in front of an ingress object.
REL_PROTECTS = "PROTECTS"
# An API Gateway route or method that forwards to a load balancer.
REL_INTEGRATES_WITH = "INTEGRATES_WITH"
# Every VPC has one or more network ACLs, and each subnet uses exactly one.
REL_HAS_NETWORK_ACL = "HAS_NETWORK_ACL"
REL_USES_NETWORK_ACL = "USES_NETWORK_ACL"
# A group's own VPC, and any other VPC it is associated with.
REL_HAS_SECURITY_GROUP = "HAS_SECURITY_GROUP"
# Subnet: through its network interfaces, with what each belongs to (`users`).
REL_USES_SECURITY_GROUP = "USES_SECURITY_GROUP"
# A rule that names another group or a prefix list, with the traffic each way.
REL_REFERENCES = "REFERENCES"
REL_USES = "USES"
REL_CONNECTS = "CONNECTS"
# A Direct Connect circuit or LAG and the virtual interfaces on it.
REL_HAS_VIF = "HAS_VIF"
# A Direct Connect gateway and a VPN or transit gateway behind it.
REL_ASSOCIATES_WITH = "ASSOCIATES_WITH"
