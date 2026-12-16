import { useState } from "react";

import type { GraphNode } from "../types";
import type { IpamModel, IpamSearch, ReservationDef } from "../providers/aws/ipamModel";
import AccountMode from "./ipam/AccountMode";
import IpMode from "./ipam/IpMode";
import SuggestMode from "./ipam/SuggestMode";

export { accountColor } from "./ipam/common";

interface Props {
  model: IpamModel;
  // Accounts the search and the account filter leave; null keeps all.
  visibleAccounts: ReadonlySet<string> | null;
  tokens: string[];
  // The explorer search's result; null while nothing is searched.
  search: IpamSearch | null;
  defaultPools: boolean;
  selectedId: string | null;
  onSelect: (id: string | null, node: GraphNode | null) => void;
  onShowInTree: (nodeId: string) => void;
  onEditPools: () => void;
  onSaveReservation: (r: ReservationDef) => Promise<void>;
  onDeleteReservation: (id: string) => Promise<void>;
}

export type IpamMode = "account" | "ip" | "suggest";

const MODES: { id: IpamMode; name: string; hint: string }[] = [
  { id: "account", name: "Account", hint: "Pools by account, with the address map" },
  { id: "ip", name: "IP", hint: "Every range in address order" },
  { id: "suggest", name: "Suggestion", hint: "Pick a range for a new account, VPC or subnet" },
];

// IPAM's three modes. Each stays mounted when another is picked, so
// switching back finds it as it was.
export default function IpamView(props: Props) {
  const [mode, setMode] = useState<IpamMode>("account");
  return (
    <div className="ipam-shell">
      <div className="ipam-modes" role="tablist" aria-label="IPAM mode">
        {MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            role="tab"
            aria-selected={mode === m.id}
            className={`ipam-mode${mode === m.id ? " is-on" : ""}`}
            onClick={() => setMode(m.id)}
            title={m.hint}
          >
            <ModeGlyph mode={m.id} />
            <span className="ipam-mode-name">{m.name}</span>
            <span className="ipam-mode-hint">{m.hint}</span>
          </button>
        ))}
      </div>
      <div className="ipam-panes">
        <div className={`ipam-pane${mode === "account" ? "" : " is-parked"}`} role="tabpanel" aria-hidden={mode !== "account" || undefined}>
          <AccountMode
            model={props.model}
            visibleAccounts={props.visibleAccounts}
            tokens={props.tokens}
            search={props.search}
            defaultPools={props.defaultPools}
            selectedId={props.selectedId}
            onSelect={props.onSelect}
            onShowInTree={props.onShowInTree}
            onEditPools={props.onEditPools}
          />
        </div>
        <div className={`ipam-pane${mode === "ip" ? "" : " is-parked"}`} role="tabpanel" aria-hidden={mode !== "ip" || undefined}>
          <IpMode
            model={props.model}
            visibleAccounts={props.visibleAccounts}
            tokens={props.tokens}
            search={props.search}
            selectedId={props.selectedId}
            onSelect={props.onSelect}
            onShowInTree={props.onShowInTree}
          />
        </div>
        <div className={`ipam-pane${mode === "suggest" ? "" : " is-parked"}`} role="tabpanel" aria-hidden={mode !== "suggest" || undefined}>
          <SuggestMode model={props.model} onSave={props.onSaveReservation} onDelete={props.onDeleteReservation} />
        </div>
      </div>
    </div>
  );
}

function ModeGlyph({ mode }: { mode: IpamMode }) {
  const common = { fill: "none", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  return (
    <svg className="ipam-mode-icon" viewBox="0 0 20 20" aria-hidden="true">
      {mode === "account" && (
        <>
          <rect x="3" y="3" width="6" height="6" rx="1.5" {...common} />
          <rect x="11" y="3" width="6" height="6" rx="1.5" {...common} />
          <rect x="3" y="11" width="6" height="6" rx="1.5" {...common} />
          <rect x="11" y="11" width="6" height="6" rx="1.5" {...common} />
        </>
      )}
      {mode === "ip" && <path d="M4 5h12M4 10h12M4 15h12M2 5h.01M2 10h.01M2 15h.01" {...common} />}
      {mode === "suggest" && <path d="M10 2.5v2M4.7 4.7l1.4 1.4M15.3 4.7l-1.4 1.4M7 15h6M7.5 17.5h5M6.5 11.5a4 4 0 1 1 7 0c-.6.8-1 1.6-1 2.5h-5c0-.9-.4-1.7-1-2.5Z" {...common} />}
    </svg>
  );
}
