import { test, expect, openMap, chooseLayout } from "./fixtures";

test.describe("IPAM", () => {
  test.beforeEach(async ({ page }) => {
    await openMap(page);
    await chooseLayout(page, "IPAM");
  });

  test("shows the default pools and no detail window", async ({ page }) => {
    await expect(page.getByText("RFC 1918 10.0.0.0/8").first()).toBeVisible();
    await expect(page.getByText("RFC 1918 172.16.0.0/12").first()).toBeVisible();
    await expect(page.getByRole("complementary", { name: "Resource Detail" })).toHaveCount(0);
  });

  test("switches between its three modes", async ({ page }) => {
    for (const mode of ["IP", "Suggestion", "Account"]) {
      const button = page.locator(".ipam-mode").filter({ hasText: new RegExp(`^${mode}`) });
      await button.click();
      await expect(button).toHaveClass(/is-on/);
    }
  });

  test("a pool saved in settings appears in the pool list", async ({ page }) => {
    const id = "e2e-pool";
    const res = await page.request.put(`/api/settings/ipam/pools/${id}`, { data: { name: "E2E pool", cidr: "100.64.0.0/10" } });
    expect(res.ok()).toBeTruthy();
    try {
      await expect(page.getByText("E2E pool").first()).toBeVisible();
    } finally {
      await page.request.delete(`/api/settings/ipam/pools/${id}`);
    }
    await expect(page.getByText("E2E pool")).toHaveCount(0);
  });
});
