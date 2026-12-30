// Small glyphs shared by more than one view.

// A U-turn arrow back to the left.
export function ReturnGlyph() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <path
        d="M7.5 4 3.5 8l4 4M3.5 8h8.25a4.75 4.75 0 0 1 0 9.5H9"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

// Two overlapping frames, the shared part filled: keep only what belongs together.
export function IsolateGlyph() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <rect x="7.5" y="7.5" width="5" height="5" fill="currentColor" />
      <rect x="3" y="3" width="9.5" height="9.5" rx="0.8" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <rect x="7.5" y="7.5" width="9.5" height="9.5" rx="0.8" fill="none" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  );
}

// A magnifying glass.
export function MagnifierGlyph() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <circle cx="8.25" cy="8.25" r="6.6" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <path d="M13.2 13.2 17.7 17.7" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}

// Glyphs from Tabler Icons, on its own 24px grid.
function TablerGlyph({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

// Tabler `book`: the documentation.
export function BookGlyph() {
  return <TablerGlyph d="M3 19a9 9 0 0 1 9 0a9 9 0 0 1 9 0M3 6a9 9 0 0 1 9 0a9 9 0 0 1 9 0M3 6l0 13M12 6l0 13M21 6l0 13" />;
}

// Tabler `list-details`, samples beside their text: the map manual.
export function LegendGlyph() {
  return (
    <TablerGlyph d="M13 5h8M13 9h5M13 15h8M13 19h5M3 5a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1l0 -4M3 15a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1l0 -4" />
  );
}

// Tabler `arrows-move`: drag the window from here.
export function MoveGlyph() {
  return (
    <TablerGlyph d="M18 9l3 3l-3 3M15 12h6M6 9l-3 3l3 3M3 12h6M9 18l3 3l3 -3M12 15v6M15 6l-3 -3l-3 3M12 3v6" />
  );
}

// Tabler `arrow-back-up`: back to the original place.
export function PutBackGlyph() {
  return <TablerGlyph d="M9 14l-4 -4l4 -4M5 10h11a4 4 0 1 1 0 8h-1" />;
}

// A keyboard: the shortcuts window.
export function KeyboardGlyph() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <rect x="1.75" y="4.75" width="16.5" height="10.5" rx="1.8" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M4.75 8h.01M7.4 8h.01M10 8h.01M12.6 8h.01M15.25 8h.01M7 12h6" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}
