import { createPortal } from "react-dom";
import { boardPalette, type BoardPalette } from "../providers/aws/boardPalette";
import type { AclRule, NetworkAcl } from "../providers/aws/networkAcl";
import { NETWORK_ACL_ICON, SECURITY_ICON_STROKE, SECURITY_ICON_VIEW } from "../providers/aws/securityIcons";
import type { Theme } from "../theme";
import { useEscapeLayer } from "./useEscapeLayer";

interface Props {
  acl: NetworkAcl;
  // The subnet it was opened from, highlighted in the list.
  subnetId: string;
  theme: Theme;
  onClose: () => void;
}

// The rules of one network ACL, in the ingress map's frame.
export default function NetworkAclWindow({ acl, subnetId, theme, onClose }: Props) {
  const palette = boardPalette(theme);
  useEscapeLayer(true, onClose, { fromInputs: true });
  const here = acl.subnets.find((s) => s.id === subnetId);
  return createPortal(
    <>
      <div className="detail-scrim" onMouseDown={onClose} aria-hidden="true" />
      <section className="imap acl-window" role="dialog" aria-modal="true" aria-label={`Network ACL ${acl.name}`}>
        <header className="imap-head">
          <span className="imap-glyph" aria-hidden="true">
            <AclGlyph palette={palette} />
          </span>
          <h2 className="imap-title">
            Network ACL {here && <span className="acl-window-of">Subnet {here.name}</span>}
          </h2>
          <button type="button" className="imap-close" aria-label="Close" title="Close (Esc)" onClick={onClose}>
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="M5 5l10 10M15 5 5 15" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
            </svg>
          </button>
        </header>
        <div className="acl-body">
          <div className="acl-side">
            <div className="acl-name">{acl.name}</div>
            {acl.name !== acl.aclId && <div className="acl-id">{acl.aclId}</div>}
            <p>
              {acl.isDefault
                ? "Default ACL. A subnet uses it when no other ACL is set."
                : "Custom ACL. Someone wrote it for these subnets."}
            </p>
            <h3>
              Subnets with this ACL <span>{acl.subnets.length}</span>
            </h3>
            <ul>
              {acl.subnets.map((s) => (
                <li key={s.id} className={s.id === subnetId ? "is-here" : undefined}>
                  <i
                    style={{ background: s.isPublic ? palette.subnetPublicFill : palette.subnetPrivateFill }}
                    title={s.isPublic ? "Public subnet" : "Private subnet"}
                  />
                  <span>
                    {s.name}
                    <code>{s.cidr}</code>
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <div className="acl-main">
            <Rules title="Ingress" peer="From" rules={acl.ingress} palette={palette} />
            <Rules title="Egress" peer="To" rules={acl.egress} palette={palette} />
          </div>
        </div>
      </section>
    </>,
    document.body,
  );
}

function Rules({ title, peer, rules, palette }: { title: string; peer: string; rules: AclRule[]; palette: BoardPalette }) {
  return (
    <div className="acl-col">
      <h3>
        {title} <span>Read from the top. The first match decides.</span>
      </h3>
      <div className="acl-row acl-col-head">
        <span>Rule</span>
        <span>Action</span>
        <span>Traffic</span>
        <span>{peer}</span>
      </div>
      <ol>
        {rules.map((rule, i) => (
          <li key={i} className={`acl-row${rule.last ? " is-last" : ""}`}>
            <span className="acl-number">{rule.number}</span>
            <span className="acl-action" style={{ color: rule.allow ? palette.protectRing : palette.deny }}>
              <svg viewBox="0 0 12 12" aria-hidden="true">
                <path
                  d={rule.allow ? "M1.8 6.4l2.7 2.7 5.5-6.2" : "M2.4 2.4l7.2 7.2M9.6 2.4l-7.2 7.2"}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              {rule.allow ? "Allow" : "Deny"}
            </span>
            <code>{rule.traffic}</code>
            <code>
              {rule.cidr}
              {rule.meaning && <em>{rule.meaning}</em>}
            </code>
          </li>
        ))}
      </ol>
    </div>
  );
}

function AclGlyph({ palette }: { palette: BoardPalette }) {
  return (
    <svg viewBox={`0 0 ${SECURITY_ICON_VIEW} ${SECURITY_ICON_VIEW}`} width="24" height="24">
      <g fill="none" strokeWidth={SECURITY_ICON_STROKE} strokeLinecap="round" strokeLinejoin="round">
        {NETWORK_ACL_ICON.map((s) => (
          <path key={s.color} d={s.d} stroke={palette[s.color]} />
        ))}
      </g>
    </svg>
  );
}
