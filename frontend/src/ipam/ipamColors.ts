// IPAM colours a reader may change in Settings > General: the address map,
// a used range in IP mode, and the fill behind a percentage. Saved in this
// browser; a colour left unset keeps the theme's own (the CSS tokens).

import type { Theme } from "../theme";

export type IpamColorKey = "heat" | "range" | "subnet" | "usage";
export type IpamColors = Partial<Record<IpamColorKey, string>>;

export interface IpamColorRow {
  key: IpamColorKey;
  name: string;
  hint: string;
  cssVar: string;
}

export const IPAM_COLOR_ROWS: readonly IpamColorRow[] = [
  { key: "heat", name: "Address map", hint: "The heatmap colour; its density is the share in use.", cssVar: "--ipam-heat" },
  { key: "range", name: "Used range", hint: "A VPC range in IP mode, and its kind.", cssVar: "--ipam-range" },
  { key: "subnet", name: "Subnet", hint: "A subnet in IP mode, and its kind.", cssVar: "--ipam-subnet" },
  { key: "usage", name: "Usage bar", hint: "The fill behind a percentage in use.", cssVar: "--ipam-usage" },
];

// The theme defaults; they match the tokens in index.css.
export const IPAM_COLOR_DEFAULTS: Record<Theme, Record<IpamColorKey, string>> = {
  light: { heat: "#1d4ed8", range: "#7c3aed", subnet: "#2563eb", usage: "#f97316" },
  dark: { heat: "#60a5fa", range: "#a78bfa", subnet: "#60a5fa", usage: "#fb923c" },
};

const STORAGE_KEY = "kladograph-ipam-colors";
const HEX = /^#[0-9a-f]{6}$/i;
const KEYS = new Set<string>(IPAM_COLOR_ROWS.map((r) => r.key));

export function initialIpamColors(): IpamColors {
  try {
    const raw = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}") as Record<string, unknown>;
    const out: IpamColors = {};
    for (const [k, v] of Object.entries(raw)) if (KEYS.has(k) && typeof v === "string" && HEX.test(v)) out[k as IpamColorKey] = v;
    return out;
  } catch {
    return {};
  }
}

export function saveIpamColors(colors: IpamColors): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(colors));
  } catch {
    // Not saved this time; the colours still hold for this visit.
  }
}

// A picked colour overrides its token on the root for both themes.
export function applyIpamColors(colors: IpamColors, root: HTMLElement = document.documentElement): void {
  for (const row of IPAM_COLOR_ROWS) {
    const c = colors[row.key];
    if (c) root.style.setProperty(row.cssVar, c);
    else root.style.removeProperty(row.cssVar);
  }
}
