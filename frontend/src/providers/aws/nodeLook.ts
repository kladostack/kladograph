import type { NodeSingular } from "cytoscape";
import type { NodeLook } from "./boardLayer";

// A detailed-view node's look, from its computed style: what the layer draws
// for it while the real node waits off-canvas during an open / close.
export function nodeLook(n: NodeSingular): NodeLook {
  const str = (name: string) => String(n.style(name) ?? "");
  const num = (name: string) => Number(n.numericStyle(name)) || 0;
  // The first image only: an ingress object's second is its click badge.
  const raw = str("background-image");
  const image = (raw.match(/url\(["']?([^"')]+)/)?.[1] ?? raw.split(/[\s,]+/)[0] ?? "").trim();
  return {
    shape: n.children(":visible").nonempty() ? "box" : "icon",
    fill: str("background-color"),
    fillAlpha: num("background-opacity"),
    stroke: str("border-color"),
    strokeW: num("border-width"),
    dashed: str("border-style") === "dashed",
    image: image && image !== "none" ? image : null,
    // Share of the padded box the icon takes, as `background-width` sets it
    // (70% on account view tiles).
    imageScale: n.hasClass("acct-obj") || n.hasClass("acct-leaf") ? 0.7 : 1,
    label: str("label"),
    labelColor: str("color"),
    font: `${str("font-weight") || "600"} ${num("font-size") || 10}px ${str("font-family")}`,
    labelBelow: str("text-valign") === "bottom",
    labelDy: num("text-margin-y"),
  };
}
