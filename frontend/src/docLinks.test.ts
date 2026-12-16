import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { DISCLAIMER_URL, DOC_SECTIONS, LICENSE_URL, NOTICE_URL, RELEASE_NOTES_URL, TROUBLESHOOTING_URL } from "./docLinks";

// npm runs the tests from frontend/.
const ROOT = join(process.cwd(), "..");

test("every documentation link points at a file of this repository", () => {
  const urls = [
    ...DOC_SECTIONS.flatMap((s) => s.links.map((l) => l.url)),
    TROUBLESHOOTING_URL,
    RELEASE_NOTES_URL,
    LICENSE_URL,
    DISCLAIMER_URL,
    NOTICE_URL,
  ];
  for (const url of urls) {
    const path = url.split("/blob/main/")[1]?.split("#")[0];
    assert.ok(path && existsSync(join(ROOT, path)), url);
  }
});
