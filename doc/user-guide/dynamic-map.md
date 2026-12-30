# Dynamic map

The Dynamic map is the default view. It has two levels. The **overview**
shows every Transit Gateway and what connects to it, across all accounts.
The **account view** shows one account from its gateways down to its Subnets,
with the traffic between them, and has [its own page](account-view.md).

## The overview

The overview is a stack of tiers. Each tier holds one kind of object, and
each account is a card in it.

![A tour of the overview](images/overview-demo.webp)

*To pause or go back, [open it as a video](https://github.com/user-attachments/assets/c75f0900-45d6-4f91-86c3-d096a2ee4611).*

![The overview](images/overview.png)

| Tier | Holds |
|---|---|
| Customer Gateways | Your side of each VPN Connection |
| VPN Gateways | The AWS end of a VPN Connection, attached to a VPC |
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

### Direct Connect

When your accounts use Direct Connect, it has its own table on the right. The
table is not there when none of your accounts do, or when its
[collection is turned off](../operator-manual/configuration.md#collector).

| Column | Holds |
|---|---|
| DXGWs | Direct Connect Gateways |
| DXs | Your circuits, one object for each location. A green `×2` means two circuits there |
| Customer Networks | Your own networks behind the circuits, with the number of known address ranges |

For example, to see what depends on one location, hover its DX. The path lights
from the VPN Gateways and Transit Gateways that use it to Customer Networks.
After 3 seconds a green pulse runs along it. Customer Networks then shows how many of the ranges
that path reaches, such as `2 of 9`.

Click a DX to list its connections, its virtual interfaces, and the networks
behind it in the Resource Detail window. AWS does not report those networks with
Direct Connect, so the map reads them from your routes. A range marked
`may come through the VPN` belongs to a VPN Gateway that also has a VPN
Connection, and AWS does not say which of the two brings it.

A dashed DX named by its id belongs to an account that is not collected. A
dashed line is a VPN Connection that runs over a public virtual interface. The
map works that out from the address of the Customer Gateway.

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
Click **Explore** to open that account in the [account view](account-view.md).
You can also pick the account in the toolbar search. **Show all** returns to the overview.

## Route highlights

Lines are grey wiring until something is hovered or clicked. Then the path
lights. Every kind of line is also in the **Legend**.

| Line | Looks like | Means |
|---|---|---|
| Connection | Orange line | A direct relation between two objects on the hovered or clicked path |
| Protected path | Orange line in a green glow | A route to or from an object protected by a WAF web ACL or AWS Shield |
| VPC peering | Thick orange line | In the account view, a lit VPC peering, or a route to a peer VPC |
| Direct Connect | Thick orange line with a green pulse | A lit path to your own networks. It is dashed when the map worked it out from addresses |
| Egress | Blue moving arrows | On a click, traffic from a VPC or Subnet up to its Route Table |
| Ingress | Green moving arrows | On a click, traffic from a Route Table down to a VPC or Subnet |
| Physical wiring | Thin grey line, with a dot where two meet | Idle wiring, not lit |
| Connection backbone | Three grey lines down the middle | In the account view, the lines for egress, the lit route, and ingress |

The hovered or selected object has the strongest colour. Other objects on its
path are lighter, and a peered VPC lighter still. Route colours can be changed
in Settings, under General.

## Legend

The **Legend**, at the bottom right, explains every line, colour, and object.
Expand it to read it in the middle of the screen. The keys and mouse controls
are in [Keyboard and mouse shortcuts](README.md#moving-around).

![Legend](images/map-manual.png)
