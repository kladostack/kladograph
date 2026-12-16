# Lighting

Rule tables decide what lights when the pointer is over a card or an object on
the global view, or when one is clicked. The tables are tier flow, card lit,
route lit, ingress reveal, card colour, protected route, and relations. The
handlers read the tables, and never decide by tier or label themselves. A
change in what lights is a change of a value in a table.

The words used here, such as tier, upstream, downstream, siblings, and held
lit, are in the [glossary](glossary.md).

## Tier flow

Each tier has its upstreams, its downstreams, and its siblings. A walk steps
from one object to another only along a board link whose two tiers are listed
this way. An object of the ingress table joins the backbone objects of its
own account and region, and only those of the tier that revealed the table.

## Card lit rule

Each level and tier has three switches:

| Switch | On | Off |
|---|---|---|
| hover | A hover at this level lights by its route rule. | A hover lights nothing. |
| click | A click lights by its route rule and holds it. | A click lights nothing. It still colours the card. |
| clickOutside | A click on empty canvas clears the held lit. | The held lit stays until Escape or another click. |

The levels are the account card, the region card, and the object. The
account level has a switch set for a collapsed card and one for an open
card. The common combinations are named on, off, hover only, and click only.

## Route lit rule

For each level, tier, and event, the rule says what a lit card or object
lights. The start is the object itself, or every object in the card.

| Key | Meaning |
|---|---|
| self | The start objects are lit. |
| toUpstreams | Walk upstream from the start, as far as the flow goes. |
| toDownstreams | Walk downstream from the start, as far as the flow goes. |
| direct | Upstream and downstream stop one step from the start. |
| throughPath | Every object reached walks both ways too, which lights the whole path. |
| thenUpstreams | Objects reached downstream then walk upstream. |
| toSiblings | The start objects' relation routes light. |
| toIngressCards | Routes also end at each revealed ingress account card's edge. |
| fromCard | The route starts at the card itself, which is lit. The objects inside are not. Ingress cards only. |
| exclude | Reached objects of these tiers stay unlit. The start never does. |

A route between two objects is lit when both of its ends are lit.

## Ingress reveal rule

For each level, tier, and event, the rule says what a hover or a click does
to the ingress table:

| Value | Effect |
|---|---|
| master / shared | Show the account's table for the object's or card's regions, as revealed by that tier. |
| wholeAccount | Show every region of the account, on the tier that already reveals the table. |
| keep | Leave the table as it is. |
| clear | A hover gives back its reveal. A click hides the table. |

Opening a core card hands the table to that card, and that is not a rule.
While a card is open and nothing is clicked, a pointer that leaves a region or
an object gives the table back to that card, as its full table, unlit. That
holds wherever the pointer goes, whether to the card's body, empty canvas, or
the ingress table. With no card open, a hover's reveal stays while the
pointer crosses to the ingress table, since that is the only way to reach it.

## Card colour rule

For each level and tier, the rule says whether the card takes its darker
colour under the pointer, and whether it keeps that colour after a click
until a click elsewhere. The levels are the account card and the region card.
Rows take the path colour from the lit rules.

## Protected route rule

For each level, tier, and event, the rule says whether a hover or a click
lights the protected routes of the start objects and their protection rings.
A protected route lights only from one of its own ends, never because both
ends are on a lit path.

One more switch is `hoverOverSelection`. A hover on a protector or a protected
object shows its protected routes and rings on top of a held click on another
object or card. The held lit stays as it was, and the hover's routes go when
the pointer leaves.

## Relation rule

Every tier has two switches. One lets a relation route that is not a
protected route also light while both of its ends are on the lit path. The
other is a master switch for the protection ring.

Each provider's tables are a page under [lighting/](lighting/). AWS is
[lighting/aws.md](lighting/aws.md).
