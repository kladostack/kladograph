import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { BoardPalette } from "../providers/aws/boardPalette";
import type { AclSubnet } from "../providers/aws/networkAcl";
import {
  byName,
  countText,
  groupName,
  interfaceCount,
  inUse,
  shortSubnetNames,
  usedBy,
  type GroupChain,
  type PeerCard,
  type RuleLine,
  type SecurityGroup,
  type SecuritySearch,
} from "../providers/aws/securityGroups";
import { SECURITY_GROUP_ICON } from "../providers/aws/securityIcons";
import SecurityGlyph from "./SecurityGlyph";

type Side = "in" | "out";
// The box or the table row under the pointer. Both light together.
interface Hover {
  side: Side;
  key: string;
}
interface Line {
  side: Side;
  key: string;
  d: string;
  tip: string;
}

// Boxes on each side before "Show more".
const LIMIT = 8;
// Where the lines meet the group's box, below its top edge.
const ANCHOR_Y = 34;
// The height of a table's title and column names, which stay in sight.
const TABLE_HEAD = 70;

interface Props {
  chain: GroupChain;
  palette: BoardPalette;
  // The VPC's subnets, and every collected one by id.
  subnets: readonly AclSubnet[];
  allSubnets: ReadonlyMap<string, AclSubnet>;
  // The group picked in the list, when this one is a step from it.
  cameFrom: SecurityGroup | null;
  // The chosen subnet, when this group is not used in it.
  notIn: string | null;
  search: SecuritySearch;
  onStep: (id: string) => void;
}

// One group between what may reach it and what it may reach, over its rules.
export default function SecurityChain({ chain, palette, subnets, allSubnets, cameFrom, notIn, search, onStep }: Props) {
  const { group, from, to, self } = chain;
  const wrapRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [all, setAll] = useState<Record<Side, boolean>>({ in: false, out: false });
  const [hover, setHover] = useState<Hover | null>(null);
  // Prefix lists opened or closed by hand. One that holds the searched
  // address starts open.
  const [lists, setLists] = useState<Record<string, boolean>>({});
  const [lines, setLines] = useState<Line[]>([]);
  const toggleList = useCallback((id: string, open: boolean) => setLists((old) => ({ ...old, [id]: open })), []);

  useLayoutEffect(() => {
    const stage = stageRef.current!;
    const draw = () => setLines(measure(stage));
    draw();
    // The observer also reports once when it starts: that size is drawn.
    let size = `${stage.offsetWidth} ${stage.offsetHeight}`;
    const ro = new ResizeObserver(() => {
      const next = `${stage.offsetWidth} ${stage.offsetHeight}`;
      if (next !== size) draw();
      size = next;
    });
    ro.observe(stage);
    return () => ro.disconnect();
  }, [chain, all, lists, search]);

  // A row under the pointer brings its box into view. The boxes never scroll
  // under the pointer.
  useEffect(() => {
    const el = wrapRef.current!;
    if (!hover || el.matches(":hover")) return;
    reveal(el, find(el, "[data-peer]", (n) => n.dataset.side === hover.side && n.dataset.peer === hover.key), 0);
  }, [hover?.side, hover?.key]);

  const ink = { in: palette.flowIngress, out: palette.flowEgress };
  const isHot = (l: Line) => hover?.side === l.side && hover.key === l.key;
  const boxes = (side: Side, cards: PeerCard[]) => (
    <>
      {(all[side] ? cards : cards.slice(0, LIMIT)).map((card) => (
        <Box
          key={card.key}
          card={card}
          side={side}
          palette={palette}
          hot={hover?.side === side && hover.key === card.key}
          cameFrom={card.key === cameFrom?.nodeId}
          onStep={cameFrom ? undefined : onStep}
          onHover={setHover}
          open={!!card.list && (lists[`${side}|${card.key}`] ?? search.lists.has(card.key))}
          onToggle={toggleList}
          match={search.range}
        />
      ))}
      {cards.length > LIMIT && (
        <button type="button" className="sg-more" onClick={() => setAll({ ...all, [side]: !all[side] })}>
          {all[side] ? "Show fewer" : `Show ${cards.length - LIMIT} more`}
        </button>
      )}
    </>
  );

  return (
    <>
      <div className="sg-chain" ref={wrapRef}>
        <div className="sg-stage" ref={stageRef}>
          <svg className="sg-lines" aria-hidden="true">
            {[...lines]
              .sort((a, b) => Number(isHot(a)) - Number(isHot(b)))
              .map((l) => (
                <g key={`${l.side}|${l.key}`}>
                  <path d={l.d} fill="none" stroke={isHot(l) ? ink[l.side] : palette.wire} strokeWidth={isHot(l) ? 3 : 2} />
                  <path d={l.tip} fill={isHot(l) ? ink[l.side] : palette.wire} />
                </g>
              ))}
          </svg>
          <div className="sg-col">
            <h3>Ingress{from.length > 1 && <span>{from.length}</span>}</h3>
            {from.length > 0 ? boxes("in", from) : <div className="sg-none">{self.length > 0 ? "Only its own members." : "Nothing. It has no inbound rules."}</div>}
          </div>
          <div className="sg-col">
            <h3>
              {cameFrom ? (
                <>
                  One step from <span className="sg-root">{groupName(cameFrom)}</span>
                </>
              ) : (
                "Security group"
              )}
            </h3>
            <Centre key={group.nodeId} group={group} self={self} notIn={notIn} subnets={subnets} allSubnets={allSubnets} palette={palette} />
          </div>
          <div className="sg-col">
            <h3>Egress{to.length > 1 && <span>{to.length}</span>}</h3>
            {to.length > 0 ? boxes("out", to) : <div className="sg-none">Nothing. It has no outbound rules. Replies are still allowed.</div>}
          </div>
        </div>
      </div>
      <div className="sg-under">
        <Rules side="in" chain={chain} hover={hover} onHover={setHover} />
        <Rules side="out" chain={chain} hover={hover} onHover={setHover} />
      </div>
    </>
  );
}

function Centre({ group, self, notIn, subnets, allSubnets, palette }: { group: SecurityGroup; self: string[] } & Pick<Props, "notIn" | "subnets" | "allSubnets" | "palette">) {
  const used = usedBy(group);
  const total = interfaceCount(group);
  const balancers = group.loadBalancers.length;
  // Both lists are closed at first, and one is open at a time. The box then
  // keeps its size, however widely the group is used.
  const [openList, setOpenList] = useState<UsedKind | null>(null);
  const list = (kind: UsedKind) => ({ open: openList === kind, onToggle: () => setOpenList(openList === kind ? null : kind) });
  // A group one step away can be in another VPC, where these names do not apply.
  const short = useMemo(() => shortSubnetNames(subnets, group.region), [subnets, group.region]);
  const homes = group.subnets.flatMap((s) => allSubnets.get(s.id) ?? []).sort(byName);
  const names = group.loadBalancers.map((lb) => <em key={lb.id}>{lb.name ?? lb.id}</em>);
  return (
    <div className="sg-centre">
      <div className="sg-centre-name">
        <SecurityGlyph icon={SECURITY_GROUP_ICON} palette={palette} />
        <span>{groupName(group)}</span>
      </div>
      <div className="sg-centre-id">{group.groupId}</div>
      {group.description && <div className="sg-centre-text">{group.description}</div>}
      {notIn && <div className="sg-away">Not used in subnet {notIn}</div>}
      {self.length > 0 && (
        <div className="sg-self">
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <path d="M15.5 8A6 6 0 1 0 16 11.5M16 4v4h-4" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span>
            Its members may reach each other
            <code>{self.join(", ")}</code>
          </span>
        </div>
      )}
      <div className="sg-used">
        <h4>Used by</h4>
        {!inUse(group) && <div>Nothing. No network interface has this group.</div>}
        {inUse(group) && (
          <UsedList what={total > 0 ? plural(total, "interface") : plural(balancers, "load balancer")} {...list("interfaces")}>
            <ul className="sg-kinds">
              {used.map(([kind, n]) => (
                <li key={kind}>
                  <span>{kind}</span>
                  <b>{countText(n)}</b>
                  {kind === LOAD_BALANCER && names}
                </li>
              ))}
              {balancers > 0 && !used.some(([kind]) => kind === LOAD_BALANCER) && (
                <li>
                  <span>{LOAD_BALANCER}</span>
                  {names}
                </li>
              )}
            </ul>
          </UsedList>
        )}
        {homes.length > 0 && (
          <UsedList what={plural(homes.length, "subnet")} {...list("subnets")}>
            <div className="sg-homes">
              {homes.map((s) => (
                <span key={s.id} className={s.isPublic ? "is-public" : undefined} title={`${s.name}, ${s.isPublic ? "public" : "private"} subnet`}>
                  {short.get(s.id) ?? s.name}
                </span>
              ))}
            </div>
          </UsedList>
        )}
      </div>
    </div>
  );
}

type UsedKind = "interfaces" | "subnets";
// The kind the API gives a load balancer's interfaces.
const LOAD_BALANCER = "Load balancer";
const plural = (n: number, noun: string) => `${countText(n)} ${noun}${n === 1 ? "" : "s"}`;

// One total of the group's use, with its list behind it.
function UsedList({ what, open, onToggle, children }: { what: string; open: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <>
      <Expander open={open} what={what} onClick={onToggle} />
      {open && <div className="sg-used-list">{children}</div>}
    </>
  );
}

function Expander({ open, what, onClick }: { open: boolean; what: string; onClick: () => void }) {
  return (
    <button type="button" className="sg-expander" aria-expanded={open} onClick={onClick}>
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <path d="M5 8l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {open ? "Hide" : "Show"} {what}
    </button>
  );
}

interface BoxProps {
  card: PeerCard;
  side: Side;
  palette: BoardPalette;
  hot: boolean;
  cameFrom: boolean;
  // Absent after the one step: then no box can be clicked.
  onStep?: (id: string) => void;
  onHover: (h: Hover | null) => void;
  open: boolean;
  onToggle: (id: string, open: boolean) => void;
  match: SecuritySearch["range"];
}

const Box = memo(function Box({ card, side, palette, hot, cameFrom, onStep, onHover, open, onToggle, match }: BoxProps) {
  const go = card.group ? onStep : undefined;
  const Tag = go ? "button" : "div";
  const exposed = side === "in" && card.open;
  const className = ["sg-box", `is-${card.kind}`, go && "is-go", exposed && "is-exposed", hot && "is-hot", cameFrom && "is-came"].filter(Boolean).join(" ");
  const everyone = card.list?.ranges?.find((r) => r.cidr === "0.0.0.0/0" || r.cidr === "::/0")?.cidr ?? "every address";
  return (
    <Tag
      className={className}
      data-peer={card.key}
      data-side={side}
      title={go ? `Go to ${card.name}` : undefined}
      {...(go && { type: "button" as const, onClick: () => go(card.key) })}
      onMouseEnter={() => onHover({ side, key: card.key })}
      onMouseLeave={() => onHover(null)}
    >
      <span className="sg-box-kind">
        {card.kindText}
        {cameFrom && <b>You came from here</b>}
      </span>
      <span className="sg-box-top">
        {card.kind === "any" && <Globe />}
        {card.kind === "group" && <SecurityGlyph icon={SECURITY_GROUP_ICON} palette={palette} size={17} />}
        <span className="sg-box-name">{card.name}</span>
        {go && (
          <svg className="sg-box-go" viewBox="0 0 20 20" aria-hidden="true">
            <path d="M8 5l5 5-5 5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
      </span>
      {card.detail && <span className="sg-box-text">{card.detail}</span>}
      <code>{card.traffic.join(", ")}</code>
      {exposed && card.list && <span className="sg-box-note">Contains {everyone}, so it is open to the internet</span>}
      {card.list?.entryCount !== undefined && <Ranges card={card} side={side} open={open} onToggle={onToggle} match={match} />}
      {card.blocked && <span className="sg-box-note">Blocked by that group's own egress</span>}
    </Tag>
  );
});

// A prefix list opens inside its own box.
function Ranges({ card, side, open, onToggle, match }: Pick<BoxProps, "card" | "side" | "open" | "onToggle" | "match">) {
  const ref = useRef<HTMLUListElement>(null);
  const { ranges = [], entryCount = 0 } = card.list!;
  useEffect(() => {
    const el = ref.current;
    if (open && el) reveal(el, el.querySelector<HTMLElement>(".is-hit"), 0);
  }, [open, match]);
  return (
    <>
      <Expander open={open} what={plural(entryCount, "IP range")} onClick={() => onToggle(`${side}|${card.key}`, !open)} />
      {open && (
        <div className="sg-ranges">
          <ul ref={ref}>
            {ranges.map((r) => (
              <li key={r.cidr} className={match?.(r.cidr) ? "is-hit" : undefined}>
                <code>{r.cidr}</code>
                {r.description && <span>{r.description}</span>}
              </li>
            ))}
          </ul>
          {entryCount > ranges.length && (
            <div>
              First {countText(ranges.length)} of {countText(entryCount)}. The rest is not stored.
            </div>
          )}
        </div>
      )}
    </>
  );
}

const SIDE_TEXT: Record<Side, { title: string; peer: string; none: string }> = {
  in: { title: "Inbound", peer: "From", none: "Nothing may come in." },
  out: { title: "Outbound", peer: "To", none: "Nothing may go out. Replies are still allowed." },
};

// One side's rules. Outbound also lists the groups that accept this one, in
// their own inbound rules, so every box has a row.
function Rules({ side, chain, hover, onHover }: { side: Side; chain: GroupChain; hover: Hover | null; onHover: (h: Hover | null) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const key = hover?.side === side ? hover.key : null;
  const own = side === "in" ? chain.inbound : chain.outbound;
  const accepted = side === "out" ? chain.accepted : [];
  const words = SIDE_TEXT[side];
  // A table never scrolls under the pointer.
  useEffect(() => {
    const el = ref.current!;
    if (key === null || el.matches(":hover")) return;
    const rows = (sel: string) => find(el, sel, (n) => n.dataset.key === key);
    reveal(el, rows("tr[data-accepted]") ?? rows("tr[data-key]"), TABLE_HEAD);
  }, [key]);
  const table = (lines: RuleLine[], isAccepted: boolean) => (
    <table className="sg-rules">
      <thead>
        <tr>
          <th>Traffic</th>
          <th>{words.peer}</th>
          <th>Description</th>
        </tr>
      </thead>
      <tbody>
        {lines.map((r, i) => (
          <Row key={i} line={r} accepted={isAccepted} hit={key !== null && (r.key === key || r.reaches.has(key))} />
        ))}
      </tbody>
    </table>
  );
  return (
    <div
      className={`sg-under-col is-${side}`}
      ref={ref}
      onMouseLeave={() => onHover(null)}
      onMouseOver={(e) => {
        const at = (e.target as HTMLElement).closest<HTMLElement>("tr[data-key]")?.dataset.key;
        if (at !== (key ?? undefined)) onHover(at ? { side, key: at } : null);
      }}
    >
      <section>
        <h4>
          {words.title}, {own.length} {own.length === 1 ? "rule" : "rules"}
        </h4>
        {own.length > 0 ? table(own, false) : <p>{words.none}</p>}
      </section>
      {accepted.length > 0 && (
        <section>
          <h4>
            Accepted by {chain.acceptedCount} {chain.acceptedCount === 1 ? "group" : "groups"}, in their inbound rules
          </h4>
          {table(accepted, true)}
        </section>
      )}
    </div>
  );
}

// A group can have hundreds of rows, and a hover changes two of them.
const Row = memo(function Row({ line, accepted, hit }: { line: RuleLine; accepted: boolean; hit: boolean }) {
  return (
    <tr data-key={line.key} data-accepted={accepted || undefined} className={hit ? "is-hit" : undefined}>
      <td>{line.traffic}</td>
      <td>
        {line.peer} {line.note && <em>{line.note}</em>}
      </td>
      <td>{line.description}</td>
    </tr>
  );
});

export const Globe = () => (
  <svg className="sg-globe" viewBox="0 0 20 20" aria-hidden="true">
    <path
      d="M10 2.8a7.2 7.2 0 1 0 0 14.4 7.2 7.2 0 0 0 0-14.4ZM3 10h14M10 2.8c2.6 2.4 2.6 12 0 14.4M10 2.8c-2.6 2.4-2.6 12 0 14.4"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
    />
  </svg>
);

const find = (el: HTMLElement, sel: string, pass: (n: HTMLElement) => boolean): HTMLElement | null =>
  [...el.querySelectorAll<HTMLElement>(sel)].find(pass) ?? null;

// Scrolls only this one container, and only when the target is out of sight.
// `head`: the height its sticky titles cover.
export function reveal(el: HTMLElement, target: HTMLElement | null, head: number): void {
  if (!target) return;
  const a = el.getBoundingClientRect();
  const b = target.getBoundingClientRect();
  if (b.top >= a.top + head && b.bottom <= a.bottom) return;
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  el.scrollTo({ top: el.scrollTop + b.top - a.top - head - Math.max(0, el.clientHeight - head - b.height) / 2, behavior: calm ? "auto" : "smooth" });
}

// A routed line from each box to the group. Offsets and not client rects,
// because the window is still scaling up when this first runs.
function measure(stage: HTMLElement): Line[] {
  const at = (n: HTMLElement) => {
    const col = n.closest<HTMLElement>(".sg-col")!;
    return { left: col.offsetLeft + n.offsetLeft, top: col.offsetTop + n.offsetTop, w: n.offsetWidth, h: n.offsetHeight };
  };
  const centre = at(stage.querySelector<HTMLElement>(".sg-centre")!);
  const anchor = centre.top + ANCHOR_Y;
  return [...stage.querySelectorAll<HTMLElement>("[data-peer]")].map((n) => {
    const box = at(n);
    const mid = box.top + box.h / 2;
    // Nearly level: a straight line, not a small step.
    const y = Math.abs(mid - anchor) < 8 ? anchor : mid;
    const side = n.dataset.side as Side;
    const [x1, y1, x2, y2] = side === "in" ? [box.left + box.w, y, centre.left, anchor] : [centre.left + centre.w, anchor, box.left, y];
    const end = x2 - 2;
    return { side, key: n.dataset.peer!, d: `M${x1} ${y1}H${(x1 + x2) / 2}V${y2}H${end}`, tip: `M${end - 8} ${y2 - 5}l8 5l-8 5z` };
  });
}
