# AWS colours

Every value on this page is in `frontend/src/providers/aws/boardPalette.ts`,
which has a light and a dark palette. The tables list the light values, and
the dark palette is at the end.

These are the colours painted when the toolbar provider is AWS. Dynamic-view
rules are in `frontend/src/style.ts`. Account-card fills are chosen in
`frontend/src/providers/aws/layout.ts`. Label colours for the detail panel and
the container borders are in `frontend/src/providers/aws/icons.ts`. Explorer
cards and the IPAM view are the `x-*` and `ipam-*` classes in
`frontend/src/index.css`.

## Overview trays

With no transit gateway focused, each gateway and each transit gateway is a
white row inside an account card.

| Use | Colour |
|---|---|
| Row fill | `#ffffff` |
| Row border | `#94a3b8` |
| Row text | `#1e293b`, Atkinson Hyperlegible Next 600, 20px, drawn by the board layer over the row |
| Row hover and the selected row | fill `#FDBA74`, border `#C2410C` at width 3, text `#7c2d12` |
| The other rows on that hover or click path, and protected rows | The same, 20% lighter, so fill `#FDC890` and border `#CE673D`. In dark, fill `#965741` and border `#FCA863` |
| Lit link between two rows on that path | `#C2410C` |
| Tier title | `#0f172a` |
| Title of an empty tier, which reads as disabled | `#94a3b8` |
| Rule between tiers | `#1e293b` |
| Rule under an empty tier, which reads as disabled with its title | `#94a3b8` |
| Account card border, other tiers | `#8B98A8` |
| Account card border, Master and Shared transit-gateway tiers, and the load-balancer account card | `#5B23FF` |
| Account card hover border, and the border of a clicked account card, other tiers | `#5C6B7A` at width 2 |
| Account card hover border, and the border of a clicked account card, Master and Shared transit-gateway tiers, and the load-balancer account card | `#3B0FD4` at width 2 |
| Core-table account card matched by the toolbar search, and the open card the user clicked, not its relatives | border `#16A34A` at width 5, set by `searchHitWidth`. It is the search field's `--search-hit` |
| Account card title | `#1e293b` |
| Account card fill | `#ffffff` |
| Account card hover fill, and the fill of a clicked account card | `#E0E4FF`, a blueberry that stays apart from the green regions and the orange routes. Border `#6366F1` on tiers other than the transit-gateway tiers |
| Region card fill | `#F8FBF8` |
| Region card border | `#B7C6B5` |
| Region card hover fill, and the fill of a clicked region card | `#E3EDE3` |
| Region card hover border, and the border of a clicked region card | `#7E967C` at width 2 |
| Region name pill | fill `#D5F0E5`, border `#047857` at 1.6px, text `#046C4E` |
| Idle connection lines on the tier | `#94a3b8` at 70% opacity |
| Core-table card toggle, collapsed | fill `#F1EDFF`, border `#8B5CF6`, double chevron `#6D28D9` |
| Core-table card toggle, open | fill and border `#6D28D9`, double chevron `#ffffff` |
| Core-table card title strip under the pointer | `#E2D8FF`, a light tint of the toggle violet |
| Toggle on a title strip under the pointer | Closed, fill and border `#7C3AED` with a double chevron `#ffffff`. Open, fill `#9B6BFF` |
| Launch tab on an open transit-gateway card | Fill `#4A0FFF`, which is the open border, hover `#6D3DFF`, pressed `#3300C2`. Label and arrow disc `#ffffff`. Its lift is the open card shadow with an 18px blur, 8px down, the same on hover, and none when pressed |
| Placeholder where an open card sat in its card line | fill `#e9edf3`, a step darker than the canvas, with a dashed border `#CBD5E1` |
| Open card border, expander line and bullet | `#475569`. On the Master and Shared transit-gateway tiers, `#4A0FFF`, with border width 2.5 and line width 3 |
| Open card and ingress card shadow | `rgba(16, 39, 64, 0.37)`, 33px down, 71px blur, a deeper menu flyout shadow |
| Collapsed card on a hover or click path | border `#C2410C` at width 3 |
| Region card on a hover or click path, in the core and ingress tables | fill `#E3EDE3`, as a clicked region, and border `#C2410C` at width 2.5 |
| Divider between ingress tiers | `#1e293b` at 90% opacity, 4px, the width of the ingress table |

The DX table uses the same rows, cards, and wires, with these additions:

| Use | Light | Dark |
|---|---|---|
| `×N` badge, its ring and its number, on a ground of the canvas colour | `#15803D` | `#4ADE80` |
| Lit Direct Connect path, both views | The lit route under a band like the VPC peering one, `dxHighlight`, `#A855F7` at 55% | The same |
| Pulse, a ball with a fading tail | `dxPulse`, `#1D4ED8`, with `dxPulseGlow`. The ball is wider, `dxPulsePad` | `dxPulse` and `dxPulseGlow`, the same colours as `protectSheath` and `protectGlow` |
| DX of an account that is not collected | Dashed border, muted icon and text | The same |
| Border of the detailed view's container | Idle wiring, dashed, 2px | The same |

In the detailed view the line is 3.5 wide, the band 16, and the ball as wide as
a protected route. In the overview the line is as wide as every lit route there,
which is 8, and the band and the ball are 1.6 times larger. On the light board the
ball is about 40% wider than a protected route, so it nearly fills the band.

A protected route colour picked in Settings also colours the pulse in the dark theme.
The blue pulse of the light theme does not follow it.

Opening a card lights nothing. Only a hover or a click on an object or a
region card lights its path.

While the map loads, the canvas shows the board's shape:

| Use | Colour |
|---|---|
| Skeleton tier title bar | `#e3e8ef` |
| Skeleton card outline | fill `#eef2f7`, border `#e2e8f0` |
| Skeleton rule between tiers | `#e4e9f0` |

A load balancer row, an API gateway row, a CloudFront row, a web ACL row, and
an `AWS Shield` object use this same row fill, border, and text. Hover and a
click use the tray orange above.

| Detail-panel badge | Colour |
|---|---|
| Load balancer | `#7C3AED` |
| API Gateway | `#E7157B` |
| CloudFront | `#0369A1` |
| Web ACL | `#BE123C` |
| AWS Shield | `#047857` |

A relation route is lit in the lit-route orange. A protector and what it
protects take a ring outside the row, 4 wide, in `#16A34A`, or `#4ADE80` in the
dark theme. They also take the path's row fill and text, `#FDBA74` and
`#7c2d12` in light, as the lit row. The map manual draws its line samples from
the board palette of the current theme. It uses `lit`, `protectSheath`, `wire`
at `wireAlpha`, `flowEgress`, and `flowIngress`.

A lit protected route runs through a sheath, `#3DFF8F`, 3.5 wider than the
route on each side, with a 6px `rgba(34, 230, 120, 0.55)` glow. In the dark
theme it is `#5CFFA3`, 6 wider on each side, with a 14px
`rgba(92, 255, 163, 0.85)` glow. Green on white reads wider, so the light
sheath is slimmer. Idle wiring stays `#94a3b8` at 70% opacity.

The next tier starts again on `#EDEAFF`.

Tier title icons and the AWS Shield icon are outlines with no ground, one
colour per group, the same in both themes.

| Group | Colour |
|---|---|
| Gateways and transit gateways | `#8B5CF6` |
| Load balancers, API Gateway, CloudFront | `#0EA5E9` |
| Web ACLs and AWS Shield | `#E11D48` |

## Account and region rectangles

The detailed view frames a hovered or clicked object's group with dashed
rectangles, 1.5px, with the name in the same colour on the top edge. A region
rectangle is filled with its own colour at 5% opacity in light, or 7% in dark,
set by `groupRegionFillAlpha`. The ingress column's `global` box is filled the
same way, in the account rectangle's colour. Other account rectangles have no
fill.

| Use | Light | Dark |
|---|---|---|
| Account rectangle and its label | `#475569` | `#94A3B8` |
| Region 1 | `#0E7490` | `#22D3EE` |
| Region 2 | `#7C3AED` | `#A78BFA` |
| Region 3 | `#BE185D` | `#F472B6` |
| Region 4 | `#1D4ED8` | `#60A5FA` |
| Region 5 | `#4D7C0F` | `#A3E635` |
| Region 6 | `#A16207` | `#FACC15` |
| Region 7 | `#0F766E` | `#2DD4BF` |
| Region 8 | `#A21CAF` | `#E879F9` |

Regions take these in name order, and the list starts again after the eighth.
The label sits on a patch of the canvas colour.

Every second tier of the detailed view lies on a band. The band is `#ECEFF5`
on the light canvas, `#f6f8fb`, and `#151E2D` on the dark one, `#0f1622`. It is
neutral on purpose. A rectangle's label on a band sits on the band's tone.

An open VPC's placeholder is its icon on a plate. The plate's fill is
`#DDD6FE`, or `#3B2F7A` in dark. Its border is the open-card violet `#4A0FFF`,
or `#A08FFF` in dark. The tracker line and its bullet use that same violet.

Lit traffic between a route table and a VPC or subnet is a run of arrows, with
3px shafts and filled heads, and no glow. Its colours are kept well away from
the lit-route orange and from each other.

| Use | Light | Dark |
|---|---|---|
| Egress, from a VPC or subnet to a route table | `#2563EB` | `#60A5FA` |
| Ingress, from route tables to a VPC or subnet | `#16A34A` | `#4ADE80` |

Route lits are solid, 3.5px, in the lit-route orange, on the middle wires,
which traffic never uses. The orange is `#C2410C` in light and `#fb923c` in
dark. Route lits cover an object's direct relations, internet routes and
peerings included.

A lit VPC peering also takes a highlighter band over the orange. That covers a
`VPC_PEERS_WITH` link, or a route to a peer VPC. The band is 16px with round
ends, under the traffic arrows. Every lit peering is stroked as one band, so
peerings sharing a wire never stack.

| Use | Light | Dark |
|---|---|---|
| VPC peering highlight, `peerHighlight` | `#8B5A2B` at 55% | `#A9743F` at 55% |
| Outline of a collapsed VPC on a lit peering in the ingress map, `imap-peer` with `peerHighlight` | `#8B5A2B` | `#A9743F` |

Settings, General, Route colours can replace the egress and ingress traffic
colours, the VPC peering and Direct Connect highlights, and the protected route's sheath, for
every theme. The sheath's glow follows the chosen colour. The values above are
the defaults.

## Security objects and windows

The two objects beside an open VPC are drawn icons with no ground.

| Use | Light | Dark |
|---|---|---|
| Security groups, shield border, `lit` | `#C2410C` | `#fb923c` |
| Security groups, bars, `groupBars` | `#7C3AED` | `#C4B5FD` |
| Network ACL, allow marks, `protectRing` | `#16A34A` | `#4ADE80` |
| Network ACL, deny mark, `deny` | `#DC2626` | `#F97066` |

The windows use the same allow and deny colours for a rule's action. In the
security groups window, a box and its line under the pointer take the ingress or
the egress traffic colour. A box that is open to the internet has an `--accent`
border. The picked group and the subnet the window was opened from take
`--lit-fill` and `--lit-text`. A subnet's mark is its colour on the map.

## Wiring

Idle wiring is the same light grey on every tier. The overview path highlight
is the selection orange `#C2410C`, on the rows and on the link between two
highlighted rows. A relation route is lit in the same orange.

| Use | Colour |
|---|---|
| Idle bus, band, stub, and via pad | `#94a3b8` at 70% opacity |
| Lit route | `#C2410C` |
| Path off the hovered object | 12% opacity |

## Containers and leaves

A container fill is the border colour at low opacity. The icon palette below
is also the detail-panel badge for that label. An unknown label falls back to
`#546E7A`.

| Object | Colour |
|---|---|
| Region | No fill or border of its own. A dashed region rectangle in that region's colour, filled with it at 5%, or 7% in dark |
| Expanded VPC | border `#7017E6`, label `#5A17B8`, fill at 5% opacity |
| Availability zone | dashed border `#147EBA`, label `#0F6390`, fill at 5% opacity |
| Public subnet | flat rectangle, fill `#2E7D32`, border `#1B5E20`, label `#ffffff` in both themes, Atkinson Hyperlegible Next 700, 10px, drawn by the board layer |
| Private subnet | flat rectangle, fill `#1E5FBF`, border `#154A9E`, label `#ffffff` in both themes, Atkinson Hyperlegible Next 700, 10px, drawn by the board layer |
| Detailed view object hovered or selected | Fill `#FDBA74`, border `#C2410C` at 3px, label `#7c2d12`. In dark, fill `#7c2d12`, border `#fb923c`, label `#ffedd5`. This covers core-table objects, a collapsed VPC, a subnet, a NAT gateway, an internet gateway, and an open VPC's placeholder |
| Detailed view object on the lit path of another | The same, 20% lighter, with `rowPathFill` and `rowPathBorder`. An open VPC's placeholder takes it when one of its subnets is lit |
| Detailed view peered VPC on the lit path | The same, 40% lighter. `rowPeerFill` is `#FED6AC` and `rowPeerBorder` is `#DA8D6D`, or `#B08171` and `#FDBE8A` in dark |
| NAT gateway name plate in the detailed view | the core-table name plate |
| Detailed view object name on its plate | `#1e293b`, Atkinson Hyperlegible Next 600, 13px, drawn by the board layer |

| Label | Icon and badge colour |
|---|---|
| Region | `#232F3E` |
| Vpc, TransitGateway, InternetGateway, NatGateway, VpnGateway, TgwRouteTable | `#7017E6` |
| AvailabilityZone | `#147EBA` |
| Subnet | `#2E7D32` |
| VpnConnection | `#C7137A` |
| CustomerGateway | `#37444F` |
| LoadBalancer | `#7C3AED` |
| ApiGateway | `#E7157B` |
| CloudFront | `#0369A1` |
| WafWebAcl | `#BE123C` |
| ShieldTier | `#047857` |

## Relationship lines

Default edges are `#b0bec5`. A typed edge uses the colour below.

| Relationship | Colour |
|---|---|
| ATTACHES | `#7017E6` |
| PEERS_WITH | `#E7157B` |
| ROUTES_TO | `#00A4A6` |
| VPC_PEERS_WITH | `#E07B00` |
| TGW_VGW | `#0F9D58` |
| CONNECTS | `#C7137A` |
| USES | `#DD3522` |
| HAS_IGW | `#7D8998` |
| HAS_NATGW | `#1B8F4F` |
| HAS_ROUTE_TABLE | `#7017E6` |
| EGRESS_TO | `#0EA5A6` |
| INGRESS_TO | `#C2410C` |

## Selection

| Use | Colour |
|---|---|
| Selected node border and selected edge | `#f59e0b` |
| Object outside the current selection | 12% opacity |
| Non-selected transit gateway | 45% opacity, and 50% for the text |

## Explorer

The explorer card is white, or `#162131` in dark. A subnet card is the
exception. It follows the AWS convention with a light tint, blue for private
and green for public. Colour says the kind, so the monogram tile, the toggle,
the hover border, and the VPC usage bar take the kind colour. Orange is the
selection, and green, `--search-hit`, is a search hit.

| Kind | Light | Dark |
|---|---|---|
| Account, `--x-account` | `#4f46e5` | `#818cf8` |
| Region, `--x-region` | `#059669` | `#34d399` |
| Transit gateway, `--x-tgw`, rose so it never reads as a VPC | `#db2777` | `#f472b6` |
| VPC, `--x-vpc` | `#0284c7` | `#38bdf8` |
| Private subnet, `--x-subnet-private` | `#1e5fbf` | `#60a5fa` |
| Private subnet card fill, `--x-subnet-private-bg` | `#eaf1fb` | `#15253d` |
| Public subnet, `--x-subnet-public` | `#2e7d32` | `#4ade80` |
| Public subnet card fill, `--x-subnet-public-bg` | `#ebf5ec` | `#13291c` |

Badges use the tag palette, and a subnet's NAT badge is orange. A VPC card has
no badges. A dimmed card, outside the selected path, is at 38% opacity.

In IPAM, every account gets one tag colour from its id, with slate left out.
It is used for the account's swatch and usage bar in the list.

| Use | Colour |
|---|---|
| Address map | One colour, `--ipam-heat`, `#1d4ed8` or `#60a5fa` in dark. Its density is the share of the cell in use, which is VPCs at pool level and subnets inside a VPC range |
| Unused map cell | No fill, only a 1px `--ipam-cell-empty` outline, `#dfe5ee` or `#26334a` in dark |
| Used map cell | 14% to 100% of the hue |
| Overlap | a `--danger` inset ring |
| Free block in the list | A green tag pill, `--tag-green-*`, with a green rule beside it. No hatching |
| Reserved block | `--ipam-reserved`, `#d97706` or `#fbbf24` in dark. A dashed outline on map cells and the legend key, and a dashed pill on `--tag-amber-*` in the lists |
| VPC range in IP mode | A pill in `--ipam-range`, `#7c3aed` or `#a78bfa` in dark, with a 12% fill and a 45% border |
| Subnet in IP mode | The same pill in `--ipam-subnet`, `#2563eb` or `#60a5fa` in dark |
| Kind label in IP mode | In its row's colours. A Kind filter label that is off is at 40% and struck through |
| Free range and its kind label | `--tag-green-*` |
| Reserved range | `--tag-amber-*` |
| Share in use | A bar on `--soft-fill`, filled with `--ipam-usage` at 60%, `#f97316` or `#fb923c` in dark. The number inside is in `--text` |
| Region | A tag in a tag colour of its own. Regions in name order take the tag palette in turn, with red left out, and a region has the same colour in every mode |
| Overlap modal | The overlapping block in `--danger`, over `--scrim` |
| Selected mode tab and purpose card | The selection orange, `--accent`, `--x-card-selected`, and `--x-sel-ring` |

Settings, General, IPAM colours can replace `--ipam-heat`, `--ipam-range`,
`--ipam-subnet`, and `--ipam-usage` for both themes. The choice is saved in this
browser.

## Left panel

The Accounts list is shell chrome for this provider. The account name is
`#334155`. The region label reuses the region-pill colours, with fill
`#D5F0E5`, border `#a7f3d0`, and text `#046C4E`.

| Use | Colour |
|---|---|
| Transit gateway row, resting | transparent fill, border `#F1F5F9` at width 3, text `#243b53` |
| Transit gateway row, hover, keyboard row, and the focused gateway | fill `#FDBA74`, border `#C2410C` at width 3, text `#7c2d12` |
| Rule between account groups | `#e2e8f0` |

A 1px `#e2e8f0` rule sits between account groups. It is not drawn before the
first account or after the last. Leaving a row clears the hover colour in that
same turn. The focused row keeps the orange until focus moves. Border width
stays 3 in every row state, so a colour change does not move the row.

## Detail window

The badge and header border use the icon colour for that label, from the table
above. A public subnet tag is `#2e7d32`. A private subnet tag is `#1e5fbf`. A
route destination is `#1e5fbf`. A route gateway is `#1b7f4f`.

## Dark theme

These are the same roles on a dark ground, `DARK_BOARD`:

| Use | Dark |
|---|---|
| Canvas | `#0f1622` |
| Account card | fill `#172131`, border `#3a4a63`, and `#8b7cf6` on the transit-gateway tiers |
| Account card hover and clicked | fill `#262d5c`, border `#818cf8`, and `#a99cff` on the transit-gateway tiers |
| Card and tier titles | `#e6edf7` |
| Core-table account card matched by the toolbar search | `#4ADE80` at width 3.5 |
| Empty tier title and rule | `#4b5b72` |
| Rule between tiers | `#46566f` |
| Region card | fill `#12221c`, border `#2f5545`, and a hover or lit fill of `#183126` |
| Region name pill | fill `#0f3b2e`, border `#34d399`, text `#a7f3d0` |
| Idle wiring | `#4b5b72` at 85% |
| Lit route, collapsed card on a path, lit region border | `#fb923c` |
| Row | fill `#1b2638`, border `#3a4a63`, text `#e2e8f0` |
| Row on a hover or click path | fill `#7c2d12`, border `#fb923c`, text `#ffedd5` |
| Placeholder | fill `#0a0f18`, dashed border `#3a4a63` |
| Open card border, expander line and bullet | `#8FA3C4`, and `#A08FFF` on the transit-gateway tiers |
| Open card and ingress card shadow | `rgba(0, 0, 0, 0.77)`, 33px down, 71px blur |
| Toggle, closed | `#231d42`, border `#8b7cf6`, double chevron `#c4b5fd` |
| Toggle, open | `#a78bfa`, double chevron `#0f1622` |
| Title strip under the pointer | `#30285e` |
| Toggle on a title strip under the pointer | Closed, fill `#8b7cf6` with a double chevron `#0f1622`. Open, fill `#ddd6fe` |
| Launch tab | Fill `#A08FFF`, which is the open border, hover `#BCB0FF`, pressed `#8570F2`. Label and arrow disc `#0f1622` |
| VPC and zone in the focused view | `#8b5cf6` and `#38bdf8`, with labels `#c4b5fd` and `#7dd3fc` |
| Rack shelf in the focused view | fill `#1c2738`, border `#4b5b72`, label `#e2e8f0` |
| Links in the focused view | `#4b5b72` |
