# AGENTS.md

Guide for coding agents working on Kladograph. It holds the rules
that keep the project safe and consistent. How the system works is in
[doc/](doc/README.md). How to propose a change is in
[CONTRIBUTING.md](CONTRIBUTING.md).

## What this is

A live, browser-based map of cloud network topology. A collector reads the
network resources of many accounts, writes them into Memgraph, and a web map
draws the graph. AWS is the only cloud collected today. The API, the writer,
the graph JSON, and the app shell are shared, so another cloud is another
collector and view profile, not a fork.

```
provider creds -> collector -> Memgraph <- API (:8000) <- /api <- map (:5173 dev, :8080 image)
```

## Repository layout

```
backend/
  collector/            the cycle, the graph writer, the scheduler
  collector/<provider>/ one cloud: schema, describe calls, sessions
  api/                  FastAPI read API, settings writes under /settings/
  common/               config, schema registry, Memgraph driver, Topology model
  scripts/              fake sample data and the e2e seed
frontend/
  src/components/       the shared shell and canvases
  src/providers/<name>/ one cloud's view profile: element model, layout, rules, icons
deploy/                 Helm chart, IAM policies, Compose config folder
doc/                    user and developer documentation
scripts/                run-tests.sh, version.py, check_doc_style.py
```

## Commands

```bash
scripts/run-tests.sh checks        # versions, doc style, version script tests
scripts/run-tests.sh unit          # backend and frontend unit tests with coverage
scripts/run-tests.sh integration   # backend against a throwaway Memgraph
scripts/run-tests.sh e2e           # Playwright against a throwaway Memgraph
cd backend && uv run pytest        # backend unit tests only
cd frontend && npx tsc --noEmit && npm run build
deploy/helm/helm-docs.sh           # regenerate the Helm docs after values.yaml changes
```

Local setup is in
[doc/developer-guide/local-development.md](doc/developer-guide/local-development.md).
Run the tests for what you changed before you finish. A map change is also
checked in a production build, not only the dev server.

## Hard rules

### Read only

The collector makes describe, list, and get calls only. It never changes a
cloud account. The one exception is the local-mode SSO device sign-in, which
writes a token only to the collector's own cache, never to `~/.aws`. A new AWS
call is added to `deploy/iam/read-only-role-permissions.json` in the same
change. A call made only with `COLLECT_SECURITY_RULES` goes in the optional
`deploy/iam/read-only-role-security-rules.json` instead.

### Secrets

A secret is any password, key, token, private key, pre-shared key,
credential, kubeconfig, or provider field that carries one, such as a VPN
device configuration.

- It never reaches the graph, the API, the UI, a log, a sample or dump file, a
  test fixture, a doc, or a commit.
- A collector removes it before anything is written. Check a new provider
  response for secret fields before storing it. Raw is not a safe default.
- Do not open, print, or copy a secret value. Tests use obvious placeholders.
- A secret found in the tree or history is reported at once, without quoting
  it, and treated as exposed.

### Stored fields

This is a network map. It stores what a resource is, its state, and what it
connects to. It never stores how a rule, a policy, or an authentication
works. The one exception is the rules of a network ACL or a security group, and
only while `COLLECT_SECURITY_RULES` is on. WAF rules, policies, and
authentication stay out in every case.

- A resource that can carry sensitive data is filtered by a KEEP-LIST before
  anything is written, never by a list of fields to remove. A field is added
  only because a node or relationship reads it.
- Every sample type is declared in `KEEP` or `PLAIN_TYPES`
  (`backend/collector/aws/sample_fields.py`). An undeclared type is refused.
- Plain types still pass a net that drops secret-named fields and
  secret-shaped values.
- A service that returns a secret beside the data the map needs, such as Direct
  Connect, is also listed in `PARSED_MEMBERS`
  (`backend/collector/aws/response_filter.py`). Its client never parses any
  other field. Open it only through `AccountSession.client()`.

AWS:

| Resource | Stored | MUST NOT be stored in a file or the database |
|---|---|---|
| WAF web ACL | id, ARN, name, scope, capacity, default action kind, description, Firewall Manager flag, label namespace; each rule's name, priority, action kind, statement kind; protected resources | statement contents (search strings, regex strings, header, cookie, and field names, paths, IP sets), custom request or response handling, custom headers, custom response bodies, visibility config |
| CloudFront | id, aliases, comment, domain, status, web ACL; origin id and domain; origin group id; behaviour path pattern and target origin | custom origin headers and their values (`Authorization`, tokens), all other origin and behaviour settings |
| VPN connection | id, state, tags, gateway ids, routes, static-routes flag, local and remote CIDRs, tunnel outside IPs, outside address type, transport attachment id | `CustomerGatewayConfiguration` (device configuration), `PreSharedKey` (tunnel keys), other tunnel options |
| API Gateway | id, name, description, protocol, endpoint type and URL, VPC endpoint ids (a private API's VPC), stage name, route key, method and path, integration target (connection type, link id, URI without login or query string) | resource policy, authorizers, authorization type, API keys, stage variables, log and method settings, integration headers, mappings, credentials, a login or query string in a URI |
| VPC endpoint | id, VPC id, type, service name (read only to link a private API to its VPC) | the endpoint policy, DNS entries, every other field |
| Network ACL (only with `COLLECT_SECURITY_RULES`) | id, name, default flag, VPC id, owner account, tags, subnets that use it; each entry's rule number, action, direction, protocol, port range, ICMP type and code, IPv4 or IPv6 range | every other field; nothing at all while the flag is off |
| Security group (only with `COLLECT_SECURITY_RULES`) | id, name, description, VPC ids, owner account, tags; each rule's protocol, port range, description, and its one peer: IPv4 or IPv6 range, prefix list id, or group id with its account and peering status | every other field; nothing at all while the flag is off |
| Managed prefix list (only with `COLLECT_SECURITY_RULES`, only when a rule names it) | id, name, address family, owner account, tags, number of ranges, whether it holds an all-addresses range, the first 1,000 ranges with their descriptions | every other field; nothing at all while the flag is off |
| Network interface (only with `COLLECT_SECURITY_RULES`; never a node, kept on the link between a subnet and a security group) | interface id, the kind of resource that uses it, and that resource's name or id (instance id, load balancer name, function name, endpoint id, resource gateway id, cluster name, file system id). A sample file also holds the type, subnet id, group ids, and the start of the description up to that name | addresses, DNS names, MAC address, tags, the rest of the description, every other field; nothing at all while the flag is off |
| Load balancer | the load balancer object and its links | listeners and listener rules (not collected), any secret-named field or secret-shaped value |
| Shield | subscription status and dates, protection id, name, protected resource, automatic response status | any secret-named field or secret-shaped value |
| Direct Connect connection or LAG (KEEP-list, never plain) | id, name, state, location, bandwidth, owner account, region, LAG id and circuits, VLAN, AWS device name, tags | `macSecKeys` (MACsec CKN and secret ARN), `encryptionMode`, LOA content, every other field |
| Direct Connect virtual interface (KEEP-list, never plain) | id, name, type, state, connection id, VLAN, owner account, region, gateway ids (virtual private, Direct Connect), ASNs, address family, peer addresses, BGP state, advertised prefixes of a public interface, tags | `authKey` on the interface AND on every `bgpPeers[]` entry (BGP password), customer router configuration, every other field |
| Direct Connect gateway (KEEP-list) | id, name, state, Amazon-side ASN, owner account, tags; association id, state, associated gateway id, type, owner, region, allowed prefixes; associated Cloud WAN network id and owner | any secret-named field or secret-shaped value |


### Public naming

Names in code, config defaults, comments, docs, examples, and commits never
identify a person, employer, team, internal hostname, real account id, or
private deployment. Use placeholders such as `111111111111` and
`example.com`. Real values belong in an uncommitted `.env`. Collected data
(`.local/`, dumps) never goes in a commit.

Two exceptions. The project's own home (`github.com/kladostack/kladograph`,
`ghcr.io/kladostack/`) is named wherever it is needed. `NOTICE` and the
Contributor License Agreement name the copyright holder, and no other file does.

### Versions

CI owns every version field (`scripts/version.py`). Never edit one by hand,
and never write a release number in a doc command. A pinned install writes
`<version>`. A pull request carries one label, `release:patch`,
`release:minor`, or `release:major`.

### Generated files

`doc/install/helm/README.md` and the chart README are generated by
`deploy/helm/helm-docs.sh` from the templates and the `# --` comments in
`values.yaml`. Never edit them. Every value gets a `# --` comment.

### Shared code and provider code

- Decide first whether a change is shared or belongs to one provider.
- Provider code lives in `backend/collector/<provider>/` and
  `frontend/src/providers/<provider>/`. Shared files never name a provider's
  resources, and optimizing one provider never edits another's module.
- Labels and `REL_*` constants live in that provider's schema module, merged
  into `NODE_ID_KEYS` by `backend/common/schema.py`. Use the constants, never
  type strings.
- The writer stamps `provider` on every node and edge. It is a filter, not
  identity, and labels keep the resource's own name (`Vpc`, not `AWSVpc`).

### Contracts

- The graph JSON shape, node labels, id keys, and Helm and config keys are
  public contracts. Change them only when the change is asked for.
- Every write is `MERGE` on the label's id key, safe to re-run. Internal
  properties start with `_` and are stripped by the API.
- Pruning removes only the scanning account's stale rows. A failed call calls
  `topo.mark_incomplete`, and that account is not pruned. A denied call calls
  `topo.mark_denied`, and only the sections it feeds keep their old rows. The
  exception is a part in `OPTIONAL_PARTS`, today Direct Connect. A denied call
  there calls `topo.mark_optional_denied`, and its old rows are pruned.
  With `COLLECT_DIRECT_CONNECT` off, `graph_writer.remove_parts` removes them
  for every account.
- A new AWS call gets its action in `ACTIONS`, its section in `_part`, and the
  sections built from its answer in `KEPT_WITH`, or its part in `OPTIONAL_PARTS`
  (`backend/collector/aws/permissions.py`). A call made only with
  `COLLECT_SECURITY_RULES` goes in `SECURITY_RULE_ACTIONS` instead.
- Every settings write stays under `/settings/`, and nothing the map needs to
  read is there.
- A node that belongs in a container and has none is never rendered.

### Tests

- Never lower a coverage floor to pass.
- Integration and e2e tests wipe their database. They only run against a
  throwaway Memgraph, never a shared one.
- E2E tests import `test` from `frontend/e2e/fixtures.ts`, read the map
  through `MapCanvas`, and wait with `expect` or `expect.poll`, never
  `waitForTimeout`.

### Docs

Docs change in the same change as the behaviour. A feature that ships is
documented as supported in that change, and no page still calls it planned or a
preview.
[CONTRIBUTING.md](CONTRIBUTING.md#documentation) lists which page each kind of
change updates, and the writing rules that `scripts/check_doc_style.py`
enforces. Pages for everyone have no file paths, class names, or code.

### Code style

- Small slices. One change is one boundary: one behaviour fix, one module
  move, or one provider's schema.
- Comments are short and explain intent or a non-obvious trade-off.
- Match the patterns already in the file.
- Behaviour that varies by tier, level, event, or view is a typed rule table
  in the provider module, read through one helper, never a branch on a label
  or a title. `frontend/src/providers/aws/litRules.ts` is the reference.
- Hover never changes geometry. Hover and selection are colour only.

## Further reading

- [Developer guide](doc/developer-guide/README.md): architecture, collector,
  frontend, testing, CI and releases.
- [Glossary](doc/developer-guide/glossary.md): the names used in code, docs,
  and reviews.
- [Graph schema](doc/developer-guide/schema.md).
