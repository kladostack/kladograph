# Testing

Everything about testing Kladograph is in this section. Start
here, then open the page for the kind of test you need.

## The kinds of tests

| Kind | What it proves | Needs | Page |
|---|---|---|---|
| Unit | One function or module does the right thing, with every outside call replaced | Nothing but the code | [Unit tests](unit-tests.md) |
| Integration | The collector's writer and the API work against a real Memgraph | A throwaway Memgraph | [Integration tests](integration-tests.md) |
| End-to-end | The production build works in a real browser against the real API and database | A throwaway Memgraph, a browser | [End-to-end tests](e2e-tests.md) |
| Checks | The chart, the version fields, the documentation, and the workflow follow their rules | Helm, Docker or Podman for some | [Other checks](other-checks.md) |

Unit and integration tests report coverage, and CI fails when it drops under
a floor. [Unit tests](unit-tests.md#coverage) explains the floors.

## Run everything with one command

From the repository root:

```bash
scripts/run-tests.sh
```

It runs the checks, the unit tests, the integration tests, and the
end-to-end tests in that order, the way CI runs them, and stops at the first
failure. Each database suite starts its own Memgraph container, wipes it, and
removes it when the script ends. Your own Memgraph on port 7687 is never
touched.

Run one part, or several, by name:

```bash
scripts/run-tests.sh unit              # about 30 seconds
scripts/run-tests.sh integration       # about 1 minute
scripts/run-tests.sh e2e               # about 3 minutes, the first run downloads a browser
scripts/run-tests.sh checks
scripts/run-tests.sh unit integration
```

### What you need installed

| Tool | For | Check |
|---|---|---|
| uv | the backend | `uv --version` |
| Node.js 24 | the frontend | `node --version` |
| Docker or Podman | the throwaway Memgraph of the integration and end-to-end tests | `docker info` or `podman info` |
| Python 3.11 or newer | the version and documentation checks | `python3 --version` |
| Helm | the chart checks only | `helm version` |

The script uses Docker when its daemon is running, and Podman otherwise. Set
`CONTAINER_TOOL=podman` to choose. The end-to-end tests download their
browser, Chromium, the first time.

## Which tests to run for a change

| You changed | Run |
|---|---|
| The collector, the writer, or `common/` | `scripts/run-tests.sh unit integration` |
| The API | `scripts/run-tests.sh unit integration e2e` |
| The map, a view, or anything under `frontend/src/` | `scripts/run-tests.sh unit e2e` |
| The Helm chart or its values | The chart checks in [Other checks](other-checks.md#helm-chart) |
| Documentation | `scripts/run-tests.sh checks` |
| The workflow | The workflow lint in [Other checks](other-checks.md#workflow) |

When in doubt, run everything. CI runs everything on every pull request.

## In CI

Every pull request and every merge runs these jobs in parallel. Nothing is
published until all of them pass.

| CI job | What it runs | Local equivalent |
|---|---|---|
| `backend-tests` | Backend unit tests with coverage | `scripts/run-tests.sh unit` |
| `frontend-tests` | Type check, frontend unit tests with coverage, the production build | `scripts/run-tests.sh unit` |
| `backend-integration` | Backend unit and integration tests together, with coverage | `scripts/run-tests.sh integration` |
| `e2e` | The end-to-end tests | `scripts/run-tests.sh e2e` |
| `chart-lint` | The chart, versions, documentation, and generated Helm docs | `scripts/run-tests.sh checks`, plus the chart checks |

Each job writes its coverage table to the run summary. Coverage reports, and
the end-to-end report when a test fails, are kept as run artifacts.
[CI and releases](../ci-and-releases.md) explains the rest of the pipeline.

## Rules for every test

- **Never real data.** Tests use the fake accounts, whose ids start with
  `99999`, and obvious placeholders such as `111111111111`,
  `example.invalid`, and `placeholder-...`. Never a real account id, name,
  hostname, or token.
- **Never your database.** A test that writes to Memgraph runs only against
  a database named by `INTEGRATION_MEMGRAPH_URI` or `E2E_MEMGRAPH_URI`, and
  wipes it. Point those at a throwaway container only.
- **Never lower a coverage floor to make a change pass.** Add the missing
  test instead. Raise a floor when coverage has gone up.
- **A bug fix comes with a test** that fails without the fix.

## Pages in this section

| Page | What it covers |
|---|---|
| [Unit tests](unit-tests.md) | Backend and frontend unit tests, coverage, and how to add a test |
| [Integration tests](integration-tests.md) | The backend against a real Memgraph |
| [End-to-end tests](e2e-tests.md) | The whole stack in a browser, step by step, debugging, and writing a test |
| [Other checks](other-checks.md) | The Helm chart, versions, documentation, images, and the workflow |
