import assert from "node:assert/strict";
import { test } from "node:test";

import cytoscape from "cytoscape";

import { getStylesheet } from "../../style.ts";
import { NO_CORE_CARDS, closeCard, coreCardWalk, isolateCards, isolateRows, openCard, openCards } from "./coreCards.ts";
import { BoardScene, type SceneItem } from "./boardScene.ts";
import { arrangeAws, type ChipBox } from "./layout.ts";
import type { OverviewLink, OverviewNode } from "./overviewWalk.ts";

const CGW = "account|Customer Gateways|";
const VGW = "account|VPN Gateways|";
const MASTER = "account|Master Transit Gateways|";
const SHARED = "account|Shared Transit Gateways|";

const nodes: OverviewNode[] = [
  { id: "cgw", label: "CustomerGateway", accountId: "a", region: "r1", card: `${CGW}a` },
  { id: "vgw", label: "VpnGateway", accountId: "a", region: "r1", card: `${VGW}a` },
  { id: "master", label: "TransitGateway", tgwMode: "standalone", accountId: "owner", region: "r1", card: `${MASTER}owner` },
  { id: "shared", label: "TransitGateway", tgwMode: "shared", accountId: "b", region: "r1", card: `${SHARED}b` },
  { id: "lonely", label: "CustomerGateway", accountId: "z", region: "r1", card: `${CGW}z` },
  { id: "lonely-vgw", label: "VpnGateway", accountId: "y", region: "r1", card: `${VGW}y` },
];
const links: OverviewLink[] = [
  { source: "cgw", target: "vgw", kind: "external" },
  { source: "vgw", target: "master", kind: "edge" },
  { source: "shared", target: "master", kind: "own" },
];

test("a shared card opens its upstream cards only", () => {
  const { ids, open } = coreCardWalk(`${SHARED}b`, nodes, links);
  assert.deepEqual([...open].sort(), [`${CGW}a`, `${MASTER}owner`, `${SHARED}b`, `${VGW}a`].sort());
  assert.ok(ids.has("cgw") && ids.has("master"));
});

test("another card opens both ways but leaves shared cards collapsed and lit", () => {
  const { ids, open } = coreCardWalk(`${CGW}a`, nodes, links);
  assert.ok(open.has(`${MASTER}owner`));
  assert.ok(!open.has(`${SHARED}b`));
  assert.ok(ids.has("shared"));
  assert.ok(!open.has(`${CGW}z`));
});

const walk = (root: string) => coreCardWalk(root, nodes, links);

test("opening a card replaces whatever was open", () => {
  let state = openCard(NO_CORE_CARDS, `${CGW}a`, walk);
  assert.equal(state.primary?.root, `${CGW}a`);
  assert.ok(openCards(state).has(`${MASTER}owner`));
  state = openCard(state, `${CGW}z`, walk);
  assert.equal(state.primary?.root, `${CGW}z`);
  assert.ok(!openCards(state).has(`${MASTER}owner`));
});

test("isolate keeps the open card's group, shared copies included, and nothing else", () => {
  const rowCard = new Map(nodes.map((n) => [n.id, n.card ?? ""]));
  rowCard.set("master-2", `${MASTER}owner`);
  const keep = isolateCards(openCard(NO_CORE_CARDS, `${MASTER}owner`, walk), rowCard);
  assert.deepEqual([...keep].sort(), [`${CGW}a`, `${MASTER}owner`, `${SHARED}b`, `${VGW}a`].sort());
  // Every row of a kept card stays, walked or not.
  assert.deepEqual([...isolateRows(keep, rowCard)].sort(), ["cgw", "master", "master-2", "shared", "vgw"]);
  assert.equal(isolateCards(NO_CORE_CARDS, rowCard).size, 0);
});

test("closing the primary or a card it opened closes everything", () => {
  const state = openCard(NO_CORE_CARDS, `${CGW}a`, walk);
  assert.deepEqual(closeCard(state, `${CGW}a`), NO_CORE_CARDS);
  assert.deepEqual(closeCard(state, `${MASTER}owner`), NO_CORE_CARDS);
  assert.equal(closeCard(state, `${CGW}z`), state);
});

function gateway(id: string, account: string) {
  return {
    data: {
      id,
      nodeLabel: "CustomerGateway",
      displayLabel: id,
      node: { properties: { accountId: account, accountAlias: account, region: "eu-central-1" } },
    },
    classes: "CustomerGateway tray-card",
  };
}

function board(open: ReadonlySet<string>) {
  const cy = cytoscape({
    headless: true,
    styleEnabled: true,
    style: getStylesheet() as cytoscape.StylesheetJson,
    elements: [gateway("g1", "acct-a"), gateway("g2", "acct-a"), gateway("g3", "acct-b"), gateway("g4", "acct-c")],
  });
  // Headless reports a 1px canvas. The board wraps against a real one, wide
  // enough for three cards beside the ingress reserve.
  cy.width = () => 3000;
  cy.height = () => 900;
  const ref: { current: ChipBox | null } = { current: null };
  const scene = new BoardScene();
  arrangeAws(cy, ref, false, open, scene);
  return { cy, scene };
}

function card(scene: BoardScene, account: string): SceneItem {
  return scene.nodes(".core-card").filter((n) => n.data("accountId") === account)[0];
}

test("an open card's expander runs from its slot's centre to the card's top edge", () => {
  const shut = board(new Set());
  assert.equal(shut.scene.nodes(".cgw-expander").length, 0);
  const open = board(new Set([`${CGW}acct-b|`]));
  const slot = open.scene.nodes(".cgw-slot")[0];
  const b = card(open.scene, "acct-b");
  const [dot] = open.scene.nodes(".cgw-expander-dot");
  const lines = open.scene.nodes(".cgw-expander");
  assert.ok(Math.abs(dot.x - slot.x) < 0.5 && Math.abs(dot.y - slot.y) < 0.5);
  const down = lines.find((l) => l.h > l.w)!;
  assert.ok(Math.abs(down.x - slot.x) < 0.5);
  assert.ok(Math.abs(down.y - down.h / 2 - slot.y) < 0.5);
  const right = b.x + b.w / 2;
  if (slot.x < right) {
    assert.equal(lines.length, 1);
    assert.ok(Math.abs(down.y + down.h / 2 - (b.y - b.h / 2)) < 0.5, "ends on the card's top edge");
  } else {
    const across = lines.find((l) => l.w > l.h)!;
    assert.ok(Math.abs(across.x - across.w / 2 - right) < 0.5, "ends on the card's right edge");
    assert.ok(Math.abs(across.x + across.w / 2 - slot.x) < 0.5);
  }
  open.cy.destroy();
  shut.cy.destroy();
});

test("cards start collapsed, with their objects tucked", () => {
  const { cy, scene } = board(new Set());
  assert.equal(scene.nodes(".core-collapsed").length, 3);
  assert.equal(cy.nodes(".tray-card.card-tucked").length, 4);
  const ys = ["acct-a", "acct-b", "acct-c"].map((a) => card(scene, a).y);
  assert.ok(ys.every((y) => Math.abs(y - ys[0]) < 0.5));
  cy.destroy();
});

test("an open card drops under its card line, at the tier's left edge", () => {
  const shut = board(new Set());
  const open = board(new Set([`${CGW}acct-b|`]));
  const b = card(open.scene, "acct-b");
  const bShut = card(shut.scene, "acct-b");
  const left = (n: SceneItem) => n.x - n.w / 2;
  assert.ok(Math.abs(left(b) - left(card(shut.scene, "acct-a"))) < 0.5, "the open card starts at the tier's left edge");
  assert.ok(left(bShut) > left(b) + 0.5);
  for (const other of ["acct-a", "acct-c"]) {
    const now = card(open.scene, other);
    const before = card(shut.scene, other);
    assert.ok(Math.abs(now.x - before.x) < 0.5, `${other} keeps its x`);
    assert.ok(Math.abs(now.y - before.y) < 0.5, `${other} keeps its y`);
    assert.ok(b.y - b.h / 2 > now.y + now.h / 2, `the open card is under ${other}`);
  }
  const slot = open.scene.nodes(".cgw-slot")[0];
  assert.ok(Math.abs(slot.x - bShut.x) < 0.5);
  assert.equal(open.cy.nodes(".tray-card.card-tucked").length, 3);
  open.cy.destroy();
  shut.cy.destroy();
});
