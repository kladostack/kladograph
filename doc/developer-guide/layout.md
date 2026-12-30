# Layout

The window is one column. A toolbar spans the top. Under it, one row runs to
the bottom of the window, holding the left menu and the canvas. The detail
window floats over the canvas's top-right corner. Nothing sits below that row.

The shell is the same for every provider. What is drawn on the canvas belongs
to the provider that is selected. That placement is in [layout/](layout/), and
AWS is [layout/aws.md](layout/aws.md). Shell colours are in
[colors.md](colors.md).

Chrome sizes are CSS pixels. The canvas width is whatever the row has left,
with `flex: 1`. It is not a percentage of the window. Diagram sizes on the
dynamic canvas are model pixels. Fit scales those pixels so every visible
object is on screen. A reserved strip or an uneven margin is that provider's
placement, on its page under [layout/](layout/).

## Empty map

While a view has nothing to draw, a cover fills the main window right of the
left menu's icons. The toolbar, the left menu, and the detail window stay in
reach. The product mark's tree is in the middle, with a title and a note under
it. A map that already has data keeps its board skeleton, because the cover
waits a little over a second before it appears on a load.

| State | When | Animated | Ends |
|---|---|---|---|
| Loading | The first answer has not arrived | Yes | After 45 seconds, in an error |
| Waiting | No collection has started yet | Yes | After 2 minutes, in a still message |
| Collecting | A collection runs and nothing is on the map | Yes, with a progress bar | With the first resources, or with the collection |
| Problem | The map cannot read its service or database, or the last collection failed | No | When the problem is gone |
| Empty | A collection finished and found nothing | No | When resources arrive |

A problem opens the Status window on its errors, once per problem. An error the
reader acknowledged does not open it. The ended states carry an **Open notices**
button. Under reduced motion the tree is still.

## Toolbar

The toolbar is the full width of the window and at least 44px tall. It is one
band of cells, each 16px from the rule that ends it.

From left to right, the cells hold:

1. The product mark and the product name.
2. The backbone search with Show all.
3. Two icon buttons, Collapse all and Fit to screen, then a short rule.
4. The light and dark switch, a moon in light mode and a sun in dark mode.
5. On the right, the collection control.
6. The status cell, which is the green status label and the **Notices**
   button.

Each icon names itself in a tooltip below it. The collection control, the
label, and the button are rounded rectangles, the same height.

The collection control is a switch, **Auto** or **Manual**, and a
**Collect now** button. The side in use is green and cannot be clicked. The
other side is red and switches to it, or is faded when it is not available.
**Auto** collects on the install's interval, and its
tooltip names the interval. **Manual** collects only on **Collect now**, which
is enabled only on the manual side. An install with no interval is manual, and
**Auto** is disabled. While a request waits for the collector, the button
reads "Requested…". **Collect now** during a running collection asks first,
in a small confirm window. A viewer without settings access sees the control
disabled, and its tooltip says why.

The green status label shows while something is going on, and takes no space
otherwise. While the collector runs a cycle it reads "Collecting 3/12", the
accounts done of all of them. While the map loads its data it reads
"Syncing". Its glyph turns slowly, and stands still with reduced motion. Its
tooltip gives the reason.

The **Notices** button is a bell, the word "Notices", and three counts in
order. Errors in red, warnings in amber, and info in blue. Each count is the
number of notices nobody has acknowledged, and a level with nothing open is
faded. Apart from the label and the button, nothing in the toolbar reports
status.

A click on **Notices** opens the status window on the most severe level with
something open. Its header links to the troubleshooting guide and gives the time
of the last collection report. The window has one
tab per level with the same counts, and an **Acknowledge all** button. Each
notice is a title, one short note, the date and time it was reported in the
reader's local time, its detail when it has one, and an **Acknowledge**
button. A notice of something still running, the long collection, updates in
place and has no **Acknowledge** button. An acknowledged info is removed. An acknowledged error
or warning stays in the list, faded and marked, until its cause is resolved.
Acknowledgements are kept per browser.

While the collector waits for a sign-in, the **Notices** button pulses. The
browser tab's title starts with "Sign-in needed" and its icon turns orange.
The window opens by itself on Warnings, with a Sign in link and the code per
session.

On narrower screens the product name hides first, then the words "Notices"
and "Collect now". The glyphs, colours, counts, and tooltips still tell the
controls apart. The status label keeps its text. Right of them,
in the top-right corner of the screen, is the detail window's title bar. The
toolbar ends where that bar starts.

The search field is 300px, with a Ctrl K hint at its right end while it is
empty. On a Mac the hint is Cmd K. That shortcut focuses the field from
anywhere. It lists nothing until two characters are typed. Matches drop down
under the field as a 400px command menu. The menu has an "Accounts" heading
with the match count, one row per account with an initials badge, the name,
and the id, and a footer with the keys. The keys are Up and Down to navigate,
Enter to open, and Escape to close.

The typed characters are marked in each row, in the search green, which is the
colour that marks account cards. The row the keys point at is shaded and shows
an Enter hint, and the open account reads "open". The list is never taller than
the window below the toolbar. Up and Down, or the pointer, move through the
rows. Enter or a click opens that account's detailed view, closes the list, and
clears the field. Escape, or a click anywhere outside the list, closes it and
keeps the text.

On the overview, the text also marks the matching account cards. The
provider's layout page has the rule. Show all returns to the overview, and is
disabled while nothing is focused. In the account tree and IPAM, the toolbar
has no search cell. Their search sits in the explorer strip, described below.

The left menu's open pane starts with a 44px header bar, holding the pane title
and its own buttons.

## Left menu and detail window

The left menu starts closed. It is a 56px column of icons on the left edge of
the window, the same in both states, so no icon moves when a pane opens or
closes. Its column never widens.

The provider, layout, and filter icons are at the top. The Legend, shortcuts,
documentation, and settings sit at the bottom, and each opens a window. The Legend's
icon is there on the dynamic map only.

An icon's pane opens as a card over the canvas, flush against the column, with
its left border on the column's border. Its top is in line with the icon, moved
up if it would pass the bottom of the window. The clicked icon becomes the
card's tab. It takes the card's surface and border and runs into it without a
seam, and the card's top-left corner is square to meet it. The card is 288px
wide and only as tall as its fields, and a longer pane scrolls inside.

The card unfolds downwards from its top edge like the pages of a book, each row
turning down after the one above, and folds back up when it closes. The arrow
in its header, Escape, a click on its title bar, or a click anywhere except the
rest of the card closes it. That includes the canvas, the toolbar, the detail
window, the icon column, and any icon in it. The canvas is never resized by
the left menu.

The detail window shows the current selection. It has four places.

- **Docked.** This is the default. Its title bar fills the top-right corner
  of the screen, in line with the toolbar. Rolled up, the bar is 66px tall,
  which is 1.5 times the toolbar, and shows the name over the object's type.
  Rolled down, the bar is 44px, and the readout drops down from it over the
  canvas, flush with the right edge. So it never resizes the canvas or moves
  the map.
- **Moved.** The reader dragged the docked window elsewhere on the canvas. See
  [Moving the detail window](#moving-the-detail-window).
- **Pinned.** This is the account tree only. The window is docked and always
  open, from the top of the screen to the bottom, with the same glass and
  colours. It has no roll chevron, move icon, or expand button, and Escape passes
  through to the map. The tree ends at its left edge instead of running under
  it. Dragging its left edge still sets the width. The saved rolled choice is
  left as it was for the other views.
- **Expanded.** The expand button moves the window to the middle of the
  screen, at the settings window's size, over a dimmed backdrop. It keeps the
  same glass, opacity, and text colours as docked. The same button, Escape,
  or a click on the backdrop puts it back where it was.

The docked window is dark glass in both themes. It is translucent, 75% by
default and 40% to 100% in Settings, General, with a light blur behind it. Its
text is solid. The object's name and section headings are orange, field names
are green, and values are blue.

Its title bar is always on screen, reading "Resource Detail, Nothing selected" when
nothing is selected. A click on the title, or on the chevron, rolls the readout
down or up. A selection never rolls it down by itself. Behind the rolled-up
bar, the bar shows the new object's name, its edge lights orange with one
pulse, and the chevron carries a dot until the readout is rolled down. That dot
is the filter icon's signal. An open readout simply shows the new object.

Rolling up or down is only ever the reader's action. The choice is kept across
refreshes and restarts, and it starts rolled up until first rolled down.
Dropping the selection leaves an open readout open, showing "Click an object
on the map to read its details here." The window is 380px wide, dragged from
its left edge between 300px and 720px, and no taller than the canvas. The
readout scrolls.

Escape steps the window back one stage, from expanded to docked, and from
docked to rolled up, when it is the panel opened or used last. See
[Escape](#escape).

An object under the docked window is reached in two ways.

- Hold Alt. The window turns nearly invisible, and clicks pass through it to
  the map. A click selects as usual, and the window shows that object once Alt
  is let go. The hint at the bottom of the window says so.
- Roll the window up to its title bar, or move it away.

#### Moving the detail window

The move icon in the title bar, next to the expand button, is the only handle.

- **Drag.** The window follows the pointer anywhere on the canvas. It never
  leaves the canvas and never resizes it. A drag starts after 4px, so a shaky
  click moves nothing.
- **Return.** Once moved, the icon becomes a return arrow. A click on it puts the
  window back in the corner. A drag from it moves the window again.
- **Snap.** Let go within 3% of the canvas's width and height from the corner, and
  the window goes back there. Its border turns orange while that would happen.
- **Keyboard.** With the icon in focus, an arrow key moves the window 24px. Enter
  returns it.
- **Escape.** During a drag, it puts the window back where the drag began.

A moved window stays where it is on a new selection, on a view switch, and after it
was expanded. A reload docks it. A window low on the canvas moves up when it is
rolled down, so there is room for the readout, and goes back when it is rolled up. A
smaller browser window keeps it inside the canvas. The toolbar keeps the space of
the docked title bar, so nothing in it shifts.

A drag changes two CSS properties and nothing else, so the map is not drawn again.
The rules are in `detailWindow.ts` and `usePanelMove.ts`.

#### Icons and panes

From top to bottom, the left menu's icons are cloud provider, layout, and
filter, with the Legend, shortcuts, documentation, and settings at the bottom. A click
on an icon opens its pane. While a
pane is open, an icon click only closes it, and the next click opens the pane
picked. A pane also folds a quarter second after the pointer leaves the menu,
icons and card included, unless a list in the card is open.

| Icon | Pane |
|---|---|
| Cloud provider | One choice per provider. Unavailable providers are listed as Soon and cannot be chosen. |
| Layout | Dynamic map, the default, Account tree, and IPAM, each with a one-line description. The icon itself shows the current layout. |
| Filter | One folding group per custom filter category, folded by default. See the paragraph below the table. |

In the Filter pane, a group's header has a checkbox, its name, its tag count,
and a chevron. While some tags are ticked, the count reads "N of M". A click on
the header unfolds the group top to bottom. The header checkbox is ticked only
while that category filters the map. Then a click clears the category.
Unticked, a click unfolds the group. Inside are a checkbox and an account count
per tag. A line on top says how many accounts the filter leaves. Clear filters
and Edit filters sit under the groups, and Edit filters opens Settings,
Categories and tags. With no categories, a button does the same. The icon gets
an orange dot while a filter is on.

The documentation icon has no pane. It opens the documentation window, a modal
with the important pages in three groups, **Use the map**, **Install and
operate**, and **Reference**. Each group has a large title and a rule above the next
one. Each page is one row with its name and what it covers, and opens in a new
tab. A list taller than the window scrolls.

The settings icon has no pane. It opens the settings window.

The menu is in every view, because it is where the layout is chosen.

### Settings window

The settings icon opens a window over the current screen, and the address gets
`#settings/<section>`. The map stays loaded underneath at its size. Close at
the top right, Escape, a click on the backdrop, or the browser's back button
closes it. Moving between sections replaces the address, so back always closes
the window. A pasted `#settings/...` link opens it directly.

- On the left are the Settings title and the section list. Each entry has an
  icon before its name. A rule splits the groups of entries. The groups are
  General, then Filters, which holds Categories and tags, and Tag accounts,
  then IPAM, which holds IP pools, and About, always last. The open entry is
  filled.
- On the right is the section, which scrolls on its own.
- Below 720px wide, the window fills the screen, and the section list is a row
  on top.

| Section | Fragment | Content |
|---|---|---|
| General | `#settings/general` | Appearance, with the theme, Light or Dark, and the font, Atkinson, Inter, IBM Plex Sans, or System, for the map and the menus. Text sizes stay fixed. Also the detail window's opacity, 40% to 100% and 75% by default. Route colours have one row per colour the provider lets a reader change, each with its current colour. A click on it opens a colour table with a Custom picker, and Default goes back to the theme's own. IPAM colours cover the address map, a used range in IP mode, and the fill behind a share in use, picked the same way. All are saved in this browser. |
| Categories and tags | `#settings/categories` | New category, then one card per category, the default Environment category first with a Default badge. It cannot be renamed or deleted, but its tags can change. Each card has its name, which edits in place, a count line, delete, and its tags as coloured pills with their account count, then Add tag. A click on a tag opens its editor under the row, with name, colour, Add accounts or Edit accounts, Delete tag, and Done. |
| Tag accounts | `#settings/accounts/<category>/<tag>` | One tab per category, with its account count. Under the tabs are that category's tags as pills, and the picked one is ringed. Below are the picked tag with its counts, its accounts, and Add accounts. A cross removes an account, and a search shows once there are more than eight. Add accounts swaps the list for a picker, with a search, Filtered tier only on by default, No tag in this category yet, select all shown, and Add N accounts. Each row shows the account's other tags in that category. |
| About | `#settings/about` | The product mark, the name and version, what the service does, links to the releases, the disclaimer, and links to the license and the third-party notices. |

Every change saves at once, one category per request. The section's heading
shows Saving, Saved, or the error. When the access probe is refused, a line at
the top says settings are view only, and the controls are disabled. In the
Filter pane, each value shows as its tag.

Values in one category are combined with OR. Categories are combined with AND.
A category with nothing ticked does not narrow anything. The ticked values are
saved per browser, and the categories are shared by everyone. What the filter
hides is set by each provider's layout page.

| Surface | Views | Width | Drag range | Closed |
|---|---|---|---|---|
| Left menu | Every view | 56px column, and panes are 288px cards over the canvas | none | 56px icon column |
| Detail window | Dynamic map and account tree, not IPAM | 380px docked over the canvas, or moved to any place on it. Pinned full height beside the account tree. The settings window's size when expanded, with the same glass | 300px to 720px docked | its title bar, never in the account tree |

While a custom filter is on, a Reset filter tile sits at the canvas's
bottom-left corner. It is the same navy tile as the fit prompt, with a
struck-through funnel. A click clears every ticked value. When the fit prompt
is also offered, it sits to the right of Reset filter.

The bottom-left tiles share one row, 12px apart, in this order. The
Magnifier, Return to the global view, Reset filter, Isolate or Exit isolate,
then the fit prompt. The Magnifier is always there, first, so it never moves.
Turned on, its tile takes the selected colour. Every other tile shows only
while it applies. The ingress map has the Magnifier and its own fit button.

While the Magnifier is on, a round lens 300px across follows the pointer and
shows the map under it at 1.25 times the size. The normal cursor stays at its
centre, and hover, clicks, and the wheel work as they always do on the object
under it. The lens shows hover and selection colours as they change. It sits
under the hover card. Escape or a click on the tile turns it off.

## Canvas

The canvas is the middle of the row, from the bottom of the toolbar to the
bottom of the window, and from the right edge of the left menu to the right
edge of the window. The detail window floats over it.

Empty background is part of the canvas. On first load, refresh, Fit, and when
the window is resized, the dynamic view zooms so every visible object is on
screen. The detail window never moves the view. Pan and zoom stay free after
that, and a later pan or zoom does not fit again. Blank space around the
diagram is unused canvas.

The dynamic view moves with the mouse and the touchpad the way most canvas
tools do:

| Input | Action |
|---|---|
| Mouse wheel | Scroll up and down |
| Shift and the mouse wheel | Scroll left and right |
| Ctrl and the mouse wheel, or Cmd on a Mac | Zoom in and out at the pointer |
| Touchpad two-finger slide | Scroll in any direction |
| Touchpad pinch | Zoom in and out at the pointer |
| Drag the empty canvas | Pan |

The wheel scrolls an axis only while something on it is off screen. It stops
once the drawing's edge reaches the canvas edge, with a little room. A drag
stays free. A touchpad gesture is latched to one kind until its events pause.
So the tail of a pinch never scrolls, and a stray event inside a scroll never
zooms, however many fingers the system reads. Releasing Ctrl ends a zoom at
once.

While something is off screen, a thin scroll bar shows on that axis, along the
canvas's bottom or right edge, over the drawing, taking no space. Its thumb can
be dragged. The bars hide while the canvas is dragged by hand, and the pointer
is a grabbing hand meanwhile. The code is `canvasScroll.ts`, with the classes
`canvas-scroll` and `is-panning`.

A touch screen keeps its own pinch and drag. The ingress map takes the same
input, with its own fit button.

The dynamic view fills the rectangle with a Cytoscape surface at 100% of the
box. That is `components/TopologyGraph.tsx`, with the class `graph-container`.
The account tree and IPAM share one explorer, `components/ExplorerView.tsx`,
with the class `x-view`.

A strip runs across the top of the rectangle. It holds the Open to level
buttons, in the account tree only, and the account, VPC, and subnet counts,
with Clear search while a search is on. The explorer search sits in the strip,
right of the level buttons. It is a 420 by 38px field in the panel's colours.

In the account tree, the rectangle ends at the pinned detail window. Under the
strip, the account wheel takes a fixed column on the left. That is
`components/AccountWheel.tsx`, with the class `x-wheel`. It shows five accounts
at a time, and the centred one is the biggest. The tree surface, `x-host`,
fills the rest. It is a pannable, zoomable view of the centred account only, on
a dotted ground. The selected path shows as a breadcrumb at its top left, and
the zoom buttons sit at its bottom left.

The wheel turns one account per mouse notch, by touchpad scroll, by its up and
down arrow buttons, or by the up and down keys while it has focus. A click on a
side card turns to it. It stops at the first and the last account. Turning it
selects the centred account.

Fit frames the whole tree, however big, against the left edge, centred
vertically. The wheel scroll stops where the tree ends, and a zoom keeps the
tree on screen. A hand drag stays free. Opening a card whose children would
pass the right edge moves the view left until they show, as far as the opened
card stays on screen.

IPAM is its own view, with no detail window, so the toolbar and the strip run
to the right edge. It fills the rectangle with two panels side by side. The
pool list is on the left, and the address map and Find a free block are on the
right. Show in tree switches to the account tree, on that account.

Every word of the explorer search narrows the page, and an account with no
match leaves the screen. A word matches a name or id, an IP, or a CIDR. An IP
matches any range that holds it, and a CIDR matches any range that overlaps it.
`account:`, `vpc:`, `subnet:`, `tgw:`, `region:`, and `cidr:` limit a word to
one kind. Escape clears it. Ctrl K, or Cmd K, jumps to it.

Opening or closing a panel, dragging a panel, or resizing the window lays the
dynamic board out once, so it fills the canvas it has. A resize that does not
change the box does nothing.

Hover does not move or resize anything on the canvas. Size and position belong
to the layout, and hover changes colour only.

Whenever the drawing passes the canvas, the fit prompt appears 16px from the
canvas's bottom-left corner. That holds in either view, however it happened,
whether by opening cards, a manual zoom or pan, or a layout change. The prompt
is a 64px navy tile with the Fit icon only, and its tooltip reads "Fit to
Screen". It is checked once the view has been still for a moment, not during a
drag or a wheel zoom. A click on it, or Fit in the toolbar, fits the view, and
the prompt goes. In a provider's overview, a fit with a card open may also arrange
cards again, as the [AWS layout](layout/aws.md#fit-to-screen-with-a-card-open)
describes. The prompt stays while the drawing still passes the canvas, so other
clicks and Escape leave it. It sits inside the canvas and never spills out. Its
class is `fit-prompt`.

### Modals

A modal is a window in the middle of the screen over the scrim. It keeps the
keys until it closes with Escape, a click on the scrim, or its own button. The
detail window and the map manual expand into one. The settings window is one,
and so are the status window and the documentation window.

A provider may open its own modal. On AWS, a click on a detailed view ingress
object opens its IngressMapModal. A provider's modal has the settings window's
surface, `--panel`, so it is light in the light theme. While one that feeds
the detail window is open, the detail window floats over it with `is-raised`,
docked or expanded, and the modal starts below its rolled title bar.

### Map manual

In the dynamic map only, the map manual, titled **Legend**, opens from its icon in the
left menu, above the shortcuts icon. The icon is dark with an orange glyph in both
themes, so it stands out from the other icons. It turns solid orange while the
manual is open.

The manual opens beside the left menu, above the bottom-left tiles, and grows upwards
to the toolbar. A longer manual scrolls. It has the detail window's glass and readout
colours. It starts closed. The icon, the arrow in its title bar, or a click on the
title closes it, and the choice is kept. The expand button opens it in the middle of
the screen over the scrim, at the detail window's expanded size. The button docks it
again. Escape docks an expanded manual and closes a docked one, when it is the panel
opened or used last. Holding Alt makes it see-through, like the detail window. It
takes no canvas space.

A window that closes gives the focus back to its icon. The icon's tooltip shows on
hover and on focus with Tab, never on that returned focus.

It explains the map in sections, each with its own title:

- Routes, which are the protected path, the connection, Direct Connect, the
  physical wiring, and the backbones.
- Traffic, which is the egress and ingress dashes. Egress runs left to right,
  and ingress right to left.
- Objects, which is each icon and what it is.

Keys and gestures are not in the map manual. They are in the shortcuts window,
**Keyboard and mouse shortcuts**, a modal opened from the left menu or with the
? key. It lists the view on screen first, then what works everywhere, then the
other views. Each provider supplies the rows of its own views.

Line samples use the board's own colours, so they follow the theme. Each
provider supplies its own sections.

### Escape

Every panel, window, and modal that Escape can close or step back is on one
stack. Escape goes to the one opened or used last. A panel goes on top when it
opens, unrolls, or expands, and when the pointer goes down inside it. When the
top one has nothing left to step back, the next one takes the key. The map
comes last, and there Escape clears the selection. On the Dynamic map, an
isolated board takes Escape before the selection does and puts the whole board
back. The Magnifier, while on, takes Escape before both, and before the ingress
map closes.

A control that uses Escape itself acts first. The toolbar search closes its
list, a picker closes, and the left menu's card folds. While focus is in a text
field, the detail window and the map manual leave the key to the field. A modal
still closes.

## Providers

Object placement for each cloud is its own page.

- [AWS](layout/aws.md)
