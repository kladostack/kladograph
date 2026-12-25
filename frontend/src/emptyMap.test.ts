import assert from "node:assert/strict";
import { test } from "node:test";

import { emptyPhase, PHASE_LIMIT_MS } from "./emptyMap.ts";

const cycle = { startedAt: 1, accounts: 3, done: 1, longRun: true };
const base = { drawn: false, graphLoaded: true, statusKnown: true, status: {}, notices: [] };
const error = (id: string) => ({ id, level: "error" as const });

test("a map with something to draw never shows it, whatever else is wrong", () => {
  assert.equal(emptyPhase({ ...base, drawn: true, notices: [error("alert:database-unreachable")] }), null);
});

test("it loads until the graph and the status have answered", () => {
  assert.equal(emptyPhase({ ...base, graphLoaded: false }), "loading");
  assert.equal(emptyPhase({ ...base, statusKnown: false, status: null }), "loading");
});

test("an empty map waits for the collector, then collects, then is empty", () => {
  assert.equal(emptyPhase(base), "waiting");
  assert.equal(emptyPhase({ ...base, status: { cycle } }), "collecting");
  assert.equal(emptyPhase({ ...base, status: { finishedAt: 5 } }), "empty");
  // An API without the status endpoint: nothing to wait for.
  assert.equal(emptyPhase({ ...base, status: null }), "empty");
});

test("an error in the way ends the loading, even while a collection runs", () => {
  for (const id of ["app:graph", "alert:api-unreachable", "alert:database-unreachable", "alert:database-timeout"]) {
    assert.equal(emptyPhase({ ...base, graphLoaded: false, status: { cycle }, notices: [error(id)] }), "problem", id);
  }
});

test("a failed collection is a problem until the next one runs", () => {
  const notices = [error("alert:all-accounts-failed")];
  assert.equal(emptyPhase({ ...base, status: { finishedAt: 5 }, notices }), "problem");
  assert.equal(emptyPhase({ ...base, status: { finishedAt: 5, cycle }, notices }), "collecting");
});

test("a warning or an info does not end the loading", () => {
  const notices = [{ id: "signin:x", level: "warning" as const }, { id: "alert:waiting-first-scan", level: "info" as const }];
  assert.equal(emptyPhase({ ...base, notices }), "waiting");
});

test("the animations with no progress of their own have a time limit", () => {
  assert.ok(PHASE_LIMIT_MS.loading && PHASE_LIMIT_MS.waiting);
  assert.equal(PHASE_LIMIT_MS.collecting, undefined);
});
