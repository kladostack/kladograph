# Collector

The collector lists network resources and writes a graph into Memgraph. It
only calls describe and list APIs. It does not create or change anything in
the cloud. The scan shape below is the same for every cloud. Each cloud
implements it in `backend/collector/<provider>/`.

Code lives in `backend/collector/`.

| File | Role |
|---|---|
| `__main__.py` | The CLI. `--once` scans once and exits. `--dump` writes local JSON and does not use Memgraph. `--feed-local` writes Memgraph from that JSON and does not call AWS. It requires `--reset` or `--update`. Without a mode flag, it scans on a timer, or on **Collect now** when the interval is `0`. `--local` and `--server` set the deploy mode. |
| `scheduler.py` | Runs one cycle once, or as the service loop, on the interval or on **Collect now**. It waits for the database at start. A failed cycle is logged and retried. |
| `accounts.py` | Reads the account list from `ACCOUNTS_FILE`. |
| `graph_writer.py` | Upserts the topology and deletes this account's stale data. |
| `events.py` | Placeholder for a future event-driven scan. It is not wired up. |

A cycle covers every account in the list. Modes, deploy modes, and packaging
are in [Install](../install/README.md) and
[AWS access](../install/aws-access.md).

A scan of one account reads the whole account first, then writes. Pruning is
safe only because the write sees a complete picture for that account. One
region that throws is logged and skipped. The other regions still write.

`collect` returns one `Topology` from `backend/common/topology.py`.
`Topology.add_node` and `add_edge` dedupe as they go. Calling `add_node`
again for the same label and id merges properties. It does not replace the
node with a thinner one. That is how an owner scan can preview another
account's network, and the later scan of that account can fill in detail
without wiping the preview.

## Shared resources

A resource the cloud shares, or shows to a participant account under the
same provider id, gets one graph node per account. The id is
`<account id>::<provider id>`. A container that is one node for every
account stays one node.

The owner scan may write a light preview for every other account that has an
attachment. Those nodes are stamped with the other account as
`_owningAccount`. So the owner scan's prune does not delete them on the next
owner run, and the other account's scan can replace the preview with full
data.

A preview never writes a name or a region it does not know. A peered VPC of
another account is stamped with that account as `_owningAccount`, and gets the
region the peering names for it, never the scanning region. The writer merges properties
into the node, so an account id written as the name would replace the alias
that account's own scan stored. The map would then show the bare id until that
account was scanned again. A preview sets the account's name and alias only
from `ACCOUNT_ALIASES`, and the map falls back to the id when neither scan has
a name.

The owner is scanned before the accounts a resource is shared into, when the
owner is the one that can read the shared detail. A cycle does this by
itself. Before an account is collected, the owner of each shared resource
whose detail is not in the graph yet is collected first, in the same cycle,
wherever it is in the list. An owner that cannot be collected is reported in
the collector status, and the shared account is still collected.

## Collector status

At the end of every cycle that uses the database, the collector writes one
`_CollectorStatus` node per provider, in `common/collector_status.py`. It
holds each account's state, a hint, the profile or role it tried, and whether
to warn. It also holds the shared resources whose owner was not collected.
The states are `ok`, `needs_login`, `denied`, `no_profile`, `no_samples`, and
`failed`.

An account that was collected with some calls refused stays `ok` and carries
`missingActions`, the permissions its role lacks. The map shows one warning for
all accounts that lack the same permissions.

The status is not topology. The label is not in `NODE_ID_KEYS`, has no
`_owningAccount`, and is never pruned. It holds no credentials and no
provider error text. A write bumps `_Meta {id: 'collector'}`, never the
topology version.

### Running cycle

A cycle that uses the database also writes the status when it starts, through
`mark_running`. That write keeps the last body and adds `cycle`, which is
`{startedAt, accounts, done, longRun}`. While the accounts run, a thread
writes `done`, the listed accounts finished so far, through `mark_progress`
every five seconds when it changed. The write at the end of the cycle replaces
the body without `cycle`, and `record_crash` drops it too. So `cycle` is there
exactly while a cycle runs, and the toolbar's sync indicator reads it.

`longRun` is true when the graph holds no topology row for the provider yet,
and for `--feed-local --reset`. `graph_is_empty` in `graph_writer.py` asks.

A read drops a `cycle` older than three times `intervalSeconds`, and at least
six hours. A collector stopped in the middle of a cycle never writes the end,
and without that rule it would read as running forever.

### Schedule and Collect now

The map can switch the collector between **Auto** and **Manual**, and ask for
a collection with **Collect now**. Both are properties of the same status
node, `schedule` and `requestedAt`, kept apart from the body the collector
writes. `common/collector_control.py` reads and writes them, and the API
writes them under `/settings/collector/`. Each write bumps the collector
version, so the map hears it on the stream.

| Situation | What runs |
|---|---|
| `intervalSeconds` is `0` | Manual. **Auto** is refused, whatever is stored |
| No stored schedule | Auto when the interval is set |
| Auto | A cycle at start, then one per interval |
| Manual | A cycle at start only when no cycle has ever finished, then only on **Collect now** |
| **Collect now**, idle | A cycle within five seconds, `CONTROL_POLL_SECONDS` |
| **Collect now**, cycle running | The cycle stops before its next account, and a new one starts from the first account |

The service loop in `scheduler.py` reads the control every five seconds, so a
switch applies without a restart. The collector publishes `intervalSeconds`
at start through `mark_interval`, so the map knows it before the first cycle
ends. A request older than the process start is not a new one.

A running cycle gets a `should_stop` check, which `AccountRun` asks before
each account, and which reads the control at most once per poll. A newer
request raises `CycleRestarted`. The scan then drops `cycle` through
`drop_cycle` and writes no report. Accounts that finished keep what they
wrote, and the stopped account was never started, so nothing partial is
pruned. An SSO sign-in wait is not cut short. The restart happens at the first
account after it.

### Alerts

The status also carries `alerts`, a list of `{kind, level, actions?}`. The level is
`critical`, `warning`, or `info`. `actions` lists the permissions the alert is about. An alert has no text of its own. The map owns the
wording, in `ALERT_TEXT` in `frontend/src/collectorStatus.ts`. A note that
names a provider's own setting is in that provider's `alertNotes.ts`, and
replaces the shared one. Each alert is
found by the layer that can still see the problem.

| Kind | Found by | When |
|---|---|---|
| `all-accounts-failed` | Collector | A cycle had accounts and opened none of them |
| `account-list-invalid` | Collector | A timed cycle found the account list missing, unreadable, empty, or invalid. In local mode a missing or empty list is not a problem, because the AWS config is used then. A one-shot run still exits |
| `scan-not-saved` | Collector | A graph write raised during the cycle |
| `scan-crashed` | Collector | A timed cycle ended on an unexpected error. `record_crash` keeps the last status and adds the alert |
| `collector-stalled` | Status read | `finishedAt` is older than `intervalSeconds` plus five minutes, `STALL_GRACE_MS`, with no sign-in pending, no cycle running, and the schedule on auto. The next cycle starts within one interval of the last finish, and a running one is marked, so a long cycle never reads as a stall |
| `waiting-first-scan` | Status read | No cycle has finished yet, so the body has no `finishedAt`. Its level is `info` |
| `long-collection` | Status read | A cycle with `longRun` is running. It replaces `waiting-first-scan`. Its level is `info` |
| `one-account-chosen-profile`, `one-account-default-profile` | Collector | Local mode has no account ids, and the chosen or the default profile picked the only account while the provider config names others, or holds a profile with credentials that does not state its account. `one_account_reason` decides it from the config files alone. Its level is `info` |
| `dedicated-connections-not-allowed` | Collector | Some account's role refused a call of an optional part, which is Direct Connect on AWS. One alert covers every account. Its level is `info` |
| `dedicated-gateway-unread` | Collector | The same, and an attachment names a gateway that no account could read. It replaces the kind above. Its level is `warning` |
| `database-unreachable` | API | The status read could not connect to Memgraph |
| `database-timeout` | API | The status read ran past the query timeout |
| `api-unreachable` | Browser | `/collector/status` failed with a network error, 502, 503, or 504 |
| `live-updates-lost` | Browser | `/stream` stayed closed for more than 20 seconds |

The collector stores its own kinds in the body. `live_alerts` adds the three
status-read kinds at read time, so a stored body never holds them.
`mark_running` already writes the info kinds known when a cycle starts, which
replace those of the cycle before, so such a note does not wait for the cycle to
end. A kind found during a cycle stays until the next one ends. When the
database read fails, the API answers with only the database alert. The
browser adds its two kinds itself, and with the API down it shows only
`api-unreachable`. The service stores `intervalSeconds`, `0` included, and a
one-shot run does not. A status with no interval, an interval of `0`, or a
manual schedule never stalls.

The map turns alerts into notices in `frontend/src/notices.ts`. Every
`critical` alert is an error except `live-updates-lost`, which is a warning,
a `warning` alert is a warning, and an `info` alert is an info. Accounts that could not be opened, sign-ins,
missing owners, and missing permissions are warnings. Accounts skipped on purpose are one info.

While Memgraph is down, `/stream` stays open and sends one `collector` event
with the version `database-down`, so the map reads the status at once. The
map asks for the status every five minutes, and every 30 seconds while a
critical alert shows.

An account opened through an SSO session also records the session name in
`ssoSession`, and its login hint is one command for the whole session. The
log line of a skipped account names the error class and code, never the
message.

## Sign-in from the map

In local mode, a cycle that uses the database first checks the SSO sessions
of the listed accounts' profiles. These are the `[sso-session]` blocks. For
each session whose cached token is missing and cannot be refreshed, the cycle
starts the device sign-in the AWS CLI uses, in `collector/aws/sso_login.py`.
It writes the link into the status at once as `pendingLogins`, with the
session, the link, the user code, and the expiry, so the map asks for it.

The cycle waits up to `AWS_SSO_LOGIN_WAIT_SECONDS`, which defaults to 600,
and never past the code's own expiry. `0` turns this off. An approved sign-in
is written in the AWS CLI's file format to the collector's own SSO cache,
where the next cycles find it. Then the cycle collects. A session still
waiting is retried next cycle. The tokens and the client secret stay in that
cache only.

`~/.aws` is only read. `collector/aws/sso_cache.py` points botocore's two SSO
token readers, `SSOTokenProvider` and `SSOProvider`, at `AWS_SSO_CACHE_DIR`.
So sign-ins and token refreshes are written there. At the start of every
local-mode cycle, it copies in each host entry from `~/.aws/sso/cache` that
is missing or newer by `expiresAt`. Per SSO session, the newer token wins,
from either side.

A plain `dump` has no database, so it only logs the link. Profiles without an
SSO session, such as SAML tools and keys, keep their command hint.

## Write and prune

`graph_writer.write` does four steps for the account it was given:

1. `MERGE` each node on its label and id key, and set its properties,
   `_lastRun`, `_owningAccount`, and `provider`. `provider` is the
   collector's cloud.
2. `MERGE` each edge the same way. Both ends must already exist, so nodes
   are written first.
3. Delete edges, then nodes, owned by this account and this provider whose
   `_lastRun` is not this run. A row with no `provider` yet is included, so
   data written before the stamp is still pruned. Shared containers are
   never deleted here. A failed or denied call limits this step, as described
   in [Failed and denied calls](#failed-and-denied-calls).
4. Set `_Meta.updatedAt` so the API stream fires.

### Failed and denied calls

A call that fails must not delete what it could not read. What is kept depends
on why it failed:

| Failure | What is pruned | Reported |
|---|---|---|
| The role lacks the permission | Every section except the ones the call feeds | `missingActions` in the collector status |
| The role lacks the permission of an optional part | Every section, that part's included | One alert for all accounts |
| Anything else, such as a timeout | Nothing in this account | The collector log |

A section is one part of the scan, such as the NAT gateways of one region. The
collector opens it with `topo.section`, and the writer stamps its name on each
row as `_sections`. A row that several sections write carries all their names,
and it is kept while any of them could not be read.

A denied call goes to `topo.mark_denied` with the sections to keep. These are
its own section and the ones built from its answer. For example, links to a
load balancer are found only when the load balancers were read, so the web ACL
section is kept too. On AWS, `KEPT_WITH` in `aws/permissions.py` lists these,
and `ACTIONS` maps each call to its IAM action.

`OPTIONAL_PARTS` lists the parts a role may leave out. A denied call there goes to
`topo.mark_optional_denied` and keeps nothing, because a circuit that nobody can
read any more must not look live. It is never in `missingActions`.

A row written before `_sections` existed could belong to any section. It is
pruned only by a scan with no denied call.

### Queries and connections

When the collector process exits, it closes the Bolt driver, which shuts the
connection pool. Each query already returns its session to the pool. Closing
the driver is a separate step and happens once per process, not once per
query. The API does the same on shutdown.

Data reads and writes go through `Driver.execute_query`. That consumes the
result, so a rejected write raises instead of disappearing when the session
closes. A `MERGE` that only updates an existing node is still a success. The
code does not treat "zero nodes created" as a failure. Constraint changes
stay on auto-commit, as explained in [Graph schema](schema.md).

Every query sends `MEMGRAPH_QUERY_TIMEOUT_SECONDS`, which defaults to 300.
Memgraph aborts the transaction past that. `0` leaves only the server's own
limit.

`_owningAccount` defaults to the account being scanned. Preview nodes pass a
different owner. An edge to a node that was not created is skipped by the
`MATCH` in the edge query. The collector avoids that by creating a minimal
node before it adds the edge.

## Credentials and config

Settings are in `backend/common/config.py`, loaded from the environment or
`backend/.env`. Run commands are in [Local development](local-development.md).
Every setting is in [Configuration](../operator-manual/configuration.md).

## AWS

`aws/fetch.py` is the AWS collector, and `aws/schema.py` holds its labels.
`AccountSession` wraps a boto3 session plus the account id and display name.
`collect()` takes an `AccountSession`.

| File | Role |
|---|---|
| `aws/sessions.py` | Where a session comes from. `LocalSessions` uses the profiles in the AWS config file, and `ServerSessions` assumes a role per account. It classifies a failure into a state and a hint. |
| `aws/run.py` | `AccountRun` visits accounts, owners of shared transit gateways first, and fills the `RunReport`. |
| `aws/security_groups.py` | Turns security group rules into rows, and names what uses each network interface. |
| `aws/direct_connect.py` | Turns Direct Connect answers into properties, and tells which gateways were read. |
| `aws/response_filter.py` | The response fields a client may parse, for a service that sends secrets. |
| `aws/permissions.py` | The parts of a scan, the IAM action of each call, and what a denied call keeps. |
| `aws/modes.py` | The cycles. `scan` is the service. `dump` and `feed` back the source-run flags. |
| `aws/sso_login.py`, `aws/sso_cache.py` | Sign-in from the map, and the collector's own SSO cache. |

A shared transit gateway's owner is the `OwnerId` of
`DescribeTransitGateways`. Its route tables are "in the graph" when a
`TgwRouteTable` with its `tgwId` exists.

Direct Connect returns the BGP password and the router configuration in the
same response as the virtual interface. `AccountSession.client()` therefore
cuts that client's response model down to the members in `PARSED_MEMBERS`, so
nothing the collector receives holds any other field, and a field AWS adds later
stays out too. A client that is not fully filtered is refused.

botocore logs whole response bodies at DEBUG, so its loggers stay at errors
whatever `--log-level` says.

`collect(session, regions)` walks `AWS_REGIONS`.

For each region, the collector reads VPCs, subnets, availability zones,
internet gateways, NAT gateways, VPN gateways, customer gateways, VPN
connections, VPC peerings, transit gateways, their attachments, and peering
attachments. A customer gateway keeps the account id, account alias, and
region it was read from, plus its address, state, and BGP ASN. That lets the
map group the overview tray by account and region.

Transit gateway route tables are read only for gateways this account owns.
Shared-in gateways are visible as nodes, but their route tables are expected
to be written when the owner account is scanned.

VPC route tables are read and then thrown away as objects. The useful result
is stored on each subnet. That is the `routes` list, the `public` flag for a
default route to an internet gateway, and the `ROUTES_TO` or `EGRESS_TO`
edges. [AWS schema](schema/aws.md) says which edge means what.

Account-scoped ids cover transit gateways, VPCs, subnets, and NAT gateways in
those subnets. A VPC is account-scoped because a participant lists the VPC of
a shared subnet. Region and availability zone stay one node for every
account. Internet gateways and VPN objects keep the provider id as the node
id.

A transit gateway shared into several accounts has one provider id and
several graph nodes. The node id is `<account id>::<tgw id>`, built by
`_tgw_key`. Each account's node is what that account expands in the map.
Attachments are linked to the resource owner's copy, so opening one
account's gateway does not pull in another account's VPCs.

The owner scan writes a preview `Account`, a `TransitGateway` with `mode`
`shared` or `standalone`, and a minimal `Vpc` for every other account that
has an attachment.

For each route table on an owned transit gateway, the owner scan writes one
`TgwRouteTable` per account that has a VPC attachment using that table. Its
id is `<account id>::<route table id>`.

`HAS_ROUTE_TABLE` hangs the copy off that account's transit gateway node.
Association becomes `EGRESS_TO` from the VPC. When the sharing account is
scanned, it also becomes `EGRESS_TO` from its subnets. A VPC has one egress
table per transit gateway, which is the one its attachment is associated
with.

`INGRESS_TO` runs from the route table copy to the VPC when the table
propagates the VPC's attachment, or holds an active route whose next hop is
that attachment. The route can be static or propagated. A blackhole route is
not ingress. One table and one VPC give one edge.

Route lines on the table, shaped `"<cidr> GW:<next hop>"`, are capped at 200.
A denied call to describe tables, propagations, or search routes is reported
in `missingActions`, and the rest of the scan still writes.

`ACCOUNT_ALIASES` holds `accountId:alias` pairs. It supplies a name for an
account this scan cannot ask IAM about.

Web ACLs come from WAFv2, in two scopes. Regional ACLs are read in each
region. CloudFront-scope ACLs are read once for the account from
`us-east-1`, and that endpoint is not a region on the node. Each ACL is read
in full for its rules and capacity. The stored rule list holds the name,
priority, action, and type of each rule, not its statement. A regional ACL is
linked to the Application Load Balancers and REST APIs WAF lists for it. WAF
names a REST API by its stage, and the stage maps back to its API. A
distribution names its own ACL in `WebACLId`, so that link is read from the
distribution. A classic WAF id on a distribution is not linked.

Shield is read once for the account from `us-east-1`. Only Shield Advanced
has protections to read, so an account with no subscription stores nothing.
Each protection names one resource by ARN, which is matched to a
distribution, a load balancer, or the Elastic IP of a load balancer.

An API that forwards to a load balancer gets an integration link. A REST
method names it through a VPC link's targets or by URL. An HTTP API names it
by listener ARN or by URL. A URL matches the load balancer's DNS name. A value
that uses a stage variable cannot be resolved and is skipped. An API with no
such integration has no link.

Reading these needs `apigateway:GET`, `wafv2:ListWebACLs`, `wafv2:GetWebACL`,
`wafv2:ListResourcesForWebACL`, `shield:DescribeSubscription`, and
`shield:ListProtections`. A missing permission skips that part and is reported.
It does not stop the scan.

### Direct Connect

| Call | Read | Gives |
|---|---|---|
| `DescribeLags` | Per region | Each LAG with its circuits |
| `DescribeConnections` | Per region | Each circuit that is not in a LAG |
| `DescribeVirtualInterfaces` | Per region | Each interface, and links to its circuit and gateway |
| `DescribeDirectConnectGateways` | Once per account | Each gateway, which is global |
| `DescribeDirectConnectGatewayAssociations` | Once per gateway | The VPN and transit gateways behind it |

`COLLECT_DIRECT_CONNECT` is on by default. While it is off, a scan makes none of
these calls and `--feed-local` reads none of their files. A cycle that prunes then
starts by removing every stored circuit, interface, and gateway, whichever account
owns it. It also removes a VPN or transit gateway that only Direct Connect named. A route that names a Direct
Connect gateway stays in its route table's list, because it is part of that table.

Each call is a part of its own and is optional, so a role may refuse it. The
role never gets `DescribeRouterConfiguration` or `DescribeLoa`, and a test fails if
a policy grants one.

An association can name a gateway of another account. In a collected region it is
written as a preview, which that account's own scan fills in.

Objects that AWS still lists as deleted are left out. Any other state is stored as
it came, and a missing field is left out, so an answer the collector does not know
costs one property and not the scan.

### Network ACLs and security groups

`COLLECT_SECURITY_RULES` turns these on, and it is off by default. The calls and
their actions are in `SECURITY_RULE_ACTIONS`, and their policy is
`deploy/iam/read-only-role-security-rules.json`. While the setting is off, none
of the calls is made.

| Call | Gives |
|---|---|
| `DescribeNetworkAcls` | Each ACL with its entries and its subnets |
| `DescribeSecurityGroups` | Each group with its rules. One row is stored per rule and peer |
| `DescribeSecurityGroupVpcAssociations` | The other VPCs a group belongs to |
| `DescribeNetworkInterfaces` | Which groups each subnet uses, and through which resources |
| `DescribeManagedPrefixLists`, `GetManagedPrefixListEntries` | The prefix lists that a collected rule names, with their ranges |

Each of the five parts is a section of its own. One that fails does not skip the
others.

An interface is never a node. `interface_owner` gives the kind and name of what
uses it. The kind comes from the interface type, and for a plain or an unknown
type from the start of the description. `INTERFACE_SERVICES` in
`aws/sample_fields.py` lists the descriptions it knows. AWS names no resource on
the interfaces of RDS, DMS, and Redshift, on those a load balancer reserves, nor on those of a service that is not
in the list. Such an interface is stored with an empty name, and the map shows
its interface id. An interface with no known service is EC2 when it is attached
to an instance, and `Other` when it is not.

Lambda functions with the same subnet and security groups can share one
interface. AWS does not document which function its description names, so the
stored name can be one of several.

A prefix list stores its first 1,000 ranges, `MAX_RANGES`. Its count, and the
flag that says it holds an all-addresses range, cover the whole list.

Turning the setting off removes the data. The next scan of an account writes
none of these rows, so the prune deletes them.

## Local sample files

`python -m collector --dump` describes every account once, owners of shared
transit gateways included, with the same sessions and `AWS_REGIONS` as a
scan. The accounts are the account list. Without one, they are the default
profile's account, or every account in the AWS config when there are no
default credentials. It calls the same describe and list code the collector already
uses. It does not open Memgraph, create constraints, or write the graph.
`--once` and the interval scan still write the graph and do not write these
files.

Files land in `SAMPLES_DIR`, which defaults to `.local/aws-resource-samples/`
in the working directory of the process. The directory is created when it
does not exist. An absolute path, or a mounted volume in a container, works
the same way. There is one JSON file per described item:

```
{accountId}-{ResourceType}-{idOrName}.json
```

`accountId` is the account being scanned. `ResourceType` is the graph label
when the collector has one, such as `Vpc`, `Subnet`, or `TransitGateway`. A
described object that is not its own node uses a short name already used for
that payload.

| File type | Holds |
|---|---|
| `RouteTable` | A VPC route table |
| `VpcPeeringConnection` | A peering |
| `TransitGatewayPeeringAttachment` | A peering attachment |
| `TransitGatewayRouteTablePropagation` | A propagation |
| `TransitGatewayRoute` | One searched transit gateway route |
| `ApiGatewayResource`, `ApiGatewayStage` | REST API detail |
| `ApiGatewayRoute`, `ApiGatewayHttpStage` | HTTP or WebSocket API detail |
| `ApiGatewayIntegration` | An HTTP API integration |
| `ApiGatewayVpcLink` | A REST VPC link |
| `WafWebAclResources` | What one web ACL protects, one file per resource type |
| `NetworkInterface` | What links a subnet to its security groups |
| `SecurityGroupVpcAssociation` | One more VPC of a security group |
| `PrefixListEntries` | The ranges of a prefix list |
| `VpcEndpoint` | An interface endpoint, described only when a private REST API needs its VPC |
| `ShieldSubscription` | The account's Shield Advanced subscription |
| `DirectConnectConnection`, `DirectConnectLag` | A circuit, and a LAG with its circuits |
| `DirectConnectGatewayAssociation` | One gateway behind a Direct Connect gateway |
| `Account` | The account display name from IAM |

These detail names are file types only. They are not graph labels.

`idOrName` is the provider id, such as `vpc-...` or `tgw-...`, not the
account-scoped graph id. The account is already in the file name. An object
with no id uses its name. A propagation file id is the route table id plus
the attachment id, or the resource id. A searched route file id is the route
table id, the destination, and the next hop. A detail file id is the parent
id plus the child id. `/`, `:`, spaces, and similar characters are replaced
with `-`, so the id stays readable.

The body is the describe item plus `accountId` and `region`, so the file
stands alone. Secrets never reach the file. A resource that can carry
sensitive data keeps only the fields the map reads. Those resources are
CloudFront, web ACLs, VPN connections, API Gateway objects, VPC endpoints,
network ACLs, security groups, prefix lists, network interfaces, and Direct
Connect. An
endpoint's policy is never kept, and neither is an interface's address, DNS
name, MAC address, or tag. The rest of an interface's description is cut off
after the resource's name. Every other type is declared as plain,
and an undeclared type is refused. All of them lose any field or tag named
like a secret, and any value shaped like one.

The files still hold real account data. `.local/` is ignored by git, so move
them between machines by hand.

When AWS sends a parent id only as a request parameter, the file also carries
that id. That is `TransitGatewayRouteTableId` on a searched route and a
propagation, `restApiId` on REST resources and stages, and `ApiId` on HTTP
routes and stages. Timestamps are ISO strings.

Running the command again overwrites the same names. When the dump finishes,
files for this account that were not written this time are removed. Files
for other accounts stay. An interrupted dump leaves the previous files in
place.

Writer fields, which are `_lastRun`, `_owningAccount`, `_sections`, and
`provider`, are not
stored. A feed stamps them again, the same way a scan does.

Do not commit these files. An example name is
`111111111111-Vpc-vpc-0123456789abcdef0.json`. From `backend/`, run:

```bash
uv run python -m collector --dump
```

`python -m collector --feed-local` reads the account list in `ACCOUNTS_FILE`,
which defaults to `accounts.yaml` in the working directory, and the samples in
`SAMPLES_DIR`. The file is a YAML list of 12-digit account ids and nothing
else:

```yaml
- "111111111111"
- "222222222222"
# add one line per account
```

How an account is opened is not in the file. Local mode finds its profile in
the AWS config file, and server mode assumes `AWS_ROLE_NAME` in it. With an
empty `AWS_ROLE_NAME`, server mode reads only the account of its own role.

Each id must already have sample files from `--dump`. A missing account
aborts before any database write. The command does not call AWS. It builds
the graph with the same `collect()` path as a scan. Owners are fed first,
whatever the order of the list, including an owner that is not listed but has
files.

`--reset` or `--update` is required, and there is no default. `--feed-local`
alone exits with an error. `--reset` uses the scan writer and deletes this
account's rows that are not in the sample files. `--update` only inserts and
updates, and leaves every other row in place, including rows for accounts
that are not in the file.

Regions come from `AWS_REGIONS`, and sample files in other regions are
ignored. Run `--dump` again before feeding samples written by an older
command, because those files omit the parent ids and the API Gateway detail.

```bash
uv run python -m collector --feed-local --update
uv run python -m collector --feed-local --reset
```
