# Local development

Run every part from a checkout, in local mode, to change and try the code.
To run released images instead, use [Docker Compose](../install/docker-compose.md).

## Requirements

- Python 3.11 or later, and [uv](https://docs.astral.sh/uv/).
- Node.js 24 and npm. CI and the image use Node.js 24.
- Docker or Podman, for Memgraph and for the Helm docs generator.
- AWS profiles in `~/.aws` for the accounts you collect. With the fake sample
  data below, you need no AWS at all.

## 1. Start Memgraph

```bash
docker run -d -p 7687:7687 --name memgraph memgraph/memgraph:3.13.2
# or run it in your local Kubernetes cluster and use a port forward
```

## 2. Set up the backend

```bash
cd backend
uv sync
cp .env.example .env      # every setting, commented; see Configuration
```

`uv run` uses `backend/.venv`, so you never activate it. Settings come from
the environment or `backend/.env`. The user settings are in
[Configuration](../operator-manual/configuration.md), and the ones for a run from source are under [Start the API and the map](#5-start-the-api-and-the-map).

## 3. List the accounts

The collector reads `accounts.yaml` from the folder it runs in, which is
`backend/accounts.yaml` when run from `backend/`. The file is gitignored, so
your real ids never reach a commit.

```yaml
- "111111111111"
- "222222222222"
# add one line per account
```

To keep the list elsewhere, set `ACCOUNTS_FILE`. For example,
`ACCOUNTS_FILE=../.local/accounts.yaml` works, and `.local/` is gitignored
too.

## 4. Collect

```bash
uv run python -m collector --once          # one cycle, then exit
uv run python -m collector                 # every SCAN_INTERVAL_SECONDS, 0 waits for Collect now
```

Sign in as described in [AWS access](../install/aws-access.md#local-mode).
While a cycle waits for an SSO sign-in, the link is in the log and in the map.
`~/.aws` is only read. The collector's own SSO cache is
`~/.cache/kladograph/sso`.

| Flag | What it does |
|---|---|
| `--once` | Runs one `scan` cycle, then exits |
| `--dump` | Runs one `dump` cycle. It writes sample files to `SAMPLES_DIR`, by default `.local/aws-resource-samples` in the working folder, and opens no database |
| `--feed-local --reset` | Writes the graph from the sample files of every listed account, and removes what the files no longer have. It calls no AWS |
| `--feed-local --update` | The same, but only adds and updates |
| `--local`, `--server` | Override `DEPLOY_MODE` |
| no flag | Runs a `scan` every `SCAN_INTERVAL_SECONDS`, or on **Collect now** in the map |

`--feed-local` stops before writing anything when a listed account has no
sample files.

## 5. Start the API and the map

```bash
cd backend && uv run python -m uvicorn api.main:app --reload --port 8000
cd frontend && npm install && npm run dev
```

Open `http://localhost:5173`. Vite forwards `/api/*` to `127.0.0.1:8000`.
A backend change shows on the map after the next collection. A frontend
change reloads by itself.

A source run reads its settings from `backend/.env`. These defaults suit a
run from source only. Helm and Docker Compose set their own, as listed in
[Configuration](../operator-manual/configuration.md#set-for-you).

| Variable | Default | Description |
|---|---|---|
| `MEMGRAPH_URI` | `bolt://localhost:7687` | Memgraph on your machine |
| `API_HOST`, `API_PORT` | `0.0.0.0`, `8000` | Where the API listens |
| `CORS_ORIGINS` | `http://localhost:5173` | Browser origins allowed to call the API directly. Only needed when the browser calls the API without the Vite or nginx proxy |
| `ACCOUNTS_FILE` | `accounts.yaml` in the working folder | The account list |
| `SAMPLES_DIR` | `.local/aws-resource-samples` in the working folder | Where `--dump` writes and `--feed-local` reads |
| `AWS_SSO_CACHE_DIR` | `~/.cache/kladograph/sso` | The collector's own SSO cache |

The dump and feed flags run from a source checkout only. An install collects
into the map and has no review step. The user steps are in
[Review what is collected](../operator-manual/review-collected-data.md).

## Data without AWS

`backend/scripts/gen_fake_samples.py` writes fake sample files in the dump
format. It builds two hub accounts that own the transit gateways, and 56
platform accounts that share them. One more account has no transit gateway.
Its VPCs are peered, a VPN gateway is attached to one of them, and it holds
one of each ingress kind. All their ids start with `99999`.

```bash
cd backend
uv run python scripts/gen_fake_samples.py --prefix example --seed 42 --write-accounts
uv run python -m collector --feed-local --reset
```

To fill a throwaway database in one step, with nothing written to `.local/`
or to your account list, use the seed script that the end-to-end tests use.
It deletes everything in that database first.

```bash
uv run python scripts/seed_fake_db.py --uri bolt://localhost:7689 --wipe
```

The fake accounts have Direct Connect. To see the map without it, turn it off for
one feed, and run the same command without the variable to bring it back:

```bash
COLLECT_DIRECT_CONNECT=false uv run python -m collector --feed-local --reset
```

Use `--reset`, because `--update` removes nothing. The seed script has
`--no-direct-connect` for the same purpose.

The samples also hold Network ACLs, Security Groups, and prefix lists, which are off by
default. Turn them on for a feed like this:

```bash
COLLECT_SECURITY_RULES=true uv run python -m collector --feed-local --reset
```

Only the feed needs the variable, not the API. The seed script has `--security-rules`. The accounts
`example-kfx-*` have the longest rule sets. Every Subnet there has a Network ACL and
three Security Groups with more than 10 rules, prefix lists, and more than 5 kinds of
resource in each group.

`--write-accounts` replaces the `99999` ids in `ACCOUNTS_FILE` and keeps the
others. Without it, the ids are printed. The previous `99999` files are
removed first.

## Reset the database

```bash
docker rm -f memgraph
docker run -d -p 7687:7687 --name memgraph memgraph/memgraph:3.13.2
```

This also deletes filters, IP pools, and reservations. To keep them, delete
only the topology. Open `docker exec -it memgraph mgconsole` and run:

```cypher
MATCH (n) WHERE NONE(l IN labels(n) WHERE l IN ['_FilterCategory','_IpamPool','_IpamReservation','_Meta']) DETACH DELETE n;
```

## Next

- Run the tests in [Testing](testing/README.md) before you open a pull request.
- Read the [Code architecture](architecture.md) to see where things live.
