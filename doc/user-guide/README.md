# Using the map

The map shows the network of every collected account. It is read only, so
nothing you do in it changes AWS.

![A tour of the Dynamic map](images/overview-demo.webp)

*To pause or go back, [open it as a video](https://github.com/user-attachments/assets/c75f0900-45d6-4f91-86c3-d096a2ee4611).*

## Pages in this guide

| Page | What it covers |
|---|---|
| [Dynamic map](dynamic-map.md) | The overview of every account and Transit Gateway, and what each line means |
| [Account view](account-view.md) | One account from its gateways to its Subnets, its traffic, and the ingress map |
| [Network ACLs and Security Groups](security-rules.md) | The rules that filter a Subnet's traffic, and what uses each group |
| [Account tree](account-tree.md) | One account as a tree of regions, VPCs, and Subnets |
| [IPAM](ipam.md) | Used and free address ranges, overlaps, and suggestions |

## On this page

- [What is on the map](#what-is-on-the-map)
- [While the map is empty](#while-the-map-is-empty)
- [Three layout views](#three-layout-views)
- [The screen](#the-screen)
- [Search and filters](#search-and-filters)
- [Moving around](#moving-around)
- [Collect now](#collect-now)
- [Errors, warnings, and info](#errors-warnings-and-info)
- [Documentation](#documentation)
- [Settings](#settings)

## What is on the map

The collector reads these AWS resources in every listed account and region:

- Transit Gateways, their attachments, peerings, and Route Tables
- VPCs, their Subnets, and the Availability Zones they use
- VPC peerings
- Internet Gateways and NAT Gateways
- VPN Gateways, VPN Connections, and Customer Gateways
- Load Balancers
- API Gateways, with their stages, routes, and VPC links
- CloudFront distributions
- WAF web ACLs and what they protect
- AWS Shield protections
- Direct Connect circuits, their Gateways, and the networks behind them, as a
  [preview](dynamic-map.md#direct-connect)
- Network ACLs and Security Groups with their rules, only when
  [turned on](security-rules.md#turn-it-on)

More resources and clouds come in future releases.

## While the map is empty

Kladograph opens on the Dynamic map. When there is nothing to draw yet, such as
on a new install, the main window shows a loading animation. During the first
collection it also shows how many accounts are done. The map takes its place as
soon as the first resources arrive.

The animation stops when something is wrong. If the map cannot reach its service
or its database, the Status window opens by itself with the error. Close it to
see the same message in the main window. The map loads by itself once the
problem is fixed.

If no collection starts within two minutes, or a collection finds nothing, the
main window says so instead.

## Three layout views

Pick a view in the left menu under **Layout**. All three show the same data.

![The Layout menu](images/layout-menu.png)

| View | Shows | Page |
|---|---|---|
| Dynamic map | Every Transit Gateway and what connects to it, then one account down to its Subnets and traffic | [Dynamic map](dynamic-map.md) |
| Account tree | One account at a time, as a tree of regions, VPCs, and Subnets | [Account tree](account-tree.md) |
| IPAM | The address space, with used and free ranges, overlaps, and suggestions | [IPAM](ipam.md) |

## The screen

| Part | Where | What it does |
|---|---|---|
| Toolbar | Top | Account search, **Show all**, collapse, fit, and the light or dark theme. On the right, the **Auto** or **Manual** switch with **Collect now**, a green label while the map syncs or the collector collects, and the **Notices** button that opens the status window |
| Left menu | Left edge | Cloud provider, layout, and filters, with the Legend, shortcuts, documentation, and settings at the bottom |
| Canvas | Middle | The map |
| Resource Detail | Top right, or where you drag it | Everything about the selected object |
| Legend | Its icon in the left menu, in the Dynamic map | What every line, colour, and object means |

## Search and filters

- **Account search.** It is in the toolbar, and Ctrl K or Cmd K jumps to it.
  Type two characters, then pick an account to open it.
- **Filters.** They are in the left menu. First tag accounts in Settings, for
  example a category Environment with the tags prod and staging. Then tick
  tags to show only those accounts in the Shared Transit Gateways and
  `No Transit Gateway (VPCs Only)` tiers. Tags
  in one category combine with OR, and categories combine with AND. Your
  ticks are kept in your browser.
- **Untagged.** Once a category has a tag on at least one account, it also
  lists Untagged. It holds every account on the map with no tag in that
  category. An account leaves Untagged as soon as it gets a tag there.
  Untagged cannot be renamed or deleted, and no tag may use that name.
- **Several tags.** An account may hold more than one tag of one category.
  Wherever accounts are listed for tagging, the other tags they already have
  in that category show beside them.
- **New accounts.** When a finished collection brings accounts that a
  category in use has not seen before, and they have no tag there, the Info
  field shows New accounts without tags with their account ids. Click
  **Acknowledge** to leave them Untagged, or click **Tag accounts** to tag
  them in one window.
- **Tag accounts window.** It is a table with a row per account, showing its
  id and name, and a column per tag, grouped under its category. Check a box
  to put that tag on that account, and check more than one to give an
  account several tags of one category. Untagged is not a column, because
  an account with no tag is Untagged anyway. The mouse wheel scrolls the
  rows, and the scroll bar under the table scrolls the columns. In that
  window, click **Manage tags and categories** to add a category or a tag.
  Close Settings to come back with the new tags in place. Click **Done**
  when finished. The reminder then goes away for everyone.

## Moving around

The keyboard icon in the left menu, or the ? key, opens **Keyboard and mouse
shortcuts**. It lists what works in the view you are in first. The main ones
are in this table.

| Input | Action |
|---|---|
| Mouse wheel | Scroll up and down |
| Shift and the mouse wheel | Scroll left and right |
| Ctrl or Cmd and the mouse wheel, or a touchpad pinch | Zoom at the pointer |
| Drag the empty canvas | Pan |
| **Magnifier**, the first tile in the canvas's bottom-left corner | A round lens follows the pointer and shows the map larger. Hover and click work as usual on the object at its centre. Escape or the tile again turns it off |
| Fit, in the toolbar | Show everything. With a [card open](dynamic-map.md#open-a-card), it also arranges the lowest cards again to use the free width |
| Alt, held | See and click through the Resource Detail window and the Legend |
| Escape | Close the window or panel opened last, then the next one, then clear the selection |
| 1, 2, or 3 | Open the Dynamic map, the Account tree, or IPAM |
| ? | Open Keyboard and mouse shortcuts |

The number keys and ? do nothing while you type in a field or while a window is
open.

## Collect now

The collector reads your accounts once when it starts, then once per
interval, which the install sets. The switch on the right of the toolbar
chooses how it runs. The side in use is green, and the red side is the one you
can switch to.

- **Auto.** The collector runs on the interval. Hold the pointer on **Auto**
  to see it, such as "Collect every 3 h".
- **Manual.** The collector runs only when you click **Collect now**. An
  install with no interval is always manual, and **Auto** is disabled.

**Collect now** is enabled on the manual side only. After a click it reads
"Requested…" until the collector starts, within a few seconds. While a
collection runs, the green label reads "Collecting 3/12", the accounts done
out of all of them. **Collect now** during a collection asks first. If you
start over, the account in progress finishes, and the collection starts again
from the first account.

The switch and the button change the collector for everyone who uses the map.
They are disabled when you may not change settings, and their tooltip says
why.

## Errors, warnings, and info

The **Notices** button on the right of the toolbar reports everything the map
knows about its own state. It shows a bell and three counts, one per level.
Left of it, a green label shows while the map syncs its data, as "Syncing",
or while the collector runs a collection, as "Collecting". Hold the pointer
on it to see the details. Nothing else in the toolbar reports status.

| Level | Colour | What it counts |
|---|---|---|
| Errors | Red | Something is broken, so the map cannot load or stay current. Examples are the database being unavailable or the collector not reporting |
| Warnings | Amber | The map works, but part of it is missing. Examples are an account the collector could not open, or a sign-in it waits for |
| Info | Blue | A note. Examples are the wait for the first collection, a long collection that fills the whole map, or accounts this machine has no profile for |

Each count is the notices of that level nobody has acknowledged yet. A level
with nothing open is faded.

Click **Notices** to open the status window on the most severe level with
something open. Each notice has a
title, one short note, the date and time it was reported, and its details.
The time is in your browser's time zone. A notice from the collector shows
when the collection that found it ended. Any other notice shows when your
browser first saw it. Click **Acknowledge** on a notice, or
**Acknowledge all** for the whole tab, and the count goes down. An
acknowledged info is removed. An acknowledged error or warning stays in the
list, faded, until its cause is fixed. If the same problem comes back later,
it counts again. Acknowledgements are kept in your browser only.

The first collection into an empty map collects every account at once. That takes a few minutes, longer with
more accounts. **Info** then shows "Collecting every account" with how many
accounts are done out of all of them, such as "12 of 76 done so far". The
numbers update every few seconds in the same notice, and the map fills in
account by account. This notice cannot be acknowledged. It goes away by
itself when the collection ends. The green label shows the same numbers
during every collection.

If the collector is waiting for you to sign in to AWS, the **Notices** button
pulses and the browser tab's title and icon change. The window opens by
itself, with a **Sign in** link and a code. Open the link, check the code,
and approve. The collector continues on its own. See
[Sign-in from the map](../install/aws-access.md#sign-in-from-the-map).

Every notice, its usual causes, and the fix are in
[The status window](../operator-manual/troubleshooting.md#the-status-window).

## Documentation

The book above the gear opens a window with links to the important pages, such
as this guide and Troubleshooting. The status window links to Troubleshooting
too.

## Settings

The gear at the bottom of the left menu opens Settings.

| Section | What you set |
|---|---|
| General | Theme, font, the Resource Detail window's opacity, route colours, and IPAM colours. These are kept in your browser |
| Categories and tags | Filter categories and their tags. Everyone shares them |
| Tag accounts | Which accounts carry which tag. Untagged lists the accounts with no tag in the category |
| IP pools | The address pools the IPAM view uses. Everyone shares them |
| About | Nothing to set. It shows the version, with links to the releases, the license, and the disclaimer |

Whoever runs the map can restrict settings changes. The window then says the
settings are view only.
