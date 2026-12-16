import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import cytoscape from "cytoscape";

import { BoardScene } from "./boardScene.ts";
import { boardUnit, INGRESS_TABLE_UNITS, leftReserveWidth, placeLoadBalancerCard } from "./layout.ts";

const ACCOUNT = "111111111111";
const REGION = "eu-central-1";
const SPINE = 1500;

function lb(id: string, region = REGION) {
  return {
    data: {
      id,
      nodeLabel: "LoadBalancer",
      displayLabel: id,
      node: { properties: { accountId: ACCOUNT, name: id, region } },
    },
    classes: "LoadBalancer tray-card",
  };
}

function distribution(id: string) {
  return {
    data: { id, nodeLabel: "CloudFront", displayLabel: id, node: { properties: { accountId: ACCOUNT, name: id } } },
    classes: "CloudFront tray-card",
  };
}

function shield(tier: string, protectedIds: string[]) {
  return {
    data: {
      id: `shield|${ACCOUNT}|${tier}`,
      nodeLabel: "ShieldTier",
      displayLabel: "AWS Shield",
      shieldTier: tier,
      protectedIds,
      node: { properties: { accountId: ACCOUNT } },
    },
    classes: "ShieldTier tray-card",
  };
}

const graphs: cytoscape.Core[] = [];
afterEach(() => {
  // A live graph keeps a timer running, which would hold the test process open.
  for (const cy of graphs.splice(0)) cy.destroy();
});

function place(elements: cytoscape.ElementDefinition[]) {
  const scene = new BoardScene();
  const cy = cytoscape({ headless: true, styleEnabled: true, elements });
  graphs.push(cy);
  // A gateway on the board, so lit routes have a far end.
  cy.add({ data: { id: "tgw", nodeLabel: "TransitGateway", node: { properties: { accountId: ACCOUNT, region: REGION } } }, classes: "TransitGateway" });
  scene.anchors.set("tgw", { borderX: 1560, midY: 100, vx: 1540, lineY: 120 });
  scene.forgetGraph();
  placeLoadBalancerCard(cy, ACCOUNT, { spineX: SPINE, spineY1: 40, spineY2: 800, boardTop: 40 }, new Set([REGION]), scene);
  return { cy, scene };
}

test("the reserve holds the ddos-protection table whether or not it is used", () => {
  assert.equal(leftReserveWidth(), 2.2 * boardUnit() + 110 + 24 + 18);
});

test("a Shield object spans its tier's account card, left of the ingress table", () => {
  const id = `shield|${ACCOUNT}|LoadBalancer`;
  const { cy, scene } = place([lb("a"), lb("b"), lb("c"), shield("LoadBalancer", ["a"])]);
  const object = cy.getElementById(id);
  const card = scene.nodes(".cgw-account").find((n) => n.data("tierName") === "Load Balancers")!;
  assert.ok(object.hasClass("left-reserve"));
  assert.equal(object.data("boxH"), card.h);
  assert.equal(object.position("y"), card.y);
  const tableLeft = SPINE - 18 - INGRESS_TABLE_UNITS * boardUnit();
  assert.equal(object.position("x"), tableLeft - 24 - 55);
});

test("no revealed protected row, no Shield object", () => {
  const { cy } = place([lb("a"), lb("far", "us-east-1"), shield("LoadBalancer", ["far"])]);
  assert.ok(cy.getElementById(`shield|${ACCOUNT}|LoadBalancer`).hasClass("lr-off"));
});

test("the tier's wire reaches the Shield object and carries its lit route", () => {
  const id = `shield|${ACCOUNT}|CloudFront`;
  const { cy, scene } = place([distribution("d"), shield("CloudFront", ["d"])]);
  const x = cy.getElementById(id).position("x");
  const wires = scene.nodes(".chip-trace").filter((n) => Math.abs(n.x - n.w / 2 - x) < 1 || Math.abs(n.x - x) < 1);
  assert.ok(wires.length >= 2);
  const routes = scene.nodes(".chip-route-overview").filter((n) => n.data("a") === id && n.data("b") === "tgw");
  assert.ok(routes.length > 0);
  assert.ok(routes.some((n) => n.x - n.w / 2 <= x + 1));
});

test("a Shield in one tier does not show for another", () => {
  const { cy } = place([lb("a"), distribution("d"), shield("CloudFront", ["d"])]);
  const object = cy.getElementById(`shield|${ACCOUNT}|CloudFront`);
  const card = cy.getElementById("d").position("y");
  assert.ok(Math.abs(object.position("y") - card) < 200);
  assert.equal(cy.getElementById(`shield|${ACCOUNT}|LoadBalancer`).length, 0);
});

test("an orphan or Other Shield object never shows on the overview", () => {
  const { cy } = place([lb("a"), distribution("d"), shield("LoadBalancer", []), shield("Other", [])]);
  assert.ok(cy.getElementById(`shield|${ACCOUNT}|LoadBalancer`).hasClass("lr-off"));
  assert.ok(cy.getElementById(`shield|${ACCOUNT}|Other`).hasClass("lr-off"));
});
