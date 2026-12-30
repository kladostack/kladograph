# Frontend

The frontend is a Vite and React app in `frontend/`. It loads the graph from
the API and draws it. It does not talk to Memgraph or a cloud.

The left menu chooses one cloud provider and one view. Every view reads the
same `Graph` and the same selection. A provider is selectable only when
`frontend/src/providers/index.ts` marks it available.

| Mode | What you get | Code |
|---|---|---|
| Dynamic map, the default | A Cytoscape map. With nothing focused, the backbone objects are a chipset board. With one backbone object focused, its attached networks show. | `components/TopologyGraph.tsx` for the canvas, `style.ts`, and that provider's layout and element model |
| Account tree | An account wheel, and the centred account's tree down to subnets. | `components/ExplorerView.tsx`, `AccountWheel.tsx`, `ExplorerTree.tsx`, and that provider's explorer model |
| IPAM | Address pools, VPC ranges, and free space. | `components/ExplorerView.tsx`, `IpamView.tsx`, and that provider's IPAM model |

## How the screen is wired

`src/App.tsx` holds the graph, the current selection, the focused backbone
object, the provider, the mode, whether the left menu is open, and whether
the detail window is open. A selection opens the detail window, and dropping
it closes the window. The window floats over the canvas, so it never changes
the canvas size or the board layout.

`src/api.ts` fetches `GET /api/graph` and listens to `/api/stream`. An
`update` event reloads the graph.

The toolbar search finds accounts. The detail window, `InfoPanel`, shows the
current selection. Both views pass the graph node into that panel, which reads
the node's `properties`. The explorer keeps that node on `ExplorerNode.node`.
In the detail window, list sections and the generic property table come
first. Tags are the last block, for a node and for a link. A `Name` tag is
omitted when `properties.name` is a non-empty string.

A single click selects an object and fills the detail window. On the default
AWS board, a single click never resizes a row. The row's address, state, and
ASN are in the hover card and the detail window.

## Files

| File | Owns |
|---|---|
| `src/types.ts` | The JSON types. They match [the API](../reference/api.md). |
| `src/api.ts` | Fetch and the live stream. |
| `src/providers/index.ts` | The provider list. `available: false` lists a cloud as Soon in the left menu. |
| `src/topology.ts` | The three views, with the name and key of each. |
| `src/emptyMap.ts` | Decides what the main window shows while there is nothing to draw, and how long a loading animation may run. |
| `src/components/EmptyMap.tsx` | Draws that state, animated or ended. |
| `src/shortcuts.ts`, `src/components/ShortcutsModal.tsx` | What a key does, the rows every provider shares, and the shortcuts window. The rows of the AWS views are in `src/providers/aws/shortcuts.ts`. |
| `src/style.ts` | The Cytoscape stylesheet, including the chip size. |
| `src/components/TopologyGraph.tsx` | Canvas, selection, hover, and visibility. It calls the active provider's layout. |
| `src/components/ExplorerView.tsx` | Account tree and IPAM, with the level buttons, counts, search state, and the wheel's centre. |
| `src/components/AccountWheel.tsx` | The account tree's account wheel. |
| `src/components/ExplorerTree.tsx` | The explorer tree surface, with pan, zoom, and cards. |
| `src/components/IpamView.tsx` | IPAM, with the pool list, the address map, and finding a free block. |
| `src/components/PoolSettings.tsx` | The IP pools section of Settings. |
| `src/ipam/cidr.ts` | IPv4 CIDR arithmetic shared by every provider. |
| `src/components/Toolbar.tsx` | The search slot, Show all, the collapse all and fit icons, the light and dark switch, the collection control, the status label, and the **Notices** button. |
| `src/components/SideMenu.tsx` | The left menu, with provider, layout, filter, and the shortcuts, documentation, and settings icons. |
| `src/docLinks.ts` | Every link from the app to the project's pages. A unit test checks that each page exists. |
| `src/components/DocsModal.tsx`, `src/components/DocLinkList.tsx` | The documentation window, and the link list it shares with About. |
| `src/router.ts` | The `#settings/...` fragment. It opens, moves inside, and closes the settings window. |
| `src/components/SettingsDialog.tsx` | The settings window, with the section list, General, About, the access probe, and focus handling. |
| `src/components/FilterSettings.tsx` | Custom filters, with Categories and tags, Tag accounts, and the `Tag` pill. |
| `src/filters.ts` | Ticked filter values, kept per browser, and the accounts they allow. The derived Untagged tag and the new-account baseline. |
| `src/components/TagAccountsModal.tsx` | The window that tags the accounts of the new-account reminder. |
| `src/components/InfoPanel.tsx` | The detail window for the selection. |
| `src/components/magnifier.ts`, `src/components/MagnifierTile.tsx` | The Magnifier. It holds its tile and the lens, a picture with no pointer events, so the map keeps its hover and clicks. The lens repaints the board layer's scene and object text at its own zoom and scales Cytoscape's canvases between them. |
| `src/components/SecurityGroupsWindow.tsx`, `src/components/SecurityChain.tsx` | The security groups window, and the group between its ingress and egress. |
| `src/components/NetworkAclWindow.tsx` | The network ACL window. |
| `src/providers/aws/layerText.ts` | Which object names the board layer draws, and where. It covers overview rows, account view name plates, and subnet ranges. |
| `src/components/escapeStack.ts`, `src/components/useEscapeLayer.ts` | The Escape stack. Every panel, window, and modal that Escape steps back registers here, and Escape goes to the one opened or used last. |
| `src/index.css` | App chrome and the explorer `x-*` and `ipam-*` classes. |

Provider files live under `src/providers/<provider>/`. They hold the icons,
the element model, the explorer and IPAM models, the layout, and the backbone
picker.

On the dynamic overview, only the objects, which are the rows, are Cytoscape
nodes. The cards, region boxes, titles, toggles, placeholders, wiring, and lit
routes are a scene the layout writes, drawn on a canvas under Cytoscape. A
Cytoscape render visits every element in the graph, hidden ones included. So
opening or closing a card does not ask Cytoscape for a frame. The layer draws
the moving rows itself until the motion ends, and then the real rows are
placed in one render.

The page loads lazily. Cytoscape gets only the overview's rows and the links
between them. When a transit gateway is opened, its VPCs, their zones,
subnets, internet and NAT gateways, their regions, and its route tables are
added. They are removed again when the overview comes back. Until the first
board is laid out, the canvas shows the board's shape in the canvas tones, and
the board fades in once. The live stream's first event, sent when it
connects, does not reload the graph. A later event reloads it only when the
version changed.

## AWS

AWS is the only provider you can select. The colours for this view are in
[colors/aws.md](colors/aws.md). Where each object sits is in
[layout/aws.md](layout/aws.md). The shell around that drawing is in
[layout.md](layout.md).

| Part | Code |
|---|---|
| Placement | `providers/aws/layout.ts` |
| Elements | `providers/aws/graphModel.ts` |
| Explorer tree | `providers/aws/explorerModel.ts` |
| Icons | `providers/aws/icons.ts` |
| Overview decoration and its hit tests | `providers/aws/boardScene.ts` |
| Drawing the decoration, the overview row names, and the open and close motion | `providers/aws/boardLayer.ts` |
| The Direct Connect objects, their links, and the ranges behind them | `providers/aws/directConnect.ts` |
| How many cards go on a line of the lowest two tiers on Fit to Screen with a card open | `providers/aws/packageFill.ts` |
| Where each wire starts and ends when those cards slide | `providers/aws/boardSlide.ts` |
| Placing the DX table in both views, its lit paths, and the pulse's timing | `providers/aws/dxTable.ts` |
| The arrows and the pulse that move along a lit path | `providers/aws/movingTraffic.ts` |
| Holding back pointer moves that only pass over the map | `components/pointerRest.ts` |
| Letting the drawing loop sleep while nothing changes | `providers/aws/idleRender.ts` |
| The security objects beside an open VPC, and which selection shows them | `providers/aws/securityObjects.ts`, `providers/aws/securityIcons.ts` |
| What the security windows show | `providers/aws/securityGroups.ts`, `providers/aws/networkAcl.ts` |
| Which core-table cards open together, and their colours | `providers/aws/coreCards.ts` |
| The account search | `components/TgwSearch.tsx` |

`toElements()` turns `{ nodes, edges }` into Cytoscape elements.

- `Account`, `AvailabilityZone`, and `TransitGatewayAttachment` are not drawn
  as their own nodes. The attachment chain
  `TransitGateway -HAS_ATTACHMENT-> attachment -ATTACHES-> Vpc` becomes a
  direct transit gateway to VPC link.
- Availability zones are drawn as boxes synthesized per VPC, from the
  subnet's `az` property, so a zone box only wraps that VPC's subnets.
- Nesting is Region, then VPC, then that synthesized zone, then subnet.
- An internet gateway or NAT gateway with no parent container is omitted. A
  parentless node lands in the top band, and the board layout falls back to a
  plain grid. `TopologyGraph` also hides parentless nodes that are not
  top-level.
- `VpnConnection` is not drawn. The customer gateway is the object. The link
  between it and the transit gateway or VPN gateway carries the connection.
- `DirectConnectVif` is not drawn either. `DirectConnect` nodes are not drawn one
  by one. `buildDirectConnect()` makes one object per account and location, and
  adds Customer Networks and the circuits of accounts that are not collected.

Board wiring, the grey traces, is built in the layout, not in
`providers/aws/graphModel.ts`. Those nodes are decoration, rebuilt on every
layout pass. The tier stack, the dark rule, and the explorer are described in
[layout/aws.md](layout/aws.md).

`buildExplorerTree()` makes every account a root, with its transit gateways
under their region, next to its VPCs and subnets.
