import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

import {
  layoutExplorer,
  subtreeIds,
  type ExplorerNode,
  type PlacedCard,
} from "../providers/aws/explorerModel";
import { WheelGesture, wheelAction } from "./canvasWheel";
import { clampPan } from "./canvasScroll";

export interface ExplorerTreeHandle {
  fit: () => void;
  focusNode: (id: string) => void;
  focus: () => void;
}

interface Props {
  roots: ExplorerNode[];
  expanded: Set<string>;
  onExpandedChange: (next: Set<string>, anchorId?: string) => void;
  selectedId: string | null;
  onSelect: (node: ExplorerNode | null) => void;
  hits: Set<string>;
  tokens: string[];
  // Changes whenever the tree should be framed again (a new search).
  fitKey: string;
  // Depth of the roots: 1 when they are one account's children.
  baseDepth?: number;
  // ArrowLeft on a root: the keys go back to whatever is left of the tree.
  onExitLeft?: () => void;
}

interface View {
  x: number;
  y: number;
  k: number;
}

const MIN_K = 0.08;
const MAX_K = 1.6;
const PAD = 48;
const CULL_MARGIN = 240;
const ANIM_MS = 280;
// Below this zoom a card drops its second line and badges.
const LOD_K = 0.55;

const reducedMotion = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

function linkPath(x1: number, y1: number, x2: number, y2: number): string {
  const dx = Math.max(20, (x2 - x1) * 0.55);
  return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
}

// The title with each search token marked.
export function Marked({ text, tokens }: { text: string; tokens: string[] }) {
  if (tokens.length === 0) return <>{text}</>;
  const lower = text.toLowerCase();
  let best = -1;
  let len = 0;
  for (const t of tokens) {
    const at = lower.indexOf(t);
    if (at >= 0 && (best < 0 || at < best)) {
      best = at;
      len = t.length;
    }
  }
  if (best < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, best)}
      <mark className="search-mark">{text.slice(best, best + len)}</mark>
      {text.slice(best + len)}
    </>
  );
}

const KIND_MARK: Record<string, string> = { account: "A", region: "R", tgw: "T", vpc: "V", subnet: "S" };

export function childSummary(node: ExplorerNode): string {
  switch (node.kind) {
    case "account":
      return `${node.counts.vpcs} VPC${node.counts.vpcs === 1 ? "" : "s"} · ${node.counts.subnets} subnets`;
    default:
      return String(node.children.length);
  }
}

interface CardProps {
  card: PlacedCard;
  selected: boolean;
  onPath: boolean;
  dim: boolean;
  hit: boolean;
  tokens: string[];
  enterFrom: { x: number; y: number } | null;
  onPick: (id: string, e: React.MouseEvent) => void;
  onToggle: (id: string, deep: boolean) => void;
  onHover: (id: string | null) => void;
}

const Card = memo(function Card({ card, selected, onPath, dim, hit, tokens, enterFrom, onPick, onToggle, onHover }: CardProps) {
  const ref = useRef<HTMLDivElement>(null);
  const n = card.node;
  const target = `translate(${card.x}px, ${card.y}px)`;

  // A card that appears because its parent opened grows out of the parent.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !enterFrom || reducedMotion()) return;
    el.style.transition = "none";
    el.style.transform = `translate(${enterFrom.x}px, ${enterFrom.y}px) scale(0.6)`;
    el.style.opacity = "0";
    void el.offsetWidth;
    el.style.transition = "";
    el.style.transform = target;
    el.style.opacity = "";
    // Only on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const classes = ["x-card", `x-${n.kind}`];
  if (n.kind === "subnet") classes.push(n.badges.some((b) => b.kind === "public") ? "x-public" : "x-private");
  if (selected) classes.push("is-selected");
  if (onPath) classes.push("is-path");
  if (dim) classes.push("is-dim");
  if (hit) classes.push("is-hit");
  const kids = n.children.length;
  const badges = n.badges.filter((b) => b.kind !== "public" && b.kind !== "private");

  return (
    <div
      ref={ref}
      className={classes.join(" ")}
      style={{ transform: target, width: card.w, height: card.h }}
      data-id={n.id}
      onClick={(e) => onPick(n.id, e)}
      onMouseEnter={() => onHover(n.id)}
      onMouseLeave={() => onHover(null)}
      role="treeitem"
      aria-selected={selected}
      aria-expanded={kids > 0 ? card.expanded : undefined}
    >
      <span className="x-mark" aria-hidden="true">
        {KIND_MARK[n.kind]}
      </span>
      <span className="x-body">
        <span className="x-title" title={n.title}>
          <Marked text={n.title} tokens={tokens} />
        </span>
        {(n.subtitle || n.kind === "account" || badges.length > 0) && (
          <span className="x-line">
            <span className="x-sub">
              {n.kind === "account" ? [n.subtitle, childSummary(n)].filter(Boolean).join("  ·  ") : n.subtitle}
            </span>
            {badges.slice(0, 3).map((b, i) => (
              <span key={i} className={`x-badge x-badge-${b.kind}`} title={b.text}>
                {b.text}
              </span>
            ))}
          </span>
        )}
      </span>
      {n.used !== undefined && (
        <span className="x-use" title={`${Math.round(n.used * 100)}% of the VPC range is in subnets`}>
          <span style={{ width: `${Math.max(2, n.used * 100)}%` }} />
        </span>
      )}
      {kids > 0 && (
        <button
          type="button"
          className={`x-toggle${card.expanded ? " is-open" : ""}`}
          onClick={(e) => {
            e.stopPropagation();
            onToggle(n.id, e.altKey);
          }}
          aria-label={card.expanded ? "Collapse" : "Expand"}
          title={card.expanded ? "Collapse (Alt: whole branch)" : "Expand (Alt: whole branch)"}
        >
          {card.expanded ? (
            <span className="x-minus" />
          ) : (
            <>
              <span className="x-plus" />
              <span className="x-count">{kids}</span>
            </>
          )}
        </button>
      )}
    </div>
  );
});

const ExplorerTree = forwardRef<ExplorerTreeHandle, Props>(
  ({ roots, expanded, onExpandedChange, selectedId, onSelect, hits, tokens, fitKey, baseDepth = 0, onExitLeft }, ref) => {
    const hostRef = useRef<HTMLDivElement>(null);
    const worldRef = useRef<HTMLDivElement>(null);
    const viewRef = useRef<View>({ x: PAD, y: PAD, k: 1 });
    const [view, setView] = useState<View>(viewRef.current);
    const [size, setSize] = useState({ w: 800, h: 600 });
    const [hoverId, setHoverId] = useState<string | null>(null);
    const [panning, setPanning] = useState(false);
    const frameRef = useRef(0);
    const animTimer = useRef<number | undefined>(undefined);

    const layout = useMemo(() => layoutExplorer(roots, expanded, baseDepth), [roots, expanded, baseDepth]);
    // The zoom floor: never above the zoom that frames the whole tree.
    const minKRef = useRef(MIN_K);
    const layoutRef = useRef(layout);
    // The layout before this render's change, only on the render that changes it.
    const prev = layoutRef.current !== layout ? layoutRef.current : null;

    const parentOf = useMemo(() => {
      const m = new Map<string, ExplorerNode>();
      const walk = (n: ExplorerNode) => n.children.forEach((c) => (m.set(c.id, n), walk(c)));
      roots.forEach(walk);
      return m;
    }, [roots]);

    const applyView = useCallback((v: View, animate = false) => {
      viewRef.current = v;
      const world = worldRef.current;
      if (world) {
        if (animate && !reducedMotion()) {
          world.classList.add("x-anim");
          window.clearTimeout(animTimer.current);
          animTimer.current = window.setTimeout(() => world.classList.remove("x-anim"), ANIM_MS + 40);
        }
        world.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.k})`;
      }
      if (!frameRef.current) {
        frameRef.current = requestAnimationFrame(() => {
          frameRef.current = 0;
          setView(viewRef.current);
        });
      }
    }, []);

    // A zoom keeps the tree on screen: per axis, a tree that fits stays
    // inside the view, a bigger one keeps its edges at or past the view's.
    const clampView = useCallback((v: View): View => {
      const host = hostRef.current;
      if (!host) return v;
      const lay = layoutRef.current;
      const axis = (p: number, size: number, view: number) => {
        const len = size * v.k;
        return len <= view - PAD * 2 ? Math.max(PAD, Math.min(view - PAD - len, p)) : Math.min(PAD, Math.max(view - PAD - len, p));
      };
      return { k: v.k, x: axis(v.x, lay.width + 40, host.clientWidth), y: axis(v.y, lay.height, host.clientHeight) };
    }, []);

    const fit = useCallback(() => {
      const lay = layoutRef.current;
      const host = hostRef.current;
      if (!host || lay.cards.length === 0) return;
      const w = host.clientWidth - PAD * 2;
      const h = host.clientHeight - PAD * 2;
      // The whole tree, at any size: the zoom floor follows the fit.
      // Left-aligned; centred vertically when it is shorter than the screen.
      const k = Math.max(0.005, Math.min(1, w / Math.max(1, lay.width + 60), h / Math.max(1, lay.height)));
      minKRef.current = Math.min(MIN_K, k);
      const x = PAD;
      const y = PAD + Math.max(0, (h - lay.height * k) / 2);
      applyView({ x, y, k }, true);
    }, [applyView]);

    const centerOn = useCallback(
      (id: string, onlyIfHidden: boolean) => {
        const card = layoutRef.current.byId.get(id);
        const host = hostRef.current;
        if (!card || !host) return;
        const v = viewRef.current;
        const sx = card.x * v.k + v.x;
        const sy = card.y * v.k + v.y;
        const inside = sx > 0 && sy > 0 && sx + card.w * v.k < host.clientWidth && sy + card.h * v.k < host.clientHeight;
        if (onlyIfHidden && inside) return;
        applyView({ k: v.k, x: host.clientWidth / 2 - (card.x + card.w / 2) * v.k, y: host.clientHeight / 2 - (card.y + card.h / 2) * v.k }, true);
      },
      [applyView],
    );

    useImperativeHandle(
      ref,
      () => ({ fit, focusNode: (id) => centerOn(id, false), focus: () => hostRef.current?.focus() }),
      [fit, centerOn],
    );

    // An open or close keeps the toggled card where it was on screen: the view
    // moves by as much as the card did, on the same timing as the cards.
    const anchorRef = useRef<string | null>(null);
    useLayoutEffect(() => {
      const before = layoutRef.current;
      layoutRef.current = layout;
      const anchor = anchorRef.current;
      anchorRef.current = null;
      if (!anchor) return;
      const a = before.byId.get(anchor);
      const b = layout.byId.get(anchor);
      if (!a || !b) return;
      const v = viewRef.current;
      let x = v.x - (b.x - a.x) * v.k;
      const y = v.y - (b.y - a.y) * v.k;
      // An open that reaches past the right edge brings the new cards in,
      // as far as the opened card itself stays on screen.
      const host = hostRef.current;
      if (b.expanded && !a.expanded && host) {
        let right = b.x + b.w;
        const walk = (n: ExplorerNode) => {
          const c = layout.byId.get(n.id);
          if (!c) return;
          right = Math.max(right, c.x + c.w);
          if (c.expanded) n.children.forEach(walk);
        };
        b.node.children.forEach(walk);
        const over = right * v.k + x - (host.clientWidth - PAD);
        const room = b.x * v.k + x - PAD;
        if (over > 0 && room > 0) x -= Math.min(over, room);
      }
      applyView({ k: v.k, x, y }, true);
    }, [layout, applyView]);

    useEffect(() => {
      // Wait a frame so the host has its size.
      const id = requestAnimationFrame(() => fit());
      return () => cancelAnimationFrame(id);
    }, [fitKey, fit]);

    useEffect(() => {
      const host = hostRef.current;
      if (!host) return;
      let last = { w: 0, h: 0 };
      const ro = new ResizeObserver(() => {
        const next = { w: host.clientWidth, h: host.clientHeight };
        if (next.w === last.w && next.h === last.h) return;
        last = next;
        setSize(next);
      });
      ro.observe(host);
      return () => ro.disconnect();
    }, []);

    // Wheel and pinch: the same gesture rules as the dynamic canvas.
    useEffect(() => {
      const host = hostRef.current;
      if (!host) return;
      const gesture = new WheelGesture();
      const zoomAt = (factor: number, cx: number, cy: number) => {
        const v = viewRef.current;
        const k = Math.max(minKRef.current, Math.min(MAX_K, v.k * factor));
        const r = host.getBoundingClientRect();
        const px = cx - r.left;
        const py = cy - r.top;
        applyView(clampView({ k, x: px - ((px - v.x) * k) / v.k, y: py - ((py - v.y) * k) / v.k }));
      };
      const onWheel = (e: WheelEvent) => {
        e.preventDefault();
        const kind = gesture.classify(e, e.timeStamp || performance.now());
        if (kind === "drop") return;
        const a = wheelAction(
          { deltaX: e.deltaX, deltaY: e.deltaY, deltaMode: e.deltaMode, ctrlKey: kind === "zoom", metaKey: false, shiftKey: e.shiftKey },
          host.clientHeight,
        );
        if (a.kind === "zoom") zoomAt(a.factor, e.clientX, e.clientY);
        else {
          // The wheel stops where the tree ends; a hand drag stays free.
          const v = viewRef.current;
          const lay = layoutRef.current;
          const d = clampPan(
            { x1: 0, y1: 0, x2: lay.width + 40, y2: lay.height },
            v.k,
            { x: v.x, y: v.y },
            { w: host.clientWidth, h: host.clientHeight },
            a.dx,
            a.dy,
          );
          if (d.dx !== 0 || d.dy !== 0) applyView({ ...v, x: v.x + d.dx, y: v.y + d.dy });
        }
      };
      let lastScale = 1;
      const onGesture = (e: Event) => {
        e.preventDefault();
        const g = e as Event & { scale: number; clientX: number; clientY: number };
        if (e.type === "gesturestart") lastScale = 1;
        if (!g.scale) return;
        zoomAt(g.scale / lastScale, g.clientX, g.clientY);
        lastScale = g.scale;
      };
      host.addEventListener("wheel", onWheel, { passive: false });
      host.addEventListener("gesturestart", onGesture);
      host.addEventListener("gesturechange", onGesture);
      return () => {
        host.removeEventListener("wheel", onWheel);
        host.removeEventListener("gesturestart", onGesture);
        host.removeEventListener("gesturechange", onGesture);
      };
    }, [applyView, clampView]);

    // Drag on empty canvas pans; a press without movement clears the selection.
    const drag = useRef<{ id: number; x: number; y: number; vx: number; vy: number; moved: boolean } | null>(null);
    const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      if ((e.target as HTMLElement).closest(".x-card, .x-zoom")) return;
      const v = viewRef.current;
      drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, vx: v.x, vy: v.y, moved: false };
      e.currentTarget.setPointerCapture(e.pointerId);
    };
    const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
      const d = drag.current;
      if (!d || d.id !== e.pointerId) return;
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      if (!d.moved && Math.hypot(dx, dy) < 4) return;
      if (!d.moved) setPanning(true);
      d.moved = true;
      applyView({ ...viewRef.current, x: d.vx + dx, y: d.vy + dy });
    };
    const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
      const d = drag.current;
      if (!d || d.id !== e.pointerId) return;
      drag.current = null;
      setPanning(false);
      if (!d.moved) onSelect(null);
    };

    const toggle = useCallback(
      (id: string, deep: boolean) => {
        const card = layoutRef.current.byId.get(id);
        if (!card) return;
        const next = new Set(expanded);
        if (card.expanded) {
          if (deep) for (const s of subtreeIds(card.node)) next.delete(s);
          else next.delete(id);
        } else if (deep) for (const s of subtreeIds(card.node)) next.add(s);
        else next.add(id);
        anchorRef.current = id;
        onExpandedChange(next, id);
      },
      [expanded, onExpandedChange],
    );

    const pick = useCallback(
      (id: string, e: React.MouseEvent) => {
        const card = layoutRef.current.byId.get(id);
        if (!card) return;
        if (e.altKey && card.node.children.length > 0) {
          toggle(id, true);
          return;
        }
        // A click shows the details and opens or closes the card.
        onSelect(card.node);
        if (card.node.children.length > 0) toggle(id, false);
      },
      [onSelect, toggle],
    );

    // Keyboard: arrows walk the tree, Enter or Space opens and closes.
    const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
      const lay = layoutRef.current;
      const cur = selectedId ? lay.byId.get(selectedId) : null;
      const go = (n: ExplorerNode | undefined | null) => {
        if (!n) return;
        e.preventDefault();
        onSelect(n);
        requestAnimationFrame(() => centerOn(n.id, true));
      };
      if (!cur) {
        if (e.key.startsWith("Arrow") && lay.cards.length > 0) go(roots[0]);
        return;
      }
      const parent = parentOf.get(cur.node.id);
      const siblings = parent ? parent.children : roots;
      const at = siblings.findIndex((s) => s.id === cur.node.id);
      if (e.key === "ArrowDown") go(siblings[at + 1]);
      else if (e.key === "ArrowUp") go(siblings[at - 1]);
      else if (e.key === "ArrowLeft") {
        if (cur.expanded) {
          e.preventDefault();
          toggle(cur.node.id, false);
        } else if (parent) go(parent);
        else if (onExitLeft) {
          e.preventDefault();
          onExitLeft();
        }
      } else if (e.key === "ArrowRight") {
        if (cur.node.children.length === 0) return;
        if (!cur.expanded) {
          e.preventDefault();
          toggle(cur.node.id, false);
        } else go(cur.node.children[0]);
      } else if (e.key === "Enter" || e.key === " ") {
        if (cur.node.children.length === 0) return;
        e.preventDefault();
        toggle(cur.node.id, e.altKey);
      } else if (e.key === "f" || e.key === "F") {
        e.preventDefault();
        fit();
      }
    };

    // What is lit: the focus, its ancestors and its visible subtree.
    const focus = hoverId ?? selectedId;
    const path = useMemo(() => {
      const out = new Set<string>();
      if (!focus || !layout.byId.has(focus)) return out;
      let p: string | undefined = focus;
      while (p) {
        out.add(p);
        p = parentOf.get(p)?.id;
      }
      const down = (n: ExplorerNode) => {
        out.add(n.id);
        if (layout.byId.get(n.id)?.expanded) n.children.forEach(down);
      };
      const node = layout.byId.get(focus)!.node;
      down(node);
      return out;
    }, [focus, layout, parentOf]);
    const dimOthers = selectedId !== null && layout.byId.has(selectedId);
    const selPath = useMemo(() => {
      if (!dimOthers || !selectedId) return null;
      const out = new Set<string>();
      let p: string | undefined = selectedId;
      while (p) {
        out.add(p);
        p = parentOf.get(p)?.id;
      }
      const down = (n: ExplorerNode) => {
        out.add(n.id);
        if (layout.byId.get(n.id)?.expanded) n.children.forEach(down);
      };
      down(layout.byId.get(selectedId)!.node);
      return out;
    }, [dimOthers, selectedId, layout, parentOf]);

    // Only what is near the screen is in the DOM.
    const win = {
      x1: (-view.x - CULL_MARGIN) / view.k,
      y1: (-view.y - CULL_MARGIN) / view.k,
      x2: (size.w - view.x + CULL_MARGIN) / view.k,
      y2: (size.h - view.y + CULL_MARGIN) / view.k,
    };
    const visibleCards = layout.cards.filter((c) => c.x + c.w > win.x1 && c.x < win.x2 && c.y + c.h > win.y1 && c.y < win.y2);
    const visibleLinks = layout.connectors.filter(
      (l) => Math.max(l.x1, l.x2) > win.x1 && Math.min(l.x1, l.x2) < win.x2 && Math.max(l.y1, l.y2) > win.y1 && Math.min(l.y1, l.y2) < win.y2,
    );

    // Cards and links that the last change brought in grow from their parent.
    const enterOf = (c: PlacedCard): { x: number; y: number } | null => {
      if (!prev || prev.byId.has(c.node.id) || !c.parentId) return null;
      const p = prev.byId.get(c.parentId) ?? layout.byId.get(c.parentId);
      return p ? { x: p.x + p.w - c.w * 0.6, y: p.y + (p.h - c.h) / 2 } : null;
    };

    const zoomBy = (f: number) => {
      const v = viewRef.current;
      const k = Math.max(minKRef.current, Math.min(MAX_K, v.k * f));
      const cx = size.w / 2;
      const cy = size.h / 2;
      applyView(clampView({ k, x: cx - ((cx - v.x) * k) / v.k, y: cy - ((cy - v.y) * k) / v.k }), true);
    };

    const onHover = useCallback((id: string | null) => setHoverId(id), []);

    return (
      <div
        className={`x-host${panning ? " is-panning" : ""}${view.k < LOD_K ? " x-lod" : ""}`}
        ref={hostRef}
        tabIndex={0}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onKeyDown={onKeyDown}
        role="tree"
        aria-label="Network explorer"
      >
        {/* A focused card makes the browser scroll its overflow box; the stage
            takes that scroll and gives it straight back, so overlays stay put. */}
        <div
          className="x-stage"
          onScroll={(e) => {
            e.currentTarget.scrollTop = 0;
            e.currentTarget.scrollLeft = 0;
          }}
        >
        <div className="x-world" ref={worldRef} style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
          <svg className="x-links" width={layout.width + 40} height={layout.height + 40} aria-hidden="true">
            {visibleLinks.map((l) => {
              const lit = path.has(l.from) && path.has(l.to);
              const fresh = prev !== null && !prev.byId.has(l.to);
              const d = linkPath(l.x1 + 14, l.y1, l.x2, l.y2);
              return (
                <path
                  key={l.id}
                  className={`x-link${lit ? " is-lit" : ""}${selPath && !selPath.has(l.to) ? " is-dim" : ""}${fresh ? " is-fresh" : ""}`}
                  style={{ d: `path("${d}")` } as React.CSSProperties}
                  d={d}
                  pathLength={fresh ? 1 : undefined}
                />
              );
            })}
          </svg>
          {visibleCards.map((c) => (
            <Card
              key={c.node.id}
              card={c}
              selected={c.node.id === selectedId}
              onPath={path.has(c.node.id)}
              dim={selPath !== null && !selPath.has(c.node.id)}
              hit={hits.has(c.node.id)}
              tokens={tokens}
              enterFrom={enterOf(c)}
              onPick={pick}
              onToggle={toggle}
              onHover={onHover}
            />
          ))}
        </div>
        </div>
        {layout.cards.length === 0 && <div className="x-empty">Nothing to show.</div>}
        <div className="x-zoom" onPointerDown={(e) => e.stopPropagation()}>
          <button type="button" onClick={() => zoomBy(1.25)} aria-label="Zoom in" title="Zoom in">
            +
          </button>
          <span>{Math.round(view.k * 100)}%</span>
          <button type="button" onClick={() => zoomBy(0.8)} aria-label="Zoom out" title="Zoom out">
            −
          </button>
          <button type="button" onClick={fit} aria-label="Fit" title="Fit (F)">
            ⤢
          </button>
        </div>
      </div>
    );
  },
);

ExplorerTree.displayName = "ExplorerTree";
export default ExplorerTree;
