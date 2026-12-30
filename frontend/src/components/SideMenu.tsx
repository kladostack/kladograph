import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from "react";
import {
  UNTAGGED_COLOR,
  UNTAGGED_ID,
  UNTAGGED_NAME,
  categoryInUse,
  tagColor,
  untaggedIds,
  type FilterSelection,
} from "../filters";
import { PROVIDERS, type ProviderId } from "../providers";
import type { FilterCategory } from "../types";
import { topologyModesFor, type TopologyMode } from "../topology";
import { BookGlyph, KeyboardGlyph, LegendGlyph } from "./glyphs";
import { useRailTip } from "./panelChrome";
import { Tag } from "./FilterSettings";
import { SHORTCUTS_TITLE } from "./ShortcutsModal";

export type MenuSection = "provider" | "topology" | "filter";

interface Props {
  provider: ProviderId;
  onProviderChange: (id: ProviderId) => void;
  topologyMode: TopologyMode;
  onTopologyModeChange: (mode: TopologyMode) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  filters: readonly FilterCategory[];
  // Every account on the map: what each category's Untagged counts from.
  accountIds: readonly string[];
  filterSelection: FilterSelection;
  onFilterSelectionChange: (selection: FilterSelection) => void;
  // Shared-tier accounts left by the filter, of all of them. null: no filter.
  filterSummary: { shown: number; total: number } | null;
  onManageFilters: () => void;
  // The map manual, on the dynamic map only. Its window opens beside the icon.
  legend?: { open: boolean; onToggle: () => void; buttonRef: Ref<HTMLButtonElement> };
  // The documentation window, over the whole screen.
  onOpenDocs: () => void;
  onOpenShortcuts: () => void;
  // Settings is its own page (/settings/...), not a pane of this menu.
  onOpenSettings: () => void;
}

const TITLES: Record<MenuSection, string> = {
  provider: "Cloud provider",
  topology: "Layout",
  filter: "Filter",
};

const MODE_HINTS: Record<TopologyMode, string> = {
  dynamic: "Expandable map, laid out around the transit gateways",
  static: "One account at a time, down to its subnets",
  ipam: "Address pools, VPC ranges and free space",
};

// Left menu. The icon column never changes size, so the canvas is never
// resized by it: a pane unfolds OVER the canvas, next to its icon, only as
// tall as its fields, and folds away with its arrow (or the icon again).
export default function SideMenu({
  provider,
  onProviderChange,
  topologyMode,
  onTopologyModeChange,
  open,
  onOpenChange,
  filters,
  accountIds,
  filterSelection,
  onFilterSelectionChange,
  filterSummary,
  onManageFilters,
  legend,
  onOpenDocs,
  onOpenShortcuts,
  onOpenSettings,
}: Props) {
  const [section, setSection] = useState<MenuSection>("provider");
  const [closing, setClosing] = useState(false);
  const [top, setTop] = useState(0);
  // The flyout's top is level with its icon, so the icon reads as its tab.
  const [attached, setAttached] = useState(true);
  const asideRef = useRef<HTMLElement>(null);
  const flyRef = useRef<HTMLDivElement>(null);
  const iconRefs = useRef<Partial<Record<MenuSection, HTMLButtonElement | null>>>({});
  const closeTimer = useRef<number | undefined>(undefined);
  const leaveTimer = useRef<number | undefined>(undefined);
  const tip = useRailTip("left");
  const providerName = PROVIDERS.find((p) => p.id === provider)?.name ?? provider;
  const modes = topologyModesFor(provider);
  const modeName = modes.find((m) => m.id === topologyMode)?.name ?? topologyMode;

  // Lined up with its icon, then moved up as far as needed to stay inside
  // the window; it follows its own height as the fields change.
  useLayoutEffect(() => {
    const fly = flyRef.current;
    const aside = asideRef.current;
    if (!open || !fly || !aside) return;
    const place = () => {
      const iconTop = iconRefs.current[section]?.offsetTop ?? 0;
      const room = aside.clientHeight - fly.offsetHeight - 8;
      const next = Math.max(8, Math.min(iconTop, room));
      setTop(next);
      setAttached(next === iconTop);
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(fly);
    ro.observe(aside);
    return () => ro.disconnect();
  }, [open, section]);

  useEffect(
    () => () => {
      window.clearTimeout(closeTimer.current);
      window.clearTimeout(leaveTimer.current);
    },
    [],
  );

  // A click anywhere but the open card folds it: the canvas, the toolbar,
  // the icon column. A pane icon closes it through its own click (below).
  const closeRef = useRef<() => void>(() => {});
  closeRef.current = () => {
    if (!closing) close();
  };
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      if (target && (flyRef.current?.contains(target) || target.closest("[data-menu-section]"))) return;
      closeRef.current();
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  }, [open]);

  // Opening takes a click; leaving the menu (icons + card) folds it after a
  // short grace. An open native <select> list is outside the DOM, so a
  // focused select in the card keeps it open.
  const onMenuLeave = () => {
    window.clearTimeout(leaveTimer.current);
    if (!open) return;
    leaveTimer.current = window.setTimeout(() => {
      const active = document.activeElement;
      if (active instanceof HTMLSelectElement && flyRef.current?.contains(active)) return;
      closeRef.current();
    }, 250);
  };
  const onMenuEnter = () => window.clearTimeout(leaveTimer.current);

  // Folds the pane up, then removes it.
  function close() {
    tip.clear();
    window.clearTimeout(leaveTimer.current);
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      onOpenChange(false);
      return;
    }
    setClosing(true);
    window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => {
      setClosing(false);
      onOpenChange(false);
    }, 170);
  }

  // While a pane is open, any icon only closes it; the next click opens.
  function pick(next: MenuSection) {
    tip.clear();
    if (open) {
      if (!closing) close();
      return;
    }
    window.clearTimeout(closeTimer.current);
    setClosing(false);
    setSection(next);
    onOpenChange(true);
  }

  const onFlyoutKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    close();
    iconRefs.current[section]?.focus();
  };

  function iconButton(id: MenuSection, glyph: ReactNode, sub?: string, flagged = false) {
    const active = open && section === id;
    return (
      <button
        type="button"
        ref={(el) => {
          iconRefs.current[id] = el;
        }}
        data-menu-section={id}
        className={`rail-btn menu-btn${active ? (closing ? " is-active" : " is-attached") : ""}${flagged ? " has-flag" : ""}`}
        aria-label={TITLES[id]}
        aria-expanded={active}
        onClick={(e) => {
          e.stopPropagation();
          pick(id);
        }}
        {...tip.bind(TITLES[id], sub)}
      >
        {glyph}
      </button>
    );
  }

  return (
    <aside
      className={`sidebar collapsed${open ? " has-flyout" : ""}`}
      ref={asideRef}
      onMouseLeave={onMenuLeave}
      onMouseEnter={onMenuEnter}
    >
      <nav className="menu-icons" aria-label="Map menu">
        {iconButton("provider", <CloudGlyph />, providerName)}
        {iconButton("topology", <TopologyGlyph mode={topologyMode} />, modeName)}
        {iconButton(
          "filter",
          <FilterGlyph />,
          filterSummary ? `Filtered tier: ${filterSummary.shown} of ${filterSummary.total} accounts` : undefined,
          !!filterSummary,
        )}
        <div className="menu-spacer" />
        {legend && (
          <button
            type="button"
            ref={legend.buttonRef}
            className="rail-btn menu-btn legend-btn"
            aria-label="Legend"
            aria-expanded={legend.open}
            onClick={(e) => {
              e.stopPropagation();
              tip.clear();
              legend.onToggle();
            }}
            {...tip.bind("Legend", "What every line, colour and object means")}
          >
            <LegendGlyph />
          </button>
        )}
        <button
          type="button"
          className="rail-btn menu-btn"
          aria-label={SHORTCUTS_TITLE}
          onClick={(e) => {
            e.stopPropagation();
            tip.clear();
            onOpenShortcuts();
          }}
          {...tip.bind(SHORTCUTS_TITLE)}
        >
          <KeyboardGlyph />
        </button>
        <button
          type="button"
          className="rail-btn menu-btn"
          aria-label="Documentation"
          onClick={(e) => {
            e.stopPropagation();
            tip.clear();
            onOpenDocs();
          }}
          {...tip.bind("Documentation")}
        >
          <BookGlyph />
        </button>
        <button
          type="button"
          className="rail-btn menu-btn"
          aria-label="Settings"
          onClick={(e) => {
            e.stopPropagation();
            tip.clear();
            onOpenSettings();
          }}
          {...tip.bind("Settings")}
        >
          <SettingsGlyph />
        </button>
      </nav>
      {open && (
        <div
          className={`menu-flyout${closing ? " is-closing" : ""}${attached ? " is-attached" : ""}`}
          ref={flyRef}
          key={section}
          style={{ top }}
          role="dialog"
          aria-label={TITLES[section]}
          onKeyDown={onFlyoutKey}
        >
          {/* The whole title bar folds the card, like its arrow. */}
          <div className="flyout-head" onClick={close} title="Close">
            <span className="panel-title">{TITLES[section]}</span>
            <button
              type="button"
              className="flyout-close"
              aria-label={`Close ${TITLES[section]}`}
              onClick={(e) => {
                e.stopPropagation();
                close();
              }}
            >
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <path d="M12 5 7 10l5 5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          </div>
          <div className="flyout-body">
            {section === "provider" && (
              <ChoiceList
                name="provider"
                value={provider}
                options={PROVIDERS.map((p) => ({ id: p.id, name: p.name, available: p.available }))}
                onChange={(id) => onProviderChange(id as ProviderId)}
              />
            )}
            {section === "topology" && (
              <ChoiceList
                name="topology"
                value={topologyMode}
                options={modes.map((m) => ({ ...m, hint: MODE_HINTS[m.id] }))}
                onChange={(id) => onTopologyModeChange(id as TopologyMode)}
              />
            )}
            {section === "filter" && (
              <FilterPane
                filters={filters}
                accountIds={accountIds}
                selection={filterSelection}
                onChange={onFilterSelectionChange}
                summary={filterSummary}
                onManage={onManageFilters}
              />
            )}
          </div>
        </div>
      )}
      {tip.node}
    </aside>
  );
}

// Each category is a group of checkboxes. Values in one category widen the
// set (OR); ticking in a second category narrows it (AND).
function FilterPane({
  filters,
  accountIds,
  selection,
  onChange,
  summary,
  onManage,
}: {
  filters: readonly FilterCategory[];
  accountIds: readonly string[];
  selection: FilterSelection;
  onChange: (selection: FilterSelection) => void;
  summary: { shown: number; total: number } | null;
  onManage: () => void;
}) {
  // Every category starts folded; the pane remembers what was opened while
  // it stays open.
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  if (!filters.length) {
    return (
      <div className="filter-empty">
        <p className="menu-empty">
          No custom filters yet. Create categories such as Environment or Function, then pick which accounts belong
          to each value.
        </p>
        <button type="button" className="menu-btn-text" onClick={onManage}>
          Create a filter
        </button>
      </div>
    );
  }
  const setOpen = (catId: string, open: boolean) => {
    const next = new Set(expanded);
    if (open) next.add(catId);
    else next.delete(catId);
    setExpanded(next);
  };
  const clearCategory = (catId: string) => {
    const next = { ...selection };
    delete next[catId];
    onChange(next);
  };
  const toggle = (catId: string, valueId: string) => {
    const cur = new Set(selection[catId] ?? []);
    if (cur.has(valueId)) cur.delete(valueId);
    else cur.add(valueId);
    const next = { ...selection };
    if (cur.size) next[catId] = [...cur].sort();
    else delete next[catId];
    onChange(next);
  };
  return (
    <div className="filter-pane">
      <div className={`filter-summary${summary && summary.shown === 0 ? " is-warn" : ""}`} role="status">
        {summary
          ? summary.shown === 0
            ? "No account in the filtered tiers matches. The filtered tiers are empty."
            : `Filtered tier: ${summary.shown} of ${summary.total} accounts`
          : "Showing every account. Tick a value to narrow the shared transit gateway tier."}
      </div>
      {filters.map((cat) => {
        const ticked = (selection[cat.id] ?? []).length;
        const isOpen = expanded.has(cat.id);
        // A category in use also lists its derived Untagged tag, last.
        const inUse = categoryInUse(cat);
        const choices = cat.values.length + (inUse ? 1 : 0);
        const bodyId = `fgroup-${cat.id}`;
        return (
        <div key={cat.id} className={`fgroup${isOpen ? " is-open" : ""}${ticked ? " is-active" : ""}`}>
          <div className="fgroup-head">
            {/* Ticked only while this category filters the map; a click then
                clears it. Unticked, it opens the group to pick a tag. */}
            <input
              type="checkbox"
              checked={ticked > 0}
              aria-label={ticked ? `Clear the ${cat.name} filter` : `Pick a ${cat.name} tag`}
              onChange={() => (ticked ? clearCategory(cat.id) : setOpen(cat.id, true))}
            />
            <button
              type="button"
              className="fgroup-toggle"
              aria-expanded={isOpen}
              aria-controls={bodyId}
              onClick={() => setOpen(cat.id, !isOpen)}
            >
              <span className="fgroup-name">{cat.name}</span>
              <span className="fgroup-meta">
                {ticked ? `${ticked} of ${choices}` : choices}
              </span>
              <svg className="fgroup-chevron" viewBox="0 0 20 20" aria-hidden="true">
                <path d="m6 8 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          </div>
          <div className="fgroup-body" id={bodyId}>
          <div className="fgroup-inner">
          {cat.values.length === 0 && <p className="menu-empty">No tags yet.</p>}
          <div className="choice-list">
            {cat.values.map((v, i) => {
              const on = (selection[cat.id] ?? []).includes(v.id);
              return (
                <label key={v.id} className={`choice choice-check${on ? " is-on" : ""}`}>
                  <input type="checkbox" checked={on} onChange={() => toggle(cat.id, v.id)} />
                  <span className="choice-text">
                    <Tag color={tagColor(v, i)} size="sm">
                      {v.name}
                    </Tag>
                  </span>
                  <span className="choice-count">{v.accountIds.length}</span>
                </label>
              );
            })}
            {inUse && (() => {
              const on = (selection[cat.id] ?? []).includes(UNTAGGED_ID);
              return (
                <label
                  className={`choice choice-check is-untagged${on ? " is-on" : ""}`}
                  title={`Accounts on the map with no tag in ${cat.name}`}
                >
                  <input type="checkbox" checked={on} onChange={() => toggle(cat.id, UNTAGGED_ID)} />
                  <span className="choice-text">
                    <Tag color={UNTAGGED_COLOR} size="sm">
                      {UNTAGGED_NAME}
                    </Tag>
                  </span>
                  <span className="choice-count">{untaggedIds(cat, accountIds).length}</span>
                </label>
              );
            })()}
          </div>
          </div>
          </div>
        </div>
        );
      })}
      <div className="filter-actions">
        <button type="button" className="menu-btn-text" disabled={!summary} onClick={() => onChange({})}>
          Clear filters
        </button>
        <button type="button" className="menu-btn-text" onClick={onManage}>
          Edit filters
        </button>
      </div>
    </div>
  );
}

interface Choice {
  id: string;
  name: string;
  available: boolean;
  hint?: string;
}

function ChoiceList({
  name,
  value,
  options,
  onChange,
}: {
  name: string;
  value: string;
  options: Choice[];
  onChange: (id: string) => void;
}) {
  return (
    <div className="choice-list" role="radiogroup" aria-label={TITLES[name as MenuSection]}>
      {options.map((o) => (
        <label key={o.id} className={`choice${o.id === value ? " is-on" : ""}${o.available ? "" : " is-off"}`}>
          <input
            type="radio"
            name={name}
            value={o.id}
            checked={o.id === value}
            disabled={!o.available}
            onChange={() => onChange(o.id)}
          />
          <span className="choice-text">
            <span className="choice-name">{o.name}</span>
            {o.hint && <span className="choice-hint">{o.hint}</span>}
          </span>
          {!o.available && <span className="choice-soon">Soon</span>}
        </label>
      ))}
    </div>
  );
}

function CloudGlyph() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <path
        d="M6 15.5h8.25a3.25 3.25 0 0 0 .4-6.48A4.75 4.75 0 0 0 5.6 8.1 3.7 3.7 0 0 0 6 15.5Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
    </svg>
  );
}

// Reads the current mode with the menu closed: a hub with its spokes for the
// dynamic map, a left-to-right tree for the account tree, a range bar for IPAM.
function TopologyGlyph({ mode }: { mode: TopologyMode }) {
  if (mode === "ipam") {
    return (
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <rect x="1.75" y="6.5" width="16.5" height="7" rx="1.4" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <rect x="3.5" y="8.25" width="4.5" height="3.5" rx="0.6" fill="currentColor" />
        <rect x="9.25" y="8.25" width="2.75" height="3.5" rx="0.6" fill="currentColor" />
        <path d="M1.75 16.5h16.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    );
  }
  if (mode === "static") {
    return (
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <rect x="1.75" y="8" width="6" height="4" rx="1.2" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <rect x="12.25" y="2.25" width="6" height="3.5" rx="1.2" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <rect x="12.25" y="8.25" width="6" height="3.5" rx="1.2" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <rect x="12.25" y="14.25" width="6" height="3.5" rx="1.2" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path
          d="M7.75 10h4.5M10 10V5.5a1.5 1.5 0 0 1 1.5-1.5h.75M10 10v4.5a1.5 1.5 0 0 0 1.5 1.5h.75"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <path d="M7.8 7.8 4.9 4.9M12.2 7.8l2.9-2.9M7.8 12.2l-2.9 2.9M12.2 12.2l2.9 2.9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <circle cx="10" cy="10" r="3.1" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="10" cy="10" r="1.1" fill="currentColor" />
      <circle cx="3.75" cy="3.75" r="1.9" fill="currentColor" />
      <circle cx="16.25" cy="3.75" r="1.9" fill="currentColor" />
      <circle cx="3.75" cy="16.25" r="1.9" fill="currentColor" />
      <circle cx="16.25" cy="16.25" r="1.9" fill="currentColor" />
    </svg>
  );
}

function FilterGlyph() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <path d="M3 4.5h14l-5.25 6.25v4.75l-3.5-1.75v-3L3 4.5Z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  );
}

function SettingsGlyph() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <path
        d="M16.07 8.30 L16.15 8.65 L18.09 8.68 L18.09 11.32 L16.15 11.35 L16.07 11.70 L15.49 13.09 L15.31 13.40 L16.66 14.79 L14.79 16.66 L13.40 15.31 L13.09 15.49 L11.70 16.07 L11.35 16.15 L11.32 18.09 L8.68 18.09 L8.65 16.15 L8.30 16.07 L6.91 15.49 L6.60 15.31 L5.21 16.66 L3.34 14.79 L4.69 13.40 L4.51 13.09 L3.93 11.70 L3.85 11.35 L1.91 11.32 L1.91 8.68 L3.85 8.65 L3.93 8.30 L4.51 6.91 L4.69 6.60 L3.34 5.21 L5.21 3.34 L6.60 4.69 L6.91 4.51 L8.30 3.93 L8.65 3.85 L8.68 1.91 L11.32 1.91 L11.35 3.85 L11.70 3.93 L13.09 4.51 L13.40 4.69 L14.79 3.34 L16.66 5.21 L15.31 6.60 L15.49 6.91 Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <circle cx="10" cy="10" r="2.6" fill="none" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}
