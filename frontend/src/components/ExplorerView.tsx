import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";

import type { Graph, GraphNode } from "../types";
import type { Selection } from "./TopologyGraph";
import ExplorerTree, { type ExplorerTreeHandle } from "./ExplorerTree";
import AccountWheel from "./AccountWheel";
import ExplorerSearch from "./ExplorerSearch";
import IpamView from "./IpamView";
import { ReturnGlyph } from "./glyphs";
import { buildExplorerTree, expandToDepth, filterExplorer, keptIds, queryBlocks, queryTexts, type ExplorerNode } from "../providers/aws/explorerModel";
import { buildIpam, DEFAULT_POOLS, rangesWithReservationHits, type IpamSearch, type PoolDef, type ReservationDef } from "../providers/aws/ipamModel";

export interface ExplorerViewHandle {
  collapseAll: () => void;
  fit: () => void;
}

interface Props {
  // Which space of the explorer is on screen: the account tree or IPAM.
  space: "tree" | "ipam";
  // IPAM's "Show in tree": the app switches to the account tree.
  onShowInTree: () => void;
  // The tree's "Back to IPAM" tile, offered after a Show in tree.
  onBackToIpam: () => void;
  graph: Graph;
  query: string;
  onQueryChange: (query: string) => void;
  allowedAccounts: ReadonlySet<string> | null;
  // Configured root pools; empty or null uses the RFC 1918 defaults.
  pools: PoolDef[] | null;
  reservations: ReservationDef[];
  onSaveReservation: (r: ReservationDef) => Promise<void>;
  onDeleteReservation: (id: string) => Promise<void>;
  onSelect: (sel: Selection) => void;
  onEditPools: () => void;
  onClearQuery: () => void;
}

// The tree shows one account (the wheel's centre), so its levels start at
// that account's regions.
const LEVELS = [
  { depth: 1, name: "Regions" },
  { depth: 2, name: "VPCs" },
  { depth: 3, name: "Subnets" },
];

const ExplorerView = forwardRef<ExplorerViewHandle, Props>(
  ({ space, onShowInTree, onBackToIpam, graph, query, onQueryChange, allowedAccounts, pools, reservations, onSaveReservation, onDeleteReservation, onSelect, onEditPools, onClearQuery }, ref) => {
    const roots = useMemo(() => buildExplorerTree(graph), [graph]);
    const filter = useMemo(() => filterExplorer(roots, query, allowedAccounts), [roots, query, allowedAccounts]);
    const defs = pools && pools.length > 0 ? pools : DEFAULT_POOLS;
    const ipam = useMemo(() => buildIpam(roots, defs, reservations), [roots, defs, reservations]);

    const tab = space;
    const [expanded, setExpanded] = useState<Set<string>>(new Set());
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [level, setLevel] = useState<number | null>(1);
    const treeRef = useRef<ExplorerTreeHandle>(null);
    const wheelRef = useRef<HTMLDivElement>(null);
    const beforeSearch = useRef<Set<string> | null>(null);
    const [pendingFocus, setPendingFocus] = useState<string | null>(null);
    // Set by IPAM's Show in tree; IPAM's own selection is kept to restore.
    const [returnToIpam, setReturnToIpam] = useState(false);
    const ipamSelection = useRef<{ id: string | null; node: GraphNode | null }>({ id: null, node: null });
    useEffect(() => {
      if (space === "ipam") setReturnToIpam(false);
    }, [space]);

    // The wheel's centre. An account the search or filter drops falls back
    // to the first one left.
    const [centerId, setCenterId] = useState<string | null>(null);
    const accounts = filter.roots;
    const centerIndex = Math.max(0, centerId ? accounts.findIndex((a) => a.id === centerId) : 0);
    const centered: ExplorerNode | undefined = accounts[centerIndex];
    const treeRoots = useMemo(() => centered?.children ?? [], [centered]);

    // A search opens the way to every hit; clearing it brings back what was open.
    const searching = filter.tokens.length > 0;
    useEffect(() => {
      if (searching) {
        if (!beforeSearch.current) beforeSearch.current = expanded;
        setExpanded(new Set(filter.expand));
        setLevel(null);
      } else if (beforeSearch.current) {
        setExpanded(beforeSearch.current);
        beforeSearch.current = null;
      }
      // Only when the search result changes.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [filter]);

    const parentOf = useMemo(() => {
      const m = new Map<string, ExplorerNode>();
      const walk = (n: ExplorerNode) => n.children.forEach((c) => (m.set(c.id, n), walk(c)));
      roots.forEach(walk);
      return m;
    }, [roots]);
    const nodeById = useMemo(() => {
      const m = new Map<string, ExplorerNode>();
      const walk = (n: ExplorerNode) => (m.set(n.id, n), n.children.forEach(walk));
      roots.forEach(walk);
      return m;
    }, [roots]);

    const select = useCallback(
      (node: ExplorerNode | null) => {
        setSelectedId(node?.id ?? null);
        onSelect(node ? { kind: "node", data: node.node, ...(node.kind === "tgw" && { name: node.title }) } : null);
      },
      [onSelect],
    );

    const selectIpam = useCallback(
      (id: string | null, node: GraphNode | null) => {
        ipamSelection.current = { id, node };
        setSelectedId(id);
        onSelect(node ? { kind: "node", data: node } : null);
      },
      [onSelect],
    );

    // Turning the wheel shows that account and selects it.
    const turnTo = useCallback(
      (i: number) => {
        const n = accounts[i];
        if (!n) return;
        setCenterId(n.id);
        select(n);
      },
      [accounts, select],
    );

    const showLevel = (depth: number) => {
      setLevel(depth);
      setExpanded(expandToDepth(filter.roots, depth));
      requestAnimationFrame(() => requestAnimationFrame(() => treeRef.current?.fit()));
    };

    useImperativeHandle(
      ref,
      () => ({
        collapseAll: () => {
          setLevel(1);
          setExpanded(new Set());
          select(null);
        },
        fit: () => treeRef.current?.fit(),
      }),
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [filter, select],
    );

    const showInTree = useCallback(
      (id: string) => {
        const next = new Set(expanded);
        let top = id;
        let p = parentOf.get(id);
        while (p) {
          next.add(p.id);
          top = p.id;
          p = parentOf.get(p.id);
        }
        setExpanded(next);
        setCenterId(top);
        setReturnToIpam(true);
        onShowInTree();
        const node = nodeById.get(id);
        if (node) select(node);
        setPendingFocus(id);
      },
      [expanded, parentOf, nodeById, select, onShowInTree],
    );

    const backToIpam = () => {
      const { id, node } = ipamSelection.current;
      setSelectedId(id);
      onSelect(node ? { kind: "node", data: node } : null);
      onBackToIpam();
    };

    useEffect(() => {
      if (!pendingFocus || tab !== "tree") return;
      const id = requestAnimationFrame(() => {
        treeRef.current?.focusNode(pendingFocus);
        setPendingFocus(null);
      });
      return () => cancelAnimationFrame(id);
    }, [pendingFocus, tab, expanded]);

    // The selected card's path, for the breadcrumb.
    const crumbs = useMemo(() => {
      const out: ExplorerNode[] = [];
      let n = selectedId ? nodeById.get(selectedId) : undefined;
      while (n) {
        out.unshift(n);
        n = parentOf.get(n.id);
      }
      return out;
    }, [selectedId, nodeById, parentOf]);

    const totals = useMemo(
      () => ({
        vpcs: filter.roots.reduce((n, r) => n + r.counts.vpcs, 0),
        subnets: filter.roots.reduce((n, r) => n + r.counts.subnets, 0),
      }),
      [filter],
    );

    // IPAM's view of the search. The tree cannot see reservation notes, so
    // the VPC ranges holding a reservation the search names are kept too.
    const ipamSearch = useMemo<IpamSearch | null>(() => {
      if (!searching) return null;
      const blocks = queryBlocks(query);
      const texts = queryTexts(query);
      const kept = keptIds(filter.roots);
      for (const r of rangesWithReservationHits(ipam, { blocks, texts })) {
        if (!allowedAccounts || allowedAccounts.has(r.accountId)) kept.add(r.vpcId);
      }
      return { hits: filter.hits, kept, blocks, texts };
    }, [searching, filter, query, ipam, allowedAccounts]);

    const visibleAccounts = useMemo(() => {
      if (!searching && !allowedAccounts) return null;
      const out = new Set(filter.roots.map((r) => r.accountId));
      if (ipamSearch) for (const r of ipam.ranges) if (ipamSearch.kept.has(r.vpcId)) out.add(r.accountId);
      return out;
    }, [searching, allowedAccounts, filter, ipamSearch, ipam]);

    const narrowed = filter.accounts.shown !== filter.accounts.total;

    return (
      <div className={`x-view${tab === "tree" ? " x-view-pinned" : ""}`}>
        <div className="x-strip">
          {tab === "tree" && (
            <div className="x-levels" role="group" aria-label="Open to level">
              <span className="x-strip-label">Open to</span>
              {LEVELS.map((l) => (
                <button key={l.depth} type="button" className={level === l.depth ? "is-on" : undefined} onClick={() => showLevel(l.depth)}>
                  {l.name}
                </button>
              ))}
            </div>
          )}
          <ExplorerSearch value={query} onChange={onQueryChange} />
          <div className="x-stats">
            <span className={`x-stat${narrowed ? " is-narrowed" : ""}`}>
              <b>{filter.accounts.shown}</b>
              {narrowed ? ` of ${filter.accounts.total}` : ""} accounts
            </span>
            <span className="x-stat">
              <b>{totals.vpcs}</b> VPCs
            </span>
            <span className="x-stat">
              <b>{totals.subnets}</b> subnets
            </span>
            {searching && (
              <button type="button" className="x-clear" onClick={onClearQuery}>
                Clear search
              </button>
            )}
          </div>
        </div>
        <div className="x-content">
        {tab === "tree" && crumbs.length > 0 && (
          <nav className="x-crumbs" aria-label="Selected path">
            {crumbs.map((c, i) => (
              <button
                key={c.id}
                type="button"
                className={`x-crumb x-crumb-${c.kind}${i === crumbs.length - 1 ? " is-on" : ""}`}
                onClick={() => {
                  select(c);
                  treeRef.current?.focusNode(c.id);
                }}
              >
                {c.title}
              </button>
            ))}
          </nav>
        )}
        {tab === "tree" ? (
          filter.roots.length === 0 ? (
            <div className="x-host">
              <div className="x-empty">
                No account matches "{query.trim()}".
                <span className="ipam-dim">Try a name, an id, an IP such as 10.0.1.5, or a CIDR such as 10.0.0.0/16.</span>
              </div>
            </div>
          ) : (
            <div className="x-split">
              <AccountWheel
                ref={wheelRef}
                accounts={accounts}
                index={centerIndex}
                onIndexChange={turnTo}
                selectedId={selectedId}
                onSelect={select}
                hits={filter.hits}
                tokens={filter.tokens}
                onExitRight={() => treeRef.current?.focus()}
              />
              {treeRoots.length === 0 ? (
                <div className="x-host">
                  <div className="x-empty">This account has no regions to show.</div>
                </div>
              ) : (
                <ExplorerTree
                  ref={treeRef}
                  roots={treeRoots}
                  baseDepth={1}
                  expanded={expanded}
                  onExpandedChange={(next) => {
                    setExpanded(next);
                    setLevel(null);
                  }}
                  selectedId={selectedId}
                  onSelect={select}
                  hits={filter.hits}
                  tokens={filter.tokens}
                  fitKey={`${query}|${allowedAccounts?.size ?? "all"}|${centered?.id ?? ""}`}
                  onExitLeft={() => wheelRef.current?.focus()}
                />
              )}
            </div>
          )
        ) : null}
        {/* IPAM stays mounted under the tree, so Back to IPAM finds it as
            it was: mode, map scope, open rows and scroll. */}
        <div className={`ipam-host${tab === "tree" ? " is-parked" : ""}`} aria-hidden={tab === "tree" || undefined}>
          <IpamView
            model={ipam}
            visibleAccounts={visibleAccounts}
            tokens={filter.tokens}
            search={ipamSearch}
            defaultPools={!pools || pools.length === 0}
            selectedId={selectedId}
            onSelect={selectIpam}
            onShowInTree={showInTree}
            onEditPools={onEditPools}
            onSaveReservation={onSaveReservation}
            onDeleteReservation={onDeleteReservation}
          />
        </div>
        {tab === "tree" && returnToIpam && (
          <div className="canvas-prompts">
            <button type="button" className="fit-prompt" aria-label="Back to IPAM" title="Back to IPAM" onClick={backToIpam}>
              <span className="fit-prompt-icon">
                <ReturnGlyph />
              </span>
            </button>
          </div>
        )}
        </div>
      </div>
    );
  },
);

ExplorerView.displayName = "ExplorerView";
export default ExplorerView;
