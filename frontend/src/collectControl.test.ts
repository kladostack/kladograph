import assert from "node:assert/strict";
import { test } from "node:test";

import { collectState, intervalText } from "./collectControl.ts";
import type { CollectorStatus } from "./types.ts";

const status = (over: Partial<CollectorStatus> = {}): CollectorStatus => ({
  provider: "aws",
  updatedAt: 1,
  accounts: [],
  missingOwners: [],
  finishedAt: 100,
  schedule: { mode: "auto", intervalSeconds: 10800 },
  requestedAt: null,
  ...over,
});

test("the interval reads in its largest whole unit", () => {
  assert.equal(intervalText(10800), "3 h");
  assert.equal(intervalText(604800), "1 w");
  assert.equal(intervalText(86400 * 2), "2 d");
  assert.equal(intervalText(900), "15 min");
  assert.equal(intervalText(45), "45 s");
  assert.equal(intervalText(0), null);
  assert.equal(intervalText(null), null);
});

test("auto: Collect now waits for Manual", () => {
  const s = collectState(status(), true);
  assert.equal(s.mode, "auto");
  assert.equal(s.canAuto, true);
  assert.equal(s.canSwitch, true);
  assert.equal(s.canCollect, false);
  assert.equal(s.intervalText, "3 h");
});

test("an interval of 0 is manual and Auto is off", () => {
  const s = collectState(status({ schedule: { mode: "manual", intervalSeconds: 0 } }), true);
  assert.equal(s.mode, "manual");
  assert.equal(s.canAuto, false);
  assert.equal(s.canCollect, true);
});

test("a status without a schedule falls back on the interval", () => {
  assert.equal(collectState(status({ schedule: undefined, intervalSeconds: 0 }), true).mode, "manual");
  assert.equal(collectState(status({ schedule: undefined, intervalSeconds: 600 }), true).mode, "auto");
});

test("read only or no status disables everything, with the reason", () => {
  const read = collectState(status({ schedule: { mode: "manual", intervalSeconds: 600 } }), false);
  assert.equal(read.canSwitch, false);
  assert.equal(read.canCollect, false);
  assert.equal(read.why, "Settings are read only on this install");
  const none = collectState(null, true);
  assert.equal(none.canSwitch, false);
  assert.equal(none.why, "The collector status is not available");
});

test("a request is pending until a cycle starts or finishes after it", () => {
  const manual = { schedule: { mode: "manual" as const, intervalSeconds: 0 } };
  const waiting = collectState(status({ ...manual, requestedAt: 200 }), true);
  assert.equal(waiting.requested, true);
  assert.equal(waiting.canCollect, false);
  const started = collectState(status({ ...manual, requestedAt: 200, cycle: { startedAt: 300, accounts: 4, longRun: false } }), true);
  assert.equal(started.requested, false);
  assert.equal(started.running, true);
  assert.equal(started.canCollect, true);
  // Asked for during a cycle: pending until the restarted one begins.
  const restart = collectState(status({ ...manual, requestedAt: 400, cycle: { startedAt: 300, accounts: 4, longRun: false } }), true);
  assert.equal(restart.requested, true);
  assert.equal(collectState(status({ ...manual, requestedAt: 50 }), true).requested, false);
  assert.equal(collectState(status(manual), true, true).requested, true);
});
