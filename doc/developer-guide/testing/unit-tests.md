# Unit tests

Unit tests check one function or module at a time. They need no database, no
AWS, and no browser, and they run in seconds. Run them before every push.

## Backend

```bash
cd backend
uv sync
uv run pytest
```

The tests are in `backend/tests/`. Database calls are replaced, AWS responses
are stubbed with botocore's `Stubber`, and AWS config files are written to a
temporary folder.

| Area | Tests |
|---|---|
| Account list, sessions, owner-first runs | `test_accounts.py`, `test_account_run.py` |
| Sign-in from the map, the collector's SSO cache | `test_sso_login.py`, `test_sso_cache.py` |
| Collector status | `test_collector_status.py` |
| Sample files, dump and feed, the stored-field keep-lists | `test_sample_dump.py`, `test_feed_local.py`, `test_sample_fields.py` |
| Secrets that are never parsed, logged, or asked for in an IAM policy | `test_response_filter.py`, `test_secret_canaries.py`, `test_logging.py` |
| Network ACLs and security groups, on and off, and with a denied call | `test_security_rules.py` |
| Direct Connect, one test per way to connect, the setting, denied calls, and the fake items against botocore's model | `test_direct_connect.py` |
| Schema, graph writes, settings | `test_schema.py`, `test_topology.py`, `test_filters.py`, `test_ipam_*.py` |

Useful options:

```bash
uv run pytest tests/test_topology.py          # one file
uv run pytest -k prune                        # tests whose name contains "prune"
uv run pytest -x                              # stop at the first failure
```

To add a test, put a `test_*.py` file in `backend/tests/`, or a
`test_*` function in the matching file. pytest finds it by itself.

## Frontend

```bash
cd frontend
npm ci
npx tsc --noEmit
npm test
```

The tests are the `*.test.ts` files next to the code in `frontend/src/`. They
test the map's logic, not the screen. They cover turning the graph into map
elements, the layout, what a hover or a click lights, the Direct Connect table
and its moving traffic, how pointer moves are held back, the account filters,
the account tree and IPAM models, address math, the toolbar notices, and the collection control's states.
They run with Node's own test runner, so there is no test framework to learn.
A test file looks like this:

```ts
import assert from "node:assert/strict";
import { test } from "node:test";

import { cidrSize, overlaps, parseCidr } from "./cidr.ts";

test("a /24 holds 256 addresses", () => {
  assert.equal(cidrSize(24), 256);
});

test("a subnet overlaps the VPC range that holds it", () => {
  assert.ok(overlaps(parseCidr("10.0.0.0/16")!, parseCidr("10.0.4.0/24")!));
});
```

`frontend/scripts/run-overview-walk-test.mjs` bundles the listed test files
with esbuild and runs them. **A new test file must be added to the list in
that script**, or it never runs.

The React components that draw the screen have no unit tests. The
[end-to-end tests](e2e-tests.md) cover them in a real browser.

## Coverage

Coverage is how much of the code the tests run. CI fails when it drops under
a floor.

```bash
cd backend
uv run pytest --cov                     # a table in the terminal, with missing lines
uv run pytest --cov --cov-report=html   # then open htmlcov/index.html
```

```bash
cd frontend
npm run test:coverage                   # a table in the terminal, and coverage/lcov.info
```

| Suite | Measures | Floor | Set in |
|---|---|---|---|
| Backend unit | `api/`, `collector/`, `common/`, lines and branches | 75% | `fail_under` in `backend/pyproject.toml` |
| Backend unit and integration | The same | 80% | `--cov-fail-under` in the `backend-integration` CI job and in `scripts/run-tests.sh` |
| Frontend unit | The `src/` files the tests load | 80% lines, 80% branches, 90% functions | `COVERAGE_MIN` in `frontend/scripts/run-overview-walk-test.mjs` |

Frontend coverage counts only the files a test loads, so a file with no test
is not in the table at all. That is why the components are tested end to end
instead.

When coverage goes up for good, raise the floor in the same pull request.
Never lower a floor to make a change pass.
