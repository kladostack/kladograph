import assert from "node:assert/strict";
import { test } from "node:test";

import { boardPalette } from "./boardPalette.ts";
import { awsMapManual } from "./mapManual.ts";

test("the Direct Connect highlight is the same purple in both themes, and can be changed", () => {
  for (const theme of ["light", "dark"] as const) {
    assert.equal(boardPalette(theme).dxHighlight, "#A855F7");
    assert.equal(boardPalette(theme, { dxHighlight: "#111111" }).dxHighlight, "#111111");
  }
});

test("the pulse is blue on the light board and the protected green on the dark one", () => {
  const [light, dark] = [boardPalette("light"), boardPalette("dark")];
  assert.equal(light.dxPulse, "#1D4ED8");
  assert.ok(light.dxPulsePad > light.protectSheathPad);
  assert.equal(dark.dxPulse, dark.protectSheath);
});

test("a chosen protected colour moves the pulse only where they share it", () => {
  const colors = { protectSheath: "#ff0000" };
  const [light, dark] = [boardPalette("light", colors), boardPalette("dark", colors)];
  assert.equal(light.dxPulse, "#1D4ED8");
  assert.equal(dark.dxPulse, "#ff0000");
  assert.equal(dark.dxPulseGlow, dark.protectGlow);
});

test("the Legend has its own dashed row for a VPN over Direct Connect", () => {
  const p = boardPalette("light");
  const routes = awsMapManual(p).find((s) => s.title === "Routes")!.rows;
  const row = (name: string) => routes.find((r) => r.name === name)!.swatch!;
  assert.equal(row("VPN over Direct Connect").dashed, true);
  assert.equal(row("Direct Connect").dashed, undefined);
  assert.equal(row("VPN over Direct Connect").highlight!.color, p.dxHighlight);
});
