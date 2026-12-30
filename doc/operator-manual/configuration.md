# Configuration

Every setting is an environment variable of the collector or the API. You do
not set the variables yourself. Helm sets them from its values, and Docker
Compose from its own variables, both shown in the tables below.

## Account list

The account list is a YAML list of the 12-digit ids to collect, one quoted id
per line, and nothing else:

```yaml
- "111111111111"
- "222222222222"
# add one line per account
```

- Quote the ids, so an id with a leading zero stays text.
- The order does not matter. Owners of shared Transit Gateways are always
  collected first.
- The collector reads the list again every cycle.
- The list is required in server mode. In local mode, without a list or
  with a list that holds no ids, the collector collects the account of `AWS_PROFILE` or of the default profile.
  With neither, it collects every account in your AWS config. See
  [AWS access](../install/aws-access.md#how-each-account-finds-its-profile).

| Install | Where the list goes |
|---|---|
| Helm | `accounts` in the values. A list that Helm does not manage is [also possible](../install/helm/README.md#optional-list-outside-helm) |
| Docker Compose | `deploy/config/accounts.yaml` |

## Collector

| Variable | Helm value | Default | Description |
|---|---|---|---|
| `DEPLOY_MODE` | `deployMode` | `server` in Helm, `local` in Compose | Where AWS credentials come from. See [AWS access](../install/aws-access.md) |
| `SCAN_INTERVAL_SECONDS` | `collector.intervalSeconds` | `10800` | Seconds between collections. The first collection runs at start. `0` means manual, so the collector waits for **Collect now** in the map. With an interval set, the map can still switch to manual. See [Force a new collection](troubleshooting.md#force-a-new-collection) |
| `AWS_REGIONS` | `aws.regions` | `eu-central-1` | Regions to collect in every account. Comma-separated in Compose |
| `COLLECT_SECURITY_RULES` | `collector.securityRules` | `false` | Also collect Network ACLs and Security Groups with their rules, and the prefix lists those rules name. The read-only role needs [one more policy](../install/aws-access.md#network-acls-and-security-groups) for it. Turned off again, the next collection removes them from the database |
| `COLLECT_DIRECT_CONNECT` | `collector.directConnect` | `true` | Collect Direct Connect circuits, virtual interfaces, and Gateways. Its [permissions are optional](../install/aws-access.md#direct-connect). With `false`, none of its calls is made and the map has no Direct Connect table. Turned off, the next collection removes them from the database. [Turn it off](../install/aws-access.md#turn-it-off) has an example |
| `AWS_ROLE_NAME` | `aws.roleName` | `NetworkMapReadOnly` | Server mode. The read-only role assumed in every account. Empty for web identity, which reads only the account of the service account's role. See [AWS access](../install/aws-access.md#server-mode) |
| `AWS_PROFILE` | `aws.profile` | empty | Local mode with no account list. The profile whose account is collected |
| `AWS_SSO_LOGIN_WAIT_SECONDS` | `aws.ssoLoginWaitSeconds` | `600` | Local mode. Seconds a cycle waits for a [sign-in from the map](../install/aws-access.md#sign-in-from-the-map). `0` turns it off |
| `ACCOUNT_ALIASES` | `collector.extraEnv` | empty | Display names for accounts whose alias cannot be read, as comma-separated `id:name` pairs such as `111111111111:example-account` |

## API

| Variable | Helm value | Default | Description |
|---|---|---|---|
| `SETTINGS_WRITES` | `api.settingsWrites` | `true`. In Helm, `false` while the map may be exposed without oauth2-proxy, as explained in [Who can change settings](security.md#who-can-change-settings) | Allow changes to filters, IP pools, and reservations. With `false`, every `/api/settings/` path answers 403 and the settings open read only. See [Who can change settings](security.md#who-can-change-settings) |

## Database

| Variable | Helm value | Default | Description |
|---|---|---|---|
| `MEMGRAPH_USERNAME`, `MEMGRAPH_PASSWORD` | `memgraph.existingSecret` | empty | Memgraph login. Empty for none |
| `MEMGRAPH_QUERY_TIMEOUT_SECONDS` | `memgraph.queryTimeoutSeconds` | `300` | Seconds a single query may take. `0` uses the server limit |

## Set for you

The install connects the parts and sets these itself. They are listed so
you can recognise them in a pod or a container, not to be changed.

| Variable | Helm | Docker Compose | What it is |
|---|---|---|---|
| `MEMGRAPH_URI` | `bolt://kladograph-memgraph:7687`, the bundled Memgraph's Service, or `memgraph.uri` for your own | `bolt://memgraph:7687`, the `memgraph` service | Memgraph's address, used by the collector and the API |
| `API_UPSTREAM` | `http://kladograph-api:8000`, the API's Service | `http://api:8000`, the `api` service | Where the map forwards `/api/*` |
| `ACCOUNTS_FILE` | `/config/accounts.yaml`, from the ConfigMap | `/config/accounts.yaml`, from `deploy/config/` | The account list |
| `AWS_SSO_CACHE_DIR` | `/data/sso-cache`, a volume | `/data/sso-cache`, the `sso-cache` volume | Local mode. The collector's own SSO token cache. `~/.aws` is only read |
| `SAMPLES_DIR` | `/data/samples`, a volume | `/data/samples`, the `samples` volume or `SAMPLES_HOST_DIR` | The files of the review modes |
