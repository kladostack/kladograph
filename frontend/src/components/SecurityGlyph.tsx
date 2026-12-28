import type { BoardPalette } from "../providers/aws/boardPalette";
import { SECURITY_ICON_STROKE, SECURITY_ICON_VIEW, type IconStroke } from "../providers/aws/securityIcons";

// A security object's icon in a window, in the theme's colours.
export default function SecurityGlyph({ icon, palette, size = 24 }: { icon: readonly IconStroke[]; palette: BoardPalette; size?: number }) {
  return (
    <svg className="security-glyph" viewBox={`0 0 ${SECURITY_ICON_VIEW} ${SECURITY_ICON_VIEW}`} width={size} height={size} aria-hidden="true">
      <g strokeLinecap="round" strokeLinejoin="round">
        {icon.map((s) => (
          <path key={s.d} d={s.d} stroke={palette[s.color]} strokeWidth={s.width ?? SECURITY_ICON_STROKE} fill={s.fill ? palette[s.fill] : "none"} />
        ))}
      </g>
    </svg>
  );
}
