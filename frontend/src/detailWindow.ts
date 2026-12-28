// How opaque the docked detail window's glass is, 0.4 to 1. Its text stays
// solid. The shell reads it from `--detail-alpha` on the root element.

// Its docked width until the reader drags it. The map keeps this much clear
// where an object must not lie under the window.
export const DETAIL_DOCK_W = 380;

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

// The map manual's roll, kept the same way. Rolled up until first opened.
const MANUAL_ROLLED_KEY = "kladograph-manual-rolled";

export function initialManualRolled(): boolean {
  try {
    return window.localStorage.getItem(MANUAL_ROLLED_KEY) !== "0";
  } catch {
    return true;
  }
}

export function saveManualRolled(rolled: boolean): void {
  try {
    window.localStorage.setItem(MANUAL_ROLLED_KEY, rolled ? "1" : "0");
  } catch {
    // Not saved this time; the manual still keeps it for this visit.
  }
}
