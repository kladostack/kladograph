// Shown on the canvas until the first board is laid out: the board's own
// shape in the canvas tones -- tier titles over rows of collapsed cards -- so
// the page reads as the map arriving rather than an empty screen.
const TIERS = [1, 1, 1, 14];

export default function BoardSkeleton() {
  return (
    <div className="board-skeleton" role="status" aria-label="Loading the map">
      {TIERS.map((cards, i) => (
        <div className="bs-tier" key={i} aria-hidden="true">
          <div className="bs-title" />
          <div className="bs-cards">
            {Array.from({ length: cards }, (_, j) => (
              <div className="bs-card" key={j} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
