import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { cidrSize, cidrText, contains, findFree, overlaps, sizeText, type Cidr } from "../../ipam/cidr";
import type { GraphNode } from "../../types";
import { accountColor, CopyButton, heat, matches, pct, PctBar, RegionTag, regionColors } from "./common";
import OverlapModal from "./OverlapModal";
import {
  cellUse,
  CONFLICT_LIMIT,
  gridCells,
  largestFree,
  rangesToOpen,
  reservationHit,
  rowsInScope,
  scopeFree,
  searchShowsBlock,
  searchShowsChild,
  type IpamConflict,
  type IpamSearch,
  type IpamModel,
  type IpamPool,
  type IpamVpcRange,
  type GridCell,
} from "../../providers/aws/ipamModel";

interface Props {
  model: IpamModel;
  // Accounts the search and the account filter leave; null keeps all.
  visibleAccounts: ReadonlySet<string> | null;
  tokens: string[];
  search: IpamSearch | null;
  defaultPools: boolean;
  selectedId: string | null;
  onSelect: (id: string | null, node: GraphNode | null) => void;
  onShowInTree: (nodeId: string) => void;
  onEditPools: () => void;
}

function poolNode(p: IpamPool): GraphNode {
  return {
    id: `ipam-pool|${p.id}`,
    label: "IpPool",
    properties: {
      name: p.name,
      cidr: p.cidr ? cidrText(p.cidr) : "",
      addresses: p.size,
      used: p.usedSize,
      usedShare: pct(p.size ? p.usedSize / p.size : 0),
      accounts: p.accounts.length,
      vpcRanges: p.ranges.length,
      largestFree: p.cidr ? (largestFree(p.free) ? cidrText(largestFree(p.free)!) : "none") : "",
      conflicts: p.conflicts.length,
      ...(p.description ? { description: p.description } : {}),
    },
  };
}

export default function AccountMode({ model, visibleAccounts, tokens, search, defaultPools, selectedId, onSelect, onShowInTree, onEditPools }: Props) {
  const [open, setOpen] = useState<Set<string>>(() => new Set(model.pools.slice(0, 1).map((p) => p.id)));
  const [scope, setScope] = useState<Cidr[]>(() => (model.pools[0]?.cidr ? [model.pools[0].cidr] : []));
  const [findLen, setFindLen] = useState(24);
  // The hovered cell and its screen box. The card is fixed to the screen
  // and kept inside the map panel, so the panel's edge never cuts it.
  const [tip, setTip] = useState<{ cell: GridCell; rect: DOMRect; bounds: DOMRect } | null>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = tipRef.current;
    if (!el || !tip) return;
    const GAP = 8;
    const { rect: r, bounds: b } = tip;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const lo = b.left + GAP;
    const hi = b.right - w - GAP;
    const left = hi < lo ? Math.max(GAP, Math.min(window.innerWidth - w - GAP, r.left + r.width / 2 - w / 2)) : Math.max(lo, Math.min(hi, r.left + r.width / 2 - w / 2));
    // Above the cell, or below it when the panel has no room above.
    let top = r.top - h - GAP;
    if (top < b.top + GAP) top = r.bottom + GAP;
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
    el.style.visibility = "visible";
  }, [tip]);
  // The overlap list open in its modal: every pool's, one pool's or one range's.
  const [overlaps_, setOverlaps] = useState<{ title: string; scope: string; list: readonly IpamConflict[] } | null>(null);
  const regions = useMemo(() => regionColors(model.ranges.map((r) => r.region)), [model]);
  // The block last picked on the map narrows the list to the rows in it.
  const [mapFilter, setMapFilter] = useState<Cidr | null>(null);
  const inScope = useMemo(() => (mapFilter ? rowsInScope(model, mapFilter) : null), [model, mapFilter]);
  // Alt turns a cell click into zoom out; the cursor says so.
  const [altDown, setAltDown] = useState(false);
  useEffect(() => {
    const key = (e: KeyboardEvent) => setAltDown(e.altKey);
    const blur = () => setAltDown(false);
    window.addEventListener("keydown", key);
    window.addEventListener("keyup", key);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("keyup", key);
      window.removeEventListener("blur", blur);
    };
  }, []);

  // A map pick opens the way to its rows: pools, their accounts (up to 12)
  // and the range that holds the block.
  useEffect(() => {
    if (!inScope || !mapFilter) return;
    setOpen((prev) => {
      const next = new Set(prev);
      inScope.pools.forEach((id) => next.add(id));
      if (inScope.accounts.size <= 12) inScope.accounts.forEach((id) => next.add(id));
      for (const r of model.ranges) if (inScope.ranges.has(r.id) && contains(r.cidr, mapFilter)) next.add(r.id);
      return next;
    });
  }, [inScope, mapFilter, model]);

  // A search opens every pool and account that holds a match, and the VPC
  // ranges whose subnets match, so those subnets are on screen.
  useEffect(() => {
    if (!visibleAccounts) return;
    const next = new Set<string>();
    for (const p of model.pools) {
      const accts = p.accounts.filter((a) => visibleAccounts.has(a.accountId) && (!search || a.ranges.some((r) => search.kept.has(r.vpcId))));
      if (accts.length === 0) continue;
      next.add(p.id);
      if (accts.length <= 12) accts.forEach((a) => next.add(`${p.id}|${a.accountId}`));
    }
    if (search) {
      rangesToOpen(model, search).forEach((id) => next.add(id));
      // A pool whose own free space or reservations the search names.
      for (const p of model.pools) {
        if (p.free.some((f) => searchShowsBlock(search, f)) || p.reserved.some((x) => reservationHit(search, x))) next.add(p.id);
      }
    }
    setOpen(next);
  }, [visibleAccounts, search, model]);

  const toggle = (id: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const current = scope[scope.length - 1] ?? null;
  // Every scope change made on the map also filters the list.
  const mapTo = (path: Cidr[]) => {
    setScope(path);
    setMapFilter(path[path.length - 1] ?? null);
    setTip(null);
  };
  const zoomOut = () => scope.length > 1 && mapTo(scope.slice(0, -1));
  const cells = useMemo(() => (current ? gridCells(current, model) : []), [current, model]);
  const free = useMemo(() => (current ? scopeFree(current, model) : null), [current, model]);
  const found = useMemo(() => (free && current && findLen > current.len ? findFree(free.free, findLen, 12) : []), [free, findLen, current]);
  const freeSize = free ? free.free.reduce((n, f) => n + cidrSize(f.len), 0) : 0;

  // The map's path from the pool down to a block.
  const scopeTo = (c: Cidr) => {
    const path: Cidr[] = [];
    const pool = model.pools.find((p) => p.cidr && contains(p.cidr, c));
    if (pool?.cidr) path.push(pool.cidr);
    const range = model.ranges.find((r) => contains(r.cidr, c));
    if (range && (!pool?.cidr || cidrText(range.cidr) !== cidrText(pool.cidr))) path.push(range.cidr);
    if (!path.some((p) => cidrText(p) === cidrText(c))) path.push(c);
    setScope(path);
  };

  useEffect(() => {
    if (findLen <= (current?.len ?? 0)) setFindLen(Math.min(32, (current?.len ?? 0) + 4));
  }, [current, findLen]);

  const rows: ReactNode[] = [];
  const total = { ranges: 0, accounts: new Set<string>() };
  for (const p of model.pools) {
    const accounts = p.accounts.filter(
      (a) => (!visibleAccounts || visibleAccounts.has(a.accountId)) && (!search || a.ranges.some((r) => search.kept.has(r.vpcId))),
    );
    // While searching, the pool's own free blocks and reservations (outside
    // every VPC) that the search names.
    const extras = search
      ? [
          ...p.free.filter((f) => searchShowsBlock(search, f)).map((f) => ({ kind: "free" as const, cidr: f, note: "" })),
          ...p.reserved
            .filter((x) => !p.ranges.some((r) => contains(r.cidr, x.cidr)) && reservationHit(search, x))
            .map((x) => ({ kind: "reserved" as const, cidr: x.cidr, note: x.def.note || x.def.purpose })),
        ].sort((x, y) => x.cidr.base - y.cidr.base)
      : [];
    if (visibleAccounts && accounts.length === 0 && extras.length === 0) continue;
    if (inScope && !inScope.pools.has(p.id)) continue;
    const pOpen = open.has(p.id);
    const largest = largestFree(p.free);
    const node = poolNode(p);
    rows.push(
      <div
        key={p.id}
        className={`ipam-row ipam-pool${selectedId === node.id ? " is-selected" : ""}`}
        onClick={() => {
          toggle(p.id);
          onSelect(node.id, node);
          if (p.cidr) setScope([p.cidr]);
        }}
      >
        <span className={`ipam-caret${pOpen ? " is-open" : ""}`} aria-hidden="true" />
        <span className="ipam-name">
          {p.name}
          {p.conflicts.length > 0 && (
            <button
              type="button"
              className="ipam-flag is-button"
              title="Show this pool's overlapping ranges"
              onClick={(e) => {
                e.stopPropagation();
                setOverlaps({ title: "Overlapping ranges", scope: p.cidr && !p.name.includes(cidrText(p.cidr)) ? `${p.name} (${cidrText(p.cidr)})` : p.name, list: p.conflicts });
              }}
            >
              {p.conflicts.length} overlap{p.conflicts.length > 1 ? "s" : ""}
            </button>
          )}
        </span>
        <span className="ipam-cidr">{p.cidr ? cidrText(p.cidr) : "various"}</span>
        <span className="ipam-use">{p.cidr ? <PctBar value={p.usedSize / p.size} /> : <span>{sizeText(p.usedSize)} addr</span>}</span>
        <span className="ipam-free">{largest ? `largest free ${cidrText(largest)}` : p.cidr ? "full" : ""}</span>
      </div>,
    );
    if (!pOpen) continue;
    for (const x of extras) {
      const text = cidrText(x.cidr);
      rows.push(
        <div
          key={`${p.id}|x|${x.kind}|${text}`}
          className={`ipam-row ${x.kind === "free" ? "ipam-gap" : "ipam-reserved"} is-pool-level`}
          onClick={() => scopeTo(x.cidr)}
        >
          <span className="ipam-caret is-leaf" aria-hidden="true" />
          <span className="ipam-name">{x.kind === "reserved" && <span className="ipam-dim">{x.note}</span>}</span>
          <span className="ipam-cidr">
            <span className={x.kind === "free" ? "ipam-free-pill" : "ipam-reserved-pill"}>{text}</span>
          </span>
          <span className="ipam-use">
            <span className="ipam-dim">
              {x.kind === "reserved" ? "reserved · " : ""}
              {sizeText(cidrSize(x.cidr.len))} addr
            </span>
          </span>
          <span className="ipam-free">
            <CopyButton text={text} />
          </span>
        </div>,
      );
    }
    for (const a of accounts) {
      if (inScope && !inScope.accounts.has(`${p.id}|${a.accountId}`)) continue;
      total.accounts.add(a.accountId);
      const key = `${p.id}|${a.accountId}`;
      const aOpen = open.has(key);
      const color = accountColor(a.accountId);
      rows.push(
        <div key={key} className={`ipam-row ipam-account${matches(a.name, tokens) ? " is-hit" : ""}`} onClick={() => toggle(key)}>
          <span className={`ipam-caret${aOpen ? " is-open" : ""}`} aria-hidden="true" />
          <span className="ipam-name">
            <span className="ipam-swatch" style={{ background: `var(--tag-${color}-line)` }} />
            {a.name}
            <span className="ipam-dim">{a.ranges.length} range{a.ranges.length > 1 ? "s" : ""}</span>
          </span>
          <span className="ipam-cidr">{sizeText(a.size)} addr</span>
          <span className="ipam-use">{p.cidr ? <PctBar value={a.size / p.size} title="Share of the pool" /> : null}</span>
          <span className="ipam-free" />
        </div>,
      );
      if (!aOpen) continue;
      for (const r of a.ranges) {
        if (inScope && !inScope.ranges.has(r.id)) continue;
        if (search && !search.kept.has(r.vpcId)) continue;
        total.ranges++;
        rows.push(...rangeRows(r));
      }
    }
  }

  function rangeRows(r: IpamVpcRange): ReactNode[] {
    const out: ReactNode[] = [];
    const rOpen = open.has(r.id);
    const size = cidrSize(r.cidr.len);
    const largest = largestFree(r.free);
    const conflict = model.conflicts.some((c) => c.a.id === r.id || c.b.id === r.id);
    out.push(
      <div
        key={r.id}
        className={`ipam-row ipam-range${selectedId === r.vpcId ? " is-selected" : ""}${search?.hits.has(r.vpcId) || matches(`${r.name} ${cidrText(r.cidr)}`, tokens) ? " is-hit" : ""}`}
        onClick={() => {
          toggle(r.id);
          onSelect(r.vpcId, r.node);
          scopeTo(r.cidr);
        }}
      >
        <span className={`ipam-caret${rOpen ? " is-open" : ""}`} aria-hidden="true" />
        <span className="ipam-name">
          {r.name}
          <RegionTag region={r.region} colors={regions} />
          {conflict && (
            <button
              type="button"
              className="ipam-flag is-button"
              title="Show this range's overlaps"
              onClick={(e) => {
                e.stopPropagation();
                setOverlaps({
                  title: "Overlapping ranges",
                  scope: `${r.name} (${cidrText(r.cidr)})`,
                  list: model.conflicts.filter((c) => c.a.id === r.id || c.b.id === r.id),
                });
              }}
            >
              overlap
            </button>
          )}
        </span>
        <span className="ipam-cidr">{cidrText(r.cidr)}</span>
        <span className="ipam-use">
          <PctBar value={r.usedSize / size} title="Share in subnets" />
        </span>
        <span className="ipam-free">
          <span className="ipam-ellipsis">{largest ? `largest free ${cidrText(largest)}` : "full"}</span>
          <button
            type="button"
            className="ipam-link"
            onClick={(e) => {
              e.stopPropagation();
              onShowInTree(r.vpcId);
            }}
            title="Show this VPC in the tree"
          >
            tree ↗
          </button>
        </span>
      </div>,
    );
    if (!rOpen) return out;
    // Subnets and the gaps between them, in address order.
    const items = [
      ...r.subnets.map((s) => ({ kind: "subnet" as const, cidr: s.cidr, s, note: "", res: undefined })),
      ...r.free.map((f) => ({ kind: "free" as const, cidr: f, s: null, note: "", res: undefined })),
      ...model.reservations
        .filter((x) => contains(r.cidr, x.cidr))
        .map((x) => ({ kind: "reserved" as const, cidr: x.cidr, s: null, note: x.def.note || x.def.purpose, res: x })),
    ]
      .filter((it) => !mapFilter || overlaps(it.cidr, mapFilter))
      .filter((it) => !search || searchShowsChild(search, { kind: it.kind, id: it.s?.id, cidr: it.cidr, reservation: it.res }, r.vpcId))
      .sort((x, y) => x.cidr.base - y.cidr.base);
    for (const it of items) {
      const text = cidrText(it.cidr);
      if (it.kind === "subnet" && it.s) {
        const s = it.s;
        out.push(
          <div
            key={`${r.id}|s|${s.id}|${text}`}
            className={`ipam-row ipam-subnet${selectedId === s.id ? " is-selected" : ""}${search?.hits.has(s.id) || matches(`${s.name} ${text}`, tokens) ? " is-hit" : ""}`}
            onClick={() => {
              onSelect(s.id, s.node);
              scopeTo(s.cidr);
            }}
          >
            <span className="ipam-caret is-leaf" aria-hidden="true" />
            <span className="ipam-name">{s.name}</span>
            <span className="ipam-cidr">{text}</span>
            <span className="ipam-use">
              <span className="ipam-dim">{sizeText(cidrSize(it.cidr.len))} addr</span>
            </span>
            <span className="ipam-free">
              <button
                type="button"
                className="ipam-link"
                onClick={(e) => {
                  e.stopPropagation();
                  onShowInTree(s.id);
                }}
                title="Show this subnet in the tree"
              >
                tree ↗
              </button>
            </span>
          </div>,
        );
      } else if (it.kind === "reserved") {
        out.push(
          <div key={`${r.id}|r|${text}`} className="ipam-row ipam-reserved" onClick={() => scopeTo(it.cidr)}>
            <span className="ipam-caret is-leaf" aria-hidden="true" />
            <span className="ipam-name">
              <span className="ipam-dim">{it.note}</span>
            </span>
            <span className="ipam-cidr">
              <span className="ipam-reserved-pill">{text}</span>
            </span>
            <span className="ipam-use">
              <span className="ipam-dim">reserved · {sizeText(cidrSize(it.cidr.len))} addr</span>
            </span>
            <span className="ipam-free" />
          </div>,
        );
      } else {
        out.push(
          <div key={`${r.id}|f|${text}`} className="ipam-row ipam-gap" onClick={() => scopeTo(it.cidr)} aria-label={`Free ${text}`}>
            <span className="ipam-caret is-leaf" aria-hidden="true" />
            <span className="ipam-name" aria-hidden="true" />
            <span className="ipam-cidr">
              <span className="ipam-free-pill">{text}</span>
            </span>
            <span className="ipam-use">
              <span className="ipam-dim">{sizeText(cidrSize(it.cidr.len))} addr</span>
            </span>
            <span className="ipam-free">
              <CopyButton text={text} />
            </span>
          </div>,
        );
      }
    }
    return out;
  }

  const cols = Math.min(16, cells.length);
  const conflicts = visibleAccounts
    ? model.conflicts.filter((c) => visibleAccounts.has(c.a.accountId) || visibleAccounts.has(c.b.accountId))
    : model.conflicts;

  return (
    <div className="ipam">
      <section className="ipam-list" aria-label="Address pools">
        <header className="ipam-head">
          <div className="ipam-head-title">
            <h2>Address pools</h2>
            <span className="ipam-dim">
              {defaultPools ? "RFC 1918 defaults" : `${model.pools.filter((p) => p.cidr).length} configured`}
            </span>
          </div>
          <div className="ipam-head-actions">
            {mapFilter && (
              <button type="button" className="ipam-chip is-filter" onClick={() => setMapFilter(null)} title="Show every row again">
                In {cidrText(mapFilter)} <span aria-hidden="true">×</span>
              </button>
            )}
            {conflicts.length > 0 && (
              <button
                type="button"
                className="ipam-chip is-warn"
                onClick={() => setOverlaps({ title: "Overlapping ranges", scope: visibleAccounts ? "the accounts shown" : "every pool", list: conflicts })}
              >
                {conflicts.length >= CONFLICT_LIMIT ? `${CONFLICT_LIMIT}+` : conflicts.length} overlapping range{conflicts.length > 1 ? "s" : ""}
              </button>
            )}
            <button type="button" className="ipam-chip" onClick={onEditPools}>
              Edit pools
            </button>
          </div>
        </header>
        {overlaps_ && (
          <OverlapModal
            title={overlaps_.title}
            scope={overlaps_.scope}
            conflicts={overlaps_.list}
            regions={regions}
            onClose={() => setOverlaps(null)}
            onPick={(c) => {
              onSelect(c.a.vpcId, c.a.node);
              scopeTo(c.overlap[0]);
              setOverlaps(null);
            }}
          />
        )}
        <div className="ipam-cols" aria-hidden="true">
          <span />
          <span>Name</span>
          <span>Range</span>
          <span>Used</span>
          <span>Free</span>
        </div>
        <div className="ipam-rows">
          {rows.length > 0 ? rows : <div className="x-empty">{mapFilter ? `Nothing in ${cidrText(mapFilter)}.` : "No address range matches."}</div>}
        </div>
      </section>

      <section className="ipam-map" aria-label="Address map">
        {current ? (
          <>
            <header className="ipam-head">
              <div className="ipam-zoom" role="group" aria-label="Map zoom">
                <button type="button" className="ipam-zoom-btn" onClick={zoomOut} disabled={scope.length < 2} title="Zoom out one level (right-click or Alt+click a cell)">
                  <svg viewBox="0 0 20 20" aria-hidden="true">
                    <circle cx="8.5" cy="8.5" r="5.25" fill="none" stroke="currentColor" strokeWidth="1.6" />
                    <path d="M6 8.5h5M12.5 12.5 17 17" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                  </svg>
                </button>
                <button type="button" className="ipam-zoom-btn" onClick={() => mapTo(scope.slice(0, 1))} disabled={scope.length < 2} title="Back to the whole range">
                  <svg viewBox="0 0 20 20" aria-hidden="true">
                    <path d="M3.5 7.5V3.5h4M16.5 7.5V3.5h-4M3.5 12.5v4h4M16.5 12.5v4h-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
                <nav className="ipam-crumbs" aria-label="Map scope">
                  {scope.map((c, i) => (
                    <button key={i} type="button" className={i === scope.length - 1 ? "is-on" : undefined} onClick={() => mapTo(scope.slice(0, i + 1))}>
                      {cidrText(c)}
                    </button>
                  ))}
                </nav>
              </div>
              <span className="ipam-dim">
                {sizeText(cidrSize(current.len))} addresses · {free?.inVpc ? `in ${free.inVpc.name}` : "pool level"} ·{" "}
                {pct(1 - freeSize / cidrSize(current.len))} used
              </span>
            </header>
            <div className="ipam-grid-box">
              <div
                className={`ipam-grid${altDown ? " is-zoom-out" : ""}`}
                style={{ gridTemplateColumns: `repeat(${cols}, 1fr)`, gridTemplateRows: `repeat(${Math.max(1, Math.ceil(cells.length / cols))}, 1fr)` }}
                onMouseLeave={() => setTip(null)}
                onKeyDown={(e) => {
                  if (e.key === "Backspace" || e.key === "-") {
                    e.preventDefault();
                    zoomOut();
                  }
                }}
              >
                {cells.map((c, i) => {
                  const use = cellUse(c, !!free?.inVpc);
                  return (
                    <button
                      type="button"
                      key={i}
                      className={`ipam-cell${use === 0 ? " is-empty" : ""}${c.conflict ? " is-conflict" : ""}${c.reserved > 0 ? " is-reserved" : ""}`}
                      style={{ background: heat(use) }}
                      onMouseEnter={(e) => {
                        const panel = e.currentTarget.closest(".ipam-map") ?? e.currentTarget.parentElement!;
                        setTip({ cell: c, rect: e.currentTarget.getBoundingClientRect(), bounds: panel.getBoundingClientRect() });
                      }}
                      onClick={(e) => {
                        if (e.altKey) zoomOut();
                        else if (c.cidr.len < 32) mapTo([...scope, c.cidr]);
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        zoomOut();
                      }}
                      aria-label={`${cidrText(c.cidr)}, ${pct(use)} used`}
                    />
                  );
                })}
              </div>
            </div>
            {tip && (
              <div className="ipam-tip" ref={tipRef}>
                <strong>{cidrText(tip.cell.cidr)}</strong>
                <span>
                  {tip.cell.vpc === 0 ? "unused" : `${pct(tip.cell.vpc)} in VPCs · ${pct(tip.cell.subnet)} in subnets`}
                </span>
                {tip.cell.names.map((n) => (
                  <span key={n} className="ipam-dim">
                    {n}
                  </span>
                ))}
                {tip.cell.reserved > 0 && <span>{pct(tip.cell.reserved)} reserved</span>}
                {tip.cell.conflict && <span className="ipam-flag">overlapping VPCs</span>}
              </div>
            )}
            <div className="ipam-legend">
              <span className="ipam-scale">
                <span className="ipam-dim">unused</span>
                <i className="ipam-scale-bar" aria-hidden="true" />
                <span className="ipam-dim">all {free?.inVpc ? "in subnets" : "in VPCs"}</span>
              </span>
              <span>
                <i className="ipam-key is-reserved" /> reserved
              </span>
              <span>
                <i className="ipam-key is-conflict" /> overlap
              </span>
              <span className="ipam-dim">Click to zoom in, right-click or Alt+click to zoom out.</span>
            </div>
            <div className="ipam-find">
              <label>
                Find a free
                <select value={findLen} onChange={(e) => setFindLen(Number(e.target.value))}>
                  {Array.from({ length: 32 - current.len }, (_, i) => current.len + 1 + i).map((l) => (
                    <option key={l} value={l}>
                      /{l} ({sizeText(cidrSize(l))})
                    </option>
                  ))}
                </select>
                {free?.inVpc ? "subnet in this VPC range" : "block in this range"}
              </label>
              <div className="ipam-found">
                {found.length === 0 ? (
                  <span className="ipam-dim">No free block of that size here.</span>
                ) : (
                  found.map((f) => (
                    <span key={cidrText(f)} className="ipam-pick">
                      <button type="button" className="ipam-cidr" onClick={() => mapTo([...scope, f])} title="Show on the map">
                        {cidrText(f)}
                      </button>
                      <CopyButton text={cidrText(f)} />
                    </span>
                  ))
                )}
              </div>
            </div>
          </>
        ) : (
          <div className="x-empty">Pick a pool or a range to see its address map.</div>
        )}
      </section>
    </div>
  );
}
