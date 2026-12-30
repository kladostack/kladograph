# Install with Docker Compose

Docker Compose runs all four parts on one machine. They are Memgraph, the
collector, the API, and the map. Compose uses local mode by default, with the
AWS profiles already on that machine.

## Requirements

- Docker with Compose v2, or Podman 4 or later with `podman compose`.
- Git, to get the Compose file.
- AWS access. In local mode, that is your AWS profiles in `~/.aws`. Server
  mode needs the host's own IAM identity, as explained in
  [What does not work](#what-does-not-work).
- Free ports on `127.0.0.1`, which are 8080 for the map and 7687 for
  Memgraph.

## How it works

| Service | Notes |
|---|---|
| `memgraph` | Memgraph 3.13.2 on `127.0.0.1:7687`, with its data in the `memgraph-data` volume |
| `collector` | Runs as your user, set by `KLADOGRAPH_UID` and `KLADOGRAPH_GID`, so it can read `~/.aws`. It mounts that folder **read only**, and keeps SSO sign-ins in its own `sso-cache` volume. It reads the account list from `deploy/config/accounts.yaml` |
| `api` | Reads the graph |
| `frontend` | The map, on `http://localhost:8080` |

The services reach each other by their Compose service names. The collector
and the API connect to `bolt://memgraph:7687`, and the map forwards `/api/*`
to `http://api:8000`. Compose sets these for you.

## Install

1. Get the Compose file:

   ```bash
   git clone https://github.com/kladostack/kladograph.git
   cd kladograph
   ```

2. Optional in local mode. Create `deploy/config/accounts.yaml` with the
   ids of the accounts to collect, one quoted id per line. The file is not
   committed.

   ```yaml
   - "111111111111"
   - "222222222222"
   # add one line per account
   ```

   Without the file, or with no ids in it, local mode collects only the
   account of `AWS_PROFILE` when you set it. Otherwise it collects the
   account of your default profile, or every account in your AWS config
   when the default profile has no credentials. See
   [AWS access](aws-access.md#how-each-account-finds-its-profile).

   **Warning.** Docker Compose passes `AWS_PROFILE` from your shell or from
   `.env` to the collector. If it is set there for other work and you list no
   accounts, only that one account is collected. The map then shows
   **Only one account collected** under **Info**. List the accounts, or start
   the stack with the variable empty:

   ```bash
   AWS_PROFILE= KLADOGRAPH_UID=$(id -u) KLADOGRAPH_GID=$(id -g) docker compose up -d
   ```

3. Start the stack. It runs the latest release, never a dev build:

   ```bash
   KLADOGRAPH_UID=$(id -u) KLADOGRAPH_GID=$(id -g) docker compose up -d
   ```

   To stay on one release, set `KLADOGRAPH_VERSION` to its number from the
   [releases page](https://github.com/kladostack/kladograph/releases).
   It picks both images, because the backend and the map are released
   together:

   ```bash
   KLADOGRAPH_VERSION=<version> KLADOGRAPH_UID=$(id -u) KLADOGRAPH_GID=$(id -g) docker compose up -d
   ```

   To build the images from the checkout instead, tag the build `dev` so it
   never replaces a released image:

   ```bash
   KLADOGRAPH_VERSION=dev KLADOGRAPH_UID=$(id -u) KLADOGRAPH_GID=$(id -g) docker compose up --build -d
   ```

4. Open `http://localhost:8080`. The first collection starts at once. If an
   SSO session needs a sign-in, the map asks for it. See
   [Sign-in from the map](aws-access.md#sign-in-from-the-map).

## Configuration

Set these in the shell, or in a `.env` file next to `docker-compose.yaml`:

| Variable | Default | Description |
|---|---|---|
| `KLADOGRAPH_UID`, `KLADOGRAPH_GID` | `1000` | The user and group the collector runs as. It must be able to read `~/.aws`. Set them with `$(id -u)` and `$(id -g)`. |
| `AWS_CONFIG_DIR` | `~/.aws` | The AWS config folder, mounted read only into the collector. |
| `AWS_REGIONS` | `eu-central-1` | Comma-separated regions to collect. |
| `AWS_PROFILE` | empty | Local mode with no account list, or one with no ids. The only profile whose account is collected. |
| `AWS_SSO_LOGIN_WAIT_SECONDS` | `600` | Seconds a cycle waits for a sign-in from the map. `0` turns it off. |
| `DEPLOY_MODE` | `local` | `local` or `server`. [AWS access](aws-access.md) explains both. |
| `AWS_ROLE_NAME` | `NetworkMapReadOnly` | Server mode. The read-only role assumed in every account. Set it empty to read only the account of the collector's own role. |
| `SCAN_INTERVAL_SECONDS` | `10800` | Seconds between collections. `0` means manual, so the collector waits for **Collect now** in the map. |
| `COLLECT_SECURITY_RULES` | `false` | `true` also collects Network ACLs and Security Groups with their rules. It needs [more permissions](aws-access.md#network-acls-and-security-groups). |
| `COLLECT_DIRECT_CONNECT` | `true` | `false` leaves Direct Connect out of the collection and the map. Its [permissions](aws-access.md#direct-connect) are optional. |
| `KLADOGRAPH_VERSION` | `latest` | The release to run, for both images. `dev` with `--build` builds from the checkout. |
| `KLADOGRAPH_REGISTRY` | `ghcr.io/kladostack` | Where both images are pulled from. Set it to your registry mirror or proxy. |

The account list is read again every cycle. Edit
`deploy/config/accounts.yaml`, and the next cycle uses it without a restart.

## Examples

Several regions and a pinned release, in a `.env` file:

```bash
KLADOGRAPH_VERSION=<version>
AWS_REGIONS=eu-central-1,us-east-1
SCAN_INTERVAL_SECONDS=900
```

Without Direct Connect, in the same file. The next collection removes what was
stored of it:

```bash
COLLECT_DIRECT_CONNECT=false
```

To read what the collector stores before the map shows it, run the review
from a source checkout, as in
[Review what is collected](../operator-manual/review-collected-data.md).

**Rootless Podman.** Add `userns_mode: keep-id` to the `collector` service so
it runs as you. On an SELinux host, also add `:z` to the collector's volumes.

## Upgrade and remove

With the latest release, pull the new images and restart. With a pinned
release, set `KLADOGRAPH_VERSION` to the new number first.

```bash
docker compose pull
KLADOGRAPH_UID=$(id -u) KLADOGRAPH_GID=$(id -g) docker compose up -d

docker compose down        # stop; keeps the database and caches
docker compose down -v     # stop and delete the volumes
```

## What does not work

| Combination | Why |
|---|---|
| Server mode on a laptop | Server mode assumes the read-only role from the machine's own IAM identity, and a laptop has none. Use local mode. Server mode works on an EC2 host with an instance role. Set the instance's metadata hop limit to 2, so a container can reach it |
| `~/.aws` not readable by `KLADOGRAPH_UID` | The collector runs as `KLADOGRAPH_UID`. Set it to your user id with `KLADOGRAPH_UID=$(id -u)` |
| Several machines | Compose runs on one machine. Use [Helm](helm/README.md) for a cluster |
