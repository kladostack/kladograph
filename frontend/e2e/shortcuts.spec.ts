import { test, expect, openMap } from "./fixtures";

const SHORTCUTS = "Keyboard and mouse shortcuts";

test.describe("Shortcuts", () => {
  test("the left menu and ? open the window, the view's own rows first", async ({ page }) => {
    await openMap(page);
    const dialog = page.getByRole("dialog", { name: SHORTCUTS });
    await page.getByRole("button", { name: SHORTCUTS }).click();
    await expect(dialog.getByRole("heading", { level: 3 }).first()).toHaveText("Dynamic map");
    // The window has its own keys: a digit under it does nothing.
    await page.keyboard.press("2");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(page.locator(".graph-container")).toBeVisible();
    await page.keyboard.press("?");
    await expect(dialog).toBeVisible();
  });

  test("1 to 3 switch the view, except while typing", async ({ page }) => {
    await openMap(page);
    await page.keyboard.press("2");
    const search = page.getByPlaceholder(/Name, id, IP or CIDR/);
    await search.fill("");
    await search.pressSequentially("13");
    await expect(search).toHaveValue("13");
    await expect(search).toBeVisible();
    await search.blur();
    await page.keyboard.press("1");
    await expect(page.locator(".graph-container")).toBeVisible();
  });

  test("the Legend opens from its icon, explains the map, and lists no shortcuts", async ({ page }) => {
    await openMap(page);
    const legend = page.getByRole("complementary", { name: "Legend" });
    const icon = page.getByRole("button", { name: "Legend", exact: true }).and(page.locator(".legend-btn"));
    await expect(legend).toHaveCount(0);
    await icon.click();
    await expect(legend).toContainText("Hand badge");
    await expect(legend).toContainText("VPN over Direct Connect");
    await expect(legend).not.toContainText("Shortcuts");
    // Closing gives the focus back to the icon, without its tooltip.
    await legend.getByRole("button", { name: "Close Legend" }).click();
    await expect(legend).toHaveCount(0);
    await expect(icon).toBeFocused();
    await expect(page.getByRole("tooltip")).toHaveCount(0);

    await icon.click();
    await page.reload();
    await expect(legend).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(legend).toHaveCount(0);
    // It belongs to the dynamic map.
    await page.keyboard.press("2");
    await expect(icon).toHaveCount(0);
  });
});
