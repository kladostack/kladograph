import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import cytoscape from "cytoscape";

import { BoardScene } from "./boardScene.ts";
import { NETWORKS_ID } from "./directConnect.ts";
import { arrangeAws, FIT_PAD, leftReserveWidth, rightMarginWidth } from "./layout.ts";
import { SHARED_TIER_TITLE, VPC_ONLY_TIER_TITLE } from "./litRules.ts";

const HUB = "111111111111";
const EU = "eu-central-1";
const shared = (i: number) => `shared-${String(i).padStart(2, "0")}`;
const solo = (i: number) => `solo-${String(i).padStart(2, "0")}`;

const row = (id: string, label: string, accountId: string, region = EU, tgwMode = "shared") => ({
  data: { id, nodeLabel: label, displayLabel: id, tgwMode, collapsed: true, node: { properties: { accountId, name: id, region } } },
  classes: `${label} tray-card`,
});

const DX = [row(NETWORKS_ID, "CustomerNetworks", "", ""), row("dx-1", "DirectConnect", HUB), row("dxgw-1", "DirectConnectGateway", HUB, "")];

const graphs: cytoscape.Core[] = [];
afterEach(() => {
  // A live graph keeps a timer running, which would hold the test process open.
  for (const cy of graphs.splice(0)) cy.destroy();
});

interface Setup {
  cards?: number;
  solos?: number;
  dx?: boolean;
  w?: number;
  h?: number;
}

function board({ cards = 40, solos = 3, dx = false, w = 1920, h = 1000 }: Setup = {}) {
  const size = { w, h };
  const cy = cytoscape({
    headless: true,
    styleEnabled: true,
    elements: [
      ...Array.from({ length: 12 }, (_, i) => row(`cgw-${i}`, "CustomerGateway", HUB)),
      row("vgw-1", "VpnGateway", HUB),
      row("tgw-hub", "TransitGateway", HUB, EU, "standalone"),
      ...Array.from({ length: cards }, (_, i) => row(`tgw-${i}`, "TransitGateway", shared(i))),
      ...Array.from({ length: solos }, (_, i) => row(`port-${i}`, "VpcPort", solo(i))),
      ...(dx ? DX : []),
    ],
  });
  graphs.push(cy);
  cy.width = () => size.w;
  cy.height = () => size.h;
  const scene = new BoardScene();
  const arrange = (open: ReadonlySet<string>, hold: boolean, fill: boolean) => arrangeAws(cy, { current: null }, hold, open, scene, null, false, fill);
  arrange(new Set(), false, false);

  const cardsNow = () => scene.nodes(".core-card").map((n) => ({ key: String(n.data("cardKey")), account: String(n.data("accountId")), tier: String(n.data("tierName")), open: n.data("open") === true, x: n.x, y: n.y, w: n.w, h: n.h }));
  const keys = new Map(cardsNow().map((c) => [`${c.tier}|${c.account}`, c.key]));
  const keyOf = (account: string, tier: string) => {
    const key = keys.get(`${tier}|${account}`);
    assert.ok(key, `no card of ${account} in ${tier}`);
    return key;
  };
  // A card opens the hub's cards above it, as on the map.
  const related = ["Customer Gateways", "VPN Gateways", "Master Transit Gateways"].map((tier) => keyOf(HUB, tier));
  const withHub = (card: string) => new Set([card, ...related]);
  // The lines of a tier, top to bottom, with the open card back in its slot.
  const lines = (tier: string): string[] => {
    const at = new Map<number, { x: number; account: string }[]>();
    const put = (y: number, x: number, account: string) => at.set(Math.round(y), [...(at.get(Math.round(y)) ?? []), { x, account }]);
    for (const c of cardsNow()) {
      if (c.tier !== tier) continue;
      const slot = scene.nodes(".cgw-slot").find((s) => s.data("animKey") === `slot|${c.key}`);
      if (slot) put(slot.y, slot.x, c.account);
      else put(c.y, c.x, c.account);
    }
    return [...at].sort((a, b) => a[0] - b[0]).map(([, line]) => line.sort((a, b) => a.x - b.x).map((c) => c.account.split("-")[1]).join(" "));
  };
  const zoom = () => {
    const all = scene.board;
    const side = (f: (i: { x: number; y: number; w: number; h: number }) => number, pick: "min" | "max") => all.reduce((v, i) => Math[pick](v, f(i)), pick === "min" ? Infinity : -Infinity);
    const x1 = side((i) => i.x - i.w / 2, "min");
    const x2 = side((i) => i.x + i.w / 2, "max");
    const high = side((i) => i.y + i.h / 2, "max") - side((i) => i.y - i.h / 2, "min");
    return Math.min(size.w / (x2 - x1 + leftReserveWidth() + rightMarginWidth()), (size.h - 2 * FIT_PAD) / high);
  };
  const picture = () => JSON.stringify([scene.board.map((i) => [i.x, i.y, i.w, i.h, [...i.cls].sort().join(" ")].join()).sort(), cy.nodes().map((n) => [n.id(), n.position("x"), n.position("y")].join())]);
  return {
    scene,
    size,
    cardsNow,
    lines,
    zoom,
    picture,
    keyOf,
    open: (card: string) => arrange(withHub(card), true, false),
    fit: (card: string) => arrange(withHub(card), true, true),
    resize: (card: string) => arrange(withHub(card), false, false),
    close: () => arrange(new Set(), true, false),
    dxCards: () => scene.nodes(".dx-card"),
  };
}

const flat = (lines: string[]) => lines.join(" ").split(" ");

for (const dx of [false, true]) {
  const where = dx ? "with the Direct Connect table" : "without Direct Connect";

  test(`Fit keeps the open card's line and fills the others, ${where}`, () => {
    for (const card of [2, 20, 39]) {
      const b = board({ dx });
      const closed = b.lines(SHARED_TIER_TITLE);
      const key = b.keyOf(shared(card), SHARED_TIER_TITLE);
      b.open(key);
      assert.deepEqual(b.lines(SHARED_TIER_TITLE), closed, "a click moves no card to another line");
      const before = b.zoom();
      b.fit(key);
      const after = b.lines(SHARED_TIER_TITLE);
      const own = closed.find((line) => line.split(" ").includes(String(card).padStart(2, "0")))!;
      assert.ok(after.includes(own), `the line of card ${card} changed`);
      assert.deepEqual(flat(after), flat(closed), "the order changed");
      assert.ok(after.length < closed.length);
      assert.ok(b.zoom() >= before * 1.03, `card ${card}: ${before} to ${b.zoom()}`);
      if (dx) {
        const table = Math.min(...b.dxCards().map((c) => c.x - c.w / 2));
        assert.ok(Math.max(...b.cardsNow().map((c) => c.x + c.w / 2)) < table, "a card covers the table");
      }
    }
  });

  test(`a hub card open leaves no fixed line, ${where}`, () => {
    const b = board({ dx });
    const closed = b.lines(SHARED_TIER_TITLE);
    const hub = b.keyOf(HUB, "Master Transit Gateways");
    b.open(hub);
    const before = b.zoom();
    b.fit(hub);
    const lengths = b.lines(SHARED_TIER_TITLE).map((line) => line.split(" ").length);
    assert.equal(b.scene.packageFill?.fixed, null);
    assert.ok(lengths[0] > closed[0].split(" ").length);
    assert.ok(lengths.slice(0, -1).every((n) => n === lengths[0]), "every line but the last is full");
    assert.deepEqual(flat(b.lines(SHARED_TIER_TITLE)), flat(closed));
    assert.ok(b.zoom() >= before * 1.03);
  });

  test(`closing gives the closed board back, ${where}`, () => {
    const b = board({ dx });
    const closed = b.picture();
    const top = b.scene.closedTop;
    const key = b.keyOf(shared(20), SHARED_TIER_TITLE);
    b.open(key);
    b.fit(key);
    assert.notEqual(b.scene.packageFill, null);
    assert.equal(b.scene.closedTop, top, "the top is the closed board's");
    b.close();
    assert.equal(b.scene.packageFill, null);
    assert.equal(b.picture(), closed);
  });
}

test("the upper tiers and the left edge stay where they are", () => {
  const b = board();
  const upper = () => JSON.stringify(b.cardsNow().filter((c) => c.tier !== SHARED_TIER_TITLE && c.tier !== VPC_ONLY_TIER_TITLE));
  const left = () => Math.min(...b.cardsNow().map((c) => c.x - c.w / 2));
  const key = b.keyOf(shared(20), SHARED_TIER_TITLE);
  b.open(key);
  const before = [upper(), left()];
  b.fit(key);
  assert.deepEqual([upper(), left()], before);
});

test("both lower tiers take the same line length", () => {
  const b = board({ cards: 40, solos: 40 });
  const hub = b.keyOf(HUB, "Master Transit Gateways");
  b.open(hub);
  b.fit(hub);
  const first = (tier: string) => b.lines(tier)[0].split(" ").length;
  assert.equal(first(SHARED_TIER_TITLE), first(VPC_ONLY_TIER_TITLE));
});

test("another line's card moves the fixed line, the same line's card moves nothing", () => {
  const b = board();
  const at = (i: number) => b.keyOf(shared(i), SHARED_TIER_TITLE);
  b.open(at(20));
  b.fit(at(20));
  const first = b.lines(SHARED_TIER_TITLE);
  const line = first.find((l) => l.split(" ").includes("20"))!;
  const beside = Number(line.split(" ").find((c) => c !== "20"));
  b.fit(at(beside));
  assert.deepEqual(b.lines(SHARED_TIER_TITLE), first);
  const other = first.at(-1)!;
  b.fit(at(Number(other.split(" ")[0])));
  assert.ok(b.lines(SHARED_TIER_TITLE).includes(other));
  assert.deepEqual(flat(b.lines(SHARED_TIER_TITLE)), flat(first));
});

test("few cards are never stretched into a line that makes the picture smaller", () => {
  for (const cards of [1, 3, 6, 10]) {
    for (const dx of [false, true]) {
      const b = board({ cards, solos: 1, dx, w: 1440, h: 820 });
      const hub = b.keyOf(HUB, "Master Transit Gateways");
      b.open(hub);
      const before = b.zoom();
      const lines = b.lines(SHARED_TIER_TITLE);
      b.fit(hub);
      assert.ok(b.zoom() >= before * 0.999, `${cards} cards: ${before} to ${b.zoom()}`);
      if (b.scene.packageFill === null) assert.deepEqual(b.lines(SHARED_TIER_TITLE), lines);
      else assert.ok(b.zoom() >= before * 1.03);
    }
  }
});

test("a package of one line has nothing to move, the Direct Connect table included", () => {
  const b = board({ cards: 2, solos: 0, dx: true });
  const key = b.keyOf(shared(0), SHARED_TIER_TITLE);
  b.open(key);
  const before = b.picture();
  b.fit(key);
  assert.equal(b.picture(), before);
  assert.equal(b.scene.packageFill, null);
});

test("another canvas size fills the lines again", () => {
  const b = board();
  const key = b.keyOf(shared(20), SHARED_TIER_TITLE);
  b.open(key);
  b.fit(key);
  b.size.w = 1100;
  b.resize(key);
  const fill = b.scene.packageFill;
  assert.ok(fill === null || fill.canvasW === 1100);
  assert.deepEqual(flat(b.lines(SHARED_TIER_TITLE)), Array.from({ length: 40 }, (_, i) => String(i).padStart(2, "0")));
});
