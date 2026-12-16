import assert from "node:assert/strict";
import { test } from "node:test";

import cytoscape from "cytoscape";

import { BoardScene, type SceneItem } from "./boardScene.ts";

import { INGRESS_OFF_CLASS, LEFT_RESERVE_CLASS, placeLoadBalancerCard } from "./layout.ts";

function api(id: string, name: string, region: string) {
  return {
    data: {
      id,
      nodeLabel: "ApiGateway",
      displayLabel: name,
      node: {
        properties: {
          accountId: "111111111111",
          accountAlias: "example-account",
          name,
          apiId: id,
          region,
        },
      },
    },
    classes: "ApiGateway tray-card",
  };
}

const scene = new BoardScene();

function place() {
  scene.clear("ingress");
  scene.anchors.set("tgw-1", { borderX: 1100, midY: 220, vx: 1040, lineY: 260 });
  const cy = cytoscape({
    headless: true,
    styleEnabled: true,
    elements: [
      api("zeta-id", "zeta", "eu-central-1"),
      api("alpha-id", "alpha", "eu-central-1"),
      api("west-id", "west", "eu-west-1"),
      {
        data: {
          id: "tgw-1",
          nodeLabel: "TransitGateway",
          node: {
            properties: {
              accountId: "111111111111",
              region: "eu-central-1",
              accountAlias: "example-account",
            },
          },
        },
        classes: "TransitGateway",
      },
    ],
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

test("API Gateway rows follow the revealed region", () => {
  const { cy } = place();
  assert.equal(scene.nodes(".cgw-title").filter((n) => n.data("cgwLabel") === "API Gateways").length, 1);
  const pills = scene.nodes(".cgw-pill").map((n) => String(n.data("cgwLabel")));
  assert.deepEqual(pills, ["eu-central-1"]);

  const alpha = cy.getElementById("alpha-id");
  const zeta = cy.getElementById("zeta-id");
  const west = cy.getElementById("west-id");
  assert.equal(alpha.hasClass(INGRESS_OFF_CLASS), false);
  assert.equal(zeta.hasClass(INGRESS_OFF_CLASS), false);
  assert.equal(west.hasClass(INGRESS_OFF_CLASS), true);
  assert.equal(alpha.hasClass(LEFT_RESERVE_CLASS), true);
  assert.equal(west.hasClass(LEFT_RESERVE_CLASS), false);
  assert.equal(alpha.parent().empty(), true);
  assert.ok(alpha.position("x") < zeta.position("x"));

  const lit = scene.nodes(".chip-route").filter((n) => n.data("a") === "alpha-id" && n.data("b") === "tgw-1");
  assert.ok(lit.length > 0);
  const westLit = scene.nodes(".chip-route").filter((n) => n.data("a") === "west-id");
  assert.equal(westLit.length, 0);
  cy.destroy();
});

function placeApis(apis: ReturnType<typeof api>[], regions: string[]) {
  scene.clear("ingress");
  const cy = cytoscape({ headless: true, styleEnabled: true, elements: apis });
  placeLoadBalancerCard(cy, "111111111111", { spineX: 900, spineY1: 40, spineY2: 800, boardTop: 40 }, new Set(regions), scene);
  return cy;
}

test("an ingress card holds at most two objects per row", () => {
  // Two one-object regions share a row.
  let cy = placeApis([api("a1", "a1", "eu-central-1"), api("b1", "b1", "eu-west-1")], ["eu-central-1", "eu-west-1"]);
  assert.equal(cy.getElementById("a1").position("y"), cy.getElementById("b1").position("y"));
  cy.destroy();
  // Three objects in one region: two, then one, in two columns.
  cy = placeApis(
    [api("x1", "x1", "eu-central-1"), api("x2", "x2", "eu-central-1"), api("x3", "x3", "eu-central-1"), api("y1", "y1", "eu-west-1")],
    ["eu-central-1", "eu-west-1"],
  );
  const y = (id: string) => cy.getElementById(id).position("y");
  const x = (id: string) => cy.getElementById(id).position("x");
  assert.equal(y("x1"), y("x2"));
  assert.ok(y("x3") > y("x1"));
  assert.equal(x("x3"), x("x1"));
  // The next region starts on a row of its own, under the first.
  assert.ok(y("y1") > y("x3"));
  cy.destroy();
});

test("every ingress tier keeps its title, and empty tiers have no box", () => {
  const cy = placeApis([], []);
  const titles = scene.nodes(".cgw-title").map((n) => n.data("cgwLabel"));
  assert.deepEqual(titles, ["Load Balancers", "API Gateways", "WAF Regional", "CloudFront", "WAF Global"]);
  assert.equal(scene.nodes(".cgw-slot").length, 0);
  assert.equal(scene.nodes(".cgw-rule").length, 4);
  cy.destroy();
});
