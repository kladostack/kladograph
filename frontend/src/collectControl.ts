import type { CollectorStatus } from "./types";

export type Schedule = "auto" | "manual";

// What the toolbar's collection control shows, from the status and the
// viewer's settings access. Pure, so the states are tested without a DOM.
export interface CollectState {
  mode: Schedule;
  // Auto needs an interval set at install.
  canAuto: boolean;
  canSwitch: boolean;
  canCollect: boolean;
  // Collect now asked for and not picked up by a cycle yet.
  requested: boolean;
  running: boolean;
  intervalText: string | null;
  // Why the control is disabled, for its tooltip.
  why: string | null;
}

export function intervalText(seconds: number | null | undefined): string | null {
  if (!seconds) return null;
  const units: [number, string][] = [
    [604_800, "w"],
    [86_400, "d"],
    [3_600, "h"],
    [60, "min"],
  ];
  for (const [size, unit] of units) {
    if (seconds % size === 0) return `${seconds / size} ${unit}`;
  }
  return `${seconds} s`;
}

export function collectState(status: CollectorStatus | null, canWrite: boolean, pending = false): CollectState {
  const interval = status?.schedule?.intervalSeconds ?? status?.intervalSeconds ?? null;
  const mode: Schedule = status?.schedule?.mode ?? (interval === 0 ? "manual" : "auto");
  const running = Boolean(status?.cycle);
  const requestedAt = status?.requestedAt ?? 0;
  const startedAt = status?.cycle?.startedAt ?? 0;
  const lastFinished = status?.finishedAt ?? 0;
  // A request is picked up once a cycle starts after it, or one finished after it.
  const requested = pending || (requestedAt > 0 && requestedAt > startedAt && requestedAt > lastFinished);
  const canAuto = interval !== 0;
  const reachable = status !== null;
  let why: string | null = null;
  if (!reachable) why = "The collector status is not available";
  else if (!canWrite) why = "Settings are read only on this install";
  return {
    mode,
    canAuto,
    canSwitch: reachable && canWrite,
    canCollect: reachable && canWrite && mode === "manual" && !requested,
    requested,
    running,
    intervalText: intervalText(interval),
    why,
  };
}
