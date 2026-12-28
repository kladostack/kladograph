import { createPortal } from "react-dom";

import { STATE_TEXT } from "../collectorStatus";
import { TROUBLESHOOTING_URL } from "../docLinks";
import {
  LEVEL_TEXT,
  NOTICE_LEVELS,
  countByLevel,
  isAcked,
  noticeTime,
  visibleNotices,
  type Notice,
  type NoticeDetail,
  type NoticeLevel,
} from "../notices";
import { NoticeGlyph } from "./NoticeGlyph";
import { useEscapeLayer } from "./useEscapeLayer";

interface Props {
  notices: Notice[];
  acked: ReadonlySet<string>;
  level: NoticeLevel;
  onLevel: (level: NoticeLevel) => void;
  onAcknowledge: (ids: string[]) => void;
  // Opens the window that tags the new accounts of an untagged notice.
  onTagAccounts: (accountIds: string[]) => void;
  // Account id -> display name, from the graph.
  names: ReadonlyMap<string, string>;
  updatedAt: number | null;
  onClose: () => void;
}

function Account({ id, names }: { id: string; names: ReadonlyMap<string, string> }) {
  const name = names.get(id);
  return (
    <span className="cs-account">
      {name && name !== id ? <strong>{name}</strong> : null}
      <span className="cs-id">{id === "current" ? "default credentials" : id}</span>
    </span>
  );
}

function AccountList({ ids, names }: { ids: string[]; names: ReadonlyMap<string, string> }) {
  return (
    <span className="cs-list">
      {ids.map((id, i) => (
        <span key={id}>
          {i > 0 ? ", " : ""}
          <Account id={id} names={names} />
        </span>
      ))}
    </span>
  );
}

function Detail({ detail, names }: { detail: NoticeDetail; names: ReadonlyMap<string, string> }) {
  switch (detail.kind) {
    case "signin": {
      const p = detail.pending;
      return (
        <div className="cs-signin-row">
          <span>
            SSO session <span className="cs-key">{p.ssoSession}</span>
          </span>
          <span>
            code <code className="cs-code">{p.userCode}</code>
          </span>
          <span className="ipam-dim">until {new Date(p.expiresAt).toLocaleTimeString()}</span>
          <a className="cs-signin-link" href={p.url} target="_blank" rel="noreferrer">
            Sign in
          </a>
        </div>
      );
    }
    case "logins":
      return (
        <div className="cs-group">
          <div className="cs-group-head">
            <span>
              SSO session <span className="cs-key">{detail.group.ssoSession}</span>
            </span>
            <code className="cs-hint">{detail.group.hint}</code>
          </div>
          <AccountList ids={detail.group.accounts.map((a) => a.accountId)} names={names} />
        </div>
      );
    case "account":
      return (
        <div className="cs-row">
          <Account id={detail.account.accountId} names={names} />
          <span className="cs-state">{STATE_TEXT[detail.account.state] ?? detail.account.state}</span>
          <code className="cs-hint">{detail.account.hint}</code>
        </div>
      );
    case "owner":
      return (
        <div className="cs-row">
          <span className="cs-key">{detail.owner.tgwId}</span>
          <span>
            owned by <Account id={detail.owner.ownerAccountId} names={names} />
          </span>
          <span className="cs-list">
            shared into <AccountList ids={detail.owner.sharedInto} names={names} />
          </span>
        </div>
      );
    case "permissions":
      return (
        <div className="cs-group">
          <div>
            {detail.group.accounts.length === 1 ? "Account " : "Accounts "}
            <AccountList ids={detail.group.accounts.map((a) => a.accountId)} names={names} />
          </div>
          <div>
            {detail.group.actions.length === 1 ? "Permission " : "Permissions "}
            <code className="cs-hint">{detail.group.actions.join(", ")}</code>
          </div>
        </div>
      );
    case "accounts":
      return (
        <div className="cs-group">
          <AccountList ids={detail.accounts.map((a) => a.accountId)} names={names} />
        </div>
      );
    case "untagged":
      return (
        <div className="cs-group">
          <span className="nt-ids">{detail.accounts.map((a) => a.accountId).join(", ")}</span>
        </div>
      );
  }
}

const EMPTY: Record<NoticeLevel, string> = {
  error: "Nothing is broken.",
  warning: "Every account the collector can open is on the map.",
  info: "No notes.",
};

// Every error, warning, and info in one window, one tab per level. An
// acknowledged info is removed; an acknowledged error or warning stays,
// marked, until its cause is resolved.
export default function NoticesModal({
  notices,
  acked,
  level,
  onLevel,
  onAcknowledge,
  onTagAccounts,
  names,
  updatedAt,
  onClose,
}: Props) {
  useEscapeLayer(true, onClose, { fromInputs: true });

  const counts = countByLevel(notices, acked);
  const shown = visibleNotices(notices, acked).filter((n) => n.level === level);
  const open = shown.filter((n) => !n.sticky && !isAcked(n, acked)).map((n) => n.id);
  const when = updatedAt ? new Date(updatedAt).toLocaleString() : "";

  return createPortal(
    <div className="ipam-modal-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="ipam-modal cs-modal" role="dialog" aria-modal="true" aria-label="Status">
        <header className="ipam-modal-head">
          <div>
            <h2>Status</h2>
            <p className="ipam-dim">
              See the details of any error, warning, or info message in the{" "}
              <a className="doc-link" href={TROUBLESHOOTING_URL} target="_blank" rel="noreferrer">
                troubleshooting guide
              </a>
              .
            </p>
            <p className="ipam-dim">
              {when ? `Last collection report ${when}.` : "No collection report yet."} Errors and warnings stay
              until their cause is resolved.
            </p>
          </div>
          <button type="button" className="ipam-modal-close" aria-label="Close" onClick={onClose}>
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="M5 5l10 10M15 5 5 15" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
          </button>
        </header>
        <div className="nt-tabs" role="tablist">
          {NOTICE_LEVELS.map((l) => (
            <button
              key={l}
              type="button"
              role="tab"
              aria-selected={l === level}
              className={`nt-tab is-${l}${l === level ? " is-active" : ""}`}
              onClick={() => onLevel(l)}
            >
              <NoticeGlyph level={l} />
              {LEVEL_TEXT[l].many}
              <span className="nt-count">{counts[l].open}</span>
            </button>
          ))}
          <span className="nt-tabs-gap" />
          <button
            type="button"
            className="nt-ack-all"
            disabled={open.length === 0}
            onClick={() => onAcknowledge(open)}
          >
            Acknowledge all
          </button>
        </div>
        <div className="ipam-modal-body">
          {shown.length === 0 && <p className="nt-empty ipam-dim">{EMPTY[level]}</p>}
          {shown.map((n) => {
            const done = isAcked(n, acked);
            return (
              <section key={n.id} className={`nt-item is-${n.level}${done ? " is-acked" : ""}`}>
                <div className="nt-item-head">
                  <NoticeGlyph level={n.level} />
                  <div className="nt-item-text">
                    <strong>{n.title}</strong>
                    <span>{n.note}</span>
                    {n.at !== undefined && (
                      <time className="nt-time" dateTime={new Date(n.at).toISOString()}>
                        {noticeTime(n.at)}
                      </time>
                    )}
                  </div>
                  {done ? (
                    <span className="nt-acked">Acknowledged</span>
                  ) : n.sticky ? (
                    <span className="nt-acked">Updates until it ends</span>
                  ) : (
                    <span className="nt-actions">
                      {n.detail?.kind === "untagged" && (
                        <button
                          type="button"
                          className="nt-ack is-primary"
                          onClick={() =>
                            n.detail?.kind === "untagged" && onTagAccounts(n.detail.accounts.map((a) => a.accountId))
                          }
                        >
                          Tag accounts
                        </button>
                      )}
                      <button type="button" className="nt-ack" onClick={() => onAcknowledge([n.id])}>
                        Acknowledge
                      </button>
                    </span>
                  )}
                </div>
                {n.detail && <Detail detail={n.detail} names={names} />}
              </section>
            );
          })}
        </div>
      </div>
    </div>,
    document.body,
  );
}
