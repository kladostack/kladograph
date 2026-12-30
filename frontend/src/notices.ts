import { retryText, type AlertView, type CollectorLoginGroup, type CollectorPermissionGroup, type CollectorProblems } from "./collectorStatus";
import type { CollectorAccountStatus, CollectorMissingOwner, CollectorPendingLogin } from "./types";

// Everything the toolbar's Notices button counts. An error stops the map from
// loading or staying current, a warning leaves part of it missing, and an
// info is a note.
export type NoticeLevel = "error" | "warning" | "info";
export const NOTICE_LEVELS: NoticeLevel[] = ["error", "warning", "info"];

export const LEVEL_TEXT: Record<NoticeLevel, { one: string; many: string }> = {
  error: { one: "Error", many: "Errors" },
  warning: { one: "Warning", many: "Warnings" },
  info: { one: "Info", many: "Info" },
};

export type NoticeDetail =
  | { kind: "signin"; pending: CollectorPendingLogin }
  | { kind: "logins"; group: CollectorLoginGroup }
  | { kind: "account"; account: CollectorAccountStatus }
  | { kind: "owner"; owner: CollectorMissingOwner }
  | { kind: "permissions"; group: CollectorPermissionGroup }
  | { kind: "accounts"; accounts: CollectorAccountStatus[] }
  | { kind: "untagged"; accounts: UntaggedAccount[] };

// A new account with no tag in some categories in use, by category name.
export interface UntaggedAccount {
  accountId: string;
  categories: string[];
}

export const UNTAGGED_NOTICE = "untagged:";

export interface Notice {
  // Stable while the cause is the same, so an acknowledgement sticks to it.
  // A changed cause is a new id, and counts again.
  id: string;
  level: NoticeLevel;
  title: string;
  note: string;
  detail?: NoticeDetail;
  // Epoch ms it was reported: the collector's time when it has one, else
  // when this browser first saw it (stampNotices).
  at?: number;
  // Not acknowledgeable: it updates in place until its cause ends.
  sticky?: boolean;
}

// Notices that describe something still running and update in place.
const STICKY_ALERTS = new Set(["long-collection"]);

// Problems the map met loading its own data. Not collector problems.
export interface AppIssues {
  graph: boolean;
  // The first load has had no answer for too long.
  slow: boolean;
  filters: boolean;
  pools: boolean;
  // The schedule switch or Collect now was refused or did not arrive.
  collect: boolean;
}

export const NO_APP_ISSUES: AppIssues = { graph: false, slow: false, filters: false, pools: false, collect: false };

// A failed load is a consequence of these; their own notice says why.
const ROOT_CAUSES = new Set(["api-unreachable", "database-unreachable", "database-timeout"]);
// Collector alerts that leave the map working but missing something.
const WARNING_ALERTS = new Set(["live-updates-lost"]);

function alertNotice(a: AlertView): Notice {
  const level: NoticeLevel = a.level !== "critical" ? a.level : WARNING_ALERTS.has(a.kind) ? "warning" : "error";
  return {
    id: `alert:${a.kind}`,
    level,
    title: a.title,
    note: a.note,
    at: a.at,
    sticky: STICKY_ALERTS.has(a.kind) || undefined,
  };
}

export function buildNotices(
  problems: CollectorProblems,
  app: AppIssues = NO_APP_ISSUES,
  untagged: readonly UntaggedAccount[] = [],
): Notice[] {
  const notices: Notice[] = problems.alerts.map(alertNotice);
  const at = problems.reportedAt;
  const rootCause = problems.alerts.some((a) => ROOT_CAUSES.has(a.kind));
  if (!rootCause) {
    if (app.graph) {
      notices.push({
        id: "app:graph",
        level: "error",
        title: "Map could not load",
        note: "The network map could not be loaded. The map tries again every 30 seconds.",
      });
    }
    if (app.slow && !app.graph) {
      notices.push({
        id: "app:slow",
        level: "error",
        title: "Map is not loading",
        note: "The map service or its database has not answered yet. The map appears as soon as they do.",
      });
    }
    if (app.collect) {
      notices.push({
        id: "app:collect",
        level: "warning",
        title: "Collection request failed",
        note: "The schedule switch or Collect now did not reach the collector settings. Try again.",
      });
    }
    if (app.filters) {
      notices.push({
        id: "app:filters",
        level: "warning",
        title: "Filters unavailable",
        note: "The saved account filters could not be loaded, so the map shows every account.",
      });
    }
    if (app.pools) {
      notices.push({
        id: "app:pools",
        level: "warning",
        title: "IP pools unavailable",
        note: "The saved IP pools could not be loaded, so IPAM uses the private address ranges.",
      });
    }
  }
  for (const p of problems.pending) {
    notices.push({
      id: `signin:${p.ssoSession}:${p.userCode}`,
      level: "warning",
      title: "Sign-in needed",
      note: "The collector is waiting for you to sign in. It continues once you approve, or when the time runs out.",
      detail: { kind: "signin", pending: p },
      at,
    });
  }
  for (const g of problems.logins) {
    const n = g.accounts.length;
    notices.push({
      id: `login:${g.ssoSession}:${g.accounts.map((a) => a.accountId).join(",")}`,
      level: "warning",
      title: `SSO session needs a login`,
      note: `${n} ${n === 1 ? "account" : "accounts"} could not be read until someone signs in to this session.`,
      detail: { kind: "logins", group: g },
      at,
    });
  }
  for (const a of problems.accounts) {
    notices.push({
      id: `account:${a.accountId}:${a.state}`,
      level: "warning",
      title: "Account not collected",
      note: `The collector could not open this account. ${retryText(problems.intervalSeconds)}`,
      detail: { kind: "account", account: a },
      at,
    });
  }
  for (const m of problems.missingOwners) {
    notices.push({
      id: `owner:${m.tgwId}:${m.ownerAccountId}`,
      level: "warning",
      title: "Shared Transit Gateway without its owner",
      note: "Only the owner account can read its route tables, so routes through it are missing.",
      detail: { kind: "owner", owner: m },
      at,
    });
  }
  for (const g of problems.permissions) {
    const one = g.accounts.length === 1;
    const single = g.actions.length === 1;
    notices.push({
      id: `permission:${g.actions.join(",")}:${g.accounts.map((a) => a.accountId).join(",")}`,
      level: "warning",
      title: single ? "Missing permission" : "Missing permissions",
      note:
        `The collector's role in ${one ? "this account" : "these accounts"} lacks the ${single ? "permission" : "permissions"} below. ` +
        `What ${single ? "it reads" : "they read"} is missing from the map or out of date. ` +
        `Add ${single ? "it" : "them"} to the role. ${retryText(problems.intervalSeconds)}`,
      detail: { kind: "permissions", group: g },
      at,
    });
  }
  if (problems.skipped.length > 0) {
    const n = problems.skipped.length;
    notices.push({
      id: `skipped:${problems.skipped.map((a) => a.accountId).join(",")}`,
      level: "info",
      title: "Accounts skipped",
      note: `${n} ${n === 1 ? "account is" : "accounts are"} in the account list, but no profile on this machine opens ${n === 1 ? "it" : "them"}.`,
      detail: { kind: "accounts", accounts: problems.skipped },
      at,
    });
  }
  if (untagged.length > 0) {
    const n = untagged.length;
    notices.push({
      id: `${UNTAGGED_NOTICE}${untagged.map((a) => a.accountId).join(",")}`,
      level: "info",
      title: "New accounts without tags",
      note:
        `${n} new ${n === 1 ? "account is added and has" : "accounts are added and have"} no tag. ` +
        'Click on "Tag accounts" to tag them or click on Acknowledge to ignore the message.',
      detail: { kind: "untagged", accounts: [...untagged] },
    });
  }
  return notices;
}

// Give every notice a time. One without a reported time keeps the time this
// browser first saw it. `seen` remembers those and forgets notices that are gone.
export function stampNotices(notices: Notice[], seen: Map<string, number>, now: number): Notice[] {
  const live = new Set(notices.map((n) => n.id));
  for (const id of [...seen.keys()]) if (!live.has(id)) seen.delete(id);
  return notices.map((n) => {
    if (n.at !== undefined) return n;
    if (!seen.has(n.id)) seen.set(n.id, now);
    return { ...n, at: seen.get(n.id) };
  });
}

// The reader's local date and time.
export function noticeTime(at: number): string {
  return new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" });
}

// A sticky notice never counts as acknowledged.
export function isAcked(n: Notice, acked: ReadonlySet<string>): boolean {
  return !n.sticky && acked.has(n.id);
}

export interface LevelCount {
  total: number;
  // What the field shows: the notices nobody acknowledged yet.
  open: number;
}

// The tab the Notices button opens: the most severe level with an open notice.
export function firstOpenLevel(counts: Record<NoticeLevel, number>): NoticeLevel {
  return NOTICE_LEVELS.find((level) => counts[level] > 0) ?? "error";
}

export function countByLevel(notices: Notice[], acked: ReadonlySet<string>): Record<NoticeLevel, LevelCount> {
  const counts = { error: { total: 0, open: 0 }, warning: { total: 0, open: 0 }, info: { total: 0, open: 0 } };
  for (const n of visibleNotices(notices, acked)) {
    counts[n.level].total += 1;
    if (!isAcked(n, acked)) counts[n.level].open += 1;
  }
  return counts;
}

// An acknowledged info is gone. An acknowledged error or warning stays
// listed, after the open ones, until its cause is resolved.
export function visibleNotices(notices: Notice[], acked: ReadonlySet<string>): Notice[] {
  const shown = notices.filter((n) => !(n.level === "info" && isAcked(n, acked)));
  return [...shown.filter((n) => !isAcked(n, acked)), ...shown.filter((n) => isAcked(n, acked))];
}

// Drop acknowledgements of notices that are gone, so the same problem
// coming back later counts again. Returns the same set when nothing changed.
export function pruneAcks(acked: ReadonlySet<string>, notices: Notice[]): ReadonlySet<string> {
  const live = new Set(notices.map((n) => n.id));
  const next = new Set([...acked].filter((id) => live.has(id)));
  return next.size === acked.size ? acked : next;
}

const ACK_KEY = "kladograph-acknowledged";

export function loadAcks(provider: string): Set<string> {
  try {
    const raw = window.localStorage.getItem(`${ACK_KEY}:${provider}`);
    const ids = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

export function saveAcks(provider: string, acked: ReadonlySet<string>): void {
  try {
    window.localStorage.setItem(`${ACK_KEY}:${provider}`, JSON.stringify([...acked]));
  } catch {
    // Private window or blocked storage: acknowledgements last for this page only.
  }
}
