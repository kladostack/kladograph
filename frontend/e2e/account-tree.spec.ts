import { test, expect, openMap, chooseLayout, FAKE } from "./fixtures";

test.describe("Account tree", () => {
  test.beforeEach(async ({ page }) => {
    await openMap(page);
    await chooseLayout(page, "Account tree");
  });

  test("counts every account, VPC and subnet", async ({ page }) => {
    await expect(page.locator(".x-stat").nth(0)).toHaveText(`${FAKE.accounts} accounts`);
    await expect(page.locator(".x-stat").nth(1)).toHaveText(`${FAKE.vpcs} VPCs`);
    await expect(page.locator(".x-stat").nth(2)).toHaveText(`${FAKE.subnets} subnets`);
  });

  test("search narrows the accounts and clearing it restores them", async ({ page }) => {
    const search = page.getByPlaceholder(/Name, id, IP or CIDR/);
    await search.fill("solo");
    await expect(page.locator(".x-stat").first()).toHaveText(`1 of ${FAKE.accounts} accounts`);
    await expect(page.locator(".x-account.is-center")).toContainText(FAKE.vpcsOnly.name);
    await search.fill("");
    await expect(page.locator(".x-stat").first()).toHaveText(`${FAKE.accounts} accounts`);
  });

  test("the wheel turns to the next account", async ({ page }) => {
    const first = await page.locator(".x-account.is-center").innerText();
    await page.getByRole("button", { name: "Next account" }).click();
    await expect(page.locator(".x-account.is-center")).not.toHaveText(first);
    await expect(page.locator(".x-wheel-count")).toHaveText(`2 / ${FAKE.accounts}`);
  });

  test("a card click selects it in the pinned detail window", async ({ page }) => {
    await page.locator(".x-card.x-region").first().click();
    const details = page.getByRole("complementary", { name: "Resource Detail" });
    await expect(details).toContainText("Region");
    await expect(details).toContainText("eu-central-1");
  });
});
