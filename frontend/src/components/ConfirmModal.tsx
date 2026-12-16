import { createPortal } from "react-dom";
import { useEscapeLayer } from "./useEscapeLayer";

interface Props {
  title: string;
  children: React.ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}

// A yes / no question over the whole screen. Escape and the scrim cancel.
export default function ConfirmModal({ title, children, confirmLabel, onConfirm, onCancel }: Props) {
  useEscapeLayer(true, onCancel, { fromInputs: true });
  return createPortal(
    <div className="ipam-modal-scrim" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div className="ipam-modal confirm-modal" role="alertdialog" aria-modal="true" aria-label={title}>
        <header className="ipam-modal-head">
          <h2>{title}</h2>
        </header>
        <div className="confirm-body">{children}</div>
        <footer className="confirm-actions">
          <button type="button" className="sd-btn" onClick={onCancel}>
            Cancel
          </button>
          {/* The default: Enter starts over, as the reader asked. */}
          <button type="button" className="sd-btn sd-btn-primary" autoFocus onClick={onConfirm}>
            {confirmLabel}
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
