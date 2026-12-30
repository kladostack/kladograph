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

// An open book: the documentation and the map manual.
export function BookGlyph() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <path
        d="M10 5.5C8.5 4.3 6.3 3.8 3.5 4v11c2.8-.2 5 .3 6.5 1.5 1.5-1.2 3.7-1.7 6.5-1.5V4c-2.8-.2-5 .3-6.5 1.5Zm0 0v11"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  );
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
