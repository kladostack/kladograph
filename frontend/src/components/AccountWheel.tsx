import { forwardRef, useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent } from "react";

import type { ExplorerNode } from "../providers/aws/explorerModel";
import { WheelGesture, wheelAction } from "./canvasWheel";
import { Marked, childSummary } from "./ExplorerTree";

interface Props {
  accounts: readonly ExplorerNode[];
  index: number;
  onIndexChange: (index: number) => void;
  selectedId: string | null;
  onSelect: (node: ExplorerNode) => void;
  hits: Set<string>;
  tokens: string[];
  // ArrowRight: the keys go on to the tree.
  onExitRight?: () => void;
}

// A mouse notch (one event this big or bigger) turns it by one account;
// a touchpad's small deltas add up to one step per STEP_PX.
const NOTCH_PX = 50;
const STEP_PX = 60;
// A pause this long drops a partial step.
const IDLE_MS = 220;
// Slot by distance from the centre: offset (px), scale, opacity, tilt.
const SLOTS = [
  { y: 0, s: 1, o: 1, r: 0 },
  { y: 104, s: 0.82, o: 0.7, r: 16 },
  { y: 186, s: 0.66, o: 0.4, r: 30 },
  { y: 248, s: 0.5, o: 0, r: 40 },
];
const SHOWN = 2;

// The account tree's accounts as a vertical wheel: five at a time, the
// centred one (the account the tree shows) the biggest. Mouse wheel,
// touchpad, the arrow buttons and the up / down keys turn it.
const AccountWheel = forwardRef<HTMLDivElement, Props>(
  ({ accounts, index, onIndexChange, selectedId, onSelect, hits, tokens, onExitRight }, ref) => {
    const rootRef = useRef<HTMLDivElement | null>(null);
    const indexRef = useRef(index);
    indexRef.current = index;
    const countRef = useRef(accounts.length);
    countRef.current = accounts.length;
    const turnRef = useRef(onIndexChange);
    turnRef.current = onIndexChange;

    const turn = (to: number) => {
      const next = Math.max(0, Math.min(countRef.current - 1, to));
      if (next !== indexRef.current) turnRef.current(next);
    };
    const turnRefFn = useRef(turn);
    turnRefFn.current = turn;

    useEffect(() => {
      const el = rootRef.current;
      if (!el) return;
      const gesture = new WheelGesture();
      let acc = 0;
      let last = 0;
      const onWheel = (e: WheelEvent) => {
        e.preventDefault();
        const now = e.timeStamp || performance.now();
        const kind = gesture.classify(e, now);
        if (kind !== "pan") return;
        const a = wheelAction(
          { deltaX: e.deltaX, deltaY: e.deltaY, deltaMode: e.deltaMode, ctrlKey: false, metaKey: false, shiftKey: false },
          el.clientHeight,
        );
        if (a.kind !== "pan") return;
        if (now - last > IDLE_MS) acc = 0;
        last = now;
        // Scrolling down moves the content up: the next account comes in.
        let steps = 0;
        if (Math.abs(a.dy) >= NOTCH_PX) {
          acc = 0;
          steps = a.dy < 0 ? 1 : -1;
        } else {
          acc -= a.dy;
          while (acc >= STEP_PX) (acc -= STEP_PX), steps++;
          while (acc <= -STEP_PX) (acc += STEP_PX), steps--;
        }
        if (steps === 0) return;
        const at = indexRef.current;
        const to = Math.max(0, Math.min(countRef.current - 1, at + steps));
        // At an end the leftover is dropped, so turning back is immediate.
        if (to === at) acc = 0;
        else turnRefFn.current(to);
      };
      el.addEventListener("wheel", onWheel, { passive: false });
      return () => el.removeEventListener("wheel", onWheel);
    }, []);

    const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
      const k = e.key;
      if (k === "ArrowUp") turn(index - 1);
      else if (k === "ArrowDown") turn(index + 1);
      else if (k === "PageUp") turn(index - SHOWN * 2);
      else if (k === "PageDown") turn(index + SHOWN * 2);
      else if (k === "Home") turn(0);
      else if (k === "End") turn(accounts.length - 1);
      else if ((k === "Enter" || k === " ") && accounts[index]) onSelect(accounts[index]);
      else if (k === "ArrowRight" && onExitRight) onExitRight();
      else return;
      e.preventDefault();
    };

    const lo = Math.max(0, index - SLOTS.length + 1);
    const hi = Math.min(accounts.length - 1, index + SLOTS.length - 1);
    const cards: JSX.Element[] = [];
    for (let i = lo; i <= hi; i++) {
      const n = accounts[i];
      const off = i - index;
      const slot = SLOTS[Math.abs(off)];
      const sign = Math.sign(off);
      const classes = ["x-card", "x-account", "x-wheel-card"];
      if (off === 0) classes.push("is-center");
      if (n.id === selectedId) classes.push("is-selected");
      if (hits.has(n.id)) classes.push("is-hit");
      const shown = Math.abs(off) <= SHOWN;
      cards.push(
        <div
          key={n.id}
          className={classes.join(" ")}
          style={{
            transform: `translate(-50%, -50%) translateY(${sign * slot.y}px) rotateX(${-sign * slot.r}deg) scale(${slot.s})`,
            opacity: slot.o,
            zIndex: 10 - Math.abs(off),
            pointerEvents: shown ? undefined : "none",
          }}
          onClick={() => (off === 0 ? onSelect(n) : turn(i))}
          role="option"
          aria-selected={off === 0}
          aria-hidden={shown ? undefined : true}
          title={off === 0 ? n.title : `Turn to ${n.title}`}
        >
          <span className="x-mark" aria-hidden="true">
            A
          </span>
          <span className="x-body">
            <span className="x-title">
              <Marked text={n.title} tokens={tokens} />
            </span>
            <span className="x-line">
              <span className="x-sub">{[n.subtitle, childSummary(n)].filter(Boolean).join("  ·  ")}</span>
            </span>
          </span>
        </div>,
      );
    }

    return (
      <div
        className="x-wheel"
        ref={(el) => {
          rootRef.current = el;
          if (typeof ref === "function") ref(el);
          else if (ref) ref.current = el;
        }}
        tabIndex={0}
        role="listbox"
        aria-label="Accounts"
        onKeyDown={onKeyDown}
      >
        <button type="button" className="x-wheel-arrow" onClick={() => turn(index - 1)} disabled={index <= 0} aria-label="Previous account" title="Previous account (Up)">
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <path d="M5.5 12.5 10 8l4.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        <div className="x-wheel-track">{cards}</div>
        <button
          type="button"
          className="x-wheel-arrow"
          onClick={() => turn(index + 1)}
          disabled={index >= accounts.length - 1}
          aria-label="Next account"
          title="Next account (Down)"
        >
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <path d="M5.5 7.5 10 12l4.5-4.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        <div className="x-wheel-count" aria-live="polite">
          {accounts.length === 0 ? "0" : `${index + 1} / ${accounts.length}`}
        </div>
      </div>
    );
  },
);

AccountWheel.displayName = "AccountWheel";
export default AccountWheel;
