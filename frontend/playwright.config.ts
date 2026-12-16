import { defineConfig, devices } from "@playwright/test";

// End-to-end tests: the production build in a real browser, the real API,
// and a throwaway Memgraph seeded with the fake sample accounts.
// doc/developer-guide/testing/e2e-tests.md explains every step.
//
// E2E_MEMGRAPH_URI is required and that database is WIPED before the run.
const API_PORT = Number(process.env.E2E_API_PORT ?? 8001);
const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 4174);
const MEMGRAPH = process.env.E2E_MEMGRAPH_URI ?? "";
const CI = !!process.env.CI;

export default defineConfig({
  testDir: "e2e",
  globalSetup: "./e2e/global-setup.ts",
  // The tests share one database and some write settings: one at a time.
  workers: 1,
  fullyParallel: false,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: CI ? [["list"], ["html", { open: "never" }], ["github"]] : [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: `http://127.0.0.1:${WEB_PORT}`,
    viewport: { width: 1600, height: 1000 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1600, height: 1000 } } }],
  webServer: [
    {
      name: "api",
      command: `uv run --directory ../backend uvicorn api.main:app --host 127.0.0.1 --port ${API_PORT}`,
      url: `http://127.0.0.1:${API_PORT}/health`,
      env: { MEMGRAPH_URI: MEMGRAPH },
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      name: "web",
      // The production build, as the nginx image serves it. /api goes to the API above.
      command: `${process.env.E2E_SKIP_BUILD ? "" : "npm run build && "}npx vite preview --host 127.0.0.1 --port ${WEB_PORT} --strictPort`,
      url: `http://127.0.0.1:${WEB_PORT}`,
      env: { API_PROXY_TARGET: `http://127.0.0.1:${API_PORT}` },
      reuseExistingServer: false,
      timeout: 180_000,
    },
  ],
});
