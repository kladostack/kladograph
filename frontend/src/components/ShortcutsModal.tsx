import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";

import type { ShortcutGroup } from "../shortcuts";
import { useEscapeLayer } from "./useEscapeLayer";

export const SHORTCUTS_TITLE = "Keyboard and mouse shortcuts";

// The shortcuts window, opened from the left menu or with "?".
export default function ShortcutsModal({ groups, onClose }: { groups: readonly ShortcutGroup[]; onClose: () => void }) {
  useEscapeLayer(true, onClose, { fromInputs: true });

  // Focus moves into the window and back to the opener when it closes.
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    return () => opener?.focus?.();
  }, []);

  return createPortal(
    <div className="ipam-modal-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="ipam-modal docs-modal" role="dialog" aria-modal="true" aria-label={SHORTCUTS_TITLE} tabIndex={-1} ref={ref}>
        <header className="ipam-modal-head">
          <div>
            <h2>{SHORTCUTS_TITLE}</h2>
            <span className="ipam-dim">Keys work while you are not typing in a field.</span>
          </div>
          <button type="button" className="ipam-modal-close" aria-label="Close" onClick={onClose}>
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="M5 5l10 10M15 5 5 15" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
          </button>
        </header>
        <div className="ipam-modal-body docs-body">
          {groups.map((g) => (
            <section key={g.title} aria-label={g.title}>
              <h3>{g.title}</h3>
              <dl className="shortcut-rows">
                {g.rows.map((r) => (
                  <div key={r.name}>
                    <dt>
                      {r.keys.map((k) => (k === "to" ? <span key={k}>to</span> : <kbd key={k}>{k}</kbd>))}
                    </dt>
                    <dd>
                      <span className="doc-link-name">{r.name}</span>
                      <span className="doc-link-hint">{r.text}</span>
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}
