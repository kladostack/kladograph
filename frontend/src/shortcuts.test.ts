import assert from "node:assert/strict";
import { test } from "node:test";

import { AWS_SHORTCUTS } from "./providers/aws/shortcuts.ts";
import { isTyping, keyAction, shortcutGroups } from "./shortcuts.ts";
import { topologyModesFor } from "./topology.ts";

const MODES = topologyModesFor("aws");
const key = (k: string, over = {}) => ({ key: k, ctrlKey: false, metaKey: false, altKey: false, ...over });

test("each view has its own key, and ? opens the window", () => {
  assert.deepEqual(MODES.map((m) => keyAction(key(m.key), MODES, false)), [{ go: "dynamic" }, { go: "static" }, { go: "ipam" }]);
  assert.equal(keyAction(key("?"), MODES, false), "shortcuts");
  assert.equal(keyAction(key("9"), MODES, false), null);
});

test("no key acts while typing, under a window, or with a modifier", () => {
  assert.equal(keyAction(key("1"), MODES, true), null);
  assert.equal(keyAction(key("?"), MODES, true), null);
  for (const mod of ["ctrlKey", "metaKey", "altKey"]) assert.equal(keyAction(key("1", { [mod]: true }), MODES, false), null);
});

test("a view that is not available has no key", () => {
  assert.equal(keyAction(key("1"), MODES.map((m) => ({ ...m, available: false })), false), null);
});

test("text fields are typing, a radio or a button is not", () => {
  assert.ok(isTyping({ tagName: "INPUT", type: "search" }));
  assert.ok(isTyping({ tagName: "TEXTAREA" }));
  assert.ok(isTyping({ tagName: "SELECT" }));
  assert.ok(isTyping({ tagName: "DIV", isContentEditable: true }));
  assert.ok(!isTyping({ tagName: "INPUT", type: "radio" }));
  assert.ok(!isTyping({ tagName: "BUTTON" }));
  assert.ok(!isTyping(null));
});

test("the view on screen comes first, then everywhere, then the rest", () => {
  const titles = (s: Parameters<typeof shortcutGroups>[0]) => shortcutGroups(s, MODES, AWS_SHORTCUTS).map((g) => g.title);
  assert.deepEqual(titles("static"), ["Account tree", "Everywhere", "Dynamic map", "IPAM"]);
});
