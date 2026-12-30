import type { Locator, Page } from "@playwright/test";
import { test, expect, openMap, openAccount, chooseLayout, FAKE } from "./fixtures";

// The detail window moved by its move icon, and what brings it back.

const details = (page: Page) => page.getByRole("complementary", { name: "Resource Detail" });
const handle = (page: Page) => page.locator(".detail-window-move");
const box = async (at: Locator) => (await at.boundingBox())!;

async function drag(page: Page, dx: number, dy: number, drop = true): Promise<void> {
  const b = await box(handle(page));
  const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 8 });
  if (drop) await page.mouse.up();
}

test.describe("Moving the detail window", () => {
  test("it moves inside the canvas, never resizes it, and returns on a click", async ({ page }) => {
    await openMap(page);
    const canvas = page.locator(".graph-container");
    const [board, home] = [await box(canvas), await box(details(page))];
    // A click on the icon at home does nothing.
    await handle(page).click();
    expect(await box(details(page))).toEqual(home);

    await drag(page, -300, 200);
    const moved = await box(details(page));
    expect(Math.abs(moved.x - (home.x - 300))).toBeLessThan(3);
    await drag(page, -5000, 5000);
    const corner = await box(details(page));
    expect(corner.x).toBeGreaterThanOrEqual(board.x);
    expect(corner.y + corner.height).toBeLessThanOrEqual(board.y + board.height + 1);
    // Rolled down it moves up for room, and rolled up it goes back.
    await details(page).locator(".detail-window-title").click();
    const open = await box(details(page));
    expect(open.y).toBeLessThan(corner.y);
    expect(open.y + open.height).toBeLessThanOrEqual(board.y + board.height + 1);
    await details(page).locator(".detail-window-title").click();
    expect(await box(details(page))).toEqual(corner);
    expect(await box(canvas)).toEqual(board);

    await page.getByRole("button", { name: "Return to the corner" }).click();
    expect(await box(details(page))).toEqual(home);
  });

  test("it snaps back near its place, and Escape cancels a drag", async ({ page }) => {
    await openMap(page);
    const home = await box(details(page));
    await drag(page, -15, 55);
    expect(await box(details(page))).toEqual(home);
    await drag(page, -300, 200);
    const moved = await box(details(page));
    await drag(page, -100, 100, false);
    expect(await box(details(page))).not.toEqual(moved);
    await page.keyboard.press("Escape");
    await page.mouse.up();
    expect(await box(details(page))).toEqual(moved);
  });

  test("the arrow keys move it, and Enter returns it", async ({ page }) => {
    await openMap(page);
    const home = await box(details(page));
    await handle(page).focus();
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowDown");
    const moved = await box(details(page));
    expect(moved.x).toBeLessThan(home.x);
    expect(moved.y).toBeGreaterThan(home.y);
    await page.keyboard.press("Enter");
    expect(await box(details(page))).toEqual(home);
  });

  test("it stays put for a new selection, expand, and another view", async ({ page }) => {
    const map = await openMap(page);
    await openAccount(page, FAKE.platform.name);
    await map.waitForLabel("TransitGateway");
    await drag(page, -200, 380);
    const { x, y } = await box(details(page));
    const at = async () => {
      const b = await box(details(page));
      return { x: b.x, y: b.y };
    };
    await map.click(".TransitGateway");
    await expect(details(page).locator(".detail-window-title")).toContainText("TransitGateway");
    expect(await at()).toEqual({ x, y });

    await details(page).getByRole("button", { name: /^Expand/ }).click();
    await expect(handle(page)).toHaveCount(0);
    await page.keyboard.press("Escape");
    expect(await at()).toEqual({ x, y });

    // The account tree pins it as before.
    await chooseLayout(page, "Account tree");
    await expect(details(page)).toHaveClass(/is-pinned/);
    await expect(handle(page)).toHaveCount(0);
    expect((await box(details(page))).y).toBe(0);
    await chooseLayout(page, "Dynamic map");
    await expect.poll(at).toEqual({ x, y });
  });
});
