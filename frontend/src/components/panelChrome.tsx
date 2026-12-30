import { useCallback, useState, type FocusEvent, type MouseEvent } from "react";
import { createPortal } from "react-dom";

interface Tip {
  text: string;
  sub?: string;
  x: number;
  y: number;
  side: TipSide;
  // A tip below a button near the window's right edge lines up with the
  // button's right side instead of its centre, so it never runs off-screen.
  end?: boolean;
  // No room below, near the window's bottom edge: it opens above.
  up?: boolean;
}

type TipSide = "left" | "right" | "below";

// Focus shows a tip only when Tab brought it. A closed window hands the focus
// back to its icon, and a tip there would stay until the pointer crosses it.
let tabbed = false;
if (typeof window !== "undefined") {
  window.addEventListener("keydown", (e) => (tabbed = e.key === "Tab"), true);
  window.addEventListener("pointerdown", () => (tabbed = false), true);
}

// Tooltip for icon buttons. Fixed to the viewport so no scroll box can clip it;
// a rail's opens towards the canvas, the toolbar's opens below.
export function useRailTip(side: TipSide) {
  const [tip, setTip] = useState<Tip | null>(null);

  const bind = useCallback(
    (text: string, sub?: string) => {
      const show = (e: MouseEvent<HTMLElement> | FocusEvent<HTMLElement>) => {
        const r = e.currentTarget.getBoundingClientRect();
        if (side === "below") {
          const end = r.left + r.width / 2 > window.innerWidth - 140;
          const up = r.bottom + 64 > window.innerHeight;
          setTip({ text, sub, x: end ? r.right : r.left + r.width / 2, y: up ? r.top - 8 : r.bottom + 8, side, end, up });
          return;
        }
        setTip({
          text,
          sub,
          x: side === "left" ? r.right + 10 : r.left - 10,
          y: r.top + r.height / 2,
          side,
        });
      };
      const hide = () => setTip(null);
      return { onMouseEnter: show, onMouseLeave: hide, onFocus: (e: FocusEvent<HTMLElement>) => tabbed && show(e), onBlur: hide };
    },
    [side],
  );

  const node = tip
    ? createPortal(
        <div
          className={`rail-tip rail-tip-${tip.side}${tip.end ? " rail-tip-end" : ""}${tip.up ? " rail-tip-up" : ""}`}
          style={{ left: tip.x, top: tip.y }}
          role="tooltip"
        >
          <div className="rail-tip-text">{tip.text}</div>
          {tip.sub && <div className="rail-tip-sub">{tip.sub}</div>}
        </div>,
        document.body,
      )
    : null;

  return { bind, node, clear: () => setTip(null) };
}

// Two letters that tell accounts apart on the rail: words of an alias, or the
// last two digits of a bare id.
export function accountInitials(account: string): string {
  const alias = account.includes(":") ? account.slice(account.indexOf(":") + 1) : account;
  if (/^\d+$/.test(alias)) return alias.slice(-2);
  const words = alias.split(/[^A-Za-z0-9]+/).filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}
