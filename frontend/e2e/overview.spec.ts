import { test, expect, openMap, FAKE } from "./fixtures";

test.describe("Dynamic map overview", () => {
  test("loads every account's transit gateway rows from the API", async ({ page }) => {
    const map = await openMap(page);
    const graph = await (await page.request.get("/api/graph")).json();
    const accounts = graph.nodes.filter((n: { label: string }) => n.label === "Account");
    expect(accounts).toHaveLength(FAKE.accounts);
    // The overview holds rows only: every transit gateway copy is one.
    const tgws = graph.nodes.filter((n: { label: string }) => n.label === "TransitGateway").length;
    const rows = await map.eval<number>("return cy.nodes('.TransitGateway').length");
    expect(rows).toBe(tgws);
  });

  test("the board layer and the toolbar are drawn", async ({ page }) => {
    await openMap(page);
    // Decoration is a canvas under Cytoscape. It is missing when the board
    // layer fails to mount, as it once did only in production builds.
    await expect(page.locator(".graph-container canvas").first()).toBeVisible();
    expect(await page.locator(".graph-container canvas").count()).toBeGreaterThan(1);
    for (const name of ["Collapse all", "Fit to screen", "Collect now"]) {
      await expect(page.getByRole("button", { name })).toBeVisible();
    }
    for (const name of ["Expand all", "Refresh"]) {
      await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
    }
  });

  test("a clean collection shows no errors or warnings", async ({ page }) => {
    await openMap(page);
    const notices = page.getByRole("button", { name: /^Notices:/ });
    await expect(notices).toHaveAccessibleName(/^Notices: 0 Errors, 0 Warnings, \d+ Info$/);
    await notices.click();
    await expect(page.getByRole("dialog")).toBeVisible();
  });

  test("Manual enables Collect now, which asks the collector", async ({ page }) => {
    await openMap(page);
    // Located by class: its text turns to "Requested…" once clicked.
    const collect = page.locator(".tb-collect-now");
    await expect(collect).toHaveAttribute("aria-disabled", "true");
    // Only the side not in use can be clicked.
    const auto = page.getByRole("button", { name: "Auto", exact: true });
    const manual = page.getByRole("button", { name: "Manual", exact: true });
    await expect(auto).toHaveAttribute("aria-disabled", "true");
    await manual.click();
    await expect(manual).toHaveAttribute("aria-disabled", "true");
    await expect(auto).toHaveAttribute("aria-disabled", "false");
    await expect(collect).toHaveAttribute("aria-disabled", "false");
    const run = page.waitForResponse((r) => r.url().includes("/api/settings/collector/run") && r.ok());
    await collect.click();
    await run;
    // No collector runs in this test, so the request stays waiting.
    await expect(collect).toContainText("Requested");
    await auto.click();
    await expect(auto).toHaveAttribute("aria-pressed", "true");
  });

  test("Collect now during a collection asks before starting over", async ({ page }) => {
    await page.route("**/api/collector/status*", async (route) => {
      const body = await (await route.fetch()).json();
      await route.fulfill({
        json: {
          ...body,
          schedule: { mode: "manual", intervalSeconds: 0 },
          requestedAt: null,
          cycle: { startedAt: Date.now(), accounts: 12, done: 3, longRun: false },
        },
      });
    });
    await openMap(page);
    await expect(page.getByRole("status", { name: /^Collecting 3\/12/ })).toBeVisible();
    await expect(page.getByRole("button", { name: "Auto", exact: true })).toHaveAttribute("aria-disabled", "true");
    await page.getByRole("button", { name: "Collect now" }).click();
    const dialog = page.getByRole("alertdialog", { name: "Start the collection over?" });
    await expect(dialog).toContainText("3 of 12 accounts done");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  });

  test("search lists accounts only, from two characters", async ({ page }) => {
    await openMap(page);
    const search = page.getByPlaceholder("Search accounts");
    await search.fill("a");
    await expect(page.getByRole("option")).toHaveCount(0);
    await search.fill("abc-");
    await expect(page.getByRole("option")).toHaveCount(4);
    await expect(page.getByRole("option", { name: new RegExp(FAKE.platform.name) })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("option")).toHaveCount(0);
    await expect(search).toHaveValue("abc-");
  });

  test("isolate keeps the open card's group, and Escape or Return puts the board back", async ({ page }) => {
    const map = await openMap(page);
    const state = () =>
      map.eval<{ zoom: number; pan: string; shown: number; spots: string }>(`
        const rows = cy.nodes('.tray-card').filter((n) => n.style('display') !== 'none');
        const spots = rows.map((n) => n.id() + '@' + Math.round(n.position('x')) + ',' + Math.round(n.position('y'))).join('|');
        return { zoom: cy.zoom(), pan: Math.round(cy.pan().x) + ',' + Math.round(cy.pan().y), shown: rows.length, spots };`);
    await expect(page.getByRole("button", { name: "Isolate open card" })).toHaveCount(0);
    const title = await map.firstCardTitle();
    await page.mouse.click(title.x, title.y);
    const isolate = page.getByRole("button", { name: "Isolate open card" });
    await expect(isolate).toBeVisible();
    // While a card tweens, its rows wait parked. Remember the board once they are placed.
    const placed = () => map.eval<number>("return cy.nodes('.tray-card').filter((n) => n.position('x') > -50000).length");
    await expect.poll(placed).toBeGreaterThan(0);
    const before = await state();

    for (const leave of ["Escape", "Exit isolate"] as const) {
      await isolate.click();
      const exit = page.getByRole("button", { name: "Exit isolate" });
      await expect(exit).toBeVisible();
      await expect.poll(async () => (await state()).shown).toBeLessThan(before.shown);
      await expect.poll(async () => (await state()).zoom).toBeGreaterThan(before.zoom);
      if (leave === "Escape") await page.keyboard.press("Escape");
      else await exit.click();
      await expect(isolate).toBeVisible();
      // The way back glides; every row ends where it was.
      await expect.poll(async () => (await state()).spots, { timeout: 5000 }).toBe(before.spots);
      const after = await state();
      expect(after.zoom).toBeCloseTo(before.zoom, 6);
      expect(after.pan).toBe(before.pan);
    }
  });

  test("isolate is one slide, and Exit isolate in the middle of it puts the board back", async ({ page }) => {
    const map = await openMap(page);
    const title = await map.firstCardTitle();
    await page.mouse.click(title.x, title.y);
    const isolate = page.getByRole("button", { name: "Isolate open card" });
    await expect(isolate).toBeVisible();
    // Rows wait parked until a slide lands. Ingress rows that are off stay there.
    const parked = () => map.eval<number>("return cy.nodes('.tray-card').filter((n) => n.visible() && !n.hasClass('card-tucked') && !n.hasClass('lr-off') && n.position('x') < -50000).length");
    const spots = () => map.eval<string>("return cy.nodes('.tray-card').filter((n) => n.visible()).map((n) => n.id() + Math.round(n.position('x')) + ',' + Math.round(n.position('y'))).join('|')");
    await expect.poll(parked).toBe(0);
    const before = await spots();
    await isolate.click();
    expect(await parked()).toBeGreaterThan(0);
    await page.getByRole("button", { name: "Exit isolate" }).click();
    await expect.poll(parked).toBe(0);
    await expect.poll(spots).toBe(before);
  });

  test("row names are drawn by the board layer, not by Cytoscape", async ({ page }) => {
    const map = await openMap(page);
    const title = await map.firstCardTitle();
    await page.mouse.click(title.x, title.y);
    await expect(page.getByRole("button", { name: "Isolate open card" })).toBeVisible();
    // Cytoscape's resampled label textures read doubled: rows carry no label of their own.
    const labels = await map.eval<string[]>(
      "return cy.nodes('.tray-card').filter((n) => !n.hasClass('ShieldTier')).map((n) => n.pstyle('label').strValue).filter((l) => l)",
    );
    expect(labels).toEqual([]);
    // The names are on the layer's text canvas, over Cytoscape.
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
  });

  test("hover and clicks work through the magnifier, and Escape or its tile turn it off", async ({ page }) => {
    const map = await openMap(page);
    const title = await map.firstCardTitle();
    await page.mouse.click(title.x, title.y);
    await expect(page.getByRole("button", { name: "Isolate open card" })).toBeVisible();
    const lens = page.getByRole("button", { name: "Magnifier" });
    await expect(lens).toHaveAttribute("aria-pressed", "false");
    // While a card tweens, its rows wait parked.
    await expect.poll(() => map.eval<number>("return cy.nodes('.tray-card').filter((n) => n.position('x') > -50000).length")).toBeGreaterThan(0);
    // A row on screen, under the pointer.
    const row = await map.eval<{ x: number; y: number; id: string }>(`
      const W = cy.width(), H = cy.height(), r = cy.container().getBoundingClientRect();
      const n = cy.nodes('.tray-card').filter((n) => { const p = n.renderedPosition(); return n.width() > 3 && p.x > 40 && p.x < W - 40 && p.y > 40 && p.y < H - 40; }).first();
      const p = n.renderedPosition();
      return { x: r.left + p.x, y: r.top + p.y, id: n.id() };`);
    // Empty canvas at the far left, so Cytoscape sees the pointer leave the row.
    const empty = await map.eval<{ x: number; y: number }>("const r = cy.container().getBoundingClientRect(); return { x: r.left + 12, y: r.top + r.height / 2 };");
    for (const off of ["Escape", "tile"] as const) {
      await page.mouse.move(empty.x, empty.y);
      await lens.click();
      await expect(lens).toHaveAttribute("aria-pressed", "true");
      await expect(lens).toHaveClass(/is-on/);
      // The lens is a picture: the row under the cursor at its centre hovers and selects.
      await page.mouse.move(row.x, row.y);
      await expect(page.locator(".lens")).toBeVisible();
      await expect.poll(() => map.eval<number>("return cy.nodes('.hovered').length")).toBeGreaterThan(0);
      await page.mouse.click(row.x, row.y);
      await expect.poll(() => map.eval<string[]>("return cy.nodes(':selected').map((n) => n.id())")).toContain(row.id);
      // Escape turns the lens off first and keeps the selection.
      if (off === "Escape") await page.keyboard.press("Escape");
      else await lens.click();
      await expect(lens).toHaveAttribute("aria-pressed", "false");
      await expect(page.locator(".lens")).toHaveCount(0);
      if (off === "Escape") expect(await map.eval<string[]>("return cy.nodes(':selected').map((n) => n.id())")).toContain(row.id);
      // The next Escape clears the selection, so the next round can hover.
      await page.keyboard.press("Escape");
      await expect.poll(() => map.eval<number>("return cy.nodes(':selected').length")).toBe(0);
    }
  });
});
