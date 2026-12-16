import { useState } from "react";

import { TAG_COLORS } from "../../filters";
import type { TagColor } from "../../types";

// Pieces every IPAM mode uses.

function hash(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) >>> 0;
  return h;
}

// One palette colour per account, the same one every time.
// Slate is left out: it reads as free space on the address grid.
const ACCOUNT_COLORS = TAG_COLORS.filter((c) => c !== "slate");

export function accountColor(accountId: string): TagColor {
  return ACCOUNT_COLORS[hash(accountId) % ACCOUNT_COLORS.length];
}

export function pct(n: number): string {
  if (n > 0 && n < 0.01) return "<1%";
  return `${Math.round(n * 100)}%`;
}

export function Bar({ used, color, warn }: { used: number; color?: TagColor; warn?: boolean }) {
  return (
    <span className={`ipam-bar${warn ? " is-warn" : ""}`} aria-hidden="true">
      <span style={{ width: `${Math.min(100, Math.max(used > 0 ? 2 : 0, used * 100))}%`, background: color ? `var(--tag-${color}-line)` : undefined }} />
    </span>
  );
}

export function matches(text: string, tokens: string[]): boolean {
  if (tokens.length === 0) return false;
  const t = text.toLowerCase();
  return tokens.some((k) => t.includes(k));
}

function copy(text: string) {
  void navigator.clipboard?.writeText(text).catch(() => undefined);
}

export function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="ipam-copy"
      onClick={(e) => {
        e.stopPropagation();
        copy(text);
        setDone(true);
        window.setTimeout(() => setDone(false), 1200);
      }}
      title={`Copy ${text}`}
    >
      {done ? "copied" : "copy"}
    </button>
  );
}

// One colour, its density the share in use: none when empty, darkest when full.
export function heat(use: number): string | undefined {
  if (use <= 0) return undefined;
  return `color-mix(in srgb, var(--ipam-heat) ${Math.round(14 + 86 * Math.min(1, use))}%, transparent)`;
}

// A used share as a bar with its number inside: the fill is the share, in
// the usage colour (`--ipam-usage`, Settings > General).
export function PctBar({ value, title }: { value: number; title?: string }) {
  const v = Math.max(0, Math.min(1, value));
  return (
    <span className="ipam-pct" title={title}>
      <span className="ipam-pct-fill" style={{ width: `${v * 100}%` }} aria-hidden="true" />
      <span className="ipam-pct-text">{pct(v)}</span>
    </span>
  );
}

// One colour per region, the same in every IPAM mode: regions in name order
// take the palette in turn (red is left out, it reads as an overlap).
const REGION_COLORS = TAG_COLORS.filter((c) => c !== "red");

export function regionColors(regions: Iterable<string>): Map<string, TagColor> {
  const names = Array.from(new Set(Array.from(regions).filter(Boolean))).sort();
  return new Map(names.map((r, i) => [r, REGION_COLORS[i % REGION_COLORS.length]]));
}

export function RegionTag({ region, colors }: { region: string; colors: ReadonlyMap<string, TagColor> }) {
  if (!region) return null;
  const c = colors.get(region) ?? "slate";
  return (
    <span className="ipam-region" style={{ color: `var(--tag-${c}-text)`, background: `var(--tag-${c}-bg)`, borderColor: `var(--tag-${c}-line)` }}>
      {region}
    </span>
  );
}
