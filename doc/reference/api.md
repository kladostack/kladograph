# API

The API reads the graph database and returns JSON. It never calls the
cloud provider directly.

The topology is read only. The only writes are user settings, which are
filters, IP pools, reservations, and the collection schedule, all under
`/settings/`. They are stored in the service's own database, never in AWS.

The API listens on port 8000. Through the map, every path is under `/api`.
The browser calls `/api/graph`, and the map forwards it to the API's `/graph`.

Every `provider` parameter defaults to `aws`. An unknown provider gets `422`
before anything is read or written. AWS is the only provider today.
A settings write whose id belongs to another provider gets `409` and changes
nothing.

## Endpoints

| Method and path | Response |
|---|---|
| `GET /health` | `{ "status": "ok" }` |
| `GET /graph?provider=` | The graph for that provider, except the hidden `_Meta` node. A node or edge with no `provider` yet is included. |
| `GET /aws/security-groups?vpc=` | The security groups of one VPC, as described in [Security groups](#security-groups). `404` if the VPC is not in the graph, and `422` without `vpc`. |
| `GET /expand/{id}?provider=` | One node and the nodes one hop away, in the same provider scope and JSON shape. `404` if the id matches nothing in that scope. An existing node with no neighbors returns empty `nodes` and `edges`. |
| `GET /stream` | Server-sent events. `update` carries `_Meta.updatedAt` of the topology, in epoch milliseconds. `filters` carries the custom filters' own version. `ipam` carries the IP pools' own version. `collector` carries the collector status's own version. |
| `GET /filters?provider=` | The custom filter categories for that provider, the default category first, then by name. The first call per provider makes sure the default category exists. |
| `PUT /settings/filters/{id}?provider=` | Creates or replaces one category as a whole, and returns it. `409` if another category of that provider has the same name, ignoring case. `422` on invalid input. |
| `DELETE /settings/filters/{id}?provider=` | `204`, or `404` if no such category exists in that provider scope. |
| `GET /ipam/pools?provider=` | The IP pools for that provider, by CIDR. Each is `{id, name, cidr, description}`. |
| `PUT /settings/ipam/pools/{id}?provider=` | Creates or replaces one pool. The CIDR is stored with host bits cleared. `409` if another pool has the same CIDR or name, ignoring case. `422` on an invalid CIDR. |
| `DELETE /settings/ipam/pools/{id}?provider=` | `204`, or `404` if no such pool exists in that provider scope. |
| `GET /ipam/reservations?provider=` | The reserved blocks for that provider, by CIDR. Each is `{id, cidr, purpose, accountId, vpcId, note, createdAt}`. |
| `PUT /settings/ipam/reservations/{id}?provider=` | Creates or replaces one reservation. It is IPv4 only, stored with host bits cleared. `purpose` is `account`, `vpc`, `vpc-extend`, or `subnet`. `409` if the block overlaps a collected range or another reservation. `422` on invalid input. |
| `DELETE /settings/ipam/reservations/{id}?provider=` | `204`, or `404` if no such reservation exists in that provider scope. |
| `GET /collector/status?provider=` | What the last collection cycle could not do, as `{provider, updatedAt, deployMode, runMode, accounts: [{accountId, state, hint, source, warn, ssoSession?, missingActions?}], missingOwners: [{tgwId, ownerAccountId, sharedInto}], pendingLogins?: [{ssoSession, url, userCode, expiresAt}], alerts: [{kind, level, actions?}], finishedAt?, intervalSeconds?, cycle?: {startedAt, accounts, done, longRun}, schedule: {mode, intervalSeconds}, requestedAt}`. `schedule.mode` is `auto` or `manual`, the schedule in force. `requestedAt` is the time of the last **Collect now** in epoch milliseconds, or `null`. `missingActions` lists the permissions an account's role lacks, when the account was collected without them. `pendingLogins` lists the sign-ins the collector is waiting for right now. `alerts` lists critical problems and notes, and `level` is `critical`, `warning`, or `info`. `actions` lists the permissions an alert is about. When the database cannot be read, the answer is still `200`, with empty lists and one database alert. The lists are empty before the first cycle. See [Collector](../developer-guide/collector.md#collector-status). |
| `PUT /settings/collector/schedule?provider=` | Body `{mode}`, `auto` or `manual`. Switches the collector between its interval and **Collect now** only. Returns `{mode, intervalSeconds}`. `422` for `auto` when the install's interval is `0`. |
| `POST /settings/collector/run?provider=` | Asks for a collection now, and returns `{requestedAt}`. The collector starts within a few seconds. A running cycle stops before its next account and starts over. |
| `GET /settings/access` | `{ "write": true }`. A probe for the settings window. A viewer that an access layer turns away gets its `401` or `403` here, and the window opens read only. |

With `SETTINGS_WRITES` set to `false`, every path under `/settings/` answers `403`, the probe included.

`/expand/{id}` matches the id against every id property in `NODE_ID_KEYS`.
Pass the same id the node has in `/graph`.

`/stream` checks Memgraph every 3 seconds. The first event is sent as soon as
a client connects, even when nothing has changed yet. The map reloads
`/graph` on every `update` event, and `/filters` on every `filters` event. It
reloads `/ipam/pools` and `/ipam/reservations` on every `ipam` event, and
`/collector/status` on every `collector` event. Each event name keeps its own
version. While the database cannot be read, the stream stays open and sends
one `collector` event with the version `database-down`.

## JSON shape

```json
{
  "nodes": [
    { "id": "account-1::resource-1", "label": "Resource", "properties": { "name": "app" } }
  ],
  "edges": [
    {
      "id": "account-1::resource-1|LINKS|resource-2",
      "type": "LINKS",
      "source": "account-1::resource-1",
      "target": "resource-2",
      "properties": {}
    }
  ]
}
```

The labels and relationship types in that example are placeholders. The real
ones are on the provider pages linked from
[Graph schema](../developer-guide/schema.md).

- `id` on a node is the value of that label's id property, as explained in
  [Graph schema](../developer-guide/schema.md).
- `label` is the Memgraph label.
- `source` and `target` are node ids. The edge keeps the direction stored in
  the database.
- An edge `id` is `source|type|target`. The API builds it, and Memgraph does
  not store it.
- Any property whose name starts with `_` is removed. That drops
  `_owningAccount` and `_lastRun`.
- `provider` is kept. The toolbar sends it as `?provider=`.
- A node whose label is not in `NODE_ID_KEYS` is left out. That is how
  `_Meta` stays internal.

## Custom filters

```json
{
  "id": "c0ffee00-0000-4000-8000-000000000000",
  "name": "Environment",
  "values": [
    { "id": "v-1", "name": "prod", "color": "blue", "accountIds": ["111111111111"] }
  ],
  "knownAccountIds": ["111111111111", "222222222222"]
}
```

- Every provider has a default category named Environment. The JSON marks it
  with `isDefault: true`, and it is read only there. If the provider has no
  category of that name, it is created once with the tags development,
  staging, and production. An existing Environment category becomes the
  default with its tags as they are. Its tags can change, but `PUT` with
  another name and `DELETE` both return `409`.
- The client picks the category and value ids. Writing the same id again
  replaces the category.
- A name is 1 to 64 characters after trimming, and each run of spaces in it
  is stored as one space. Two names that differ only in case or spacing are
  the same name.
- Category names are unique per provider. A `PUT` with a name another
  category already has returns `409`, also when two saves arrive at once.
- A category has at most 50 values, and their names are unique within it.
  A repeated name returns `422`. The name Untagged is reserved and returns
  `422`, because the map shows a derived Untagged tag in every category in
  use.
- The map calls a value a tag. `color` is one of `slate`, `red`, `orange`,
  `amber`, `green`, `teal`, `blue`, `violet`, `pink`, or null. With null, the
  map picks a colour from the tag's position. Any other string is a `422`.
- `accountIds` are stored sorted and without duplicates. An id does not have
  to be a collected account.
- `knownAccountIds` is the category's baseline, the accounts it already
  knows. It is null until the category has one. The map writes it when the
  first account gets a tag and when someone acknowledges new accounts. An
  account on the map that is outside it and has no tag in the category is a
  new account, and the map reminds about it. It is stored sorted and without
  duplicates.
- Every write bumps the filters version, which is `_Meta` with `id` set to
  `filters`, and `/stream` sends a `filters` event. Open browsers reload the
  filter list only. The topology version is not touched, so the graph is not
  reloaded.

## Access

Every write is under `/settings/`, and nothing under it is needed to view the
map. So `/settings/` is the only prefix to protect. When only some people are
allowed to change the settings, gate `/api/settings/*` at the proxy.

The settings window lives in the URL fragment, `#settings/...`, which a
browser never sends to a server. So the window itself cannot be gated by
path. A refused probe opens it view only instead. The API itself has no
authentication on any route.

CORS origins come from `CORS_ORIGINS`, which defaults to
`http://localhost:5173`. The map's own server and the development proxy make
CORS unnecessary. A browser calling the API port directly still needs its
origin listed.

## AWS

`provider` defaults to `aws` when the query omits it. Rows the AWS collector
wrote are stamped with `provider` set to `aws`.

### Security groups

There can be thousands of security groups, so `/graph` leaves them and their
prefix lists out. A VPC or a Subnet that has some carries their number in
`securityGroupCount`. The map loads the groups of one VPC when someone opens
their window. Pass the VPC's `id` from `/graph`:

```bash
curl 'http://localhost:8000/aws/security-groups?vpc=111111111111::vpc-0123456789abcdef0'
```

```json
{
  "vpc": "111111111111::vpc-0123456789abcdef0",
  "groups": [
    {
      "nodeId": "111111111111::sg-0123456789abcdef0",
      "groupId": "sg-0123456789abcdef0",
      "name": "app",
      "description": "Application servers",
      "accountId": "111111111111",
      "region": "eu-central-1",
      "inVpc": true,
      "openToInternet": false,
      "ingress": [
        { "protocol": "tcp", "fromPort": 443, "toPort": 443, "cidr": "10.0.0.0/16", "description": "Inside the VPC" }
      ],
      "egress": [{ "protocol": "-1", "cidr": "0.0.0.0/0" }],
      "subnets": [
        {
          "id": "111111111111::subnet-0123456789abcdef0",
          "users": [{ "id": "eni-0123456789abcdef0", "kind": "Lambda", "name": "orders" }]
        }
      ],
      "loadBalancers": []
    }
  ],
  "prefixLists": [],
  "links": [],
  "references": {}
}
```

| Field | Holds |
|---|---|
| `groups` | The VPC's groups, and every group one rule away from them. `inVpc` tells the two apart |
| `ingress`, `egress` | One entry per rule. Each names one source or target, which is a `cidr`, a `prefixListId`, or a `groupId` with its `groupNodeId` and `groupAccountId` |
| `openToInternet` | An inbound rule allows every address, directly or through a prefix list |
| `subnets` | The Subnets with a network interface in the group, and what each interface belongs to. `name` is left out when AWS does not name the resource, and `id` is always the interface id |
| `loadBalancers` | The Load Balancers that use the group, each with `id` and `name` |
| `prefixLists` | The lists the rules name. `ranges` holds the first 1,000 ranges, and `entryCount` is the number in the whole list |
| `links` | The rules between two groups, as `source`, `target`, and the traffic in `ingress` and `egress` |
| `references` | What each group named by a rule is. `state` is `found`, `missing` when its account is collected without it, or `not-collected` when its account is not collected |

`groups` is empty when the VPC has none, or when the collector does not collect
security groups. See
[Network ACLs and security groups](../user-guide/security-rules.md).
