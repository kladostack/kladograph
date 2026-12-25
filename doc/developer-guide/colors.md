# Colours

The map uses two palettes. The app shell is the same for every provider. It
covers the toolbar, the page background, the left menu, and the detail window.
Everything painted on the topology belongs to the provider that is selected.
That list is [colors/](colors/). AWS is [colors/aws.md](colors/aws.md).

Shell values live in `frontend/src/index.css` as tokens on `:root`. A
provider's map colours live in that provider's palette, which the stylesheet
and the board layer read. For AWS, the palette is
`frontend/src/providers/aws/boardPalette.ts`.

There are two themes, light and dark, switched from the toolbar. The choice
is saved in the browser, and the first visit follows the system setting. The
first table lists both themes. The tables after it list the light values.

## Dark theme

Deep blue-slate rather than black, so panels and cards lift off the
ground without glare. The toolbar is paper in the light theme and navy in
the dark one, and orange stays the colour of what was picked, lifted for
a dark ground.

| Token | Light | Dark |
|---|---|---|
| Page and canvas background, `--bg` | `#f6f8fb` | `#0f1622` |
| Panel surface, `--panel` | `#ffffff` | `#151e2b` |
| Panel border, `--border` | `#d9e0e8` | `#26334a` |
| Row rule, `--rule` | `#edf1f5` | `#1c2738` |
| Body text, `--text` | `#1b2a3b` | `#e2e8f0` |
| Muted text, `--muted` | `#5b6b7e` | `#94a3b8` |
| Accent, `--accent` | `#c2410c` | `#f97316` |
| Toolbar background, `--tb-bg` | `#ffffff`, with the bottom edge `--tb-edge` in `#d9e0e8` | `#0d1b2c`, which is `--navy`, with no edge |
| Toolbar text `--tb-text` / muted `--tb-muted` | `#1b2a3b` / `#5b6b7e` | `#e8eef6` / `#8ba0b9` |
| Toolbar cell rule, `--tb-rule` | `#e3e8ef` | `#1e3048` |
| Toolbar control fill `--tb-fill` / border `--tb-line` | `#eef2f7` / `#d3dbe5` | `#15263b` / `#2a4060` |
| Toolbar control hover `--tb-hover` / border `--tb-hover-line` | `#e6ecf3` / `#b9c5d3` | `#1d3550` / `#3c5a7c` |
| Toolbar control press, `--tb-press` | `#dce4ed` | `#0f1e30` |
| Toolbar search field, `--tb-field` | `#f4f6fa` | the press colour |
| Product mark, `logo.svg`, a top to bottom gradient | `#15803d`, `#7d8a24`, `#a9561d` | the same |
| Navy, `--navy` and `--band-*`, for the active left-menu icon, the picked menu choice border, and the fit prompt hover | `#16314d` | `#0d1b2c` |
| Soft chip and badge fill, `--soft-fill` | `#e9eef4` | `#1e2a3c` |
| Picked menu choice, `--choice-on` | `#eef3f8` | `#1b2a40` |
| Explorer ground and its dots, `--x-bg`, `--x-dot` | `#f4f6fa` / `#d3dae4` | `#0d141f` / `#1f2a3b` |
| Explorer card and border, `--x-card`, `--x-card-border` | `#ffffff` / `#dfe5ee` | `#162131` / `#26334a` |
| Explorer card title and subtitle, `--x-title`, `--x-sub` | `#111827` / `#5b6b7e` | `#e6edf7` / `#94a3b8` |
| Explorer selected card fill and ring, `--x-card-selected`, `--x-sel-ring` | `#fff7ed` / `rgba(249, 115, 22, 0.22)` | `#2a1d12` / `rgba(251, 146, 60, 0.28)` |
| Explorer connector, lit connector, `--x-link`, `--x-link-lit` | `#c3ccd8` / `#f97316` | `#2f3d55` / `#fb923c` |
| Explorer overlay glass, `--x-glass` | `rgba(255, 255, 255, 0.82)` | `rgba(21, 30, 43, 0.82)` |
| IPAM free hatch and free cell, `--x-hatch`, `--x-cell-free` | `rgba(91, 107, 126, 0.18)` / `#eef2f6` | `rgba(148, 163, 184, 0.16)` / `#1a2433` |
| Loading skeleton bar / card, `--skel-bar`, `--skel-card` | `#e3e8ef` / `#eef2f7` | `#1c2738` / `#172131` |
| Tooltip and hover card, `--tip-bg`, `--tip-text` | navy `rgba(22, 49, 77, 0.96)` / `#f2f5f9` | light `#eef2f8` / `#0f172a`, with border `#cbd5e1` |
| Fit prompt tile and icon, `--prompt-bg`, `--prompt-icon` | `#16314d` / `#f2f5f9`, hover `#2a5079` | `#2a5079` / `#f2f5f9`, hover `#1d3550` |
| Fit prompt shadow, `--prompt-shadow` | `rgba(16, 39, 64, 0.3)` | `rgba(0, 0, 0, 0.45)` |
| Magnifier tile while on, and the lens ring, `--prompt-on-bg`, `--prompt-on-icon` | `#c2410c` / `#ffffff` | `#ea580c` / `#ffffff` |
| Destructive action and form error in the settings window, `--danger` | `#b42318` | `#f97066` |
| Settings window backdrop, `--scrim` | `rgba(15, 23, 42, 0.45)` | `rgba(0, 0, 0, 0.6)` |
| Settings window and a provider's modal surface, such as the ingress map, `--panel` | `#ffffff` | `#151e2b` |
| Canvas scroll bar thumb `--scroll-thumb`, and its hover `--scroll-thumb-hot` | `rgba(91, 107, 126, 0.45)` / `0.7` | `rgba(157, 178, 201, 0.4)` / `0.65` |

## Tag colours

A custom filter tag stores a palette key. Each key has a fill, a text and
dot colour, and a border, which are `--tag-<key>-bg`, `-text`, and `-line`.
Tags are set in Bricolage Grotesque, `--font-display`, which also sets the
settings window's headings.

| Key | Light fill / text / border | Dark fill / text / border |
|---|---|---|
| `slate` | `#e2e8f0` / `#334155` / `#cbd5e1` | `#273244` / `#cbd5e1` / `#3b4a61` |
| `red` | `#fee2e2` / `#991b1b` / `#fecaca` | `#3f1d1d` / `#fca5a5` / `#5c2626` |
| `orange` | `#ffedd5` / `#9a3412` / `#fed7aa` | `#3d2414` / `#fdba74` / `#5c3519` |
| `amber` | `#fef3c7` / `#92400e` / `#fde68a` | `#3a2e12` / `#fcd34d` / `#57441a` |
| `green` | `#dcfce7` / `#166534` / `#bbf7d0` | `#14301f` / `#86efac` / `#1e4a2f` |
| `teal` | `#ccfbf1` / `#115e59` / `#99f6e4` | `#0f302d` / `#5eead4` / `#164a45` |
| `blue` | `#dbeafe` / `#1e40af` / `#bfdbfe` | `#172a4a` / `#93c5fd` / `#213d6b` |
| `violet` | `#ede9fe` / `#5b21b6` / `#ddd6fe` | `#2a2050` / `#c4b5fd` / `#3d2f73` |
| `pink` | `#fce7f3` / `#9d174d` / `#fbcfe8` | `#3a1a2c` / `#f9a8d4` / `#572742` |

On the dark board a dark tooltip disappears into the map, so tooltips
and the hover card turn light there. A toolbar tooltip near the window's
right edge lines up with its button's right side.

The full set is the `:root[data-theme="dark"]` block in `index.css`.

## App shell

The shell has no hue of its own. Its one accent is the orange the board
uses for a selection, so orange marks focus and the picked object in the
chrome as well as on the map.

| Use | Colour |
|---|---|
| Page and canvas background | `#f6f8fb` |
| Panel and card surface | `#ffffff` |
| Panel border | `#d9e0e8` |
| Row rule inside a panel | `#edf1f5` |
| Body text | `#1b2a3b` |
| Muted text | `#5b6b7e` |
| Focus ring, panel edge hover | `#c2410c` |
| Toolbar background | `#ffffff`, a 1px bottom edge `#d9e0e8` |
| Toolbar cell rule | `#e3e8ef` |
| Toolbar text | `#1b2a3b` |
| Toolbar search icon and placeholder, the collection switch's other side | `#5b6b7e` |
| Toolbar search field | `#f4f6fa`, border `#d3dbe5`. Focused, `#eef2f7`, with border `--search-hit` and a `--search-mark-bg` ring |
| Explorer search field, in the explorer strip | `--x-bg`, border `--border`, text `--text`. Focused, `--panel`, with border `--search-hit` and a `--search-mark-bg` ring |
| Search green, `--search-hit`, for the focused field border and the typed characters in the results. It is also a searched account card's border | `#16a34a`, or `#4ade80` in dark |
| Typed characters' ground, `--search-mark-bg` | `rgba(22, 163, 74, 0.16)`, or `rgba(74, 222, 128, 0.18)` in dark |
| Search results list | `#ffffff`, border `#d9e0e8`. The keyed row is `--rule` |
| Notices button, collection switch, and Collect now | Toolbar tokens, fill `--tb-fill`, border `--tb-line`, text `--tb-text`. Hover `--tb-hover` and `--tb-hover-line`. The switch's ground is `--tb-field` |
| Collection switch, side in use | The green tag tokens, fill `--tag-green-bg`, text `--tag-green-text`, border `--tag-green-line` |
| Collection switch, side to switch to | The red tag tokens, fill `--tag-red-bg`, text `--tag-red-text`. Hover adds a `--tag-red-text` edge |
| Green status label | The green tag tokens, fill `--tag-green-bg`, text `--tag-green-text`, border `--tag-green-line` |
| Error count on the Notices button, its tab, and its notices in the status window | The red tag tokens, fill `--tag-red-bg`, text `--tag-red-text`, border `--tag-red-line`. The count badge is filled with the text colour, and its number takes the fill colour |
| Warning count, its tab, and its notices. The button's pulse while a sign-in waits | The amber tag tokens, fill `--tag-amber-bg`, text `--tag-amber-text`, border `--tag-amber-line` |
| Info count, its tab, and its notices | The blue tag tokens, fill `--tag-blue-bg`, text `--tag-blue-text`, border `--tag-blue-line` |
| A count with nothing open, a disabled control, and an acknowledged notice | The same colours, faded |
| Account state in the status window | `--tag-amber-text` |
| Sign in link in the status window | fill `--tag-red-text`, text `--tag-red-bg` |
| Browser tab icon while a sign-in waits | `#EA580C` disc, white mark |
| Toolbar control fill | `#eef2f7` |
| Toolbar control border | `#d3dbe5` |
| Toolbar control hover | `#e6ecf3`, border `#b9c5d3` |
| Toolbar icon | `#1b2a3b`. Hover `#eef2f7`, border `#d3dbe5` |
| Toolbar icon separator | `#e3e8ef` |
| Product mark | `#ea580c` |
| Left menu icon column | `#ffffff`, seam `#d9e0e8` |
| Detail window, docked, light theme | Glass `#0a1220` at the detail window opacity `--detail-alpha`, 75% by default, with an 8px blur behind. Name and headings `#fb923c`, field names `#4ade80`, values `#38bdf8`, secondary text `#94a3b8`, rules `#94a3b8` at 18%, edge `#94a3b8` at 34% |
| Detail window, docked, dark theme | Glass `#000000` at the same opacity. Name and headings `#fdba74`, field names `#86efac`, values `#7dd3fc`, secondary text `#8a94a6`, rules `#94a3b8` at 14%, edge `#94a3b8` at 26% |
| Detail window, expanded | the same glass and text colours as docked, over `--scrim` |
| Detail window, selection waiting behind the rolled-up bar | Edge and ring in the name colour, `#fb923c` in light and `#fdba74` in dark, with a soft glow of it. A dot of that colour on the chevron, ringed in the glass colour |
| Rail button hover | `#f6f8fb`, border `#d9e0e8` |
| Account badge | `#e9eef4`, text `#1b2a3b` |
| Left menu icon of the open pane | `#16314d`, icon `#f2f5f9` |
| Empty map | Background `--bg`, tree `--border`, moving signal, lit node, and progress bar `--accent`, note `--muted` |
| Key cap in the shortcuts window | `#f6f8fb`, border `#d9e0e8`, text `#1b2a3b` |
| Menu choice | `#ffffff`, border `#d9e0e8`. Chosen, `#eef3f8` with border `#16314d` |
| Menu choice marked Soon | text `#5b6b7e`, tag `#e9eef4` |
| Selection waiting dot | `#c2410c` |
| Rail tooltip | `#16314d` at 96% opacity, text `#f2f5f9`, sub-line `#9db2c9` |
| Hover card | `#16314d` at 96% opacity, text `#f2f5f9`, keys `#9db2c9` |
