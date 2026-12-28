import { test, expect, openMap, openAccount, FAKE } from "./fixtures";

test.describe("Account view", () => {
  test("a search pick opens the account's detailed view", async ({ page }) => {
    const map = await openMap(page);
    await openAccount(page, FAKE.platform.name);
    await map.waitForLabel("TransitGateway");
    const counts = await map.counts();
    expect(counts.CustomerGateway ?? 0).toBeGreaterThan(0);
    expect(counts.VpnGateway ?? 0).toBeGreaterThan(0);
    // The VPCs wait behind the transit gateway's toggle.
    expect(counts.Vpc ?? 0).toBe(0);
  });

  test("a click selects an object and fills the detail window", async ({ page }) => {
    const map = await openMap(page);
    await openAccount(page, FAKE.platform.name);
    await map.waitForLabel("TransitGateway");
    const id = await map.click(".TransitGateway", "last");
    const details = page.getByRole("complementary", { name: "Resource Detail" });
    // A shared copy has no name of its own: the title is its name on the map.
    const name = await map.eval<string>("return cy.getElementById(arg).data('trayLabel')", id);
    expect(name).not.toContain("::");
    await expect(details.locator(".detail-window-title")).toContainText(name);
    await expect(details.locator(".detail-window-title")).toContainText("TransitGateway");
    // A selection never rolls the window down by itself.
    await expect(details).toHaveClass(/is-rolled/);
    await details.locator(".detail-window-title").click();
    await expect(details).not.toHaveClass(/is-rolled/);
    await expect(details).toContainText(id);
    await expect(details).toContainText(FAKE.platform.id);
    await expect(details).toContainText(`ownerAccountId`);
  });

  test("the transit gateway's toggle opens its VPCs and route tables", async ({ page }) => {
    const map = await openMap(page);
    await openAccount(page, FAKE.platform.name);
    await map.waitForLabel("TransitGateway");
    const tgw = await map.pointOf(".TransitGateway", "last");
    // The toggle sits centred under the name plate (plate gap 6 + plate 24 below the icon).
    await page.mouse.click(tgw.x, tgw.bottom + 6 + 24 + 8);
    await map.waitForLabel("Vpc");
    const counts = await map.counts();
    expect(counts.TgwRouteTable ?? 0).toBeGreaterThan(0);
  });

  test("object names and subnet ranges are drawn by the board layer, and the magnifier works here", async ({ page }) => {
    const map = await openMap(page);
    await openAccount(page, FAKE.platform.name);
    await map.waitForLabel("TransitGateway");
    const tgw = await map.pointOf(".TransitGateway", "last");
    await page.mouse.click(tgw.x, tgw.bottom + 6 + 24 + 8);
    await map.waitForLabel("Vpc");
    const toggle = await map.toggleUnder(".Vpc");
    await page.mouse.click(toggle.x, toggle.y);
    await map.waitForLabel("Subnet");
    // Cytoscape's resampled labels read soft: these objects carry none of their own.
    const labels = await map.eval<string[]>(
      "return cy.nodes('.Subnet, .acct-obj, .NatGateway.acct-leaf').filter((n) => !n.hasClass('acct-ingress')).map((n) => n.pstyle('label').strValue).filter((l) => l)",
    );
    expect(labels).toEqual([]);
    await expect
      .poll(() =>
        page.evaluate(() => {
          const c = document.querySelector<HTMLCanvasElement>(".graph-container canvas.board-text");
          if (!c) return 0;
          const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
          let n = 0;
          for (let i = 3; i < d.length; i += 4) if (d[i]) n++;
          return n;
        }),
      )
      .toBeGreaterThan(0);
    const lens = page.getByRole("button", { name: "Magnifier" });
    await lens.click();
    // While the VPC is still opening, its subnets wait off-canvas: aim again.
    await expect(async () => {
      const sub = await map.pointOf(".Subnet");
      await page.mouse.move(sub.x, sub.y);
      await expect(page.locator(".lens")).toBeVisible({ timeout: 500 });
    }).toPass({ timeout: 15_000 });
    await page.keyboard.press("Escape");
    await expect(lens).toHaveAttribute("aria-pressed", "false");
  });

  test("the return tile goes back to the overview", async ({ page }) => {
    const map = await openMap(page);
    const overviewRows = await map.eval<number>("return cy.nodes('.TransitGateway').length");
    await openAccount(page, FAKE.platform.name);
    await map.waitForLabel("CustomerGateway");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Show all" }).click();
    await expect.poll(async () => (await map.counts()).CustomerGateway ?? 0).toBe(0);
    expect(await map.eval<number>("return cy.nodes('.TransitGateway').length")).toBe(overviewRows);
  });

  test("a VPC opened while the page still glides into place stays on its wires", async ({ page }) => {
    // Without motion the VPC opens at once, so only the glide moves nodes.
    await page.emulateMedia({ reducedMotion: "reduce" });
    const map = await openMap(page);
    await openAccount(page, FAKE.vpcsOnly.name);
    await map.waitForLabel("Vpc", 4);
    const toggle = await map.toggleUnder(".Vpc");
    // A slow glide, as on a busy machine, still running when the VPC opens.
    await map.eval("cy.nodes('.Vpc:childless, .Vpc[?collapsed]').forEach((n) => n.animate({ position: { x: n.position('x') + 1, y: n.position('y') } }, { duration: 1500 }))");
    await page.mouse.click(toggle.x, toggle.y);
    await map.waitForLabel("Subnet");
    const spots = () => map.eval<number[]>("return cy.nodes('.Vpc, .Subnet').filter(':visible').map((n) => Math.round(n.position('x') * 10))");
    const placed = await spots();
    await expect.poll(() => map.eval<number>("return cy.nodes(':animated').length")).toBe(0);
    expect(await spots()).toEqual(placed);
  });

  test("an account with no transit gateway opens on its VPCs", async ({ page }) => {
    const map = await openMap(page);
    await openAccount(page, FAKE.vpcsOnly.name);
    await map.waitForLabel("Vpc", 4);
    expect((await map.counts()).TransitGateway ?? 0).toBe(0);
  });
});
