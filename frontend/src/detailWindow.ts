// How opaque the docked detail window's glass is, 0.4 to 1. Its text stays
// solid. The shell reads it from `--detail-alpha` on the root element.

// Its docked width until the reader drags it. The map keeps this much clear
// where an object must not lie under the window.
export const DETAIL_DOCK_W = 380;

// Where the reader put the docked window, as offsets from the canvas's
// top-right corner. It is measured from the right, so a width drag on its left
// edge leaves it in place.
export interface DetailPlace {
  right: number;
  top: number;
}

export interface Box {
  w: number;
  h: number;
}

// The left menu's icon column, which the moved window never covers.
export const MENU_COLUMN_W = 56;
// The height a moved window always has room for: its rolled bar, or a readout
// worth reading. Below that it moves up instead of getting shorter.
export const DETAIL_ROLLED_H = 67;
export const DETAIL_OPEN_MIN_H = 240;
// Dropped this close to the canvas's top-right corner, as a share of the
// canvas, the window goes back to its original place.
export const DETAIL_SNAP = 0.03;

export function keepInCanvas(p: DetailPlace, size: Box, canvas: Box): DetailPlace {
  const within = (v: number, max: number) => Math.round(Math.max(0, Math.min(v, max)));
  return { right: within(p.right, canvas.w - size.w), top: within(p.top, canvas.h - size.h) };
}

export function isNearHome(p: DetailPlace, canvas: Box): boolean {
  return p.right <= canvas.w * DETAIL_SNAP && p.top <= canvas.h * DETAIL_SNAP;
}

// Kept until the page is reloaded, also across a view with no detail window.
let detailPlace: DetailPlace | null = null;

export function lastDetailPlace(): DetailPlace | null {
  return detailPlace;
}

export function rememberDetailPlace(place: DetailPlace | null): void {
  detailPlace = place;
}

export const DETAIL_ALPHA_DEFAULT = 0.75;
export const DETAIL_ALPHA_MIN = 0.4;
export const DETAIL_ALPHA_MAX = 1;

const STORAGE_KEY = "kladograph-detail-alpha";

function clamp(v: number): number {
  return Math.min(DETAIL_ALPHA_MAX, Math.max(DETAIL_ALPHA_MIN, v));
}

export function initialDetailAlpha(): number {
  try {
    const saved = Number(window.localStorage.getItem(STORAGE_KEY));
    if (Number.isFinite(saved) && saved > 0) return clamp(saved);
  } catch {
    // Storage can be blocked; the default applies.
  }
  return DETAIL_ALPHA_DEFAULT;
}

export function applyDetailAlpha(alpha: number, remember = true): void {
  const value = clamp(alpha);
  document.documentElement.style.setProperty("--detail-alpha", String(value));
  if (!remember) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, String(value));
  } catch {
    // Not saved this time; the value still holds for this visit.
  }
}

// Rolled up or down is the reader's choice alone, kept across refreshes and
// restarts. Rolled up until they first roll it down.
const ROLLED_KEY = "kladograph-detail-rolled";

export function initialDetailRolled(): boolean {
  try {
    return window.localStorage.getItem(ROLLED_KEY) !== "0";
  } catch {
    return true;
  }
}

export function saveDetailRolled(rolled: boolean): void {
  try {
    window.localStorage.setItem(ROLLED_KEY, rolled ? "1" : "0");
  } catch {
    // Not saved this time; the window still keeps it for this visit.
  }
}

// Whether the map manual is open, kept the same way. Closed until first opened.
const MANUAL_ROLLED_KEY = "kladograph-manual-rolled";

export function initialManualOpen(): boolean {
  try {
    return window.localStorage.getItem(MANUAL_ROLLED_KEY) === "0";
  } catch {
    return false;
  }
}

export function saveManualOpen(open: boolean): void {
  try {
    window.localStorage.setItem(MANUAL_ROLLED_KEY, open ? "0" : "1");
  } catch {
    // Not saved this time; the manual still keeps it for this visit.
  }
}
