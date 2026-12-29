import assert from "node:assert/strict";
import { test } from "node:test";

import { ALERT_TEXT, attentionTitle, collectorAlerts, collectorProblems, formatInterval } from "./collectorStatus.ts";

test("collectorProblems counts warned accounts and missing owners only", () => {
  const p = collectorProblems({
    provider: "aws",
    updatedAt: 1,
    accounts: [
      { accountId: "111111111111", state: "ok", hint: "", source: "", warn: false },
      { accountId: "222222222222", state: "needs_login", hint: "aws sso login --profile x", source: "x", warn: true },
      { accountId: "333333333333", state: "no_profile", hint: "", source: "", warn: false },
    ],
    missingOwners: [{ tgwId: "tgw-1", ownerAccountId: "444444444444", sharedInto: ["222222222222"] }],
  });
  assert.deepEqual(p.accounts.map((a) => a.accountId), ["222222222222"]);
  assert.equal(p.count, 2);
});

test("collectorProblems is empty with no status", () => {
  assert.equal(collectorProblems(null).count, 0);
});

test("collectorProblems groups logins by SSO session, one command each", () => {
  const login = (id: string, session?: string) => ({
    accountId: id,
    state: "needs_login" as const,
    hint: session ? `aws sso login --sso-session ${session}` : `aws sso login --profile p${id}`,
    source: `p${id}`,
    warn: true,
    ...(session ? { ssoSession: session } : {}),
  });
  const p = collectorProblems({
    provider: "aws",
    updatedAt: 1,
    accounts: [
      login("111111111111", "example-b"),
      login("222222222222", "example-a"),
      login("333333333333", "example-b"),
      login("444444444444"),
      { accountId: "555555555555", state: "denied", hint: "no access", source: "x", warn: true, ssoSession: "example-a" },
    ],
    missingOwners: [],
  });
  assert.deepEqual(
    p.logins.map((g) => [g.ssoSession, g.hint, g.accounts.map((a) => a.accountId)]),
    [
      ["example-a", "aws sso login --sso-session example-a", ["222222222222"]],
      ["example-b", "aws sso login --sso-session example-b", ["111111111111", "333333333333"]],
    ],
  );
  // A profile without an SSO session, and a denied account, stay on their own rows.
  assert.deepEqual(p.accounts.map((a) => a.accountId), ["444444444444", "555555555555"]);
  assert.equal(p.count, 5);
});

test("pending sign-ins are passed through and mark the tab title once", () => {
  const p = collectorProblems({
    provider: "aws",
    updatedAt: 1,
    accounts: [],
    missingOwners: [],
    pendingLogins: [{ ssoSession: "example", url: "https://example.invalid/device", userCode: "ABCD-EFGH", expiresAt: 2 }],
  });
  assert.equal(p.pending.length, 1);
  assert.equal(p.count, 0);
  const marked = attentionTitle("Map", true);
  assert.equal(attentionTitle(marked, true), marked);
  assert.equal(attentionTitle(marked, false), "Map");
});

test("collectorAlerts puts critical alerts first and drops duplicates", () => {
  const alerts = collectorAlerts(
    {
      provider: "aws",
      updatedAt: 1,
      accounts: [],
      missingOwners: [],
      alerts: [
        { kind: "waiting-first-scan", level: "info" },
        { kind: "scan-not-saved", level: "critical" },
        { kind: "scan-not-saved", level: "critical" },
      ],
    },
    { apiDown: false, streamDown: true },
  );
  assert.deepEqual(alerts.map((a) => a.kind), ["scan-not-saved", "live-updates-lost", "waiting-first-scan"]);
  assert.equal(alerts[0].title, ALERT_TEXT["scan-not-saved"].title);
});

test("collectorAlerts shows only the API alert while the API is down", () => {
  const status = { provider: "aws", updatedAt: 1, accounts: [], missingOwners: [], alerts: [{ kind: "scan-crashed", level: "critical" as const }] };
  const alerts = collectorAlerts(status, { apiDown: true, streamDown: true });
  assert.deepEqual(alerts.map((a) => a.kind), ["api-unreachable"]);
});

test("collectorAlerts names an unknown kind without failing", () => {
  const status = { provider: "aws", updatedAt: 1, accounts: [], missingOwners: [], alerts: [{ kind: "new-kind", level: "critical" as const }] };
  assert.equal(collectorAlerts(status, { apiDown: false, streamDown: false })[0].title, "Collector problem");
});

test("collectorProblems splits critical and info alerts and keeps the account count", () => {
  const p = collectorProblems({
    provider: "aws",
    updatedAt: null,
    accounts: [],
    missingOwners: [],
    alerts: [{ kind: "waiting-first-scan", level: "info" }],
  });
  assert.equal(p.count, 0);
  assert.equal(p.critical.length, 0);
  assert.deepEqual(p.info.map((a) => a.kind), ["waiting-first-scan"]);
});

test("formatInterval names the interval in the two largest units", () => {
  assert.equal(formatInterval(10800), "3 hours");
  assert.equal(formatInterval(600), "10 minutes");
  assert.equal(formatInterval(5400), "1 hour 30 minutes");
  assert.equal(formatInterval(86400), "1 day");
  assert.equal(formatInterval(90061), "1 day 1 hour");
  assert.equal(formatInterval(45), "45 seconds");
});

test("errors say when the collector tries again", () => {
  const alerts = collectorAlerts(
    {
      provider: "aws",
      updatedAt: 1,
      finishedAt: 1,
      intervalSeconds: 10800,
      accounts: [],
      missingOwners: [],
      alerts: [
        { kind: "scan-crashed", level: "critical" },
        { kind: "collector-stalled", level: "critical" },
      ],
    },
    { apiDown: false, streamDown: false },
  );
  assert.match(alerts[0].note, /tries again on its next collection, every 3 hours\./);
  assert.match(alerts[1].note, /due every 3 hours/);
});

test("a Direct Connect note names the missing permissions and is no critical alert", () => {
  const alerts = collectorAlerts(
    {
      provider: "aws",
      updatedAt: 1,
      accounts: [],
      missingOwners: [],
      alerts: [
        { kind: "dedicated-connections-not-allowed", level: "info", actions: ["directconnect:DescribeLags"] },
        { kind: "dedicated-gateway-unread", level: "warning", actions: ["directconnect:DescribeLags"] },
        { kind: "scan-crashed", level: "critical" },
      ],
    },
    { apiDown: false, streamDown: false },
  );
  assert.deepEqual(alerts.map((a) => a.level), ["critical", "warning", "info"]);
  for (const a of alerts.slice(1)) assert.match(a.note, /Direct Connect.*Missing: directconnect:DescribeLags\.$/);
  // The shared text names no provider, and nothing when no permission is known.
  for (const kind of ["dedicated-connections-not-allowed", "dedicated-gateway-unread"]) {
    assert.doesNotMatch(ALERT_TEXT[kind].note(null), /Direct Connect|Missing/);
  }
});

test("a provider's own note replaces the shared one, which names no provider", () => {
  for (const kind of ["one-account-chosen-profile", "one-account-default-profile"]) {
    const noteFor = (provider: string) =>
      collectorAlerts(
        { provider, updatedAt: 1, accounts: [], missingOwners: [], alerts: [{ kind, level: "info" }] },
        { apiDown: false, streamDown: false },
      )[0];
    assert.equal(noteFor("aws").title, "Only one account collected");
    assert.equal(noteFor("aws").level, "info");
    assert.match(noteFor("aws").note, /AWS.*list the accounts/);
    assert.equal(noteFor("other").note, ALERT_TEXT[kind].note(null));
    assert.doesNotMatch(noteFor("other").note, /AWS/);
  }
});
