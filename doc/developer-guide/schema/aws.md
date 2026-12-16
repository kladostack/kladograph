# AWS schema

Node and relationship names for the AWS collector. The rules that apply to
every cloud are in [Graph schema](../schema.md). This page lists each stored
pair and nothing else, with no properties. The code that emits them is
`backend/collector/aws/fetch.py`. The constants are
`backend/collector/aws/schema.py`.

Rows are sorted by source label, then relationship, then target label.

| Node | Relationship | Node |
|---|---|---|
| `Account` | `CONTAINS` | `ApiGateway` |
| `Account` | `CONTAINS` | `CloudFront` |
| `Account` | `CONTAINS` | `LoadBalancer` |
| `Account` | `CONTAINS` | `ShieldProtection` |
| `Account` | `CONTAINS` | `TransitGateway` |
| `Account` | `CONTAINS` | `Vpc` |
| `Account` | `CONTAINS` | `WafWebAcl` |
| `ApiGateway` | `IN_REGION` | `Region` |
| `ApiGateway` | `INTEGRATES_WITH` | `LoadBalancer` |
| `LoadBalancer` | `IN_AZ` | `AvailabilityZone` |
| `LoadBalancer` | `IN_REGION` | `Region` |
| `Region` | `HAS_AZ` | `AvailabilityZone` |
| `ShieldProtection` | `PROTECTS` | `CloudFront` |
| `ShieldProtection` | `PROTECTS` | `LoadBalancer` |
| `Subnet` | `EGRESS_TO` | `TgwRouteTable` |
| `Subnet` | `HAS_LOAD_BALANCER` | `LoadBalancer` |
| `Subnet` | `HAS_NATGW` | `NatGateway` |
| `Subnet` | `IN_AZ` | `AvailabilityZone` |
| `Subnet` | `ROUTES_TO` | `InternetGateway` |
| `Subnet` | `ROUTES_TO` | `NatGateway` |
| `Subnet` | `ROUTES_TO` | `Vpc` |
| `Subnet` | `ROUTES_TO` | `VpnGateway` |
| `TgwRouteTable` | `INGRESS_TO` | `Vpc` |
| `TransitGateway` | `HAS_ATTACHMENT` | `TransitGatewayAttachment` |
| `TransitGateway` | `HAS_ROUTE_TABLE` | `TgwRouteTable` |
| `TransitGateway` | `PEERS_WITH` | `TransitGateway` |
| `TransitGatewayAttachment` | `ATTACHES` | `Vpc` |
| `TransitGatewayAttachment` | `ATTACHES` | `VpnConnection` |
| `Vpc` | `EGRESS_TO` | `TgwRouteTable` |
| `Vpc` | `HAS_API_GATEWAY` | `ApiGateway` |
| `Vpc` | `HAS_IGW` | `InternetGateway` |
| `Vpc` | `HAS_LOAD_BALANCER` | `LoadBalancer` |
| `Vpc` | `HAS_SUBNET` | `Subnet` |
| `Vpc` | `IN_REGION` | `Region` |
| `Vpc` | `VPC_PEERS_WITH` | `Vpc` |
| `VpnConnection` | `CONNECTS` | `TransitGateway` |
| `VpnConnection` | `CONNECTS` | `VpnGateway` |
| `VpnConnection` | `USES` | `CustomerGateway` |
| `VpnGateway` | `ATTACHES` | `Vpc` |
| `WafWebAcl` | `IN_REGION` | `Region` |
| `WafWebAcl` | `PROTECTS` | `ApiGateway` |
| `WafWebAcl` | `PROTECTS` | `CloudFront` |
| `WafWebAcl` | `PROTECTS` | `LoadBalancer` |

## Identity

Some labels use `nodeId`, shaped `<account id>::<provider id>`, because the
same provider id is visible to more than one account. They are `Vpc`,
`Subnet`, `NatGateway`, `TransitGateway`, and `TgwRouteTable`.

`Region` and `AvailabilityZone` are one node shared by every account. Both are
identified by `name`.

Every other label uses the provider id as the node id:

| Label | Id property |
|---|---|
| `Account` | `accountId` |
| `TransitGatewayAttachment` | `attachmentId` |
| `InternetGateway` | `igwId` |
| `VpnConnection` | `vpnId` |
| `VpnGateway` | `vgwId` |
| `CustomerGateway` | `cgwId` |
| `LoadBalancer` | `lbArn` |
| `ApiGateway` | `apiArn` |
| `CloudFront` | `distributionId` |
| `WafWebAcl` | `webAclArn` |
| `ShieldProtection` | `protectionId` |

`LoadBalancer.lbArn` is the load balancer ARN. A balancer is not shown to
more than one account under one id, so the ARN is not prefixed with an
account id.

`ApiGateway.apiArn` is the API ARN. REST APIs and HTTP or WebSocket APIs
use different ARN shapes. An API is not shown to more than one account
under one id, so the ARN is not prefixed with an account id. The API's
region is the region it was collected in. A private REST API is joined
to each VPC of its interface endpoints by `HAS_API_GATEWAY`.

`CloudFront.distributionId` is the distribution id. A distribution is not
shown to more than one account under one id, so the id is not prefixed
with an account id.

`WafWebAcl.webAclArn` is the web ACL ARN. A regional web ACL has a
`region` and an `IN_REGION` edge. A CloudFront-scope web ACL has neither,
the same as a distribution. A web ACL with no association is still stored.

`ShieldProtection.protectionId` is the Shield Advanced protection id. Each
one protects one resource. A protection whose resource is not on the map,
such as a Classic Load Balancer or a Route 53 hosted zone, is stored with no
`PROTECTS` edge. A network load balancer protected through its Elastic IP
links to that load balancer.

A normal VPC route table is not a node. Each subnet has one effective route
table, so those routes are stored on the subnet and as `ROUTES_TO` edges. A
transit gateway route table is a node because one table is shared across
accounts and the map shows a copy in each account.

A subnet links to a peer VPC only when that subnet's route table has a route
to the peering. It does not inherit every peering on the parent VPC.

`bootstrap_schema()` drops the old uniqueness constraints on
`TransitGateway.tgwId`, `Vpc.vpcId`, `Subnet.subnetId`, and `NatGateway.natId`
before creating the `nodeId` ones.
