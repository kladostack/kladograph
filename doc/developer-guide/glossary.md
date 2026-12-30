# Glossary

The names used for each part of the system. A term here means the same thing
in an issue, a change request, a doc page, and a code review. The right-hand
column is the name the code uses, where it differs.

Terms that only one cloud has are on that provider's page under
[glossary/](glossary/). AWS is [glossary/aws.md](glossary/aws.md).

## Frontend

### Screen

| Term | Meaning | Code |
|---|---|---|
| Shell | Everything around the drawing, which is the toolbar, left menu, detail window, map manual, and canvas frame. It is the same for every provider. | `App.tsx`, `index.css` |
| Toolbar | The band across the top of the window. It holds the product name, backbone search, icon buttons, the light and dark switch, the collection control, the status label, and the Notices button. It ends where the detail window's title bar starts. | `Toolbar.tsx` |
| Notice | One entry in the status window. Its level is error, warning, or info. An error stops the map from loading or staying current, a warning leaves part of it missing, and an info is a note. | `notices.ts`, `buildNotices` |
| Notices button | The bell button in the toolbar with three counts, the open errors, warnings, and info. It opens the status window on the most severe level with something open. | `.tb-notices-btn`, `firstOpenLevel`, `Toolbar.tsx` |
| Collection control | The **Auto** or **Manual** switch and **Collect now** in the toolbar. They write the collector's schedule and request under `/settings/collector/`. | `CollectControl.tsx`, `collectControl.ts` |
| Status window | The window with one tab per notice level. It links to the troubleshooting page. | `NoticesModal.tsx` |
| Status label | The green label left of the Notices button. "Collecting 3/12" while the collector runs a cycle, "Syncing" while the map loads its data. Collect is the collector reading accounts, sync is the map reading the database. | `.tb-sync`, `syncLabel`, `Toolbar.tsx` |
| Escape stack | The one list of panels, windows, and modals that Escape steps back. Escape goes to the one opened or used last, and the map comes last. | `escapeStack.ts`, `useEscapeLayer.ts` |
| Acknowledge | Marking a notice as seen, per browser. It lowers the field's count. An acknowledged info is removed, and an acknowledged error or warning stays listed until its cause is resolved. | `acknowledge`, `pruneAcks`, localStorage `kladograph-acknowledged` |
| Sign-in needed | The warning shown while the collector waits for an SSO sign-in started from the map. The Notices button pulses, the browser tab is marked, and the window shows the link and code. | `.tb-notices-btn.is-urgent`, `useTabAttention`, `pendingLogins` |
| Backbone search | The toolbar field that finds accounts. It lists nothing until two characters are typed, and a pick opens that account's detailed view. On the overview, the text marks the matching account cards with search marks. Its list is a command menu, with the typed characters marked in the search green and keys in the footer. Ctrl K or Cmd K focuses it. | `TgwSearch.tsx` on AWS |
| Empty map | What covers the main window while there is nothing to draw. It is a loading animation, or the reason the loading ended. | `EmptyMap.tsx`, `emptyMap.ts` |
| Shortcuts window | Titled **Keyboard and mouse shortcuts** on the screen. The modal that lists keys and gestures, the view on screen first. | `ShortcutsModal.tsx`, `shortcuts.ts` |
| Left menu | The left side panel, with the provider, layout, filter, shortcuts, documentation, and settings icons. | `SideMenu.tsx` |
| Detail window | Titled **Resource Detail** on the screen. Shows the current selection. Also called the detailed menu. Docked, it is a dark-glass console readout over the canvas's top-right corner, and its title bar is always shown. Hold Alt to see and click through it, roll it up, or drag it away by its move icon. Expanded, it is centred at the settings window's size, with the same glass. A selection behind the rolled-up bar lights its edge and dots its chevron. | `InfoPanel.tsx`, `usePanelMove.ts`, `detail-window`, `is-docked`, `is-moved`, `is-center` |
| Icon column | The 56px strip of icons on the left menu's window edge. A closed menu is only this column. | `menu-icons` |
| Pane | The card an icon of the left menu opens over the canvas. | |
| Seam | A panel's inner edge, against the canvas. Dragging it sets the panel width. | `usePanelDrag.ts` |
| Canvas | The middle rectangle between the two panels, from under the toolbar to the bottom of the window. The drawing lives here. | `graph-container` in the dynamic view, `x-view` in the explorer |
| Fit | Zooming so every visible object is on the canvas. It runs on load, refresh, Fit, and canvas resize. On the overview with a card open, it may also arrange the package again. | `fit()` |
| Filter pane | The left menu pane with one checkbox group per filter category. | `FilterPane` in `SideMenu.tsx` |
| Flyout | A left menu pane. It is a card over the canvas next to its icon, as tall as its fields, and its icon is drawn as the card's tab. | `menu-flyout`, `is-attached` |
| Filter group | One category in the Filter pane, with a folding header, a checkbox, and its tags. | `fgroup` |
| Reset filter tile | The canvas tile at the bottom left that clears the custom filter. It shows while one is on. | `canvas-prompts` |
| Modal | A window in the middle of the screen over the scrim that keeps the keys until it closes. Escape, the scrim, or its button closes it. The detail window and the map manual expand into one. The settings window and IngressMapModal are modals. | `is-center`, `detail-scrim` |
| IngressMapModal | The modal a click on an enabled detailed view ingress object opens. It draws the ingress map. | `IngressMapModal.tsx` |
| Ingress map | The map in IngressMapModal. Its VPC view shows the clicked object's resources and their direct relatives in rows that flow left to right. Under them sit the account view's container row, with one container open on the backbone, and that container's inside. | `ingressMap.ts` |
| VPC view | The ingress map's first tab. A click on another container of its row opens that one. The second tab is the account view. | `IngressMapModal.tsx` |
| Peer ring | An outline drawn in the ingress map instead of a lit fill. A collapsed container gets it at the far end of a lit peering. An ingress object of a hovered subnet's container gets it when the subnet has no interface with it. | `ingressMapLit.ts` |
| Belt | A row that turns like a reel. Choosing an object rotates the row to the right until it is in the middle, and objects passing one end come back at the other. It is named after what it holds, such as VPCBelt. | `vpcBelt.ts` |
| Scroll bar | A thin overlay bar on a canvas edge. It shows only while something on that axis is off screen, and hides during a hand drag. | `canvasScroll.ts`, `canvas-scroll` |
| Muted container | In the ingress map's container row, a container with nothing inside. It is shown faded and is not clickable. | `ingressMap.ts` |
| Documentation window | The modal the documentation icon opens. It lists the important documentation pages in groups, each with one line on what it covers. | `DocsModal.tsx`, `docLinks.ts` |
| Settings window | The window over the map at `#settings/<section>`, with the section list on its left. The settings icon opens it. | `SettingsDialog.tsx`, `sd-*` |
| Tag | A filter value as the map shows it, a coloured pill. | `Tag` in `FilterSettings.tsx`, `.tag` |
| Untagged | The derived tag of a category in use. It holds every account on the map with no tag in that category, and is never stored. | `UNTAGGED_ID`, `untaggedIds` in `filters.ts` |
| New-account reminder | The Info notice for accounts a category in use does not know yet and that have no tag there. It shows after a finished cycle. | `newUntagged`, `untagged:` notice id |
| Tag new accounts window | The modal the reminder opens. It is a table with a row per new account and a checkbox column per tag, grouped by category. | `TagAccountsModal.tsx` |
| Fit prompt | The Fit icon tile in the canvas's bottom-left corner. It shows whenever the drawing passes the canvas, after any zoom, pan, or layout. A click fits. | `fit-prompt` |
| Isolate | The overview state that keeps only the open core card's group on the board, laid out and fitted to the canvas. The Isolate tile enters it. The Exit isolate tile or Escape restores the whole board and the view from before. | `enterIsolate`, `exitIsolate`, `isolateCards` |
| Magnifier | The bottom-left tile and the round lens it turns on, in the Dynamic map and the ingress map. The lens shows the map under the pointer larger, with names redrawn sharp. It takes no pointer events, so hover and clicks reach the map under the cursor at its centre. | `magnifier.ts`, `MagnifierTile.tsx` |
| Object text | Object names and subnet ranges the board layer draws over Cytoscape instead of Cytoscape's own labels, one rule per kind of object. | `layerText.ts`, `objectText` |
| Board layer | The canvas under Cytoscape that draws the overview's cards, wiring, and lit routes. | `boardLayer.ts` |
| Board scene | The overview decoration as data. It is what the board layer draws, and what clicks and hover hit-test. | `BoardScene`, `boardScene.ts` |
| Board skeleton | The board's shape in canvas tones, shown while the map loads. | `BoardSkeleton.tsx` |
| Overview elements, detail elements | The overview elements are the overview's rows and their links, given to Cytoscape at load. The detail elements are everything else, added for one open account at a time. | `splitElements`, `focusSubset` |

### Views

| Term | Meaning | Code |
|---|---|---|
| Layout | Which of the three views is on screen, Dynamic map, Account tree, or IPAM. It is the left menu's Layout field. | `topology.ts` |
| Dynamic view | The Cytoscape map, and the default mode. It has an overview and an account view. | `TopologyGraph.tsx` |
| Explorer | The plain-DOM component behind the account tree and IPAM views. It has no icons. | `ExplorerView.tsx` |
| Account tree | The view of one account at a time, picked on the account wheel, down to its subnets. | `ExplorerView.tsx` with `space="tree"`, mode `static` |
| IPAM view | Its own view, with address pools, VPC ranges, and free space. It has no detail window and no map manual. | `IpamView.tsx`, mode `ipam` |
| Pinned detail window | The detail window in the account tree. It is always open and full height, with no roll, move, or expand, and the tree ends at its edge. | `InfoPanel` `pinned`, `is-pinned` |
| Overview | The dynamic view with no account open, drawn as the board. | chipset board |
| Account view | The dynamic view opened from the launch tab or the search. It shows one account from its gateways down to its subnets, on the detailed view grid. | `layoutAccountView` |
| Drill-down | Opening a backbone object from the overview, with the launch tab or the search. Inside the account view, the toggles open a transit gateway or a container. | |
| View profile | Everything one provider supplies to the shared frontend, which is the icons, picker, container hierarchy, layout, and element model. | `providers/<provider>/` |

### Overview board

| Term | Meaning | Code |
|---|---|---|
| Board | The whole overview drawing, which is the core table, the ingress table, and the wiring between them. | `BOARD_SEL`, `layoutChipset` |
| Board unit | The width of an account card holding one region with one object. Overview spacing is measured in it. | `boardUnit()` |
| Core table | The board right of the backbone, up to a fifth of a board unit from the canvas's right edge. It holds the tiers of backbone objects and the gateways in front of them. | the board |
| Ingress column | The detailed view's counterpart of the ingress table. It is one column of entry-point objects, one per kind, left of the VPC tier, with no names, in a regional and a global container. A click on one opens its IngressMapModal. | `detailIngress.ts`, `acct-ingress` |
| Focus VPC | In the detailed view, the VPC the ingress column's regional objects follow. That is the open VPC, else the selected one. | `focusVpcRef` |
| Ingress backbone | In the detailed view, the one vertical line between the ingress column and the VPC tier. Every ingress object has a stub to it, and the VPC connection line runs on to meet it. | `INGRESS_BACKBONE` |
| Ingress table | The two board units left of the backbone. It holds the entry-point services of one account, two objects per row. Its tier titles and dividers always show. | `INGRESS_TABLE_UNITS`, `leftReserveWidth()`, `left-reserve`, `lb-card` |
| Ddos-protection table | The column between the left margin and the ingress table, half an object wide, always reserved. It holds at most one protection object per ingress tier, with no card or region. | `SHIELD_W`, `leftReserveWidth()` |
| Reveal | Drawing one account's ingress table. A click keeps it, and a hover puts it back when the pointer leaves. | |
| Tier | One horizontal band of the same kind of object, from one account set. It is a title, then account cards. An empty tier is dropped. | |
| Tier title | The text heading a tier. | `cgw-title` |
| Tier rule | The dark line under a tier when another tier follows. | `CGW_RULE` |
| Account card | The box for one account inside a tier. It is titled with the account name, or the id. | `cgw-account` |
| Collapsed card | A core-table account card showing only its title strip and toggle. Its objects are not drawn. This is the default. | `core-collapsed` |
| Open card | A core-table account card showing its region cards and objects. | `core-card` with `data.open` |
| Title strip | The top band of an account card that holds its name. A click there opens or closes a core-table card. Under the pointer, it is tinted and the pointer is a hand. It is taller on an open core-table card. | `headY1`, `headY2` |
| Toggle | The round double-chevron button at the right end of a title strip. Down on light violet means collapsed. Up on solid violet means open. | `cgw-toggle` |
| Launch tab | The `Explore` handle attached outside an open card's right edge, starting where its title strip ends, on the backbone tiers only. It opens the account's detailed view, and is never on a collapsed card. | `cgw-launch` |
| Card line | The other cards of an open card's row. They stay in place, and the open card takes the line directly under them. | `CgwLine` |
| Package | The lowest two tiers of the core table, whose lines Fit to Screen fills again together while a card is open. | `PACKAGE_TIERS`, `packageFill.ts` |
| Fixed line | The card line of the open card while the package is filled again. It keeps its cards, and no card passes it. | `PackageFill.fixed` |
| Placeholder | The slot in a card line where the open card sat. It is a step darker than the canvas, with a dashed outline. | `cgw-slot` |
| Expander | A bullet in the middle of an open card's placeholder, and a straight line from it to the open card's edge, in the open card's border colour. | `cgw-expander`, `cgw-expander-dot` |
| Parked row | A row that is tucked into a collapsed card, or not revealed on the ingress table. It stays in the graph but waits off-canvas, transparent. | `PARKED`, `card-tucked`, `lr-off` |
| Ghost row | A row the board layer draws while cards open or close. The real row takes its place when the motion ends. | `Ghost` |
| Front layer | A second board-layer canvas that draws the cards opening or closing, sharp, while the rest of the canvas is blurred. | `.board-front`, `board-blur` |
| Primary open card | The one core card that is open, with the related cards it opened. Opening another card replaces them. It owns the ingress table, and hover works only on it while it is open. | `CoreCards.primary`, `coreCards.ts` |
| Region lit | A region card on a hover or click path, drawn with the path colour on its border. | `region-lit` |
| Region card | The box for one region inside an account card. | `cgw-region` |
| Region pill | The green label with a pin icon at the top of a region card. | `cgw-pill`, `cgw-pin` |
| Object row | One object on the board, a white rounded row holding its name. | `tray-card` |
| Upstream, downstream | Upstream is a tier above, further out. Downstream is a tier below, closer to the core. | |

### Lighting

| Term | Meaning | Code |
|---|---|---|
| Global view | The overview board, with every backbone object and no backbone focused. Its lighting rules carry the `GlobalView` prefix. | `GlobalView*` |
| Detail view | The account view. Its lighting rules carry the `DetailView` prefix. | `DetailView*` |
| Detailed view grid | The account view's 24 by 24 split of the canvas into backbone routes, core table, routing tables, and container table. The upper parts are caps. Tiers stack from the top, and the container table takes the rows they leave empty. | `DetailViewGridRule` |
| Container table | The part of the detailed view that holds the open backbone object's containers and the objects inside them. Detailed view only. | `vpcs` in `DetailViewGridRule` |
| Placeholder, detailed view | An open container's own place in its row. Its icon stays there on a lit plate, while its contents are shown in a box under the row. | `vpc-slot` |
| Tracker | The line from under a placeholder's toggle to its open box's top edge. | `cgw-expander` |
| Three lines | In the detailed view, the connection backbone is three parallel lines, egress on the right, route lit in the middle, and ingress on the left. Every connection line is one line. Lit traffic keeps its kind's place beside it, with egress above or right and ingress below or left. | `ACCOUNT_LINES`, `LINE_ROW`, `LINE_SIDE` |
| Route table connection line | In the detailed view, the one horizontal wire under the route tables. Each table has one stub to it, and it crosses every backbone line. | `planAccountBoard` `leadPair` |
| Container connection line | In the detailed view, the one line between the routing tier and the container row. Every container has one lead. Lit traffic runs beside it, on its kind's side. On AWS, it is the VPC connection line. | `vy` |
| Subnet connection line | In the detailed view, the one line above the leaf row of an open container, where the connection backbone ends. Each leaf has one lead. | `tails` |
| Route lit | In the detailed view, a direct relation between two objects. It is lit solid in the lit-route orange over the middle wires while it is on the hovered or clicked object's path. | `acct-route`, `routeFocus` |
| Internet connection line | In the detailed view, the one line under the zones of an open container, the same length as its subnet connection lines. Internet traffic runs on it, between public leaves, the internet-facing gateways in the container, and the internet gateway hung under it. | `inetY` |
| Under bus | In the detailed view, a line under a row inside a zone that joins private leaves to the gateway hung under that zone. | `AZ_UNDER_GAP` |
| Lead, detailed view | The wire from the container tier's connection line down onto a container's top edge. | `drops` |
| Traffic | In the detailed view, the lit, moving dashed path between a routing object and a container or leaf. It is drawn along the egress or ingress wires, on a click only. | `acct-flow` |
| Group | In the detailed view, one account's objects in one tier. | `groupKeyOf` |
| Account rectangle, region rectangle | Dashed outlines shown while an object of a group is hovered or clicked. One goes around the group, and one around each of its regions, each with its name on the top edge. | `acct-group` |
| Upstream | Towards where traffic enters. From a tier, these are the tiers listed as its upstreams. On the core table, they are the gateways above a backbone object. The ingress table is upstream of the backbone objects of its account. | `upstreams` |
| Downstream | The opposite direction, towards the shared backbone copies. | `downstreams` |
| Siblings | Objects joined by a direct relation, such as peering, protection, or integration. They light through relation routes, one hop. | `siblings` |
| Tier flow | The table that says, per tier, which tiers are its upstreams, downstreams, and siblings. Every walk steps only along it. | `GlobalViewTierFlow` |
| Card lit rule | Per level and tier, whether a hover lights, whether a click lights, and whether a click outside clears a held click. The levels are the account card, the region card, and the object. | `GlobalViewCardLitRule` |
| Route lit rule | Per level, tier, and event, which directions a lit card or object lights, and which tiers stay unlit. The events are hover and click. | `GlobalViewRouteLitRule` |
| Ingress reveal rule | Per level, tier, and event, whether a hover or a click shows the ingress table, for which tier and regions, keeps it, or clears it. | `GlobalViewRevealRule` |
| Card colour rule | Per level and tier, whether an account or region card darkens on hover, and keeps that colour after a click. | `GlobalViewCardColorRule` |
| Protected route rule | Per level, tier, and event, whether a hover or a click lights the start objects' protected routes and protection rings, and whether a hover shows them over a held click. | `GlobalViewProtectedRouteRule` |
| Region route | The route an ingress region card lights as a whole. It runs out of the card along its top-right object's lead, to the backbone objects of the revealing tier. | `ingressRegionRouteId` |
| Map manual | Titled **Legend** on the screen. The window that explains routes, traffic, and objects, on the dynamic map only. Its icon in the left menu opens and closes it beside the menu, and it expands like the detail window. | `MapManual`, `mapManual.ts` |
| Held lit | What a click lit. It stays after the pointer leaves, until Escape, another click, or a click outside when the card lit rule says so. | `heldLitRef` |

### Wiring

| Term | Meaning | Code |
|---|---|---|
| Wiring | The grey lines that connect objects on the board. They are layout output, not graph data. | `chip-deco`, `chip-trace` |
| Connection backbone | The long vertical wire on the boundary between the ingress table and the core table. Every row line meets it. Always say "connection backbone", never "backbone" alone, which means a backbone object. | `BOARD_SPINE` |
| Relation route | An orange lit line between two objects with a direct relation, drawn on the wires like a path route. It runs object to object, one to one or one to many. | `chip-relation`, `paintRelations` |
| Protected route | A lit relation route between a web ACL or Shield and an object it protects. Its orange runs through a glowing green sheath that shows on both sides. | `chip-protect`, `sheath` |
| Protection ring | A green ring outside a row. It shows on a protector and the objects it directly protects, while one of them is hovered or selected. It does not change the row's fill or border. | `protect-on`, `markProtection` |
| Row line | The horizontal wire under one row of account cards, from the connection backbone to the right edge of that row. | |
| Gap vertical | The vertical wire in the gap between two account cards on one row. | |
| Lead | The short wire from an object to the line it joins. | stub, `CHIP_STUB` |
| Port | The point where an object's lead leaves the object. On the overview, it is the middle of the object's left edge. A collapsed card has one port, the middle of its left edge, and every board link of its objects ends there. | `wireAnchor` |
| Via pad | The dot where a lead lands on a line, or where two lines cross. | `chip-via` |
| Board link | A link between two objects that the wiring carries. It is derived in the element model, and never drawn as a straight line. | `board-link`, `chip-link` |
| Lit route | A board link drawn in colour over the wiring, because both ends are on the path. | `chip-route`, `chip-route-on` |
| Path | The set of objects and lit routes that a hover or click highlights. It is found by walking board links. | walk, `overviewWalk.ts` |

### Explorer

| Term | Meaning | Code |
|---|---|---|
| Card | One object in the explorer tree, with a kind monogram, a title, a monospace subtitle, and badges. | `x-card` |
| Account wheel | The vertical carousel of accounts left of the tree. It shows five at a time, the centred one bigger, and picks the account the tree shows. | `AccountWheel.tsx`, `x-wheel` |
| Toggle, explorer | The button on a card's right edge. Closed, it is a pill with "+" and the child count. Open, it is a ring with a bar. | `x-toggle`, `x-plus` |
| Column | One depth of the tree. The columns are regions, then transit gateways and VPCs, then subnets. | `COL_W`, `layoutExplorer(..., baseDepth)` |
| Connector | The curved line from a parent card to a child card. | `x-link` |
| Open to | Buttons that open every card to one depth. | `x-levels` |
| Explorer search | The search of the account tree and IPAM, in the explorer strip. It removes accounts with no match. | `ExplorerSearch.tsx`, `filterExplorer` |
| Pool | A root address range the IPAM view sorts VPC ranges into. It is set in Settings, and RFC 1918 by default. | `_IpamPool`, `/ipam/pools` |
| IPAM modes | Account shows pools by account, with the address map. IP shows one pool's ranges in address order, with no map. Suggestion picks and reserves a block for a new account, VPC, VPC extension, or subnet. | `IpamView.tsx`, `components/ipam/*` |
| Suggestion | The block Suggestion mode proposes. It follows the same kind's existing blocks, else the first free one. | `providers/aws/ipamSuggest.ts` |
| Reservation | An address block held for a planned account, VPC, VPC extension, or subnet. It is stored until a collected range overlaps it, and then the writer deletes it. A subnet reservation inside its own VPC range is not an overlap, but a subnet over it is. | `_IpamReservation`, `/ipam/reservations`, `clear_conflicts` |
| Show in tree, Back to IPAM | The "tree ↗" link on an IPAM VPC or subnet row opens the account tree at that card. The tree then shows a Back to IPAM tile at the bottom left, which returns to IPAM exactly as it was. | `ExplorerView.tsx` `showInTree`, `backToIpam` |
| VPC range | One CIDR block of one VPC. | `IpamVpcRange` |
| Free block | An aligned CIDR block nothing uses. Inside a VPC range it holds no subnet, and inside a pool it holds no VPC. | `freeBlocks` |
| Overlap | Two different VPCs whose ranges share addresses. | `findConflicts` |
| Address map | The grid of up to 256 cells that shows how a range is used. | `ipam-grid` |

### Graph on screen

| Term | Meaning | Code |
|---|---|---|
| Backbone object | The provider's core network object. The search, the overview tiers, and the drill-down are built around it. | |
| Container | An object drawn as a box that holds other objects. | compound node |
| Leaf | An object with no children, drawn inside a container. | |
| Orphan | An object that belongs inside a container and has none. It is never drawn. | |
| Reveal edge | A routing or peering link, hidden until a related object is selected, then drawn as moving dashes. | `reveal` |
| Selection | The one object a single click picked. It fills the detail window. | `Selection` |
| Hover | The pointer over an object. It changes colour only, never size or position. | `hovered` |
| Faded, dimmed | Two strengths for objects outside the selection. Faded is 12%, and dimmed is half. Neither is used in the detailed view. | `faded`, `dimmed`, `chip-dim` |
| Card highlight | The darker fill on an account or region card under the pointer, or after a click. | `card-hot` |

## Backend

| Term | Meaning | Code |
|---|---|---|
| Provider | One cloud. It is stamped on every node and edge as `provider`. | `provider` property |
| Collector | The process that reads a provider and writes the graph. | `backend/collector/` |
| Scan | One full read of one account, then one write. | `collect()`, `graph_writer.write` |
| Cycle | One pass over every account in the list, owners first. | `collector/<provider>/modes.py` |
| Long run | A cycle that fills the whole map, which is the first one into an empty graph or `--feed-local --reset`. It shows the `long-collection` info while it runs. | `cycle.longRun`, `mark_running` |
| Deploy mode | Where account sessions come from. `local` uses the profiles in the cloud config file. `server` lets the process identity assume a role per account. | `DEPLOY_MODE`, `--local`, `--server` |
| Dump and feed | Source-run flags that write filtered items to files and build the map from them, to review what is stored. An install only scans. | `--dump`, `--feed-local` |
| Account list | The accounts a cycle collects. | `ACCOUNTS_FILE`, `collector/accounts.py` |
| Collector status | What the last cycle could not do, which is the accounts it could not open, and the shared resources whose owner it could not collect. | `_CollectorStatus`, `/collector/status` |
| Alert | A critical problem, or one note, in the collector status. It is a kind and a level, and the map owns its wording. The collector, the status read, the API, and the browser each add the kinds they can see. | `alerts`, `ALERT_TEXT` |
| Missing owner | A shared resource whose owner account could not be collected, so the shared accounts lack the owner's detail. | `missingOwners` |
| Sign-in from the map | In local mode, the SSO device sign-in a cycle starts for an expired SSO session, shown in the map, and saved in the collector's own SSO cache. | `sso_login.py`, `sso_cache.py`, `pendingLogins` |
| Run id | The id of one scan. It is stamped on every element the scan writes. | `_lastRun` |
| Account session | A provider session plus the account it reads. | `AccountSession` |
| Topology | The normalized set of nodes and edges one scan builds. It dedupes as it goes. | `Topology`, `common/topology.py` |
| Node, edge | A graph element. A node has one label and one id property. An edge has one relationship type. | `Node`, `Edge` |
| Label | A node's type. It keeps the resource's own name, with no provider prefix. | |
| Id key | The one property that identifies a node of a label. | `NODE_ID_KEYS` |
| Relationship type | An edge's type. It is referenced only through a constant. | `REL_*` |
| Schema module | A provider's labels, id keys, and relationship constants. The registry merges them. | `collector/<provider>/schema.py`, `common/schema.py` |
| Account-scoped id | `<account>::<provider id>`, for a resource the cloud shows to more than one account under one id. | |
| Copy | One account's node for a shared resource. | |
| Shared container | A node that is one node for every account. It is never pruned per account. | |
| Owning account | The account whose scan may delete an element. | `_owningAccount` |
| Preview node | A light node an owner scan writes for another account. That account's scan fills it in. It never carries a name the owner scan does not know. | |
| Owner-first | Scanning the owner of a shared resource before the accounts it is shared into. A cycle does it by itself. | `AccountRun` |
| Writer | Upserts a topology, then prunes. There is one writer for every provider. | `graph_writer.py` |
| Upsert | `MERGE` on label and id key, then set properties. It is safe to repeat. | |
| Prune | Deleting the scanning account's elements whose run id is not this run, except in scan sections a denied call could not read. | |
| Scan section | One part of a scan, such as the NAT gateways of one region. A denied call keeps the old rows of the sections it feeds. | `_sections`, `Topology.section` |
| Missing permission | An action the collector's role lacks in an account that was otherwise collected. | `missingActions` |
| Internal property | A property starting with `_`. The API strips it. | `_owningAccount`, `_lastRun`, `_sections` |
| Meta node | The hidden node holding `updatedAt` for the live stream. | `_Meta` |
| Bootstrap | Creating one uniqueness constraint per id key at collector start. | `bootstrap_schema()` |
| Dump | Writing raw describe items to local sample files, without the database. | `--dump` |
| Samples | The local JSON files a dump writes, one per item. | `SAMPLES_DIR`, default `.local/aws-resource-samples/` |
| Feed local | Rebuilding the graph from samples, with no provider calls. `--update` upserts, and `--reset` also prunes. | `--feed-local` |
| Graph JSON | The `{nodes, edges}` shape the API serves. | `types.ts` |
| Live stream | The SSE endpoint that fires `update` after a write. | `/stream` |
| Filter category | A user-defined way to group accounts, such as "Environment". It holds filter values, and is stored in the database, per provider. | `_FilterCategory`, `/filters` |
| Default category | The Environment filter category every provider has. It is created once with development, staging, and production, and cannot be renamed or deleted. | `isDefault`, `ensure_default` |
| Filter value | One named account set inside a filter category, such as "prod". The map calls it a tag. It has an optional colour. | `values[]` |
| Baseline | The accounts a filter category already knows. It is written when the category first gets a tagged account, and when new accounts are acknowledged or tagged. | `knownAccountIds` |
| Custom filter | The filter categories and values as a whole. They are defined in the map, not in a file. | `common/account_filters.py` |

## Providers

- [AWS](glossary/aws.md)
