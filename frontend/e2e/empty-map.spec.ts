import type { Page } from "@playwright/test";

import { test, expect, openMap } from "./fixtures";

const LOADING = "Loading your network…";

/** Answers the graph and the collector status in the browser: the test database is never empty. */
async function answer(page: Page, status: Record<string, unknown>, graph: unknown = { nodes: [], edges: [] }): Promise<void> {
  await page.route("**/api/graph?*", (r) => r.fulfill({ json: graph }));
  await page.route("**/api/collector/status?*", (r) =>
    r.fulfill({ json: { provider: "aws", updatedAt: Date.now(), accounts: [], missingOwners: [], alerts: [], ...status } }),
  );
}

const cycle = { startedAt: Date.now(), accounts: 76, done: 12, longRun: true };

test.describe("Empty map", () => {
  test("a map with data opens on the map, with no loading screen left", async ({ page }) => {
    await openMap(page);
    await expect(page.locator(".graph-container.is-ready")).toBeVisible();
    await expect(page.locator(".empty-map")).toHaveCount(0);
  });

  test("the first collection shows its progress in every view, then the map", async ({ page }) => {
    await answer(page, { cycle });
    await page.goto("/");
    const empty = page.locator(".empty-map");
    await expect(empty).toContainText(LOADING);
    await expect(empty).toContainText("12 of 76 accounts done");
    await page.keyboard.press("2");
    await expect(empty).toContainText("12 of 76 accounts done");
    await expect(page.getByRole("dialog", { name: "Status" })).toHaveCount(0);
    await page.unrouteAll();
    await openMap(page);
    await expect(empty).toHaveCount(0);
  });

  test("a lost database ends the loading and opens the errors once", async ({ page }) => {
    await answer(page, { updatedAt: null, alerts: [{ kind: "database-unreachable", level: "critical" }] });
    await page.goto("/");
    const status = page.getByRole("dialog", { name: "Status" });
    await expect(status.getByRole("tab", { name: /^Errors/ })).toHaveAttribute("aria-selected", "true");
    await expect(status).toContainText("Database unavailable");
    await page.keyboard.press("Escape");
    await expect(status).toHaveCount(0);
    const empty = page.locator(".empty-map");
    await expect(empty).toContainText("Database unavailable");
    await expect(empty).not.toHaveClass(/is-animated/);
    await empty.getByRole("button", { name: "Open notices" }).click();
    await expect(status).toBeVisible();
  });

  test("a load that never answers ends in an error", async ({ page }) => {
    await page.clock.install();
    await answer(page, { finishedAt: Date.now() });
    await page.route("**/api/graph?*", () => undefined);
    await page.goto("/");
    await expect(page.locator(".empty-map")).toContainText(LOADING);
    await page.clock.fastForward(46_000);
    await expect(page.getByRole("dialog", { name: "Status" })).toContainText("Map is not loading");
  });

  test("a collector that never starts ends the loading without an error", async ({ page }) => {
    await page.clock.install();
    await answer(page, { updatedAt: null });
    await page.goto("/");
    const empty = page.locator(".empty-map");
    await expect(empty).toContainText("Waiting for the first collection");
    await page.clock.fastForward(121_000);
    await expect(empty).toContainText("No collection has started");
    await expect(empty).not.toHaveClass(/is-animated/);
    await expect(page.getByRole("dialog", { name: "Status" })).toHaveCount(0);
  });
});
