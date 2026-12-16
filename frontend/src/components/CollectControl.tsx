import { useEffect, useState } from "react";
import { collectState, type Schedule } from "../collectControl";
import type { CollectorStatus } from "../types";
import ConfirmModal from "./ConfirmModal";
import { useRailTip } from "./panelChrome";

interface Props {
  status: CollectorStatus | null;
  canWrite: boolean;
  onSchedule: (mode: Schedule) => Promise<void>;
  onCollect: () => Promise<void>;
}

// A down arrow into a tray: collect from the accounts.
function CollectGlyph() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <path
        d="M10 3v9M6.5 8.5 10 12l3.5-3.5M3.5 13v2.5a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1V13"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

// The toolbar's collection control: Auto (the install's interval) or Manual,
// and Collect now on the manual side. Disabled controls stay focusable with
// aria-disabled, so their tooltip still says why.
export default function CollectControl({ status, canWrite, onSchedule, onCollect }: Props) {
  const tip = useRailTip("below");
  const [pending, setPending] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const state = collectState(status, canWrite, pending);
  const requestedAt = status?.requestedAt ?? 0;
  // The status carries the request now: it says when a cycle picks it up.
  useEffect(() => setPending(false), [requestedAt]);

  const collect = () => {
    setConfirming(false);
    setPending(true);
    onCollect().catch(() => setPending(false));
  };
  const switchTo = (mode: Schedule) => {
    if (mode === state.mode) return;
    void onSchedule(mode).catch(() => undefined);
  };

  // The side in use is not a button to press; only the other one is.
  const autoOff = !state.canSwitch || !state.canAuto || state.mode === "auto";
  const manualOff = !state.canSwitch || state.mode === "manual";
  const autoTip = state.why ?? (state.canAuto ? `Collect every ${state.intervalText ?? "interval"}` : "No interval set at install");
  const nowTip =
    state.why ??
    (state.mode === "auto"
      ? "Switch to Manual first"
      : state.requested
        ? "Waiting for the collector to start"
        : state.running
          ? "Start the running collection over"
          : "Collect every account now");
  const progress = status?.cycle
    ? `${status.cycle.done ?? 0} of ${status.cycle.accounts} account${status.cycle.accounts === 1 ? "" : "s"}`
    : "";

  return (
    <div className="tb-cell tb-collect" role="group" aria-label="Collection">
      <div className="tb-seg">
        <button
          type="button"
          className="tb-seg-btn"
          aria-pressed={state.mode === "auto"}
          aria-disabled={autoOff}
          onClick={() => !autoOff && switchTo("auto")}
          {...tip.bind("Auto", autoTip)}
        >
          Auto
        </button>
        <button
          type="button"
          className="tb-seg-btn"
          aria-pressed={state.mode === "manual"}
          aria-disabled={manualOff}
          onClick={() => !manualOff && switchTo("manual")}
          {...tip.bind("Manual", state.why ?? "Collect only on Collect now")}
        >
          Manual
        </button>
      </div>
      <button
        type="button"
        className="tb-collect-now"
        aria-disabled={!state.canCollect}
        onClick={() => {
          if (!state.canCollect) return;
          tip.clear();
          if (state.running) setConfirming(true);
          else collect();
        }}
        {...tip.bind("Collect now", nowTip)}
      >
        <CollectGlyph />
        <span>{state.requested ? "Requested…" : "Collect now"}</span>
      </button>
      {confirming && (
        <ConfirmModal
          title="Start the collection over?"
          confirmLabel="Start over"
          onConfirm={collect}
          onCancel={() => setConfirming(false)}
        >
          <p>
            A collection is running{progress ? ` (${progress} done)` : ""}. The account in progress finishes, then the
            collection starts again from the first account.
          </p>
        </ConfirmModal>
      )}
      {tip.node}
    </div>
  );
}
