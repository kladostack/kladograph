import { useEffect, useRef, useState, type CSSProperties } from "react";
import { getColor, getIconPath } from "../providers/aws/icons";
import type { GraphNode } from "../types";
import type { Selection } from "./TopologyGraph";
import { usePanelDrag } from "./usePanelDrag";
import { usePanelMove } from "./usePanelMove";
import { MoveGlyph, PutBackGlyph } from "./glyphs";
import { useRailTip } from "./panelChrome";
import {
  DETAIL_DOCK_W,
  DETAIL_OPEN_MIN_H,
  DETAIL_ROLLED_H,
  MENU_COLUMN_W,
  initialDetailRolled,
  saveDetailRolled,
  type DetailPlace,
} from "../detailWindow";
import { aclKind, type NetworkAcl } from "../providers/aws/networkAcl";
import type { SecurityKind } from "../providers/aws/securityObjects";
import { useEscapeLayer } from "./useEscapeLayer";

interface Props {
  selection: Selection;
  // The settings window or another panel is in front: no Alt see-through.
  paused?: boolean;
  // A modal that feeds it is open (the ingress map): it floats over it.
  raised?: boolean;
  // Held open, docked, from the toolbar to the bottom of the screen: no
  // roll, no expand, Escape passes through (the account tree).
  pinned?: boolean;
  // The selected subnet's network ACL and how many security groups it uses,
  // each listed as a link to its window.
  networkAcl?: NetworkAcl;
  securityGroupCount?: number;
  onOpenSecurity?: (kind: SecurityKind, ownerId: string) => void;
}

// Property keys rendered by dedicated sections (skipped by the generic table).
const SPECIAL_KEYS = new Set([
  // Shown as a link (SecuritySection).
  "securityGroupCount",
  "cidrs",
  "cidr",
  "routes",
  "public",
  "name",
  "subnets",
  "nodeId",
  "tags",
  // Direct Connect: `note` is shown as a sentence under the header.
  "note",
  "uncollected",
]);

// Plain lists. These are not the subnet/TGW `routes` highlight.
const LIST_FIELDS: { key: string; title: string }[] = [
  { key: "vpnRoutes", title: "VPN routes" },
  { key: "addresses", title: "Addresses" },
  { key: "outsideIpAddress", title: "Outside IP addresses" },
  { key: "connections", title: "Connections" },
  { key: "associations", title: "Associated gateways" },
  { key: "cloudWan", title: "Cloud WAN core networks" },
  { key: "directConnect", title: "Direct Connect" },
  { key: "virtualInterfaces", title: "Virtual interfaces" },
  { key: "customerNetworks", title: "Customer networks" },
];

// One object for several resources: its id means nothing to a reader.
const MADE_BY_MAP = new Set(["DirectConnect", "CustomerNetworks"]);

// Already printed inside each `addresses` line.
const ADDRESS_SCALARS = ["publicIp", "privateIp", "isPrimary"];

// The detail window: a console readout docked over the top-right of the map.
// Its title bar is always there; a click on it rolls the readout down or up,
// and a new selection rolls it down. The glass is translucent
// (`--detail-alpha`, Settings > General) and never resizes the canvas.
// Expand moves it to the middle of the screen at the settings window's size,
// opaque and in the theme's own colours. An object under the docked window is
// reached by holding Alt (see-through, clicks pass to the map) or by rolling
// the window up, or by moving the window with the move icon.
export default function InfoPanel({ selection, paused = false, raised = false, pinned = false, networkAcl, securityGroupCount, onOpenSecurity }: Props) {
  const ref = useRef<HTMLElement>(null);
  // Its left edge stops at the left menu, also once the window was moved.
  const drag = usePanelDrag(DETAIL_DOCK_W, 300, 720, "west", () => (ref.current?.getBoundingClientRect().right ?? Infinity) - MENU_COLUMN_W);
  const tip = useRailTip("below");
  const [peek, setPeek] = useState(false);
  const [rolled, setRolled] = useState(initialDetailRolled);
  const [centerWanted, setCenter] = useState(false);
  const center = centerWanted && !pinned;
  useEffect(() => {
    if (pinned) setCenter(false);
  }, [pinned]);
  const need = rolled ? DETAIL_ROLLED_H : DETAIL_OPEN_MIN_H;
  const move = usePanelMove(ref, { enabled: !center && !pinned, need, inset: MENU_COLUMN_W });
  const place = center || pinned ? null : move.place;
  // The tip belongs to the icon's old spot.
  const clearTip = tip.clear;
  const { moving } = move;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => clearTip(), [moving]);
  const moved = move.place !== null;

  // The toolbar ends where the docked title bar starts. Kept while expanded,
  // so the toolbar does not shift. Moved, the corner stays free for its return.
  useEffect(() => {
    const root = document.documentElement.style;
    if (place && root.getPropertyValue("--detail-dock-w")) return;
    root.setProperty("--detail-dock-w", `${drag.width}px`);
  }, [drag.width, place]);
  // A view with no detail window (IPAM) gets the toolbar's full width back.
  useEffect(
    () => () => {
      document.documentElement.style.removeProperty("--detail-dock-w");
    },
    [],
  );

  // Only the reader rolls the readout up or down (title, chevron, Escape),
  // and the choice is kept. A new selection behind a rolled bar lights the
  // edge and dots the chevron until the reader opens it. Dropping the
  // selection leaves the readout as it is, showing its empty message.
  const [news, setNews] = useState(false);
  const rolledRef = useRef(rolled);
  rolledRef.current = rolled;
  const pinnedRef = useRef(pinned);
  pinnedRef.current = pinned;
  const selectedId = selection ? selection.data.id : null;
  useEffect(() => {
    if (selectedId === null) {
      setNews(false);
    } else if (rolledRef.current && !pinnedRef.current) {
      setNews(true);
    }
  }, [selectedId]);
  useEffect(() => {
    if (!rolled) setNews(false);
    saveDetailRolled(rolled);
  }, [rolled]);

  // Escape steps the window back one stage (expanded to docked, docked to
  // rolled up) when it is the panel opened or used last.
  const raise = useEscapeLayer(
    !pinned && (center || !rolled),
    () => {
      if (center) setCenter(false);
      else setRolled(true);
    },
    { stage: `${center}:${rolled}` },
  );

  useEffect(() => {
    if (paused) return;
    const down = (e: KeyboardEvent) => {
      if (e.key !== "Alt" || center) return;
      // Alt alone would focus the browser menu on some systems.
      e.preventDefault();
      setPeek(true);
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === "Alt") setPeek(false);
    };
    // A key released while the browser is not focused never arrives.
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

  const name = selection?.kind === "node" ? selection.data.properties["name"] : undefined;
  const title = !selection
    ? "Resource Detail"
    : selection.kind === "node"
      ? selection.name || (typeof name === "string" && name) || selection.data.id
      : selection.data.type;
  const showBody = pinned || center || !rolled;
  const classes = ["detail-window", center ? "is-center" : "is-docked"];
  if (place) classes.push("is-moved");
  if (moving) classes.push("is-moving");
  if (peek) classes.push("is-peek");
  if (pinned) classes.push("is-pinned");
  if (raised) classes.push("is-raised");
  if (!showBody) classes.push("is-rolled");
  if (!selection) classes.push("is-empty");
  const flagged = news && !showBody;
  if (flagged) classes.push("has-news");

  const window_ = (
    <aside
      ref={ref}
      className={classes.join(" ")}
      style={center ? undefined : { width: drag.width, ...(place && placeStyle(place, need, drag.width)) }}
      aria-label="Resource Detail"
      onPointerDown={raise}
    >
      {!center && (
        <div
          className="panel-resize panel-resize-left"
          onPointerDown={drag.onPointerDown}
          onPointerMove={drag.onPointerMove}
          onPointerUp={drag.onPointerUp}
          onPointerCancel={drag.onPointerCancel}
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize details"
        />
      )}
      {flagged && <span key={selectedId ?? ""} className="detail-window-pulse" aria-hidden="true" />}
      <div className="detail-window-head">
        <button
          type="button"
          className="detail-window-title"
          aria-expanded={showBody}
          disabled={center || pinned}
          onClick={() => setRolled((v) => !v)}
          title={center || pinned ? undefined : showBody ? "Roll up" : "Roll down"}
        >
          <span className="detail-window-glyph" aria-hidden="true">
            <SelectionGlyph selection={selection} />
          </span>
          <span className="detail-window-names">
            <span className="panel-title">{title}</span>
            {(!selection || !showBody) && (
              <span className="detail-window-sub">
                {!selection ? "Nothing selected" : selection.kind === "node" ? selection.data.label : "Link"}
              </span>
            )}
          </span>
        </button>
        {!center && !pinned && (
          <button
            type="button"
            className="detail-window-btn detail-window-move"
            aria-label={moved ? "Return to the corner" : "Move with a drag or the arrow keys"}
            {...move.handle}
            onPointerDown={(e) => {
              tip.clear();
              move.handle.onPointerDown(e);
            }}
            onClick={() => {
              tip.clear();
              move.handle.onClick();
            }}
            {...tip.bind(moved ? "Return" : "Move", moved ? "Back to the corner. Drag to move it again" : "Drag from here, or use the arrow keys")}
          >
            {moved ? <PutBackGlyph /> : <MoveGlyph />}
          </button>
        )}
        {!pinned && (
        <button
          type="button"
          className="detail-window-btn"
          aria-label={center ? (moved ? "Dock where it was" : "Dock to the corner") : "Expand to the middle of the screen"}
          onClick={() => {
            tip.clear();
            setCenter((v) => !v);
          }}
          {...tip.bind(center ? "Dock" : "Expand", center ? (moved ? "Back to where it was (Esc)" : "Back to the corner (Esc)") : "Opens in the middle of the screen")}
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
        )}
        {!center && !pinned && (
          <button
            type="button"
            className={`detail-window-btn${flagged ? " has-flag" : ""}`}
            aria-label={showBody ? "Roll up to the title bar" : flagged ? "Roll down (new selection)" : "Roll down"}
            aria-expanded={showBody}
            onClick={() => {
              tip.clear();
              setRolled((v) => !v);
            }}
            {...tip.bind(showBody ? "Roll up" : "Roll down", showBody ? "Esc, or a click on the title" : "Or a click on the title")}
          >
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path
                d={showBody ? "M6 11.5l4-4 4 4" : "M6 8.5l4 4 4-4"}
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
      {showBody && (
        <div className="detail-window-body info-panel-body">
          {selection ? (
            <PanelBody selection={selection} networkAcl={networkAcl} securityGroupCount={securityGroupCount} onOpenSecurity={onOpenSecurity} />
          ) : (
            <div className="info-empty">Click an object on the map to read its details here.</div>
          )}
        </div>
      )}
      {showBody && !center && <div className="detail-window-hint">Hold Alt to see and click through</div>}
      {!moving && tip.node}
    </aside>
  );
  if (!center) return window_;
  return (
    <>
      <div className={`detail-scrim${raised ? " is-raised" : ""}`} onMouseDown={() => setCenter(false)} aria-hidden="true" />
      {window_}
    </>
  );
}

// A moved window's place, for the stylesheet, which keeps it inside the canvas
// when the browser window or the readout changes size.
function placeStyle(place: DetailPlace, need: number, width: number) {
  return {
    "--at-right": `${place.right}px`,
    "--at-top": `${place.top}px`,
    "--need": `${need}px`,
    "--w": `${width}px`,
    "--menu-w": `${MENU_COLUMN_W}px`,
  } as CSSProperties;
}

// The selected object's icon, or its label's initial on its colour when the
// label has no icon.
function SelectionGlyph({ selection }: { selection: Selection }) {
  if (!selection) {
    // An inspector card: a title bar over key / value rows.
    return (
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <rect x="2.75" y="2.75" width="14.5" height="14.5" rx="2.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path d="M2.75 6.75h14.5" stroke="currentColor" strokeWidth="1.5" />
        <path
          d="M5.5 9.75h2.5M10 9.75h4.5M5.5 12.25h2.5M10 12.25h3M5.5 14.75h2.5M10 14.75h4"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  if (selection.kind === "node") {
    const icon = getIconPath(selection.data.label);
    if (icon) return <img src={icon} alt="" />;
    return (
      <span className="selection-initial" style={{ background: getColor(selection.data.label) }}>
        {selection.data.label.slice(0, 1)}
      </span>
    );
  }
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <path d="M3.5 14.5 16.5 5.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="3.5" cy="14.5" r="2.2" fill="currentColor" />
      <circle cx="16.5" cy="5.5" r="2.2" fill="currentColor" />
    </svg>
  );
}

// Another account's VPC on an account view: whose it is comes first.
function AccountSection({ account }: { account: { id: string; name: string } }) {
  return (
    <div className="info-section">
      <div className="info-section-title">Account</div>
      <KeyValueTable
        rows={[
          ["name", account.name],
          ["id", account.id],
        ]}
      />
    </div>
  );
}

// What guards the selected subnet. Each value opens its window.
function SecuritySection({ id, acl, groups, onOpen }: { id: string; acl?: NetworkAcl; groups?: number; onOpen?: Props["onOpenSecurity"] }) {
  if (!acl && !groups) return null;
  return (
    <div className="info-section">
      <table className="prop-table">
        <tbody>
          {acl && (
            <tr>
              <td className="prop-key">Network ACL</td>
              <td>
                <button type="button" className="info-link" onClick={() => onOpen?.("acl", id)}>
                  {acl.name}
                </button>{" "}
                <span className="info-link-note">({aclKind(acl)})</span>
              </td>
            </tr>
          )}
          {!!groups && (
            <tr>
              <td className="prop-key">Security groups</td>
              <td>
                <button type="button" className="info-link" onClick={() => onOpen?.("sg", id)}>
                  {groups} in use here
                </button>
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function PanelBody({ selection, networkAcl, securityGroupCount, onOpenSecurity }: Pick<Props, "selection" | "networkAcl" | "securityGroupCount" | "onOpenSecurity">) {
  if (!selection) {
    return <div className="info-empty">Select a node or link to see details.</div>;
  }

  if (selection.kind === "node") {
    const node = selection.data;
    const name = node.properties["name"];
    return (
      <>
        <div className="info-header" style={{ borderColor: getColor(node.label) }}>
          <span className="info-badge" style={{ background: getColor(node.label) }}>
            {node.label === "ShieldTier" ? "AWS Shield" : node.label}
          </span>
          {/* A Shield object is one per tier, so its id means nothing to a reader. */}
          <span className="info-id">
            {node.label === "ShieldTier" ? `Shield Advanced, ${String(node.properties["tier"])}` : MADE_BY_MAP.has(node.label) ? String(name) : node.id}
          </span>
        </div>
        {fieldText(node.properties["note"]) && <p className="info-section">{fieldText(node.properties["note"])}</p>}
        {selection.account && <AccountSection account={selection.account} />}
        <LoadBalancerSection node={node} />
        <ApiGatewaySection node={node} />
        <CloudFrontSection node={node} />
        <ProtectionSection node={node} />
        <WafWebAclSection node={node} />
        <ShieldTierSection node={node} />
        <NodeHighlights node={node} />
        <SecuritySection id={node.id} acl={networkAcl} groups={securityGroupCount} onOpen={onOpenSecurity} />
        <ListSections properties={node.properties} />
        <PropertyTable properties={node.properties} skip={skipKeys(node.properties, node.label)} />
        <TagsSection tags={node.properties["tags"]} name={name} />
      </>
    );
  }

  const edge = selection.data;
  return (
    <>
      <div className="info-header">
        <span className="info-badge edge-badge">{edge.type}</span>
      </div>
      <table className="prop-table">
        <tbody>
          <tr>
            <td className="prop-key">source</td>
            <td>{edge.source}</td>
          </tr>
          <tr>
            <td className="prop-key">target</td>
            <td>{edge.target}</td>
          </tr>
        </tbody>
      </table>
      <ListSections properties={edge.properties} />
      <PropertyTable properties={edge.properties} skip={skipKeys(edge.properties)} />
      <TagsSection tags={edge.properties["tags"]} name={edge.properties["name"]} />
    </>
  );
}

function asList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map(String).filter((item) => item.trim() !== "");
}

function isBlank(value: unknown): boolean {
  return value === null || value === undefined || (typeof value === "string" && value.trim() === "");
}

function isScalar(value: unknown): boolean {
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean";
}

function skipKeys(properties: Record<string, unknown>, label?: string): Set<string> {
  const skip = new Set(SPECIAL_KEYS);
  if (label === "LoadBalancer") {
    for (const key of ["dnsName", "scheme", "state", "type", "ipAddressType", "publicIp", "subnetCidrs", "lbArn", "allocationIds"]) {
      skip.add(key);
    }
  }
  if (label === "ApiGateway") {
    for (const key of ["apiArn", "apiId", "protocol", "endpointType", "endpoint", "methods", "description", "accountId", "region"]) {
      skip.add(key);
    }
  }
  if (label === "CloudFront") {
    for (const key of ["distributionId", "domainName", "status", "accountId", "origins", "behaviors"]) {
      skip.add(key);
    }
  }
  if (label === "WafWebAcl") {
    for (const key of WAF_KEYS) skip.add(key);
  }
  if (label === "ShieldTier") {
    for (const key of SHIELD_KEYS) skip.add(key);
  }
  for (const key of ["webAclArn", "webAclName", "shieldProtection", "integratedLoadBalancers"]) skip.add(key);
  if (asList(properties["addresses"]).length > 0) {
    for (const key of ADDRESS_SCALARS) skip.add(key);
  }
  return skip;
}

// Routes come in as "<cidr> GW:<target>"; color the CIDR blue and gateway green.
function RouteRow({ route }: { route: string }) {
  const marker = " GW:";
  const idx = route.indexOf(marker);
  if (idx === -1) {
    return (
      <li className="route-item">
        <span className="route-cidr">{route}</span>
      </li>
    );
  }
  const cidr = route.slice(0, idx).trim();
  const gw = route.slice(idx + marker.length).trim();
  return (
    <li className="route-item">
      <span className="route-cidr">{cidr}</span>
      <span className="route-arrow">&rarr;</span>
      <span className="route-gw">{gw}</span>
    </li>
  );
}

// Subnet detail rows come in as "<name> \u2192 <cidr>"; color name dark, cidr blue.
function SubnetRow({ entry }: { entry: string }) {
  const idx = entry.indexOf("\u2192");
  if (idx === -1) {
    return (
      <li className="route-item">
        <span className="route-gw">{entry}</span>
      </li>
    );
  }
  const name = entry.slice(0, idx).trim();
  const cidr = entry.slice(idx + 1).trim();
  return (
    <li className="route-item">
      <span className="route-gw">{name}</span>
      <span className="route-arrow">&rarr;</span>
      <span className="route-cidr">{cidr}</span>
    </li>
  );
}

function formatPublicIp(value: unknown): string {
  if (Array.isArray(value)) {
    const items = value.map((item) => String(item).trim()).filter((item) => item !== "");
    return items.length > 0 ? items.join(", ") : "none";
  }
  if (typeof value === "string" && value.trim()) return value.trim();
  return "none";
}

function asRecords(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is Record<string, unknown> => !!item && typeof item === "object" && !Array.isArray(item),
  );
}

function fieldText(value: unknown): string {
  return typeof value === "string" && value.trim() ? value.trim() : "";
}

function KeyValueTable({ rows }: { rows: [string, string][] }) {
  return (
    <table className="prop-table">
      <tbody>
        {rows.map(([key, value]) => (
          <tr key={key}>
            <td className="prop-key">{key}</td>
            <td>{value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// Rows for the properties that have a value, in the order given.
function presentRows(p: Record<string, unknown>, fields: [string, string][]): [string, string][] {
  const rows: [string, string][] = [];
  for (const [label, key] of fields) {
    const value = p[key];
    if (typeof value === "string" ? value.trim() : typeof value === "number" || typeof value === "boolean") {
      rows.push([label, String(value)]);
    }
  }
  return rows;
}

const WAF_KEYS = [
  "webAclArn",
  "webAclId",
  "scope",
  "capacity",
  "defaultAction",
  "description",
  "managedByFirewallManager",
  "labelNamespace",
  "ruleCount",
  "rules",
  "protectedResources",
  "accountId",
  "region",
];

const SHIELD_KEYS = [
  "tier",
  "protections",
  "subscriptionStart",
  "subscriptionEnd",
  "timeCommitmentSeconds",
  "autoRenew",
  "proactiveEngagementStatus",
  "accountId",
];

// What sits in front of an ingress object. Absent when nothing does.
function ProtectionSection({ node }: { node: GraphNode }) {
  const rows = presentRows(node.properties, [
    ["Web ACL", "webAclName"],
    ["Shield Advanced", "shieldProtection"],
    ["Load Balancers", "integratedLoadBalancers"],
  ]);
  if (rows.length === 0) return null;
  return (
    <div className="info-section">
      <KeyValueTable rows={rows} />
    </div>
  );
}

function WafWebAclSection({ node }: { node: GraphNode }) {
  if (node.label !== "WafWebAcl") return null;
  const p = node.properties;
  const rules = asRecords(p["rules"]);
  const resources = asList(p["protectedResources"]);
  const rows = presentRows(p, [
    ["Web ACL id", "webAclId"],
    ["Scope", "scope"],
    ["Region", "region"],
    ["Capacity (WCU)", "capacity"],
    ["Default action", "defaultAction"],
    ["Rules", "ruleCount"],
    ["Description", "description"],
    ["Firewall Manager", "managedByFirewallManager"],
    ["Label namespace", "labelNamespace"],
    ["Account", "accountId"],
    ["ARN", "webAclArn"],
  ]);
  return (
    <div className="info-section">
      <KeyValueTable rows={rows} />
      <div className="info-section-title">Rules</div>
      {rules.length === 0 ? (
        <div>none</div>
      ) : (
        <ul className="info-list route-list">
          {rules.map((rule, index) => {
            const name = fieldText(rule["name"]) || "none";
            return (
              <li key={`${index}:${name}`} className="route-item">
                <span className="route-gw">{name}</span>
                <span className="route-arrow">&rarr;</span>
                <span className="route-cidr">{fieldText(rule["action"]) || fieldText(rule["type"]) || "none"}</span>
              </li>
            );
          })}
        </ul>
      )}
      <div className="info-section-title">Protected resources</div>
      {resources.length === 0 ? (
        <div>none</div>
      ) : (
        <ul className="info-list">
          {resources.map((resource) => (
            <li key={resource}>
              <code>{resource}</code>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ShieldTierSection({ node }: { node: GraphNode }) {
  if (node.label !== "ShieldTier") return null;
  const p = node.properties;
  const protections = asRecords(p["protections"]);
  const rows = presentRows(p, [
    ["Account", "accountId"],
    ["Tier", "tier"],
    ["Subscription start", "subscriptionStart"],
    ["Subscription end", "subscriptionEnd"],
    ["Auto renew", "autoRenew"],
    ["Proactive engagement", "proactiveEngagementStatus"],
  ]);
  return (
    <div className="info-section">
      <KeyValueTable rows={rows} />
      <div className="info-section-title">Protections</div>
      <ul className="info-list route-list">
        {protections.map((row, index) => {
          const name = fieldText(row["name"]) || "none";
          const resource = fieldText(row["resource"]) || "none";
          const automatic = fieldText(row["l7AutoResponse"]);
          return (
            <li key={`${index}:${name}`} className="route-item">
              <span className="route-gw">{name}</span>
              <span className="route-arrow">&rarr;</span>
              <span className="route-cidr">{automatic ? `${resource} (L7 auto response ${automatic})` : resource}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function CloudFrontSection({ node }: { node: GraphNode }) {
  if (node.label !== "CloudFront") return null;
  const p = node.properties;
  const rows: [string, string][] = [];
  const add = (label: string, key: string) => {
    const value = fieldText(p[key]);
    if (value) rows.push([label, value]);
  };
  add("Name", "name");
  add("Distribution id", "distributionId");
  add("Domain name", "domainName");
  add("Status", "status");
  add("Account", "accountId");
  const origins = asRecords(p["origins"]);
  const behaviors = asRecords(p["behaviors"]);
  return (
    <div className="info-section">
      {rows.length > 0 && (
        <table className="prop-table">
          <tbody>
            {rows.map(([key, value]) => (
              <tr key={key}>
                <td className="prop-key">{key}</td>
                <td>{value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="info-section-title">Origins</div>
      {origins.length === 0 ? (
        <div>none</div>
      ) : (
        <ul className="info-list">
          {origins.map((origin, index) => {
            const name = fieldText(origin["name"]) || "none";
            const domain = fieldText(origin["domain"]) || "none";
            return (
              <li key={`${index}:${name}:${domain}`} className="route-item">
                <span className="route-gw">{name}</span>
                <span className="route-cidr">{domain}</span>
              </li>
            );
          })}
        </ul>
      )}
      <div className="info-section-title">Behaviours</div>
      {behaviors.length === 0 ? (
        <div>none</div>
      ) : (
        <ul className="info-list route-list">
          {behaviors.map((behavior, index) => {
            const path = fieldText(behavior["pathPattern"]) || "none";
            const target = fieldText(behavior["target"]) || "none";
            return (
              <li key={`${index}:${path}:${target}`} className="route-item">
                <span className="route-cidr">{path}</span>
                <span className="route-arrow">&rarr;</span>
                <span className="route-gw">{target}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function endpointList(value: unknown): string[] {
  if (typeof value === "string" && value.trim()) return [value.trim()];
  return asList(value);
}

function ApiGatewaySection({ node }: { node: GraphNode }) {
  if (node.label !== "ApiGateway") return null;
  const p = node.properties;
  const rows: [string, string][] = [];
  const add = (label: string, key: string) => {
    const value = fieldText(p[key]);
    if (value) rows.push([label, value]);
  };
  add("Protocol", "protocol");
  add("Endpoint type", "endpointType");
  add("API id", "apiId");
  add("Region", "region");
  add("Description", "description");
  const endpoints = endpointList(p["endpoint"]);
  const methods = asRecords(p["methods"])
    .map((row) => ({ method: fieldText(row["method"]), path: fieldText(row["path"]) }))
    .filter((row) => row.method || row.path)
    .sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));
  return (
    <div className="info-section">
      {rows.length > 0 && (
        <table className="prop-table">
          <tbody>
            {rows.map(([key, value]) => (
              <tr key={key}>
                <td className="prop-key">{key}</td>
                <td>{value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="info-section-title">Endpoints</div>
      {endpoints.length === 0 ? (
        <div>none</div>
      ) : (
        <ul className="info-list">
          {endpoints.map((endpoint) => (
            <li key={endpoint}>
              <code>{endpoint}</code>
            </li>
          ))}
        </ul>
      )}
      <div className="info-section-title">Methods</div>
      {methods.length === 0 ? (
        <div>none</div>
      ) : (
        <ul className="info-list route-list">
          {methods.map((row) => {
            const same = !row.path || row.path === row.method;
            return (
              <li key={`${row.method}:${row.path}`} className="route-item">
                <span className="route-gw">{row.method || row.path}</span>
                {!same && <span className="route-cidr">{row.path}</span>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function LoadBalancerSection({ node }: { node: GraphNode }) {
  if (node.label !== "LoadBalancer") return null;
  const p = node.properties;
  const text = (key: string) => {
    const value = p[key];
    return typeof value === "string" && value.trim() ? value : "none";
  };
  const cidrs = asList(p["subnetCidrs"]);
  const rows: [string, string][] = [
    ["DNS name", text("dnsName")],
    ["Scheme", text("scheme")],
    ["State", text("state")],
    ["Type", text("type")],
    ["IP address type", text("ipAddressType")],
    ["Public IP", formatPublicIp(p["publicIp"])],
  ];
  return (
    <div className="info-section">
      <table className="prop-table">
        <tbody>
          {rows.map(([key, value]) => (
            <tr key={key}>
              <td className="prop-key">{key}</td>
              <td>{value}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="info-section-title">Subnet CIDRs</div>
      {cidrs.length === 0 ? (
        <div>none</div>
      ) : (
        <ul className="info-list">
          {cidrs.map((cidr) => (
            <li key={cidr}>
              <code>{cidr}</code>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function NodeHighlights({ node }: { node: GraphNode }) {
  const p = node.properties;
  const cidr = typeof p["cidr"] === "string" ? (p["cidr"] as string) : undefined;
  const cidrs = asList(p["cidrs"]);
  const routes = asList(p["routes"]);
  const subnets = asList(p["subnets"]);
  const isPublic = p["public"];

  return (
    <>
      {cidr && (
        <div className="info-section">
          <div className="info-section-title">CIDR</div>
          <code className="info-cidr">{cidr}</code>
        </div>
      )}
      {isPublic !== undefined && isPublic !== null && (
        <div className="info-section">
          <span className={`subnet-tag ${isPublic ? "public" : "private"}`}>
            {isPublic ? "Public subnet" : "Private subnet"}
          </span>
        </div>
      )}
      {cidrs.length > 0 && (
        <div className="info-section">
          <div className="info-section-title">CIDR blocks</div>
          <ul className="info-list">
            {cidrs.map((c) => (
              <li key={c}><code>{c}</code></li>
            ))}
          </ul>
        </div>
      )}
      {subnets.length > 0 && (
        <div className="info-section">
          <div className="info-section-title">Subnets</div>
          <ul className="info-list route-list">
            {subnets.map((s) => (
              <SubnetRow key={s} entry={s} />
            ))}
          </ul>
        </div>
      )}
      {routes.length > 0 && (
        <div className="info-section">
          <div className="info-section-title">Routes</div>
          <ul className="info-list route-list">
            {routes.map((r) => (
              <RouteRow key={r} route={r} />
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

function ListSections({ properties }: { properties: Record<string, unknown> }) {
  return (
    <>
      {LIST_FIELDS.map(({ key, title }) => {
        const value = properties[key];
        if (!Array.isArray(value)) return null;
        const items = asList(value);
        if (items.length === 0) return null;
        return (
          <div className="info-section" key={key}>
            <div className="info-section-title">{title}</div>
            <ul className="info-list">
              {items.map((item, index) => (
                <li key={`${index}:${item}`}>{item}</li>
              ))}
            </ul>
          </div>
        );
      })}
    </>
  );
}

function TagsSection({ tags, name }: { tags: unknown; name: unknown }) {
  if (!tags || typeof tags !== "object" || Array.isArray(tags)) return null;
  const hideName = typeof name === "string" && name !== "";
  const entries = Object.entries(tags as Record<string, unknown>).filter(([key, value]) => {
    if (isBlank(value)) return false;
    if (hideName && key === "Name") return false;
    return true;
  });
  if (entries.length === 0) return null;
  return (
    <div className="info-section">
      <div className="info-section-title">Tags</div>
      <table className="prop-table">
        <tbody>
          {entries.map(([key, value]) => (
            <tr key={key}>
              <td className="prop-key">{key}</td>
              <td>{String(value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PropertyTable({
  properties,
  skip,
}: {
  properties: Record<string, unknown>;
  skip?: Set<string>;
}) {
  const entries = Object.entries(properties).filter(
    ([k, v]) => !isBlank(v) && isScalar(v) && !skip?.has(k),
  );
  if (entries.length === 0) return null;
  return (
    <table className="prop-table">
      <tbody>
        {entries.map(([key, value]) => (
          <tr key={key}>
            <td className="prop-key">{key}</td>
            <td>{String(value)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
