import type { NoticeLevel } from "../notices";

// Error: a circle with a cross. Warning: a triangle with a bar. Info: a
// circle with an i. The shape tells the level apart without the colour.
export function NoticeGlyph({ level }: { level: NoticeLevel }) {
  if (level === "error") {
    return (
      <svg className="nt-glyph" viewBox="0 0 20 20" aria-hidden="true">
        <circle cx="10" cy="10" r="7.5" fill="none" stroke="currentColor" strokeWidth="1.7" />
        <path d="M7.2 7.2l5.6 5.6M12.8 7.2l-5.6 5.6" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      </svg>
    );
  }
  if (level === "warning") {
    return (
      <svg className="nt-glyph" viewBox="0 0 20 20" aria-hidden="true">
        <path d="M10 2.8 18 16.6H2z" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
        <path d="M10 8v4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
        <circle cx="10" cy="14.3" r="1" fill="currentColor" />
      </svg>
    );
  }
  return (
    <svg className="nt-glyph" viewBox="0 0 20 20" aria-hidden="true">
      <circle cx="10" cy="10" r="7.5" fill="none" stroke="currentColor" strokeWidth="1.7" />
      <path d="M10 9v5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      <circle cx="10" cy="6.3" r="1" fill="currentColor" />
    </svg>
  );
}
