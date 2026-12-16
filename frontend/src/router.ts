// Settings is a window over the map, addressed by the URL fragment:
// "#settings/<section>[/...]". The path stays the map's, so the map never
// reloads; opening adds one history entry, so Back closes the window.
import { useSyncExternalStore } from "react";

const listeners = new Set<() => void>();

function readHash(): string {
  return decodeURIComponent(window.location.hash.replace(/^#/, ""));
}

let current = readHash();
// True while the open window has its own history entry to go back over.
let pushed = false;

function emit() {
  current = readHash();
  listeners.forEach((fn) => fn());
}

window.addEventListener("hashchange", emit);
window.addEventListener("popstate", () => {
  pushed = false;
  emit();
});

function hashUrl(route: string): string {
  return `${window.location.pathname}${window.location.search}#${route}`;
}

export function useHashRoute(): string {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => current,
  );
}

export function isSettingsRoute(route: string): boolean {
  return route === "settings" || route.startsWith("settings/");
}

export function openSettings(route = "settings/general"): void {
  if (isSettingsRoute(current)) {
    goSettings(route);
    return;
  }
  window.history.pushState(null, "", hashUrl(route));
  pushed = true;
  emit();
}

// Moving inside the window replaces the entry: Back still closes it.
export function goSettings(route: string): void {
  if (route === current) return;
  window.history.replaceState(null, "", hashUrl(route));
  emit();
}

export function closeSettings(): void {
  if (pushed) {
    pushed = false;
    window.history.back();
    return;
  }
  // Opened from a pasted link: drop the fragment without leaving the page.
  window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
  emit();
}
