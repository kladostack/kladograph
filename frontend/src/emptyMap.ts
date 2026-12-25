// What the main window shows while the map has nothing to draw. Pure data: App
// reads it, EmptyMap draws it. A loading animation always ends: in the map, in
// an error, or when its time limit runs out.
import type { Notice } from "./notices";
import type { CollectorStatus } from "./types";

// These three are animated.
//  - "loading": the first answer has not arrived.
//  - "collecting": a collection runs and has not written anything yet.
//  - "waiting": the collector has not started its first collection.
// These have ended.
//  - "problem": an error is in the way.
//  - "idle": the collector did not start in time.
//  - "empty": a collection finished and found nothing to draw.
export type EmptyPhase = "loading" | "collecting" | "waiting" | "problem" | "idle" | "empty";

// How long an animation may run with no news. A collection reports its own
// progress and its own failures, so it has no limit.
export const PHASE_LIMIT_MS: Partial<Record<EmptyPhase, number>> = { loading: 45_000, waiting: 120_000 };

// Errors that stop the map from reading anything. Others are the outcome of
// the last collection, which a running one may be about to fix.
const BLOCKING = new Set(["app:graph", "alert:api-unreachable", "alert:database-unreachable", "alert:database-timeout"]);

export function emptyPhase(input: {
  // The view has something to draw.
  drawn: boolean;
  graphLoaded: boolean;
  statusKnown: boolean;
  status: Pick<CollectorStatus, "cycle" | "finishedAt"> | null;
  notices: readonly Pick<Notice, "id" | "level">[];
}): EmptyPhase | null {
  if (input.drawn) return null;
  const errors = input.notices.filter((n) => n.level === "error");
  const running = !!input.status?.cycle;
  if (errors.some((n) => BLOCKING.has(n.id)) || (errors.length > 0 && !running)) return "problem";
  if (!input.graphLoaded || !input.statusKnown) return "loading";
  if (running) return "collecting";
  return input.status && !input.status.finishedAt ? "waiting" : "empty";
}
