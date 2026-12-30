import assert from "node:assert/strict";
import { test } from "node:test";

import { chooseFill, fillLines, heldLines } from "./packageFill.ts";

const letters = (text: string) => text.split(" ").map((line) => [...line]);
const text = (lines: readonly (readonly string[])[]) => lines.map((line) => line.join("")).join(" ");
const plans = (...zooms: number[]) => zooms.map((zoom, i) => ({ zoom, perLine: i + 1 }));
const plan = (zoom: number) => ({ zoom, perLine: 0 });

test("the open card's line stays whole, and no card passes it", () => {
  const lines = letters("abc def ghi jk");
  assert.equal(text(fillLines(lines, (c) => c === "e", 4)), "abc def ghij k");
  assert.equal(text(fillLines(lines, (c) => c === "e", 2)), "ab c def gh ij k");
  assert.equal(text(fillLines(lines, (c) => c === "a", 5)), "abc defgh ijk");
  assert.equal(text(fillLines(lines, (c) => c === "k", 5)), "abcde fghi jk");
});

test("with no open card in the tier every line is filled", () => {
  assert.equal(text(fillLines(letters("abc def g"), () => false, 5)), "abcde fg");
  assert.deepEqual(fillLines([], () => false, 3), []);
});

test("remembered lines hold only while the cards are the same", () => {
  const cards = [..."abcd"].map((key) => ({ key }));
  const held = letters("abc d");
  assert.deepEqual(heldLines(cards, held)?.map((line) => line.map((c) => c.key)), held);
  assert.equal(heldLines(cards.slice(1), held), null);
  assert.equal(heldLines([...cards, { key: "e" }], held), null);
  assert.equal(heldLines(cards, undefined), null);
});

test("the largest zoom wins, and the fullest lines win a tie", () => {
  const closed = plan(1);
  assert.equal(chooseFill(closed, closed, plans(1.1, 1.3, 1.2), false).perLine, 2);
  assert.equal(chooseFill(closed, closed, plans(1.1, 1.3, 1.3, 1.2), false).perLine, 3);
  assert.equal(chooseFill(closed, closed, plans(1.3, 1.2995, 1.2), false).perLine, 2);
});

test("under 3% gain nothing moves", () => {
  const closed = plan(1);
  assert.equal(chooseFill(closed, closed, plans(1.01, 1.029), false), closed);
  assert.equal(chooseFill(closed, closed, plans(1.01, 1.031), false).perLine, 2);
});

test("a card in the line that is already fixed keeps the arrangement", () => {
  const closed = plan(1);
  const current = plan(1.05);
  assert.equal(chooseFill(closed, current, plans(1.2), true), current);
  assert.equal(chooseFill(closed, current, plans(1.2), false).perLine, 1);
});

test("the result is never smaller than the closed board's lines", () => {
  const closed = plan(1);
  const small = plan(0.9);
  // An arrangement that no longer pays is left, for a small gain or for the closed lines.
  assert.equal(chooseFill(closed, small, plans(0.95, 1.2), true).perLine, 2);
  assert.equal(chooseFill(closed, small, plans(1.01), false).perLine, 1);
  assert.equal(chooseFill(closed, small, plans(0.95), false), closed);
});
