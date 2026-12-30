# Integration tests

Integration tests run the backend's real code against a real Memgraph. The
collector writes the fake accounts into the database, and the tests check
what landed there and what the API serves. They catch what unit tests
cannot, such as a Cypher query Memgraph rejects, or a prune that removes
another account's rows.

**They delete everything in their database.** Use a throwaway container
only, never the Memgraph you develop with.

## Run them

The short way, from the repository root, starts and removes the container
for you:

```bash
scripts/run-tests.sh integration
```

Step by step, by hand:

1. Start a throwaway Memgraph on its own port, 7688, so your own database on
   7687 is safe:

   ```bash
   docker run -d --rm -p 7688:7687 --name memgraph-it memgraph/memgraph:3.13.2
   ```

2. Run the integration tests:

   ```bash
   cd backend
   INTEGRATION_MEMGRAPH_URI=bolt://localhost:7688 uv run pytest -m integration
   ```

3. Or run the unit and integration tests together, with coverage, as CI does:

   ```bash
   INTEGRATION_MEMGRAPH_URI=bolt://localhost:7688 uv run pytest -m "integration or not integration" --cov --cov-fail-under=80
   ```

4. Remove the container:

   ```bash
   docker rm -f memgraph-it
   ```

With Podman, write `podman` in place of `docker`.

A plain `uv run pytest` skips these tests. They run only with `-m integration`,
and only when `INTEGRATION_MEMGRAPH_URI` is set, so no test can reach a
database by accident.

## What they check

The tests generate the fake sample files with
`backend/scripts/gen_fake_samples.py` into a temporary folder, then feed six
of the fake accounts. Those are both hub accounts, three accounts the Transit
Gateways are shared into, and the account with no Transit Gateway.

| File | What it checks |
|---|---|
| `test_feed_pipeline.py` | Every account is written and stamped with `provider`, `_owningAccount`, and `_lastRun`. Shared Transit Gateways get one copy per account. A second feed changes nothing. A reset prunes only its own account and keeps the shared regions. An update prunes nothing |
| `test_section_prune.py` | A denied call keeps the old rows of its own scan section and the links built from it, and the rest is pruned. A denied Direct Connect call keeps nothing of its part. Any other failure prunes nothing |
| `test_security_rules.py` | Network ACLs and security groups go when the setting is turned off and stay after a denied call. `/graph` leaves security groups out and counts them, and `/aws/security-groups` serves one VPC's groups |
| `test_direct_connect.py` | Turning `COLLECT_DIRECT_CONNECT` off leaves the database as if there never was any Direct Connect, and turning it on again brings all of it back |
| `test_secret_canaries.py` | Marker secrets in stubbed AWS responses show up nowhere after a scan, a dump, and a feed at DEBUG. It searches the sample files, the whole database, every GET of the API, and the log |
| `test_api_graph.py` | `/health`, the `/graph` shape with no internal properties or settings nodes, `/expand/{id}`, and `/collector/status` |
| `test_settings_roundtrip.py` | Filters, IP pools, and reservations through `/settings/`, unique names, the default category that cannot be deleted, and settings that survive a feed |

## Add a test

Put a `test_*.py` file in `backend/tests/integration/`. Every test there is
marked `integration` by its `conftest.py`. Use one of its fixtures.

| Fixture | Gives you |
|---|---|
| `db` | An empty database with its schema, and the settings pointed at the fake sample files |
| `fed` | The same database with the six accounts fed |

The `conftest.py` also has `feed()` to feed accounts again and `count()` to
run a counting query. The account ids are constants there, such as `HUB_EU`
and `EU_DEV`.

```python
from .conftest import EU_DEV, count

def test_the_platform_account_has_its_vpcs(fed) -> None:
    assert count("MATCH (v:Vpc {_owningAccount: $a}) RETURN count(v) AS c", a=EU_DEV) > 0
```

## When it fails

| Message | Cause | Fix |
|---|---|---|
| `INTEGRATION_MEMGRAPH_URI is not set`, tests skipped | The variable is missing | Set it as in step 2 |
| `ServiceUnavailable` | No database on that port | Start the container, step 1, and wait a few seconds |
| `Bind for 0.0.0.0:7688 failed` | The port is in use | Remove the old container with `docker rm -f memgraph-it`, or use another port |
| `Required test coverage of 80% not reached` | New code has no test | Add the test |
