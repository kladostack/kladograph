import type { BoardPalette } from "./boardPalette";

// The security objects' icons as strokes, for the map's canvas and for the
// windows. The colours follow the theme, so these are not SVG files.

export interface IconStroke {
  d: string;
  color: keyof Pick<BoardPalette, "openBorder" | "protectRing" | "deny" | "lit" | "groupBars">;
  // SECURITY_ICON_STROKE when not given.
  width?: number;
  fill?: keyof Pick<BoardPalette, "cardFill">;
}

export const SECURITY_ICON_VIEW = 24;
export const SECURITY_ICON_STROKE = 2.5;

// A shield in the lit orange, with the bars of a firewall.
export const SECURITY_GROUP_ICON: readonly IconStroke[] = [
  { d: "M12 2.6l8 3.2v5.7c0 4.9-3.3 8.4-8 10-4.7-1.6-8-5.1-8-10V5.8L12 2.6Z", color: "lit", width: 2, fill: "cardFill" },
  { d: "M8 9.5h8M8 14h8M12 9.5v4.5", color: "groupBars", width: 2 },
];

// Rules read from the top: allow, deny, allow.
export const NETWORK_ACL_ICON: readonly IconStroke[] = [
  { d: "M12.5 5h9M12.5 12h9M12.5 19h9", color: "openBorder" },
  { d: "M2.5 5l2 2 3.6-4M2.5 19l2 2 3.6-4", color: "protectRing" },
  { d: "M3.2 10l4.2 4.2M7.4 10l-4.2 4.2", color: "deny" },
];
