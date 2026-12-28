import type { Locator, Page } from "@playwright/test";
import { test, expect, openMap, openAccount, FAKE, type MapCanvas } from "./fixtures";
import { seed } from "./seed";

// Network ACLs and security groups beside an open VPC, and their windows.

const APP = '.Vpc[displayLabel *= "-app-vpc"]';

/** Opens the page of the account with VPCs only, with its `app` VPC open. */
async function openAppVpc(page: Page): Promise<MapCanvas> {
  // The icons turn once on a selection. Without motion they are there at once.
  await page.emulateMedia({ reducedMotion: "reduce" });
  const map = await openMap(page);
  await openAccount(page, FAKE.vpcsOnly.name);
  await map.waitForLabel("Vpc", 4);
  await toggle(page, map, APP);
  await map.waitForLabel("Subnet");
  return map;
}

async function toggle(page: Page, map: MapCanvas, vpc: string): Promise<void> {
  const at = await map.toggleUnder(vpc);
  await page.mouse.click(at.x, at.y);
}

/** Selects a subnet of the open VPC and returns its name. */
async function selectSubnet(page: Page, map: MapCanvas, which: "first" | "last" = "first"): Promise<string> {
  const id = await map.click(".Subnet", which);
  const name = await map.eval<string>("return cy.getElementById(arg).data('node').properties.name", id);
  await expect(details(page).locator(".detail-window-title")).toContainText(name);
  return name;
}

/**
 * Screen point of an object right of the open VPC. They are drawn on a canvas,
 * so the sweep reads the hand cursor: groups above the middle, the ACL under it.
 */
async function sweepObject(map: MapCanvas, kind: "groups" | "acl"): Promise<{ x: number; y: number } | null> {
  return map.eval<{ x: number; y: number } | null>(
    `
    const el = cy.container();
    const r = el.getBoundingClientRect();
    const canvas = el.querySelector('canvas:last-of-type') ?? el;
    const box = cy.nodes('.Vpc').filter((v) => v.data('collapsed') !== true && v.visible()).first().renderedBoundingBox({});
    const mid = (box.y1 + box.y2) / 2;
    for (let d = 6; d < 120; d += 4) {
      for (let x = box.x2 + 6; x < box.x2 + 120; x += 6) {
        const y = arg === 'groups' ? mid - d : mid + d;
        canvas.dispatchEvent(new MouseEvent('mousemove', { clientX: r.left + x, clientY: r.top + y, bubbles: true }));
        if (el.style.cursor === 'pointer') return { x: r.left + x + 4, y: r.top + y + (arg === 'groups' ? -4 : 4) };
      }
    }
    return null;`,
    kind,
  );
}

async function objectAt(map: MapCanvas, kind: "groups" | "acl"): Promise<{ x: number; y: number }> {
  let at: { x: number; y: number } | null = null;
  await expect.poll(async () => (at = await sweepObject(map, kind)) !== null, { message: `the ${kind} object` }).toBe(true);
  return at!;
}

async function clickObject(page: Page, map: MapCanvas, kind: "groups" | "acl"): Promise<void> {
  const at = await objectAt(map, kind);
  await page.mouse.click(at.x, at.y);
}

const details = (page: Page) => page.getByRole("complementary", { name: "Resource Detail" });
const groupsWindow = (page: Page) => page.getByRole("dialog", { name: "Security groups" });
// The fake groups are named after their VPC: `solo-prod-app-db`.
const GROUP = "solo-prod-app-";
const pick = (win: Locator, name: string) => win.locator(".sg-item").filter({ has: win.page().getByText(GROUP + name, { exact: true }) }).click();
const centre = (win: Locator) => win.locator(".sg-centre-name");
const search = (win: Locator) => win.getByRole("searchbox", { name: "Search security groups by name or IP" });

/** Opens the groups of the `app` VPC, from the VPC itself. */
async function openGroups(page: Page): Promise<Locator> {
  const map = await openAppVpc(page);
  await map.click(".Subnet");
  // The open VPC's place in the row stands for it: a click there selects it.
  // It is drawn on the board, so the sweep along the row reads the hand cursor.
  const place = await map.eval<{ x: number; y: number } | null>(`
    const el = cy.container();
    const r = el.getBoundingClientRect();
    const canvas = el.querySelector('canvas:last-of-type') ?? el;
    const closed = cy.nodes('.Vpc').filter((v) => v.data('collapsed') === true && v.visible());
    const y = r.top + closed.first().renderedPosition().y;
    const inside = cy.nodes('.Vpc').filter((v) => v.data('collapsed') !== true).first().renderedBoundingBox({});
    for (let x = inside.x1; x < inside.x2; x += 8) {
      if (closed.some((v) => Math.abs(v.renderedPosition().x - x) < 40)) continue;
      canvas.dispatchEvent(new MouseEvent('mousemove', { clientX: r.left + x, clientY: y, bubbles: true }));
      if (el.style.cursor === 'pointer') return { x: r.left + x + 8, y };
    }
    return null;`);
  expect(place, "the open VPC's place in the row").not.toBeNull();
  await page.mouse.click(place!.x, place!.y);
  await expect(details(page).locator(".detail-window-title")).toContainText("app-vpc");
  await clickObject(page, map, "groups");
  const win = groupsWindow(page);
  await expect(win.locator(".sg-item").first()).toBeVisible();
  return win;
}

test.describe("With security rules collected", () => {
  // Each hook seeds the whole database.
  test.beforeAll(() => {
    test.setTimeout(240_000);
    seed({ securityRules: true });
  });
  test.afterAll(() => {
    test.setTimeout(240_000);
    seed();
  });

  test("a selected subnet shows both objects, with a card on hover", async ({ page }) => {
    const map = await openAppVpc(page);
    await selectSubnet(page, map);
    const card = page.locator(".hover-card");
    const groups = await objectAt(map, "groups");
    await page.mouse.move(groups.x, groups.y);
    await expect(card).toContainText("Security groups");
    const acl = await objectAt(map, "acl");
    await page.mouse.move(acl.x, acl.y);
    await expect(card).toContainText("Network ACL");
    await expect(card).toContainText(/default|custom/);
    // Another click on empty canvas clears the selection, and both go.
    await page.keyboard.press("Escape");
    await expect.poll(() => sweepObject(map, "groups")).toBeNull();
    expect(await sweepObject(map, "acl")).toBeNull();
  });

  test("the network ACL window lists its subnets and its rules in order", async ({ page }) => {
    const map = await openAppVpc(page);
    const subnet = await selectSubnet(page, map);
    await clickObject(page, map, "acl");
    const win = page.getByRole("dialog", { name: /^Network ACL / });
    await expect(win).toContainText(`Subnet ${subnet}`);
    await expect(win.locator("li.is-here")).toContainText(subnet);
    for (const side of ["Ingress", "Egress"]) {
      const rules = win.locator(".acl-col").filter({ has: page.getByRole("heading", { name: side }) }).locator("li");
      await expect(rules.last()).toContainText("*");
      await expect(rules.last()).toContainText("Deny");
      await expect(rules.last()).toContainText("everything else");
      const numbers = (await rules.locator(".acl-number").allTextContents()).filter((n) => n !== "*").map(Number);
      expect(numbers.length).toBeGreaterThan(0);
      expect(numbers).toEqual([...numbers].sort((a, b) => a - b));
    }
    await page.keyboard.press("Escape");
    await expect(win).toBeHidden();
    // Escape closed the window only: the subnet is still selected.
    await expect(details(page).locator(".detail-window-title")).toContainText(subnet);
  });

  test("the detail window opens both windows too", async ({ page }) => {
    const map = await openAppVpc(page);
    const subnet = await selectSubnet(page, map);
    await details(page).locator(".detail-window-title").click();
    await details(page).getByRole("button", { name: /in use here/ }).click();
    const win = groupsWindow(page);
    await expect(win).toContainText(`Subnet ${subnet}`);
    // Every group of a subnet is in use, so those two filters are not offered.
    await expect(win.getByRole("radio")).toHaveCount(2);
    await win.getByRole("button", { name: "Close" }).click();
    await expect(win).toBeHidden();
    await details(page).getByRole("row", { name: /Network ACL/ }).getByRole("button").click();
    await expect(page.getByRole("dialog", { name: /^Network ACL / })).toBeVisible();
  });

  test("a VPC lists all its groups, by filter and by subnet", async ({ page }) => {
    const win = await openGroups(page);
    const items = win.locator(".sg-item");
    const total = await items.count();
    await expect(win.locator(".sg-count")).toContainText(`${total} groups`);
    // The most used group is first, and open.
    await expect(items.first()).toContainText("shared-services");
    await expect(centre(win)).toContainText("shared-services");
    await win.getByRole("radio", { name: /^Unused/ }).click();
    const unused = await items.count();
    expect(unused).toBeGreaterThan(0);
    await expect(items.first()).toContainText("unused");
    await win.getByRole("radio", { name: /^In use/ }).click();
    await expect(items).toHaveCount(total - unused);
    await win.getByRole("radio", { name: /^Open to internet/ }).click();
    await expect(items.first().getByRole("img", { name: "Open to the internet" })).toBeVisible();
    await win.getByRole("radio", { name: /^All/ }).click();
    await win.getByLabel("Subnet").selectOption({ index: 1 });
    await expect.poll(() => items.count()).toBeLessThan(total);
    await expect(win.getByRole("radio", { name: /^Unused/ })).toHaveCount(0);
  });

  test("the search finds a group by name and by address", async ({ page }) => {
    const win = await openGroups(page);
    const items = win.locator(".sg-item");
    await search(win).fill("ETC");
    await expect(items).toHaveCount(1);
    await expect(items).toContainText("etcd");
    // An address inside the VPC finds the groups whose ranges hold it.
    const range = await win.page().evaluate(async () => {
      const graph = await (await fetch("/api/graph")).json();
      return graph.nodes.find((n: any) => n.label === "Vpc" && n.properties.name === "solo-prod-app-vpc").properties.cidrs[0] as string;
    });
    await search(win).fill(range.replace(/0\/\d+$/, "77"));
    await expect(items.filter({ hasText: "shared-services" })).toHaveCount(1);
    await expect(items.filter({ hasText: "etcd" })).toHaveCount(0);
    await search(win).fill("no such group");
    await expect(win).toContainText("No group matches. Clear the search or pick another filter.");
  });

  test("one step to another group, with Back, Forward and Escape", async ({ page }) => {
    const win = await openGroups(page);
    await pick(win, "db");
    await expect(centre(win)).toHaveText(GROUP + "db");
    const back = win.getByRole("button", { name: "Back", exact: true });
    const forward = win.getByRole("button", { name: "Forward", exact: true });
    await expect(back).toHaveAttribute("aria-disabled", "true");
    await win.getByTitle(`Go to ${GROUP}backup`).click();
    await expect(centre(win)).toHaveText(GROUP + "backup");
    await expect(win).toContainText(`One step from ${GROUP}db`);
    // One step only: no box leads further.
    await expect(win.locator("button.sg-box")).toHaveCount(0);
    await back.click();
    await expect(centre(win)).toHaveText(GROUP + "db");
    await forward.click();
    await expect(centre(win)).toHaveText(GROUP + "backup");
    // Escape goes back the step first, and closes next.
    await page.keyboard.press("Escape");
    await expect(centre(win)).toHaveText(GROUP + "db");
    await page.keyboard.press("Escape");
    await expect(win).toBeHidden();
  });

  test("a group whose own egress does not reach this one is marked", async ({ page }) => {
    const win = await openGroups(page);
    await pick(win, "db");
    const note = "Blocked by that group's own egress";
    await expect(win.getByTitle(`Go to ${GROUP}backup`)).toContainText(note);
    await expect(win.locator('.sg-box[data-side="in"]').filter({ hasNotText: note }).first()).toBeVisible();
  });

  test("the resources and the subnets open one list at a time", async ({ page }) => {
    const win = await openGroups(page);
    await pick(win, "shared-services");
    const used = win.locator(".sg-used");
    await used.getByRole("button", { name: /^Show [\d,]+ resources$/ }).click();
    const rows = used.locator(".sg-users li");
    for (const kind of ["EC2", "Lambda", "EFS", "EKS", "VPC endpoint", "RDS", "ElastiCache", "DMS", "Redshift"]) {
      await expect(rows.filter({ has: page.getByText(kind, { exact: true }) }).first()).toBeAttached();
    }
    // A resource with no name of its own is shown by its interface id.
    await expect(rows.filter({ has: page.getByText("RDS", { exact: true }) }).first()).toContainText(/^eni-/);
    await used.getByRole("button", { name: /^Show \d+ subnets$/ }).click();
    await expect(rows).toHaveCount(0);
    await expect(used.locator(".sg-homes span")).toHaveCount(8);
  });

  test("a failed load says so, and Try again loads the groups", async ({ page, consoleErrors }) => {
    await page.route("**/api/aws/security-groups*", (route) => route.fulfill({ status: 503, body: "" }), { times: 1 });
    const map = await openAppVpc(page);
    await selectSubnet(page, map);
    await clickObject(page, map, "groups");
    const win = groupsWindow(page);
    await expect(win.getByRole("status")).toContainText("The security groups could not be loaded.");
    // The browser reports the refused request itself. Nothing else may.
    await expect.poll(() => consoleErrors.length).toBe(1);
    expect(consoleErrors.splice(0)[0]).toContain("503");
    await win.getByRole("button", { name: "Try again" }).click();
    await expect(win.locator(".sg-item").first()).toBeVisible();
  });

  test("opening a VPC does not resize the page", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const map = await openMap(page);
    await openAccount(page, FAKE.platform.name);
    await map.waitForLabel("TransitGateway");
    const tgw = await map.pointOf(".TransitGateway", "last");
    await page.mouse.click(tgw.x, tgw.bottom + 6 + 24 + 8);
    await map.waitForLabel("Vpc");
    const at = await map.toggleUnder(APP);
    const closed = await map.eval<number>("return cy.zoom()");
    await page.mouse.click(at.x, at.y);
    await map.waitForLabel("Subnet");
    expect(await map.eval<number>("return cy.zoom()")).toBeCloseTo(closed, 3);
  });
});

test.describe("Without security rules", () => {
  test("a subnet has no object, no link, and no row in the Legend", async ({ page }) => {
    const calls: string[] = [];
    page.on("request", (r) => r.url().includes("/aws/security-groups") && calls.push(r.url()));
    const map = await openAppVpc(page);
    await selectSubnet(page, map);
    expect(await sweepObject(map, "groups")).toBeNull();
    expect(await sweepObject(map, "acl")).toBeNull();
    await details(page).locator(".detail-window-title").click();
    await expect(details(page)).toContainText("CIDR");
    await expect(details(page)).not.toContainText(/network acl|security group/i);
    await expect(page.getByText("Security groups", { exact: true })).toHaveCount(0);
    await expect(page.getByText("Network ACL", { exact: true })).toHaveCount(0);
    expect(calls).toEqual([]);
  });
});
