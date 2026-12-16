import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import cytoscape from "cytoscape";

import { BoardScene } from "./boardScene.ts";
import { placeLoadBalancerCard } from "./layout.ts";

const ACCOUNT = "111111111111";
const REGION = "eu-central-1";

function row(id: string, label: string, region: string | null = REGION) {
  return {
    data: {
      id,
      nodeLabel: label,
      displayLabel: id,
      node: { properties: { accountId: ACCOUNT, name: id, ...(region ? { region } : {}) } },
    },
    classes: `${label} tray-card`,
  };
}

function shield(tier: string, protectedIds: string[]) {
  return {
    data: {
      id: "shield",
      nodeLabel: "ShieldTier",
      displayLabel: "AWS Shield",
      shieldTier: tier,
      protectedIds,
      node: { properties: { accountId: ACCOUNT } },
    },
    classes: "ShieldTier tray-card",
  };
}

function link(source: string, target: string, linkKind: string) {
  return { data: { id: `${source}|${target}`, source, target, linkKind }, classes: "board-link" };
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
  placeLoadBalancerCard(cy, ACCOUNT, { spineX: 1500, spineY1: 40, spineY2: 800, boardTop: 40 }, new Set([REGION]), scene);
  return scene;
}

function pairs(scene: BoardScene) {
  const found = new Set<string>();
  for (const n of scene.nodes(".chip-relation")) found.add(`${String(n.data("a"))}>${String(n.data("b"))}`);
  return [...found].sort();
}

test("a web ACL has one route to each object it protects", () => {
  const scene = place([
    row("acl", "WafWebAcl"),
    row("lb-a", "LoadBalancer"),
    row("api", "ApiGateway"),
    link("acl", "lb-a", "protect"),
    link("acl", "api", "protect"),
  ]);
  assert.deepEqual(pairs(scene), ["acl>api", "acl>lb-a"]);
});

test("two objects under one Shield have no route between them", () => {
  const scene = place([
    row("lb-a", "LoadBalancer"),
    row("lb-b", "LoadBalancer"),
    shield("LoadBalancer", ["lb-a", "lb-b"]),
    link("shield", "lb-a", "protect"),
    link("shield", "lb-b", "protect"),
  ]);
  assert.deepEqual(pairs(scene), ["shield>lb-a", "shield>lb-b"]);
});

test("an object that is not on the canvas gets no route", () => {
  const scene = place([
    row("acl", "WafWebAcl"),
    row("far", "LoadBalancer", "us-east-1"),
    row("dist", "CloudFront", null),
    link("acl", "far", "protect"),
    link("acl", "dist", "protect"),
  ]);
  assert.deepEqual(pairs(scene), ["acl>dist"]);
});

test("an API gateway routes to a balancer only when integrated", () => {
  const scene = place([
    row("api-a", "ApiGateway"),
    row("api-b", "ApiGateway"),
    row("lb", "LoadBalancer"),
    link("api-a", "lb", "integrate"),
  ]);
  assert.deepEqual(pairs(scene), ["api-a>lb"]);
});

test("a board link of another kind is not a relation", () => {
  const scene = place([row("lb", "LoadBalancer"), row("api", "ApiGateway"), link("lb", "api", "edge")]);
  assert.deepEqual(pairs(scene), []);
});

test("a relation route rides axis-aligned wire and reaches both tiers", () => {
  const scene = place([row("api", "ApiGateway"), row("lb", "LoadBalancer"), link("api", "lb", "integrate")]);
  const segments = scene.nodes(".chip-relation");
  assert.ok(segments.every((n) => n.w === 8 || n.h === 8));
  const spine = segments.filter((n) => Math.abs(n.x - 1500) < 1 && n.h > n.w);
  assert.ok(spine.length >= 1);
});

test("only a protection's segments carry the green sheath class", () => {
  const scene = place([
    row("acl", "WafWebAcl"),
    row("api", "ApiGateway"),
    row("lb", "LoadBalancer"),
    link("acl", "api", "protect"),
    link("api", "lb", "integrate"),
  ]);
  const segs = scene.nodes(".chip-relation");
  const sheathed = new Set(segs.filter((n) => n.cls.has("chip-protect")).map((n) => `${n.data("a")}>${n.data("b")}`));
  assert.deepEqual([...sheathed], ["acl>api"]);
  assert.ok(segs.some((n) => n.data("a") === "api" && !n.cls.has("chip-protect")));
});

test("a card's right-edge object leads straight out to the backbone", () => {
  const scene = place([row("lb-a", "LoadBalancer"), row("lb-b", "LoadBalancer")]);
  const cy = graphs[graphs.length - 1];
  const left = cy.getElementById("lb-a");
  const right = cy.getElementById("lb-b");
  const rightEdge = right.position("x") + 110;
  const stubs = scene.nodes(".chip-trace").filter((n) => n.w > n.h);
  const out = stubs.find((n) => Math.abs(n.y - right.position("y")) < 1 && Math.abs(n.x - n.w / 2 - rightEdge) < 1)!;
  assert.ok(out, "the right object has a stub from its right edge");
  assert.ok(Math.abs(out.x + out.w / 2 - 1500) < 1, "and it ends on the backbone");
  const inner = stubs.find((n) => Math.abs(n.y - left.position("y")) < 1 && n.x < right.position("x"))!;
  assert.ok(inner.x + inner.w / 2 < right.position("x") - 110, "the left object stops in the gutter");
});

test("objects stacked in one column keep room for two rings between them", () => {
  place([row("lb-a", "LoadBalancer"), row("lb-b", "LoadBalancer"), row("lb-c", "LoadBalancer")]);
  const cy = graphs[graphs.length - 1];
  const a = cy.getElementById("lb-a");
  const c = cy.getElementById("lb-c");
  const gap = c.position("y") - a.position("y") - 44;
  assert.ok(gap >= 14, `gap ${gap}`);
});

test("a route between two objects on the backbone lights only the backbone between them", () => {
  const scene = place([row("api", "ApiGateway"), row("lb", "LoadBalancer"), link("api", "lb", "integrate")]);
  const cy = graphs[graphs.length - 1];
  const ys = ["api", "lb"].map((id) => cy.getElementById(id).position("y"));
  const spine = scene.nodes(".chip-relation").filter((n) => Math.abs(n.x - 1500) < 1 && n.h > n.w);
  const top = Math.min(...spine.map((n) => n.y - n.h / 2));
  const bottom = Math.max(...spine.map((n) => n.y + n.h / 2));
  assert.ok(Math.abs(top - Math.min(...ys)) < 1, "starts at the upper object");
  assert.ok(Math.abs(bottom - Math.max(...ys)) < 1, "ends at the lower object, not at its row line");
});

