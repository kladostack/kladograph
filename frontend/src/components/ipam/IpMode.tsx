import { useEffect, useMemo, useState, type ReactNode } from "react";

import { cidrSize, cidrText, sizeText } from "../../ipam/cidr";
import type { GraphNode } from "../../types";
import {
  countKinds,
  filterKinds,
  IP_ROW_KINDS,
  ipRows,
  largestFree,
  rangesToOpen,
  reservationHit,
  searchShowsBlock,
  searchShowsChild,
  type IpamModel,
  type IpamPool,
  type IpamSearch,
  type IpRow,
  type IpRowKind,
} from "../../providers/aws/ipamModel";
import { CopyButton, matches, pct, PctBar, RegionTag, regionColors } from "./common";

interface Props {
  model: IpamModel;
  visibleAccounts: ReadonlySet<string> | null;
  tokens: string[];
  search: IpamSearch | null;
  selectedId: string | null;
  onSelect: (id: string | null, node: GraphNode | null) => void;
  onShowInTree: (nodeId: string) => void;
}

const KIND_TEXT: Record<IpRow["kind"], string> = { vpc: "VPC range", subnet: "Subnet", free: "Free", reserved: "Reserved" };

// The range's own colour says VPC range, subnet, free or reserved;
// the kind beside it takes the same colour.
const PILL: Record<IpRow["kind"], string> = {
  vpc: "ipam-used-pill",
  subnet: "ipam-used-pill is-subnet",
  free: "ipam-free-pill",
  reserved: "ipam-reserved-pill",
};

function rowName(r: IpRow): string {
  if (r.kind === "vpc") return r.range!.name;
  if (r.kind === "subnet") return r.subnet!.name;
  if (r.kind === "reserved") return r.reservation!.def.note || r.reservation!.def.purpose;
  return "";
}

// With a search on, the rows it leaves: VPC ranges the search kept, and
// inside them (or at pool level) the rows it names.
function searchRows(rows: IpRow[], search: IpamSearch | null): IpRow[] {
  if (!search) return rows;
  const out: IpRow[] = [];
  for (const r of rows) {
    if (r.kind === "vpc") {
      if (!search.kept.has(r.range!.vpcId)) continue;
      const kids = r.children.filter((k) =>
        searchShowsChild(
          search,
          { kind: k.kind as "subnet" | "free" | "reserved", id: k.subnet?.id, cidr: k.cidr, reservation: k.reservation },
          r.range!.vpcId,
        ),
      );
      out.push(kids.length === r.children.length ? r : { ...r, children: kids });
    } else if (r.kind === "reserved" ? reservationHit(search, r.reservation!) : searchShowsBlock(search, r.cidr)) out.push(r);
  }
  return out;
}

function poolHasHits(pool: IpamPool, search: IpamSearch): boolean {
  return (
    pool.ranges.some((r) => search.kept.has(r.vpcId)) ||
    (!!pool.cidr && searchShowsBlock(search, pool.cidr)) ||
    pool.reserved.some((x) => reservationHit(search, x))
  );
}

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

// IP mode: one pool as a table in address order. The colour is the density
// of use; free blocks have none. Hover previews a row's detail, a click pins it.
export default function IpMode({ model, visibleAccounts, tokens, search, selectedId, onSelect, onShowInTree }: Props) {
  const pools = model.pools;
  const [poolId, setPoolId] = useState<string>(() => pools.find((p) => p.cidr)?.id ?? pools[0]?.id ?? "");
  const pool = pools.find((p) => p.id === poolId) ?? pools[0];
  const allRows = useMemo(() => (pool ? ipRows(pool, model) : []), [pool, model]);
  // A search filters the table, not only highlights it.
  const searched = useMemo(() => searchRows(allRows, search), [allRows, search]);
  // Kinds shown; a click on a kind label in the header turns it on or off.
  const [kinds, setKinds] = useState<ReadonlySet<IpRowKind>>(() => new Set(IP_ROW_KINDS));
  const rows = useMemo(() => filterKinds(searched, kinds), [searched, kinds]);
  const kindCounts = useMemo(() => countKinds(searched), [searched]);
  const allKinds = kinds.size === IP_ROW_KINDS.length;
  const toggleKind = (k: IpRowKind) =>
    setKinds((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next.size === 0 ? new Set(IP_ROW_KINDS) : next;
    });
  const regions = useMemo(() => regionColors(model.ranges.map((r) => r.region)), [model]);
  const [open, setOpen] = useState<Set<string>>(new Set());
  // A new search moves to a pool that holds a match and opens the VPC ranges
  // with matching subnets.
  useEffect(() => {
    if (!search) return;
    const here = pool && poolHasHits(pool, search);
    const target = here ? pool : pools.find((p) => poolHasHits(p, search));
    if (target && target.id !== pool?.id) setPoolId(target.id);
    setOpen(new Set(rangesToOpen(model, search)));
    // Only when the search changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);
  const [hover, setHover] = useState<IpRow | null>(null);
  const [pinned, setPinned] = useState<IpRow | null>(null);
  const shown = hover ?? pinned;

  const toggle = (key: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const out: ReactNode[] = [];
  const render = (r: IpRow, depth: number) => {
    const text = cidrText(r.cidr);
    const accountId = r.range?.accountId ?? r.reservation?.def.accountId ?? "";
    const dim = !!visibleAccounts && r.kind !== "free" && !!accountId && !visibleAccounts.has(accountId);
    const searchHit = search && (r.kind === "subnet" ? search.hits.has(r.subnet!.id) : r.kind === "vpc" ? search.hits.has(r.range!.vpcId) : false);
    const hit = !!searchHit || matches(`${rowName(r)} ${text} ${r.range?.accountName ?? ""}`, tokens);
    const nodeId = r.subnet?.id ?? (r.kind === "vpc" ? r.range?.vpcId : undefined);
    const isOpen = open.has(r.key);
    out.push(
      <div
        key={r.key}
        className={`ipam-ip-row is-${r.kind}${depth > 0 ? " is-child" : ""}${dim ? " is-dim" : ""}${hit ? " is-hit" : ""}${pinned?.key === r.key || (nodeId && selectedId === nodeId) ? " is-selected" : ""}`}
        onMouseEnter={() => setHover(r)}
        onClick={() => {
          setPinned(r);
          if (r.children.length > 0) toggle(r.key);
          if (r.kind === "vpc") onSelect(r.range!.vpcId, r.range!.node);
          else if (r.kind === "subnet") onSelect(r.subnet!.id, r.subnet!.node);
        }}
      >
        <span className={`ipam-caret${r.children.length === 0 ? " is-leaf" : isOpen ? " is-open" : ""}`} aria-hidden="true" />
        <span className="ipam-cidr">
          <span className={PILL[r.kind]}>{text}</span>
        </span>
        <span className="ipam-ip-kind">
          <span className={PILL[r.kind]}>{KIND_TEXT[r.kind]}</span>
        </span>
        <span className="ipam-name">{rowName(r)}</span>
        <span className="ipam-ip-acct">{r.range?.accountName ?? ""}</span>
        <span className="ipam-ip-region">{r.range && <RegionTag region={r.range.region} colors={regions} />}</span>
        <span className="ipam-ip-size">{sizeText(cidrSize(r.cidr.len))}</span>
        <span className="ipam-use">{r.kind === "vpc" && <PctBar value={r.use} title="Share in subnets" />}</span>
        <span className="ipam-free">
          {nodeId && (
            <button
              type="button"
              className="ipam-link"
              onClick={(e) => {
                e.stopPropagation();
                onShowInTree(nodeId);
              }}
              title="Show in the tree"
            >
              tree ↗
            </button>
          )}
          {(r.kind === "free" || r.kind === "reserved") && <CopyButton text={text} />}
        </span>
      </div>,
    );
    if (isOpen) r.children.forEach((k) => render(k, depth + 1));
  };
  rows.forEach((r) => render(r, 0));

  return (
    <div className="ipam-ip">
      <section className="ipam-list" aria-label="Ranges by address">
        <header className="ipam-head">
          <div className="ipam-head-title">
            <h2>Ranges by address</h2>
            <select className="ipam-select" value={pool?.id ?? ""} onChange={(e) => (setPoolId(e.target.value), setPinned(null), setOpen(new Set()))} aria-label="Pool">
              {pools.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.cidr ? ` (${cidrText(p.cidr)})` : ""}
                </option>
              ))}
            </select>
          </div>
          <div className="ipam-head-actions">
            <div className="ipam-kinds" role="group" aria-label="Filter by kind">
              <span className="ipam-dim">Kind</span>
              {IP_ROW_KINDS.map((k) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={kinds.has(k)}
                  className={`ipam-kind-filter ${PILL[k]}${kinds.has(k) ? "" : " is-off"}`}
                  onClick={() => toggleKind(k)}
                  title={kinds.has(k) ? `Hide ${KIND_TEXT[k]} rows` : `Show ${KIND_TEXT[k]} rows`}
                >
                  {KIND_TEXT[k]} <span className="ipam-kind-count">{kindCounts[k]}</span>
                </button>
              ))}
              {!allKinds && (
                <button type="button" className="ipam-chip" onClick={() => setKinds(new Set(IP_ROW_KINDS))}>
                  All kinds
                </button>
              )}
            </div>
            <button type="button" className="ipam-chip" onClick={() => setOpen(new Set(rows.filter((r) => r.children.length > 0).map((r) => r.key)))}>
              Open all
            </button>
            <button type="button" className="ipam-chip" onClick={() => setOpen(new Set())}>
              Close all
            </button>
          </div>
        </header>
        <div className="ipam-ip-cols" aria-hidden="true">
          <span />
          <span>Range</span>
          <span>Kind</span>
          <span>Name</span>
          <span>Account</span>
          <span>Region</span>
          <span>Size</span>
          <span>Used</span>
          <span />
        </div>
        <div className="ipam-rows" onMouseLeave={() => setHover(null)}>
          {out.length > 0 ? out : <div className="x-empty">
              {search ? "Nothing in this pool matches the search." : !allKinds ? "No range of the kinds picked." : "This pool holds no range."}
            </div>}
        </div>
      </section>
      <aside className="ipam-list ipam-ip-detail" aria-label="Range detail">
        <header className="ipam-head">
          <div className="ipam-head-title">
            <h2>Detail</h2>
            <span className="ipam-dim">{hover ? "hover" : pinned ? "pinned" : ""}</span>
          </div>
        </header>
        {shown ? <RowDetail row={shown} /> : <p className="ipam-note">Hover a range to see it; click to keep it here.</p>}
      </aside>
    </div>
  );
}

function RowDetail({ row }: { row: IpRow }) {
  const text = cidrText(row.cidr);
  const lines: [string, ReactNode][] = [
    ["Range", <span className="ipam-cidr">{text}</span>],
    ["Kind", KIND_TEXT[row.kind]],
    ["Addresses", sizeText(cidrSize(row.cidr.len))],
  ];
  const r = row.range;
  if (row.kind === "subnet" && row.subnet) {
    const s = row.subnet;
    lines.push(["Subnet", s.name], ["Subnet id", str(s.node.properties["subnetId"]) || s.id], ["Type", s.public ? "public" : "private"]);
    if (s.az) lines.push(["Zone", s.az]);
  }
  if (r) {
    lines.push(["VPC", r.name], ["VPC id", r.providerId], ["Block", r.primary ? "primary" : "secondary"], ["Account", r.accountName], ["Account id", r.accountId]);
    if (r.region) lines.push(["Region", r.region]);
    if (row.kind === "vpc") {
      const largest = largestFree(r.free);
      lines.push(["Subnets", String(r.subnets.length)], ["Used", pct(row.use)], ["Largest free", largest ? cidrText(largest) : "none"]);
    }
  }
  if (row.kind === "reserved" && row.reservation) {
    const d = row.reservation.def;
    lines.push(["For", d.purpose]);
    if (d.note) lines.push(["Note", d.note]);
    if (d.accountId && !r) lines.push(["Account id", d.accountId]);
    if (d.vpcId && !r) lines.push(["VPC", d.vpcId]);
    if (d.createdAt) lines.push(["Reserved", new Date(d.createdAt).toLocaleString()]);
  }
  if (row.kind === "free") lines.push(["Where", r ? `free in ${r.name}` : "free in the pool"]);
  return (
    <dl className="ipam-detail">
      {lines.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
      {(row.kind === "free" || row.kind === "reserved") && (
        <div className="ipam-detail-actions">
          <CopyButton text={text} />
        </div>
      )}
    </dl>
  );
}
