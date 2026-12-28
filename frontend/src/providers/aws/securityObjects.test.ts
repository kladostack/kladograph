import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

import cytoscape from "cytoscape";

import { getStylesheet } from "../../style.ts";
import { boardPalette } from "./boardPalette.ts";
import { BoardScene } from "./boardScene.ts";
import { ACCOUNT_OBJ_CLASS, arrangeAws } from "./layout.ts";
import { bezier, DetailViewSecurityObjectRule, SECURITY_SLOT_CLASS, SecurityObjects, type SecurityFocus } from "./securityObjects.ts";

const focus = (over: Partial<SecurityFocus> = {}): SecurityFocus => ({ kinds: ["sg", "acl"], ownerId: "sub", vpcId: "vpc", protectedIds: ["sub"], ...over });

test("a subnet shows both objects, a VPC its security groups", () => {
  assert.deepEqual(DetailViewSecurityObjectRule, { Subnet: ["sg", "acl"], Vpc: ["sg"] });
});

test("the turn starts and ends on the icon's face", () => {
  const ease = [0.45, 0, 0.25, 1] as const;
  assert.deepEqual([bezier(-1, ease), bezier(0, ease), bezier(1, ease), bezier(2, ease)], [0, 0, 1, 1]);
  const steps = [0.1, 0.3, 0.5, 0.7, 0.9].map((t) => bezier(t, ease));
  assert.deepEqual([...steps].sort((a, b) => a - b), steps);
  assert.ok(Math.abs(bezier(0.5, [0, 0, 1, 1]) - 0.5) < 1e-4);
});

test("the same selection again is no change, and a new one drops the hover", () => {
  const scene = new BoardScene();
  let touched = 0;
  scene.onChange(() => touched++);
  scene.setSecurityFocus(focus());
  const first = scene.securityFocus();
  scene.setSecurityHover("acl");
  scene.setSecurityHover("acl");
  assert.equal(touched, 2);
  scene.setSecurityFocus(focus({ protectedIds: ["sub", "sub2"] }));
  assert.equal(scene.securityFocus(), first);
  assert.deepEqual(first!.protectedIds, ["sub", "sub2"]);
  assert.deepEqual([touched, scene.securityHover()], [2, "acl"]);
  scene.setSecurityFocus(focus({ ownerId: "other" }));
  assert.deepEqual([touched, scene.securityHover()], [3, null]);
  scene.setSecurityFocus(null);
  assert.equal(scene.securityFocus(), null);
});

test("a slot is found by its kind and its open VPC", () => {
  const scene = new BoardScene();
  const sg = scene.add("board", 0, 0, 10, 10, SECURITY_SLOT_CLASS, { kind: "sg", vpcId: "vpc" });
  assert.equal(scene.securitySlot("sg", "vpc"), sg);
  assert.equal(scene.securitySlot("acl", "vpc"), null);
  assert.equal(scene.securitySlot("sg", "other"), null);
});

// ---- Drawing, on a canvas that counts calls ----

function fakeCanvas(t: TestContext, calm: boolean) {
  const calls: string[] = [];
  const ctx = new Proxy({} as Record<string, unknown>, {
    get: (own, key: string) => own[key] ?? (() => calls.push(key)),
    set: (own, key: string, value) => ((own[key] = value), true),
  });
  const g = globalThis as unknown as Record<string, unknown>;
  const saved = { document: g.document, window: g.window, Path2D: g.Path2D, raf: g.requestAnimationFrame, caf: g.cancelAnimationFrame };
  const frames: (() => void)[] = [];
  g.document = { createElement: () => ({ getContext: () => ctx, width: 100, height: 100, className: "", remove: () => calls.push("remove") }) };
  g.window = { devicePixelRatio: 1, matchMedia: () => ({ matches: calm }) };
  g.Path2D = class {
    rect() {}
    roundRect() {
      calls.push("roundRect");
    }
  };
  g.requestAnimationFrame = (f: () => void) => frames.push(f);
  g.cancelAnimationFrame = () => {};
  t.after(() => Object.assign(g, { document: saved.document, window: saved.window, Path2D: saved.Path2D, requestAnimationFrame: saved.raf, cancelAnimationFrame: saved.caf }));
  return { calls, frames, ctx: ctx as unknown as CanvasRenderingContext2D };
}

function drawing(t: TestContext, { calm = true, moving = () => false } = {}) {
  const fake = fakeCanvas(t, calm);
  const cy = cytoscape({ headless: true, styleEnabled: true, elements: [{ data: { id: "sub" } }] });
  t.after(() => cy.destroy());
  const scene = new BoardScene();
  for (const kind of ["sg", "acl"]) scene.add("board", 100, 100, 60, 60, SECURITY_SLOT_CLASS, { kind, vpcId: "vpc" });
  const layer = new SecurityObjects(cy, scene, () => boardPalette("light"), moving, () => fake.calls.push("lens"));
  return { ...fake, scene, layer, count: (name: string) => fake.calls.filter((c) => c === name).length };
}

test("nothing is drawn with no selection, or while the board moves", (t) => {
  let moving = true;
  const d = drawing(t, { moving: () => moving });
  d.layer.draw();
  d.scene.setSecurityFocus(focus());
  d.layer.draw();
  d.layer.paintLens(d.ctx, 1, { x: 0, y: 0 }, 1);
  assert.equal(d.count("stroke"), 0);
  moving = false;
  d.layer.draw();
  assert.ok(d.count("stroke") > 0);
});

test("a hovered network ACL sheathes its subnets, and security groups do not", (t) => {
  const d = drawing(t);
  d.scene.setSecurityFocus(focus({ protectedIds: ["sub", "gone"] }));
  d.scene.setSecurityHover("sg");
  d.layer.draw();
  assert.equal(d.count("roundRect"), 0);
  d.scene.setSecurityHover("acl");
  d.layer.draw();
  // The band around the one subnet on the page, and its box cut out of it.
  assert.equal(d.count("roundRect"), 2);
});

test("a new selection turns the icons, and reduced motion keeps them still", (t) => {
  const moving = drawing(t, { calm: false });
  moving.scene.setSecurityFocus(focus());
  moving.layer.draw();
  assert.ok(moving.count("drawImage") > 0, "drawn in strips");
  assert.equal(moving.frames.length, 1, "and asks for the next frame");
  moving.frames[0]();
  assert.equal(moving.count("lens"), 1);
  const still = drawing(t);
  still.scene.setSecurityFocus(focus());
  still.layer.draw();
  assert.deepEqual([still.count("drawImage"), still.frames.length], [0, 0]);
  still.layer.paintLens(still.ctx, 3, { x: 0, y: 0 }, 1);
  still.layer.destroy();
  assert.equal(still.count("remove"), 1);
});

// ---- The page ----

const VPC_NAME_H = 25;

// A page with one transit gateway, `gateways` customer gateways, and three VPCs
// of different sizes. `open` is the open one. The children of all three exist
// either way, as they do on the map.
function page(t: TestContext, open: string | null, { secured = true, w = 1600, h = 900, gateways = 0 } = {}) {
  const acct = { accountId: "111111111111", accountAlias: "example-account", region: "eu-central-1" };
  const data = (id: string, label: string, extra: Record<string, unknown>) => ({ id, nodeLabel: label, displayLabel: id, node: { properties: acct }, ...extra });
  const row = (id: string, label: string, extra: Record<string, unknown> = {}) => ({ data: data(id, label, { ...extra }), classes: `${label} ${ACCOUNT_OBJ_CLASS}` });
  const vpc = (id: string, subnets: number) => [
    { data: data(id, "Vpc", { parent: "region", collapsed: id !== open, attachedTgws: ["tgw"], ...(secured && { hasSecurityObjects: true }) }), classes: "Vpc" },
    { data: data(`${id}-az`, "AvailabilityZone", { parent: id }), classes: "AvailabilityZone" },
    ...Array.from({ length: subnets }, (_, i) => ({ data: data(`${id}-s${i}`, "Subnet", { parent: `${id}-az` }), classes: "Subnet" })),
  ];
  const cy = cytoscape({
    headless: true,
    styleEnabled: true,
    style: getStylesheet() as cytoscape.StylesheetJson,
    elements: [
      row("tgw", "TransitGateway", { tgwMode: "standalone", trayLabel: "tgw", collapsed: false }),
      row("rt", "TgwRouteTable", { ownerTgw: "tgw" }),
      ...Array.from({ length: gateways }, (_, i) => row(`cgw${i}`, "CustomerGateway")),
      { data: { id: "region", nodeLabel: "Region", displayLabel: "eu-central-1" }, classes: "Region" },
      ...vpc("a", 2),
      ...vpc("b", 6),
      ...vpc("c", 12),
    ],
  });
  t.after(() => cy.destroy());
  cy.width = () => w;
  cy.height = () => h;
  for (const id of ["a", "b", "c"]) {
    if (id === open) continue;
    const vpc = cy.getElementById(id);
    vpc.descendants().style("display", "none");
    // Headless Cytoscape cannot measure text: add the two-line name's height.
    const measured = vpc.boundingBox.bind(vpc);
    vpc.boundingBox = (options) => {
      const b = measured(options);
      return options?.includeLabels ? { ...b, y2: b.y2 + VPC_NAME_H, h: b.h + VPC_NAME_H } : b;
    };
  }
  const scene = new BoardScene();
  arrangeAws(cy, { current: null }, false, new Set(), scene, acct.accountId);
  return { cy, scene, width: scene.accountFrame!.x2 - scene.accountFrame!.x1, height: scene.accountFrame!.y2 - scene.accountFrame!.y1 };
}

// The rule holds while the upper tiers are what limits the page. With little in
// them the page is at its natural size, and shrinks when a large VPC opens.
for (const [w, h] of [[1600, 900], [1920, 1080], [1280, 720]] as const) {
  for (const secured of [true, false]) {
    test(`the page keeps one size with any VPC open or none, ${w}x${h}${secured ? "" : ", no security objects"}`, (t) => {
      const at = { secured, w, h, gateways: 60 };
      const closed = page(t, null, at);
      assert.ok(closed.width > w, "the upper tiers limit this page");
      for (const open of ["a", "b", "c"]) {
        const opened = page(t, open, at);
        assert.ok(Math.abs(opened.width - closed.width) < 0.01, `${open}: ${opened.width} and ${closed.width}`);
        assert.ok(Math.abs(opened.height - closed.height) < 0.01, open);
      }
    });
  }
}

test("an open VPC is whole on the page, however little is above it", (t) => {
  for (const open of ["a", "b", "c"]) {
    for (const gateways of [0, 60]) {
      const { cy, width, height } = page(t, open, { gateways });
      const box = cy.getElementById(open).boundingBox({});
      assert.ok(box.x1 >= 0 && box.x2 <= width && box.y2 <= height, `${open}, ${gateways} gateways`);
    }
  }
});

test("both places are right of the open container, one over the other, on the page", (t) => {
  for (const open of ["a", "b", "c"]) {
    const { cy, scene, width } = page(t, open);
    const box = cy.getElementById(open).boundingBox({});
    const sg = scene.securitySlot("sg", open)!;
    const acl = scene.securitySlot("acl", open)!;
    assert.ok(sg.x - sg.w / 2 > box.x2 && sg.x === acl.x);
    assert.ok(sg.y + sg.h / 2 < acl.y - acl.h / 2);
    assert.ok(sg.x + sg.w / 2 < width);
  }
});

test("there is no place for them on a closed VPC, or with nothing collected", (t) => {
  assert.equal(page(t, null).scene.nodes(`.${SECURITY_SLOT_CLASS}`).length, 0);
  assert.equal(page(t, "a", { secured: false }).scene.nodes(`.${SECURITY_SLOT_CLASS}`).length, 0);
});
