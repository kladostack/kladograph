import assert from "node:assert/strict";
import { test } from "node:test";

import {
  accountBoardRegions,
  overviewWalk,
  revealedTierWalk,
  sharedCardWalk,
  sharedTgwWalk,
  type OverviewLink,
  type OverviewNode,
} from "./overviewWalk.ts";

const master: OverviewNode = {
  id: "master",
  label: "TransitGateway",
  tgwMode: "standalone",
  accountId: "owner",
  region: "us-east-1",
};
const sharedEast: OverviewNode = {
  id: "shared-east",
  label: "TransitGateway",
  tgwMode: "shared",
  accountId: "acct-a",
  region: "eu-central-1",
};
const sharedWest: OverviewNode = {
  id: "shared-west",
  label: "TransitGateway",
  tgwMode: "shared",
  accountId: "acct-a",
  region: "eu-west-1",
};
const sharedOther: OverviewNode = {
  id: "shared-other",
  label: "TransitGateway",
  tgwMode: "shared",
  accountId: "acct-b",
  region: "eu-central-1",
};
const vpn: OverviewNode = {
  id: "vpn",
  label: "VpnGateway",
  accountId: "owner",
  region: "us-east-1",
};
const customer: OverviewNode = {
  id: "customer",
  label: "CustomerGateway",
  accountId: "owner",
  region: "us-east-1",
};
const balancer: OverviewNode = {
  id: "lb-east",
  label: "LoadBalancer",
  accountId: "acct-a",
  region: "eu-central-1",
  leftReserve: true,
};
const balancerWest: OverviewNode = {
  id: "lb-west",
  label: "LoadBalancer",
  accountId: "acct-a",
  region: "eu-west-1",
  leftReserve: true,
};
const balancerOther: OverviewNode = {
  id: "lb-other",
  label: "LoadBalancer",
  accountId: "acct-b",
  region: "eu-central-1",
  leftReserve: true,
};
const future: OverviewNode = {
  id: "future-east",
  label: "FutureLeft",
  accountId: "acct-a",
  region: "eu-central-1",
  leftReserve: true,
};
const futureWest: OverviewNode = {
  id: "future-west",
  label: "FutureLeft",
  accountId: "acct-a",
  region: "eu-west-1",
  leftReserve: true,
};
const unmarked: OverviewNode = {
  id: "lb-unmarked",
  label: "LoadBalancer",
  accountId: "acct-a",
  region: "eu-central-1",
};
const balancerNorth: OverviewNode = {
  id: "lb-north",
  label: "LoadBalancer",
  accountId: "acct-a",
  region: "eu-north-1",
  leftReserve: true,
};
const ownerWest: OverviewNode = {
  id: "lb-owner-west",
  label: "LoadBalancer",
  accountId: "owner",
  region: "eu-west-1",
  leftReserve: true,
};
const cloudFront: OverviewNode = {
  id: "cf-a",
  label: "CloudFront",
  accountId: "acct-a",
  leftReserve: true,
};
const cloudFrontOther: OverviewNode = {
  id: "cf-b",
  label: "CloudFront",
  accountId: "acct-b",
  leftReserve: true,
};
const apiEast: OverviewNode = {
  id: "api-east",
  label: "ApiGateway",
  accountId: "acct-a",
  region: "eu-central-1",
  leftReserve: true,
};
const apiWest: OverviewNode = {
  id: "api-west",
  label: "ApiGateway",
  accountId: "acct-a",
  region: "eu-west-1",
  leftReserve: true,
};
const apiSouth: OverviewNode = {
  id: "api-south",
  label: "ApiGateway",
  accountId: "acct-a",
  region: "ap-southeast-1",
};
const apiOther: OverviewNode = {
  id: "api-other",
  label: "ApiGateway",
  accountId: "acct-b",
  region: "eu-central-1",
  leftReserve: true,
};
const apiOwner: OverviewNode = {
  id: "api-owner",
  label: "ApiGateway",
  accountId: "owner",
  region: "us-east-1",
  // Placed on the left side by the master tier's reveal.
  leftReserve: true,
};

const nodes: OverviewNode[] = [
  master,
  sharedEast,
  sharedWest,
  sharedOther,
  vpn,
  customer,
  balancer,
  balancerWest,
  balancerOther,
  future,
  futureWest,
  unmarked,
  balancerNorth,
  ownerWest,
  cloudFront,
  cloudFrontOther,
  apiEast,
  apiWest,
  apiSouth,
  apiOther,
  apiOwner,
];

const links: OverviewLink[] = [
  { source: "shared-east", target: "master", kind: "own" },
  { source: "shared-west", target: "master", kind: "own" },
  { source: "shared-other", target: "master", kind: "own" },
  { source: "vpn", target: "master", kind: "edge" },
  { source: "customer", target: "vpn", kind: "external" },
  { source: "master", target: "peer-tgw", kind: "peer" },
];

test("shared transit gateway walk stays upstream and on the left reserve", () => {
  const ids = sharedTgwWalk("shared-east", nodes, links);
  for (const id of ["shared-east", "master", "vpn", "customer", "lb-east", "future-east", "cf-a", "api-east"]) {
    assert.ok(ids.has(id), `missing ${id}`);
  }
  for (const id of ["shared-west", "shared-other", "lb-west", "lb-other", "future-west", "lb-unmarked", "peer-tgw", "cf-b", "api-west", "api-south", "api-other", "api-owner"]) {
    assert.equal(ids.has(id), false, `included ${id}`);
  }
});

test("shared region card excludes a shared transit gateway outside that region", () => {
  const ids = sharedCardWalk(nodes, links, "acct-a", new Set(["eu-central-1"]));
  for (const id of ["shared-east", "master", "vpn", "lb-east", "future-east", "cf-a", "api-east"]) {
    assert.ok(ids.has(id), `missing ${id}`);
  }
  for (const id of ["shared-west", "shared-other", "lb-west", "future-west", "lb-unmarked", "cf-b", "api-west", "api-south", "api-other"]) {
    assert.equal(ids.has(id), false, `included ${id}`);
  }
});

test("shared account card excludes a shared transit gateway in another account", () => {
  const ids = sharedCardWalk(nodes, links, "acct-a", new Set(["eu-central-1", "eu-west-1"]));
  for (const id of [
    "shared-east",
    "shared-west",
    "master",
    "vpn",
    "customer",
    "lb-east",
    "lb-west",
    "future-east",
    "future-west",
    "cf-a",
    "api-east",
    "api-west",
  ]) {
    assert.ok(ids.has(id), `missing ${id}`);
  }
  for (const id of ["shared-other", "lb-other", "lb-unmarked", "cf-b", "api-south", "api-other"]) {
    assert.equal(ids.has(id), false, `included ${id}`);
  }
});

test("global card region set is every region of the account", () => {
  const regions = accountBoardRegions(nodes, "acct-a");
  assert.deepEqual([...regions].sort(), ["ap-southeast-1", "eu-central-1", "eu-north-1", "eu-west-1"]);
  assert.equal(regions.has("global"), false);
  assert.equal(cloudFront.region, undefined);
  const ids = revealedTierWalk(nodes, links, "acct-a", regions, "shared");
  for (const id of ["shared-east", "shared-west", "master", "vpn", "lb-east", "lb-west", "lb-north", "cf-a", "api-east", "api-west"]) {
    assert.ok(ids.has(id), `missing ${id}`);
  }
  for (const id of ["shared-other", "lb-other", "cf-b", "lb-owner-west", "api-south", "api-other", "api-owner"]) {
    assert.equal(ids.has(id), false, `included ${id}`);
  }
});

test("one real region still includes that account's CloudFront", () => {
  const ids = sharedCardWalk(nodes, links, "acct-a", new Set(["eu-west-1"]));
  assert.ok(ids.has("cf-a"));
  assert.ok(ids.has("lb-west"));
  assert.ok(ids.has("api-west"));
  assert.equal(ids.has("lb-east"), false);
  assert.equal(ids.has("api-east"), false);
  assert.equal(ids.has("lb-north"), false);
  assert.equal(cloudFront.region, undefined);
});

test("global card on the master tier stays on that tier", () => {
  const regions = accountBoardRegions(nodes, "owner");
  assert.deepEqual([...regions].sort(), ["eu-west-1", "us-east-1"]);
  assert.equal(regions.has("global"), false);
  const ids = revealedTierWalk(nodes, links, "owner", regions, "master");
  for (const id of ["master", "vpn", "customer", "lb-owner-west", "api-owner"]) {
    assert.ok(ids.has(id), `missing ${id}`);
  }
  for (const id of ["shared-east", "shared-west", "shared-other", "cf-a", "lb-east", "api-east"]) {
    assert.equal(ids.has(id), false, `included ${id}`);
  }
});

test("master transit gateway walk includes its shared copies", () => {
  const ids = overviewWalk("master", nodes, links);
  for (const id of ["master", "shared-east", "shared-west", "shared-other", "vpn", "customer"]) {
    assert.ok(ids.has(id), `missing ${id}`);
  }
  assert.equal(ids.has("lb-east"), false);
  assert.equal(ids.has("api-east"), false);
  assert.equal(ids.has("api-owner"), false);
  assert.equal(ids.has("future-east"), false);
  assert.equal(ids.has("cf-a"), false);
  assert.equal(ids.has("peer-tgw"), false);
});
