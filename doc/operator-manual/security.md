# Security

## AWS access is read only

- The collector makes describe, list, and get calls only. The read-only
  role's policy has no write permission. It is
  [`deploy/iam/read-only-role-permissions.json`](../../deploy/iam/read-only-role-permissions.json).
- The only other AWS calls are for the IAM Identity Center sign-in started
  from the map in local mode. They register a client, start a device
  authorization, and create a token. They change nothing in your accounts.
- Server mode stores no credentials. The collector role assumes the read-only
  role, and those sessions refresh themselves.

## Your AWS folder is never changed

In local mode `~/.aws` is mounted read only. The collector reads your
profiles and your SSO tokens. The tokens it gets itself, from sign-ins in the
map and from refreshes, stay in its own cache, set by `AWS_SSO_CACHE_DIR`. In
Helm and Docker Compose that cache is a volume. Delete the volume to remove
them.

## What is stored, and what is never stored

The map is a network map. It stores what a resource is, its state, and what
it connects to. It never stores how a policy or an authentication works. The
rules of Network ACLs and Security Groups are stored only when you turn them on.

- **Never stored or shown.** The database, the API, the map, the logs, and
  sample files never hold passwords, keys, tokens, VPN pre-shared keys and
  device configurations, Direct Connect BGP passwords, MACsec keys, and router
  configurations, WAF rule contents, CloudFront origin headers,
  API Gateway policies, authorizers, stage variables, or endpoint policies.
- **Direct Connect.** AWS sends the BGP password and the router configuration in
  the same answer as the virtual interface, and has no call without them. The
  collector picks out the listed fields only, and never logs an answer. So the
  password is in the collector's memory for a moment, inside the raw answer, and
  nowhere else. To avoid that too, leave
  [one permission](../install/aws-access.md#without-the-permissions) out.
- **Stored only when you turn it on.** With `COLLECT_SECURITY_RULES`, the
  database holds the rules of Network ACLs and Security Groups, and the ranges of
  the prefix lists those rules name. It also holds which resources use a group,
  as the interface id and the resource's kind and name. The interface's
  addresses, DNS names, MAC address, and tags are never stored. Anyone who can
  open the map can read these rules, so put a
  [login](../install/authentication.md) in front of a shared map first. It is off
  by default, and turning it off removes the data at the next collection.
- **Sign-in from the map.** The window shows the SSO session's name, the
  sign-in link, and its code, never a token.
- **Files of the review.** They hold account ids, names, and addresses.
  Treat them as internal data. [Review what is collected](review-collected-data.md)
  shows how to read them before anything reaches the map.

## No usage data is sent

Kladograph sends no usage data to anyone. The Memgraph database it installs
would report usage to its maker by default, so Docker Compose and the Helm
chart turn that off. If you connect your own Memgraph, its telemetry follows
your own setting.

## Signed images and chart

Every published image and chart is signed by the workflow that built it. Check
them as described in [Verify the images](../install/README.md#verify-the-images).

## Who can change settings

The map has no login of its own. On a shared cluster, put a login in front of
it, as described in [Authentication](../install/authentication.md). Everyone
who logs in can view the map and change its settings.

The map's settings include filters, IP pools, and reservations. They are
changed through `/api/settings/`, and everything else is read only. To let
only some users change settings, restrict that path at your ingress or proxy.

`SETTINGS_WRITES`, the Helm value `api.settingsWrites`, turns settings
changes off. Then every `/api/settings/` path answers 403 and the settings
open read only. The chart turns them off by itself while the map may be
exposed and oauth2-proxy is off, because nothing would stop a visitor from
changing them. The map counts as exposed when the chart's ingress is on, when
`extraObjects` holds your own route, or when the map's Service is not
`ClusterIP`. Set `api.settingsWrites: true` once your ingress or proxy restricts
`/api/settings/`.

## Kubernetes

- Only the collector pod gets a service account token. The API, the map, and
  the bundled Memgraph run without one.
- The collector, the API, and the map run as non-root users with every
  capability dropped. The collector and the API also have a read-only root
  filesystem.
- `memgraph.networkPolicy.enabled: true` adds a NetworkPolicy that lets only
  the API and the collector reach the bundled Memgraph. It takes effect where
  the cluster's network plugin enforces NetworkPolicies. It is off by
  default. An
  external Memgraph needs its own login, set with `memgraph.existingSecret`.
- The bundled Memgraph, started by `memgraph.deploy`, runs as Memgraph's own
  user. Before it starts, a short init container runs as root to hand the data
  volume to that user. Where root containers are not allowed, use an external
  Memgraph instead.
- `imagePullSecrets` references secrets you create. The chart never holds a
  registry credential.
