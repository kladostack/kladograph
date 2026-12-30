import type { CollectorStatus } from "./types";

// The permissions an alert names, as the end of its note.
export function lacking(status: CollectorStatus | null, kind: string): string {
  const actions = status?.alerts?.find((a) => a.kind === kind)?.actions ?? [];
  return actions.length > 0 ? ` Missing: ${actions.join(", ")}.` : "";
}
