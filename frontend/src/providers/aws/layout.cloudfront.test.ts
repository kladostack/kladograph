import assert from "node:assert/strict";
import { test } from "node:test";

import cytoscape from "cytoscape";

import { BoardScene, type SceneItem } from "./boardScene.ts";

import { placeLoadBalancerCard } from "./layout.ts";

function distribution(id: string, name: string) {
  return {
    data: {
      id,
      nodeLabel: "CloudFront",
      displayLabel: name,
      node: {
        properties: {
          accountId: "111111111111",
          accountAlias: "example-account",
          name,
          distributionId: id,
        },
      },
    },
    classes: "CloudFront tray-card",
  };
}

const scene = new BoardScene();

function place(ids: { id: string; name: string }[]) {
  scene.clear("ingress");
  const cy = cytoscape({
    headless: true,
    styleEnabled: true,
    elements: ids.map((item) => distribution(item.id, item.name)),
  });
  placeLoadBalancerCard(
    cy,
    "111111111111",
    { spineX: 900, spineY1: 40, spineY2: 800, boardTop: 40 },
    new Set(["eu-central-1"]),
    scene,
  );
  return { cy, scene };
}

function outer(node: cytoscape.NodeSingular | SceneItem) {
  const w = node.width();
  const h = node.height();
  const x = node.position("x");
  const y = node.position("y");
  return { x1: x - w / 2, y1: y - h / 2, x2: x + w / 2, y2: y + h / 2 };
}

test("CloudFront rows sit in one global region card", () => {
  const { cy } = place([
    { id: "dist-b", name: "zeta" },
    { id: "dist-a", name: "alpha" },
  ]);
  const pills = scene.nodes(".cgw-pill").filter((n) => n.data("cgwLabel") === "global");
  assert.equal(pills.length, 1);
  assert.equal(scene.nodes(".cgw-title").filter((n) => n.data("cgwLabel") === "CloudFront").length, 1);
  const regions = scene.nodes(".cgw-region").filter((n) => n.data("globalRegion") === true);
  assert.equal(regions.length, 1);
  const region = regions[0];
  assert.equal(region.data("regionName"), undefined);
  const regionBox = outer(region);
  const account = scene.nodes(".cgw-account").filter((n) => n.data("accountId") === "111111111111");
  assert.equal(account.length, 1);
  const accountBox = outer(account[0]);
  assert.ok(regionBox.x1 >= accountBox.x1 - 0.5);
  assert.ok(regionBox.x2 <= accountBox.x2 + 0.5);
  assert.ok(regionBox.y1 >= accountBox.y1 - 0.5);
  assert.ok(regionBox.y2 <= accountBox.y2 + 0.5);

  const alpha = cy.getElementById("dist-a");
  const zeta = cy.getElementById("dist-b");
  assert.equal(alpha.parent().empty(), true);
  assert.equal(zeta.parent().empty(), true);
  assert.equal(alpha.data("node").properties.region, undefined);
  assert.equal(zeta.data("node").properties.region, undefined);
  for (const node of [alpha, zeta]) {
    const box = outer(node);
    assert.ok(box.x1 >= regionBox.x1);
    assert.ok(box.x2 <= regionBox.x2);
    assert.ok(box.y1 >= regionBox.y1);
    assert.ok(box.y2 <= regionBox.y2);
  }
  assert.ok(alpha.position("x") < zeta.position("x"));
  cy.destroy();
});

test("one CloudFront distribution is a single column in the global card", () => {
  const { cy } = place([{ id: "dist-only", name: "only" }]);
  const region = scene.nodes(".cgw-region").filter((n) => n.data("globalRegion") === true)[0];
  const only = cy.getElementById("dist-only");
  assert.equal(only.parent().empty(), true);
  assert.equal(only.data("node").properties.region, undefined);
  const regionBox = outer(region);
  const box = outer(only);
  assert.ok(box.x1 >= regionBox.x1);
  assert.ok(box.x2 <= regionBox.x2);
  const wires = scene.nodes(".cgw-wire");
  assert.ok(wires.length > 0);
  cy.destroy();
});

test("a CloudFront route runs to the port of its account's transit gateway", () => {
  scene.clear("ingress");
  const cy = cytoscape({
    headless: true,
    styleEnabled: true,
    elements: [
      distribution("dist-a", "alpha"),
      {
        data: {
          id: "tgw-1",
          nodeLabel: "TransitGateway",
          node: { properties: { accountId: "111111111111", region: "eu-central-1" } },
        },
        classes: "TransitGateway tray-card",
      },
    ],
  });
  // A tucked transit gateway's anchor is its card's port on the backbone.
  scene.anchors.set("tgw-1", { borderX: 960, midY: 300, vx: 900, lineY: 320 });
  placeLoadBalancerCard(
    cy,
    "111111111111",
    { spineX: 900, spineY1: 40, spineY2: 800, boardTop: 40 },
    new Set(["eu-central-1"]),
    scene,
  );
  const route = scene.nodes(".chip-route-overview").filter((n) => n.data("a") === "dist-a" && n.data("b") === "tgw-1");
  assert.ok(route.length > 0);
  const reachesPort = route.some((n) => Math.abs(n.y - 300) < 1 && n.x + n.w / 2 >= 960 - 0.5);
  assert.ok(reachesPort);
  scene.anchors.delete("tgw-1");
  cy.destroy();
});
