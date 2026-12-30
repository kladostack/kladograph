# Dynamic map

The Dynamic map is the default view. It has two levels. The **overview**
shows every Transit Gateway and what connects to it, across all accounts.
The **account view** shows one account from its gateways down to its Subnets,
with the traffic between them, and has [its own page](account-view.md).

## The overview

The overview is a stack of tiers. Each tier holds one kind of object, and
each account is a card in it.

![A tour of the overview](images/overview-demo.webp)

*To pause or go back, [open it as a video](https://kladograph.kladostack.com/media/global.mp4).*

![The overview with every card closed, and the Direct Connect table on the right](images/overview.png)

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
table is not there when none of your accounts do, when the collector's role
[may not read it](../install/aws-access.md#without-the-permissions), or when its
collection is [turned off](../install/aws-access.md#turn-it-off).

![The DX EqDB1 selected, with its path lit from three VPN Gateways cards to Customer Networks](images/direct-connect.png)

| Column | Holds |
|---|---|
| DXGWs | Direct Connect Gateways |
| DXs | Your circuits, one object for each location. A green `×2` means two circuits there |
| Customer Networks | Your own networks behind the circuits, with the number of known address ranges |

For example, to see what depends on one location, hover its DX. The path lights
from the VPN Gateways and Transit Gateways that use it to Customer Networks.
After 3 seconds a pulse runs along it. Customer Networks then shows how many
of the ranges that path reaches. In the picture, `EqDB1` reaches `6 of 15`.

Click a DX to list its connections, its virtual interfaces, and the networks
behind it in the Resource Detail window. AWS does not report those networks with
Direct Connect, so the map reads them from your routes. A range marked
`may come through the VPN` belongs to a VPN Gateway that also has a VPN
Connection, and AWS does not say which of the two brings it.

![The Resource Detail window of the DX EqFR5](images/direct-connect-detail.png)

In the picture, `EqFR5` has two circuits in one LAG. Its two virtual interfaces lead to
two Direct Connect Gateways, and both have BGP up. The network behind it is
`192.168.240.0/21`.

A dashed DX named by its id belongs to an account that is not collected, or the
collector's role may not read it. A dashed line is a VPN Connection that runs over
a public virtual interface. The map works that out from the address of the Customer
Gateway. The account view has [an example](account-view.md#a-vpn-over-direct-connect).

An account's own page shows the same table for the circuits that its gateways
reach, as described in [Account view](account-view.md#direct-connect).

#### Known limits

- **Collected regions only.** A circuit belongs to a region. It shows only when
  that region is one of the
  [collected regions](../operator-manual/configuration.md#collector), even when
  the networks behind it are used elsewhere.
- **State of the last collection.** The states of circuits, virtual interfaces,
  and BGP are as old as the last collection. The map is no monitoring tool.
- **Networks come from routes.** A network that no collected Route Table names is
  missing. Without any known network, Customer Networks has no number.
- **A Transit Gateway needs its owner.** The networks behind a Transit Gateway are
  known only when the account that owns it is collected.
- **Cloud WAN is not drawn.** A Direct Connect Gateway lists its Cloud WAN core
  networks in the Resource Detail window.
- **VPN over a public virtual interface.** AWS does not report it, so the map can
  miss one or show one that takes another way.
- **Dynamic map only.** The Account tree and IPAM do not show Direct Connect.
- **Tested with sample data.** The tests use made-up circuits that follow the AWS API
  description. If your map differs from what AWS shows, please
  [open an issue](https://github.com/kladostack/kladograph/issues), without real
  account ids or addresses.

### Open a card

A card starts closed, with only the account's name. Click its title to open
it. Its regions and objects show, together with the cards of related
accounts. One card is open at a time.

An open card makes the board taller, so part of it can pass the edge of the canvas.
Click **Fit to Screen** to see everything. With a card open, it also puts more cards
on each line of the two lowest tiers when that makes the map larger. The line of the
open card stays as it is, and the other cards keep their alphabetic order.

For example, open `core-prod` and click **Fit to Screen**. The cards slide to their
new lines. Click the title of another card to open that one instead, and the map fits
itself again. Click the title of the open card to close it, and the board returns to
the way it was.

While a card is open, the **Isolate open card** tile in the canvas's
bottom-left corner keeps only that card and its related cards on the board.
The board then fits the canvas, so everything on it is larger. Press Escape or
click **Exit isolate** to get the whole board back exactly as it was. The cards
slide both ways, so you can follow them.

![The open card of core-prod after Fit to Screen, with its related cards and its Explore tab](images/open-card.png)

### Hover and click

- **Hover** an object or a card to light its path. The path is everything it
  connects to, up and down. The rest of the board dims.
- **Click** an object to keep its path lit and fill the Resource Detail window. Click
  empty canvas or press Escape to clear it.

![The lit path of a hovered Transit Gateway, on an isolated board](images/hover-path.png)

The Resource Detail window, at the top right, lists every field of the selected
object. Click its title to roll it up or down, expand it to the middle of the
screen, or hold Alt to see through it.

![The Resource Detail window of a Transit Gateway, in its corner](images/detail-window.png)

When the window covers something you need, drag it away by its move icon, next to the
expand icon. It stays where you drop it while you click other objects. The icon is now
a return arrow, and a click on it puts the window back in the corner. Dropping the
window close to the corner does the same. With the keyboard, focus the icon and use the
arrow keys.

![The Resource Detail window moved away from the corner, with the return arrow](images/detail-window-moved.png)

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
| Direct Connect | Orange line in a purple band, with a pulse after 3 seconds. The pulse is blue in the light theme and green in the dark theme | A lit path to your own networks |
| VPN over Direct Connect | The same line, dashed | A VPN Connection over a public virtual interface. AWS does not report it, so the map worked it out from addresses |
| Egress | Blue moving arrows | On a click, traffic from a VPC or Subnet up to its Route Table |
| Ingress | Green moving arrows | On a click, traffic from a Route Table down to a VPC or Subnet |
| Physical wiring | Thin grey line, with a dot where two meet | Idle wiring, not lit |
| Connection backbone | Three grey lines down the middle | In the account view, the lines for egress, the lit route, and ingress |

The hovered or selected object has the strongest colour. Other objects on its
path are lighter, and a peered VPC lighter still. Route colours can be changed
in Settings, under General.

## Legend

The **Legend** explains every line, colour, and object. Open it with its orange icon
in the left menu, above the keyboard icon. The same icon or Escape closes it. Expand it
to read it in the middle of the screen. The keys and mouse controls
are in [Keyboard and mouse shortcuts](README.md#moving-around).

![The Legend, open beside the left menu](images/map-manual.png)
