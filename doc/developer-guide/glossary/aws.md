# AWS glossary

Terms that only exist when the chosen provider is AWS. Shared terms, such as
canvas, tier, core table, ingress table, and connection backbone, are in the
[glossary](../glossary.md). Labels and relationships are
on [schema/aws.md](../schema/aws.md). Placement is
[layout/aws.md](../layout/aws.md). Colours are
[colors/aws.md](../colors/aws.md).

## Frontend

### What fills the shared terms

| Shared term | On AWS |
|---|---|
| Backbone object | Transit gateway, or TGW. |
| Backbone search | Account search. A pick opens the account's detailed view. |
| Launch tab | On open Master and Shared Transit Gateways cards. Opens the account's detailed view. |
| Core table | The five tiers, which are Customer Gateways, VPN gateways, Master Transit Gateways, Shared Transit Gateways, and `No Transit Gateway (VPCs Only)`. The last is drawn only when such an account exists. |
| DX table | Direct Connect, at the right of both views. It holds the `DXGWs` and `DXs` columns and Customer Networks. It exists only with Direct Connect data. |
| DX container | The DX table in the detailed view, in its own dashed container. |
| Pulse | The traffic on a lit Direct Connect path, a ball with a fading tail that runs from the gateways to Customer Networks. |
| Ingress table | One revealed account. It holds the `Load Balancers` tier, then `API Gateways`, `WAF Regional`, the CloudFront region card, and `WAF Global`. |
| Ddos-protection table | `AWS Shield` objects, for the load-balancer and CloudFront tiers. |
| AWS Shield object | One per ingress tier and account. It stands for every Shield Advanced protection in that tier, which are `ShieldProtection` nodes. The frontend builds it as a `ShieldTier`, and it is not a stored node. A protection whose resource is not on the map joins the tier its ARN names, or an `Other` object that only the detailed view shows. |
| Web ACL tiers | `WAF Regional` follows the load-balancer tier, and `WAF Global` follows the CloudFront tier. The objects are WAFv2 web ACLs, stored as `WafWebAcl`. |
| Relation routes | Transit gateway peering, a web ACL or AWS Shield to what it protects, and an API gateway to a load balancer it integrates with. A protection route is sheathed in green. |
| Protected routes | A web ACL or AWS Shield object to each object it directly protects. |
| VPC peering highlight | In the detailed view, one translucent band over every lit VPC peering route, under the traffic. |
| Protection ring | A web ACL or AWS Shield object and the objects it directly protects. |
| Lighting tiers | The tier ids the lighting rules use, from CustomerGateway to Shield. They are listed on [lighting/aws.md](../lighting/aws.md). |
| Container hierarchy | Region, then VPC, then availability zone, then subnet. |
| Detailed view grid | Route Tables are the open transit gateway's route tables, the `Route Tables` tier. |
| Ingress column | In the detailed view, one column left of the VPC tier with one object per kind. The regional container shows with a focus VPC. It holds that VPC's load balancers, its API gateways, and the WAF Regional of its region. Its API gateways are the private ones reached from it, and every other API of its region, edge-optimized included. The global container holds CloudFront and WAF Global. An AWS Shield object sits beside the load balancer or CloudFront object. Only a Shield that protects neither type is a row of its own. |
| Orphan | In the ingress column, a web ACL or AWS Shield object that protects nothing on the page. It is shown so the stale resource can be found, and it never lights. |
| Muted | In the ingress column, an object no hovered or selected VPC enables. It is drawn at 40%. Only its hover card works, with no hover light and no click. |
| Ingress backbone | The one vertical line between the ingress column and the VPC tier. |
| Ingress map | The VPC view tab shows the clicked object's load balancers, APIs, distributions, web ACLs, or Shield one by one. With them come the web ACLs and Shield that protect them, or what they protect, and every VPC of the account view's row, with one open. The Account view tab shows every ingress object of the account over the VPC row, with every VPC closed. |
| Security object | In the detailed view, one of the two icons right of the open VPC. One stands for the security groups of the selected subnet or VPC, and one for the selected subnet's network ACL. |
| Security windows | The network ACL window and the security groups window. A click on a security object opens one, and so does a link in the detail window. |
| Step | In the security groups window, the move from the picked group to a group that one of its rules names. One step is the limit. |
| Peer ring | A collapsed VPC on a lit VPC peering in the ingress map, or an ingress object of a hovered subnet's VPC with no interface in that subnet. |
| VPCBelt | The ingress map's VPC row. It is a belt that turns right until the chosen VPC is in the middle. |
| Muted container | A VPC with no subnet in the ingress map's VPC row. |
| AccountRegionBox | In the detailed view, the dashed account rectangle and its region rectangles around one account's objects in one core tier. It shows for every lit core object's group. The scene focus is set with `setGroupFocus`. |
| Traffic | Egress is a VPC to the one route table its attachment is associated with. Ingress is a route table to a VPC it propagates or has an active route to. |
| VPC connection line | The container connection line, which is the VPC tier's one line. Every VPC has one lead. Traffic runs beside it, egress above and ingress below. |
| Subnet connection line | The one line above an open VPC's subnets, where the backbone ends. Every subnet has one lead. |
| Internet connection line | Joins the public subnets, the NAT gateways, and the internet gateway. The NAT gateways hang under their zones, and the internet gateway hangs under the VPC's box. Traffic from a NAT or a public subnet to the internet gateway runs on it. |
| Under bus | A line inside an availability zone, under its subnets. It joins the private subnets that route to the NAT gateway hung under that zone. |
| Container table | The VPC table, which holds regions, their VPCs, and what is inside each VPC. |
| Explorer columns | Account on the wheel, then region, then transit gateway and VPC, then subnet. |
| Collapsed and open cards | The core-table tiers only. Ingress-table and DX table cards are always open. |

### Objects

| Term | Meaning | Code |
|---|---|---|
| Master transit gateway | The account-owned copy of a transit gateway, in the owner account. Its tier is titled `Master Transit Gateways`. | `masterTgw` |
| Shared transit gateway | Another account's copy of a transit gateway shared into it. Its tier is titled `Shared Transit Gateways`. | |
| VPCs-only account | An account with VPCs and no transit gateway, owned or shared. Its tier is titled `No Transit Gateway (VPCs Only)` and its lighting tier is `VpcOnly`. | `vpcOnlyAccounts` |
| Region port | The invisible row a VPCs-only region card is built around. The region's VPN gateway link and ingress routes end on the card's left edge, where the port sits. | `VpcPort`, `vpcPortId` |
| Chip label | The account, region, and mode text built for a transit gateway or gateway. The layout sorts rows by it. | `chipLabel` |
| Edge gateway | A VPN gateway or Direct Connect gateway. It sits between a transit gateway and the outside. | |
| DX | The Direct Connect circuits of one account in one location, drawn as one object. | `DirectConnect`, `buildDirectConnect` |
| DXGW | A Direct Connect gateway. | `DirectConnectGateway` |
| Customer Networks | One object for everything behind the circuits. Made by the map, not stored. | `CustomerNetworks` |
| Uncollected DX | A circuit known only from a virtual interface, because its account is not collected. Made by the map, not stored. | `dx-uncollected` |
| External gateway | A customer gateway, which is the far end of a VPN. | `CustomerGateway` |
| VPN connection | Wiring, not an object. Never drawn. The customer gateway at its far end is drawn. | `VpnConnection` |
| Route table copy | One account's copy of a shared transit gateway route table. | `TgwRouteTable` |
| Peer VPC | Another account's VPC that peers with a VPC on the detailed view. It sits right of the VPC row in its account and region rectangles, never opens, and lights only its peerings. Its lighting tier is `PeerVpc`. | `peer-vpc`, `peerVpcRow` |
| Global region card | The CloudFront region card in the ingress table. Its pill reads `global`. It is not a region node. | |
| Availability zone box | A box drawn per VPC from the subnet's `az` property. Not the `AvailabilityZone` node. | |

### Board links

| Kind | Joins | Code |
|---|---|---|
| Ownership | A shared transit gateway and its master copy. The walk climbs it and does not descend into other shared copies. | `own` |
| Edge | A VPN gateway and a transit gateway attached to the same VPC. | `edge` |
| Direct Connect | Customer Networks to a DX, a DX to a Direct Connect gateway, and either of them to a VPN gateway or transit gateway. It carries the ranges behind it. | `dx` |
| External | A customer gateway and what its VPN terminates on. | `external` |
| Peering | Two transit gateways. One hop only, and not part of an overview path walk. | `chip-link` |

## Backend

| Term | Meaning | Code |
|---|---|---|
| Owner account | The account that owns a transit gateway and its route tables. Scanned first. | |
| Attachment | The link between a transit gateway and a VPC, VPN, or peer. Drawn as a direct transit gateway to VPC link. | `TransitGatewayAttachment` |
| Account-scoped labels | `TransitGateway`, `TgwRouteTable`, `Vpc`, `Subnet`, `NatGateway`, `NetworkAcl`, `SecurityGroup`, `PrefixList`. Id is `<account>::<id>`. | `nodeId` |
| On-demand labels | `SecurityGroup` and `PrefixList`. They are left out of `/graph` and loaded for one VPC at a time. | `ON_DEMAND_LABELS` |
| Peer of a rule | The one thing a security group rule names, which is an address range, a prefix list, or another group. | `rule_rows` |
| Shared containers | `Region` and `AvailabilityZone`. One node for every account. | |
| Describe item | One raw object from an AWS describe or list call. A dump saves each one. | `collector/aws/fetch.py`, `samples.py` |
