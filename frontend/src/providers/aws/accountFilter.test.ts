import assert from "node:assert/strict";
import { test } from "node:test";

import {
  UNTAGGED_ID,
  allowedAccounts,
  baselineOnSave,
  cleanName,
  nameKey,
  newUntagged,
  pruneSelection,
  untaggedIds,
  withBaseline,
} from "../../filters.ts";
import type { FilterCategory, Graph } from "../../types.ts";
import { buildAccountList } from "./graphModel.ts";

const CATS: FilterCategory[] = [
  {
    id: "env",
    name: "Environment",
    values: [
      { id: "prod", name: "prod", accountIds: ["111111111111", "222222222222"] },
      { id: "dev", name: "dev", accountIds: ["333333333333"] },
    ],
  },
  {
    id: "fn",
    name: "Function",
    values: [{ id: "net", name: "network", accountIds: ["222222222222", "333333333333"] }],
  },
];

test("nothing ticked means no filter", () => {
  assert.equal(allowedAccounts({}, CATS), null);
  assert.equal(allowedAccounts({ env: [] }, CATS), null);
});

test("values in one category are OR-ed", () => {
  const set = allowedAccounts({ env: ["prod", "dev"] }, CATS);
  assert.deepEqual([...(set ?? [])].sort(), ["111111111111", "222222222222", "333333333333"]);
});

test("categories are AND-ed", () => {
  const set = allowedAccounts({ env: ["prod"], fn: ["net"] }, CATS);
  assert.deepEqual([...(set ?? [])], ["222222222222"]);
});

test("ticks for a removed category or value are dropped", () => {
  assert.deepEqual(pruneSelection({ env: ["prod", "gone"], old: ["x"] }, CATS), { env: ["prod"] });
});

test("account list marks accounts with a shared transit gateway", () => {
  const graph: Graph = {
    nodes: [
      { id: "111111111111", label: "Account", properties: { accountId: "111111111111", name: "alpha" } },
      { id: "222222222222", label: "Account", properties: { accountId: "222222222222", name: "222222222222" } },
      {
        id: "222222222222::tgw-1",
        label: "TransitGateway",
        properties: { accountId: "222222222222", accountAlias: "beta", mode: "shared" },
      },
      {
        id: "111111111111::tgw-1",
        label: "TransitGateway",
        properties: { accountId: "111111111111", mode: "standalone" },
      },
    ],
    edges: [],
  };
  assert.deepEqual(buildAccountList(graph), [
    { id: "111111111111", name: "alpha", shared: false },
    { id: "222222222222", name: "beta", shared: true },
  ]);
});

const MAP = ["111111111111", "222222222222", "333333333333", "444444444444"];

test("a ticked Untagged adds the accounts with no tag in that category", () => {
  const set = allowedAccounts({ fn: [UNTAGGED_ID] }, CATS, MAP);
  assert.deepEqual([...(set ?? [])].sort(), ["111111111111", "444444444444"]);
  const both = allowedAccounts({ env: ["dev", UNTAGGED_ID] }, CATS, MAP);
  assert.deepEqual([...(both ?? [])].sort(), ["333333333333", "444444444444"]);
});

test("Untagged exists only while the category is in use", () => {
  const empty: FilterCategory = { id: "team", name: "Team", values: [{ id: "a", name: "a", accountIds: [] }] };
  assert.deepEqual(untaggedIds(empty, MAP), []);
  assert.deepEqual(pruneSelection({ team: [UNTAGGED_ID], env: [UNTAGGED_ID] }, [...CATS, empty]), { env: [UNTAGGED_ID] });
});

test("the first tag in a category records every account on the map as known", () => {
  const before: FilterCategory = { id: "team", name: "Team", values: [{ id: "a", name: "a", accountIds: [] }] };
  const next: FilterCategory = { ...before, values: [{ id: "a", name: "a", accountIds: ["111111111111"] }] };
  assert.deepEqual(baselineOnSave(before, next, MAP).knownAccountIds, MAP);
  // Later saves keep the baseline as it is.
  const later = { ...next, knownAccountIds: ["111111111111"] };
  assert.deepEqual(baselineOnSave(later, later, MAP).knownAccountIds, ["111111111111"]);
  // An emptied category records nothing.
  assert.equal(baselineOnSave(next, before, MAP).knownAccountIds, undefined);
});

test("new untagged accounts are the ones outside the baseline with no tag", () => {
  const cats: FilterCategory[] = [
    { ...CATS[0], knownAccountIds: ["111111111111", "222222222222"] },
    { ...CATS[1], knownAccountIds: null },
  ];
  assert.deepEqual(newUntagged(cats, MAP), [{ accountId: "444444444444", categoryIds: ["env"] }]);
  assert.deepEqual(newUntagged([withBaseline(cats[0], ["444444444444"])], MAP), []);
});

test("names that differ only in case or spacing are the same name", () => {
  assert.equal(cleanName("  Cost   Centre "), "Cost Centre");
  assert.equal(nameKey("Cost  centre"), nameKey(" cost Centre"));
  assert.notEqual(nameKey("Team A"), nameKey("TeamA"));
});
