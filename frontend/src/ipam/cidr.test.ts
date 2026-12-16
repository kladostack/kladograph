import assert from "node:assert/strict";
import { test } from "node:test";

import { cidrText, findFree, freeBlocks, mergeRanges, overlaps, parseCidr, rangeToCidrs, toRange, type Cidr } from "./cidr.ts";

const c = (t: string): Cidr => parseCidr(t)!;
const texts = (list: Cidr[]) => list.map(cidrText);

test("parse masks the base and rejects junk", () => {
  assert.equal(cidrText(c("10.0.1.5/16")), "10.0.0.0/16");
  assert.equal(cidrText(c("10.0.0.7")), "10.0.0.7/32");
  assert.equal(parseCidr("10.0.0/16"), null);
  assert.equal(parseCidr("10.0.0.256/16"), null);
  assert.equal(parseCidr("10.0.0.0/33"), null);
});

test("overlap and merge", () => {
  assert.ok(overlaps(c("10.0.0.0/16"), c("10.0.200.0/24")));
  assert.ok(!overlaps(c("10.0.0.0/16"), c("10.1.0.0/16")));
  const merged = mergeRanges([toRange(c("10.0.0.0/24")), toRange(c("10.0.1.0/24")), toRange(c("10.0.0.128/25"))]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].end - merged[0].start, 512);
});

test("range to minimal cidrs", () => {
  const start = c("10.0.0.0/32").base;
  assert.deepEqual(texts(rangeToCidrs(start + 1, start + 8)), ["10.0.0.1/32", "10.0.0.2/31", "10.0.0.4/30"]);
});

test("free blocks are the exact gaps", () => {
  const vpc = c("10.0.0.0/16");
  const used = [toRange(c("10.0.0.0/24")), toRange(c("10.0.2.0/23"))];
  assert.deepEqual(texts(freeBlocks(vpc, used)), ["10.0.1.0/24", "10.0.4.0/22", "10.0.8.0/21", "10.0.16.0/20", "10.0.32.0/19", "10.0.64.0/18", "10.0.128.0/17"]);
  assert.deepEqual(texts(freeBlocks(c("10.0.0.0/24"), [toRange(c("10.0.0.0/16"))])), []);
});

test("find free blocks of a prefix", () => {
  const free = freeBlocks(c("10.0.0.0/16"), [toRange(c("10.0.0.0/24"))]);
  assert.deepEqual(texts(findFree(free, 24, 3)), ["10.0.1.0/24", "10.0.2.0/24", "10.0.3.0/24"]);
  assert.deepEqual(texts(findFree(free, 18, 2)), ["10.0.64.0/18", "10.0.128.0/18"]);
});
