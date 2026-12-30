import assert from "node:assert/strict";
import { test } from "node:test";

import { collectorProblems } from "./collectorStatus.ts";
import { buildNotices, countByLevel, firstOpenLevel, isAcked, NO_APP_ISSUES, pruneAcks, stampNotices, visibleNotices } from "./notices.ts";
import type { CollectorStatus } from "./types.ts";

const status = (over: Partial<CollectorStatus> = {}): CollectorStatus => ({
  provider: "aws",
  updatedAt: 1,
  accounts: [],
  missingOwners: [],
  ...over,
});

const notices = (s: CollectorStatus, conn = { apiDown: false, streamDown: false }, app = { graph: false, filters: false, pools: false, collect: false }) =>
  buildNotices(collectorProblems(s, conn), app);

test("a Direct Connect alert is an info or a warning that can be acknowledged", () => {
  const n = notices(
    status({
      alerts: [
        { kind: "dedicated-connections-not-allowed", level: "info" },
        { kind: "dedicated-gateway-unread", level: "warning" },
      ],
    }),
  );
  assert.deepEqual(n.map((x) => x.level).sort(), ["info", "warning"]);
  const acked = new Set(n.map((x) => x.id));
  assert.ok(n.every((x) => isAcked(x, acked)));
});

test("each source lands on its level", () => {
  const n = notices(
    status({
      alerts: [
        { kind: "scan-crashed", level: "critical" },
        { kind: "waiting-first-scan", level: "info" },
      ],
      accounts: [
        { accountId: "111111111111", state: "denied", hint: "", source: "", warn: true },
        { accountId: "222222222222", state: "no_profile", hint: "", source: "", warn: false },
      ],
      missingOwners: [{ tgwId: "tgw-1", ownerAccountId: "333333333333", sharedInto: ["111111111111"] }],
    }),
    { apiDown: false, streamDown: true },
    { graph: false, filters: true, pools: false, collect: false },
  );
  const by = (level: string) => n.filter((x) => x.level === level).map((x) => x.id);
  assert.deepEqual(by("error"), ["alert:scan-crashed"]);
  assert.deepEqual(by("warning"), [
    "alert:live-updates-lost",
    "app:filters",
    "account:111111111111:denied",
    "owner:tgw-1:333333333333",
  ]);
  assert.deepEqual(by("info"), ["alert:waiting-first-scan", "skipped:222222222222"]);
});

test("a failed load is not listed when the API or database is the cause", () => {
  const n = notices(status({ alerts: [{ kind: "database-unreachable", level: "critical" }] }), undefined, {
    graph: true,
    filters: true,
    pools: true,
  });
  assert.deepEqual(n.map((x) => x.id), ["alert:database-unreachable"]);
});

test("acknowledging lowers the count; an info goes, an error stays listed", () => {
  const n = notices(status({ alerts: [{ kind: "scan-crashed", level: "critical" }, { kind: "waiting-first-scan", level: "info" }] }));
  const acked = new Set(["alert:scan-crashed", "alert:waiting-first-scan"]);
  const c = countByLevel(n, acked);
  assert.deepEqual(c.error, { total: 1, open: 0 });
  assert.deepEqual(c.info, { total: 0, open: 0 });
  assert.deepEqual(visibleNotices(n, acked).map((x) => x.id), ["alert:scan-crashed"]);
});

test("open notices come before acknowledged ones", () => {
  const n = notices(status({ alerts: [{ kind: "scan-crashed", level: "critical" }, { kind: "scan-not-saved", level: "critical" }] }));
  assert.deepEqual(visibleNotices(n, new Set(["alert:scan-crashed"])).map((x) => x.id), ["alert:scan-not-saved", "alert:scan-crashed"]);
});

test("a resolved notice loses its acknowledgement, so it counts again when it returns", () => {
  const before = notices(status({ alerts: [{ kind: "scan-crashed", level: "critical" }] }));
  const acked = new Set(["alert:scan-crashed"]);
  assert.equal(pruneAcks(acked, before), acked);
  const after = notices(status());
  assert.equal(pruneAcks(acked, after).size, 0);
});

test("an account whose state changes is a new warning", () => {
  const a = (state: "denied" | "failed") =>
    notices(status({ accounts: [{ accountId: "111111111111", state, hint: "", source: "", warn: true }] }))[0].id;
  assert.notEqual(a("denied"), a("failed"));
});

test("a long collection is one info, with the account count in its note", () => {
  const s = status({ cycle: { startedAt: 1, accounts: 12, longRun: true }, alerts: [{ kind: "long-collection", level: "info" }] });
  const n = notices(s);
  const long = n.find((x) => x.id.includes("long-collection"));
  assert.ok(long);
  assert.equal(long.level, "info");
  assert.match(long.note, /12 accounts/);
});

test("new untagged accounts are one info notice keyed by the accounts", () => {
  const n = buildNotices(collectorProblems(status(), { apiDown: false, streamDown: false }), undefined, [
    { accountId: "111111111111", categories: ["Team"] },
    { accountId: "222222222222", categories: ["Environment", "Team"] },
  ]);
  assert.equal(n.length, 1);
  assert.equal(n[0].level, "info");
  assert.equal(n[0].id, "untagged:111111111111,222222222222");
  assert.equal(
    n[0].note,
    '2 new accounts are added and have no tag. Click on "Tag accounts" to tag them or click on Acknowledge to ignore the message.',
  );
});

test("a long collection shows its progress, its start time, and cannot be acknowledged", () => {
  const s = status({
    cycle: { startedAt: 1_700_000_000_000, accounts: 76, done: 12, longRun: true },
    alerts: [{ kind: "long-collection", level: "info" }],
  });
  const long = notices(s).find((x) => x.id === "alert:long-collection");
  assert.ok(long);
  assert.match(long.note, /12 of 76 done/);
  assert.equal(long.at, 1_700_000_000_000);
  assert.equal(long.sticky, true);
  const acked = new Set([long.id]);
  assert.deepEqual(visibleNotices([long], acked), [long]);
  assert.equal(countByLevel([long], acked).info.open, 1);
});

test("collector notices carry the report time; others keep the time first seen", () => {
  const s = status({
    finishedAt: 5000,
    accounts: [{ accountId: "111111111111", state: "denied", hint: "", source: "", warn: true }],
  });
  const seen = new Map<string, number>();
  const first = stampNotices(notices(s, { apiDown: false, streamDown: true }), seen, 9000);
  assert.equal(first.find((n) => n.id.startsWith("account:"))?.at, 5000);
  assert.equal(first.find((n) => n.id === "alert:live-updates-lost")?.at, 9000);
  const later = stampNotices(notices(s, { apiDown: false, streamDown: true }), seen, 20000);
  assert.equal(later.find((n) => n.id === "alert:live-updates-lost")?.at, 9000);
  stampNotices(notices(s), seen, 30000);
  assert.equal(seen.has("alert:live-updates-lost"), false);
});

test("the Notices button opens the most severe level with something open", () => {
  assert.equal(firstOpenLevel({ error: 2, warning: 1, info: 2 }), "error");
  assert.equal(firstOpenLevel({ error: 0, warning: 1, info: 2 }), "warning");
  assert.equal(firstOpenLevel({ error: 0, warning: 0, info: 2 }), "info");
  assert.equal(firstOpenLevel({ error: 0, warning: 0, info: 0 }), "error");
});

test("a failed collection request is a warning", () => {
  const list = notices(status(), undefined, { graph: false, filters: false, pools: false, collect: true });
  assert.equal(list.find((n) => n.id === "app:collect")?.level, "warning");
});

test("a first load with no answer is an error, unless its cause is already listed", () => {
  const slow = { ...NO_APP_ISSUES, slow: true };
  const ids = (list: { id: string; level: string }[]) => list.map((n) => `${n.level}:${n.id}`);
  assert.deepEqual(ids(buildNotices(collectorProblems(null), slow)), ["error:app:slow"]);
  assert.deepEqual(ids(buildNotices(collectorProblems(null), { ...slow, graph: true })), ["error:app:graph"]);
  const down = collectorProblems(null, { apiDown: true, streamDown: false });
  assert.deepEqual(ids(buildNotices(down, slow)), ["error:alert:api-unreachable"]);
});

test("accounts lacking the same permissions share one warning that names both", () => {
  const row = (accountId: string, missingActions?: string[]) =>
    ({ accountId, state: "ok" as const, hint: "", source: "", warn: false, missingActions });
  const n = notices(
    status({
      accounts: [
        row("111111111111", ["wafv2:ListWebACLs"]),
        row("222222222222", ["wafv2:ListWebACLs"]),
        row("333333333333", ["shield:ListProtections", "ec2:DescribeVpcs"]),
        row("444444444444"),
      ],
    }),
  );
  assert.deepEqual(n.map((x) => [x.level, x.title]), [["warning", "Missing permission"], ["warning", "Missing permissions"]]);
  const groups = n.map((x) => (x.detail?.kind === "permissions" ? x.detail.group : null));
  assert.deepEqual(groups.map((g) => g?.accounts.map((a) => a.accountId)), [["111111111111", "222222222222"], ["333333333333"]]);
  assert.deepEqual(groups[1]?.actions, ["ec2:DescribeVpcs", "shield:ListProtections"]);
});
