# End-to-end tests

End-to-end tests use the map the way a person does. They open the
production build in a real browser, Chromium, against the real API and a
real Memgraph that holds the 59 fake accounts. They click, type, and read
the screen, and they fail on any error in the browser console.

They catch what no other test can. Examples are a page that does not load,
a click that no longer fills the detail window, a view that breaks only in
the production build, or a change in the API that the map no longer reads.

**They delete everything in their database.** Use a throwaway container
only, never the Memgraph you develop with.

## How a run works

```
Playwright
 ├─ global setup ─ seeds the database: wipes it, writes the 59 fake accounts
 ├─ web server "api" ─ uvicorn on 127.0.0.1:8001, reading that database
 ├─ web server "web" ─ npm run build, then vite preview on 127.0.0.1:4174
 │                     /api on that port goes to the API
 └─ the tests ─ one Chromium page each, one test at a time
```

Playwright starts both servers, waits until they answer, runs the tests, and
stops the servers. You only start the database.

| Part | File |
|---|---|
| The servers, ports, browser, timeouts, and reports | `frontend/playwright.config.ts` |
| Database seeding | `frontend/e2e/global-setup.ts` and `frontend/e2e/seed.ts`, which run `backend/scripts/seed_fake_db.py` |
| Shared helpers and the fake data's numbers | `frontend/e2e/fixtures.ts` |
| The tests | `frontend/e2e/*.spec.ts` |

## Run them

### The short way

From the repository root:

```bash
scripts/run-tests.sh e2e
```

It starts a Memgraph container on port 7689, installs the browser if
needed, runs the tests, and removes the container.

### Step by step

1. Install the frontend's packages and the browser. Do this once, and again
   after a Playwright upgrade:

   ```bash
   cd frontend
   npm ci
   npx playwright install chromium
   ```

   On Ubuntu or Debian, `npx playwright install --with-deps chromium` also
   installs the system libraries the browser needs.

2. Install the backend's packages, which the API and the seeding use:

   ```bash
   cd backend
   uv sync
   ```

3. Start a throwaway Memgraph on its own port, 7689:

   ```bash
   docker run -d --rm -p 7689:7687 --name memgraph-e2e memgraph/memgraph:3.13.2
   ```

4. Run the tests from `frontend/`:

   ```bash
   cd frontend
   E2E_MEMGRAPH_URI=bolt://localhost:7689 npm run test:e2e
   ```

   The first lines are the seeding, then one line per test. A full run
   takes about five minutes, the production build included.

5. Remove the container when you are done:

   ```bash
   docker rm -f memgraph-e2e
   ```

With Podman, write `podman` in place of `docker`.

### Faster runs while you work

| Command | What it does |
|---|---|
| `npm run test:e2e -- e2e/settings.spec.ts` | One file |
| `npm run test:e2e -- -g "detail window"` | Tests whose name contains the text |
| `E2E_SKIP_BUILD=1 npm run test:e2e` | Reuses the last build in `dist/`. Only when the app has not changed since |
| `npm run test:e2e -- --headed` | Shows the browser while it runs |
| `npm run test:e2e:ui` | Playwright's window. Pick a test, run it, and step through each action with a screenshot |
| `npm run test:e2e:report` | The report of the last run, in your browser |

Every option goes after `--`. Every command needs `E2E_MEMGRAPH_URI` set.

### Settings

| Variable | Default | Meaning |
|---|---|---|
| `E2E_MEMGRAPH_URI` | none, required | The throwaway database. It is wiped on every run |
| `E2E_API_PORT` | `8001` | Where the test API listens |
| `E2E_WEB_PORT` | `4174` | Where the test build is served |
| `E2E_SKIP_BUILD` | unset | Set to skip `npm run build` |

The ports are not the development ports, 8000 and 5173, so a running
development stack does not get in the way.

## What they check

| File | Tests |
|---|---|
| `overview.spec.ts` | The map loads one row per Transit Gateway copy from the API, the board layer and the toolbar are drawn, a clean collection shows no errors or warnings on the **Notices** button, **Manual** enables **Collect now** and its request reaches the API, **Collect now** during a collection asks before starting over, and the search lists accounts from two characters and keeps its text on Escape |
| `overview-fit.spec.ts` | A click opens a card in place, Fit to Screen with a card open fills the lines of the lowest two tiers and keeps the top and the open card's line, opening another card is a new fit, closing gives the closed board back, a click ends the slide, and reduced motion places everything at once |
| `shortcuts.spec.ts` | The shortcuts window opens from the left menu and with ?, the number keys switch views except while typing, and the Legend opens from its icon, closes without leaving a tooltip, stays open over a reload, and lists no shortcuts |
| `detail-window.spec.ts` | The detail window moves by its icon inside a canvas that keeps its size, makes room when it rolls down, returns on a click, snaps back near its corner, cancels on Escape, moves with the arrow keys, and stays put over a selection, an expand, and a view switch |
| `empty-map.spec.ts` | The loading animation shows the progress of a first collection and gives way to the map, a lost database ends it and opens the errors once, and a load or a collector that never answers ends it too. The graph and the status are answered in the browser |
| `account-view.spec.ts` | A search pick opens the account view, a click fills the detail window without rolling it down, the Transit Gateway's toggle opens its VPCs and Route Tables, a VPC's toggle opens its subnets, **Show all** goes back to the overview, a VPC opened while the page still moves stays on its wires, and an account with no Transit Gateway opens on its VPCs |
| `security-rules.spec.ts` | The security objects of a selected subnet and VPC, both windows and their links in the detail window, the search by name and by address, one step with Back, Forward, and Escape, the lists of resources and subnets, a failed load, and a page that keeps its size. Without the setting, nothing of it shows. It seeds the database again with security rules, and once more without them at the end |
| `direct-connect.spec.ts` | One object per location right of the core table, the lit path and the detail window, a table that keeps its place while cards open and close, the pulse after three seconds, a still map that asks for no frames, a passing pointer that lights nothing, the container on an account's page, and no table without Direct Connect data |
| `account-tree.spec.ts` | The totals of accounts, VPCs, and subnets, the search and its reset, the account wheel, and a card click in the pinned detail window |
| `ipam.spec.ts` | The default pools, no detail window, the three modes, and a pool saved through the API that appears and goes |
| `settings.spec.ts` | Settings on its `#settings/` address, Escape and Back close it, the dark theme survives a reload, and a filter saved by someone else appears through the live stream without a reload |

Every test also fails on an uncaught error or a `console.error` in the
page.

## When a test fails

Playwright keeps everything about a failed test in `frontend/test-results/`.
That is a screenshot, a video, and a trace. The trace is a recording of
every action, with the page, the console, and the network at each step.

1. Open the report, which links each failure to its files. Run it from
   `frontend/`, where Playwright is installed and the report is written.
   `scripts/run-tests.sh` prints this command when a report exists.

   ```bash
   cd frontend
   npm run test:e2e:report
   ```

   From the repository root, `npx playwright show-report` does not work. It
   offers to download a second copy of Playwright, then finds no report.

2. Open the trace of a failed test to replay it step by step:

   ```bash
   npx playwright show-trace test-results/<test folder>/trace.zip
   ```

3. Or run that test in Playwright's window and watch it:

   ```bash
   E2E_MEMGRAPH_URI=bolt://localhost:7689 npm run test:e2e:ui
   ```

In CI, a failed `e2e` job keeps the report and the test results as the
`e2e-report` artifact for 14 days. Download it from the run's page, unzip
it, and run `npx playwright show-report playwright-report` in that folder.
A test that fails in CI is retried once. A test that passes only on the
retry is marked flaky in the report.

| Message | Cause | Fix |
|---|---|---|
| `E2E_MEMGRAPH_URI is not set` | The variable is missing | Set it, as in step 4 |
| `error: no database at bolt://...` | No database on that port | Start the container, step 3 |
| `Executable doesn't exist at ...ms-playwright...` | The browser is missing or from another Playwright version | Run `npx playwright install chromium` |
| `http://127.0.0.1:8001 is already used` | Another process holds the port | Stop it, or set `E2E_API_PORT` or `E2E_WEB_PORT` |
| `errors in the browser console` | The page logged an error | The message names it. Open the trace for the moment it happened |

## Write a test

Put a `*.spec.ts` file in `frontend/e2e/`. Import `test` and `expect` from
`./fixtures`, never from `@playwright/test`, so the console check applies.

```ts
import { test, expect, openMap, openAccount, FAKE } from "./fixtures";

test("the detail window names the selected transit gateway", async ({ page }) => {
  const map = await openMap(page);                 // waits for the map to load
  await openAccount(page, FAKE.platform.name);     // the toolbar search
  await map.waitForLabel("TransitGateway");
  const id = await map.click(".TransitGateway");   // clicks the object on the canvas
  await expect(page.getByRole("complementary", { name: "Resource Detail" })).toContainText(id);
});
```

### The helpers in fixtures.ts

| Helper | What it does |
|---|---|
| `openMap(page)` | Opens the map and waits until the API answered and the rows are drawn |
| `openAccount(page, name)` | Opens an account's detailed view through the toolbar search |
| `chooseLayout(page, layout)` | Switches to **Dynamic map**, **Account tree**, or **IPAM** |
| `map.counts()` | The objects on screen per label, such as `{ Vpc: 4, TransitGateway: 2 }` |
| `map.waitForLabel(label, n)` | Waits until at least `n` objects of that label are on screen |
| `map.click(selector)` | Clicks the first object on screen that matches a Cytoscape selector, and returns its id |
| `map.pointOf(selector)` | The screen point of that object, for a click beside it |
| `map.eval(body)` | Runs code against the map's Cytoscape instance, `cy` |
| `FAKE` | The fake data's totals and a few known accounts |

The map is drawn on a canvas, so its objects are not page elements. The
helpers read them from Cytoscape, which the map already uses, so the app
needs no hooks for tests. Everything else on the screen is a normal page
element. Find it the way a person does, by role, label, or text, such as
`page.getByRole("button", { name: "Settings" })`.

### Good habits

- **Wait for a result, never for time.** Use `expect(...)`, which retries
  until it passes, or `expect.poll` for a value read from the map. Never
  `page.waitForTimeout`.
- **Leave the database as you found it.** A test that saves a setting
  deletes it in a `finally` block, and uses a name that starts with `e2e`.
- **Test what a person sees,** not how the code does it. Class names change.
  Roles, labels, and text rarely do.
- **Keep each test independent.** Every test starts on a fresh page, and the
  tests must pass in any order.
- When the fake data changes, update the numbers in `FAKE`.
