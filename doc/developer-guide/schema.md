# Graph schema

A provider's labels, id properties, and relationship type names live in
`backend/collector/<provider>/schema.py`. `backend/common/schema.py` merges
each provider's id-key map into `NODE_ID_KEYS` for the writer and the API.

Memgraph stores the graph. On startup the collector calls
`bootstrap_schema()` in `backend/common/memgraph.py`. That creates one
uniqueness constraint and one index per label and id property. Running it again is safe.
Those statements go through `run_autocommit`, because Memgraph rejects a
constraint change inside the managed transaction used for ordinary reads and
writes. A constraint does not create an index in Memgraph. The index keeps the
collector's `MERGE` upserts and the lookups by id fast.

## How a node is identified

Every node has exactly one id property. The collector upserts with:

```
MERGE (n:Label {idProperty: id})
```

The same label and id written twice updates one node. It does not create a
second one.

Most ids are the provider's own id. A resource the cloud shows to more than
one account under one id cannot use that id alone. Its graph id is
`<account id>::<provider id>`, and the provider id stays on its own property.
A container that is one node for every account keeps a shared id. Regions and
zones are such containers.

Changing an id property is a breaking change. Old nodes stay until the next
scan of that account prunes them.

The full label list for a provider is that provider's `NODE_ID_KEYS`.

## Relationships

Relationship type names are the `REL_*` constants in that provider's schema
module. Edges point in one direction, and the API keeps that direction. The
map may draw a shorter line than the stored chain.

Which node connects to which is listed per provider, with no properties.
Rows are sorted by source label, then relationship, then target label.

- [AWS](schema/aws.md)

## Properties the API hides

The writer stamps `_owningAccount`, `_lastRun`, `_sections`, and `provider` on
every node and edge. `_owningAccount` is the account whose scan is allowed to delete
that element. `_lastRun` is the id of the scan that last wrote it.
`_sections` lists the parts of the scan that wrote it, so a denied call keeps
only its own rows. See [Collector](collector.md#failed-and-denied-calls).
`provider` is the cloud that collected the element. It is not part of the
node id.

A hidden `_Meta` node, with `id` set to `topology`, stores `updatedAt` for
the live stream. `_Meta` has no `provider`.

Names that start with `_` are removed before JSON is sent to the browser.
`_Meta` is not a label in `NODE_ID_KEYS`, so it is left out of `/graph`.

## Settings storage

Custom account filters are stored in the same database, as one
`_FilterCategory` node per category. Each holds `id`, `provider`, `name`, and
`values`, which is a list of `{id, name, color, accountIds}`. `color` is a
palette key or null. `isDefault` marks the Environment category.
`knownAccountIds` is the category's baseline of known accounts, or null.
`nameKey` is the provider and the name in lower case with single spaces,
which makes category names unique.

Filters are user settings, not topology. The label is not in
`NODE_ID_KEYS`, so `/graph` and `/expand` leave them out. They carry no
`_owningAccount`, so a scan never prunes them. Account ids are a plain list,
not edges, so a filter keeps an account that has not been scanned yet or was
pruned. `bootstrap_schema()` adds a uniqueness constraint on
`_FilterCategory.id`. The API adds it as well, with one on
`_FilterCategory.nameKey`, before its first filter read or write. Then it
deletes extra copies of one id, and numbers an older category whose name is
already taken, so both constraints can be made. A second `_Meta` node, with `id` set to `filters`, holds
their version for the live stream.

IP pools for the IPAM view are stored the same way, as one `_IpamPool` node
per pool with `id`, `provider`, `name`, `cidr`, and `description`. They are
not in `NODE_ID_KEYS`, carry no `_owningAccount`, are left out of `/graph` and
`/expand`, and are never pruned. A uniqueness constraint covers
`_IpamPool.id`. Their version is the `_Meta` node with `id` set to `ipam`.

IPAM reservations follow the same pattern, as one `_IpamReservation` node per
reserved block. Each holds `id`, `provider`, `cidr`, `purpose`, `accountId`,
`vpcId`, `note`, and `createdAt`. `purpose` is `account`, `vpc`,
`vpc-extend`, or `subnet`. A uniqueness constraint covers
`_IpamReservation.id`, and they share the `ipam` version.

A reservation lasts only until the address space is used. After every
topology write, the writer deletes each reservation that any collected range
overlaps, in any account. That holds whether the range is inside the
reservation, covers it, or shares a single address with it.

There is one exception. A `subnet` reservation inside a range that holds
subnets is where it belongs. Only a subnet over it, or a range it crosses,
clears it. The labels whose range holds subnets are
`ADDRESS_CONTAINER_LABELS`, which is the VPC on AWS.

Each provider declares which labels and properties hold a range in use. That
is `ADDRESS_RANGE_PROPS` in its schema module, merged in `common/schema.py`.

The next collector start creates a uniqueness constraint for every entry in
`NODE_ID_KEYS`.

## AWS

Labels, id shapes, and the relationship table are on the
[AWS schema page](schema/aws.md). The module is
`backend/collector/aws/schema.py`.
