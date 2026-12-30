import type {
  CollectorAccountStatus,
  CollectorAlert,
  CollectorMissingOwner,
  CollectorPendingLogin,
  CollectorStatus,
} from "./types";
import { lacking } from "./alertActions";
import { PROVIDER_ALERT_NOTES } from "./providers/alertNotes";

// Accounts that one sign-in fixes: every account of an SSO session that needs a login.
export interface CollectorLoginGroup {
  ssoSession: string;
  hint: string;
  accounts: CollectorAccountStatus[];
}

// Accounts whose collection lacked the same permissions: one policy fixes them.
export interface CollectorPermissionGroup {
  actions: string[];
  accounts: CollectorAccountStatus[];
}

export interface CollectorProblems {
  // Epoch ms of the collection report the problems come from, if known.
  reportedAt?: number;
  // Seconds between timed collections, when the collector runs on a timer.
  intervalSeconds?: number;
  // Sign-ins the collector started and is waiting for right now.
  pending: CollectorPendingLogin[];
  // Sign-ins that cover several accounts at once.
  logins: CollectorLoginGroup[];
  // Every other account the collector could not open.
  accounts: CollectorAccountStatus[];
  missingOwners: CollectorMissingOwner[];
  // Accounts that were collected, but with some calls refused.
  permissions: CollectorPermissionGroup[];
  // Accounts the collector skipped on purpose: listed, but nothing opens them
  // here (local mode without a profile). A note, not a problem.
  skipped: CollectorAccountStatus[];
  // Accounts, owners, and permission groups above; alerts are counted apart.
  count: number;
  // Critical alerts first, then the warnings, then the informational ones.
  alerts: AlertView[];
  critical: AlertView[];
  info: AlertView[];
}

// What the browser itself knows: the server can report neither of these.
export interface Connection {
  apiDown: boolean;
  streamDown: boolean;
}

export interface AlertView extends CollectorAlert {
  title: string;
  note: string;
  // Epoch ms the alert was reported, when the server knows it.
  at?: number;
}

interface AlertText {
  title: string;
  note: (status: CollectorStatus | null) => string;
}

const since = (status: CollectorStatus | null) =>
  status?.finishedAt ? ` since ${new Date(status.finishedAt).toLocaleString()}` : "";

// "3 hours", "10 minutes", "1 hour 30 minutes": the two largest units.
export function formatInterval(seconds: number): string {
  const units: [number, string][] = [
    [86_400, "day"],
    [3_600, "hour"],
    [60, "minute"],
    [1, "second"],
  ];
  const parts: string[] = [];
  let rest = Math.max(0, Math.round(seconds));
  for (const [size, name] of units) {
    const n = Math.floor(rest / size);
    if (n > 0 && parts.length < 2) parts.push(`${n} ${name}${n === 1 ? "" : "s"}`);
    if (parts.length > 0 && n === 0) break;
    rest -= n * size;
  }
  return parts.join(" ") || "0 seconds";
}

// When the collector tries again: its next timed collection.
export function retryText(intervalSeconds: number | undefined): string {
  return intervalSeconds
    ? `The collector tries again on its next collection, every ${formatInterval(intervalSeconds)}.`
    : "The collector tries again on its next collection.";
}

const retry = (status: CollectorStatus | null) => retryText(status?.intervalSeconds);

// One short note per alert kind, never the underlying error. The operator
// manual's troubleshooting page explains each one; keep the titles in step.
export const ALERT_TEXT: Record<string, AlertText> = {
  "api-unreachable": {
    title: "Map service not responding",
    note: () => "The map cannot reach its service. What is on screen is from the last successful load.",
  },
  "database-unreachable": {
    title: "Database unavailable",
    note: () => "The map service cannot reach its database, so the map cannot load or refresh.",
  },
  "database-timeout": {
    title: "Database not responding in time",
    note: () => "The database is too slow to answer. The map may load slowly or not at all.",
  },
  "live-updates-lost": {
    title: "Live updates stopped",
    note: () => "The map is not receiving changes. It reconnects by itself, or reload the page.",
  },
  "collector-stalled": {
    title: "Collector not reporting",
    note: (status) => {
      const every = status?.intervalSeconds ? `, although one is due every ${formatInterval(status.intervalSeconds)}` : "";
      return `No collection has finished${since(status)} and none is running${every}. The map may be out of date.`;
    },
  },
  "all-accounts-failed": {
    title: "No account collected",
    note: (status) => `The last collection could not open any account. Check the collector's cloud access. ${retry(status)}`,
  },
  "account-list-invalid": {
    title: "Account list problem",
    note: (status) =>
      `The collector's account list is missing, empty, or invalid, so nothing was collected. ${retry(status)}`,
  },
  "scan-not-saved": {
    title: "Collection not saved",
    note: (status) =>
      `Part of the last collection could not be written to the database. The map may be incomplete. ${retry(status)}`,
  },
  "scan-crashed": {
    title: "Collection stopped",
    note: (status) => `The last collection stopped on an internal error. ${retry(status)}`,
  },
  "long-collection": {
    title: "Collecting every account",
    note: (status) => {
      const n = status?.cycle?.accounts ?? 0;
      const which = n > 0 ? `${n} account${n === 1 ? "" : "s"}` : "every listed account";
      const done = n > 0 ? ` ${Math.min(status?.cycle?.done ?? 0, n)} of ${n} done so far.` : "";
      return `The collector is filling the map for ${which}.${done} This takes a few minutes, longer with more accounts. The map fills in account by account.`;
    },
  },
  "one-account-chosen-profile": {
    title: "Only one account collected",
    note: () => "A profile is set and no accounts are listed, so only the account of that profile is collected. To collect more, list the accounts, or clear the profile.",
  },
  "one-account-default-profile": {
    title: "Only one account collected",
    note: () => "The default profile has credentials and no accounts are listed, so only its account is collected. To collect more, list the accounts.",
  },
  "dedicated-connections-not-allowed": {
    title: "Dedicated connections not collected",
    note: (status) =>
      `The collector may not read dedicated connections to your own network. If you have none, acknowledge this note.${lacking(status, "dedicated-connections-not-allowed")}`,
  },
  "dedicated-gateway-unread": {
    title: "Dedicated connection gateway not read",
    note: (status) =>
      `A gateway for dedicated connections exists, but the collector may not read its details.${lacking(status, "dedicated-gateway-unread")}`,
  },
  "waiting-first-scan": {
    title: "Waiting for the first collection",
    note: () => "The collector has not finished its first collection yet. The map fills in once it does.",
  },
};

// Alerts a reader works out at read time, or the browser itself. They carry
// no report time; the browser stamps them when it first sees them.
const LIVE_ALERTS = new Set([
  "api-unreachable",
  "database-unreachable",
  "database-timeout",
  "live-updates-lost",
  "collector-stalled",
  "waiting-first-scan",
]);

// When the collector reported this alert, if it says.
function alertTime(kind: string, status: CollectorStatus | null): number | undefined {
  if (kind === "long-collection") return status?.cycle?.startedAt;
  if (LIVE_ALERTS.has(kind)) return undefined;
  return reportTime(status);
}

export function reportTime(status: CollectorStatus | null): number | undefined {
  return status?.finishedAt || status?.updatedAt || undefined;
}

// "12 of 76" while a cycle runs and has published its progress.
export function cycleProgress(status: CollectorStatus | null): string | null {
  const cycle = status?.cycle;
  if (!cycle || !(cycle.accounts > 0) || cycle.done === undefined) return null;
  return `${Math.min(cycle.done, cycle.accounts)} of ${cycle.accounts}`;
}

const UNKNOWN_ALERT: AlertText = {
  title: "Collector problem",
  note: () => "The collector reported a problem. Check the collector log.",
};

// The alerts to show. With the API down, nothing else it said can be trusted.
export function collectorAlerts(status: CollectorStatus | null, conn: Connection): AlertView[] {
  const raw: CollectorAlert[] = conn.apiDown
    ? [{ kind: "api-unreachable", level: "critical" }]
    : [...(status?.alerts ?? [])];
  if (!conn.apiDown && conn.streamDown) raw.push({ kind: "live-updates-lost", level: "critical" });
  const seen = new Set<string>();
  const views: AlertView[] = [];
  for (const a of raw) {
    if (seen.has(a.kind)) continue;
    seen.add(a.kind);
    const text = ALERT_TEXT[a.kind] ?? UNKNOWN_ALERT;
    const note = PROVIDER_ALERT_NOTES[status?.provider ?? ""]?.[a.kind] ?? text.note;
    views.push({
      kind: a.kind,
      level: a.level === "info" || a.level === "warning" ? a.level : "critical",
      title: text.title,
      note: typeof note === "string" ? note : note(status),
      at: conn.apiDown ? undefined : alertTime(a.kind, status),
    });
  }
  return (["critical", "warning", "info"] as const).flatMap((level) => views.filter((a) => a.level === level));
}

function permissionGroups(accounts: CollectorAccountStatus[]): CollectorPermissionGroup[] {
  const groups = new Map<string, CollectorPermissionGroup>();
  for (const a of accounts) {
    if (!a.missingActions?.length) continue;
    const actions = [...a.missingActions].sort();
    const key = actions.join(",");
    const group = groups.get(key) ?? { actions, accounts: [] };
    group.accounts.push(a);
    groups.set(key, group);
  }
  return [...groups.values()];
}

// What the toolbar warns about: accounts the collector could not open (quiet
// states left out) and shared backbone objects whose owner it could not collect.
export function collectorProblems(
  status: CollectorStatus | null,
  conn: Connection = { apiDown: false, streamDown: false },
): CollectorProblems {
  const warned = (status?.accounts ?? []).filter((a) => a.warn && a.state !== "ok");
  const groups = new Map<string, CollectorLoginGroup>();
  const accounts: CollectorAccountStatus[] = [];
  for (const a of warned) {
    if (a.state === "needs_login" && a.ssoSession) {
      const group = groups.get(a.ssoSession) ?? { ssoSession: a.ssoSession, hint: a.hint, accounts: [] };
      group.accounts.push(a);
      groups.set(a.ssoSession, group);
    } else {
      accounts.push(a);
    }
  }
  const logins = [...groups.values()].sort((a, b) => a.ssoSession.localeCompare(b.ssoSession));
  const missingOwners = status?.missingOwners ?? [];
  const permissions = permissionGroups(status?.accounts ?? []);
  const pending = status?.pendingLogins ?? [];
  const alerts = collectorAlerts(status, conn);
  const skipped = (status?.accounts ?? []).filter((a) => !a.warn && a.state !== "ok" && a.accountId !== "current");
  return {
    reportedAt: conn.apiDown ? undefined : reportTime(status),
    intervalSeconds: status?.intervalSeconds,
    skipped,
    pending,
    logins,
    accounts,
    missingOwners,
    permissions,
    count: warned.length + missingOwners.length + permissions.length,
    alerts,
    critical: alerts.filter((a) => a.level === "critical"),
    info: alerts.filter((a) => a.level === "info"),
  };
}

export const STATE_TEXT: Record<CollectorAccountStatus["state"], string> = {
  ok: "Collected",
  needs_login: "Needs a login",
  denied: "Access denied",
  no_profile: "No credentials configured",
  no_samples: "No sample files",
  failed: "Collection failed",
};

// The tab title while a sign-in is waiting, so it shows from another tab.
export const ATTENTION_PREFIX = "Sign-in needed \u00b7 ";

export function attentionTitle(title: string, active: boolean): string {
  const base = title.startsWith(ATTENTION_PREFIX) ? title.slice(ATTENTION_PREFIX.length) : title;
  return active ? ATTENTION_PREFIX + base : base;
}
