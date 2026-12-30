import type { Page } from "@playwright/test";

import { test, expect, openMap, type MapCanvas } from "./fixtures";

const OPEN_ROWS = ".TransitGateway, .CustomerGateway, .VpnGateway";

interface Strip {
  x: number;
  y: number;
  w: number;
  h: number;
}

// The view and every row on screen. Rows in a closed card, and rows that wait
// for a tween, are not listed.
const view = (map: MapCanvas) =>
  map.eval<{ zoom: number; panX: number; panY: number; rows: string }>(`
    const rows = cy.nodes(arg).filter((n) => n.width() > 2 && n.position('x') > -50000);
    const at = rows.map((n) => [n.id(), Math.round(n.position('x')), Math.round(n.position('y'))].join()).sort();
    return { zoom: cy.zoom(), panX: Math.round(cy.pan().x), panY: Math.round(cy.pan().y), rows: at.join(' ') };`, OPEN_ROWS);

// Every title strip of the core table, line by line. Cards are drawn on the
// board layer, so the sweep reads the hand cursor over a strip. Every line
// starts at the tier's left edge.
async function lines(map: MapCanvas): Promise<Strip[][]> {
  const first = await map.firstCardTitle();
  return map.eval<Strip[][]>(`
    const el = cy.container();
    const box = el.getBoundingClientRect();
    const canvas = el.querySelector('canvas:last-of-type') ?? el;
    const hand = (x, y) => {
      canvas.dispatchEvent(new MouseEvent('mousemove', { clientX: x, clientY: y, bubbles: true }));
      return el.style.cursor === 'pointer';
    };
    const out = [];
    for (let y = box.top + 4; y < box.bottom - 4; y += 4) {
      if (!hand(arg.x, y)) continue;
      let end = y;
      while (end < box.bottom && hand(arg.x, end + 2)) end += 2;
      const mid = (y + end) / 2;
      const strips = [];
      let from = null;
      for (let x = arg.x - 30; x < box.right; x += 4) {
        const on = hand(x, mid);
        if (on && from === null) from = x;
        if (!on && from !== null) {
          strips.push({ x: (from + x) / 2, y: mid, w: x - from, h: end - y });
          from = null;
        }
      }
      out.push(strips);
      y = end + 1;
    }
    canvas.dispatchEvent(new MouseEvent('mousemove', { clientX: box.left + 5, clientY: box.bottom - 5, bubbles: true }));
    return out;`, first);
}

// The most cards on one line, which the two lower tiers change on Fit.
const longest = (all: Strip[][]) => Math.max(...all.map((line) => line.length));

// Where the first tier's title starts: 52 model units over its cards.
const top = (all: Strip[][], zoom: number) => all[0][0].y - all[0][0].h / 2 - 52 * zoom;

const press = (page: Page, s: Strip) => page.mouse.click(s.x, s.y);
const fit = (page: Page) => page.getByRole("button", { name: "Fit to screen", exact: true }).click();

async function rest(map: MapCanvas): Promise<void> {
  await expect.poll(() => map.sliding(), { message: "the slide ends" }).toBe(false);
  await expect.poll(async () => (await view(map)).rows, { message: "open rows are placed" }).not.toBe("");
}

const settled = async (map: MapCanvas) => {
  await rest(map);
  return view(map);
};

// Opens the second card of a line in the middle of the Shared Transit Gateways tier.
async function openMiddle(page: Page, map: MapCanvas) {
  await map.waitForLabel("DirectConnect", 6);
  const closed = await lines(map);
  const card = closed[8][1];
  await press(page, card);
  const opened = await settled(map);
  return { closed, card, opened };
}

test.describe("Fit to Screen with a card open", () => {
  // Reading the cards off the board layer takes seconds per look.
  test.slow();

  test("a click opens the card in place, and Fit fills the lines, keeps the top, and stays clear of Direct Connect", async ({ page }) => {
    const map = await openMap(page);
    const before = await view(map);
    const { closed, card, opened } = await openMiddle(page, map);
    expect(opened.zoom).toBe(before.zoom);
    const inPlace = await lines(map);
    expect(longest(inPlace)).toBe(longest(closed));
    // The clicked line did not move on screen.
    expect(inPlace.some((line) => line.length === closed[8].length && Math.abs(line[0].y - card.y) < 4)).toBe(true);

    await fit(page);
    const fitted = await settled(map);
    const filled = await lines(map);
    expect(longest(filled)).toBeGreaterThan(longest(closed));
    // The line of the open card keeps its number of cards, between longer ones.
    expect(filled.filter((line) => line.length === closed[8].length).length).toBeGreaterThan(0);
    expect(Math.abs(top(filled, fitted.zoom) - top(closed, before.zoom))).toBeLessThan(8);
    const table = await map.eval<number>(`
      const r = cy.container().getBoundingClientRect();
      return r.left + Math.min(...cy.nodes('.DirectConnectGateway').map((n) => n.renderedBoundingBox({ includeLabels: false }).x1));`);
    expect(Math.max(...filled.flat().map((s) => s.x + s.w / 2))).toBeLessThan(table);
    // Everything is on screen, so nothing asks for another fit.
    await expect(page.locator(".fit-prompt[aria-label='Fit to Screen']")).toHaveCount(0);

    // A second Fit has nothing left to do.
    await fit(page);
    expect(await settled(map)).toEqual(fitted);
  });

  test("opening another card is a new Fit, and closing it gives the closed board back", async ({ page }) => {
    const map = await openMap(page);
    const before = await view(map);
    const { closed } = await openMiddle(page, map);
    await fit(page);
    const first = await settled(map);
    const filled = await lines(map);
    const last = filled.filter((line) => line.length === longest(filled)).at(-1)!;
    await press(page, last[1]);
    await expect.poll(() => map.sliding()).toBe(true);
    const second = await settled(map);
    expect(second.rows).not.toBe(first.rows);
    const now = await lines(map);
    expect(Math.abs(top(now, second.zoom) - top(filled, first.zoom))).toBeLessThan(8);
    await fit(page);
    expect(await settled(map)).toEqual(second);

    // The open card is alone under its own line, which holds its placeholder.
    const own = now.findIndex((line, i) => line.length === 1 && now[i - 1]?.length === longest(now));
    await press(page, now[own - 1][1]);
    await expect.poll(async () => (await view(map)).rows).toBe("");
    await expect.poll(() => map.sliding()).toBe(false);
    expect(await view(map)).toEqual(before);
    expect(await lines(map)).toEqual(closed);
  });

  test("the cards slide, and a click in the slide only ends it", async ({ page }) => {
    const map = await openMap(page);
    // The first card slides too, with no full redraw per frame.
    await map.eval("window.__renders = 0; cy.on('render', () => window.__renders++);");
    const title = await map.firstCardTitle();
    await map.eval("window.__renders = 0;");
    await press(page, { ...title, w: 0, h: 0 });
    await expect.poll(() => map.sliding(), { intervals: [20] }).toBe(true);
    await rest(map);
    expect(await map.eval<number>("return window.__renders;")).toBeLessThan(15);
    await fit(page);
    await expect.poll(() => map.sliding(), { intervals: [20] }).toBe(true);
    await page.mouse.click(1200, 960);
    expect(await map.sliding()).toBe(false);
    const ended = await settled(map);
    await fit(page);
    expect(await settled(map)).toEqual(ended);
  });

  test("reduced motion places everything at once, in the same places", async ({ page }) => {
    const map = await openMap(page);
    await openMiddle(page, map);
    await fit(page);
    const slid = await settled(map);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.reload();
    await expect.poll(() => map.eval<number>("return cy.nodes().length").catch(() => 0)).toBeGreaterThan(100);
    const { opened } = await openMiddle(page, map);
    // Any frame of a slide would set the transform.
    await map.eval(`
      const surface = cy.container().querySelector('canvas').parentElement;
      window.__moved = 0;
      new MutationObserver(() => { if (surface.style.transform) window.__moved++; }).observe(surface, { attributes: true, attributeFilter: ['style'] });`);
    await fit(page);
    const placed = await view(map);
    expect(placed.zoom).not.toBe(opened.zoom);
    expect(placed).toEqual(slid);
    expect(await page.evaluate(() => (window as unknown as { __moved: number }).__moved)).toBe(0);
  });
});
