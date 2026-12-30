import assert from "node:assert/strict";
import { test } from "node:test";

import { GROUP_ACCOUNT_CLASS, GROUP_REGION_CLASS } from "./accountBoard.ts";
import { dxLinkKey, DX_LABEL, DXGW_LABEL, NETWORKS_ID, NETWORKS_LABEL } from "./directConnect.ts";
import {
  detailDxFrame,
  detailDxReserve,
  DX_BOX_CLASS,
  DX_CARD_CLASS,
  overviewDxHeight,
  overviewDxWidth,
  planDetailDx,
  planOverviewDx,
  planPulse,
  type DxTableLink,
  type DxTableRow,
} from "./dxTable.ts";

const row = (id: string, kind: string, account = "a", region = "r1"): DxTableRow => ({ id, kind, account, accountId: account, region, name: id });
const NET = row(NETWORKS_ID, NETWORKS_LABEL, "", "");
const link = (source: string, target: string, inferred = false): DxTableLink => ({ source, target, inferred });
const rows = [NET, row("dx1", DX_LABEL), row("dx2", DX_LABEL, "b"), row("gw", DXGW_LABEL, "a", "")];
const links = [link(NETWORKS_ID, "dx1"), link(NETWORKS_ID, "dx2"), link("dx1", "gw"), link("gw", "tgw"), link("dx2", "vgw", true)];
const rail = (lineY: number, vx = 0) => ({ borderX: 20, midY: lineY - 20, vx, lineY, lastY: lineY });
const overview = (r = rows, l = links) =>
  planOverviewDx({
    rows: r,
    links: l,
    level: 100,
    end: 900,
    right: 2000,
    spineX: 0,
    tierLines: [{ x2: 500, y: 100 }, { x2: 500, y: 500 }],
    rails: new Map([["vgw", rail(100)], ["tgw", rail(500, 300)]]),
  });
const stub = (lineY: number) => ({ x: 300, plateBottom: lineY - 10, lineY });
const detail = (r = rows, l = links, core = 500, band = 150) =>
  planDetailDx({
    rows: r,
    links: l,
    core,
    band,
    right: 2000,
    spineX: 1000,
    groupHead: 30,
    colGap: 16,
    stubs: new Map([["vgw", stub(300)], ["tgw", stub(500)]]),
    regionIndex: new Map([["r1", 0]]),
    joined: true,
  });

test("no Direct Connect takes no room in either view", () => {
  assert.equal(overviewDxWidth([]), 0);
  assert.equal(detailDxReserve([]), 0);
});

test("overview: titles stand above the first tier's line and every card under it", () => {
  const p = overview();
  for (const t of p.items.filter((i) => i.cls === "cgw-title")) assert.ok(t.y + t.h / 2 <= 100);
  const cards = p.items.filter((i) => i.cls.includes(DX_CARD_CLASS));
  assert.equal(cards.length, 3);
  for (const c of cards) assert.ok(c.y - c.h / 2 > 100);
  for (const [, pos] of p.positions) assert.ok(pos.x < 2000 && pos.x > 2000 - overviewDxWidth(rows));
});

test("overview: many DXs grow downwards, never above the line", () => {
  const many = [NET, ...Array.from({ length: 40 }, (_, i) => row(`d${i}`, DX_LABEL))];
  const p = overview(many, many.slice(1).map((r) => link(NETWORKS_ID, r.id)));
  assert.ok(Math.min(...[...p.positions.values()].map((q) => q.y)) > 100);
  assert.ok(p.y2 > 900);
  assert.equal(Math.round(100 + overviewDxHeight(many, 800)), Math.round(p.y2));
});

test("overview: one DX runs straight into Customer Networks", () => {
  const p = overview([NET, row("dx1", DX_LABEL)], [link(NETWORKS_ID, "dx1"), link("dx1", "vgw")]);
  const lit = p.lits.find((l) => l.stage === 2)!;
  assert.equal(lit.points.length, 2);
  assert.equal(lit.points[0][1], lit.points[1][1]);
});

test("lit paths carry the link's key, run gateway to networks, and mark a worked-out path", () => {
  for (const p of [overview(), detail()]) {
    assert.deepEqual(p.lits.map((l) => l.key).sort(), links.map(dxLinkKey).sort());
    const vpn = p.lits.find((l) => l.from === "vgw")!;
    assert.ok(vpn.inferred && vpn.direct && vpn.stage === 0);
    const all = new Set(p.lits.flatMap((l) => l.points.slice(1).map((q, i) => q[0] === l.points[i][0] || q[1] === l.points[i][1])));
    assert.deepEqual([...all], [true]);
  }
});

test("detail: the container keeps its column, and never starts above the band line", () => {
  const p = detail();
  const box = p.items.find((i) => i.cls === DX_BOX_CLASS)!;
  assert.ok(box.x - box.w / 2 >= 2000 - detailDxReserve(rows));
  const many = [NET, ...Array.from({ length: 20 }, (_, i) => row(`d${i}`, DX_LABEL))];
  assert.equal(detailDxFrame(many, 300, 150, 30).y1, 150);
  assert.ok(detailDxFrame(many, 300, 150, 30).y2 > 1500);
});

test("detail: account and region rectangles hold what belongs together", () => {
  const p = detail();
  assert.equal(p.items.filter((i) => i.cls.includes(GROUP_ACCOUNT_CLASS)).length, 3);
  // A Direct Connect gateway is global.
  assert.equal(p.items.filter((i) => i.cls.includes(GROUP_REGION_CLASS)).length, 2);
  assert.notEqual(p.rowGroup.get("dx1"), p.rowGroup.get("dx2"));
});

test("detail: with no Direct Connect gateway a DX hangs on the border itself", () => {
  const r = [NET, row("dx1", DX_LABEL)];
  const p = detail(r, [link(NETWORKS_ID, "dx1"), link("dx1", "vgw")]);
  const lit = p.lits.find((l) => l.stage === 0)!;
  const box = p.items.find((i) => i.cls === DX_BOX_CLASS)!;
  // Core line, one point on the border, then the label.
  assert.equal(new Set(lit.points.slice(lit.joint).map((q) => q[1])).size, 1);
  assert.ok(Math.abs(lit.points[lit.joint][0] - (box.x - box.w / 2)) < 10);
  assert.ok(detailDxReserve(r) < detailDxReserve(rows));
});

test("the pulse leaves every gateway in time to meet, and ends at Customer Networks together", () => {
  const { total, parts } = planPulse(detail().lits);
  assert.equal(parts.length, links.length);
  const ends = parts.filter((p) => Math.abs(p.start + p.length - total) < 0.01);
  assert.equal(ends.length, 2);
  for (const p of parts) assert.ok(p.start >= 0 && p.start + p.length <= total + 0.01);
  // A path no gateway starts carries no traffic.
  assert.equal(planPulse(detail().lits.filter((l) => l.stage === 2)).parts.length, 0);
});
