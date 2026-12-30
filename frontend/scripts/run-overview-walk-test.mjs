import { createRequire } from "node:module";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const esbuild = require("esbuild");
const here = fileURLToPath(new URL(".", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "overview-walk-"));
// --coverage: line, branch and function coverage of the source the tests load,
// mapped back to src/ through inline source maps. Writes coverage/lcov.info.
const coverage = process.argv.includes("--coverage");
const COVERAGE_MIN = { lines: 80, branches: 80, functions: 90 };
const entryPoints = ["overviewWalk.test.ts", "layout.cloudfront.test.ts", "layout.apigateway.test.ts", "layout.waf.test.ts", "layout.shield.test.ts", "layout.relations.test.ts", "layout.openCard.test.ts", "coreCards.test.ts", "boardScene.test.ts", "graphModel.lazy.test.ts", "accountFilter.test.ts", "litEngine.test.ts", "accountBoard.test.ts", "detailIngress.test.ts", "ingressMap.test.ts", "ingressMapLit.test.ts", "vpcBelt.test.ts", "vpcOnly.test.ts", "layerText.test.ts", "networkAcl.test.ts", "securityGroups.test.ts", "securityObjects.test.ts", "directConnect.test.ts", "dxTable.test.ts", "packageFill.test.ts", "boardSlide.test.ts", "layout.fill.test.ts"].map((name) => `providers/aws/${name}`);
entryPoints.push("components/canvasWheel.test.ts", "components/magnifier.test.ts", "components/pointerRest.test.ts", "providers/aws/movingTraffic.test.ts", "components/escapeStack.test.ts", "components/canvasScroll.test.ts", "ipam/cidr.test.ts", "providers/aws/explorerModel.test.ts", "providers/aws/ipamModel.test.ts", "providers/aws/ipamSuggest.test.ts", "collectorStatus.test.ts", "notices.test.ts", "collectControl.test.ts", "docLinks.test.ts", "shortcuts.test.ts", "emptyMap.test.ts", "detailWindow.test.ts", "providers/aws/boardPalette.test.ts");

await esbuild.build({
  entryPoints: entryPoints.map((name) => join(here, "../src", name)),
  bundle: true,
  platform: "node",
  format: "esm",
  outdir: dir,
  outbase: join(here, "../src"),
  outExtension: { ".js": ".mjs" },
  external: ["node:test", "node:assert", "node:assert/strict"],
  sourcemap: coverage ? "inline" : false,
  // One chunk per shared module, so each source file is counted once.
  splitting: coverage,
});

const coverageArgs = coverage
  ? [
      "--enable-source-maps",
      "--experimental-test-coverage",
      "--test-isolation=none",
      "--test-coverage-exclude=**/*.test.ts",
      "--test-coverage-exclude=**/node_modules/**",
      `--test-coverage-lines=${COVERAGE_MIN.lines}`,
      `--test-coverage-branches=${COVERAGE_MIN.branches}`,
      `--test-coverage-functions=${COVERAGE_MIN.functions}`,
      "--test-reporter=spec",
      "--test-reporter-destination=stdout",
      "--test-reporter=lcov",
      `--test-reporter-destination=${join(here, "../coverage/lcov.info")}`,
    ]
  : [];
if (coverage) mkdirSync(join(here, "../coverage"), { recursive: true });

const result = spawnSync(
  process.execPath,
  [...coverageArgs, "--test", ...entryPoints.map((name) => join(dir, name.replace(/\.ts$/, ".mjs")))],
  { stdio: "inherit" },
);
process.exit(result.status ?? 1);
