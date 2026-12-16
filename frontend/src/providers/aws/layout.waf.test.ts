import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import cytoscape from "cytoscape";

import { BoardScene } from "./boardScene.ts";
import { placeLoadBalancerCard } from "./layout.ts";

const ACCOUNT = "111111111111";

function acl(id: string, name: string, region?: string) {
  return {
    data: {
      id,
      nodeLabel: "WafWebAcl",
      displayLabel: name,
      node: { properties: { accountId: ACCOUNT, name, ...(region ? { region } : {}) } },
    },
    classes: "WafWebAcl tray-card",
  };
}

const graphs: cytoscape.Core[] = [];
afterEach(() => {
  // A live graph keeps a timer running, which would hold the test process open.
  for (const cy of graphs.splice(0)) cy.destroy();
});

function place(elements: ReturnType<typeof acl>[], regions = ["eu-central-1"]) {
  const scene = new BoardScene();
  const cy = cytoscape({ headless: true, styleEnabled: true, elements });
  graphs.push(cy);
  placeLoadBalancerCard(cy, ACCOUNT, { spineX: 1500, spineY1: 40, spineY2: 800, boardTop: 40 }, new Set(regions), scene);
  return { cy, scene };
}

function titles(scene: BoardScene) {
  return scene
    .nodes(".cgw-title")
    .sort((a, b) => a.y - b.y)
    .map((n) => String(n.data("cgwLabel")));
}

test("the ingress table keeps its five tier titles in order, empty or not", () => {
  const { scene } = place([]);
  assert.deepEqual(titles(scene), ["Load Balancers", "API Gateways", "WAF Regional", "CloudFront", "WAF Global"]);
  assert.equal(scene.nodes(".cgw-rule").length, 4);
  assert.ok(scene.nodes(".cgw-title").every((n) => n.data("empty") === true));
});

test("a regional web ACL follows the revealed region", () => {
  const { cy, scene } = place([acl("a", "alpha", "eu-central-1"), acl("b", "beta", "us-east-1")]);
  assert.ok(cy.getElementById("a").hasClass("left-reserve"));
  assert.ok(cy.getElementById("b").hasClass("lr-off"));
  const card = scene.nodes(".cgw-account").find((n) => n.data("tierName") === "WAF Regional");
  assert.deepEqual(card?.data("members"), ["a"]);
});

test("a global web ACL shows on any reveal, in a global region card", () => {
  const { cy, scene } = place([acl("g", "edge")]);
  assert.ok(cy.getElementById("g").hasClass("left-reserve"));
  const region = scene.nodes(".cgw-region").find((n) => n.data("tierName") === "WAF Global");
  assert.equal(region?.data("globalRegion"), true);
  assert.deepEqual(region?.data("members"), ["g"]);
});

test("the two web ACL tiers are not mixed", () => {
  const { scene } = place([acl("g", "edge"), acl("r", "web", "eu-central-1")]);
  const members = (tier: string) =>
    scene.nodes(".cgw-account").find((n) => n.data("tierName") === tier)?.data("members");
  assert.deepEqual(members("WAF Regional"), ["r"]);
  assert.deepEqual(members("WAF Global"), ["g"]);
});
