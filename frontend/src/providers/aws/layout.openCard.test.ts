import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import cytoscape from "cytoscape";

import { BoardScene } from "./boardScene.ts";
import { arrangeAws } from "./layout.ts";

const HUB = "111111111111";

const row = (id: string, label: string, accountId: string, region: string) => ({
  data: { id, nodeLabel: label, displayLabel: id, tgwMode: "shared", collapsed: true, node: { properties: { accountId, name: id, region } } },
  classes: `${label} tray-card`,
});

const graphs: cytoscape.Core[] = [];
afterEach(() => {
  // A live graph keeps a timer running, which would hold the test process open.
  for (const cy of graphs.splice(0)) cy.destroy();
});

test("an isolated open card wraps its regions before the end of its tier", () => {
  const elements = [
    ...[1, 2, 3, 4, 5, 6].map((i) => row(`cgw-${i}`, "CustomerGateway", HUB, "eu-central-1")),
    row("cgw-7", "CustomerGateway", HUB, "eu-west-1"),
    ...Array.from({ length: 28 }, (_, i) => row(`tgw-${i}`, "TransitGateway", String(222222222200 + i), "eu-central-1")),
  ];
  const lay = (width: number, open: ReadonlySet<string>) => {
    const cy = cytoscape({ headless: true, styleEnabled: true, elements });
    graphs.push(cy);
    cy.width = () => width;
    cy.height = () => 960;
    const scene = new BoardScene();
    arrangeAws(cy, { current: null }, false, open, scene, null, true);
    return scene;
  };
  const hub = (scene: BoardScene) => scene.nodes(".core-card").find((n) => n.data("accountId") === HUB)!;
  const open = new Set([String(hub(lay(1200, new Set())).data("cardKey"))]);
  // Below 1050 the tier is narrower than one region, which cannot wrap.
  for (let width = 1050; width <= 2600; width += 50) {
    const scene = lay(width, open);
    const card = hub(scene);
    assert.equal(card.data("open"), true);
    const tier = scene.nodes(".cgw-title").find((n) => n.data("cgwLabel") === "Shared Transit Gateways")!;
    const over = card.position("x") + card.width() / 2 - (tier.position("x") + tier.width() / 2);
    assert.ok(over <= 0.5, `at ${width}px wide the card ends ${over} past its tier`);
  }
});
