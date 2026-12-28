import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { fetchSecurityGroups } from "../api";
import { boardPalette, type RouteColors } from "../providers/aws/boardPalette";
import {
  SECURITY_FILTERS,
  countText,
  groupChain,
  groupName,
  groupsInScope,
  inUse,
  indexSecurityGroups,
  searchSecurityGroups,
  subnetsByVpc,
  usersOf,
  type SecurityFilter,
  type SecurityGroupsAnswer,
  type SecurityScope,
} from "../providers/aws/securityGroups";
import { SECURITY_GROUP_ICON } from "../providers/aws/securityIcons";
import type { Theme } from "../theme";
import type { Graph } from "../types";
import SecurityChain, { Globe, reveal } from "./SecurityChain";
import SecurityGlyph from "./SecurityGlyph";
import { useEscapeLayer } from "./useEscapeLayer";

interface Props {
  // What it was opened from. From a subnet the window stays on that subnet.
  scope: SecurityScope;
  graph: Graph;
  theme: Theme;
  routeColors: RouteColors;
  onClose: () => void;
}

// The group picked in the list, and the one step taken from it.
interface Walk {
  root: string | null;
  step: string | null;
  at: 0 | 1;
}
const START: Walk = { root: null, step: null, at: 0 };

// The groups of one VPC or one subnet, in the ingress map's frame: the list,
// what one group's rules name on either side, and those rules.
export default function SecurityGroupsWindow({ scope, graph, theme, routeColors, onClose }: Props) {
  const palette = useMemo(() => boardPalette(theme, routeColors), [theme, routeColors]);
  const [answer, setAnswer] = useState<SecurityGroupsAnswer | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [subnetId, setSubnetId] = useState<string | null>(scope.subnet?.id ?? null);
  const [filter, setFilter] = useState<SecurityFilter>("all");
  const [query, setQuery] = useState("");
  const [walk, setWalk] = useState<Walk>(START);
  const listRef = useRef<HTMLDivElement>(null);

  // A new graph may carry new rules. What is on show stays until they are here.
  useEffect(() => {
    const abort = new AbortController();
    setFailed(false);
    fetchSecurityGroups(scope.vpcId, abort.signal)
      .then(setAnswer)
      .catch(() => {
        if (!abort.signal.aborted) setFailed(true);
      });
    return () => abort.abort();
  }, [scope.vpcId, graph, attempt]);

  const subnets = useMemo(() => {
    const byVpc = subnetsByVpc(graph);
    return { vpc: byVpc.get(scope.vpcId) ?? [], all: new Map([...byVpc.values()].flat().map((s) => [s.id, s])) };
  }, [graph, scope.vpcId]);
  const index = useMemo(() => answer && indexSecurityGroups(answer, subnets.all), [answer, subnets]);
  const scoped = useMemo(() => (answer ? groupsInScope(answer, subnetId) : []), [answer, subnetId]);
  const counts = useMemo(() => new Map(SECURITY_FILTERS.map((f) => [f.id, scoped.filter(f.pass).length])), [scoped]);
  const search = useMemo(() => index && searchSecurityGroups(index, query), [index, query]);
  const list = useMemo(() => {
    const pass = SECURITY_FILTERS.find((f) => f.id === filter)!.pass;
    return search ? scoped.filter((g) => pass(g) && search.matches(g)) : [];
  }, [scoped, search, filter]);

  // Nothing picked, or the pick is gone from the data: the most used group.
  const root = (walk.root && index?.groups.get(walk.root)) || scoped[0];
  const step = walk.step ? index?.groups.get(walk.step) : undefined;
  const stepped = walk.at === 1 && !!step;
  const group = stepped ? step : root;
  const chain = useMemo(() => (index && group ? groupChain(index, group) : null), [index, group]);

  const back = () => setWalk((w) => ({ ...w, at: 0 }));
  const forward = () => setWalk((w) => ({ ...w, at: 1 }));
  const stepTo = useCallback((id: string) => root && setWalk({ root: root.nodeId, step: id, at: 1 }), [root]);
  // Escape goes back one step, then closes.
  useEscapeLayer(true, () => (stepped ? back() : onClose()), { fromInputs: true });

  const pickSubnet = (id: string | null) => {
    setSubnetId(id);
    setFilter("all");
    if (id && !root?.subnets.some((s) => s.id === id)) setWalk(START);
  };
  useEffect(() => {
    const el = listRef.current;
    if (el) reveal(el, el.querySelector<HTMLElement>(".is-on"), 34);
  }, [root?.nodeId]);

  const subnet = subnetId ? subnets.all.get(subnetId) : undefined;
  const total = answer ? groupsInScope(answer, scope.subnet?.id ?? null).length : 0;
  return createPortal(
    <>
      <div className="detail-scrim" onMouseDown={onClose} aria-hidden="true" />
      <section
        className="imap sg-window"
        role="dialog"
        aria-modal="true"
        aria-label="Security groups"
        style={
          {
            "--sg-line": palette.rowBorder,
            "--sg-in": palette.flowIngress,
            "--sg-out": palette.flowEgress,
            "--sg-public": palette.subnetPublicFill,
            "--sg-private": palette.subnetPrivateFill,
          } as CSSProperties
        }
      >
        <header className="imap-head">
          <span className="imap-glyph" aria-hidden="true">
            <SecurityGlyph icon={SECURITY_GROUP_ICON} palette={palette} />
          </span>
          <h2 className="imap-title">
            Security groups <span className="acl-window-of">{scope.subnet ? `Subnet ${scope.subnet.name}` : scope.vpcName}</span>
          </h2>
          <button type="button" className="imap-close" aria-label="Close" title="Close" onClick={onClose}>
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="M5 5l10 10M15 5 5 15" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
            </svg>
          </button>
        </header>
        {!answer || !index || !search ? (
          <div className="sg-state" role="status">
            {failed ? (
              <>
                <p>The security groups could not be loaded.</p>
                <button type="button" className="sg-retry" onClick={() => setAttempt((n) => n + 1)}>
                  Try again
                </button>
              </>
            ) : (
              <p>Loading security groups</p>
            )}
          </div>
        ) : (
          <>
            <div className="sg-bar">
              <input
                className="sg-search"
                type="search"
                placeholder="Search name or IP"
                aria-label="Search security groups by name or IP"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {!scope.subnet && (
                <label className="sg-subnet">
                  Subnet
                  <select value={subnetId ?? ""} onChange={(e) => pickSubnet(e.target.value || null)}>
                    <option value="">All subnets</option>
                    {subnets.vpc.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <div className="sg-chips" role="radiogroup" aria-label="Filter">
                {SECURITY_FILTERS.filter((f) => !subnetId || f.inSubnet).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    role="radio"
                    aria-checked={filter === f.id}
                    className={`ipam-chip${filter === f.id ? " is-on" : ""}`}
                    onClick={() => setFilter(f.id)}
                  >
                    {f.name} <b>{counts.get(f.id)}</b>
                  </button>
                ))}
              </div>
            </div>
            <div className="sg-body">
              <div className="sg-list" ref={listRef}>
                <div className="sg-count">
                  {list.length === total ? `${total} ${total === 1 ? "group" : "groups"}` : `${list.length} of ${total} groups`}
                  <span>used by</span>
                </div>
                {list.map((g) => (
                  <button
                    key={g.nodeId}
                    type="button"
                    className={`sg-item${g === root ? " is-on" : ""}${inUse(g) ? "" : " is-unused"}`}
                    aria-current={g === root || undefined}
                    onClick={() => setWalk({ ...START, root: g.nodeId })}
                  >
                    <span className="sg-item-name">{groupName(g)}</span>
                    {g.openToInternet && (
                      <span className="sg-item-open" role="img" aria-label="Open to the internet" title="Open to the internet">
                        <Globe />
                      </span>
                    )}
                    <span className="sg-item-count">{inUse(g) ? countText(usersOf(g).length) : "unused"}</span>
                  </button>
                ))}
                {list.length === 0 && (
                  <div className="sg-empty">{scoped.length === 0 ? "No group is used in this subnet." : "No group matches. Clear the search or pick another filter."}</div>
                )}
              </div>
              <div className="sg-main">
                {chain && group && root && (
                  <SecurityChain
                    key={group.nodeId}
                    chain={chain}
                    palette={palette}
                    subnets={subnets.vpc}
                    allSubnets={subnets.all}
                    cameFrom={stepped ? root : null}
                    notIn={subnet && !group.subnets.some((s) => s.id === subnet.id) ? subnet.name : null}
                    search={search}
                    onStep={stepTo}
                  />
                )}
                {chain && root && (
                  <div className="sg-nav">
                    <NavButton name="Back" to={stepped ? groupName(root) : null} onClick={back} d="M12 4l-6 6 6 6" />
                    <NavButton name="Forward" to={!stepped && step ? groupName(step) : null} onClick={forward} d="M8 4l6 6-6 6" />
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </section>
    </>,
    document.body,
  );
}

function NavButton({ name, to, onClick, d }: { name: string; to: string | null; onClick: () => void; d: string }) {
  return (
    <button type="button" aria-label={name} title={to ? `${name} to ${to}` : `${name}: no step taken`} aria-disabled={!to} onClick={to ? onClick : undefined}>
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <path d={d} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );
}
