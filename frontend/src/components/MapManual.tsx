import { useEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useRailTip } from "./panelChrome";
import { useEscapeLayer } from "./useEscapeLayer";
import { LegendGlyph } from "./glyphs";
import type { ManualSection, ManualSwatch } from "../providers/aws/mapManual";

interface Props {
  // The provider's manual: routes, traffic, objects.
  sections: ManualSection[];
  onClose: () => void;
  // The left menu's Legend icon, which gets the focus back.
  buttonRef: RefObject<HTMLButtonElement>;
  // The settings window is open: its keys are its own.
  paused?: boolean;
  // Expanded to the middle of the screen (the detail window holds its keys).
  onCenterChange?: (center: boolean) => void;
  // Over a modal (the ingress map): drawn above it, so it stays clickable.
  raised?: boolean;
}

// The map manual, titled "Legend": the detail window's glass beside the left
// menu, opened and closed by the menu's Legend icon. Expand opens it in the
// middle of the screen over the scrim; Escape docks it, then closes it. Holding
// Alt makes it see-through, like the detail window. It never resizes the canvas.
export default function MapManual({ sections, onClose, buttonRef, paused = false, onCenterChange, raised = false }: Props) {
  const tip = useRailTip("left");
  const [center, setCenter] = useState(false);
  const [peek, setPeek] = useState(false);
  const changeRef = useRef(onCenterChange);
  changeRef.current = onCenterChange;

  useEffect(() => changeRef.current?.(center), [center]);

  const ref = useRef<HTMLElement>(null);

  function close() {
    // Focus inside the window goes back to the icon, not to the page.
    if (ref.current?.contains(document.activeElement)) buttonRef.current?.focus();
    onClose();
  }

  // Escape docks an expanded manual and closes a docked one, when it is the
  // panel opened or used last.
  const raise = useEscapeLayer(
    true,
    () => {
      if (center) setCenter(false);
      else close();
    },
    { stage: center },
  );

  useEffect(() => {
    if (paused) return;
    const down = (e: KeyboardEvent) => {
      if (e.key === "Alt" && !center) setPeek(true);
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === "Alt") setPeek(false);
    };
    const reset = () => setPeek(false);
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", reset);
    return () => {
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", reset);
      setPeek(false);
    };
  }, [paused, center]);

  const classes = ["detail-window", "map-manual", center ? "is-center" : "is-corner"];
  if (peek) classes.push("is-peek");
  if (raised) classes.push("is-raised");

  const window_ = (
    <aside ref={ref} className={classes.join(" ")} aria-label="Legend" onPointerDown={raise}>
      <div className="detail-window-head">
        <button
          type="button"
          className="detail-window-title"
          disabled={center}
          onClick={close}
          title={center ? undefined : "Close"}
        >
          <span className="detail-window-glyph" aria-hidden="true">
            <LegendGlyph />
          </span>
          <span className="detail-window-names">
            <span className="panel-title">Legend</span>
          </span>
        </button>
        <button
          type="button"
          className="detail-window-btn"
          aria-label={center ? "Dock beside the menu" : "Expand to the middle of the screen"}
          onClick={() => {
            tip.clear();
            setCenter((v) => !v);
          }}
          {...tip.bind(center ? "Dock" : "Expand", center ? "Back beside the menu (Esc)" : "Opens in the middle of the screen")}
        >
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <path
              d={
                center
                  ? "M8.5 3.5v5h-5M11.5 16.5v-5h5M8.5 8.5 3.5 3.5M11.5 11.5l5 5"
                  : "M12.5 3.5h4v4M7.5 16.5h-4v-4M16.5 3.5l-5 5M3.5 16.5l5-5"
              }
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
        {!center && (
          <button
            type="button"
            className="detail-window-btn"
            aria-label="Close Legend"
            onClick={() => {
              tip.clear();
              close();
            }}
            {...tip.bind("Close", "Esc, or a click on the title")}
          >
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path
                d="M12 5 7 10l5 5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        )}
      </div>
      <div className="detail-window-body map-manual-body">
        {sections.map((s) => (
          <section key={s.title} className="map-manual-section">
            <h3 className="info-section-title">{s.title}</h3>
            <ul>
              {s.rows.map((r) => (
                <li key={r.name} className="map-manual-row">
                  <span className="map-manual-sample" aria-hidden="true">
                    {r.swatch ? (
                      <Swatch s={r.swatch} />
                    ) : r.icon ? (
                      <img src={r.icon} alt="" />
                    ) : null}
                  </span>
                  <span className="map-manual-text">
                    <span className="map-manual-name">{r.name}</span>
                    <span className="map-manual-desc">{r.text}</span>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      {tip.node}
    </aside>
  );
  if (!center) return window_;
  return createPortal(
    <>
      <div className={`detail-scrim${raised ? " is-raised" : ""}`} onMouseDown={() => setCenter(false)} aria-hidden="true" />
      {window_}
    </>,
    document.body,
  );
}

// A line sample drawn the way the map draws it.
function Swatch({ s }: { s: ManualSwatch }) {
  const lines = s.lines ?? 1;
  const w = s.weight ?? 4;
  const pitch = 4;
  if (s.arrow) return <FlowSwatch s={s} />;
  const ys = Array.from({ length: lines }, (_, i) => 8 + (i - (lines - 1) / 2) * pitch);
  return (
    <svg width="40" height="16" viewBox="0 0 40 16">
      {s.sheath && <rect x="0" y="3" width="40" height="10" rx="2" fill={s.sheath} />}
      {ys.map((y) => (
        <path key={y} d={`M0 ${y}h40`} stroke={s.color} strokeWidth={w} strokeDasharray={s.dashed ? "8 4" : undefined} opacity={s.alpha ?? 1} />
      ))}
      {s.highlight && <rect x="0" y="2" width="40" height="12" rx="6" fill={s.highlight.color} opacity={s.highlight.alpha} />}
      {s.via && <circle cx="20" cy="8" r="3.5" fill={s.color} opacity={s.alpha ?? 1} />}
    </svg>
  );
}

// Traffic: the board's dashes, each an arrow along the direction of travel.
function FlowSwatch({ s }: { s: ManualSwatch }) {
  return (
    <svg width="40" height="16" viewBox="0 0 40 16">
      <g transform={s.reverse ? "matrix(-1 0 0 1 40 0)" : undefined} fill={s.color}>
        {[0, 14, 28].map((x) => (
          <path key={x} d={`M${x} 6.5h5v-2.5l7 4-7 4v-2.5h-5Z`} />
        ))}
      </g>
    </svg>
  );
}
