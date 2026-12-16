import { MagnifierGlyph } from "./glyphs";

// The bottom-left magnifier tile. Unlike the other tiles it is always there:
// on, it takes the selected colour; off, the normal one.
export default function MagnifierTile({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      className={`fit-prompt magnifier-tile${on ? " is-on" : ""}`}
      aria-label="Magnifier"
      aria-pressed={on}
      title={on ? "Magnifier on: Esc or click here to turn it off" : "Magnifier"}
      // The lens is driven by the pointer: the tile keeps no focus, so an
      // Escape that turns the lens off leaves no focus ring behind.
      onClick={(e) => {
        e.currentTarget.blur();
        onToggle();
      }}
    >
      <span className="fit-prompt-icon">
        <MagnifierGlyph />
      </span>
    </button>
  );
}
