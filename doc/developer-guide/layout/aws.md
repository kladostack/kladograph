# AWS layout

This page is the placement when the chosen cloud provider is AWS. The shell,
which is the toolbar, side panels, and canvas, is in [Layout](../layout.md).
The dynamic layout is `frontend/src/providers/aws/layout.ts`. The explorer
tree is `frontend/src/providers/aws/explorerModel.ts`, and its IPAM model is
`frontend/src/providers/aws/ipamModel.ts`.

The toolbar search lists every account with a transit gateway, and every
account with VPCs and no transit gateway. Picking one opens that account's
detailed view. It is built around the account's first account-owned transit
gateway, by region and then name, or its first shared copy when it owns none.
An account with no transit gateway opens without one, as described in
[Account with no transit gateway](#account-with-no-transit-gateway).

On the overview, a query of two characters or more gives a green border to
every core-table account card whose title or account id contains it, in every
tier. More characters mark fewer cards. The marks stay while the list is
closed and the text is kept. They go when the field is cleared, when a pick
opens an account, or when any core-table card is opened. A changed query
brings them back. Ingress-table cards are never marked.

## Dynamic overview

With no account open, the canvas is a stack of tiers on one column.
An empty tier is left out. There is no box around a tier. Each tier is a
title, then account cards. A dark rule, `#1e293b` and 4px tall, is drawn only
when another tier follows. The bottom tier has no rule under it, and a board
with one tier has no rule. A board with a [DX table](#dx-table) has no rules
either, because the tier lines that run on to that table divide the tiers.

| Tier | Contents | Title |
|---|---|---|
| 1 | Customer gateways, grouped by account then region | `Customer Gateways` |
| 2 | VPN gateways, grouped the same way | `VPN Gateways` |
| 3 | Account-owned transit gateways, grouped the same way | `Master Transit Gateways` |
| 4 | Shared transit gateways, grouped the same way | `Shared Transit Gateways` |
| 5 | Accounts with VPCs and no transit gateway, one region card per region of their VPCs | `No Transit Gateway (VPCs Only)` |

Tier 5 is drawn only while some account has VPCs and no transit gateway,
owned or shared. Its cards hold region cards and no objects. Each region card
is built around one region port, an invisible row that only marks where the
region's links end. A VPN gateway attached to one of the account's VPCs, and
the ingress routes of that region, end on the region card's left edge. The
cards look, open, light, and reveal the ingress table the way the shared tier
does. A VPC counts once it has a subnet, so the far side of a peering to an
account that was never scanned makes no card. The hover card counts the VPCs
instead of objects.

A custom filter narrows tiers 4 and 5 only. Accounts it leaves out have no
card in the shared tier or the VPCs-only tier. Every other tier, the Master
Transit Gateways tier included, the ingress table, the ddos-protection
table, and the detailed view are unchanged. The objects stay in the graph, so
lit paths, cards, and routes between the objects on screen work as before,
and the backbone search can still open an account that the filter hides. Back
on the overview, the filter applies again. A filter that leaves no account
drops the tier, like any empty tier. Changing the filter clears the selection
and closes an open shared card of a hidden account, then lays the board out
again and fits.

A shared transit gateway object shows the name of the account-owned transit
gateway with the same id. When that name is missing, the object shows the id.

Overview spacing is measured in board units. One unit is the width of an
account card holding one region with one object. From the left, the canvas
holds a fifth of a unit of margin, then the ddos-protection table, 110px wide,
which is half an object. Then come a 24px gap and the ingress table, two units
wide. That space is kept whether the tables are empty or not. The ingress
table's right side is 18px from the backbone vertical, which is the connection
backbone. The rest is the core table.

The board keeps at least a fifth of a unit from the canvas's right edge. Fit
includes both margins, so the ingress table and the board keep them with the
left menu open or closed. The detail window floats over the board and does
not change them. Those names, and the rest of the names on this page, are in
the [glossary](../glossary.md).

The ingress table always shows its five tier titles, `Load Balancers`,
`API Gateways`, `WAF Regional`, `CloudFront`, and `WAF Global`. Each tier but
the last ends with a divider the width of the table. A tier with nothing in it
is only its title and the divider. Titles, cards, and dividers start at the
table's left edge. The title of an empty tier, and the divider under it, are
grey, `#94a3b8`, so the tier reads as disabled.

An ingress account card holds at most two objects per row. Two regions with
one object each share a row. A region with more objects is two objects wide
and takes as many rows as it needs, and the next region starts on the next
row.

Each object in an ingress card is wired on its right, towards the backbone. An
object with another object to its right meets the gutter vertical between
them, which runs down to the line under the card. An object on the card's
right edge, with nothing to its right, takes its stub straight out of the card
to the backbone and joins it there. That is how an edge object in the core
table joins its vertical from outside. Its routes run right to left.

Transit-gateway tiers and the other gateway tiers stay in the core table. The
backbone is 28px left of those tiers. Account cards on the Master and Shared
transit-gateway tiers use border `#5B23FF`. Other tiers keep `#8B98A8`.

Load balancers are one tier on that reserved side. API Gateway is the next
tier on that side. It is regional, so its account card, region cards, row
packing, idle wiring, and lit connection follow the load-balancer tier. The
tier title is `API Gateways`. Rows sort by name, then by API id. A region
outside the reveal stays hidden. An empty tier takes no space. CloudFront
distributions of the revealed account sit in the tier under those. Other
entry-point objects join the ingress table the same way.

The card stays hidden until a reveal. A single click inside an account card on
a transit-gateway tier draws it. A hover on a shared transit gateway, or on a
region or account card in the Shared Transit Gateways tier or the
`No Transit Gateway (VPCs Only)` tier, draws it for the hover, and puts the previous reveal back when the pointer leaves. With nothing
already revealed, leaving hides the card.

The load-balancer title is `Load Balancers`, with the same title size and
spacing as the other overview tiers. Under the title is one account card, for
the account that was revealed. A later reveal replaces it. The card uses the
same account card, region card, and object row as the tiers. It does not zoom,
pan, or move the board. A tier the revealed account has nothing in keeps its
title and divider. The explorer does not draw load balancers, API gateways,
or CloudFront. The detailed view shows them in its
[ingress column](#ingress-column).

Inside that account card, CloudFront is one region card. Its region pill reads
`global`, which is only the pill label. Distributions are not given a region,
and the card is not a region node. The region card uses the same insets, pill,
pin, fills, borders, gaps, column packing, and growth as every other region
card in the account. Region cards stay in alphabetical order, so `global`
takes its place in that order.

Whenever the left side is revealed for an account, every CloudFront
distribution of that account is shown in that card. A region click still
filters load balancers and API gateways to that region, and still shows all
of that account's CloudFront distributions. When the account has no
CloudFront, that region card is absent.

Inside the load-balancer card, region cards are sorted alphabetically. They
sit on one row, and wrap when the next region would not fit. Load balancers
inside a region are sorted by name, or by ARN when there is no name. They pack
two columns wide, with the first two on the first row and the next two on the
next row. One balancer is a single column. Each balancer has its own stub. The
stubs meet one horizontal under the card, and that horizontal meets the
backbone. Idle wiring stays the light grey of the other tiers. A lit
connection uses the same orange as a highlighted row.

CloudFront rows sort by name, then by distribution id. The row shows the name,
or the distribution id when there is no name. They sit in the global region
card and pack two columns wide, the same way load balancers pack inside a
region. One distribution is a single column. Each row has its own stub. The
stubs meet one horizontal under the card, and that horizontal meets the
backbone. A lit connection from a distribution follows that same path to every
transit gateway on the card, in every revealed region. A load-balancer row
still meets only the transit gateways of its own region. Idle wiring stays the
same light grey.

`WAF Regional` holds the account's regional web ACLs. It is regional, so its
account card, region cards, row packing, wiring, and lit connection follow the
load-balancer tier. `WAF Global` holds the account's CloudFront-scope web ACLs.
It is global, so its one region card, `global` pill, wiring, and lit
connection follow the CloudFront tier. Both sort by name. A web ACL with
nothing attached is still shown. Wherever this page says load balancers,
regional web ACLs follow the same rule. Wherever it says CloudFront
distributions, global web ACLs do.

The ddos-protection table holds at most one `AWS Shield` object per ingress
tier, with no card and no region. Today that means the load-balancer tier and
the CloudFront tier. The object is shown when at least one object on screen in
that tier is protected by Shield Advanced. A protected object in a region that
is not revealed does not count. The object is 110px wide and runs from the top
of the tier's account card to the bottom, so the two read as one band.

The tier's horizontal wire runs on under the card to the middle of the object,
and a short vertical meets its bottom edge. A lit connection from the object
follows that wire to the backbone. It reaches the transit gateways of the
regions its protected objects are in. A hover or click follows load-balancer
rules. The detail window lists every protection in the tier and the account's
subscription.

The object also carries the Shield icon at its top centre. Every tier title on
the overview, in the core table and the ingress table, starts with that tier's
icon. An empty tier's icon is muted with its title. An icon that is not
installed is left out, and the title starts at the edge.

### DX table

Direct Connect has a table of its own at the canvas's right edge. It is planned
by `planOverviewDx` in `providers/aws/dxTable.ts`, from the objects and links
that `providers/aws/directConnect.ts` builds. With no Direct Connect data there
is no table, no space for one, and the board is laid out without it.

| Column, left to right | Contents |
|---|---|
| `DXGWs` | Direct Connect gateways. Left out when there are none |
| `DXs` | One object per account and location, with a `×N` badge when it stands for more than one circuit |
| Customer Networks | One thin upright rectangle with its text running upwards |

- **Cards.** Each column groups its objects in account cards. The cards are
  always open, so they have no toggle, no region cards, and no launch tab.
- **Virtual interfaces.** They are never drawn. The detail window lists them.
- **Level.** The verticals start on the line of the first core tier, which is
  its last row's line. The titles stand just above that level, clear of the
  detail window's bar, and every card is below it.
- **Height.** The DX cards are centred between that level and the end of the
  lowest core tier that has a line to the table. A long list grows downwards.
  The verticals are all the same length. The Direct Connect gateway cards start
  level with the first DX card.
- **Core lines.** The last row line of every core tier runs on to the table's
  first vertical. The `No Transit Gateway (VPCs Only)` tier has none. An object
  on an upper row of its tier reaches that line by the connection backbone.
- **Direct paths.** A path with no Direct Connect gateway passes level with its
  DX, or just under the gateway cards when they are in the way.
- **One DX.** A single DX is in line with Customer Networks.
- **Width.** Spare width falls between the core table and the DX table. The
  right edge is kept while cards open and close.

A gateway known by its id alone is named by that id, in a card called
`Account not known`. A circuit whose account is not collected is known only from
the virtual interface on it. It is a muted, dashed DX named by its connection
id, in a card called `Account not collected`. The map makes it, and it is never
stored.

Customer Networks shows how many ranges are known, and `x of y` while a path is
lit. With no known range there is no number. The ranges come from these places:

| Path | Ranges |
|---|---|
| Direct Connect gateway to a transit gateway | The transit gateway's routes to that Direct Connect gateway |
| Any path to a VPN gateway | The subnet routes to that VPN gateway. When it also has a VPN, a range is marked as one that may come through the VPN, and the VPN's own static routes are left out |
| Public virtual interface | Its advertised prefixes |
| VPN that runs over Direct Connect | The routes to that VPN, and its static routes |

### Relation routes

A relation route is a line between two objects with a direct relation. It is
lit in the same orange as a path route, at the same width, and does not move.
It is never drawn for a region or an account as an end. It runs on the grey
wires. These are the relation routes:

- A peering between two account-owned transit gateways.
- A web ACL and each object it protects.
- An AWS Shield object and each object it protects.
- An API gateway and a load balancer it integrates with.

A protected route runs from a web ACL or Shield to what it protects, through a
glowing green sheath. The green is wider than the orange and shows on both
sides of it. Several protected routes can share a stretch of wire, when one
Shield or web ACL protects many objects. That stretch carries one sheath, as
bright as a single route. See also the protection ring below.

Only direct relations are drawn. Hovering or selecting an object draws the
routes that object is an end of, one or many. A route is also drawn for as
long as both of its ends are on the lit path. Two objects protected by the
same Shield or web ACL have no route between them. Each draws only its own
route to the protection, and selecting the protection draws all of them.

A route is drawn only when both ends are on the canvas. An ingress object in a
region that is not revealed has no route. A transit gateway tucked in a
collapsed card has no object to end on, so its peering ends on the card's
port, as its other links do. Each peering is still one route.

A peering lights only from the account-owned side. That is the object, its
region card, or its account card, on hover or click, with the card open or
collapsed. A shared transit gateway, a shared-tier card, and an ingress region
or account card light no relation route.

A click keeps its relation routes with its path until Escape, a click on empty
canvas, or another click. While a click holds them, hover does not repaint.
The object at the far end of a route keeps its own colour.

### Protection ring

A web ACL and an AWS Shield object also show what they protect with a green
ring outside the row, next to the sheathed route. Protected routes and rings
light only from an object, never from a region or an account card, on hover
or click. The object is a web ACL, a Shield object, or what it protects. The
rule is on [lighting/aws.md](../lighting/aws.md). A hover on one of those
objects shows its protected routes and rings, even while another object or
card holds a click.

Hovering or selecting a web ACL or a Shield object rings it and every object
it directly protects. Hovering or selecting a protected object rings it and
each web ACL or Shield object that protects it, not the other objects those
protect. The ring sits outside the row's border, so the row keeps its own fill
and border, plain or on the orange path, and a ringed row is never dimmed.
Only objects on the canvas are ringed. A click keeps the ring with its path
until Escape, a click on empty canvas, or another click.

### Paths

What a hover or a click lights is set by the rule tables on
[lighting/aws.md](../lighting/aws.md). This section describes how the current
values look.

An object in the ingress table lights its routes to the transit gateways it
reaches directly. A hover or click on an ingress region card lights only that
card and its own route, which leaves the card along its top-right object's
lead. The objects inside stay unlit. Region cards in the core table light
every object's path as before.

A click on one object, and a hover on that object, highlight one path. For an
account-owned transit gateway, and for every gateway tier above the transit
gateways, that path runs in both directions. Upstream is every lower tier
reached by a board link. Downstream is every higher tier reached the same way,
including the shared copies of an account-owned transit gateway. Ownership is
followed both ways. An object on the same tier is not part of the path, and a
peering between transit gateways is not part of it. Hover on those objects
uses that path, and leaves the reserved left side as it was.

A click on an account-owned transit gateway uses the same path. It also draws
the load balancers of the same account whose region code equals that object's
region, and every CloudFront distribution of that account. Other regions' load
balancers and API gateways are not drawn.

A shared transit gateway is upstream only, on click and on hover. The path is
that copy, the account-owned transit gateway it belongs to, and the gateways
upstream of that account-owned gateway. Other shared copies of the same
transit gateway stay off the path. Objects placed on the reserved left side are
included when they belong to that copy's account and region. Load balancers
and API gateways follow that region. CloudFront distributions have no region,
so every distribution of that account is included on the same reveal. A later
object placed on that side for the same account and region joins the path the
same way. Hover draws that left side with the path, and restores the previous
left side when the pointer leaves. While a selection owns the colours, hover
does not repaint and does not change the left side.

A click on a region card, on the region area rather than one transit-gateway
object, highlights every transit gateway in that region on that account card
and that tier. The walk from those gateways is upstream only, and the routed
segments between highlighted ends are lit.

- A shared region climbs ownership to the account-owned copy, then continues
  to the gateways above that copy. It includes the left-side objects for that
  account and region. Load balancers and API gateways outside that region stay
  off, and the CloudFront distributions of that account stay on. Shared
  transit gateways outside that region stay off.
- A master region walks the gateways above those transit gateways. Load
  balancers and API gateways on a master card are included only when that same
  region has them. The CloudFront distributions of that account are included
  with them.

A click on the account card outside its region cards uses that same upstream
walk for every transit gateway on the clicked card, on that tier only. A
master card stays on the master tier. A shared card stays on the shared tier,
and leaves other accounts' shared transit gateways off. Load balancers and API
gateways are included only for regions that appear on the clicked card. The
CloudFront distributions of that account are included for the whole account.
On the shared tier, the left-side objects for those regions are included the
same way, and that account's CloudFront distributions are included with them.

A hover on a shared-tier region card or account card, on the card rather than
on one row, uses that same set as the click, and reveals the same left side.
Leaving the card restores the previous left side. A hover on a row still uses
that row's own path. Master-tier card hover only darkens the card.

A click or hover on the global region card, on the card rather than on one
distribution, uses that same upstream walk for the tier that revealed the left
side. The region set is every region of that account present on the board,
from its transit gateways, load balancers, and API gateways. It is not the pill
text. Load balancers and API gateways in every such region are included, and
every CloudFront distribution of that account is included. Other accounts stay
off. On the shared tier, shared copies outside the account stay off, and
ownership is climbed and not descended into other accounts. Hover paints that
path, reveals that left side, and restores the previous left side when the
pointer leaves. While a selection owns the colours, hover does not repaint.

A click on the load-balancer account card outside its region cards only keeps
the card colour. A click on a transit-gateway account card outside its region
cards keeps the walk above, which covers every region on that card, plus every
CloudFront distribution of that account.

A click on a load balancer, an API gateway, or a CloudFront row selects it and
leaves the card up. That click does not zoom or pan. A click on empty canvas,
or outside account cards, clears those highlights and hides the card. The
launch tab leaves the overview and does not keep the card.

The core table is the space the board is fitted into, between the backbone and
the right margin. Account cards wrap against that tier width. If any tier's
cards are wider than that, every tier grows to the widest tier. A rule that is
drawn uses that full width. The bottom tier keeps the width and has no rule.
The rule does not run through the reserved left side.

Account cards start at the left edge of the tier. A tier with one account card
keeps that card alone on its row. Further cards continue left to right across
the core table, and wrap to the next row when the next card would not fit. A
row also wraps once the cards on it, plus the next card, would pass 10 units.
One unit is the width of an account card that holds one region and one object.
A wider card counts as its laid-out width divided by that unit. The default is
10 units. A card wider than that still starts a row. The wrap still happens
earlier when the next card would not fit the core table. The limit of 10 does not
apply to rows that [Fit to Screen fills again](#fit-to-screen-with-a-card-open).

The wrap width is chosen so that, once every tier is stacked and the view is
fitted, a row with enough cards still spans the core table on screen. A stack
taller than the canvas is laid out wider, in the proportion the fit will scale
it by. One card is left at its own width. A card wider than the core table
sets the row width, and the fit keeps the whole board inside it.

Cards in a row are not centered. Rows are packed from collapsed cards, so
every card counts as one unit, and the wrap width is measured on the
all-collapsed board. Opening the first card keeps those rows. Only
[Fit to Screen with a card open](#fit-to-screen-with-a-card-open) changes how many
cards the rows of the lowest two tiers hold. An open card's width is a whole
number of one-object columns. N columns take the width of N one-object cards placed end to end,
including the gap between them. If the space to the right of the last region
is at least one full single-object card, the account shrinks by that many
cards. Height follows the objects stacked in the card.

### Collapsed and open cards

This section covers the core table. Every account card on the six core-table
tiers starts collapsed. A collapsed card is its title strip, with the account
name and a round toggle on the right, one unit wide. Its objects are not
drawn. Account cards on the ingress table are always open.

Every board link of an object in a collapsed card ends on the card's port. The
port is the middle of its left edge, on the gap vertical, or on the connection
backbone for the first card of a row. Lit routes therefore run account to
account. A collapsed card on a hover or click path takes the path colour on
its border. Its objects are not highlighted.

Hovering a collapsed card lights its routes and opens nothing. On both
transit-gateway tiers, the hover also reveals that account's ingress table,
unlit. Its lit routes run on to each ingress account card, and end at the
card's bottom edge, not at the objects inside it. A click on a collapsed card
does not draw those routes.

A click anywhere on a card's title strip opens or closes that card. The toggle
is a disc with a double chevron. While the card is closed, it shows violet
chevrons pointing down on a light violet disc. While the card is open, it shows
light chevrons pointing up on a solid violet disc. Under the pointer, the title
strip takes a light tint of that violet, and the whole card does when it is
collapsed. The pointer becomes a hand, and the toggle answers too. A closed
toggle fills solid violet with white chevrons, and an open one turns a lighter
violet. Nothing else closes a card. Empty canvas and Escape clear the selection
and leave cards open.

Every open core-table card has a title strip 1.6 title lines taller than a
collapsed card's, with the account name and the toggle centred on it. It also
has a larger toggle, 34px instead of 26px. Collapsed cards keep their height.
Which tier gets which header is a rule table, `GlobalViewCardHeadRule`, in
`providers/aws/cardRules.ts`:

| Tier | Tall title strip when open | Launch tab | Title strip hover | Toggle |
|---|---|---|---|---|
| CustomerGateway | yes | no | yes | double chevron |
| VpnGateway | yes | no | yes | double chevron |
| DirectConnectGateway, DirectConnect, CustomerNetworks | no | no | no | none |
| MasterTGW | yes | yes | yes | double chevron |
| SharedTGW | yes | yes | yes | double chevron |
| VpcOnly | yes | yes | yes | double chevron |
| LoadBalancer, ApiGateway, WafRegional, CloudFront, WafGlobal, Shield | no | no | no | none |

An open card on the Master Transit Gateways, Shared Transit Gateways, or
`No Transit Gateway (VPCs Only)` tier carries the launch tab, the way into the detailed view. A collapsed card never has one, and no
other tier does. The tab is a handle attached to the outside of the card's
right edge, starting where the title strip ends. Its top is level with the top
of the card's first region row. It is in the open card's border violet. Small
concave curves join its top and bottom to the edge. Inside it are the word
`Explore` and an arrow in a disc.

The tab is as tall as the open card's taller title strip, above the region
gap, so it is big enough to spot once the board is fitted. It is 2.7 times as
wide as it is tall. The open card is kept that much narrower than the tier, so
card and tab always fit. The expander ignores the tab. From a placeholder past
the card's right edge, it still turns in to the middle of the title strip's
edge, above the tab.

Idle, the tab lifts with a soft shadow. Under the pointer, only its fill
changes, to a lighter violet, and the cursor becomes a pointer. Nothing glows
outside it. While pressed, it turns dark violet with no lift. A click opens the
account's detailed view, and the card neither opens nor closes.

Opening a card while every card is closed does the following:

- The tiers and rows above it do not move.
- The other cards of its row, the card line, stay where they are. A
  placeholder a step darker than the canvas, with a light dashed outline,
  marks the slot the open card left. The placeholder acts as the open card's
  title strip. The pointer turns to a hand over it, and a click closes the
  card.
- The card moves to a new line directly under its card line, and grows there
  from the tier's left edge, as if it were the first card of its row.
- The expander ties the card to its slot. It is a bullet in the middle of the
  placeholder, and a straight vertical line from it to the card's top edge.
  When the slot is past the card's right edge, the line drops to the card's
  title strip and turns in to its right edge. The open card's border, the
  line, and the bullet share one colour, which is the card's own border,
  sharpened.
- The open card casts a deeper version of the menu flyout's shadow, so it
  reads as lifted towards the viewer at the same size. Ingress-table account
  cards, which are always open, cast the same shadow. The expander fades in
  with the wiring at the end of the move.
- Every line below moves down by the same amount and keeps its horizontal
  place.
- The board grows downward. The view does not refit or zoom. The clicked
  card's line stays at the same place on screen. The view pans only by as much
  as that line moved, such as when a card closes above it or a relative opens
  above it, so the lines above and below it move instead. What then passes the
  top or bottom of the canvas is left to the fit prompt.
- The clicked card has the toolbar search's green border while it is open.
  The cards that open with it do not.
- When the open cards then pass the canvas, the fit prompt appears in the
  canvas's bottom-left corner, as it does for any view that passes the
  canvas. The shared layout page describes it.

Closing the open card brings back the closed board, with the same rows, places, and
zoom.

The move takes 1500 ms, the same as
[Fit to Screen with a card open](#fit-to-screen-with-a-card-open). It starts and ends
softly, and the view moves in the same motion. A click or the wheel during the move
ends it at once, and that click does nothing else. Cards, region boxes, placeholders, and
rows slide and resize together. Rows of a closing card fade out over the first
third. New regions and rows fade in over the last 40%, and the wiring and lit
routes of the new state fade in over the last 30%. A wire, title, rule, or band
that is still there after the change, at the same width and height, slides to
its new place with the cards. Only what appears, goes, or changes size fades.
The toggle's chevron turns, and its disc darkens with the same motion. Nothing
is blurred, so the board stays sharp for the whole move. Tier titles and
dividers of the ingress table slide with it rather than fading. Under reduced
motion, the change is immediate.

### Fit to Screen with a card open

An open card makes the board taller, so a fit has to zoom out, which leaves free
width on the right. With a card open, Fit to Screen therefore also chooses again how
many cards go on a line. That covers the lowest two tiers only, which are called the
package. They are `Shared Transit Gateways` and `No Transit Gateway (VPCs Only)`.
They are arranged together, with one number of cards per line, and stay two tiers
with their own titles.

- **The fixed line.** The card line of the open card keeps its cards and their
  order, and the open card stays directly under it. When the open card is in an
  upper tier, no line is fixed.
- **The other lines.** The lines above the fixed line and the lines under it are
  filled separately, so no card passes the fixed line. The alphabetic order stays.
- **The number per line.** Every number from one card to all of them is tried, and
  the one with the largest zoom after the fit wins. With an equal zoom, the fullest
  lines win. A few cards are therefore never stretched into one long line.
- **Under 3% gain.** No card moves, and the DX table does not either. The fit then
  only moves the view.
- **What stays.** The upper tiers keep their rows, and every tier keeps its left
  edge. The board grows to the right only. The dark rules grow with it.
- **The DX table.** When cards moved, the table goes to the canvas's right edge at
  the new zoom. No card covers it.

Opening another card while one is open is a new Fit to Screen, in the same click. A
card on the fixed line moves no card to another line. A card on another line makes
that line the fixed one, and the old one is filled again like the rest.

With a card open, a fit also keeps the top of the board where the closed board has
it. To do so the board may use 24px of the 45px margin at the bottom. On a canvas
where that is not enough, the top sits a little higher.

The cards, the wires, and the zoom slide together in one move of 1500 ms, slow
enough to follow a card to its new place. Closing the card slides back in the same
time. A click or the wheel ends this slide too, and under reduced motion everything
is placed at once.

A resized canvas fills the lines again for its new size. Isolate and the detailed
view fit without any of this.

The rule is in `providers/aws/packageFill.ts`, and the pairing of the wires for the
slide is in `providers/aws/boardSlide.ts`.

### Isolate

While a core card is open on the overview, an Isolate tile shows in the
canvas's bottom-left corner, left of the fit prompt.

- A click keeps only the open card's group on the board. That is the open card,
  every card it opens, and the card of every object on its walk. An open Master
  Transit Gateway card therefore keeps the Shared Transit Gateway cards of its
  copies, which stay closed. A kept card keeps all its objects.
- Every other account card leaves the board, and empty tiers drop out. The
  board is laid out again with a wrap that counts the open cards, so it fills
  the canvas, and the view fits it.
- The ingress table and the ddos-protection column stay, because they follow
  the open card. Isolated, the fit also takes the ingress table's height, so a
  table taller than the board is never cut off. Outside isolate the table
  stays out of the fit, so a reveal never moves the board. Below the board the
  backbone runs on without a gap down to the last ingress line.
- While isolated, a click on a card title neither opens nor closes a card.
  Hover, click lighting, the detail window, and the launch tab work as usual.
- Isolate and Exit isolate are the same 1500 ms slide as
  [Fit to Screen with a card open](#fit-to-screen-with-a-card-open). The kept cards,
  both tables, and the wires slide and resize, and the other cards fade. A click or
  the wheel on the map ends the slide. Exit isolate works before Isolate has finished.
- The tile turns into Exit isolate, with the Return glyph. Exit isolate or
  Escape puts the whole board back with the same cards, the same places, and
  the same zoom and pan as before. There is no refit.
- Collapse all, Show all, a filter change, and a data reload leave isolate
  without restoring the view, because each one lays out the board again.

One card is open at a time, with the related cards it opens:

- A shared transit-gateway card opens every upstream card on its path.
- Any other card opens the upstream and downstream cards on its path, except
  cards on the shared transit-gateway tier. Those stay collapsed.

Every related card opens, even several in one tier. Opening another card
closes all of them, and opens that card with its own related cards. It is also a new
[Fit to Screen](#fit-to-screen-with-a-card-open). Closing
the open card, or one it opened, closes all of them.

Opening lights nothing. The open card owns the ingress table. When it is a
transit-gateway card, its account's ingress table is shown, unlit.

Inside the open cards, hover and a click light a path. The click keeps it lit
until Escape, a click on empty canvas, or another click.

- **An object.** Its path lights, as on the board without open cards. For a
  shared transit gateway, the path is the object, the account-owned transit
  gateway, and the gateways above it. It also covers the ingress objects of
  the same account in the same region, and every global CloudFront object of
  that account.
- **A region card.** Every object in the region lights, each with its path.
- **The account card itself, outside its regions.** Nothing lights.
  Account-level lighting belongs to collapsed cards.

A path lights its objects, the region cards that hold them in the core table
and the ingress table, and the routes between them. Hover or a click on a
transit-gateway region, or on a transit gateway inside it, moves the ingress
table to that account and region, on the master and shared tiers alike. It
lights that region's ingress objects and the account's global CloudFront
ones. The ingress table is lit only from there. Once the pointer leaves the
region, the table keeps its objects but none of them is lit, unless a click
still holds them.

While a card is open, path lighting on hover works only on the open cards and
the ingress table. Over any other card, it lights nothing. With every card
closed, hovering a collapsed card lights its account-level routes again.

The hover card shows an object's details next to the pointer. It shows for any
object on screen, whatever is open, hovered, or selected. Account and region
cards have one too, on any tier and in the ingress table. An account card's
hover card lists its account id, tier, number of regions, and number of
objects. A region card's lists its account, tier, and number of objects. It
follows the pointer inside the card. An object row inside the card shows the
object's hover card instead.

On the ingress side, which is the ingress table and the ddos-protection
column, the hover card does not follow the pointer. Lit routes there leave an
object sideways, run down the gutter between columns, and leave under the
card. So the hover card takes the spot around the hovered row or card that
covers the least. It avoids lit routes first, then the objects above it and
the tier titles. It tries below the pointer to the right first, then below the
element, beside it, and above it last.

In the detailed view, the hover card is placed the same way. What it avoids
there is the lit route lits and traffic, segment by segment, then every object
with its name. It leaves out the account and the region, because the page is
one account, and the AccountRegionBoxes show them.

A hovered row in the ingress table is lit while the pointer is on it, and
unlit as soon as it leaves. That holds whether the table was revealed by a
hover, a click, or the open card. While a click holds a path, hover does not
repaint, so that path's ingress objects stay lit.

Hovering a region card in the ingress table lights the core cards' regions and
objects of the same account and region, or the collapsed cards holding them,
and the objects in that ingress card. The global CloudFront card does the same
for every region of the account. The ingress table keeps its scope while the
pointer is on it.

A region card on a lit path takes the same darker fill as a clicked region,
with the path colour on its border, in the core table and the ingress table
alike.

Region cards inside an account sit left to right, and wrap when the next
region would pass the tier width. Each column in a region holds two objects,
one above the other, 16px apart. That is enough for both objects' protection
rings to sit side by side without touching. Further objects continue to the
right. A closed object row is 220px wide and 44px tall. Columns are 48px apart.

Grey wires are separate from the dark rule. One vertical runs on the boundary
between the ingress table and the core table, 28px left of the tier. One
horizontal sits under each row of account cards, from that vertical to the
right edge of the row. A short row has a short horizontal. A row of more than
one account card also has a vertical in each gap between those cards. A gap
vertical spans only its own row, so an open card's line keeps only the gap
vertical on the card's left and the verticals inside the card. Each object
meets the next line on its left, at the middle of its left edge. If another
object sits in the way, it grows its own vertical up from the horizontal under
the row. Between two tiers, the upper row's horizontal stays above that tier's
dark rule.

On first load and on refresh, the view zooms so every card and object is on
screen. The backbone vertical sits 2.2 units plus 152px from the canvas's left
edge. A board narrower than the core table stays on that edge. The reserved
left side stays clear of the board until a click draws the load-balancer card
there, including its global region. Pan and zoom stay free after that. Fit uses
the same framing, and with a card open it may also
[fill the lowest two tiers again](#fit-to-screen-with-a-card-open). Resizing the
window, or opening, closing, or dragging a side panel, lays the board out again and fits it. A later pan or zoom does not fit
again.

A single click on a row keeps it selected. The row keeps its size, and its
address, state, and ASN are in the hover card and the detail window. A second
click on it drops the selection. Hover and that click use the same highlight.
The row, the other objects on its path, and the links between those objects
turn the same orange as a hovered row. Other rows stay at full strength.

A link is drawn on top of the grey wires that already join the two objects.
Those wires are each object's lead, then the run along the row line and the
left spine. A link is lit only when both ends are on the path. Idle wires stay
grey.

Tiers run outside-in, top to bottom. A tier above is upstream, and a tier
below is downstream.

1. Customer gateways
2. VPN gateways
3. Account-owned transit gateways
4. Shared transit gateways

The DX table is upstream of the VPN gateways and the account-owned transit
gateways. Its own order is Customer Networks, then DXs, then Direct Connect
gateways.

A click or hover on one object uses the board links already on the graph. They
are ownership, the attachment from a VPN gateway, and the
attachment from a customer gateway. An account-owned transit gateway, and the
tiers above it, walk those links in both directions. The walk does not follow
a peering between transit gateways. An object on the same tier is not part of
the path.

- A shared transit gateway highlights that copy, the account-owned gateway it
  belongs to, and everything upstream of that account-owned gateway. Other
  shared copies stay off. Left-side objects for that copy's account and region
  are on the path. API gateways follow that region the same way load balancers
  do. The CloudFront distributions of that account are on the path as well.
  Hover reveals them, and restores the previous left side when the pointer
  leaves.
- An account-owned transit gateway highlights that gateway, every shared copy
  of it, and the upstream gateways on its links, including their customer
  gateways. Other account-owned transit gateways stay out. Hover leaves the
  left side unchanged. A click draws the load balancers and API gateways of
  that account and region, and every CloudFront distribution of that account.
- An object of the DX table highlights every Direct Connect path through it, to
  Customer Networks on one side and to the gateways and their shared copies on
  the other. A core object also highlights the Direct Connect paths of the
  gateways it reaches.
- A customer gateway or VPN gateway highlights the chain through the account-owned transit gateway and on to its
  shared copies. It also highlights the customer gateways linked directly
  above a VPN gateway. Hover leaves the left side unchanged.

That path is the same for hover and for a click on the object. A click on a
region card, or on the account card outside its regions, stays the
upstream-only walk. It draws the matching load balancers and API gateways,
plus every CloudFront distribution of that account. On the shared tier, that
click also lights only the shared transit gateways on the card. Hover on those
shared cards uses the same set and the same left side, then restores the left
side when the pointer leaves. The global CloudFront region card uses that
upstream walk for every region of the account on the board, and its hover
restores the same way. Master-tier card hover only darkens the card.

Hover paints the object path while the pointer is on a row and nothing is
selected. Moving from one row to the next swaps the path in one step. Leaving
the row clears that hover, including a left side the hover had opened. After a
click, the click path stays, and hover does not change colours until the
selection is cleared. The hover card still shows.

A second click on the selected row, a click on empty canvas, and Escape clear
the colours and close the detail. Escape does nothing while focus is in a text
field. None of them reloads the graph or fits the view. A click on another
object closes this row and opens that one. A double click on a row selects it
like a single click. The overview leaves for the detailed view only through the
launch tab or the search.

## Opening an account

The launch tab on an open Master or Shared Transit Gateways card, or an
account picked in the search, replaces the overview with that account's
detailed view. Its grid, tiers, wiring, and lighting are in the sections
below, from [Detailed view grid](#detailed-view-grid) on. Show all clears
the selection and returns to the overview. A double click opens nothing,
because it selects like a single click.

Each VPC opens from its own toggle. There is no Expand all. Fit maps the detailed view's
grid frame onto the whole canvas.

## Detailed view grid

The account view splits the canvas into a 24 by 24 grid of equal cells, with
cell 1,1 at the top left and cell 24,24 at the bottom right. The rule is
`DetailViewGridRule` in `accountBoard.ts`.

| Part | Cells, as row and column | Contents |
|---|---|---|
| Backbone routes | Row 1, column 12, down to where the wiring ends, in column 13 | The MainBackbone down the middle. Its end is open, so it goes on as far as the VPC table needs it. The core table and the routing tier keep their objects out of its columns. |
| Core table | Row 1, column 1, to row 11, column 24, at most | Customer gateways down to Master and Shared Transit Gateways, split around the backbone. |
| Route Tables | Row 12 at most | The `Route Tables` tier, which holds the open transit gateway's route tables. It may reach up into empty core rows. Nothing is here until a transit gateway is opened. |
| VPC table | Row 13, column 1, to row 24, column 24, at least | The `VPCs` tier, which holds the VPCs and what is inside them, split around the backbone. |

The upper blocks are caps, not reservations. Tiers stack from the top, with
only the tier gap between them, so the room an upper tier does not use goes to
the VPC table under it. When the upper tiers pass their cap and the page still
has room for an open VPC, the page takes the size that holds any one of its
VPCs open. It keeps that size with the VPCs closed, so a toggle does not resize
it.
There is no ingress table in this view.

Objects keep their size, so the page has one zoom. It is the largest zoom,
never above 1, at which three things hold. The core table and the routing tier
fit their cells together or leave room for an open VPC, each side of the VPC table fits half the page, and
the whole stack fits the page height, less 12px on each side. Fit maps the
whole grid onto the canvas, with no outer margin. A resize, an opened transit
gateway, or an expanded VPC lays the grid out again.

### Core table

A tier is one band across the page. Its title is level with the middle of the
tier. Every title on the page starts on the same vertical line, 24px left of
the leftmost object of any tier. That line is never further right than a
quarter of the page width, so a page with few objects keeps its titles away
from the centre.

A tier's objects sit in a row that is split at the backbone, half on each
side, with the left side taking the odd one. Each half is packed against the
backbone's columns. An account that falls across the split is split with the
row.

Objects are ordered by account, then region, then name, and that order reads
left to right across the backbone. Objects of one account sit together, 16px
apart. Two accounts keep twice that. Regions of one account get no extra space.

The table picks one number of objects per row for the whole page, which is the
count the zoom above can draw largest. A tier with more objects wraps onto
further rows, and each row splits on its own.

Tiers are separated by ground, not by lines. Every second tier lies on a band
one small step off the canvas tone, across the full width of the page. A band
reaches half the gap between tiers above and below its tier, so each band
meets the plain tier next to it. A divider line would read as one more wire.

Wiring is idle. A stub runs from each name plate down to the row's line. A
transit gateway's open and close toggle is the VPC toggle, with the same size
and look, centred under its name plate. Its stub leaves from the bottom of the
toggle instead of the plate. A tier with a toggle keeps the room for it under
every name, so its row line stays straight. The line joins the row's stubs and
crosses the MainBackbone, with a via on each backbone line. The backbone runs
from the first row line to the last.

### Hover and click

| Pointer | Object | Rectangles | Route lits | Traffic | Detail window |
|---|---|---|---|---|---|
| Hover | It and every object on its path in the core-table orange | Every lit core object's AccountRegionBox | Its whole path | None | Unchanged |
| Click | The same, and they stay | The same, and they stay | Its whole path, and it stays | Route table, VPC, subnet | Filled |
| Hover on a route table | It and its path in the core-table orange | Every lit core object's AccountRegionBox | Its whole path | None | Unchanged |

Nothing on the page is faded or dimmed in this view, whatever is hovered or
selected. The lit path is what marks the selection. Hover and selection change
colour only. The fill and border of the object turn the core-table orange, the
same for core-table objects, collapsed VPCs, subnets, NAT gateways, internet
gateways, and an open VPC's placeholder. There is no hover animation. While a
click holds a path, hover colours only the object under the pointer, and does
not repaint the path. Pointing at an open VPC's container lights nothing.

A group is one account's objects in one tier. Its rectangles, its
AccountRegionBox, are dashed:

- One account rectangle around the group, with the account name set into the
  middle of its top edge. A group on both sides of the backbone gets one on
  each side. A wrapped group gets one per row.
- One region rectangle around each region of the group, inside the account
  rectangle, with the region name on its top edge. An object with no region
  gets none.

The account rectangle has one colour. Each region has its own, and a region
keeps it in every tier of the page. The colours are in
[colours](../colors/aws.md).

While an object is clicked, hovering another shows that one's rectangles, and
leaving it brings the clicked object's back. Nothing opens or moves on hover.
A transit gateway of the account opens or closes from its toggle only, and a
click on the transit gateway selects it. The one exception, a click while
another one is open, is under [VPC tier](#vpc-tier). Opening a transit gateway
lights nothing and clears the selection. A VPC also has a toggle, but opening
it selects it, so it takes its colour and its route lits while it opens.
Closing either one clears the selection. A double click selects, like a single
click. Route lits and traffic are described below.

### DX container

An account whose gateways reach Direct Connect, or that owns a DX or a Direct
Connect gateway, has one upright container at the page's right edge. It is
planned by `planDetailDx`. A page without either has no container, and is laid
out exactly as without Direct Connect.

- **Contents.** It shows what the page's gateways reach. It also shows the
  account's own DXs and Direct Connect gateways, with nothing attached too.
- **Reserved column.** The container's column is kept from the top of the page
  to the bottom. The core objects, the VPC tier, and an open VPC stay out of
  it. The backbone stays in the middle of the page.
- **Border.** It is dashed, with rounded corners. The left side is three solid
  lines of the same length between the corners, and they are also wiring.
- **Core lines.** Three lines run from the backbone to that left side, level
  with the lowest transit gateway tier. With no transit gateway, the lowest
  core tier is used.
- **Down the page.** The DXs and Customer Networks are centred on those lines by
  their labels. The Direct Connect gateways start level with the first DX. The
  top border is never above the line where the background changes under the
  first tier. A long list grows downwards instead.
- **Inside lines.** Lines meet an object at the ends of its label. With Direct
  Connect gateways, one line runs above the first objects, and a path that uses
  no Direct Connect gateway takes it. Without them, the left side is the DXs'
  own line.
- **Rectangles.** Objects are sorted by account, then region, then name, so the
  account and region rectangles of [the core table](#core-table) fit around
  them. A Direct Connect gateway is global and has no region rectangle.

An open detail window covers the DXs and Customer Networks.

### Routing tier

Route tables are a tier like the core tiers, with an icon, a name plate, a row
line, a title, and a band, split around the backbone the same way. They are
logical objects, so they get no account or region rectangle. A route table on
a lit path is lit with the other objects.

### Three lines, one job each

The backbone on its whole path is three parallel lines, 6px apart, never more
and never fewer. The route table connection line, the VPC connection line, and
the subnet connection line inside an open VPC are one line each. Lit traffic
still keeps its kind's place 6px to either side of that one line, so the three
jobs stay apart:

| Line | Horizontal | Vertical |
|---|---|---|
| Egress | Top | Right |
| Route lit | Middle | Middle |
| Ingress | Bottom | Left |

Traffic of every route table shares its kind's line or place, and the middle
line carries route lits only, so traffic and route lits never cover each other.
Parallel lines always start and end at the same x.

Each route table has one stub down to the route table connection line, which
crosses all three backbone lines with a via each. Its lit traffic leaves 5px to
the side of the stub, ingress on the left and egress on the right. It runs 6px
above the line for egress, or below it for ingress, like a VPC's.

### Account with no transit gateway

An account on the `No Transit Gateway (VPCs Only)` tier opens with no transit
gateway tier and no routing tier. The core table holds the VPN gateways
attached to its VPCs and the customer gateways behind them, found from the
region ports. Every VPC of the account shows at once, with no transit gateway
to open first, and the ingress column shows with them. The backbone runs from
the core table straight to the VPC connection line. With no core object there
is no backbone above the VPC tier.

A VPN gateway meets its VPC with a route lit of its own. There is no route
table, so no traffic is drawn. A subnet's routes are its route lits, to the
NAT and internet gateways, to peered VPCs, and to the VPN gateway its route
table propagates.

### Backbone

The backbone is three lines down the middle of the page. They run from the
first core row line down through the routing tier to the VPC connection line,
where all three end. While a VPC is open, all three run on into its container
and end on its subnet connection line.

### VPC tier

The VPC connection line is above the VPCs, right under the tier above. Every
VPC has one lead down from it onto its top edge. Egress traffic runs on the
lead's right, and ingress on its left.

The VPCs are one row, ordered by region then name, and split at the backbone
like the core table. Half go on each side, the left side taking the odd one,
and each half is packed against the backbone's columns. Two regions keep 36px
more between them than two VPCs of one region. Each VPC has an open and close
toggle under its name. A click on the toggle opens or closes it, and a click on
the VPC selects it. One VPC is open at a time. While one is open, a click on
another VPC moves the open one to it. That is the one click on a VPC itself
that opens.

Transit gateways follow the same rule. While one is open, a click on another
one with a toggle opens it in its place. Opening a transit gateway, by its
toggle or by that click, lights nothing. Every light is reset. Hover and click
light objects and route lits again once it is open, the transit gateway itself
included. A collapsed transit gateway's hover and click are unchanged.

An open VPC keeps its place in the row. A placeholder is drawn there, which is
the VPC's icon on a lit plate, with its name under it. It marks the VPC as open
until it is closed again. It is exactly the size of a collapsed VPC's tile, so
opening never resizes the VPC in place. Hovering or clicking the placeholder
hovers or selects the VPC. The VPC's container sits under the row, centred on
the backbone. A tracker line runs from under the placeholder's toggle down onto
the container's top edge.

| Object | Placement |
|---|---|
| Subnets | One row across the zones. In each zone, private subnets come first and public subnets next, each by name, with no extra space between the two. The row is split at its middle subnet, so the backbone runs down the gap between the two middle subnets, even inside a zone |
| Availability zones | Boxes around their subnets, with the name inside along the top edge |
| NAT gateways | Under their zone's box, touching it from outside, centred on it. The name sits on the core-table name plate |
| Internet gateway | Under the VPC's box, touching it from outside, centred on it. Its glyph is turned 90 degrees clockwise, as is the NAT gateway's |

Above the zones runs the subnet connection line. Every subnet has one lead from
it, with a via where it meets the line. Traffic runs on the kind's side of the
line and the lead.

Under the zones and their NAT gateways runs the internet connection line, the
same length as the subnet connection lines. The public subnets, every NAT
gateway, and the internet gateway have a lead to it. A subnet's lead steps
aside of a NAT gateway hung under it. Inside a zone, under its subnets, an
under bus joins the private subnets that route to that zone's NAT gateway to
the top of that gateway.

Each side of the row has its own region rectangle per region. It is dashed,
with the name on the top edge, in that region's colour, around that region's
VPCs on that side. It is always shown, and the name moves off the middle when a
lead would run through it. The region itself is not an object, so a click
inside it and outside a VPC is a click on the canvas.

#### Security objects

Two objects can show right of the open VPC's container. The upper one stands for
security groups, and the lower one for the network ACL.
`DetailViewSecurityObjectRule` in `securityObjects.ts` says which selection shows
which.

| Selected object in the open VPC | Shows |
|---|---|
| Subnet | Its security groups and its network ACL |
| VPC | Its security groups |

An object shows only when the graph holds something for it, so an install that
does not collect them never shows one. Nothing shows without a selection, or
while a card, a transit gateway, or a VPC is opening or closing.

Each object is the size of a collapsed VPC's tile. It stands 16px from the
container, and 34px separate the two. Both are centred on the container's height,
and each keeps its place when the other one is missing. They have no name plate.
A hover shows a card in its place.

The layout keeps their room free of the docked detail window, rolled up or not.
When an open container would push them under it, the container slides left of the
backbone. The page does not shrink for that until the container's right edge is
almost at the backbone.

A new selection turns each object once around its upright axis, in 800ms. An
object under the pointer grows by 22% inside its own room, and nothing else
moves. Under reduced motion it does not turn, and it grows at once. They are drawn
on a canvas of their own, so neither motion redraws the board.

A click opens the object's window. The selection stays.

#### Security windows

Both windows use the ingress map's frame, up to 1500px wide. Escape, the close
button, and a click outside close them. A selected subnet's detail window has a
link to each of them too.

The network ACL window has a 310px column with the ACL and its subnets, and two
rule lists side by side, `Ingress` and `Egress`. The subnet it was opened from is
marked.

The security groups window runs from under the toolbar to the bottom of the
screen, up to 1200px high.

| Part | Contents |
|---|---|
| Bar | The search, the subnet list, and the filters. Opened from a subnet, the window stays on that subnet and has no subnet list, `In use`, or `Unused` |
| List, 290px | The groups in scope, most used first. The most used one is picked at the start |
| Middle | What may reach the group, the group, and what it may reach, in three columns joined by lines. Each side shows 8 boxes, then `Show more` |
| Rule tables, 40% of the height | The inbound rules left and the outbound rules right |
| Back and Forward | A strip above the tables, always in the same place |

A box with a group is a step to that group. One step is the limit, so the boxes
of a stepped group are not clickable. Back and Escape return, and Forward repeats
the step. With no step taken, Escape closes the window.

The group's box holds its resources and its subnets as two totals. Each opens its
own list in place, and one is open at a time.

#### Peer VPCs

A VPC of another account that peers with a VPC on the page is a peer VPC. A
subnet route through a peering counts too. Peer VPCs sit right of the row,
after the right half, so the row's own split around the backbone is kept.
They are grouped like the core table:

- One account rectangle per account, labelled with the account name, or the
  id when there is none. Accounts are sorted by name.
- Inside it, one region rectangle per region, in that region's colour, sorted
  by region and then by VPC name. A peer whose region is not known has no
  region rectangle.

Both rectangles are always shown. While the page has peers, the whole VPC tier
sits 18px lower, so the account rectangle's label clears the connection line.
Every tile stays on one row line, and each peer has its lead from the
connection line.

A peer VPC never opens and has no toggle. A click selects it, and the detail
window opens with an Account section, its name and id, before the VPC's own
details. Its hover card names the account and its region. Hover and click
light only its peerings and the VPCs or subnets on the page at their other
end. It enables no ingress object and never lights the ingress column. The
ingress map shows the same peers, fixed right of its VPC row. See
[Ingress map](#ingress-map).

No direct line joins two objects. The wiring carries every relation.

### Route lits

Hovering an object, or clicking it, lights its whole path, as the global view
does. The path is every object reached by walking from it, upstream towards the
customer gateways and the internet, and downstream towards the VPCs. It also
includes the route lit between every two objects the walk steps across. A walk
goes up only from the start and down only from the start, so it never climbs
back into a sibling's path. Peer VPCs are one hop.

An object inside an open VPC also lights that VPC's placeholder. Those objects
are subnets, NAT gateways, and internet gateways. The object itself keeps the
full lit colours. Every other lit object is 20% lighter, and a peer VPC is 40%
lighter. An open VPC also walks up from its subnets, so its traffic to the
internet is lit.

Route lits are solid, in the lit-route orange, over the middle wires. Those are
the object's stub or lead, its middle line, the middle backbone line, and the
other end's middle line and lead. Hover shows the hovered object's route lits.
Otherwise, the clicked object's stay. The tier flow is in
[lighting](../lighting/aws.md#detailed-view-tier-flow).

The steps a walk can take are the direct relations:

| Object | Directly related to |
|---|---|
| Customer gateway, VPN gateway, transit gateway | Its board links and its transit gateway peers. The board links are the gateway it terminates on, the transit gateway it fronts, and the owner copy of a shared transit gateway |
| Transit gateway | Its route tables |
| Route table | Its transit gateway, and the VPCs it is egress or ingress for |
| VPC | Its route tables, and its peer VPCs |
| Subnet | Its route tables, and the VPCs and gateways its routes point at |
| NAT gateway | The subnets routing to it, and the internet gateway its own subnet routes to |
| Internet gateway | The subnets and NAT gateways that reach it |

Internet routes take their own wires:

| From | To | Path |
|---|---|---|
| Private subnet | NAT gateway under its zone | The zone's under bus |
| Subnet | NAT gateway under another zone | The internet connection line |
| Public subnet | Internet gateway | The internet connection line |
| NAT gateway | Internet gateway | The internet connection line |

### Traffic

Traffic shows only on a click. A click on a route table lights its traffic to
every VPC, and a click on a VPC lights that VPC's traffic. The lit path follows
the wiring of its kind. It runs along the table's stub and row line, the
backbone line, the VPC connection line, and the VPC's lead, and it ends at the
VPC.

| Kind | Direction | Wires |
|---|---|---|
| Egress | From the VPC up to the one route table its attachment is associated with | Top horizontal, right vertical |
| Ingress | From the route tables down into a VPC. That is every table that propagates the VPC or has an active route to its attachment | Bottom horizontal, left vertical |

Every route table's ingress shares the ingress wires.

A click on a subnet of an open VPC lights the subnet's own traffic, with no hop
through the VPC. It runs from the table straight down the backbone into the
container, along the subnet connection line, and down the subnet's lead. Egress
is lit when the subnet's own routes send to the transit gateway. With no subnet
routes collected in the VPC, it uses the VPC's routes. Ingress is lit from
every table that reaches the VPC.

Traffic is drawn as a run of small arrows with no glow, each pointing the way
the traffic moves. Egress is blue and ingress is green, both well away from
the lit-route orange. The arrows move the way the traffic moves, and stand
still under reduced motion.

### Ingress column

Left of the VPC tier, one column holds one object per kind of the account's
ingress resources. Each object stands for every resource of its kind in scope.
A kind the account has none of is not shown. An open transit gateway with no
VPC under it shows no column at all.

The regional objects follow the focus VPC. That is the open VPC, or, while
none is open, the VPC a click has selected. Dropping the selection hides them
again. The page re-lays out, in motion, when they change.

| Object | Container | Shown while | Stands for |
|---|---|---|---|
| Load balancers | Regional | A focus VPC | The load balancers in the focus VPC |
| API Gateway | Regional | A focus VPC | The private APIs reached from the focus VPC, and the account's other APIs in its region. Those are edge-optimized, regional, and HTTP APIs |
| WAF Regional | Regional | A focus VPC | The account's web ACLs in the focus VPC's region |
| CloudFront | Global | A transit gateway is open | The account's CloudFront distributions |
| WAF Global | Global | A transit gateway is open | The account's web ACLs with no region |
| AWS Shield for load balancers | Regional | Beside the Load balancers object | The account's Shield protections of load balancers, including those of balancers not on the map |
| AWS Shield for CloudFront | Global | Beside the CloudFront object | The account's Shield protections of distributions, including those not on the map |
| AWS Shield for other resources | Global | The account's Shield protects no load balancer and no distribution at all | Every Shield protection of the account, such as a Route 53 zone or an Elastic IP |

Every object in the column has the same x. It is 40px left of the leftmost VPC
region box or the open VPC, whichever is further left. The objects stack top
down in the order above, one name plate's height, 24px, apart. Each is a
collapsed VPC's tile with its icon and no name, because the hover card carries
the name. Each has a small hand badge in its top right corner, and under the
pointer the cursor is a hand. They take the core-table colours. A click opens
the object's IngressMapModal. It does not select the object or change the
detail window.

While a transit gateway is open, a column object is shown muted at 40% opacity
until a VPC enables it. The hovered VPC, else the selected one, enables the
objects it lights and their protectors. A selected subnet counts as its VPC.
With no VPC hovered or selected, every object is muted. A muted object shows
its hover card only. It does not light on hover, its cursor stays the arrow,
and a click does nothing. A lit one shows at full strength.

Two always-drawn dashed containers hold them, like the VPC region rectangles.
The regional objects are on top, labelled with their region in that region's
colour. Several regions are joined by commas. The global objects are under
them, labelled `global` in the account rectangle colour. Both containers have a
very light fill in their own border colour. The first container's top is level
with the VPC region rectangles.

An account's Shield is one thing. While it protects any load balancer or
distribution, on the map or not, it is shown only as the sibling of the Load
balancers and CloudFront objects. It sits left of that object, level with it,
in the same container, joined by one short link with no arrow. With that kind
not on the page, there is no Shield object for it. Only a Shield that protects
no load balancer and no distribution at all is shown on its own, as the last
row of the global container.

A web ACL or Shield object that protects nothing on the page is an orphan. It
is still shown, so a stale resource is easy to spot, and it never lights.

The ingress backbone is one vertical line in the middle of the 40px gap. It
runs from the bottom object up to the VPC connection line, which runs on left
to meet it. Every column object has a short stub to it. There are no direct
links between ingress objects.

Route lits run into the column as below. Which start lights which object is in
[lighting/aws.md](../lighting/aws.md).

| From | Path |
|---|---|
| A VPC | Up its lead to the VPC connection line, left along it to the ingress backbone, down the backbone, and in along the object's stub |
| A subnet of the open VPC | Up its lead to the subnet connection line, along it to the backbone's middle line, up to the VPC connection line, then as a VPC |
| A web ACL to what it protects | Its stub to the ingress backbone, along it, and in along the other object's stub |
| A Shield object beside its kind | The short link between them |

The column counts in the page's fit. A lit protection, from a web ACL or Shield
to what it protects, is a protected route. Its orange runs through the green
sheath, as on the overview.

### Ingress map

A click on an enabled column object opens the ingress map, IngressMapModal. It
has two tabs, **VPC view** and **Account view**, described below in that
order. The VPC view holds the clicked kind's resources and their direct
relatives, every VPC of the account view's VPC row, and one of them open. From
top to bottom, around one backbone in the middle of the page:

| Row | Contents |
|---|---|
| Ingress rows | The resources, one tile each, with its name under it |
| VPC row | Every VPC of the account view's row, as a VPCBelt, with the open one in the middle on the backbone |
| Open VPC | The open VPC's zones and subnets, centred on the backbone, in one dashed `Subnets` rectangle. It is in the account colour, with its title at the left of its head, like the `VPCs` one. The VPC draws no box of its own here |

The map is dedicated to zones, subnets, VPCs, and ingress objects. No NAT or
internet gateway is drawn, and no line or route to one.

**Ingress rows.** The resources flow left to right, and wrap to the next row
at the page width. They are ordered by kind, with `IngressMapViewTierOrder`,
then by region, with `global` last, then by name. Every row is one line of
objects.

| Order | Kind |
|---|---|
| 1 | WAF Global |
| 2 | AWS Shield for distributions |
| 3 | CloudFront |
| 4 | WAF Regional |
| 5 | AWS Shield for load balancers |
| 6 | API Gateway |
| 7 | Load balancers |
| 8 | AWS Shield for other resources |

A kind's objects sit in the account view's account rectangle, dashed, in the
account colour, with the kind's title as its label. It holds a region
container per region, coloured as in the detailed view. The global kinds use a
`global` container. A kind that wraps continues in a new rectangle with the
same title on the next row. Under each row, a row line runs to the backbone.

**VPC row, the VPCBelt.** The row is a rotating belt. It starts in the account
view's order, by region and then name, turned so the open VPC is in the middle
place on the backbone. The middle place is `floor(n / 2)`, so the left side
takes the odd one.

Every VPC has one fixed cell, `VPC_SLOT_W`, and one gap, whatever its name or
region. Its label is capped. The name has at most `MAP_VPC_NAME_MAX`, which is
18 characters, with an ellipsis, followed by the first CIDR and "+N" for more.
The hover card has the label whole. So the row, its boxes, and every place stay
put whichever VPC is open. The open VPC keeps its place as a placeholder, which
is the collapsed tile with its name under it. There are no toggles.

The row sits in one dashed `VPCs` rectangle, in the account colour, with its
title at the left of its head. A VPC connection line runs inside it above the
VPCs, with one lead to each. Each run of one region has its region rectangle,
so a region the wrap splits has two. A VPC with no subnet is muted and cannot
be clicked.

Peer VPCs of other accounts sit right of the belt, inside the `VPCs`
rectangle, in their account and region rectangles as on the account view.
They are not on the belt. A turn never moves them, never clips them, and a
click on one selects it and never turns the belt. Their peerings are route lits
along the VPC connection line. A peer VPC lights only its peerings, and a
collapsed VPC at the other end gets the peer ring.

A click on another VPC turns the belt to the right until that VPC is in the
middle. With A B C D E and E chosen, the row becomes C D E A B. A VPC passing
the right end comes back on the left, like a reel. The turn takes 700 ms plus
120 ms per place, at most 1300 ms, slow at both ends. The chosen VPC is lit
from the click on. Its tile turns the selected colours, and the detail window
shows it at once. The middle place is outlined in the lit colour the whole
time, still, so the eye stays on where the chosen VPC lands. The last frame
stays on screen until the real row is drawn, so the row never flashes empty.

Meanwhile, the rest of the map fades to dimmed over 160 ms. Only once it is
dimmed are the resources picked again for that VPC, as the column the account
view would show with it in focus, and the subnets and ingress objects
replaced. So the change is never seen at full strength. The belt keeps
turning through it, the map stays dimmed until the belt stops, and then that
VPC is selected. The VPC
tier never moves. It is anchored at one height, the ingress rows stack upward
from it, and the view is not fitted again. Fit brings everything into view.
Under reduced motion, the row changes at once.

**Open VPC.** Its inside is the account view's, without the internet line,
centred on the backbone. That is one subnet row across the zones, privates then
publics. The placeholder joins its subnet connection line with one line.

**Backbone.** One line runs from the first row line down to the top of the
open VPC's icon in the VPC row. Every second row lies on a band, counting the
ingress rows, the VPC row, and the open VPC, so rows alternate, not tiers. The
alternation is counted from the VPC row, which has no band, so a switch never
flips it. A band runs edge to edge of the window at any pan or zoom, with
`spanView`.

**Size.** The map opens fitted to the window, with an object tile no larger
than 80px on screen. The width the ingress rows wrap to is the one the fit
draws largest. Scrolling, zoom, and scroll bars are the canvas's, described in
[layout.md](../layout.md). Zoom goes down to half the fit, and the fit button
at the bottom left fits again.

**Title bar.** Beside the close button is a light and dark switch for the map
window only, kept per browser. The page behind keeps the app's theme. The map
manual floats over the map and stays clickable.

Each clicked object brings its resources, as set in `IngressMapViewContents`:

| Clicked | Its own resources | And |
|---|---|---|
| Load balancers | The focus VPC's load balancers | The web ACLs and the Shield that protect them |
| API Gateway | Its APIs, which are the focus VPC's private ones and every other API of its region | The web ACLs that protect them |
| CloudFront | The account's distributions | The web ACLs and the Shield that protect them |
| WAF Regional | Its web ACLs | The load balancers and APIs they protect, among the column's |
| WAF Global | Its web ACLs | The distributions they protect |
| AWS Shield | The Shield | What it protects, among the column's |

A Shield of load balancers sits in a regional container. A Shield of
distributions or other resources sits in the global one.

**Account view.** This is the same map with two tiers only, around the same
backbone:

| Row | Contents |
|---|---|
| Ingress rows | Every ingress object of the account, one tile each, in the same kind and region rectangles and the same flow order. That covers load balancers, APIs, distributions, web ACLs, and Shield |
| VPC row | Every VPC of the account view's row, all closed, in one `VPCs` rectangle with its region rectangles |

There is no belt, no open VPC, and no subnet. A click on a VPC selects it, and
nothing opens. No VPC is muted. The backbone ends on the VPC connection line.

An object's route lit reaches every VPC of the row that owns it, down the
backbone, along the VPC connection line, and down that VPC's lead. The rule is
`IngressMapAccountViewVpcLink`, and it covers load balancers and private APIs
only. A public API or a distribution reaches every VPC, so it is joined only
through its protection routes. Protection routes and peerings are as in the VPC
view.

What a hover or a click lights is `IngressMapViewLitRule`, described in
[lighting/aws.md](../lighting/aws.md). Hovering an object shows its name and
type. A click selects it and fills the detail window, which floats over the
map.

### Opening and closing

Opening or closing a transit gateway or a VPC uses the overview's motion, one
320ms ease-out tween. Wiring and new items fade in late, old ones fade out
early, and keyed items slide. Objects that move, appear, or go are drawn as
ghosts, while the real ones wait off-canvas, and the view eases to the new page
frame. An open VPC moves as one unit. What changes is drawn sharp, and the rest
of the page is blurred while it runs. Under reduced motion, the page is placed
at once.

## Account tree

Every account is a root, with or without a transit gateway, and is a card on
the account wheel. The tree shows the centred account's children only.

- Under an account, there is one card per region.
- In a region, its transit gateways come first, in rose, then its VPCs, in
  blue. There is one transit gateway card per provider id, whether owner or
  shared copy. A shared copy takes its owner's name. The two groups are 20px
  further apart.
- Under each VPC, its subnets are sorted by zone, then name.

A VPC card reads its range and subnet count, with a bar for the share of its
range in subnets, and no badges. A subnet card carries public or private and
NAT, and is tinted like AWS diagrams, light blue when private and light green
when public.

The wheel column is 320px wide. Its cards are 272 by 76px. The centred one is at
full size, with a ring in the account colour, orange once selected, and a notch
pointing at the tree. One step away, a card is at 82% size and 70% opacity. Two
steps away, it is at 66% and 40%, tilted away. A turn is a 220ms ease. The
arrow buttons sit at the column's top and bottom, with the position, such as
"6 / 119", under the bottom one.

Tree columns are 250, 280, and 260px wide, for regions, VPCs, and subnets,
72px apart, with the first at the tree's left edge. VPC cards are 58px tall,
and the rest 46px, 10px apart. Regions are 22px further apart. A parent is
centred on its open children. Only cards near the screen are in the page.

A click selects the card, which the detail window shows, and opens or closes
it. So does the toggle on its right edge. Alt opens or closes the whole branch.
A click on the wheel's centre card only selects. Closed, the toggle is a pill
reading "+" and the child count. Open, it is a ring with a minus.

| Key | Action |
|---|---|
| Arrow keys | Walk the tree |
| Right | Open, or come into the tree from the wheel |
| Left | Close, or go back to the wheel from a region |
| Enter | Toggle |
| F | Fit |

An open or close keeps that card still on screen while the rest slides. New
cards grow out of their parent, and the view moves left if they would pass the
right edge. Open to Regions, VPCs, or Subnets opens every card to that depth
and fits. Collapse all is Regions. Fit frames the
whole tree. A drag pans, the wheel scrolls, stopping at the tree's edges, and
Ctrl and the wheel, or a pinch, zooms.

A selection lights its ancestors and its open subtree, and dims the rest. A
hover lights the same path without dimming.

A search keeps only the accounts with a match on the wheel, and the centre
falls back to the first one left. It opens the way to the deepest hits, or to
the top-most hit on each path past 300 hits. Inside a kept account, a branch
with no hit is dropped, and a card that hits keeps its whole subtree. The left
menu's account filter also applies.

## IPAM

IPAM is its own view, with no map manual and no detail window. Three modes sit
in a row of large tabs at its top, each with an icon, a name, and a one-line
hint. The one on screen has the orange selection ring. A mode stays as it was
when another is picked.

- **Account.** This is the default. It shows the pool, account, and VPC list
  and the address map, described below.
- **IP.** It shows one pool, picked at the top, as a table in address order.
  The table holds VPC ranges, the free blocks between them, and reservations
  outside every VPC. A VPC range opens to its subnets, free blocks, and
  reservations. See the IP mode details below.
- **Suggestion.** It shows a form and the result. See the Suggestion details
  below.

In IP mode, the columns are range, kind, name, account, region, size, and
used. Rows have no fill. The range itself is a pill, in the used colour for a
VPC range or subnet, green when free, and amber dashed when reserved. The kind
beside it is a label in the same colours.

The header's Kind labels, with their counts, filter the table. A click turns a
kind off or on, and All kinds brings every kind back. Turning the last one off
does the same. With VPC ranges off, the subnets, free blocks, and reservations
inside them stand on their own rows in address order. A VPC range's used
column is a bar filled to its share in use, with the number inside.

The detail column on the right shows the hovered row, or the last clicked one.
It shows the account, region, VPC, block as primary or secondary, subnet, type,
zone, size, use, and a reservation's purpose and note. There is no map.

In Suggestion mode, the form asks what the block is for, which is a new
account, a new VPC, extending a VPC, or a new subnet. It then asks for the
pool, account, VPC, subnet type, size, and an optional note, as the purpose
needs. The result is one suggested block with the reason it was picked, then up
to 64 other free blocks of that size, each with copy and reserve, then the
reserved list with release.

A suggestion follows the blocks of the same kind:

- A subnet continues the VPC's subnets of the same type, inside the block they
  share, else right after the last one.
- A new VPC continues the account's VPC ranges.
- An extension is the block right after the VPC, or right before it.
- A new account continues the last allocated range.

With nothing to follow, the suggestion is the first free block. Reserved blocks
are never free in any mode. The account field is a searchable list. Typing
narrows it to the accounts whose name or id holds the text. Arrows and Enter
pick, and the list still scrolls.

The explorer search narrows both list modes to what it finds, subnets, free
blocks, and reservations included. An address, a CIDR, or a partial address
keeps the VPC ranges that hold it, and inside them, the subnets, free blocks,
and reservations that touch it. It opens those VPC ranges. As partial
addresses, `10.35` is 10.35.0.0/16, and `10.35.100`, `10.35.100.x`, and
`10.35.100.*` are 10.35.100.0/24. Free space and reservations outside every
VPC show under their pool, which opens.

A name search keeps the ranges and subnets that match, every row of a VPC whose
own name matches, and the reservations whose note matches. IP mode also moves
to a pool with a match. The account tree reads partial addresses the same way.

A VPC or subnet row has a "tree ↗" link, shown on hover, that opens the account
tree at that card. The tree then shows a Back to IPAM tile at the bottom left,
in the Dynamic map's return-tile style. It returns to IPAM exactly as it was
left, with its mode, map zoom, open rows, scroll, and the selected row. Picking
a layout in the left menu drops the tile.

Pools come from the IP pools section of Settings, or the three RFC 1918 ranges
when none are set. Each VPC range goes to the first pool that holds it. The
rest go to Outside every pool. The list is pool, account, VPC range, then that
range's subnets and free blocks in address order. Pool free space counts every
account, whatever the search shows.

Two VPC ranges overlap when different VPCs share addresses. One VPC shared into
several accounts, and default VPCs, are never an overlap. Three controls open a
modal over the whole screen that lists those overlaps only:

- The "N overlapping ranges" chip in the list header, for every pool.
- The "N overlaps" flag on a pool row, for that pool.
- The "overlap" flag on a VPC range row, for that range.

The modal shows the overlapping block, then each VPC with its range, account,
and region. The list does not change. A click on a row closes the modal,
selects the first VPC, and zooms the map to the overlap. Escape, the close
button, or the scrim close it.

Used columns in Account mode, for pool, account, and VPC range, are a bar
filled to the share, with the number inside it. A VPC range shows its region as
a tag in the region's own colour, the same colour in every mode.

The list's free blocks are rows with no name. Each shows the block as a green
pill, its size, and a copy button.

The address map panel is one screen high and never scrolls. Its grid is a
square as large as the space between the header and the legend allows, split
into at most 256 cells, 16 a row, so Find a free is always in view under it.

| Input | Action |
|---|---|
| Click on a cell | Zoom into it |
| Right-click, Alt and click, Backspace, `-`, or the zoom-out button | Go up one level. While Alt is held, the cursor turns to zoom out |
| The frame button | Go back to the whole range |
| The breadcrumb | Go to any level |

Every zoom on the map also filters the list to the rows that hold an address of
that block, and opens the way to them. Those rows are pools, accounts, VPC
ranges, subnets, and free blocks. A chip "In <block> ×" in the list header
clears the filter. A cell's hover card sits above it, or below it on the top
rows, and is moved in from the map panel's edges, so it is never cut off. Find
a free lists the first 12 aligned blocks of the chosen size. Those are subnet
gaps inside a VPC range, and unused space outside one.
