import assert from "node:assert/strict";
import { test } from "node:test";

import { ACCT_PLATE_GAP, ACCT_PLATE_H, ROW_FONT, SUBNET_FONT } from "../../style.ts";
import { layerTextLabel, layerTextRule, type TextNode } from "./layerText.ts";

function node(classes: string, data: Record<string, unknown> = {}, at = { x: 100, y: 50 }, w = 220, h = 44): TextNode {
  const set = new Set(classes.split(" "));
  return { hasClass: (c) => set.has(c), data: (k) => data[k], position: () => at, width: () => w, height: () => h };
}

test("an overview row's name starts inside its left edge", () => {
  const n = node("CustomerGateway tray-card", { displayLabel: "office-berlin-cgw" });
  const rule = layerTextRule(n)!;
  assert.equal(rule.name, "row");
  assert.equal(rule.size, ROW_FONT);
  assert.equal(rule.align, "left");
  assert.deepEqual(rule.anchor(n), { x: 100 - 110 + 12, y: 50 });
  assert.equal(rule.maxW(n), 192);
  assert.equal(layerTextLabel(n), "office-berlin-cgw");
});

test("a transit gateway row shows its tray label", () => {
  const n = node("TransitGateway tray-card", { displayLabel: "icon text", trayLabel: "network-hub-eu-prod" });
  assert.equal(layerTextLabel(n), "network-hub-eu-prod");
});

test("the Shield tile and ingress column objects keep Cytoscape's label or none", () => {
  assert.equal(layerTextRule(node("ShieldTier tray-card")), null);
  assert.equal(layerTextRule(node("LoadBalancer acct-obj acct-ingress")), null);
});

test("a subnet's range is centred on its rectangle", () => {
  const n = node("Subnet acct-leaf", { displayLabel: "10.0.1.0/24" }, { x: 10, y: 20 }, 84, 54);
  const rule = layerTextRule(n)!;
  assert.equal(rule.name, "subnet");
  assert.equal(rule.size, SUBNET_FONT);
  assert.equal(rule.align, "center");
  assert.deepEqual(rule.anchor(n), { x: 10, y: 20 });
});

test("an account view object's name sits in the middle of the plate under it", () => {
  for (const classes of ["VpnGateway acct-obj", "TgwRouteTable acct-obj", "NatGateway acct-leaf"]) {
    const n = node(classes, { displayLabel: "x" }, { x: 0, y: 0 }, 48, 48);
    const rule = layerTextRule(n)!;
    assert.equal(rule.name, "plate");
    assert.deepEqual(rule.anchor(n), { x: 0, y: 24 + ACCT_PLATE_GAP + ACCT_PLATE_H / 2 });
  }
});
