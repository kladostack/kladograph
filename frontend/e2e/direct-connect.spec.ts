import { test, expect, openAccount, openMap, FAKE, type MapCanvas } from "./fixtures";

const DX = ".DirectConnect";
const DXGW = ".DirectConnectGateway";
const NETWORKS = ".CustomerNetworks";
const TABLE = `${DX}, ${DXGW}, ${NETWORKS}`;

// Where the table and the view are, to compare before and after.
const placed = (map: MapCanvas) =>
  map.eval<string>(`
    const at = cy.nodes(arg).filter(':visible').map((n) => [n.id(), Math.round(n.position('x')), Math.round(n.position('y'))].join());
    return JSON.stringify([cy.zoom(), cy.pan(), at.sort()]);`, TABLE);

const named = (label: string, name: string) => `${label}[displayLabel = "${name}"]`;

test.describe("Direct Connect", () => {
  test("the overview has one object per location, right of the core table", async ({ page }) => {
    const map = await openMap(page);
    await map.waitForLabel("DirectConnect", 6);
    const counts = await map.counts();
    expect(counts.DirectConnectGateway).toBe(4);
    expect(counts.CustomerNetworks).toBe(1);
    // Virtual interfaces are details, never objects.
    expect(await map.eval<number>("return cy.nodes('.DirectConnectVif').length")).toBe(0);
    const [core, gateways, circuits, networks] = await map.eval<number[]>(`
      const x = (sel, side) => Math[side](...cy.nodes(sel).filter(':visible').filter((n) => n.width() > 2).map((n) => n.position('x')));
      return [x('.TransitGateway, .VpnGateway, .CustomerGateway', 'max') || 0, x('.DirectConnectGateway', 'min'), x('.DirectConnect', 'min'), x('.CustomerNetworks', 'min')];`);
    expect(core).toBeLessThan(gateways);
    expect(gateways).toBeLessThan(circuits);
    expect(circuits).toBeLessThan(networks);
    // Two circuits in one location are one object with a number.
    expect(await map.eval<number>("return cy.nodes(arg).first().data('circuits')", named(DX, "EqFR5"))).toBe(2);
  });

  test("hover lights the path and moves nothing", async ({ page }) => {
    const map = await openMap(page);
    await map.waitForLabel("DirectConnect", 6);
    const before = await placed(map);
    const p = await map.pointOf(named(DX, "EqDB1"));
    await page.mouse.move(p.x, p.y);
    const lit = () => map.eval<string[]>("return cy.nodes(arg).filter('.hovered').map((n) => n.data('displayLabel')).sort()", TABLE);
    await expect.poll(lit).toEqual(["Customer Networks", "EqDB1", "vpcs-dxgw"]);
    expect(await placed(map)).toBe(before);
  });

  test("a click lists the circuits and virtual interfaces", async ({ page }) => {
    const map = await openMap(page);
    await map.waitForLabel("DirectConnect", 6);
    await map.click(named(DX, "EqFR5"));
    const details = page.getByRole("complementary", { name: "Resource Detail" });
    const roll = details.getByRole("button", { name: /^Roll down/ });
    if (await roll.isVisible()) await roll.click();
    await expect(details.getByText("Connections", { exact: true })).toBeVisible();
    await expect(details.getByText("Virtual interfaces", { exact: true })).toBeVisible();
    await expect(details.getByText(/corp-transit, transit, VLAN \d+, available/)).toBeVisible();
  });

  test("an open core card keeps the table's place across the board", async ({ page }) => {
    const map = await openMap(page);
    await map.waitForLabel("DirectConnect", 6);
    const across = () => map.eval<string>("return JSON.stringify([cy.zoom(), cy.nodes(arg).map((n) => Math.round(n.position('x')))])", TABLE);
    const before = await across();
    const title = await map.firstCardTitle();
    await page.mouse.click(title.x, title.y);
    await map.waitForLabel("CustomerGateway");
    expect(await across()).toBe(before);
  });

  test("the pulse waits three seconds, and a still map asks for no frames", async ({ page }) => {
    const map = await openMap(page);
    await map.waitForLabel("DirectConnect", 6);
    // Frames asked for in half a second.
    const frames = () =>
      page.evaluate(
        () =>
          new Promise<number>((resolve) => {
            const ask = window.requestAnimationFrame;
            let n = 0;
            window.requestAnimationFrame = (f) => (n++, ask.call(window, f));
            window.setTimeout(() => ((window.requestAnimationFrame = ask), resolve(n)), 500);
          }),
      );
    await expect.poll(frames).toBeLessThan(3);
    const pulsing = () => page.evaluate(() => document.getAnimations().some((a) => (a.effect as KeyframeEffect).target?.closest(".board-traffic")));
    const p = await map.pointOf(NETWORKS);
    const from = Date.now();
    await page.mouse.move(p.x, p.y);
    await expect.poll(pulsing, { intervals: [50], timeout: 12_000 }).toBe(true);
    expect(Date.now() - from).toBeGreaterThan(2900);
    // The sleeping map still answers the pointer.
    await page.mouse.move(700, 80);
    await expect.poll(pulsing).toBe(false);
    await expect.poll(() => map.eval<number>("return cy.nodes('.hovered').length")).toBe(0);
    // Nothing of the pulse is left on the page.
    await expect(page.locator(".board-traffic > div")).toHaveCount(0);
  });

  test("a pointer that only passes over the accounts lights nothing on its way", async ({ page }) => {
    const map = await openMap(page);
    await map.waitForLabel("DirectConnect", 6);
    const p = await map.pointOf(NETWORKS);
    await page.mouse.move(p.x - 600, p.y);
    const lit = () => map.eval<number>("return cy.nodes('.hovered').length");
    await page.evaluate(() => {
      const w = window as unknown as { __moves: number };
      w.__moves = 0;
      window.addEventListener("mousemove", () => w.__moves++);
    });
    await page.mouse.move(p.x, p.y, { steps: 40 });
    await expect.poll(lit).toBeGreaterThan(0);
    // Of 40 moves the map saw the last, and the odd one the browser sent late.
    expect(await page.evaluate(() => (window as unknown as { __moves: number }).__moves)).toBeLessThan(12);
  });

  test("a quick move from an object to a button over the map puts its path out", async ({ page }) => {
    const map = await openMap(page);
    await map.waitForLabel("DirectConnect", 6);
    const p = await map.pointOf(NETWORKS);
    const button = (await page.getByRole("button", { name: "Magnifier" }).boundingBox())!;
    const lit = () => map.eval<number>("return cy.nodes('.hovered').length");
    await page.mouse.move(p.x, p.y);
    await expect.poll(lit).toBeGreaterThan(0);
    // One move over empty map, then the button, with no rest between them.
    await page.mouse.move(68, 522);
    await page.mouse.move(button.x + button.width / 2, button.y + button.height / 2);
    await expect.poll(lit).toBe(0);
  });

  test("closing a card brings back the same view", async ({ page }) => {
    const map = await openMap(page);
    await map.waitForLabel("DirectConnect", 6);
    const before = await placed(map);
    const title = await map.firstCardTitle();
    await page.mouse.click(title.x, title.y);
    await expect.poll(() => placed(map)).not.toBe(before);
    await page.getByRole("button", { name: "Isolate open card" }).waitFor();
    await expect.poll(() => map.sliding()).toBe(false);
    await page.mouse.click(title.x, title.y);
    await expect.poll(() => placed(map)).toBe(before);
  });

  test("a selected VPC or subnet lights Direct Connect behind its transit gateway and its VPN gateways", async ({ page }) => {
    const map = await openMap(page);
    await openAccount(page, FAKE.platform.name);
    await map.waitForLabel("DirectConnectGateway", 2);
    const tgw = await map.pointOf(".TransitGateway", "last");
    await page.mouse.click(tgw.x, tgw.bottom + 6 + 24 + 8);
    await map.waitForLabel("Vpc");
    const toggle = await map.toggleUnder(".Vpc");
    await page.mouse.click(toggle.x, toggle.y);
    await map.waitForLabel("Subnet");
    await map.click(".Subnet");
    const lit = () => map.eval<string[]>("return cy.nodes(arg).filter('.highlighted').map((n) => n.data('displayLabel')).sort()", DXGW);
    await expect.poll(lit).toEqual(["corp-dxgw", "vpcs-dxgw"]);
  });

  test("an account page shows what its gateways reach, clear of its core objects", async ({ page }) => {
    const map = await openMap(page);
    await openAccount(page, FAKE.platform.name);
    await map.waitForLabel("CustomerGateway");
    await map.waitForLabel("DirectConnect", 2);
    // The spare gateway reaches nothing here.
    expect((await map.counts()).DirectConnectGateway).toBe(2);
    // Polled: the page still glides into place.
    const gap = () =>
      map.eval<number>(`
        const side = (sel, f, k) => Math[f](...cy.nodes(sel).filter(':visible').map((n) => n.boundingBox({ includeLabels: false })[k]));
        return side('.DirectConnectGateway', 'min', 'x1') - side('.CustomerGateway, .VpnGateway, .TransitGateway', 'max', 'x2');`);
    await expect.poll(gap).toBeGreaterThan(0);
  });

  test("an account with no transit gateway reaches its circuits from the VPN gateway", async ({ page }) => {
    const map = await openMap(page);
    await openAccount(page, FAKE.vpcsOnly.name);
    await map.waitForLabel("DirectConnect", 2);
    expect((await map.counts()).DirectConnectGateway ?? 0).toBe(0);
  });

  test("with no Direct Connect data there is no table", async ({ page }) => {
    await page.route("**/api/graph*", async (route) => {
      const body = await (await route.fetch()).json();
      const gone = new Set(body.nodes.filter((n: { label: string }) => n.label.startsWith("DirectConnect")).map((n: { id: string }) => n.id));
      body.nodes = body.nodes.filter((n: { id: string }) => !gone.has(n.id));
      body.edges = body.edges.filter((e: { source: string; target: string }) => !gone.has(e.source) && !gone.has(e.target));
      await route.fulfill({ json: body });
    });
    const map = await openMap(page);
    await map.waitForLabel("TransitGateway", 0);
    expect(await map.eval<number>("return cy.nodes(arg).length", TABLE)).toBe(0);
  });
});
