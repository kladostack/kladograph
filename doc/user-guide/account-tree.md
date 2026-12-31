# Account tree

The Account tree shows one account at a time, as a tree of its regions, VPCs,
and Subnets. Use it to read one account's layout quickly, or to find a VPC or
Subnet by name, id, or address.

![A tour of the Account tree](images/account-tree-demo.webp)

*To pause or go back, [open it as a video](https://kladograph.kladostack.com/media/tree.mp4).*

![The Account tree of core-prod, open down to a selected public Subnet](images/account-tree.png)

## The account wheel

The accounts sit on a wheel on the left. The account in the middle is the one
the tree shows. Turn the wheel with the mouse wheel, the arrows above and
below it, or the up and down keys. The number under the wheel shows where you
are in the list.

Every account is on the wheel, with or without a Transit Gateway. The left
menu's filters narrow the wheel to the tagged accounts.

## The tree

From left to right, the tree shows the account's regions, then the Transit
Gateways and VPCs in each region, then each VPC's Subnets. Private Subnets
are blue and public Subnets green.

- **Open to** in the strip opens every card down to Regions, VPCs, or
  Subnets at once.
- A click on a card selects it, fills the Resource Detail window, and opens or closes
  it.
- The zoom buttons at the bottom zoom in and out, and the last one fits the
  whole tree.

The Resource Detail window stays open on the right in this view.

## Search

The search in the strip finds names, ids, IP addresses, and ranges. Add a
prefix to search one kind only, such as `vpc:`, `subnet:`, `tgw:`, or
`account:`. Accounts without a match leave the wheel. The counts on the
right show how many accounts, VPCs, and Subnets are on the map.
