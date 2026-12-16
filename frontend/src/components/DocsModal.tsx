import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";

import { DOC_SECTIONS } from "../docLinks";
import DocLinkList from "./DocLinkList";
import { useEscapeLayer } from "./useEscapeLayer";

// The documentation window: the important pages, grouped, each with one line
// on what it answers.
export default function DocsModal({ onClose }: { onClose: () => void }) {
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
      <div className="ipam-modal docs-modal" role="dialog" aria-modal="true" aria-label="Documentation" tabIndex={-1} ref={ref}>
        <header className="ipam-modal-head">
          <div>
            <h2>Documentation</h2>
            <span className="ipam-dim">Each page opens in a new tab.</span>
          </div>
          <button type="button" className="ipam-modal-close" aria-label="Close" onClick={onClose}>
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="M5 5l10 10M15 5 5 15" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
          </button>
        </header>
        <div className="ipam-modal-body docs-body">
          {DOC_SECTIONS.map((s) => (
            <section key={s.title} aria-label={s.title}>
              <h3>{s.title}</h3>
              <DocLinkList links={s.links} />
            </section>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}
