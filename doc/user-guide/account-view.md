# Account view

The account view is the second level of the [Dynamic map](dynamic-map.md). It
shows one account from top to bottom. First its Customer
Gateways, VPN Gateways, and Transit Gateways, then the Route Tables of the
open Transit Gateway, then its VPCs. Each tier is a band, and the account's
objects are grouped by account and region.

![A tour of the account view](images/account-view-demo.webp)

*To pause or go back, [open it as a video](https://github.com/user-attachments/assets/8fc11d27-a3c5-4e9c-b214-96298c818ee5).*

## Open the view

On the overview, open a card of a Transit Gateway tier and click its
**Explore** tab, or pick the account in the toolbar search. **Show all**
returns to the overview.

![The account view](images/account-view.png)

## Transit Gateways, VPCs, and traffic

- **Open a Transit Gateway** with the toggle under it. Its Route Tables and
  the VPCs it reaches show.
- **Open a VPC** with the toggle under it. Its Availability Zones, Subnets,
  NAT Gateways, and Internet Gateway show. Private Subnets are blue, public
  Subnets green.
- **Click** a Route Table, VPC, or Subnet to light its path and show its
  traffic.

A VPC of another account that peers with one of this account's VPCs shows at
the far right of the VPC row, in a box for its account and a box for its
region. It cannot be opened. Hover it to see whose it is. Click it to see its
account first in the Resource Detail window and to light its peerings.

![A Route Table's traffic](images/route-table-traffic.png)

![An open VPC with its Subnets](images/open-vpc.png)

## Network ACLs and Security Groups

When your install collects them, a selected Subnet shows two icons right of the
open VPC. The shield opens its Security Groups, and the checklist opens its
Network ACL. [Network ACLs and Security Groups](security-rules.md) explains both.

## Direct Connect

When the account's gateways reach Direct Connect, or the account owns a circuit or
a Direct Connect Gateway, a dashed box at the right edge shows it. The box has the
same columns as [the overview](dynamic-map.md#direct-connect), which are DXGWs,
DXs, and Customer Networks. It holds only what this account reaches or owns.

![A selected Subnet of an open VPC, with its Direct Connect path lit](images/direct-connect-account.png)

For example, to see which circuits a Subnet depends on, open its VPC and click the
Subnet. The path lights from its Transit Gateway and VPN Gateways to Customer
Networks. After 3 seconds a green pulse runs along it. Hover an object to see its
account and region as a box around it.

An open Resource Detail window covers part of the box. Roll the window up, or hold
Alt to see through it. Direct Connect is a preview, with these
[known limits](dynamic-map.md#known-limits).

## The ingress column

Left of the VPCs, the ingress column shows what exposes or protects the
selected VPC. That is its Load Balancers, API Gateways, WAF Regional, and
CloudFront with WAF Global. An object the selected VPC does not use is muted.
An object with a hand badge opens its **ingress map** when you click it.

## The ingress map

The ingress map opens in its own window. It shows the clicked kind of object,
one by one, over the account's VPCs, with one VPC open to its Subnets. Click
another VPC to open it instead. Peered VPCs of other accounts stay at the
right of the row and never move. The **Account view** tab shows every ingress
object of the account over all its VPCs. The **Magnifier** tile works here
too.

![The ingress map](images/ingress-map.png)

## What the lines mean

Orange lines are the path of the selected object, and moving arrows are its
traffic. Every line is listed in
[Route highlights](dynamic-map.md#route-highlights).
