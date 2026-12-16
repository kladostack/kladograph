// Corner marks of the frame the map is fitted to. Shared by the toolbar and
// the canvas's fit prompt.
export function FitGlyph() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <path
        d="M3 7.5V4.25C3 3.56 3.56 3 4.25 3H7.5M12.5 3h3.25c.69 0 1.25.56 1.25 1.25V7.5M17 12.5v3.25c0 .69-.56 1.25-1.25 1.25H12.5M7.5 17H4.25C3.56 17 3 16.44 3 15.75V12.5"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <rect x="7" y="7" width="6" height="6" rx="1" fill="none" stroke="currentColor" strokeWidth={1.6} />
    </svg>
  );
}
