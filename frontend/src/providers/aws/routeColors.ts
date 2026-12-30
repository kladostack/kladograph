// Route colours a reader may change in Settings > General: the traffic
// arrows, the VPC peering and Direct Connect highlights and the protected route's sheath. Saved
// in this browser; a colour left unset keeps the theme's own.

import type { RouteColorKey, RouteColors } from "./boardPalette";

export interface RouteColorRow {
  key: RouteColorKey;
  name: string;
  hint: string;
}

export const ROUTE_COLOR_ROWS: readonly RouteColorRow[] = [
  { key: "flowEgress", name: "Egress traffic", hint: "Arrows from a VPC or subnet up to its route table." },
  { key: "flowIngress", name: "Ingress traffic", hint: "Arrows from a route table down to a VPC or subnet." },
  { key: "peerHighlight", name: "VPC peering", hint: "The highlight over a lit VPC peering route." },
  { key: "dxHighlight", name: "Direct Connect", hint: "The highlight over a lit Direct Connect path." },
  { key: "protectSheath", name: "Protected route", hint: "The glowing sheath around a protected route." },
];

// The colour table offered for every route colour.
export const ROUTE_COLOR_TABLE: readonly string[] = [
  "#2563EB", "#0EA5E9", "#14B8A6", "#16A34A", "#3DFF8F", "#84CC16",
  "#EAB308", "#D6B48A", "#A9743F", "#8B5A2B", "#6F4518", "#A16207", "#F97316", "#DC2626",
  "#DB2777", "#A855F7", "#6366F1", "#64748B",
];

const STORAGE_KEY = "kladograph-route-colors";
const HEX = /^#[0-9a-f]{6}$/i;
const KEYS = new Set<string>(ROUTE_COLOR_ROWS.map((r) => r.key));

export function initialRouteColors(): RouteColors {
  try {
    const raw = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}") as Record<string, unknown>;
    const out: RouteColors = {};
    for (const [k, v] of Object.entries(raw)) if (KEYS.has(k) && typeof v === "string" && HEX.test(v)) out[k as RouteColorKey] = v;
    return out;
  } catch {
    return {};
  }
}

export function saveRouteColors(colors: RouteColors): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(colors));
  } catch {
    // Not saved this time; the colours still hold for this visit.
  }
}
