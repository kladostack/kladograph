# Dynamic map

The Dynamic map is the default view. It has two levels. The **overview**
shows every Transit Gateway and what connects to it, across all accounts.
The **account view** shows one account from its gateways down to its Subnets,
with the traffic between them.

## The overview

The overview is a stack of tiers. Each tier holds one kind of object, and
each account is a card in it.

https://github.com/user-attachments/assets/c75f0900-45d6-4f91-86c3-d096a2ee4611

*The overview, 1 minute 15 seconds.*

![The overview](images/overview.png)

| Tier | Holds |
|---|---|
| Customer Gateways | Your side of each VPN Connection |
| VPN Gateways | The AWS end of a VPN Connection, attached to a VPC |
| Direct Connect Gateways, Direct Connects | Direct Connect, once it is collected in a future release |
| Master Transit Gateways | Transit Gateways in the account that owns them |
| Shared Transit Gateways | The copy of a Transit Gateway in each account it is shared with |
| `No Transit Gateway (VPCs Only)` | Accounts that have VPCs and no Transit Gateway. Each card shows the account's regions and no objects |

The `No Transit Gateway (VPCs Only)` tier shows only when such an account
exists. Hover or click one of its regions to light the VPN Gateways and the
ingress objects of that region, the same way a Shared Transit Gateways card
works. Search finds these accounts too.

Click **Explore** or pick the account in search to open it. Its page has no
Transit Gateway and no Route Tables. It shows the account's VPN Gateways and
Customer Gateways, and every VPC at once. Click a subnet to see its routes to
NAT Gateways, Internet Gateways, peered VPCs, and the VPN Gateway.

On the left, the ingress side lists what exposes or protects an account. It
has the tiers Load Balancers, API Gateways, WAF Regional, CloudFront, and
WAF Global. AWS Shield sits beside what it protects. The ingress side fills
in when you hover or open a Transit Gateway card.

### Open a card

A card starts closed, with only the account's name. Click its title to open
it. Its regions and objects show, together with the cards of related
accounts. One card is open at a time.

While a card is open, the **Isolate open card** tile in the canvas's
bottom-left corner keeps only that card and its related cards on the board.
The board then fits the canvas, so everything on it is larger. Press Escape or
click **Exit isolate** to get the whole board back exactly as it was.

![An open card with its Explore tab](images/open-card.png)

### Hover and click

- **Hover** an object or a card to light its path. The path is everything it
  connects to, up and down. The rest of the board dims.
- **Click** an object to keep its path lit and fill the Resource Detail window. Click
  empty canvas or press Escape to clear it.

![A lit path on hover](images/hover-path.png)

The Resource Detail window, at the top right, lists every field of the selected
object. Click its title to roll it up or down, expand it to the middle of the
screen, or hold Alt to see through it.

![The Resource Detail window](images/detail-window.png)

### Explore an account

An open card of a Transit Gateway tier has an **Explore** tab on its right.
Click **Explore** to open that account's view. You can also pick the account
in the toolbar search. **Show all** returns to the overview.

## The account view

The account view shows one account from top to bottom. First its Customer
Gateways, VPN Gateways, and Transit Gateways, then the Route Tables of the
open Transit Gateway, then its VPCs. Each tier is a band, and the account's
objects are grouped by account and region.

https://github.com/user-attachments/assets/8fc11d27-a3c5-4e9c-b214-96298c818ee5

*The account view, 48 seconds.*

![The account view](images/account-view.png)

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

### The ingress column

Left of the VPCs, the ingress column shows what exposes or protects the
selected VPC. That is its Load Balancers, API Gateways, WAF Regional, and
CloudFront with WAF Global. An object the selected VPC does not use is muted.
An object with a hand badge opens its **ingress map** when you click it.

### The ingress map

The ingress map opens in its own window. It shows the clicked kind of object,
one by one, over the account's VPCs, with one VPC open to its Subnets. Click
another VPC to open it instead. Peered VPCs of other accounts stay at the
right of the row and never move. The **Account view** tab shows every ingress
object of the account over all its VPCs. The **Magnifier** tile works here
too.

![The ingress map](images/ingress-map.png)

## Route highlights

Lines are grey wiring until something is hovered or clicked. Then the path
lights. Every kind of line is also in **Controls & Legend**.

| Line | Looks like | Means |
|---|---|---|
| Connection | Orange line | A direct relation between two objects on the hovered or clicked path |
| Protected path | Orange line in a green glow | A route to or from an object protected by a WAF web ACL or AWS Shield |
| VPC peering | Thick orange line | In the account view, a lit VPC peering, or a route to a peer VPC |
| Egress | Blue moving arrows | On a click, traffic from a VPC or Subnet up to its Route Table |
| Ingress | Green moving arrows | On a click, traffic from a Route Table down to a VPC or Subnet |
| Physical wiring | Thin grey line, with a dot where two meet | Idle wiring, not lit |
| Connection backbone | Three grey lines down the middle | In the account view, the lines for egress, the lit route, and ingress |

The hovered or selected object has the strongest colour. Other objects on its
path are lighter, and a peered VPC lighter still. Route colours can be changed
in Settings, under General.

## Controls & Legend

**Controls & Legend**, at the bottom right, explains every line, colour, object, and
shortcut. Expand it to read it in the middle of the screen.

![Controls & Legend](images/map-manual.png)
