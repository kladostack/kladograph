import type { EmptyPhase } from "../emptyMap";
import type { Notice } from "../notices";
import type { CollectorCycle } from "../types";

interface Props {
  phase: EmptyPhase;
  cycle?: CollectorCycle;
  // The error in the way, for "problem".
  problem?: Notice;
  onOpenNotices: () => void;
}

const ANIMATED: ReadonlySet<EmptyPhase> = new Set(["loading", "collecting", "waiting"]);

const TEXT: Record<Exclude<EmptyPhase, "collecting" | "problem">, { title: string; note: string }> = {
  loading: { title: "Loading your network…", note: "Reading the map from the database." },
  waiting: { title: "Loading your network…", note: "Waiting for the first collection to start." },
  idle: {
    title: "No collection has started",
    note: "Check that the collector is running. The map fills in by itself once it has read an account.",
  },
  empty: {
    title: "Nothing to show",
    note: "The last collection found no resources for this view. Check the account list and the regions.",
  },
};

// The logo's tree by level, root first: a signal runs down the links and
// lights the nodes it reaches.
const NODES: [x: number, y: number, level: number][] = [
  [80, 20, 0],
  [48, 52, 1], [112, 52, 1],
  [20, 96, 2], [80, 96, 2], [140, 96, 2],
  [20, 134, 3], [80, 134, 3], [140, 134, 3],
];
const LINKS: [path: string, level: number][] = [
  ["M80 20 48 52", 0], ["M80 20 112 52", 0],
  ["M48 52 20 96", 1], ["M48 52 80 96", 1], ["M112 52 80 96", 1], ["M112 52 140 96", 1],
  ["M20 96V134", 2], ["M80 96V134", 2], ["M140 96V134", 2],
];

function textOf(phase: EmptyPhase, cycle: CollectorCycle | undefined, problem: Notice | undefined) {
  if (phase === "problem") return { title: problem?.title ?? "The map could not load", note: problem?.note ?? "" };
  if (phase !== "collecting") return TEXT[phase];
  const n = cycle?.accounts ?? 0;
  const done = n > 0 ? `${Math.min(cycle?.done ?? 0, n)} of ${n} accounts done. ` : "";
  return { title: "Loading your network…", note: `${done}The map fills in as each account arrives.` };
}

// Covers the main window while the map has nothing to draw. Toolbar and left
// menu stay in reach.
export default function EmptyMap({ phase, cycle, problem, onOpenNotices }: Props) {
  const animated = ANIMATED.has(phase);
  const { title, note } = textOf(phase, cycle, problem);
  const share = phase === "collecting" && cycle && cycle.accounts > 0 ? Math.min(1, (cycle.done ?? 0) / cycle.accounts) : null;
  return (
    <div className={`empty-map is-${phase}${animated ? " is-animated" : ""}`}>
      <svg className="empty-map-tree" viewBox="0 0 160 154" aria-hidden="true">
        {LINKS.map(([d]) => <path key={d} d={d} className="em-link" />)}
        {animated && LINKS.map(([d, level]) => <path key={d} d={d} pathLength={1} className="em-signal" data-level={level} />)}
        {NODES.map(([x, y, level]) => <circle key={`${x}-${y}`} cx={x} cy={y} r="11" className="em-node" data-level={level} />)}
      </svg>
      <div role="status">
        <p className="empty-map-title">{title}</p>
        <p className="empty-map-note">{note}</p>
      </div>
      {share !== null && (
        <div className="empty-map-bar" aria-hidden="true">
          <span style={{ transform: `scaleX(${share})` }} />
        </div>
      )}
      {!animated && (
        <button type="button" className="menu-btn-text" onClick={onOpenNotices}>
          Open notices
        </button>
      )}
    </div>
  );
}
