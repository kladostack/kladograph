import assert from "node:assert/strict";
import { test } from "node:test";

import cytoscape from "cytoscape";

import { getStylesheet } from "../../style.ts";
import {
  DetailViewGridRule,
  DetailViewRoutingTierRule,
  GRID_N,
  GROUP_ACCOUNT_CLASS,
  GROUP_REGION_CLASS,
  MAIN_BACKBONE,
  ACCOUNT_LINES,
  LINE_ROW,
  LINE_SIDE,
  ROUTING_TIER_TITLE,
  TIER_BAND_CLASS,
  detailTierOf,
  flowPath,
  gridRect,
  groupKeyOf,
  natIgwRouteId,
  routePath,
  planAccountBoard,
  splitSides,
  subnetFlowId,
  subnetFlowPath,
  titleColumnX,
  type AccountBoardMetrics,
  type AccountBoardObject,
  type PlannedItem,
  flowDashes,
} from "./accountBoard.ts";
import { BoardScene } from "./boardScene.ts";
import { arrangeAws, ACCOUNT_OBJ_CLASS, type ChipBox } from "./layout.ts";

const M: AccountBoardMetrics = {
  cellW: 160,
  iconSize: 48,
  plateW: 152,
  plateH: 24,
  plateGap: 6,
  colGap: 16,
  titleW: 240,
  titleH: 24,
  titleGap: 24,
  groupHead: 30,
  tierGap: 24,
  toggleD: 30,
  toggleGap: 8,
  lineGap: 14,
  rowGap: 24,
  traceW: 2,
  viaD: 7,
  busLines: 3,
  busPitch: 6,
};
// Backbone at x = 1000, objects from 40 either side of it, titles from x = 0.
const AT = { spineX: 1000, inner: 40, top: 0, titleX: 0 };
const CGW = "Customer Gateways";

function obj(id: string, tier: string, extra: Partial<AccountBoardObject> = {}): AccountBoardObject {
  return {
    id,
    tier,
    accountId: "111111111111",
    account: "example-account",
    region: "eu-central-1",
    label: id,
    expandable: false,
    open: false,
    ...extra,
  };
}

const titles = (items: PlannedItem[]) => items.filter((i) => i.cls === "cgw-title");
const groups = (items: PlannedItem[], cls: string) => items.filter((i) => i.cls.includes(cls));
const left = (i: PlannedItem) => i.x - i.w / 2;
const right = (i: PlannedItem) => i.x + i.w / 2;

test("tiers keep the overview order and empty tiers are dropped", () => {
  const plan = planAccountBoard(
    [obj("tgw", "Shared Transit Gateways", { expandable: true }), obj("cgw", CGW), obj("master", "Master Transit Gateways")],
    6,
    M,
    AT,
  );
  assert.deepEqual(
    titles(plan.items).map((i) => i.data.cgwLabel),
    [CGW, "Master Transit Gateways", "Shared Transit Gateways"],
  );
  assert.equal(plan.items.filter((i) => i.cls === "cgw-rule").length, 0);
  const y = (id: string) => plan.positions.get(id)!.y;
  assert.ok(y("cgw") < y("master") && y("master") < y("tgw"));
});

test("a tier's title is at the far left, level with the middle of the tier", () => {
  const objects = ["a", "b", "c", "d", "e"].map((id) => obj(id, "VPN Gateways"));
  const plan = planAccountBoard(objects, 2, M, AT);
  const [title] = titles(plan.items);
  assert.equal(left(title), AT.titleX);
  assert.equal(title.data.noIcon, true);
  // Three rows: the title is centred between the tier's top and its last line.
  assert.ok(Math.abs(title.y - (plan.top + plan.spineY2) / 2) < 0.01);
  assert.ok(right(title) < Math.min(...objects.map((o) => plan.positions.get(o.id)!.x)));
});

test("a row splits evenly around the backbone, the left side taking the odd one", () => {
  const objects = ["a", "b", "c", "d", "e"].map((id) => obj(id, CGW));
  const plan = planAccountBoard(objects, 5, M, AT);
  const xs = objects.map((o) => plan.positions.get(o.id)!.x);
  assert.equal(xs.filter((x) => x < AT.spineX).length, 3);
  assert.equal(xs.filter((x) => x > AT.spineX).length, 2);
  // Sort order reads left to right across the backbone.
  assert.deepEqual([...xs].sort((p, q) => p - q), xs);
  // Both sides are packed against the backbone block.
  assert.equal(xs[2] + M.cellW / 2, AT.spineX - AT.inner);
  assert.equal(xs[3] - M.cellW / 2, AT.spineX + AT.inner);
  assert.equal(new Set(objects.map((o) => plan.positions.get(o.id)!.y)).size, 1);
});

test("a tier wraps at the column count and each row splits on its own", () => {
  const objects = ["a", "b", "c", "d", "e"].map((id) => obj(id, "VPN Gateways"));
  const plan = planAccountBoard(objects, 2, M, AT);
  assert.equal(new Set(objects.map((o) => plan.positions.get(o.id)!.y)).size, 3);
  assert.equal(new Set(objects.map((o) => plan.positions.get(o.id)!.x)).size, 2);
});

test("two accounts keep twice the space of two objects of one account", () => {
  const a = { accountId: "111111111111", account: "alpha" };
  const b = { accountId: "222222222222", account: "beta" };
  const objects = [
    obj("a1", CGW, { ...a, region: "eu-central-1" }),
    obj("a2", CGW, { ...a, region: "eu-west-1" }),
    obj("b1", CGW, b),
    // Right side, so the left holds a1, a2, b1.
    obj("b2", CGW, b),
    obj("b3", CGW, b),
  ];
  const plan = planAccountBoard(objects, 5, M, AT);
  const x = (id: string) => plan.positions.get(id)!.x;
  // Two regions of one account: no extra space.
  assert.equal(x("a2") - x("a1"), M.cellW + M.colGap);
  assert.equal(x("b1") - x("a2"), M.cellW + 2 * M.colGap);
  assert.equal(x("b3") - x("b2"), M.cellW + M.colGap);
});

test("one account rectangle per side, and one region rectangle per region", () => {
  const a = { accountId: "111111111111", account: "alpha" };
  const objects = [
    obj("a1", CGW, { ...a, region: "eu-central-1" }),
    obj("a2", CGW, { ...a, region: "eu-central-1" }),
    obj("a3", CGW, { ...a, region: "eu-west-1" }),
    obj("a4", CGW, { ...a, region: "eu-west-1" }),
    obj("v", "VPN Gateways", { ...a, region: "eu-west-1" }),
  ];
  const plan = planAccountBoard(objects, 4, M, AT);
  const key = groupKeyOf(CGW, a.accountId);
  assert.equal(plan.rowGroup.get("a1"), key);
  assert.equal(plan.rowGroup.get("v"), groupKeyOf("VPN Gateways", a.accountId));
  // The account spans the backbone: one rectangle on each side, same label.
  const accounts = groups(plan.items, GROUP_ACCOUNT_CLASS).filter((i) => i.data.groupKey === key);
  assert.equal(accounts.length, 2);
  assert.ok(right(accounts[0]) < AT.spineX && left(accounts[1]) > AT.spineX);
  assert.ok(accounts.every((i) => i.data.label === "alpha"));
  const regions = groups(plan.items, GROUP_REGION_CLASS).filter((i) => i.data.groupKey === key);
  assert.deepEqual(regions.map((i) => i.data.label), ["eu-central-1", "eu-west-1"]);
  // A region rectangle sits inside its account's, its top edge a label lower.
  assert.ok(left(regions[0]) > left(accounts[0]) && right(regions[0]) < right(accounts[0]));
  assert.ok(regions[0].y - regions[0].h / 2 - (accounts[0].y - accounts[0].h / 2) >= 14);
  // A region keeps one colour on the whole page.
  const west = groups(plan.items, GROUP_REGION_CLASS).filter((i) => i.data.label === "eu-west-1");
  assert.equal(west.length, 2);
  assert.deepEqual([...new Set(west.map((i) => i.data.regionIndex))], [1]);
  assert.equal(regions[0].data.regionIndex, 0);
});

test("every second tier lies on a band that meets its neighbours", () => {
  const objects = [obj("c", CGW), obj("v", "VPN Gateways"), obj("m", "Master Transit Gateways"), obj("s", "Shared Transit Gateways")];
  const plan = planAccountBoard(objects, 4, M, { ...AT, bandX1: 0, bandX2: 2000 });
  const bands = plan.items.filter((i) => i.cls === TIER_BAND_CLASS);
  assert.deepEqual(bands.map((i) => i.data.animKey), ["acct-band|VPN Gateways", "acct-band|Shared Transit Gateways"]);
  assert.ok(bands.every((i) => left(i) === 0 && right(i) === 2000));
  // The VPN tier's objects are on its band; the tiers either side are not.
  const y = (id: string) => plan.positions.get(id)!.y;
  const [vpn] = bands;
  assert.ok(vpn.y - vpn.h / 2 < y("v") && y("v") < vpn.y + vpn.h / 2);
  assert.ok(y("c") < vpn.y - vpn.h / 2 && y("m") > vpn.y + vpn.h / 2);
  // A rectangle's label patch takes the band's tone.
  const flags = (id: string) => groups(plan.items, GROUP_ACCOUNT_CLASS).find((i) => i.data.groupKey === plan.rowGroup.get(id))!.data.banded;
  assert.equal(flags("v"), true);
  assert.equal(flags("c"), false);
  // No bands without edges.
  assert.equal(planAccountBoard(objects, 4, M, AT).items.filter((i) => i.cls === TIER_BAND_CLASS).length, 0);
});

test("an object with no region gets no region rectangle", () => {
  const plan = planAccountBoard([obj("dxgw", "Direct Connect Gateways", { region: "" })], 4, M, AT);
  assert.equal(groups(plan.items, GROUP_ACCOUNT_CLASS).length, 1);
  assert.equal(groups(plan.items, GROUP_REGION_CLASS).length, 0);
});

test("the toggle sits under the name of expandable transit gateways only, and the stub starts on it", () => {
  const plan = planAccountBoard(
    [obj("own", "Shared Transit Gateways", { expandable: true, open: true }), obj("theirs", "Master Transit Gateways")],
    6,
    M,
    AT,
  );
  const toggles = plan.items.filter((i) => i.cls.includes("acct-expand"));
  assert.equal(toggles.length, 1);
  assert.equal(toggles[0].data.tgwId, "own");
  assert.equal(toggles[0].data.open, true);
  const own = plan.positions.get("own")!;
  const plate = plan.items.find((i) => i.cls === "acct-plate" && i.data.owner === "own")!;
  assert.equal(toggles[0].x, own.x);
  assert.equal(toggles[0].y, plate.y + M.plateH / 2 + M.toggleGap + M.toggleD / 2);
  // The wiring leaves from the toggle's bottom edge, not the plate.
  assert.equal(plan.stubs.get("own")!.plateBottom, toggles[0].y + M.toggleD / 2);
  assert.equal(plan.stubs.get("theirs")!.plateBottom, plan.items.find((i) => i.cls === "acct-plate" && i.data.owner === "theirs")!.y + M.plateH / 2);
});

test("each plate connects down to its row line, which crosses the backbone", () => {
  const plan = planAccountBoard(["a", "b", "c"].map((id) => obj(id, "Direct Connects")), 6, M, AT);
  const lineY = plan.spineY1;
  for (const id of ["a", "b", "c"]) {
    const plate = plan.items.find((i) => i.cls === "acct-plate" && i.data.owner === id)!;
    const bottom = plate.y + plate.h / 2;
    const stub = plan.items.find((i) => i.cls.startsWith("chip-trace") && i.w === M.traceW && Math.abs(i.x - plate.x) < 0.01);
    assert.ok(stub, id);
    assert.ok(Math.abs(stub!.y - stub!.h / 2 - bottom) < 0.01 && Math.abs(stub!.y + stub!.h / 2 - lineY) < 0.01, id);
    assert.ok(plan.items.some((i) => i.cls.startsWith("chip-via") && Math.abs(i.x - plate.x) < 0.01 && Math.abs(i.y - lineY) < 0.01), id);
  }
  const lines = plan.items.filter((i) => i.cls.startsWith("chip-trace") && i.h === M.traceW);
  assert.equal(lines.length, 1);
  assert.equal(left(lines[0]), plan.positions.get("a")!.x);
  assert.equal(right(lines[0]), plan.positions.get("c")!.x);
  // A via on each backbone line.
  const busVias = plan.items.filter((i) => i.cls.startsWith("chip-via") && Math.abs(i.x - AT.spineX) <= M.busPitch + 0.01);
  assert.equal(busVias.length, M.busLines);
});

test("a lone object's row line still reaches the backbone", () => {
  const plan = planAccountBoard([obj("a", CGW)], 6, M, AT);
  const [line] = plan.items.filter((i) => i.cls.startsWith("chip-trace") && i.h === M.traceW);
  assert.equal(left(line), plan.positions.get("a")!.x);
  assert.equal(right(line), AT.spineX + M.busPitch);
});

test("the MainBackbone runs from the first row line to the last", () => {
  const plan = planAccountBoard(
    [...["a", "b", "c"].map((id) => obj(id, "VPN Gateways")), obj("t", "Master Transit Gateways")],
    2,
    M,
    AT,
  );
  const bus = plan.items.filter((i) => i.cls.includes(MAIN_BACKBONE));
  assert.equal(bus.length, M.busLines);
  assert.deepEqual(bus.map((i) => i.x), [AT.spineX - 6, AT.spineX, AT.spineX + 6]);
  for (const line of bus) {
    assert.ok(Math.abs(line.y - line.h / 2 - plan.spineY1) < 0.01);
    assert.ok(Math.abs(line.y + line.h / 2 - plan.spineY2) < 0.01);
  }
});

test("the routing tier has the tier format and no rectangles", () => {
  assert.equal(detailTierOf("TgwRouteTable"), ROUTING_TIER_TITLE);
  const tables = ["rt-a", "rt-b", "rt-c"].map((id) => obj(id, ROUTING_TIER_TITLE));
  const plan = planAccountBoard(tables, 3, M, { ...AT, tiers: DetailViewRoutingTierRule, tiersAbove: 3, bandX1: 0, bandX2: 2000 });
  assert.deepEqual(titles(plan.items).map((i) => i.data.cgwLabel), [ROUTING_TIER_TITLE]);
  // Two on the left, one on the right.
  const xs = tables.map((o) => plan.positions.get(o.id)!.x);
  assert.equal(xs.filter((x) => x < AT.spineX).length, 2);
  assert.equal(plan.items.filter((i) => i.cls === "acct-plate").length, 3);
  assert.equal(groups(plan.items, GROUP_ACCOUNT_CLASS).length + groups(plan.items, GROUP_REGION_CLASS).length, 0);
  assert.equal(plan.rowGroup.size, 0);
  // Fourth tier on the page: banded.
  assert.equal(plan.items.filter((i) => i.cls === TIER_BAND_CLASS).length, 1);
  // Its row line crosses all three backbone lines.
  assert.equal(plan.busXs.length, 3);
  const [line] = plan.items.filter((i) => i.cls.startsWith("chip-trace") && i.h === M.traceW);
  assert.ok(left(line) <= plan.busXs[0] && right(line) >= plan.busXs[2]);
  assert.deepEqual(plan.stubs.get("rt-a"), { x: xs[0], plateBottom: plan.spineY1 - M.lineGap, lineY: plan.spineY1 });
});

test("every wire carries three lines, one job each", () => {
  assert.equal(ACCOUNT_LINES, 3);
  // Horizontal, top to bottom: egress, route lit, ingress.
  assert.deepEqual([LINE_ROW.egress, LINE_ROW.lit, LINE_ROW.ingress], [0, 1, 2]);
  // Vertical, left to right: ingress, route lit, egress.
  assert.deepEqual([LINE_SIDE.ingress, LINE_SIDE.lit, LINE_SIDE.egress], [-1, 0, 1]);
  assert.deepEqual(splitSides([1, 2, 3, 4, 5]), [[1, 2, 3], [4, 5]]);
  assert.equal(natIgwRouteId("nat-1"), "nat-igw|nat-1");
});

test("a route lit runs along the middle wires, the backbone only between two lines", () => {
  const a = { x: 100, attachY: 40, lineY: 60 };
  const b = { x: 300, attachY: 220, lineY: 200 };
  assert.deepEqual(routePath(a, b, 1000), [[100, 40], [100, 60], [1000, 60], [1000, 200], [300, 200], [300, 220]]);
  // Two ends on one line (two VPCs, a peering) stay on it.
  const c = { x: 500, attachY: 220, lineY: 200 };
  assert.deepEqual(routePath(b, c, 1000), [[300, 220], [300, 200], [500, 200], [500, 220]]);
});

test("the title column starts left of the first object, a quarter of the page at most", () => {
  // Few objects: the leftmost one is near the middle, so the quarter wins.
  assert.equal(titleColumnX(900, 2000, M, 12), 500);
  // Many objects: the titles follow the leftmost one.
  assert.equal(titleColumnX(400, 2000, M, 12), 400 - M.titleGap - M.titleW);
  // Never off the page.
  assert.equal(titleColumnX(100, 2000, M, 12), 12);
});

test("a flow follows the wiring, each kind on its own stub, lines and lead", () => {
  const egressStub = { x: 795, plateBottom: 100, lineY: 114 };
  const ingressStub = { x: 805, plateBottom: 100, lineY: 126 };
  // Table -> its row line -> its backbone line -> its VPC line -> the VPC's lead for it -> VPC.
  const ingress = flowPath("ingress", ingressStub, 1003, 306, 1206, 330);
  assert.deepEqual(ingress, [[805, 100], [805, 126], [1003, 126], [1003, 306], [1206, 306], [1206, 330]]);
  const egress = flowPath("egress", egressStub, 997, 300, 1194, 330);
  assert.deepEqual(egress, [[1194, 330], [1194, 300], [997, 300], [997, 114], [795, 114], [795, 100]]);
});

test("a subnet's flow runs straight from the table down the backbone to its own line and lead", () => {
  const ingressStub = { x: 805, plateBottom: 100, lineY: 126 };
  // Table -> its row line -> its backbone line -> its line above the zones -> lead -> subnet.
  const ingress = subnetFlowPath("ingress", ingressStub, 1003, 532, 706, 560);
  assert.deepEqual(ingress, [[805, 100], [805, 126], [1003, 126], [1003, 532], [706, 532], [706, 560]]);
  const egressStub = { x: 795, plateBottom: 100, lineY: 114 };
  const egress = subnetFlowPath("egress", egressStub, 997, 520, 694, 560);
  assert.deepEqual(egress, [[694, 560], [694, 520], [997, 520], [997, 114], [795, 114], [795, 100]]);
  assert.equal(subnetFlowId("edge-1", "subnet-a"), "edge-1|subnet-a");
});

test("route tables have one stub and one row line; traffic offsets sit beside them", () => {
  const tables = ["rt-a", "rt-b", "rt-c"].map((id) => obj(id, ROUTING_TIER_TITLE));
  const pair = 5;
  const plan = planAccountBoard(tables, 3, M, { ...AT, tiers: DetailViewRoutingTierRule, leadPair: pair });
  const x = (id: string) => plan.positions.get(id)!.x;
  const egressY = plan.spineY1;
  const litY = egressY + M.busPitch;
  const ingressY = plan.spineY2;
  assert.equal(ingressY - egressY, 2 * M.busPitch);
  for (const id of ["rt-a", "rt-b", "rt-c"]) {
    const plateBottom = egressY - M.lineGap;
    // Traffic offsets: ingress left and below, egress right and above.
    assert.deepEqual(plan.stubs.get(id), { x: x(id) + pair, plateBottom, lineY: egressY });
    assert.deepEqual(plan.litStubs.get(id), { x: x(id), plateBottom, lineY: litY });
    assert.deepEqual(plan.ingressStubs.get(id), { x: x(id) - pair, plateBottom, lineY: ingressY });
  }
  // One row line, crossing every backbone line with a via.
  const lines = plan.items.filter((i) => i.cls.startsWith("chip-trace") && i.h === M.traceW);
  assert.deepEqual(lines.map((i) => i.y), [litY]);
  // One stub per table, from the plate to the row line.
  const stubs = plan.items.filter((i) => i.cls.startsWith("chip-trace") && i.w === M.traceW && !i.cls.includes("main-backbone"));
  assert.deepEqual(stubs.map((i) => i.x).sort((a, b) => a - b), ["rt-a", "rt-b", "rt-c"].map(x).sort((a, b) => a - b));
  const viaAt = (bx: number, y: number) => plan.items.some((i) => i.cls.startsWith("chip-via") && Math.abs(i.x - bx) < 0.01 && Math.abs(i.y - y) < 0.01);
  for (const bx of [AT.spineX - M.busPitch, AT.spineX, AT.spineX + M.busPitch]) assert.ok(viaAt(bx, litY));
  assert.ok(!viaAt(AT.spineX + M.busPitch, egressY));
  assert.ok(!viaAt(AT.spineX - M.busPitch, ingressY));
});

function row(id: string, label: string, props: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  return {
    data: { id, nodeLabel: label, displayLabel: id, collapsed: true, node: { properties: props }, ...extra },
    classes: `${label} ${ACCOUNT_OBJ_CLASS}`,
  };
}

test("the account view draws the core table on the grid, with no ingress table", (t) => {
  const acct = { accountId: "111111111111", accountAlias: "example-account", region: "eu-central-1" };
  const cy = cytoscape({
    headless: true,
    styleEnabled: true,
    style: getStylesheet() as cytoscape.StylesheetJson,
    elements: [
      row("tgw", "TransitGateway", { ...acct, mode: "shared" }, { tgwMode: "shared", trayLabel: "tgw" }),
      row("cgw1", "CustomerGateway", acct),
      row("cgw2", "CustomerGateway", acct),
    ],
  });
  const scene = new BoardScene();
  const box: { current: ChipBox | null } = { current: null };
  // Headless has no canvas: give the grid a real one.
  cy.width = () => 1600;
  cy.height = () => 900;
  // A failed assertion must not leave the headless instance open.
  t.after(() => cy.destroy());
  arrangeAws(cy, box, false, new Set(), scene, acct.accountId);
  // No account cards, no region cards: every object is an icon on a plate.
  assert.equal(scene.nodes(".cgw-account").length + scene.nodes(".cgw-region").length + scene.nodes(".cgw-pill").length, 0);
  assert.equal(scene.nodes(".acct-plate").length, 3);
  assert.equal(scene.nodes(".acct-expand").length, 1);
  assert.equal(scene.ingress.length, 0);
  const frame = scene.accountFrame!;
  assert.ok(frame);
  const cellW = (frame.x2 - frame.x1) / GRID_N;
  const cellH = (frame.y2 - frame.y1) / GRID_N;
  // The MainBackbone: three close lines in the middle of columns 12-13.
  const mainXs = [...new Set(scene.nodes(`.${MAIN_BACKBONE}`).map((i) => i.x))].sort((a, b) => a - b);
  assert.equal(mainXs.length, 3);
  assert.deepEqual([mainXs[1] - mainXs[0], mainXs[2] - mainXs[1]], [6, 6]);
  assert.ok(Math.abs(mainXs[1] - 12 * cellW) < 0.01);
  // Objects keep out of the backbone's columns, one customer gateway each side.
  const x = (id: string) => cy.getElementById(id).position("x");
  assert.ok(x("cgw1") + 80 <= 11 * cellW + 0.01);
  assert.ok(x("cgw2") - 80 >= 13 * cellW - 0.01);
  // Everything drawn stays in the core table's rows.
  assert.ok(Math.max(...scene.board.map((i) => i.y + i.h / 2)) <= 12 * cellH + 0.01);
  assert.ok(Math.min(...scene.board.map((i) => i.x - i.w / 2)) >= 0);
  assert.equal(scene.rowGroup.get("cgw1"), groupKeyOf(CGW, acct.accountId));
  // No lit routes in this phase.
  assert.equal(scene.nodes(".chip-route").length, 0);
});

test("the scene shows the hovered groups, else the selected ones", () => {
  const scene = new BoardScene();
  const keys = (v: ReadonlySet<string> | null) => (v ? [...v].sort() : null);
  assert.equal(scene.groupFocus(), null);
  scene.setGroupFocus("select", new Set(["a", "c"]));
  assert.deepEqual(keys(scene.groupFocus()), ["a", "c"]);
  scene.setGroupFocus("hover", new Set(["b"]));
  assert.deepEqual(keys(scene.groupFocus()), ["b"]);
  scene.setGroupFocus("hover", null);
  assert.deepEqual(keys(scene.groupFocus()), ["a", "c"]);
  // A relayout rebuilds the items and keeps the focus.
  scene.clear("board");
  assert.deepEqual(keys(scene.groupFocus()), ["a", "c"]);
});

test("the detailed view grid: three bands fill the canvas, the backbone open-ended down the middle", () => {
  const owner = new Map<string, string>();
  for (const region of ["core", "routing", "vpcs"] as const) {
    const c = DetailViewGridRule[region];
    for (let r = c.row1; r <= c.row2; r++) {
      for (let k = c.col1; k <= c.col2; k++) {
        const key = `${r},${k}`;
        assert.ok(!owner.has(key), `${key} in ${owner.get(key)} and ${region}`);
        owner.set(key, region);
      }
    }
  }
  assert.equal(owner.size, GRID_N * GRID_N);
  const b = DetailViewGridRule.backbone;
  // Centred, from the top of the core table down as far as the wiring goes.
  assert.equal(b.col1 - 1, GRID_N - b.col2);
  assert.equal(b.row1, DetailViewGridRule.core.row1);
  assert.equal(b.row2, GRID_N);
  assert.deepEqual([DetailViewGridRule.core.row2, DetailViewGridRule.routing.row1, DetailViewGridRule.routing.row2, DetailViewGridRule.vpcs.row1], [11, 12, 12, 13]);
});

test("gridRect maps a block of cells to its box", () => {
  assert.deepEqual(gridRect("backbone", 10, 20), { x1: 110, y1: 0, x2: 130, y2: 480 });
  assert.deepEqual(gridRect("core", 10, 20), { x1: 0, y1: 0, x2: 240, y2: 220 });
  assert.deepEqual(gridRect("routing", 10, 20), { x1: 0, y1: 220, x2: 240, y2: 240 });
  assert.deepEqual(gridRect("vpcs", 10, 20), { x1: 0, y1: 240, x2: 240, y2: 480 });
});

test("an open TGW page stacks its tiers, splits the VPC row and wires every flow on its own line", (t) => {
  const acct = { accountId: "111111111111", accountAlias: "example-account", region: "eu-central-1" };
  const leaf = (id: string, label: string, parent: string, extra: Record<string, unknown> = {}) => ({
    data: { id, nodeLabel: label, displayLabel: id, parent, node: { properties: acct }, ...extra },
    classes: label,
  });
  const edge = (id: string, type: string, source: string, target: string) => ({ data: { id, source, target }, classes: `${type} reveal` });
  const vpc = (id: string, collapsed: boolean) => ({
    data: { id, nodeLabel: "Vpc", displayLabel: id, parent: "region", collapsed, attachedTgws: ["tgw"], node: { properties: acct } },
    classes: "Vpc",
  });
  const cy = cytoscape({
    headless: true,
    styleEnabled: true,
    style: getStylesheet() as cytoscape.StylesheetJson,
    elements: [
      row("tgw", "TransitGateway", { ...acct, mode: "standalone" }, { tgwMode: "standalone", trayLabel: "tgw", collapsed: false }),
      row("rt1", "TgwRouteTable", acct, { ownerTgw: "tgw" }),
      row("rt2", "TgwRouteTable", acct, { ownerTgw: "tgw" }),
      { data: { id: "region", nodeLabel: "Region", displayLabel: "eu-central-1" }, classes: "Region" },
      vpc("vpc-a", false),
      vpc("vpc-b", true),
      vpc("vpc-c", true),
      leaf("igw", "InternetGateway", "region", { igwVpc: "vpc-a" }),
      leaf("az1", "AvailabilityZone", "vpc-a"),
      leaf("nat", "NatGateway", "vpc-a", { natAz: "az1", natSubnet: "pub" }),
      leaf("pub", "Subnet", "az1", { isPublic: true }),
      leaf("priv", "Subnet", "az1"),
      edge("e-out", "EGRESS_TO", "vpc-a", "rt1"),
      // A second association for one VPC is not AWS: only the first is drawn.
      edge("e-out-2", "EGRESS_TO", "vpc-a", "rt2"),
      edge("e-in-1", "INGRESS_TO", "rt1", "vpc-a"),
      edge("e-in-2", "INGRESS_TO", "rt2", "vpc-a"),
      edge("h-1", "HAS_ROUTE_TABLE", "tgw", "rt1"),
      edge("h-2", "HAS_ROUTE_TABLE", "tgw", "rt2"),
      edge("r-nat", "ROUTES_TO", "priv", "nat"),
      edge("r-igw", "ROUTES_TO", "pub", "igw"),
    ],
  });
  cy.width = () => 1600;
  cy.height = () => 900;
  t.after(() => cy.destroy());
  const scene = new BoardScene();
  arrangeAws(cy, { current: null }, false, new Set(), scene, acct.accountId);

  const pos = (id: string) => cy.getElementById(id).position();
  const mainXs = [...new Set(scene.nodes(`.${MAIN_BACKBONE}`).map((i) => i.x))].sort((a, b) => a - b);
  const spineX = (mainXs[0] + mainXs[mainXs.length - 1]) / 2;
  // Tiers stack: core, routing right under it, VPCs right under that.
  const plates = (id: string) => scene.nodes(".acct-plate").find((i) => i.data("owner") === id)!;
  assert.ok(pos("tgw").y < pos("rt1").y && pos("rt1").y < pos("vpc-b").y);
  const gapAbove = pos("rt1").y - (plates("tgw").y + plates("tgw").h / 2);
  assert.ok(gapAbove < 200, `routing tier ${gapAbove} under the core table`);
  // The VPC row splits at the backbone: two on the left (the open one's slot first), one right.
  const slot = scene.nodes(".vpc-slot")[0];
  assert.ok(slot.x < spineX && pos("vpc-b").x < spineX && pos("vpc-c").x > spineX);
  // The open container is centred on the backbone: the spine bundle sits on it.
  const box = cy.getElementById("vpc-a").boundingBox({});
  assert.ok(box.x1 < spineX && box.x2 > spineX && box.y1 > slot.y);
  // A NAT gateway hangs under its zone, touching it, centred; the internet
  // gateway hangs under the VPC's box the same way.
  const az = cy.getElementById("az1").boundingBox({});
  const nat = cy.getElementById("nat").boundingBox({});
  assert.ok(Math.abs(nat.y1 - az.y2) < 1.5, `nat ${nat.y1} az ${az.y2}`);
  assert.ok(Math.abs((nat.x1 + nat.x2) / 2 - (az.x1 + az.x2) / 2) < 0.5);
  const igw = cy.getElementById("igw").boundingBox({});
  const vpcBox = cy.getElementById("vpc-a").boundingBox({});
  assert.ok(Math.abs(igw.y1 - vpcBox.y2) < 1.5, `igw ${igw.y1} vpc ${vpcBox.y2}`);
  assert.ok(Math.abs((igw.x1 + igw.x2) / 2 - (vpcBox.x1 + vpcBox.x2) / 2) < 0.5);

  const flows = new Map(scene.nodes(".acct-flow").map((i) => [String(i.data("edgeId")), i.data("points") as [number, number][]]));
  const routes = new Map(scene.nodes(".acct-route").map((i) => [String(i.data("edgeId")), i]));
  // Traffic: one egress for the VPC, both ingresses, and each for every subnet.
  assert.ok(flows.has("e-out") && !flows.has("e-out-2"));
  assert.ok(flows.has("e-in-1") && flows.has("e-in-2"));
  for (const sub of ["pub", "priv"]) {
    for (const e of ["e-out", "e-in-1", "e-in-2"]) assert.ok(flows.has(subnetFlowId(e, sub)), `${e} ${sub}`);
  }
  // Every table's ingress shares the ingress wires; egress has its own.
  const busXOf = (e: string) => flows.get(subnetFlowId(e, "priv"))![e === "e-out" ? 3 : 2][0];
  const lineYOf = (e: string) => flows.get(subnetFlowId(e, "priv"))![e === "e-out" ? 1 : 4][1];
  assert.equal(busXOf("e-in-1"), busXOf("e-in-2"));
  assert.equal(lineYOf("e-in-1"), lineYOf("e-in-2"));
  assert.equal(busXOf("e-out"), spineX + 6);
  assert.equal(busXOf("e-in-1"), spineX - 6);
  // Egress on the top subnet line, ingress on the bottom one.
  assert.ok(lineYOf("e-out") < lineYOf("e-in-1"));
  const ingressPath = flows.get(subnetFlowId("e-in-1", "priv"))!;
  assert.ok(Math.abs(ingressPath[0][1] - (plates("rt1").y + plates("rt1").h / 2)) < 0.01);
  // Internet traffic is route lits, not traffic.
  assert.ok(!flows.has("r-nat") && !flows.has("r-igw"));
  assert.ok(routes.has("r-nat") && routes.has("r-igw") && routes.has(natIgwRouteId("nat")));
  // Every direct relation is a route lit on the middle wires: the route
  // tables to the VPC, the transit gateway's tables.
  const litPath = (id: string) => routes.get(id)!.data("points") as [number, number][];
  // One per pair of objects, whichever edge came first.
  const pairOf = (i: { data: (k: string) => unknown }) => [String(i.data("a")), String(i.data("b"))].sort().join("|");
  const pairs = scene.nodes(".acct-route").map(pairOf);
  for (const pair of ["rt1|vpc-a", "rt2|vpc-a", "rt1|tgw", "rt2|tgw"]) assert.equal(pairs.filter((x) => x === pair).length, 1, pair);
  assert.ok(litPath("e-out").some((p) => Math.abs(p[0] - spineX) < 0.01));
  // One subnet connection line (traffic runs beside it) and the internet
  // line, one length.
  const subnetLineY = lineYOf("e-out") + 6;
  assert.equal(lineYOf("e-in-1"), subnetLineY + 6);
  const zoneLines = scene.nodes(".chip-trace").filter((i) => i.h === 2 && Math.abs(i.y - subnetLineY) < 0.01);
  assert.equal(zoneLines.length, 1);
  const offLines = scene.nodes(".chip-trace").filter(
    (i) => i.h === 2 && [lineYOf("e-out"), lineYOf("e-in-1")].some((y) => Math.abs(i.y - y) < 0.01),
  );
  assert.equal(offLines.length, 0);
  const internetY = litPath(natIgwRouteId("nat"))[1][1];
  const internetLine = scene.nodes(".chip-trace").filter((i) => i.h === 2 && Math.abs(i.y - internetY) < 0.01);
  assert.equal(internetLine.length, 1);
  assert.equal(new Set([...zoneLines, ...internetLine].map((i) => `${i.x}|${i.w}`)).size, 1);
  assert.ok(internetY > nat.y2 && internetY < vpcBox.y2);
  // The VPC connection line: one line, with egress traffic above it and
  // ingress below it.
  const vpcEgressY = flows.get("e-out")![1][1];
  const vLines = scene.nodes(".chip-trace").filter((i) => i.h === 2 && i.y >= vpcEgressY - 0.01 && i.y <= vpcEgressY + 12.01);
  assert.equal(vLines.length, 1);
  assert.ok(Math.abs(vLines[0].y - (vpcEgressY + 6)) < 0.01);
  // The backbone is three lines, all ending on the one subnet line.
  assert.equal(mainXs.length, 3);
  for (const [x, y] of [[spineX + 6, subnetLineY], [spineX, subnetLineY], [spineX - 6, subnetLineY]]) {
    const bone = scene.nodes(`.${MAIN_BACKBONE}`).filter((i) => Math.abs(i.x - x) < 0.01);
    assert.ok(Math.abs(Math.max(...bone.map((i) => i.y + i.h / 2)) - y) < 0.01, `${x}`);
  }
  // The backbone runs down the gap between the two middle subnets of the row.
  const zoneRow = ["priv", "pub"].map((id) => pos(id).x).sort((a, b) => a - b);
  assert.ok(zoneRow[0] < spineX && zoneRow[1] > spineX);
  // Private subnet -> NAT runs under the row.
  const subBottom = cy.getElementById("priv").boundingBox({}).y2;
  assert.ok(Math.max(...litPath("r-nat").map((p) => p[1])) > subBottom);
  // NAT -> IGW and public subnet -> IGW run on the internet line.
  for (const id of [natIgwRouteId("nat"), "r-igw"]) {
    const path = litPath(id);
    assert.ok(path.some((p) => Math.abs(p[1] - internetY) < 0.01), id);
    assert.ok(Math.abs(path[path.length - 1][1] - igw.y1) < 1.5, id);
  }
  // A route lit is drawn while either end is the scene's route focus.
  scene.setRouteFocus("select", "priv");
  assert.equal(scene.routeFocus(), "priv");
  scene.setRouteFocus("hover", "nat");
  assert.equal(scene.routeFocus(), "nat");
});

test("traffic arrows run along the path with their heads leading", () => {
  // Right 30, then down 30: 60 long.
  const path: [number, number][] = [[0, 0], [30, 0], [30, 30]];
  // Dashes of 12 start every 18: at 0, 18, 36 and 54 (cut at the end).
  const still = flowDashes(path, 12, 6, 0);
  assert.deepEqual(still.map((d) => d.head), [[12, 0], [30, 0], [30, 18], [30, 30]]);
  assert.deepEqual(still[0].dir, [1, 0]);
  assert.deepEqual(still[2].dir, [0, 1]);
  // A phase moves every arrow forward; one crossing the corner bends with
  // the path and points the new way.
  const moved = flowDashes(path, 12, 6, 4);
  assert.deepEqual(moved[0].head, [16, 0]);
  assert.deepEqual(moved[1].points, [[22, 0], [30, 0], [30, 4]]);
  assert.deepEqual(moved[1].dir, [0, 1]);
});

test("the ingress column: kinds follow the open TGW and the focus VPC, in two containers", async () => {
  const { detailIngressGroups } = await import("./detailIngress.ts");
  const row = (id: string, label: string, region = "", extra: Record<string, unknown> = {}) => ({
    id,
    label,
    accountId: "111111111111",
    region,
    name: id,
    ...extra,
  });
  const rows = [
    row("cf1", "CloudFront"),
    row("cf2", "CloudFront"),
    row("wafg", "WafWebAcl"),
    row("wafr", "WafWebAcl", "eu-central-1"),
    row("wafr-other", "WafWebAcl", "us-east-1"),
    row("lb-in", "LoadBalancer", "eu-central-1", { lbVpc: "vpc-a" }),
    row("lb-out", "LoadBalancer", "eu-central-1", { lbVpc: "vpc-b" }),
    row("api-regional", "ApiGateway", "eu-central-1", { endpointType: "REGIONAL" }),
    row("api-http", "ApiGateway", "us-east-1"),
    row("api-edge", "ApiGateway", "eu-central-1", { endpointType: "EDGE" }),
    row("api-private", "ApiGateway", "eu-central-1", { endpointType: "PRIVATE", apiVpcs: ["vpc-a"] }),
    { ...row("cf-other-account", "CloudFront"), accountId: "222222222222" },
  ];
  const kinds = (groups: { kind: string; beside?: string }[]) => groups.filter((g) => !g.beside).map((g) => g.kind);
  // No transit gateway with a VPC open: nothing shown.
  assert.deepEqual(detailIngressGroups(rows, "111111111111", { tgwOpen: false, focusVpc: null }), []);
  // A transit gateway open, no focus VPC: the global container only.
  const tgw = detailIngressGroups(rows, "111111111111", { tgwOpen: true, focusVpc: null });
  assert.deepEqual(kinds(tgw), ["CloudFront", "WafGlobal"]);
  assert.deepEqual(tgw.map((g) => g.container), ["global", "global"]);
  assert.deepEqual(tgw[0].members, ["cf1", "cf2"]);
  // A focus VPC (open or selected): its load balancers; its private APIs and
  // every other API of its region, whatever the endpoint type; the regional
  // WAFs of its region. Only what the VPC owns carries it.
  const vpc = detailIngressGroups(rows, "111111111111", { tgwOpen: true, focusVpc: { id: "vpc-a", region: "eu-central-1" } });
  assert.deepEqual(kinds(vpc), ["LoadBalancer", "ApiGateway", "WafRegional", "CloudFront", "WafGlobal"]);
  assert.deepEqual(vpc[0].members, ["lb-in"]);
  assert.deepEqual(vpc[0].parts.map((p) => p.vpcs), [["vpc-a"]]);
  assert.deepEqual(vpc[1].members, ["api-edge", "api-private", "api-regional"]);
  assert.deepEqual(vpc[1].regions, ["eu-central-1"]);
  // Split by endpoint type: the private one carries its VPC.
  assert.deepEqual(vpc[1].parts.map((p) => [p.litKind, p.vpcs]), [["ApiPublic", []], ["ApiPrivate", ["vpc-a"]]]);
  assert.deepEqual(vpc[2].members, ["wafr"]);
  assert.deepEqual(vpc[2].protects, []);
  // AWS Shield: one object per kind, beside that kind's object when shown.
  // It protects only the members on the page.
  const shielded = detailIngressGroups(
    [
      ...rows,
      row("shield-cf", "ShieldTier", "", { shieldTier: "CloudFront", protectedIds: ["cf2"] }),
      row("shield-lb", "ShieldTier", "", { shieldTier: "LoadBalancer", protectedIds: ["lb-out"] }),
    ],
    "111111111111",
    { tgwOpen: true, focusVpc: { id: "vpc-a", region: "eu-central-1" } },
  );
  const beside = shielded.filter((g) => g.beside);
  assert.deepEqual(beside.map((g) => g.beside), ["LoadBalancer", "CloudFront"]);
  assert.deepEqual(beside.map((g) => g.protects.length), [0, 1]);
  assert.deepEqual(beside[1].container, "global");
  assert.deepEqual(beside[1].names, ["cf2"]);
});

test("another account's peer VPCs sit right of the row, in account and region boxes, with no toggle", (t) => {
  const acct = { accountId: "111111111111", accountAlias: "example-account", region: "eu-central-1" };
  const vpc = (id: string) => ({
    data: { id, nodeLabel: "Vpc", displayLabel: id, parent: "region", collapsed: true, attachedTgws: ["tgw"], accountId: acct.accountId, node: { properties: acct } },
    classes: "Vpc",
  });
  const peer = (id: string, accountId: string, accountName: string, region?: string) => ({
    data: { id, nodeLabel: "Vpc", displayLabel: id, collapsed: true, peerVpc: true, peerOf: ["vpc-a"], accountId, accountName, region, node: { properties: { accountId, region } } },
    classes: "Vpc peer-vpc",
  });
  const edge = (id: string, source: string, target: string) => ({ data: { id, source, target }, classes: "VPC_PEERS_WITH reveal" });
  const cy = cytoscape({
    headless: true,
    styleEnabled: true,
    style: getStylesheet() as cytoscape.StylesheetJson,
    elements: [
      row("tgw", "TransitGateway", { ...acct, mode: "standalone" }, { tgwMode: "standalone", trayLabel: "tgw", collapsed: false }),
      { data: { id: "region", nodeLabel: "Region", displayLabel: "eu-central-1" }, classes: "Region" },
      vpc("vpc-a"),
      vpc("vpc-b"),
      vpc("vpc-c"),
      peer("px-use", "222222222222", "other-account", "us-east-1"),
      peer("px-euc", "222222222222", "other-account", "eu-central-1"),
      peer("py", "333333333333", "333333333333"),
      edge("p1", "vpc-a", "px-use"),
      edge("p2", "vpc-a", "px-euc"),
      edge("p3", "vpc-b", "py"),
    ],
  });
  cy.width = () => 1600;
  cy.height = () => 900;
  t.after(() => cy.destroy());
  const scene = new BoardScene();
  arrangeAws(cy, { current: null }, false, new Set(), scene, acct.accountId);

  const x = (id: string) => cy.getElementById(id).position("x");
  const ownRight = Math.max(x("vpc-a"), x("vpc-b"), x("vpc-c"));
  // Account by name, then region: 333333333333, then other-account (eu-central-1, us-east-1).
  assert.ok(ownRight < x("py") && x("py") < x("px-euc") && x("px-euc") < x("px-use"));
  // Same row line as the own VPCs.
  assert.ok(Math.abs(cy.getElementById("px-euc").position("y") - cy.getElementById("vpc-a").position("y")) < 0.5);
  // No toggle for a peer.
  const toggles = scene.nodes(".vpc-expand").map((i) => String(i.data("vpcId")));
  assert.deepEqual(toggles.sort(), ["vpc-a", "vpc-b", "vpc-c"]);
  // One account box per peer account, one region box per region that has one.
  const accounts = scene.nodes(`.${GROUP_ACCOUNT_CLASS}`).filter((i) => String(i.data("animKey")).startsWith("peer-account|"));
  assert.deepEqual(accounts.map((i) => String(i.data("label"))).sort(), ["333333333333", "other-account"]);
  assert.ok(accounts.every((i) => i.data("always") === true));
  const regions = scene.nodes(`.${GROUP_REGION_CLASS}`).filter((i) => String(i.data("animKey")).startsWith("peer-region|"));
  assert.deepEqual(regions.map((i) => String(i.data("label"))).sort(), ["eu-central-1", "us-east-1"]);
  // The account box holds its regions.
  const other = accounts.find((i) => i.data("label") === "other-account")!;
  for (const r of regions) assert.ok(r.x - r.w / 2 > other.x - other.w / 2 && r.x + r.w / 2 < other.x + other.w / 2);
  // Each peering has its route lit.
  const routes = new Set(scene.nodes(".acct-route").map((i) => String(i.data("edgeId"))));
  for (const id of ["p1", "p2", "p3"]) assert.ok(routes.has(id), id);
});
