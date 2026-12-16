import { createPortal } from "react-dom";

import { cidrText } from "../../ipam/cidr";
import type { TagColor } from "../../types";
import type { IpamConflict } from "../../providers/aws/ipamModel";
import { RegionTag } from "./common";
import { useEscapeLayer } from "../useEscapeLayer";

interface Props {
  title: string;
  // What the list covers: "every pool" or one pool's range.
  scope: string;
  conflicts: readonly IpamConflict[];
  regions: ReadonlyMap<string, TagColor>;
  onPick: (c: IpamConflict) => void;
  onClose: () => void;
}

// The overlapping VPC ranges, over the whole screen. A row shows that
// overlap on the map and selects the first VPC; Escape or the scrim closes.
export default function OverlapModal({ title, scope, conflicts, regions, onPick, onClose }: Props) {
  useEscapeLayer(true, onClose, { fromInputs: true });

  return createPortal(
    <div className="ipam-modal-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="ipam-modal" role="dialog" aria-modal="true" aria-label={title}>
        <header className="ipam-modal-head">
          <div>
            <h2>{title}</h2>
            <span className="ipam-dim">
              {conflicts.length} in {scope}. Different VPCs sharing addresses; shared VPCs and default VPCs are left out.
            </span>
          </div>
          <button type="button" className="ipam-modal-close" aria-label="Close" onClick={onClose}>
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="M5 5l10 10M15 5 5 15" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
          </button>
        </header>
        <div className="ipam-modal-cols" aria-hidden="true">
          <span>Overlap</span>
          <span>First VPC</span>
          <span>Second VPC</span>
        </div>
        <div className="ipam-modal-body">
          {conflicts.map((c, i) => (
            <button type="button" key={i} className="ipam-modal-row" onClick={() => onPick(c)} title="Show on the map">
              <span className="ipam-cidr">{c.overlap.map(cidrText).join(", ")}</span>
              {[c.a, c.b].map((v) => (
                <span key={v.id} className="ipam-modal-vpc">
                  <span>
                    <strong>{v.name}</strong> <span className="ipam-cidr ipam-dim">{cidrText(v.cidr)}</span>
                  </span>
                  <span className="ipam-modal-meta">
                    <span className="ipam-dim">{v.accountName}</span>
                    <RegionTag region={v.region} colors={regions} />
                  </span>
                </span>
              ))}
            </button>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}
