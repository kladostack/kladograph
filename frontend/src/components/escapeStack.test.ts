import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { EscapeStack } from "./escapeStack.ts";

const key = (over: Partial<{ key: string; defaultPrevented: boolean }> = {}) => {
  const e = {
    key: "Escape",
    defaultPrevented: false,
    target: null,
    prevented: false,
    stopped: false,
    preventDefault() {
      e.prevented = true;
    },
    stopImmediatePropagation() {
      e.stopped = true;
    },
    ...over,
  };
  return e;
};

test("the panel opened last takes Escape", () => {
  const stack = new EscapeStack();
  const seen: string[] = [];
  stack.add(() => void seen.push("detail"));
  const manual = stack.add(() => void seen.push("manual"));
  const e = key();
  assert.equal(stack.handle(e), true);
  assert.deepEqual(seen, ["manual"]);
  assert.ok(e.prevented && e.stopped);
  manual.remove();
  stack.handle(key());
  assert.deepEqual(seen, ["manual", "detail"]);
});

test("raising a layer puts it back on top", () => {
  const stack = new EscapeStack();
  const seen: string[] = [];
  const detail = stack.add(() => void seen.push("detail"));
  stack.add(() => void seen.push("manual"));
  detail.raise();
  stack.handle(key());
  assert.deepEqual(seen, ["detail"]);
});

test("a layer with nothing to do passes the key down, and base layers go last", () => {
  const stack = new EscapeStack();
  const seen: string[] = [];
  stack.add(() => void seen.push("map"), { base: true });
  stack.add(() => void seen.push("detail"));
  stack.add(() => {
    seen.push("idle");
    return false;
  });
  stack.handle(key());
  assert.deepEqual(seen, ["idle", "detail"]);
});

test("a key an inner control used, or another key, is left alone", () => {
  const stack = new EscapeStack();
  let calls = 0;
  stack.add(() => void calls++);
  assert.equal(stack.handle(key({ defaultPrevented: true })), false);
  assert.equal(stack.handle(key({ key: "Enter" })), false);
  assert.equal(calls, 0);
});

// Every Escape goes through the stack. A component that adds its own window or
// document keydown listener for Escape would race the panels again.
test("no component listens for Escape on its own", () => {
  const root = join(process.cwd(), "src");
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) files.push(path);
    }
  };
  walk(root);
  // These searches handle Escape in their own input's onKeyDown. Their window
  // listener is the Ctrl+K shortcut only.
  const allowed = ["escapeStack.ts", "TgwSearch.tsx", "ExplorerSearch.tsx"].map((n) => join("components", n));
  const offenders = files.filter((path) => {
    if (allowed.some((end) => path.endsWith(end))) return false;
    const text = readFileSync(path, "utf8");
    return /(window|document)\.addEventListener\(\s*["']keydown["']/.test(text) && /["']Escape["']/.test(text);
  });
  assert.deepEqual(offenders, []);
});
