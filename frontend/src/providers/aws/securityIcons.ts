import type { BoardPalette } from "./boardPalette";

// The security objects' icons as strokes, for the map's canvas and for the
// windows. The colours follow the theme, so these are not SVG files.

export interface IconStroke {
  d: string;
  color: keyof Pick<BoardPalette, "openBorder" | "protectRing" | "deny">;
}

export const SECURITY_ICON_VIEW = 24;
export const SECURITY_ICON_STROKE = 2.5;

// Rules read from the top: allow, deny, allow.
export const NETWORK_ACL_ICON: readonly IconStroke[] = [
  { d: "M12.5 5h9M12.5 12h9M12.5 19h9", color: "openBorder" },
  { d: "M2.5 5l2 2 3.6-4M2.5 19l2 2 3.6-4", color: "protectRing" },
  { d: "M3.2 10l4.2 4.2M7.4 10l-4.2 4.2", color: "deny" },
];
