import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { fetchSettingsAccess } from "../api";
import { DISCLAIMER_URL, LICENSE_URL, NOTICE_URL, RELEASES_URL, RELEASE_NOTES_URL, REPO_URL, type DocLink } from "../docLinks";
import { version } from "../../package.json";
import { goSettings } from "../router";
import { FONTS, type FontId } from "../font";
import { DETAIL_ALPHA_MAX, DETAIL_ALPHA_MIN } from "../detailWindow";
import type { BoardPalette, RouteColorKey, RouteColors } from "../providers/aws/boardPalette";
import { ROUTE_COLOR_ROWS, ROUTE_COLOR_TABLE } from "../providers/aws/routeColors";
import { IPAM_COLOR_DEFAULTS, IPAM_COLOR_ROWS, type IpamColorKey, type IpamColors } from "../ipam/ipamColors";
import type { Theme } from "../theme";
import type { FilterCategory } from "../types";
import type { AccountListItem } from "../providers/aws/graphModel";
import { CategoriesSettings, TagAccountsSettings } from "./FilterSettings";
import Segmented from "./Segmented";
import PoolSettings from "./PoolSettings";
import type { PoolDef } from "../providers/aws/ipamModel";
import DocLinkList from "./DocLinkList";
import { useEscapeLayer } from "./useEscapeLayer";

interface Props {
  // The fragment, for example "settings/accounts/<category>/<tag>".
  route: string;
  theme: Theme;
  onThemeChange: (theme: Theme) => void;
  font: FontId;
  onFontChange: (font: FontId) => void;
  detailAlpha: number;
  onDetailAlphaChange: (alpha: number) => void;
  // Route colours the reader picked, the theme's own for the rest, and the
  // change (null: back to the theme's own).
  routeColors: RouteColors;
  routeColorDefaults: BoardPalette;
  onRouteColorChange: (key: RouteColorKey, color: string | null) => void;
  ipamColors: IpamColors;
  onIpamColorChange: (key: IpamColorKey, color: string | null) => void;
  providerName: string;
  // null until the provider's filters have loaded.
  categories: readonly FilterCategory[] | null;
  accounts: readonly AccountListItem[];
  onSave: (category: FilterCategory) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  // null until the provider's IP pools have loaded.
  pools: readonly PoolDef[] | null;
  onSavePool: (pool: PoolDef) => Promise<void>;
  onDeletePool: (id: string) => Promise<void>;
  onClose: () => void;
}

interface NavItem {
  id: string;
  name: string;
  icon: ReactNode;
}

// Sections of the list, split by a rule. Later settings add a section.
const NAV_SECTIONS: { title?: string; items: NavItem[] }[] = [
  { items: [{ id: "general", name: "General", icon: <SlidersGlyph /> }] },
  {
    title: "Filters",
    items: [
      { id: "categories", name: "Categories and tags", icon: <TagGlyph /> },
      { id: "accounts", name: "Tag accounts", icon: <AccountsGlyph /> },
    ],
  },
  { title: "IPAM", items: [{ id: "ip-pools", name: "IP pools", icon: <PoolGlyph /> }] },
  { items: [{ id: "about", name: "About", icon: <InfoGlyph /> }] },
];

const NAV = NAV_SECTIONS.flatMap((s) => s.items);

export type SettingsAccess = "checking" | "write" | "read";

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea, [tabindex]:not([tabindex="-1"])';

// Settings opens as a window over the current screen. The address gets
// "#settings/<section>"; the map underneath stays loaded at its size.
export default function SettingsDialog({
  route,
  theme,
  onThemeChange,
  font,
  onFontChange,
  detailAlpha,
  onDetailAlphaChange,
  routeColors,
  routeColorDefaults,
  onRouteColorChange,
  ipamColors,
  onIpamColorChange,
  providerName,
  categories,
  accounts,
  onSave,
  onDelete,
  pools,
  onSavePool,
  onDeletePool,
  onClose,
}: Props) {
  const parts = route.split("/").slice(1);
  const sectionId = parts[0] ?? "";
  const section = NAV.find((n) => n.id === sectionId);
  const [access, setAccess] = useState<SettingsAccess>("checking");
  const dialogRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!section) goSettings("settings/general");
  }, [section]);

  useEffect(() => {
    const abort = new AbortController();
    fetchSettingsAccess(abort.signal)
      .then(setAccess)
      // Unknown: let the window work; a refused save reports itself.
      .catch((err: Error) => err.name !== "AbortError" && setAccess("write"));
    return () => abort.abort();
  }, []);

  // Focus moves into the window and back to the opener when it closes.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();
    return () => opener?.focus?.();
  }, []);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [sectionId]);

  // Escape closes from anywhere, including after the focused control was
  // removed (focus then sits on the body). An inner control that used the
  // key (a picker, an edit, a search) marks it handled first.
  useEscapeLayer(true, onClose, { fromInputs: true });

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Tab" || !dialogRef.current) return;
    const items = [...dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent);
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const onBackdrop = (e: MouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget) onClose();
  };

  const canWrite = access !== "read";

  return createPortal(
    <div className="sd-backdrop" onMouseDown={onBackdrop}>
      <div
        className="sd"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sd-title"
        tabIndex={-1}
        ref={dialogRef}
        onKeyDown={onKeyDown}
      >
        <aside className="sd-side">
          <h2 className="sd-title" id="sd-title">
            Settings
          </h2>
          <nav className="sd-nav" aria-label="Settings sections">
            {NAV_SECTIONS.map((s, i) => (
              <div key={s.title ?? i} className="sd-nav-section" role="group" aria-label={s.title}>
                {s.title && <div className="sd-nav-group">{s.title}</div>}
                {s.items.map((n) => (
                  <a
                    key={n.id}
                    href={`#settings/${n.id}`}
                    aria-current={n.id === sectionId ? "page" : undefined}
                    onClick={(e) => {
                      e.preventDefault();
                      goSettings(`settings/${n.id}`);
                    }}
                  >
                    <span className="sd-nav-icon" aria-hidden="true">
                      {n.icon}
                    </span>
                    {n.name}
                  </a>
                ))}
              </div>
            ))}
          </nav>
        </aside>
        <div className="sd-main">
          <button type="button" className="sd-close" aria-label="Close settings" onClick={onClose}>
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="m5.5 5.5 9 9M14.5 5.5l-9 9" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
            </svg>
          </button>
          <div className="sd-scroll" ref={scrollRef}>
            {access === "read" && (
              <div className="sd-banner" role="status">
                You can view settings but not change them. Ask an administrator for settings access.
              </div>
            )}
            {sectionId === "general" && <GeneralSettings
                theme={theme}
                onThemeChange={onThemeChange}
                font={font}
                onFontChange={onFontChange}
                detailAlpha={detailAlpha}
                onDetailAlphaChange={onDetailAlphaChange}
                routeColors={routeColors}
                routeColorDefaults={routeColorDefaults}
                onRouteColorChange={onRouteColorChange}
                ipamColors={ipamColors}
                onIpamColorChange={onIpamColorChange}
              />}
            {sectionId === "categories" && (
              <CategoriesSettings
                providerName={providerName}
                categories={categories}
                accounts={accounts}
                canWrite={canWrite}
                onSave={onSave}
                onDelete={onDelete}
              />
            )}
            {sectionId === "accounts" && (
              <TagAccountsSettings
                categoryId={parts[1] ?? null}
                tagId={parts[2] ?? null}
                categories={categories}
                accounts={accounts}
                canWrite={canWrite}
                onSave={onSave}
              />
            )}
            {sectionId === "ip-pools" && (
              <PoolSettings providerName={providerName} pools={pools} canWrite={canWrite} onSave={onSavePool} onDelete={onDeletePool} />
            )}
            {sectionId === "about" && <AboutSettings />}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function GeneralSettings({
  theme,
  onThemeChange,
  font,
  onFontChange,
  detailAlpha,
  onDetailAlphaChange,
  routeColors,
  routeColorDefaults,
  onRouteColorChange,
  ipamColors,
  onIpamColorChange,
}: {
  theme: Theme;
  onThemeChange: (t: Theme) => void;
  font: FontId;
  onFontChange: (f: FontId) => void;
  detailAlpha: number;
  onDetailAlphaChange: (a: number) => void;
  routeColors: RouteColors;
  routeColorDefaults: BoardPalette;
  onRouteColorChange: (key: RouteColorKey, color: string | null) => void;
  ipamColors: IpamColors;
  onIpamColorChange: (key: IpamColorKey, color: string | null) => void;
}) {
  // The colour row whose colour table is open ("route:<key>" / "ipam:<key>").
  const [openColor, setOpenColor] = useState<string | null>(null);
  return (
    <>
      <h3 className="sd-h">General</h3>
      <section className="sd-group" aria-labelledby="sd-appearance">
        <h4 className="sd-sub" id="sd-appearance">
          Appearance
        </h4>
        <div className="sd-row">
          <div className="sd-row-text">
            <span className="sd-row-name">Theme</span>
            <span className="sd-row-hint">Saved in this browser.</span>
          </div>
          <Segmented
            label="Theme"
            value={theme}
            options={[
              { id: "light", name: "Light" },
              { id: "dark", name: "Dark" },
            ]}
            onChange={(id) => onThemeChange(id as Theme)}
          />
        </div>
        <div className="sd-row">
          <div className="sd-row-text">
            <span className="sd-row-name">Font</span>
            <span className="sd-row-hint">Map and menus. Saved in this browser.</span>
          </div>
          <Segmented
            label="Font"
            value={font}
            options={FONTS.map((f) => ({ id: f.id, name: f.name }))}
            onChange={(id) => onFontChange(id as FontId)}
          />
        </div>
        <div className="sd-row">
          <div className="sd-row-text">
            <label className="sd-row-name" htmlFor="sd-detail-alpha">
              Resource Detail opacity
            </label>
            <span className="sd-row-hint">Background only. Text stays solid. Saved in this browser.</span>
          </div>
          <div className="sd-range">
            <input
              id="sd-detail-alpha"
              type="range"
              min={DETAIL_ALPHA_MIN * 100}
              max={DETAIL_ALPHA_MAX * 100}
              step={5}
              value={Math.round(detailAlpha * 100)}
              onChange={(e) => onDetailAlphaChange(Number(e.target.value) / 100)}
            />
            <output htmlFor="sd-detail-alpha">{Math.round(detailAlpha * 100)}%</output>
          </div>
        </div>
      </section>
      <section className="sd-group" aria-labelledby="sd-route-colors">
        <h4 className="sd-sub" id="sd-route-colors">
          Route colours
        </h4>
        {ROUTE_COLOR_ROWS.map((row) => (
          <ColorRow
            key={row.key}
            id={`rc-${row.key}`}
            name={row.name}
            hint={row.hint}
            current={routeColors[row.key] ?? routeColorDefaults[row.key]}
            custom={!!routeColors[row.key]}
            open={openColor === `route:${row.key}`}
            onToggle={() => setOpenColor(openColor === `route:${row.key}` ? null : `route:${row.key}`)}
            onPick={(c) => onRouteColorChange(row.key, c)}
          />
        ))}
      </section>
      <section className="sd-group" aria-labelledby="sd-ipam-colors">
        <h4 className="sd-sub" id="sd-ipam-colors">
          IPAM colours
        </h4>
        {IPAM_COLOR_ROWS.map((row) => (
          <ColorRow
            key={row.key}
            id={`ic-${row.key}`}
            name={row.name}
            hint={row.hint}
            current={ipamColors[row.key] ?? IPAM_COLOR_DEFAULTS[theme][row.key]}
            custom={!!ipamColors[row.key]}
            open={openColor === `ipam:${row.key}`}
            onToggle={() => setOpenColor(openColor === `ipam:${row.key}` ? null : `ipam:${row.key}`)}
            onPick={(c) => onIpamColorChange(row.key, c)}
          />
        ))}
      </section>
    </>
  );
}

// One colour setting: its name, a Default button once changed, the current
// colour, and the colour table under it while open.
function ColorRow({
  id,
  name,
  hint,
  current,
  custom,
  open,
  onToggle,
  onPick,
}: {
  id: string;
  name: string;
  hint: string;
  current: string;
  custom: boolean;
  open: boolean;
  onToggle: () => void;
  onPick: (color: string | null) => void;
}) {
  return (
    <div className="sd-color-row">
      <div className="sd-row">
        <div className="sd-row-text">
          <span className="sd-row-name" id={`sd-${id}`}>
            {name}
          </span>
          <span className="sd-row-hint">{hint} Saved in this browser.</span>
        </div>
        <div className="sd-color-pick">
          {custom && (
            <button type="button" className="sd-btn" onClick={() => onPick(null)}>
              Default
            </button>
          )}
          <button
            type="button"
            className="sd-color-current"
            aria-expanded={open}
            aria-labelledby={`sd-${id}`}
            title={current}
            style={{ background: current }}
            onClick={onToggle}
          />
        </div>
      </div>
      {open && (
        <div className="sd-color-table" role="radiogroup" aria-labelledby={`sd-${id}`}>
          {ROUTE_COLOR_TABLE.map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={current.toLowerCase() === c.toLowerCase()}
              aria-label={c}
              title={c}
              className="sd-color-cell"
              style={{ background: c }}
              onClick={() => onPick(c)}
            />
          ))}
          <label className="sd-color-custom" title="Custom colour">
            <input type="color" value={/^#[0-9a-f]{6}$/i.test(current) ? current : "#000000"} onChange={(e) => onPick(e.target.value)} />
            Custom
          </label>
        </div>
      )}
    </div>
  );
}

const RELEASE_LINKS: DocLink[] = [
  { name: "Release notes", text: "What each release changed, and what a version number tells you.", url: RELEASE_NOTES_URL },
  { name: "All releases", text: "Every published version, on GitHub.", url: RELEASES_URL },
  { name: "Source code", text: "The project's repository, and where to report a problem.", url: REPO_URL },
];

const LEGAL_LINKS: DocLink[] = [
  { name: "License", text: "Apache License 2.0.", url: LICENSE_URL },
  { name: "Warranty and liability", text: "Sections 7 and 8 of the license.", url: DISCLAIMER_URL },
  { name: "Third-party notices", text: "Other projects' work included here, and its licenses.", url: NOTICE_URL },
];

function AboutSettings() {
  return (
    <>
      <h3 className="sd-h">About</h3>
      <div className="about-head">
        <img src="/logo.svg" alt="" />
        <div>
          <strong>Kladograph</strong>
          <span className="sd-hint">Version {version}</span>
        </div>
      </div>
      <p className="sd-lead">
        A live map of your cloud network. A collector reads the network resources of your accounts, and the map shows
        what they are, how they connect, and what exposes or protects them. It only reads from your cloud accounts and
        never changes them.
      </p>
      <section className="sd-group" aria-labelledby="sd-about-releases">
        <h4 className="sd-sub" id="sd-about-releases">
          Releases
        </h4>
        <DocLinkList links={RELEASE_LINKS} />
      </section>
      <section className="sd-group" aria-labelledby="sd-about-legal">
        <h4 className="sd-sub" id="sd-about-legal">
          License and disclaimer
        </h4>
        <p className="sd-lead">
          The software is provided as is, without warranty of any kind. You are responsible for how you use it. Its
          contributors are not liable for misuse or for damage that results from using it, as set out in the license.
        </p>
        <DocLinkList links={LEGAL_LINKS} />
      </section>
    </>
  );
}

function InfoGlyph() {
  return (
    <svg viewBox="0 0 20 20">
      <circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <path d="M10 9.25v4.25" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="10" cy="6.5" r="1" fill="currentColor" />
    </svg>
  );
}

function SlidersGlyph() {
  return (
    <svg viewBox="0 0 20 20">
      <path d="M3.5 6h7M14.5 6h2M3.5 14h2M9.5 14h7" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="12.5" cy="6" r="2" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="7.5" cy="14" r="2" fill="none" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  );
}

// A block split into used and free cells.
function PoolGlyph() {
  return (
    <svg viewBox="0 0 20 20">
      <rect x="3" y="3" width="14" height="14" rx="2" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <path d="M3 10h14M10 3v14" stroke="currentColor" strokeWidth="1.6" />
      <rect x="4" y="4" width="5.2" height="5.2" fill="currentColor" />
    </svg>
  );
}

function TagGlyph() {
  return (
    <svg viewBox="0 0 20 20">
      <path
        d="M3.5 4.75v4.4c0 .4.16.78.44 1.06l6.1 6.1a1.5 1.5 0 0 0 2.12 0l4.15-4.15a1.5 1.5 0 0 0 0-2.12l-6.1-6.1a1.5 1.5 0 0 0-1.06-.44h-4.4c-.69 0-1.25.56-1.25 1.25Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <circle cx="7" cy="7.25" r="1.3" fill="currentColor" />
    </svg>
  );
}

function AccountsGlyph() {
  return (
    <svg viewBox="0 0 20 20">
      <rect x="2.75" y="4.25" width="9.5" height="7" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <path d="M7.75 13.75v1.5c0 .55.45 1 1 1h7.5c.55 0 1-.45 1-1v-5.5c0-.55-.45-1-1-1h-1.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M5.5 7.75h4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}
