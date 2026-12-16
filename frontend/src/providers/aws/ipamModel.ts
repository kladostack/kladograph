import type { GraphNode } from "../../types";
import {
  cidrSize,
  cidrText,
  contains,
  coveredIn,
  freeBlocks,
  mergeRanges,
  overlaps,
  parseCidr,
  rangeSize,
  RFC1918,
  rangeToCidrs,
  toRange,
  type Cidr,
  type Range,
} from "../../ipam/cidr";
import type { ExplorerNode } from "./explorerModel";

// IPAM view model: the explorer tree's VPC and subnet ranges sorted into the
// configured root pools, with what is used and what is free at each level.

export interface PoolDef {
  id: string;
  name: string;
  cidr: string;
  description?: string;
}

// A block held for a planned use, until a collected range overlaps it (the
// backend then deletes it).
export type ReservationPurpose = "account" | "vpc" | "vpc-extend" | "subnet";

export interface ReservationDef {
  id: string;
  cidr: string;
  purpose: ReservationPurpose;
  accountId?: string;
  vpcId?: string;
  note?: string;
  createdAt?: number;
}

export interface IpamReservation {
  def: ReservationDef;
  cidr: Cidr;
}

export const DEFAULT_POOLS: PoolDef[] = RFC1918.map((cidr, i) => ({ id: `rfc1918-${i}`, name: `RFC 1918 ${cidr}`, cidr }));

export interface IpamSubnet {
  id: string;
  name: string;
  cidr: Cidr;
  node: GraphNode;
  public: boolean;
  az: string;
}

// One CIDR block of one VPC (a VPC with two CIDRs has two of these).
export interface IpamVpcRange {
  id: string;
  vpcId: string;
  // The provider's id: one VPC seen from several accounts has one.
  providerId: string;
  // A provider-made default VPC: same range in every account, never routed.
  isDefault: boolean;
  name: string;
  accountId: string;
  accountName: string;
  region: string;
  cidr: Cidr;
  // The VPC's primary block (the others are secondary).
  primary: boolean;
  node: GraphNode;
  subnets: IpamSubnet[];
  usedSize: number;
  free: Cidr[];
}

export interface IpamAccount {
  accountId: string;
  name: string;
  ranges: IpamVpcRange[];
  size: number;
}

export interface IpamConflict {
  a: IpamVpcRange;
  b: IpamVpcRange;
  overlap: Cidr[];
}

export interface IpamPool {
  id: string;
  name: string;
  // null for the "outside every pool" bucket.
  cidr: Cidr | null;
  description?: string;
  size: number;
  usedSize: number;
  used: Range[];
  free: Cidr[];
  accounts: IpamAccount[];
  ranges: IpamVpcRange[];
  conflicts: IpamConflict[];
  // Reserved blocks inside the pool: not used, but never offered as free.
  reserved: IpamReservation[];
}

export interface IpamModel {
  pools: IpamPool[];
  ranges: IpamVpcRange[];
  conflicts: IpamConflict[];
  reservations: IpamReservation[];
}

function vpcRanges(roots: readonly ExplorerNode[], reserved: readonly Range[]): IpamVpcRange[] {
  const out: IpamVpcRange[] = [];
  const visit = (n: ExplorerNode, account: ExplorerNode) => {
    if (n.kind === "vpc") {
      for (const c of n.parsed) {
        const subnets: IpamSubnet[] = n.children
          .flatMap((s) =>
            s.parsed
              .filter((sc) => contains(c, sc))
              .map((sc) => ({
                id: s.id,
                name: s.title,
                cidr: sc,
                node: s.node,
                public: s.node.properties["public"] === true,
                az: typeof s.node.properties["az"] === "string" ? (s.node.properties["az"] as string) : "",
              })),
          )
          .sort((a, b) => a.cidr.base - b.cidr.base);
        const used = mergeRanges(subnets.map((s) => toRange(s.cidr)));
        out.push({
          id: `${n.id}|${cidrText(c)}`,
          vpcId: n.id,
          providerId: typeof n.node.properties["vpcId"] === "string" ? (n.node.properties["vpcId"] as string) : n.id,
          isDefault: n.node.properties["isDefault"] === true,
          name: n.title,
          accountId: account.accountId,
          accountName: account.title,
          region: typeof n.node.properties["region"] === "string" ? (n.node.properties["region"] as string) : "",
          cidr: c,
          primary: n.node.properties["cidr"] === cidrText(c) || n.parsed.length === 1,
          node: n.node,
          subnets,
          usedSize: rangeSize(used),
          free: freeBlocks(c, [...used, ...reserved]),
        });
      }
      return;
    }
    n.children.forEach((k) => visit(k, account));
  };
  roots.forEach((r) => visit(r, r));
  return out.sort((a, b) => a.cidr.base - b.cidr.base || a.cidr.len - b.cidr.len);
}

// Overlapping VPC ranges of different VPCs. Sorted by start, so a sweep finds
// every pair without comparing all of them.
export const CONFLICT_LIMIT = 500;

export function findConflicts(ranges: readonly IpamVpcRange[], limit = CONFLICT_LIMIT): IpamConflict[] {
  const out: IpamConflict[] = [];
  const active: IpamVpcRange[] = [];
  for (const r of ranges) {
    const start = r.cidr.base;
    for (let i = active.length - 1; i >= 0; i--) {
      if (active[i].cidr.base + cidrSize(active[i].cidr.len) <= start) active.splice(i, 1);
    }
    for (const a of active) {
      // A shared VPC is one VPC in every account that sees it, and default
      // VPCs overlap by design.
      if (a.providerId === r.providerId || a.isDefault || r.isDefault) continue;
      const s = Math.max(a.cidr.base, r.cidr.base);
      const e = Math.min(a.cidr.base + cidrSize(a.cidr.len), r.cidr.base + cidrSize(r.cidr.len));
      if (e > s) out.push({ a, b: r, overlap: rangeToCidrs(s, e) });
      if (out.length >= limit) return out;
    }
    active.push(r);
  }
  return out;
}

function groupAccounts(ranges: IpamVpcRange[]): IpamAccount[] {
  const by = new Map<string, IpamAccount>();
  for (const r of ranges) {
    const a = by.get(r.accountId) ?? { accountId: r.accountId, name: r.accountName, ranges: [], size: 0 };
    a.ranges.push(r);
    a.size += cidrSize(r.cidr.len);
    by.set(r.accountId, a);
  }
  return Array.from(by.values()).sort((a, b) => b.size - a.size || a.name.localeCompare(b.name));
}

// `roots` is the whole tree: free space is the same whatever is filtered.
export function buildIpam(
  roots: readonly ExplorerNode[],
  defs: readonly PoolDef[],
  reservationDefs: readonly ReservationDef[] = [],
): IpamModel {
  const reservations = reservationDefs
    .map((def) => ({ def, cidr: parseCidr(def.cidr) }))
    .filter((r): r is IpamReservation => r.cidr !== null)
    .sort((a, b) => a.cidr.base - b.cidr.base);
  const reservedRanges = reservations.map((r) => toRange(r.cidr));
  const ranges = vpcRanges(roots, reservedRanges);
  const conflicts = findConflicts(ranges);
  const pools: IpamPool[] = [];
  const pooled = new Set<string>();
  const parsedDefs = defs
    .map((d) => ({ d, c: parseCidr(d.cidr) }))
    .filter((x): x is { d: PoolDef; c: Cidr } => x.c !== null)
    .sort((a, b) => a.c.base - b.c.base);
  for (const { d, c } of parsedDefs) {
    const inside = ranges.filter((r) => contains(c, r.cidr));
    inside.forEach((r) => pooled.add(r.id));
    const used = mergeRanges(inside.map((r) => toRange(r.cidr)));
    const ids = new Set(inside.map((r) => r.id));
    pools.push({
      id: d.id,
      name: d.name,
      cidr: c,
      description: d.description,
      size: cidrSize(c.len),
      usedSize: rangeSize(used),
      used,
      free: freeBlocks(c, [...used, ...reservedRanges]),
      accounts: groupAccounts(inside),
      ranges: inside,
      conflicts: conflicts.filter((x) => ids.has(x.a.id) || ids.has(x.b.id)),
      reserved: reservations.filter((r) => contains(c, r.cidr)),
    });
  }
  const rest = ranges.filter((r) => !pooled.has(r.id));
  if (rest.length > 0) {
    const used = mergeRanges(rest.map((r) => toRange(r.cidr)));
    const ids = new Set(rest.map((r) => r.id));
    pools.push({
      id: "unpooled",
      name: "Outside every pool",
      cidr: null,
      size: rangeSize(used),
      usedSize: rangeSize(used),
      used,
      free: [],
      accounts: groupAccounts(rest),
      ranges: rest,
      conflicts: conflicts.filter((x) => ids.has(x.a.id) || ids.has(x.b.id)),
      reserved: [],
    });
  }
  return { pools, ranges, conflicts, reservations };
}

export function largestFree(free: readonly Cidr[]): Cidr | null {
  let best: Cidr | null = null;
  for (const f of free) if (!best || f.len < best.len) best = f;
  return best;
}

// ---- Address grid ----------------------------------------------------------

export interface GridCell {
  cidr: Cidr;
  // Share of the cell inside some VPC range, and inside some subnet, 0..1.
  vpc: number;
  subnet: number;
  // The account with the most of the cell.
  owner: string | null;
  ownerName: string | null;
  names: string[];
  conflict: boolean;
  // Share of the cell reserved, 0..1.
  reserved: number;
}

// The scope split into at most 256 equal cells (16 x 16).
export function gridCells(scope: Cidr, model: IpamModel): GridCell[] {
  const cellLen = Math.min(32, scope.len + 8);
  const n = 2 ** (cellLen - scope.len);
  const size = cidrSize(cellLen);
  const sr = toRange(scope);
  const vpcs = model.ranges.filter((r) => {
    const rr = toRange(r.cidr);
    return rr.start < sr.end && sr.start < rr.end;
  });
  const vpcMerged = mergeRanges(vpcs.map((r) => toRange(r.cidr)));
  const subnetMerged = mergeRanges(vpcs.flatMap((r) => r.subnets.map((s) => toRange(s.cidr))));
  const reservedMerged = mergeRanges(model.reservations.map((r) => toRange(r.cidr)).filter((r) => r.start < sr.end && sr.start < r.end));
  const conflictMerged = mergeRanges(
    model.conflicts.flatMap((c) => c.overlap.map(toRange)).filter((r) => r.start < sr.end && sr.start < r.end),
  );
  const cells: GridCell[] = [];
  for (let i = 0; i < n; i++) {
    const start = scope.base + i * size;
    const end = start + size;
    const owners = new Map<string, number>();
    const names: string[] = [];
    for (const r of vpcs) {
      const rr = toRange(r.cidr);
      const cov = Math.min(rr.end, end) - Math.max(rr.start, start);
      if (cov <= 0) continue;
      owners.set(r.accountId, (owners.get(r.accountId) ?? 0) + cov);
      if (names.length < 4) names.push(`${r.name} (${r.accountName})`);
    }
    let owner: string | null = null;
    let most = 0;
    for (const [id, cov] of owners) if (cov > most) (owner = id), (most = cov);
    cells.push({
      cidr: { base: start, len: cellLen },
      vpc: coveredIn(vpcMerged, start, end) / size,
      subnet: coveredIn(subnetMerged, start, end) / size,
      owner,
      ownerName: owner ? (vpcs.find((r) => r.accountId === owner)?.accountName ?? owner) : null,
      names,
      conflict: coveredIn(conflictMerged, start, end) > 0,
      reserved: coveredIn(reservedMerged, start, end) / size,
    });
  }
  return cells;
}

// Free space of a scope: inside a VPC range it is the subnet gaps, otherwise
// the space no VPC range uses.
export function scopeFree(scope: Cidr, model: IpamModel): { free: Cidr[]; inVpc: IpamVpcRange | null } {
  const inVpc = model.ranges.find((r) => contains(r.cidr, scope)) ?? null;
  const reserved = model.reservations.map((r) => toRange(r.cidr));
  if (inVpc) return { free: freeBlocks(scope, [...inVpc.subnets.map((s) => toRange(s.cidr)), ...reserved]), inVpc };
  return { free: freeBlocks(scope, [...model.ranges.map((r) => toRange(r.cidr)), ...reserved]), inVpc: null };
}

// Share of a cell in use, 0..1: inside a VPC range its subnets, otherwise
// the VPC ranges. The map draws it as one colour's density.
export function cellUse(cell: GridCell, inVpc: boolean): number {
  return inVpc ? cell.subnet : cell.vpc;
}

// ---- Table filtered by the map ---------------------------------------------

export interface ScopeRows {
  pools: Set<string>;
  // `${poolId}|${accountId}`, as the list keys its account rows.
  accounts: Set<string>;
  ranges: Set<string>;
}

// The list rows that hold any address of `scope`: pools, their accounts and
// the VPC ranges overlapping it.
export function rowsInScope(model: IpamModel, scope: Cidr): ScopeRows {
  const out: ScopeRows = { pools: new Set(), accounts: new Set(), ranges: new Set() };
  for (const p of model.pools) {
    if (p.cidr && !overlaps(p.cidr, scope)) continue;
    let hit = !!p.cidr;
    for (const r of p.ranges) {
      if (!overlaps(r.cidr, scope)) continue;
      hit = true;
      out.ranges.add(r.id);
      out.accounts.add(`${p.id}|${r.accountId}`);
    }
    if (hit) out.pools.add(p.id);
  }
  return out;
}

// ---- IP mode ---------------------------------------------------------------

export type IpRowKind = "vpc" | "subnet" | "free" | "reserved";

export interface IpRow {
  key: string;
  kind: IpRowKind;
  cidr: Cidr;
  // Share of the block in use, 0..1 (a subnet is all used).
  use: number;
  range?: IpamVpcRange;
  subnet?: IpamSubnet;
  reservation?: IpamReservation;
  children: IpRow[];
}

const byAddress = (a: IpRow, b: IpRow) => a.cidr.base - b.cidr.base || a.cidr.len - b.cidr.len;

// One pool as an address-ordered table: VPC ranges (their subnets, free
// blocks and reservations as children), the free blocks between them and
// the reservations outside every VPC.
export function ipRows(pool: IpamPool, model: IpamModel): IpRow[] {
  const inPool = pool.cidr ? model.reservations.filter((r) => contains(pool.cidr!, r.cidr)) : [];
  const top: IpRow[] = [];
  for (const r of pool.ranges) {
    const kids: IpRow[] = [
      ...r.subnets.map((s) => ({ key: `${r.id}|s|${s.id}|${cidrText(s.cidr)}`, kind: "subnet" as const, cidr: s.cidr, use: 1, range: r, subnet: s, children: [] })),
      ...r.free.map((f) => ({ key: `${r.id}|f|${cidrText(f)}`, kind: "free" as const, cidr: f, use: 0, range: r, children: [] })),
      ...inPool
        .filter((x) => contains(r.cidr, x.cidr))
        .map((x) => ({ key: `${r.id}|r|${x.def.id}`, kind: "reserved" as const, cidr: x.cidr, use: 0, range: r, reservation: x, children: [] })),
    ].sort(byAddress);
    top.push({ key: r.id, kind: "vpc", cidr: r.cidr, use: r.usedSize / cidrSize(r.cidr.len), range: r, children: kids });
  }
  for (const f of pool.free) top.push({ key: `${pool.id}|f|${cidrText(f)}`, kind: "free", cidr: f, use: 0, children: [] });
  for (const x of inPool) {
    if (pool.ranges.some((r) => contains(r.cidr, x.cidr))) continue;
    top.push({ key: `${pool.id}|r|${x.def.id}`, kind: "reserved", cidr: x.cidr, use: 0, reservation: x, children: [] });
  }
  return top.sort(byAddress);
}

// ---- Search ----------------------------------------------------------------

// The explorer search as IPAM reads it: the ids that hit (subnets included,
// by name or by address), the ids the filtered tree keeps (plus the VPCs
// holding a reservation the search names), the address blocks the query
// names, and its other words (reservation notes match these).
export interface IpamSearch {
  hits: ReadonlySet<string>;
  kept: ReadonlySet<string>;
  blocks: Cidr[];
  texts: string[];
}

export function reservationHit(search: IpamSearch, r: IpamReservation): boolean {
  if (search.blocks.some((b) => overlaps(b, r.cidr))) return true;
  const note = `${r.def.note ?? ""} ${r.def.purpose}`.toLowerCase();
  return search.texts.some((t) => note.includes(t));
}

// Whether a row inside a VPC range shows while searching: subnets that hit
// (or the search kept), free blocks holding a searched address, reservations
// holding one or named by their note. A VPC that matched by name shows all.
export function searchShowsChild(
  search: IpamSearch,
  row: { kind: "subnet" | "free" | "reserved"; id?: string; cidr: Cidr; reservation?: IpamReservation },
  vpcId: string,
): boolean {
  if (row.kind === "subnet") return !!row.id && (search.blocks.length > 0 ? search.hits.has(row.id) : search.kept.has(row.id));
  if (row.kind === "reserved" && row.reservation && reservationHit(search, row.reservation)) return true;
  if (search.blocks.length > 0) return search.blocks.some((b) => overlaps(b, row.cidr));
  return search.hits.has(vpcId);
}

// A pool-level free block shows only when the query names an address in it.
export function searchShowsBlock(search: IpamSearch, cidr: Cidr): boolean {
  return search.blocks.some((b) => overlaps(b, cidr));
}

// Kept VPC ranges to open so their matching rows are on screen: those that
// hold a searched address, a matching subnet or a matching reservation.
export function rangesToOpen(model: IpamModel, search: IpamSearch, limit = 40): string[] {
  const out: string[] = [];
  for (const r of model.ranges) {
    if (!search.kept.has(r.vpcId)) continue;
    const open =
      search.blocks.some((b) => overlaps(b, r.cidr)) ||
      r.subnets.some((s) => search.hits.has(s.id)) ||
      model.reservations.some((x) => contains(r.cidr, x.cidr) && reservationHit(search, x));
    if (!open) continue;
    out.push(r.id);
    if (out.length >= limit) break;
  }
  return out;
}

// VPC ranges holding a reservation the search names by its note: the tree
// search cannot see notes, so IPAM keeps these itself.
export function rangesWithReservationHits(model: IpamModel, search: Omit<IpamSearch, "kept" | "hits">): IpamVpcRange[] {
  const s = { ...search, kept: new Set<string>(), hits: new Set<string>() };
  return model.ranges.filter((r) => model.reservations.some((x) => contains(r.cidr, x.cidr) && reservationHit(s, x)));
}

export const IP_ROW_KINDS: readonly IpRowKind[] = ["vpc", "subnet", "free", "reserved"];

// Rows of every kind in a table, VPC children included.
export function countKinds(rows: readonly IpRow[]): Record<IpRowKind, number> {
  const c: Record<IpRowKind, number> = { vpc: 0, subnet: 0, free: 0, reserved: 0 };
  const walk = (r: IpRow) => (c[r.kind]++, r.children.forEach(walk));
  rows.forEach(walk);
  return c;
}

// The table narrowed to some kinds. With VPC ranges on, they keep the
// children of the kinds on; with them off, those children stand on their
// own rows, in address order.
export function filterKinds(rows: readonly IpRow[], kinds: ReadonlySet<IpRowKind>): IpRow[] {
  if (IP_ROW_KINDS.every((k) => kinds.has(k))) return [...rows];
  const out: IpRow[] = [];
  for (const r of rows) {
    if (r.kind !== "vpc") {
      if (kinds.has(r.kind)) out.push(r);
      continue;
    }
    const kids = r.children.filter((k) => kinds.has(k.kind));
    if (kinds.has("vpc")) out.push(kids.length === r.children.length ? r : { ...r, children: kids });
    else out.push(...kids);
  }
  return out.sort((a, b) => a.cidr.base - b.cidr.base || a.cidr.len - b.cidr.len);
}
