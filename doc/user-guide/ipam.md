# IPAM

IPAM shows your address space. You see which ranges are used and by whom,
which are free, where VPCs overlap, and which block to use next. It has three
modes, picked at the top.

![A tour of IPAM](images/ipam-demo.webp)

*To pause or go back, [open it as a video](https://kladograph.kladostack.com/media/ipam.mp4).*

## Account mode

Account mode lists your address pools, each with how much is used and its
largest free block. Open a pool to see each account's share, then each VPC.

![Account mode, with the VPCs of core-prod on the left and the address map on the right](images/ipam-account.png)

- **Address pools.** By default these are the three private ranges of
  RFC 1918. **Edit pools** sets your own, which everyone shares.
- **The address map** on the right shows the selected range as a grid. A
  darker square holds more addresses in use. Click a square to zoom in, and
  right-click or Alt and click to zoom out.
- **Find a free block** under the map lists free blocks of the size you pick
  in that range, ready to copy.

## IP mode

IP mode lists every range of one pool in address order. That is VPC ranges,
their Subnets, the free blocks between them, and reservations.

![IP mode, with one VPC range open to its Subnets, a reservation, and free blocks](images/ipam-ip.png)

- The **Kind** buttons show or hide VPC ranges, Subnets, free blocks, and
  reservations. Each shows its count.
- **Open all** and **Close all** open or close every VPC range.
- Hover a row to read it in the **Detail** panel, and click to keep it there.
  **tree** on a row opens it in the Account tree, which offers a way back.

## Suggestion mode

Suggestion mode picks a free range for something new. Choose what it is for,
which is a new account, a new VPC, a secondary range for a VPC, or a new
Subnet. Then pick the account, the VPC, and the size. The suggestion follows
the blocks of the same kind, and otherwise takes the first free block.

![Suggestion mode, with a free range for a new public Subnet](images/ipam-suggestion.png)

You can reserve a suggested block with a note, so it is not suggested again.
A reservation is removed by itself once a collection finds any of its
addresses in use, except a Subnet reservation inside its own VPC's range.

## Overlaps

Two different VPCs with overlapping ranges are an overlap, in one account or
across accounts. The
address map marks them with a red outline, and a click on the mark lists the
VPCs involved. Shared copies of one VPC and default VPCs are never counted.

## Search

The search at the top finds names, ids, addresses, and ranges, and narrows
both list modes to the matches. A partial address such as `10.20` matches the
blocks it starts.
