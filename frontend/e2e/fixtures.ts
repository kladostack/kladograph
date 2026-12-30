import { test as base, expect, type Page } from "@playwright/test";

// Fake data from backend/scripts/gen_fake_samples.py with seed 42.
export const FAKE = {
  accounts: 59,
  vpcs: 149,
  subnets: 827,
  // A platform account the EU hub's transit gateway is shared into.
  platform: { name: "example-abc-prod", id: "999990000104" },
  // The account with VPCs and no transit gateway.
  vpcsOnly: { name: "example-solo-prod", id: "999990000301" },
  hubOwner: "999990000001",
};

/** Count of visible Cytoscape nodes per label, read straight from the map. */
export type LabelCounts = Record<string, number>;

/**
 * The map's Cytoscape instance, reached through the container it renders in.
 * Cytoscape keeps it on the element (`_cyreg`), so the app needs no test hook.
 */
export class MapCanvas {
  constructor(private readonly page: Page) {}

  async eval<T>(body: string, arg?: unknown): Promise<T> {
    return this.page.evaluate(
      ([src, a]) => {
        const el = [...document.querySelectorAll(".graph-container *")].find((e) => (e as any)._cyreg);
        if (!el) throw new Error("no Cytoscape instance on the page");
        return new Function("cy", "arg", src as string)((el as any)._cyreg.cy, a);
      },
      [body, arg] as const,
    ) as Promise<T>;
  }

  /** Visible objects per label. Tucked rows are 1px wide and do not count. */
  counts(): Promise<LabelCounts> {
    return this.eval(`
      const out = {};
      cy.nodes(':visible').filter((n) => n.width() > 2).forEach((n) => {
        const label = n.classes().find((c) => /^[A-Z]/.test(c));
        if (label) out[label] = (out[label] || 0) + 1;
      });
      return out;`);
  }

  async waitForLabel(label: string, atLeast = 1): Promise<void> {
    await expect.poll(async () => (await this.counts())[label] ?? 0, { message: `visible ${label} objects` }).toBeGreaterThanOrEqual(atLeast);
  }

  /** Screen point of the first visible object matching a Cytoscape selector. */
  async pointOf(selector: string, which: "first" | "last" = "first"): Promise<{ x: number; y: number; id: string; bottom: number }> {
    const p = await this.eval<{ x: number; y: number; id: string; bottom: number } | null>(`
      const all = cy.nodes(arg.selector).filter(':visible').filter((n) => n.width() > 2);
      const n = arg.which === 'last' ? all.last() : all.first();
      if (!n || n.empty()) return null;
      const r = cy.container().getBoundingClientRect();
      const q = n.renderedPosition();
      const bb = n.renderedBoundingBox({ includeLabels: true });
      return { x: r.left + q.x, y: r.top + q.y, id: n.id(), bottom: r.top + bb.y2 };`, { selector, which });
    if (!p) throw new Error(`no visible node matches ${selector}`);
    return p;
  }

  /**
   * Screen point of the first core card title strip, top to bottom. Cards are
   * drawn on the board layer, so the sweep reads the hand cursor the map sets
   * over a title strip instead of an element.
   */
  async firstCardTitle(): Promise<{ x: number; y: number }> {
    const p = await this.eval<{ x: number; y: number } | null>(`
      const el = cy.container();
      const box = el.getBoundingClientRect();
      const canvas = el.querySelector('canvas:last-of-type') ?? el;
      for (let y = box.top + 10; y < box.bottom - 10; y += 6) {
        for (let x = box.left + 10; x < box.right - 10; x += 24) {
          canvas.dispatchEvent(new MouseEvent('mousemove', { clientX: x, clientY: y, bubbles: true }));
          if (el.style.cursor === 'pointer') return { x: x + 8, y };
        }
      }
      return null;`);
    if (!p) throw new Error("no core card title strip on the canvas");
    return p;
  }

  /**
   * Screen point of the toggle under an account view object. Toggles are drawn
   * on the board layer, so the sweep reads the hand cursor straight below it.
   */
  async toggleUnder(selector: string): Promise<{ x: number; y: number }> {
    let p: { x: number; y: number } | null = null;
    // Hover is off while the open tween runs: sweep again until it is done.
    await expect.poll(async () => (p = await this.sweepUnder(selector)) !== null, { message: `a toggle under ${selector}` }).toBe(true);
    return p!;
  }

  private async sweepUnder(selector: string): Promise<{ x: number; y: number } | null> {
    return this.eval<{ x: number; y: number } | null>(`
      const el = cy.container();
      const r = el.getBoundingClientRect();
      const canvas = el.querySelector('canvas:last-of-type') ?? el;
      // Rows waiting for a tween are parked far off the canvas: skip them.
      const onScreen = cy.nodes(arg.selector).filter(':visible').filter((n) => {
        const q = n.renderedPosition();
        return n.width() > 2 && q.x > 0 && q.y > 0 && q.x < r.width && q.y < r.height;
      });
      for (const n of onScreen.toArray()) {
        const x = r.left + n.renderedPosition().x;
        const from = r.top + n.renderedBoundingBox({ includeLabels: true }).y2 + 2;
        for (let y = from; y < from + 80; y += 2) {
          canvas.dispatchEvent(new MouseEvent('mousemove', { clientX: x, clientY: y, bubbles: true }));
          if (el.style.cursor === 'pointer') return { x, y: y + 3 };
        }
      }
      return null;`, { selector });
  }

  /**
   * True while the overview slides. The browser then moves Cytoscape's picture,
   * so its surface has a transform. A click in a slide only ends it.
   */
  sliding(): Promise<boolean> {
    return this.eval<boolean>("return !!cy.container().querySelector('canvas').parentElement.style.transform");
  }

  async click(selector: string, which: "first" | "last" = "first"): Promise<string> {
    const p = await this.pointOf(selector, which);
    await this.page.mouse.click(p.x, p.y);
    return p.id;
  }
}

/** Waits until the overview board is drawn: rows are in Cytoscape and the API answered. */
export async function openMap(page: Page): Promise<MapCanvas> {
  const graph = page.waitForResponse((r) => r.url().includes("/api/graph") && r.status() === 200);
  await page.goto("/");
  await graph;
  const map = new MapCanvas(page);
  await expect.poll(() => map.eval<number>("return cy.nodes().length"), { message: "map rows" }).toBeGreaterThan(100);
  return map;
}

/** Opens an account's detailed view through the toolbar search. */
export async function openAccount(page: Page, name: string): Promise<void> {
  await page.getByPlaceholder("Search accounts").fill(name);
  await page.getByRole("option", { name: new RegExp(name) }).click();
}

export async function chooseLayout(page: Page, layout: "Dynamic map" | "Account tree" | "IPAM"): Promise<void> {
  await page.getByRole("button", { name: "Layout", exact: true }).click();
  await page.getByRole("radiogroup", { name: "Layout" }).getByText(layout, { exact: true }).click();
  await page.keyboard.press("Escape");
  // Until it has folded away, a click on the icon would only close it.
  await expect(page.getByRole("radiogroup", { name: "Layout" })).toHaveCount(0);
}

type Fixtures = { consoleErrors: string[] };

/**
 * Every test fails on an uncaught page error or a console error, so a test
 * that only clicks around still catches a broken page.
 */
export const test = base.extend<Fixtures>({
  consoleErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(`page error: ${e.message}`));
      page.on("console", (m) => {
        if (m.type() === "error") errors.push(`console error: ${m.text()}`);
      });
      await use(errors);
      expect(errors, "errors in the browser console").toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
