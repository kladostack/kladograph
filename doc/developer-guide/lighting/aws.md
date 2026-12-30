# AWS lighting

These are the AWS rule tables for the global view and the detailed view, as
they stand. The shared meaning of each table and key is in
[lighting.md](../lighting.md). The values live in
`frontend/src/providers/aws/litRules.ts`.

## Tiers

| Tier id | Objects |
|---|---|
| CustomerGateway | Customer gateways |
| VpnGateway | VPN gateways |
| DirectConnectGateway | Direct Connect gateways |
| DirectConnect | DXs, which are the circuits of one account in one location |
| CustomerNetworks | Customer Networks, the one object behind every DX |
| MasterTGW | Account-owned transit gateways |
| SharedTGW | Shared transit gateway copies |
| VpcOnly | Region ports of accounts with VPCs and no transit gateway |
| LoadBalancer | Load balancers |
| ApiGateway | API gateways |
| WafRegional | Web ACLs with a region |
| CloudFront | CloudFront distributions |
| WafGlobal | Web ACLs with no region |
| Shield | AWS Shield objects |

## Tier flow

| Tier | Upstreams | Downstreams | Siblings |
|---|---|---|---|
| CustomerGateway | none | VpnGateway, MasterTGW | none |
| VpnGateway | CustomerGateway, DirectConnectGateway, DirectConnect | MasterTGW, VpcOnly | none |
| DirectConnectGateway | DirectConnect | VpnGateway, MasterTGW | none |
| DirectConnect | CustomerNetworks | DirectConnectGateway, VpnGateway, MasterTGW | none |
| CustomerNetworks | none | DirectConnect | none |
| MasterTGW | CustomerGateway, VpnGateway, DirectConnectGateway, DirectConnect, every ingress tier | SharedTGW | MasterTGW, by peering |
| SharedTGW | MasterTGW, every ingress tier | none | none |
| VpcOnly | VpnGateway, every ingress tier | none | none |
| LoadBalancer | none | MasterTGW, SharedTGW, VpcOnly | ApiGateway, WafRegional, Shield |
| ApiGateway | none | MasterTGW, SharedTGW, VpcOnly | LoadBalancer, WafRegional, Shield |
| WafRegional | none | MasterTGW, SharedTGW, VpcOnly | LoadBalancer, ApiGateway |
| CloudFront | none | MasterTGW, SharedTGW, VpcOnly | WafGlobal, Shield |
| WafGlobal | none | MasterTGW, SharedTGW, VpcOnly | CloudFront |
| Shield | none | MasterTGW, SharedTGW, VpcOnly | LoadBalancer, ApiGateway, CloudFront |

## Direct Connect paths

The DX table has its own links, and they point from Customer Networks to the
gateways. The key `toDirectConnect` walks them with `dxWalk`, one way at a time.
So a path never comes back down through another DX.

| Start | Lights |
|---|---|
| CustomerNetworks | Every Direct Connect path |
| DirectConnect, DirectConnectGateway | The paths through it, to Customer Networks and to the gateways |
| VpnGateway | Its own paths, up to Customer Networks |
| MasterTGW | Its own paths, and those of the VPN gateways it lights |
| SharedTGW, VpcOnly, and in the detailed view a VPC, subnet, or route table | The paths of every transit gateway and VPN gateway its own path lights |
| CustomerGateway | The path its VPN runs over |

A path that reaches an account-owned transit gateway also lights its shared
copies. A path that a VPN runs over lights that VPN's customer gateway.

A VPN runs over a public virtual interface when the customer gateway's address
is inside the interface's advertised prefixes. The map works this out, so that
path is dashed.

A lit path has the look of a lit VPC peering in both views, which is the orange
line under one highlight band. The band has its own colour, `dxHighlight`. A
path that stays lit for 3 seconds, `PULSE_DELAY_MS`, gets a pulse from the
gateways to Customer Networks, so moving over the map starts none. This is the
same for a hover and a click. The pulse takes 2.5 seconds, `PULSE_RUN_MS`, and
repeats every 3 seconds, `PULSE_EVERY_MS`. Paths that share a line carry one
pulse there, and they split only where the lines do.
When the reader asks for less motion, the pulse stands still.

The pulse and the route table arrows are drawn once, and the browser slides them
along each straight stretch of the path in steps of a thirtieth of a second. No
script runs and the page is not redrawn while they move.

## Card lit rule

`clickOutside` is on everywhere.

| Level | Tier | hover | click |
|---|---|---|---|
| Account, collapsed | the five core tiers | on | off, because the click opens the card |
| Account, open | MasterTGW | on, for peerings only | off |
| Account, open | every other tier, and every ingress account card | off | off |
| Region | the five core tiers | on | on |
| Region | LoadBalancer, ApiGateway, WafRegional, CloudFront, WafGlobal | on | on |
| Object | every tier | on | on |

## Route lit rule

Hover and click use the same values.

| Level | Tier | Lights |
|---|---|---|
| Object | CustomerGateway, VpnGateway, MasterTGW | self, toUpstreams, toDownstreams, throughPath, toDirectConnect, toSiblings |
| Object | DirectConnectGateway, DirectConnect, CustomerNetworks | self, toDirectConnect |
| Object | SharedTGW, VpcOnly | self, toUpstreams, toDirectConnect, toSiblings |
| Object | every ingress tier | self, toUpstreams, toDownstreams, direct, toSiblings. That lights its routes to the transit gateways of the revealing tier |
| Region | the core gateway tiers | self, toUpstreams, toDownstreams, throughPath, toDirectConnect |
| Region | MasterTGW | as the object, with toSiblings |
| Region | SharedTGW, VpcOnly | self, toUpstreams, toDirectConnect |
| Region | LoadBalancer, ApiGateway, WafRegional, CloudFront, WafGlobal | fromCard, toDownstreams, direct. That lights only the region card and its route to the transit gateways |
| Account, collapsed | the core gateway tiers | self, toUpstreams, toDownstreams, throughPath, toDirectConnect, and exclude every ingress tier |
| Account, collapsed | MasterTGW | as above, with toSiblings and toIngressCards |
| Account, collapsed | SharedTGW, VpcOnly | self, toUpstreams, toDirectConnect, toIngressCards, and exclude every ingress tier |
| Account, open | MasterTGW | toSiblings only |
| Account, open | every other tier | nothing |

## Ingress reveal rule

Hover and click are the same, unless a cell gives both as hover / click.

| Level | Tier | Reveal |
|---|---|---|
| Object | CustomerGateway, VpnGateway, DirectConnectGateway, DirectConnect, CustomerNetworks | clear |
| Object | MasterTGW | master |
| Object | SharedTGW, VpcOnly | shared |
| Object | every ingress tier | keep |
| Region | the core gateway tiers | clear / keep |
| Region | MasterTGW | master |
| Region | SharedTGW, VpcOnly | shared |
| Region | LoadBalancer, ApiGateway, WafRegional, Shield | keep |
| Region | CloudFront, WafGlobal | wholeAccount |
| Account, collapsed | the core gateway tiers | clear / keep |
| Account, collapsed | MasterTGW | master / keep |
| Account, collapsed | SharedTGW, VpcOnly | shared / keep |
| Account, open | the five core tiers and the DX table | clear / keep. Leaving a region or object for the card's body gives the card's full table back |
| Every ingress account card | every tier | keep |

A table revealed as shared lights its ingress routes down to that account's
SharedTGW and VpcOnly rows. `RevealTargetTiers` holds that list. An account
is on only one of the two tiers.

## Card colour rule

Every account card, collapsed or open, and every region card has hover on and
click on.

## Protected route rule

| Level | Tier | Hover | Click |
|---|---|---|---|
| Object | WafRegional, WafGlobal, Shield, LoadBalancer, ApiGateway, CloudFront | on | on |
| Object | every other tier | off | off |
| Region | every tier | off | off |
| Account | every tier | off | off |

`hoverOverSelection` is on.

## Relations

A relation route other than a protected route also lights while both of its
ends are on the lit path. The protection ring is on.

## Detailed view tier flow

`DetailViewTierFlow`. Upstream is towards the customer gateways and the
internet, and downstream is towards the VPCs. A step is one direct relation.
That is a board link, a route table link, a VPC peering, a route, an internet
route lit, or a subnet's share of its VPC's route-table traffic.

| Tier | Upstreams | Downstreams | Siblings |
|---|---|---|---|
| CustomerGateway | none | VpnGateway, MasterTGW | none |
| CustomerNetworks | none | DirectConnect | none |
| DirectConnect | CustomerNetworks | DirectConnectGateway, VpnGateway, MasterTGW | none |
| VpnGateway | CustomerGateway, DirectConnectGateway, DirectConnect | MasterTGW, Vpc, Subnet | none |
| DirectConnectGateway | DirectConnect | VpnGateway, MasterTGW | none |
| MasterTGW | CustomerGateway, VpnGateway, DirectConnectGateway, DirectConnect | SharedTGW, TgwRouteTable | MasterTGW, by peering |
| SharedTGW | MasterTGW | TgwRouteTable | none |
| TgwRouteTable | MasterTGW, SharedTGW | Vpc | none |
| Vpc | TgwRouteTable, VpnGateway | none | Vpc, PeerVpc |
| PeerVpc | none | none | Vpc, Subnet |
| Subnet | TgwRouteTable, MasterTGW, SharedTGW, NatGateway, InternetGateway, VpnGateway | none | Vpc, PeerVpc |
| NatGateway | InternetGateway | Subnet | none |
| InternetGateway | none | NatGateway, Subnet | none |
| IngressLoadBalancer | none | Vpc, Subnet | IngressWafRegional, IngressShield |
| IngressApiGateway | none | Vpc, Subnet | IngressWafRegional |
| IngressWafRegional | none | none | IngressLoadBalancer, IngressApiGateway |
| IngressCloudFront | none | Vpc, Subnet | IngressWafGlobal, IngressShield |
| IngressWafGlobal | none | none | IngressCloudFront |
| IngressShield | none | none | IngressLoadBalancer, IngressCloudFront |

A VPN gateway meets a VPC directly only in an account with no transit
gateway, where a board link joins the two. A subnet reaches a VPN gateway
when its route table propagates it, in any account.

`PeerVpc` is another account's VPC that peers with a VPC on the page. Its
only steps are its peerings and the subnet routes through them.

The `Ingress*` tiers are the ingress column's objects, one per kind. A
transit gateway's walk never reaches them, and they never walk down past a
VPC or a subnet, so hovering one cannot light the transit gateway tree.

## Detailed view route lit rule

`DetailViewRouteLitRule` is set per object state and event. A transit gateway
with a toggle and a VPC each have a collapsed and an open state. Every other
object is a leaf. "none" lights only the object itself. The object is
selected, with its colour, traffic, and detail window, but with no route
lits.

| State | Event | Upstreams | Downstreams | Siblings, one hop | Open VPC's subnets | Own regional ingress, one hop |
|---|---|---|---|---|---|---|
| leaf | hover | yes | yes | yes | yes | yes |
| leaf | click | yes | yes | yes | yes | yes |
| tgwCollapsed | hover | yes | yes | yes | yes | yes |
| tgwCollapsed | click | yes | yes | yes | yes | yes |
| tgwOpen | hover | yes | yes | yes | yes | yes |
| tgwOpen | click | yes | yes | yes | yes | yes |
| vpcCollapsed | hover | yes | yes | yes | yes | yes |
| vpcCollapsed | click | no | no | yes | no | yes |
| vpcOpen | hover | yes | no | yes | no | yes |
| vpcOpen | click | yes | no | yes | no | yes |
| peerVpc | hover | no | no | yes | no | no |
| peerVpc | click | no | no | yes | no | no |

The key `toDirectConnect` is on in every row whose upstreams are on, and off in
the others.

The last column is `toIngress`. It starts from a VPC or a subnet. A transit
gateway is a start too, but its rule row lights nothing. One hop out, it
lights the column objects that `DetailViewIngressLitRule` allows. One more
hop out, it lights their protectors, which are their `DetailViewTierFlow`
siblings. Each comes with its route lit. It counts from the start object
only. A VPC's upstream walk reaches its transit gateway, but does not pull in
that gateway's ingress objects.

## Detailed view ingress lit rule

`DetailViewIngressLitRule` says which column objects a start lights. The rule
works per object, not per resource. An object lights when one of its members
qualifies. Hover and click use the same values. A click on a collapsed
transit gateway still lights nothing, as the route lit rule above says. Only
VPCs and subnets light the column. A transit gateway's hover or click lights
none of it, neither objects nor route lits.

| Start | LoadBalancer | ApiPrivate | ApiPublic | CloudFront | WafRegional, WafGlobal, Shield |
|---|---|---|---|---|---|
| Vpc | owned | owned | always | always | protection |
| Subnet | owned | owned | always | always | protection |
| Tgw | none | none | none | none | none |

- **owned.** The member is in the start. A load balancer counts by its VPC,
  or by its subnet for a subnet start. A private API, which has a VPC
  endpoint, counts by its endpoint's VPC, for a subnet too, because endpoint
  subnets are not collected.
- **always.** Every member qualifies. For a regional kind, that holds only
  for starts in the member's region.
- **protection.** Never lit from a start, only one hop from a lit object it
  protects.
- **none.** Never lit from this start.
- ApiPrivate is a private API gateway. ApiPublic is an edge-optimized,
  regional, or HTTP API gateway.

## Security objects

A selected subnet shows its security groups and its network ACL beside the open
VPC, and a selected VPC shows its security groups. The rule is
`DetailViewSecurityObjectRule`, and the placement is on
[layout/aws.md](../layout/aws.md#security-objects).

| Under the pointer | Lights |
|---|---|
| Network ACL | Every subnet that uses it, in the protected route's sheath and glow. The subnets keep their own colours |
| Security groups | Nothing on the map |

Neither object changes what the selection lights, and a click keeps it.

In the security groups window, a hover on a box or on a rule row lights both, with
the line between the box and the group. The ingress side takes the ingress
traffic colour, and the egress side the egress one. A row that names an address
range can light several boxes, because it can reach several groups.

## Detailed view ingress protection

`DetailViewIngressProtection`. A protector lights, with its route lit,
only while an object it protects is lit and at least one of that object's
members is protected by one of its members. An orphan web ACL or Shield
object protects nothing on the page. It is shown but never lit, and it
has no route lit. API gateways have no Shield.

| Protector | Protects |
|---|---|
| WafRegional | LoadBalancer, ApiGateway |
| WafGlobal | CloudFront |
| Shield | LoadBalancer, CloudFront |

The ingress map, `IngressMapModal`, draws its route lits from these same
tables through `ingressLinkAllowed`. It has one object per resource, so
`owned` is read per resource. What a hover or a click lights there is its own
table, `IngressMapViewLitRule` in `providers/aws/ingressMapLit.ts`. Hover and
click are the same.

| Start | VPC | Subnets | Ingress objects | Relatives | Peerings | Home route | VPC's other ingress objects |
|---|---|---|---|---|---|---|---|
| Ingress object | linked, so the open VPC when it has a route lit to it | interface, so the subnets it has an interface in | none | direct, so its protector and protected, one hop | no | no | none |
| Vpc | none | none | none | none | yes | no | none |
| Subnet | own | none | interface, so the objects with an interface in it, and their routes | none | yes, its VPC's, with the peer ring | yes, its route to its VPC | ring, so every other object linked to its VPC |
| PeerVpc | none | none | none | none | yes | no | none |

The Account view tab has its own rows. That tab has no subnets, and every VPC
is closed, so a lit peer always gets the peer ring.


| Start | Lights |
|---|---|
| Ingress object | the VPCs it has a route lit to, its direct relatives one hop away, which are its protector and protected, and the relatives' VPCs |
| Vpc | the ingress objects with a route lit to it and their protectors one hop away, with their routes, and its peerings |
| PeerVpc | its peerings only |

While a click is held, a hover only marks the hovered object. There is one
exception. While a VPC is selected, hovering anything but a VPC lights by that
object's own row above, with the VPC's colours set aside. Leaving that object,
or the canvas, brings the selected VPC's colours back.

A lit peering lights the route along the VPC connection line. A collapsed VPC
at its far end is not lit. The peering highlight colour outlines its tile
instead, with `imap-peer`. Only a part with known subnets counts as an
interface, so a private API, known by its VPC, or an `always` object never
lights a subnet. A ring, `imap-peer`, is the peer ring. It is an outline in the
peering highlight colour, never a fill. The map draws no NAT or internet
gateway, so nothing starts on one.

An open VPC is hovered and clicked through its placeholder in the VPC row. It
lights its upstream and its peers, never its subnets, NAT gateways, or
internet gateway. Its upstream is its route tables, transit gateways, and
their gateways. A click on a collapsed VPC lights its ingress objects and its
peers.
