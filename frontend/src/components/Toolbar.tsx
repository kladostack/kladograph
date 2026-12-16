import { useEffect, type ReactNode } from "react";
import type { Theme } from "../theme";
import { useRailTip } from "./panelChrome";
import { FitGlyph } from "./FitGlyph";
import { firstOpenLevel, LEVEL_TEXT, NOTICE_LEVELS, type NoticeLevel } from "../notices";

export interface SyncLabel {
  // On the label, e.g. "Collecting 3/12" or "Syncing".
  text: string;
  // The tooltip's reason, e.g. "Collecting accounts, 3 of 12 done".
  reason: string;
}

interface Props {
  // Backbone search; absent in views that have no backbone to focus.
  search?: ReactNode;
  onShowAll?: () => void;
  canShowAll: boolean;
  canCollapseAll?: boolean;
  canFit: boolean;
  onCollapseAll: () => void;
  onFit: () => void;
  // The collection control (Auto | Manual, Collect now).
  collect?: ReactNode;
  // Unacknowledged notices per level. A click opens the status window.
  counts?: Record<NoticeLevel, number>;
  // A sign-in the collector waits for: the Notices button pulses.
  urgentWarning?: boolean;
  onNotices?: (level: NoticeLevel) => void;
  // The green status label: a collection running, or the map syncing.
  sync?: SyncLabel | null;
  theme: Theme;
  onThemeChange: (theme: Theme) => void;
}

const STROKE = { fill: "none", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round", strokeLinejoin: "round" } as const;

// Chevrons folding onto the centre line.
function CollapseGlyph() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <path d="M3.5 10h13" {...STROKE} />
      <path d="M6.5 2.5 10 6l3.5-3.5M6.5 17.5 10 14l3.5 3.5" {...STROKE} />
    </svg>
  );
}

// A bell: the notices button.
function BellGlyph() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <path d="M5.2 13.5V9a4.8 4.8 0 0 1 9.6 0v4.5l1.4 1.8H3.8Z" {...STROKE} />
      <path d="M8.2 17a1.9 1.9 0 0 0 3.6 0" {...STROKE} />
    </svg>
  );
}

function RefreshGlyph() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <path d="M16.25 10a6.25 6.25 0 1 1-1.83-4.42" {...STROKE} />
      <path d="M15.25 2.75v3.5h-3.5" {...STROKE} />
    </svg>
  );
}

// A crescent: switch to dark.
export function MoonGlyph() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <path d="M16.2 12.4A6.6 6.6 0 0 1 7.6 3.8a6.6 6.6 0 1 0 8.6 8.6Z" {...STROKE} />
    </svg>
  );
}

// A sun: switch to light.
export function SunGlyph() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <circle cx="10" cy="10" r="3.4" {...STROKE} />
      <path d="M10 2.2v1.9M10 15.9v1.9M2.2 10h1.9M15.9 10h1.9M4.5 4.5l1.35 1.35M14.15 14.15l1.35 1.35M4.5 15.5l1.35-1.35M14.15 5.85l1.35-1.35" {...STROKE} />
    </svg>
  );
}

export default function Toolbar({
  search,
  onShowAll,
  canShowAll,
  canCollapseAll = true,
  canFit,
  onCollapseAll,
  onFit,
  collect,
  counts,
  urgentWarning = false,
  onNotices,
  sync = null,
  theme,
  onThemeChange,
}: Props) {
  const dark = theme === "dark";
  const tip = useRailTip("below");
  const { clear } = tip;
  // The indicator goes away under a still pointer: its tooltip goes with it.
  useEffect(() => {
    if (!sync) clear();
  }, [sync, clear]);

  function iconButton(label: string, glyph: ReactNode, onClick: () => void, enabled = true, sub?: string) {
    return (
      <button
        type="button"
        className="tb-icon"
        aria-label={label}
        disabled={!enabled}
        onClick={() => {
          tip.clear();
          onClick();
        }}
        {...tip.bind(label, sub)}
      >
        {glyph}
      </button>
    );
  }

  return (
    <header className="toolbar">
      <div className="tb-cell brand">
        <img className="brand-mark" src="/logo.svg" alt="" />
        <span className="brand-name">Kladograph</span>
      </div>

      {search && (
        <div className="tb-cell tb-search">
          {search}
          <button className="tb-btn" onClick={onShowAll} disabled={!canShowAll}>
            Show all
          </button>
        </div>
      )}

      <div className="tb-cell button-group">
        {iconButton("Collapse all", <CollapseGlyph />, onCollapseAll, canCollapseAll)}
        {iconButton("Fit to screen", <FitGlyph />, onFit, canFit)}
        <span className="tb-sep" aria-hidden="true" />
        <button
          type="button"
          className="tb-icon"
          aria-label="Dark mode"
          aria-pressed={dark}
          onClick={() => {
            tip.clear();
            onThemeChange(dark ? "light" : "dark");
          }}
          {...tip.bind(dark ? "Light mode" : "Dark mode")}
        >
          {dark ? <SunGlyph /> : <MoonGlyph />}
        </button>
      </div>

      {collect}

      {(sync || (counts && onNotices)) && (
        <div className="tb-cell tb-notices">
          {sync && (
            <span className="tb-sync" role="status" aria-label={`${sync.text}: ${sync.reason}`} {...tip.bind(sync.text, sync.reason)}>
              <RefreshGlyph />
              <span className="tb-sync-text">{sync.text}</span>
            </span>
          )}
          {counts && onNotices && (
            <button
              type="button"
              className={`tb-notices-btn${urgentWarning ? " is-urgent" : ""}`}
              aria-label={`Notices: ${NOTICE_LEVELS.map((l) => `${counts[l]} ${counts[l] === 1 ? LEVEL_TEXT[l].one : LEVEL_TEXT[l].many}`).join(", ")}`}
              onClick={() => {
                tip.clear();
                onNotices(firstOpenLevel(counts));
              }}
              {...tip.bind(
                "Notices",
                urgentWarning
                  ? "The collector is waiting for you to sign in"
                  : NOTICE_LEVELS.map((l) => `${counts[l]} ${(counts[l] === 1 ? LEVEL_TEXT[l].one : LEVEL_TEXT[l].many).toLowerCase()}`).join(", "),
              )}
            >
              <BellGlyph />
              <span className="tb-notices-name">Notices</span>
              {NOTICE_LEVELS.map((level) => (
                <span key={level} className={`tb-notice-count is-${level}${counts[level] > 0 ? " has-open" : ""}`}>
                  {counts[level]}
                </span>
              ))}
            </button>
          )}
        </div>
      )}
      {tip.node}
    </header>
  );
}
