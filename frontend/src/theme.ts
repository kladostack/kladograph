// Light or dark. The shell reads it from CSS tokens on `:root[data-theme]`;
// the map reads it from its provider's palette.

export type Theme = "light" | "dark";

const STORAGE_KEY = "kladograph-theme";

// The viewer's saved choice, else what the system prefers.
export function initialTheme(): Theme {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // Storage can be blocked; the system preference still applies.
  }
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function applyTheme(theme: Theme, remember = true): void {
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
  if (!remember) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // Not saved this time; the toggle still works for this visit.
  }
}
