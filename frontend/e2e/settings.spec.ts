import { test, expect, openMap } from "./fixtures";

test.describe("Settings and the shell", () => {
  test("settings opens on its fragment and Escape closes it", async ({ page }) => {
    await openMap(page);
    await page.getByRole("button", { name: "Settings" }).click();
    await expect(page).toHaveURL(/#settings\/general$/);
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("Appearance");
    await dialog.getByText("Categories and tags").click();
    await expect(page).toHaveURL(/#settings\/categories$/);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(page).not.toHaveURL(/#settings/);
  });

  test("Back closes settings", async ({ page }) => {
    await openMap(page);
    await page.getByRole("button", { name: "Settings" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.goBack();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("the dark theme is applied and kept after a reload", async ({ page }) => {
    await openMap(page);
    await page.getByRole("button", { name: "Dark mode" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await openMap(page);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  });

  test("a filter saved by someone else shows up without a reload", async ({ page }) => {
    await openMap(page);
    const id = "e2e-live-filter";
    await page.getByRole("button", { name: "Filter" }).click();
    await expect(page.getByText("E2E live category")).toHaveCount(0);
    const res = await page.request.put(`/api/settings/filters/${id}`, {
      data: { name: "E2E live category", values: [{ id: "e2e-a", name: "E2E tag", accountIds: [] }] },
    });
    expect(res.ok()).toBeTruthy();
    try {
      // Pushed by the /stream filters event, not by a page load.
      await expect(page.getByText("E2E live category")).toBeVisible();
    } finally {
      await page.request.delete(`/api/settings/filters/${id}`);
    }
    await expect(page.getByText("E2E live category")).toHaveCount(0);
  });

  test("the documentation window lists the pages and Escape closes it", async ({ page }) => {
    await openMap(page);
    await page.getByRole("button", { name: "Documentation" }).click();
    const dialog = page.getByRole("dialog", { name: "Documentation" });
    await expect(dialog.getByRole("link", { name: /^Troubleshooting/ })).toHaveAttribute("href", /operator-manual\/troubleshooting\.md$/);
    await expect(dialog.getByRole("link", { name: /^User guide/ })).toHaveAttribute("target", "_blank");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  });

  test("the status window links to the troubleshooting guide", async ({ page }) => {
    await openMap(page);
    await page.getByRole("button", { name: /^Notices/ }).click();
    const link = page.getByRole("dialog", { name: "Status" }).getByRole("link", { name: "troubleshooting guide" });
    await expect(link).toHaveAttribute("href", /operator-manual\/troubleshooting\.md$/);
  });

  test("About is the last settings section, with releases and the license", async ({ page }) => {
    await openMap(page);
    await page.getByRole("button", { name: "Settings" }).click();
    const dialog = page.getByRole("dialog");
    const entry = dialog.getByRole("navigation").getByRole("link").last();
    await expect(entry).toHaveText("About");
    await entry.click();
    await expect(page).toHaveURL(/#settings\/about$/);
    await expect(dialog).toContainText(/Version \d+\.\d+\.\d+/);
    await expect(dialog.getByRole("link", { name: /^Release notes/ })).toBeVisible();
    await expect(dialog.getByRole("link", { name: /^Warranty and liability/ })).toBeVisible();
  });
});
