# Node icons

The dynamic view loads SVG icons as static files. The stylesheet references
them as `background-image: url('/icons/<name>.svg')`. Each provider maps its
own labels to these files.

Two kinds of icon live here, and neither is a cloud provider's artwork:

- `drawn/` holds icons drawn for this project: a coloured glyph on a
  transparent ground, placed inside the object's own tile.
- The rest are glyphs from [Tabler Icons](https://tabler.io/icons) (MIT, see
  `LICENSE-tabler-icons.txt`), generic symbols.

The files are committed, so they work right after cloning. Where a drawn icon
exists it is used everywhere for that object: the account view, the overview
tier titles, and the AWS Shield object.

## AWS

### Drawn for this project (`drawn/`)

| File | Used for |
|---|---|
| `drawn/transit-gateway.svg` | Transit gateway (objects and tier titles) |
| `drawn/vpc.svg` | VPC (collapsed VPC and an open VPC's placeholder) |
| `drawn/internet-gateway.svg` | Internet gateway |
| `drawn/nat-gateway.svg` | NAT gateway |
| `drawn/internet-gateway-r90.svg` | Internet gateway in the detailed view (turned 90 degrees clockwise) |
| `drawn/nat-gateway-r90.svg` | NAT gateway in the detailed view (turned 90 degrees clockwise) |
| `drawn/elb.svg` | Load balancers |
| `drawn/api-gateway.svg` | API Gateway |
| `drawn/cloudfront.svg` | CloudFront |
| `drawn/waf.svg` | Web ACLs |
| `drawn/shield.svg` | AWS Shield |
| `drawn/route-table.svg` | Route tables |
| `drawn/security-group.svg` | Security groups in the legend |
| `drawn/network-acl.svg` | Network ACL in the legend |

`region-pin.svg` is drawn for this project too.

### Tabler glyphs

A white glyph on a violet square:

| File | Node type | Tabler glyph |
|---|---|---|
| `vpn.svg` | VPN connection | `shield-lock` |
| `vgw.svg` | VPN gateway | `lock-access` |
| `cgw.svg` | Customer gateway | `building-broadcast-tower` |

`hand-click.svg` is a white `hand-click` glyph on a slate disc: the badge
that marks a detailed view ingress object as clickable.

`tier/` holds the icon before an overview tier title and inside an account
view object, where no drawn icon exists. Each is a coloured outline on a
transparent ground, so it reads on both themes.

| File | Used for | Tabler glyph |
|---|---|---|
| `tier/cgw.svg` | Customer gateways | `building-broadcast-tower` |
| `tier/vgw.svg` | VPN gateways | `lock-access` |
| `tier/dx.svg` | Direct Connect | `plug-connected` |
