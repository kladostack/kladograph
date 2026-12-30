// The DX table: Direct Connect gateways, DXs and Customer Networks, right of
// the core table. Two plans, one per view: account cards on the global view, a
// dashed container on the detailed view. Both return positions, idle wiring and
// the lit paths, so the layout only places what they say. Pure: plain records
// in and out, tested without Cytoscape.

import { ACCT_ICON_SIZE, ACCT_PLATE_GAP, ACCT_PLATE_H, ACCT_PLATE_W, CGW_BOX_H, DX_BOX_W, DXGW_BOX_W, NETWORKS_H, NETWORKS_W } from "../../style";
import { GROUP_ACCOUNT_CLASS, GROUP_CLASS, GROUP_REGION_CLASS, groupKeyOf, runs, type PlannedItem } from "./accountBoard";
import { DX_LABEL, dxLinkKey, NETWORKS_ID, sortDxgws, sortDxs, type DxRow } from "./directConnect";
import { DX_TITLE, DXGW_TITLE } from "./litRules";

export type Pt = [number, number];

export interface DxTableRow extends DxRow {
  accountId: string;
}

export interface DxTableLink {
  source: string;
  target: string;
  // Worked out from addresses: its path is dashed.
  inferred: boolean;
}

// One lit stretch, in the direction the pulse runs: gateway to Customer
// Networks. `stage`: 0 leaves a gateway, 1 leaves a Direct Connect gateway, 2
// ends at Customer Networks. `joint` is the point of a stage 0 stretch on the
// table's first vertical, where every gateway's path comes together.
export interface DxLit {
  key: string;
  from: string;
  to: string;
  points: Pt[];
  stage: 0 | 1 | 2;
  joint: number;
  direct: boolean;
  inferred: boolean;
}

export interface DxPlan {
  positions: Map<string, { x: number; y: number }>;
  networksH: number;
  items: PlannedItem[];
  // Wires that share another one's place, so they are not drawn.
  folds: { key: string; x: number; y: number; w: number; h: number }[];
  lits: DxLit[];
  rowGroup: Map<string, string>;
  x2: number;
  y2: number;
}

// Scene classes.
export const DX_LIT_CLASS = "dx-lit";
export const DX_BOX_CLASS = "dx-box";
export const DX_CARD_CLASS = "dx-card";

const TRACE = 2;
const VIA = 7;

interface Ends {
  l: number;
  r: number;
  y: number;
}

class Wires {
  readonly items: PlannedItem[] = [];
  readonly folds: DxPlan["folds"] = [];
  private readonly seen = new Set<string>();
  add(x: number, y: number, w: number, h: number, cls: string, data: Record<string, unknown> = {}) {
    this.items.push({ x, y, w, h, cls, data });
  }
  // Paths share wire: each stretch and each via is drawn once. `wireKey` names
  // a wire across two plans.
  line(points: readonly Pt[], wireKey?: string) {
    for (let i = 1; i < points.length; i++) {
      const [x1, y1] = points[i - 1];
      const [x2, y2] = points[i];
      const box = [(x1 + x2) / 2, (y1 + y2) / 2, Math.abs(x2 - x1) || TRACE, Math.abs(y2 - y1) || TRACE] as const;
      const short = Math.abs(x1 - x2) + Math.abs(y1 - y2) < 1;
      const at = [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)].map(Math.round).join();
      this.once(short ? null : at, box, "chip-trace cgw-wire", wireKey && `${wireKey}|${i}`);
    }
  }
  via(x: number, y: number, wireKey?: string) {
    this.once(`${Math.round(x)}|${Math.round(y)}`, [x, y, VIA, VIA], "chip-via cgw-wire", wireKey && `${wireKey}|via`);
  }
  private once(at: string | null, [x, y, w, h]: readonly [number, number, number, number], cls: string, wireKey?: string) {
    if (at === null || this.seen.has(at)) {
      if (wireKey) this.folds.push({ key: wireKey, x, y, w, h });
      return;
    }
    this.seen.add(at);
    this.add(x, y, w, h, cls, wireKey ? { wireKey } : {});
  }
}

function sorted(rows: readonly DxTableRow[], links: readonly DxTableLink[]): { dxs: DxTableRow[]; dxgws: DxTableRow[] } {
  const own = rows.filter((r) => r.id !== NETWORKS_ID);
  const dxs = sortDxs(own.filter((r) => r.kind === DX_LABEL));
  return { dxs, dxgws: sortDxgws(own.filter((r) => r.kind !== DX_LABEL), dxs, links) };
}

// Every lit stretch of the table, from where its objects stand. `head` brings
// a gateway's path to the table's first vertical at `joint`.
function litPaths(
  links: readonly DxTableLink[],
  ends: ReadonlyMap<string, Ends>,
  dxgws: ReadonlySet<string>,
  head: (gateway: string) => Pt[] | null,
  at: { joint: number; v1: number; v2: number; net: Pt; over: (dx: Ends) => number },
): DxLit[] {
  const out: DxLit[] = [];
  for (const l of links) {
    const base = { key: dxLinkKey(l), inferred: l.inferred, joint: -1, direct: false };
    const from = ends.get(l.source);
    const to = ends.get(l.target);
    if (l.source === NETWORKS_ID) {
      if (!to) continue;
      const points: Pt[] = Math.abs(to.y - at.net[1]) < 0.5 ? [[to.r, to.y], at.net] : [[to.r, to.y], [at.v2, to.y], [at.v2, at.net[1]], at.net];
      out.push({ ...base, from: l.target, to: l.source, stage: 2, points });
    } else if (!from) {
      continue;
    } else if (to && dxgws.has(l.target)) {
      out.push({ ...base, from: l.target, to: l.source, stage: 1, points: [[to.r, to.y], [at.v1, to.y], [at.v1, from.y], [from.l, from.y]] });
    } else {
      const lead = head(l.target);
      if (!lead) continue;
      const direct = !dxgws.has(l.source);
      const rest: Pt[] =
        direct && dxgws.size > 0
          ? [[at.joint, at.over(from)], [at.v1, at.over(from)], [at.v1, from.y], [from.l, from.y]]
          : [[at.joint, from.y], [from.l, from.y]];
      out.push({ ...base, from: l.target, to: l.source, stage: 0, joint: lead.length - 1, direct, points: [...lead, ...rest] });
    }
  }
  return out;
}

// --- the global view ---

const GAP = 56; // between two columns: a vertical in the middle of it
const STUB = GAP / 2;
const CARD_PAD = 10;
const CARD_HEAD = 54;
const CARD_GAP = 24;
const ROW = CGW_BOX_H + 16;
const TITLE_H = 40;
// The titles stand on the first core tier's line, the cards under it.
const UNDER = 16;

const cardsH = (rows: readonly DxTableRow[]) => {
  const n = runs(rows, (r) => r.account).length;
  return n > 0 ? n * (CARD_HEAD + CARD_GAP) - CARD_GAP + rows.length * ROW : 0;
};

// The table's own width, with the gap that sets it off from the core table.
export function overviewDxWidth(rows: readonly DxTableRow[]): number {
  const dx = rows.some((r) => r.kind === DX_LABEL);
  const gw = rows.some((r) => r.kind !== DX_LABEL && r.id !== NETWORKS_ID);
  return (gw ? DXGW_BOX_W + 2 * CARD_PAD + GAP : 0) + (dx ? DX_BOX_W + 2 * CARD_PAD + 2 * GAP + NETWORKS_W : 0);
}

// How far the table reaches under its level, for the fit.
export function overviewDxHeight(rows: readonly DxTableRow[], span: number): number {
  const { dxs, dxgws } = sorted(rows, []);
  const start = Math.max(UNDER, (UNDER + span) / 2 - cardsH(dxs) / 2);
  return Math.max(span, start + Math.max(cardsH(dxs), cardsH(dxgws)) + CARD_PAD, dxs.length > 0 ? UNDER + NETWORKS_H : 0);
}

// Where a gateway meets the core wires, and its tier's one line that runs on.
export interface CoreRail {
  borderX: number;
  midY: number;
  vx: number;
  lineY: number;
  lastY: number;
}

export function planOverviewDx(input: {
  rows: readonly DxTableRow[];
  links: readonly DxTableLink[];
  // The first core tier's line, and the end of the lowest tier that links here.
  level: number;
  end: number;
  right: number;
  spineX: number;
  tierLines: readonly { title: string; x2: number; y: number }[];
  rails: ReadonlyMap<string, CoreRail>;
}): DxPlan {
  const { rows, links, level, spineX } = input;
  const { dxs, dxgws } = sorted(rows, links);
  const w = new Wires();
  const positions = new Map<string, { x: number; y: number }>();
  const ends = new Map<string, Ends>();
  const ceiling = level + UNDER;
  const start = Math.max(ceiling, (ceiling + input.end) / 2 - cardsH(dxs) / 2);
  let x = input.right - overviewDxWidth(rows) + GAP;
  const g0 = x - STUB;
  let bottom = input.end;
  const column = (list: readonly DxTableRow[], title: string, objectW: number) => {
    const colW = objectW + 2 * CARD_PAD;
    w.add(x + colW / 2, level - 8 - TITLE_H / 2, colW, TITLE_H, "cgw-title", { cgwLabel: title, animKey: `title|${title}` });
    let y = start;
    for (const card of runs(list, (r) => r.account)) {
      const h = CARD_HEAD + card.length * ROW;
      const key = `dx-card|${title}|${card[0].account}`;
      w.add(x + colW / 2, y + h / 2, colW, h, `cgw-account ${DX_CARD_CLASS}`, {
        cgwLabel: card[0].account,
        insetX: CARD_PAD,
        insetY: 16,
        accountId: card[0].accountId,
        tierName: title,
        objectCount: card.length,
        cardKey: key,
        animKey: key,
      });
      card.forEach((row, i) => {
        const mid = y + CARD_HEAD + i * ROW + CGW_BOX_H / 2;
        positions.set(row.id, { x: x + colW / 2, y: mid });
        ends.set(row.id, { l: x + CARD_PAD, r: x + CARD_PAD + objectW, y: mid });
      });
      y += h + CARD_GAP;
    }
    const end = y - CARD_GAP;
    bottom = Math.max(bottom, end + CARD_PAD);
    x += colW + GAP;
    return end;
  };
  const under = (dxgws.length > 0 ? column(dxgws, DXGW_TITLE, DXGW_BOX_W) : start) + CARD_PAD;
  const g1 = dxgws.length > 0 ? x - STUB : g0;
  let net: Pt = [x, level];
  let g2 = g1;
  if (dxs.length > 0) {
    const dxBottom = column(dxs, DX_TITLE, DX_BOX_W);
    g2 = x - STUB;
    // One DX goes straight into Customer Networks.
    const centre = dxs.length === 1 ? ends.get(dxs[0].id)!.y : (start + dxBottom) / 2;
    const top = Math.max(ceiling, centre - NETWORKS_H / 2);
    net = [x, centre];
    positions.set(NETWORKS_ID, { x: x + NETWORKS_W / 2, y: top + NETWORKS_H / 2 });
    bottom = Math.max(bottom, top + NETWORKS_H);
  }

  // One vertical left of each column, all the same length.
  const verticals = [...new Set([g0, ...(dxs.length > 0 ? [g1, g2] : [])])];
  verticals.forEach((v, i) => w.line([[v, level], [v, bottom]], `dx-column|${i}`));
  for (const t of input.tierLines) {
    w.line([[t.x2, t.y], [g0, t.y]], `dx-tier|${t.title}`);
    w.via(g0, t.y, `dx-tier|${t.title}`);
  }
  const head = (id: string): Pt[] | null => {
    const a = input.rails.get(id);
    if (!a) return null;
    const spine = Math.abs(a.vx - spineX) < 1;
    const out: Pt[] = [[a.borderX, a.midY], [a.vx, a.midY]];
    if (!spine) out.push([a.vx, a.lineY]);
    if (!spine && Math.abs(a.lineY - a.lastY) >= 1) out.push([spineX, a.lineY]);
    if (spine || Math.abs(a.lineY - a.lastY) >= 1) out.push([spineX, a.lastY]);
    return [...out, [g0, a.lastY]];
  };
  const lits = litPaths(links, ends, new Set(dxgws.map((r) => r.id)), head, {
    joint: g0,
    v1: g1,
    v2: g2,
    net,
    over: (dx) => Math.max(under, dx.y),
  });
  // Idle: the part of each path that is the table's own.
  for (const l of lits) {
    const pts = l.stage === 0 ? l.points.slice(l.joint + 1) : l.points;
    w.line(pts, `dx-path|${l.key}`);
    pts.forEach(([px, py], i) => {
      if (verticals.some((v) => Math.abs(v - px) < 0.5)) w.via(px, py, `dx-path|${l.key}|${i}`);
    });
  }
  return { positions, networksH: NETWORKS_H, items: w.items, folds: w.folds, lits, rowGroup: new Map(), x2: input.right, y2: bottom };
}

// --- the detailed view ---

const D_GAP = 28; // between a column and the vertical beside it
export const DX_PITCH = 6; // between the three lines of the left border
const D_TITLE = 44;
const D_PAD = 16;
const RADIUS = 14;
const D_NET_MIN = 230;
const ACCOUNT_GAP = 14;
// The container's distance from the page's right edge.
export const DX_EDGE = 14;
const OBJECT_H = ACCT_ICON_SIZE + ACCT_PLATE_GAP + ACCT_PLATE_H;
// Lines meet an object at the ends of its label.
const LABEL_Y = ACCT_ICON_SIZE + ACCT_PLATE_GAP + ACCT_PLATE_H / 2;

export function detailDxWidth(rows: readonly DxTableRow[]): number {
  const dx = rows.some((r) => r.kind === DX_LABEL);
  const gw = rows.some((r) => r.kind !== DX_LABEL && r.id !== NETWORKS_ID);
  const column = ACCT_PLATE_W + D_GAP;
  return (
    2 * DX_PITCH + D_GAP + (gw ? column : 0) + (dx ? (gw ? D_GAP : 0) + column + D_GAP + NETWORKS_W + DX_EDGE : 0) - (dx ? 0 : D_GAP - DX_EDGE)
  );
}

// What the page needs right of the core objects: a gap, the container, the edge.
export const detailDxReserve = (rows: readonly DxTableRow[]) => (rows.length > 0 ? D_GAP + detailDxWidth(rows) + DX_EDGE : 0);

// Offsets of a column's objects under its first one.
function offsets(list: readonly DxTableRow[], step: number): number[] {
  let y = 0;
  return list.map((r, i) => (i === 0 ? 0 : (y += step + (r.account === list[i - 1].account ? 0 : ACCOUNT_GAP))));
}

export interface DetailDxFrame {
  y1: number;
  y2: number;
  // Icon top of the first object in each column.
  first: number;
  netY: number;
  netH: number;
  netMid: number;
}

// Down the page: DXs and Customer Networks are centred on the core line by
// their labels. The top border is never above `band`, where the background
// changes under the first tier. The container grows downwards instead.
export function detailDxFrame(rows: readonly DxTableRow[], core: number, band: number, groupHead: number): DetailDxFrame {
  const { dxs, dxgws } = sorted(rows, []);
  const step = OBJECT_H + groupHead + 8;
  const span = (l: readonly DxTableRow[]) => Math.max(0, ...offsets(l, step));
  const ceil = band + D_TITLE + 10;
  const first = Math.max(ceil + groupHead, core - LABEL_Y - span(dxs) / 2);
  const netH = Math.min(NETWORKS_H, Math.max(D_NET_MIN, 2 * (core - ceil)));
  const netMid = dxs.length > 0 ? first + LABEL_Y + span(dxs) / 2 : core;
  const netY = Math.max(ceil, netMid - netH / 2);
  const objects = first + Math.max(span(dxs), span(dxgws)) + OBJECT_H;
  const net = dxs.length > 0;
  return {
    y1: Math.min(first - groupHead - 10, net ? netY - 10 : Infinity) - D_TITLE,
    y2: Math.max(objects, net ? netY + netH : 0) + D_PAD,
    first,
    netY,
    netH,
    netMid,
  };
}

export function planDetailDx(input: {
  rows: readonly DxTableRow[];
  links: readonly DxTableLink[];
  core: number;
  band: number;
  right: number;
  spineX: number;
  groupHead: number;
  colGap: number;
  // Core gateways: where the lit stub leaves the object and its row line.
  stubs: ReadonlyMap<string, { x: number; plateBottom: number; lineY: number }>;
  regionIndex: ReadonlyMap<string, number>;
  // The three lines from the backbone. Off when there is no backbone.
  joined: boolean;
}): DxPlan & { frame: DetailDxFrame; x1: number } {
  const { rows, links, core, spineX, groupHead } = input;
  const { dxs, dxgws } = sorted(rows, links);
  const f = detailDxFrame(rows, core, input.band, groupHead);
  const w = new Wires();
  const positions = new Map<string, { x: number; y: number }>();
  const rowGroup = new Map<string, string>();
  const ends = new Map<string, Ends>();
  const width = detailDxWidth(rows);
  const x1 = input.right - DX_EDGE - width;
  const step = OBJECT_H + groupHead + 8;
  const edge = [0, 1, 2].map((k) => x1 + k * DX_PITCH);
  const g0 = edge[2];
  // The canvas ground and the dashed border. The left border is wiring.
  w.add(x1 + width / 2, (f.y1 + f.y2) / 2, width, f.y2 - f.y1, DX_BOX_CLASS, { radius: RADIUS, animKey: "dx-box" });
  for (const e of edge) w.line([[e, f.y1 + RADIUS], [e, f.y2 - RADIUS]]);
  if (input.joined) {
    for (const k of [-1, 0, 1]) {
      const y = core + k * DX_PITCH;
      w.line([[spineX + k * DX_PITCH, y], [g0, y]]);
      for (const j of [-1, 0, 1]) {
        w.via(spineX + j * DX_PITCH, y);
        w.via(edge[j + 1], y);
      }
    }
  }

  let x = g0 + D_GAP;
  const column = (list: readonly DxTableRow[], title: string) => {
    const cx = x + ACCT_PLATE_W / 2;
    w.add(cx, f.y1 + 24, ACCT_PLATE_W, 24, "cgw-title", { cgwLabel: title, noIcon: true, small: true, centred: true, animKey: `dx-title|${title}` });
    const at = offsets(list, step);
    const topOf = new Map(list.map((r, i) => [r.id, f.first + at[i]]));
    for (const r of list) {
      const top = topOf.get(r.id)!;
      positions.set(r.id, { x: cx, y: top + ACCT_ICON_SIZE / 2 });
      ends.set(r.id, { l: x, r: x + ACCT_PLATE_W, y: top + LABEL_Y });
      w.add(cx, top + LABEL_Y, ACCT_PLATE_W, ACCT_PLATE_H, "acct-plate", { owner: r.id, animKey: `acct-plate|${r.id}` });
      rowGroup.set(r.id, groupKeyOf(title, r.account));
    }
    // The same rectangles as the core table's: one account, its regions in it.
    const frame = (part: readonly DxTableRow[], padX: number, padTop: number, padBottom: number, cls: string, data: Record<string, unknown>) => {
      const y1 = topOf.get(part[0].id)! - padTop;
      const y2 = topOf.get(part[part.length - 1].id)! + OBJECT_H + padBottom;
      w.add(cx, (y1 + y2) / 2, ACCT_PLATE_W + 2 * padX, y2 - y1, `${GROUP_CLASS} ${cls}`, data);
    };
    for (const part of runs(list, (r) => r.account)) {
      const groupKey = groupKeyOf(title, part[0].account);
      frame(part, 4 + input.colGap * 0.45, groupHead * 0.8, 9, GROUP_ACCOUNT_CLASS, { groupKey, label: part[0].account });
      for (const same of runs(part, (r) => r.region)) {
        const region = same[0].region;
        if (!region) continue;
        frame(same, 4 + input.colGap * 0.2, groupHead * 0.27, 5, GROUP_REGION_CLASS, {
          groupKey,
          label: region,
          regionIndex: input.regionIndex.get(region) ?? 0,
        });
      }
    }
    x += ACCT_PLATE_W + D_GAP;
  };
  if (dxgws.length > 0) column(dxgws, DXGW_TITLE);
  // With no DXGW the border is the DXs' own line: no top line, no second
  // vertical.
  let g1: number | null = null;
  let g2 = x;
  let net: Pt = [x, f.netMid];
  const lane = f.y1 + D_TITLE;
  if (dxs.length > 0) {
    if (dxgws.length > 0) {
      g1 = x;
      x += D_GAP;
    }
    column(dxs, DX_TITLE);
    g2 = x;
    x += D_GAP;
    net = [x, f.netMid];
    positions.set(NETWORKS_ID, { x: x + NETWORKS_W / 2, y: f.netY + f.netH / 2 });
    if (g1 !== null) {
      for (const v of [g1, g2]) w.line([[v, lane], [v, f.y2 - D_PAD]]);
      w.line([[g0, lane], [g2, lane]]);
      for (const v of [g0, g1, g2]) w.via(v, lane);
    } else {
      const ys = [f.netMid, ...dxs.map((d) => ends.get(d.id)!.y)];
      w.line([[g2, Math.min(...ys)], [g2, Math.max(...ys)]]);
    }
  }
  const middle = edge[1];
  const head = (id: string): Pt[] | null => {
    const a = input.stubs.get(id);
    if (!a) return null;
    const down: Pt[] = Math.abs(a.lineY - core) < 1 ? [] : [[spineX, a.lineY], [spineX, core]];
    return [[a.x, a.plateBottom], [a.x, a.lineY], ...down, [middle, core]];
  };
  const lits = litPaths(links, ends, new Set(dxgws.map((r) => r.id)), head, { joint: middle, v1: g1 ?? g0, v2: g2, net, over: () => lane });
  const verticals = [g0, g1 ?? g0, g2];
  for (const l of lits) {
    let pts = l.points;
    if (l.stage === 0) {
      const own = l.points.slice(l.direct && g1 !== null ? -3 : -1);
      pts = l.direct && g1 !== null ? own : [[g0, own[0][1]], own[0]];
    }
    w.line(pts);
    for (const [px, py] of pts) if (verticals.some((v) => Math.abs(v - px) < 0.5)) w.via(px, py);
  }
  return { positions, networksH: f.netH, items: w.items, folds: w.folds, lits, rowGroup, x2: input.right, y2: f.y2, x1, frame: f };
}

// --- the pulse ---

// Traffic is one pulse on the lit path: it leaves the gateways, reaches
// Customer Networks after `PULSE_RUN_MS`, and starts again every
// `PULSE_EVERY_MS`. It keeps one speed. Paths that merge are timed to meet and
// paths that split leave together, so a shared line carries one pulse and only
// lines that differ carry parallel ones.
// The first one waits, so moving over the map starts none.
export const PULSE_DELAY_MS = 3000;
export const PULSE_EVERY_MS = 3000;
export const PULSE_RUN_MS = 2500;

export interface PulsePart {
  points: readonly Pt[];
  // Distance along the path at each point.
  at: number[];
  length: number;
  // How far the pulse has run when it enters this part.
  start: number;
  inferred: boolean;
}

const lengths = (points: readonly Pt[]): number[] => {
  const out = [0];
  for (let i = 1; i < points.length; i++) {
    out.push(out[i - 1] + Math.abs(points[i][0] - points[i - 1][0]) + Math.abs(points[i][1] - points[i - 1][1]));
  }
  return out;
};

export function planPulse(lits: readonly DxLit[]): { total: number; parts: PulsePart[] } {
  // Only what a gateway's pulse reaches.
  const reached = new Set<string>();
  const run: DxLit[] = [];
  for (const stage of [0, 1, 2] as const) {
    for (const l of lits) {
      if (l.stage !== stage || (stage > 0 && !reached.has(l.from))) continue;
      reached.add(l.to);
      run.push(l);
    }
  }
  const all = run.map((l) => {
    const at = lengths(l.points);
    return { l, at, length: at[at.length - 1], to: l.joint >= 0 ? at[l.joint] : 0 };
  });
  const max = (list: number[]) => Math.max(0, ...list);
  const heads = all.filter((p) => p.l.stage === 0);
  const a = max(heads.map((p) => p.to));
  const b = max(heads.filter((p) => !p.l.direct).map((p) => p.length - p.to));
  const middle = b + max(all.filter((p) => p.l.stage === 1).map((p) => p.length));
  const m = Math.max(max(heads.filter((p) => p.l.direct).map((p) => p.length - p.to)), middle);
  const total = a + m + max(all.filter((p) => p.l.stage === 2).map((p) => p.length));
  return {
    total,
    parts: all.map((p) => ({
      points: p.l.points,
      at: p.at,
      length: p.length,
      start: p.l.stage === 0 ? a - p.to : p.l.stage === 1 ? a + b : total - p.length,
      inferred: p.l.inferred,
    })),
  };
}
