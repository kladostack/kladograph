import { useEffect, useMemo, useState } from "react";

import { cidrSize, cidrText, sizeText, type Cidr } from "../../ipam/cidr";
import type { IpamModel, ReservationDef, ReservationPurpose } from "../../providers/aws/ipamModel";
import { suggest } from "../../providers/aws/ipamSuggest";
import { CopyButton } from "./common";
import SearchSelect from "./SearchSelect";

interface Props {
  model: IpamModel;
  onSave: (r: ReservationDef) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

const PURPOSES: { id: ReservationPurpose; name: string; hint: string }[] = [
  { id: "account", name: "New account", hint: "A block for an account's VPCs" },
  { id: "vpc", name: "New VPC", hint: "A range for a new VPC in an account" },
  { id: "vpc-extend", name: "Extend a VPC", hint: "A secondary range for an existing VPC" },
  { id: "subnet", name: "New subnet", hint: "A subnet inside an existing VPC" },
];

const PURPOSE_NAME: Record<ReservationPurpose, string> = { account: "new account", vpc: "new VPC", "vpc-extend": "VPC extension", subnet: "new subnet" };

const DEFAULT_LEN: Record<ReservationPurpose, number> = { account: 16, vpc: 20, "vpc-extend": 20, subnet: 24 };
// AWS sizes: a VPC block and a subnet are /16 to /28.
const MAX_LEN = 28;

function newId(): string {
  return `res-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

// Suggestion mode: say what the range is for and how big, get one range
// that follows how the space is already laid out and every other free one;
// copy any of them, or reserve it until a collect shows it in use.
export default function SuggestMode({ model, onSave, onDelete }: Props) {
  const [purpose, setPurpose] = useState<ReservationPurpose>("subnet");
  const pooled = model.pools.filter((p) => p.cidr);
  const [poolId, setPoolId] = useState(pooled[0]?.id ?? "");
  const [accountId, setAccountId] = useState("");
  const [vpcId, setVpcId] = useState("");
  const [subnetPublic, setSubnetPublic] = useState(false);
  const [len, setLen] = useState(DEFAULT_LEN.subnet);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const accounts = useMemo(() => {
    const by = new Map<string, string>();
    for (const r of model.ranges) by.set(r.accountId, r.accountName);
    return Array.from(by, ([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [model]);
  const vpcs = useMemo(() => {
    const by = new Map<string, { id: string; name: string; providerId: string; cidrs: Cidr[] }>();
    for (const r of model.ranges) {
      if (r.accountId !== accountId) continue;
      const v = by.get(r.vpcId) ?? { id: r.vpcId, name: r.name, providerId: r.providerId, cidrs: [] };
      v.cidrs.push(r.cidr);
      by.set(r.vpcId, v);
    }
    return Array.from(by.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [model, accountId]);
  const vpc = vpcs.find((v) => v.id === vpcId);

  const needsPool = purpose === "account" || purpose === "vpc";
  const needsAccount = purpose !== "account";
  const needsVpc = purpose === "vpc-extend" || purpose === "subnet";
  const pool = pooled.find((p) => p.id === poolId);
  const minLen =
    purpose === "subnet" ? Math.max(16, Math.min(...(vpc?.cidrs.map((c) => c.len + 1) ?? [17]))) : purpose === "account" ? Math.max(8, (pool?.cidr?.len ?? 7) + 1) : 16;
  const lens = Array.from({ length: Math.max(0, MAX_LEN - minLen + 1) }, (_, i) => minLen + i);

  useEffect(() => {
    setLen((l) => (l < minLen ? Math.max(minLen, DEFAULT_LEN[purpose]) : Math.min(MAX_LEN, l)));
  }, [minLen, purpose]);
  // Drop picks that no longer exist after a reload or an account change.
  useEffect(() => {
    if (accountId && !accounts.some((a) => a.id === accountId)) setAccountId("");
  }, [accounts, accountId]);
  useEffect(() => {
    if (vpcId && !vpcs.some((v) => v.id === vpcId)) setVpcId("");
  }, [vpcs, vpcId]);

  const ready = (!needsPool || !!pool) && (!needsAccount || !!accountId) && (!needsVpc || !!vpc);
  const result = useMemo(
    () => (ready ? suggest(model, { purpose, poolId, accountId, vpcId, subnetPublic, len }) : null),
    [ready, model, purpose, poolId, accountId, vpcId, subnetPublic, len],
  );

  const reserve = async (c: Cidr) => {
    const text = cidrText(c);
    setBusy(text);
    setMessage(null);
    try {
      await onSave({
        id: newId(),
        cidr: text,
        purpose,
        accountId: needsAccount ? accountId : "",
        vpcId: needsVpc ? (vpc?.providerId ?? "") : "",
        note: note.trim(),
      });
      setMessage({ ok: true, text: `Reserved ${text}. It stays reserved until a collect finds it in use.` });
    } catch (err) {
      setMessage({ ok: false, text: (err as Error).message || `Could not reserve ${text}` });
    } finally {
      setBusy(null);
    }
  };

  const action = (c: Cidr) => (
    <>
      <CopyButton text={cidrText(c)} />
      <button type="button" className="ipam-reserve" disabled={busy !== null} onClick={() => void reserve(c)}>
        {busy === cidrText(c) ? "reserving" : "reserve"}
      </button>
    </>
  );

  return (
    <div className="ipam-suggest">
      <section className="ipam-list ipam-suggest-form" aria-label="What the range is for">
        <header className="ipam-head">
          <div className="ipam-head-title">
            <h2>What is it for?</h2>
          </div>
        </header>
        <div className="ipam-form">
          <div className="ipam-purposes" role="radiogroup" aria-label="Purpose">
            {PURPOSES.map((p) => (
              <button
                key={p.id}
                type="button"
                role="radio"
                aria-checked={purpose === p.id}
                className={`ipam-purpose${purpose === p.id ? " is-on" : ""}`}
                onClick={() => {
                  setPurpose(p.id);
                  setLen(DEFAULT_LEN[p.id]);
                  setMessage(null);
                }}
              >
                <span className="ipam-purpose-name">{p.name}</span>
                <span className="ipam-dim">{p.hint}</span>
              </button>
            ))}
          </div>
          {needsPool && (
            <label className="ipam-field">
              <span>Pool</span>
              <select className="ipam-select" value={poolId} onChange={(e) => setPoolId(e.target.value)}>
                {pooled.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({cidrText(p.cidr!)})
                  </option>
                ))}
              </select>
            </label>
          )}
          {needsAccount && (
            <div className="ipam-field">
              <span>Account</span>
              <SearchSelect
                label="Account"
                options={accounts.map((x) => ({ id: x.id, label: x.name, sub: x.name !== x.id ? x.id : undefined }))}
                value={accountId}
                onChange={(id) => (setAccountId(id), setVpcId(""))}
                placeholder="Type a name or an id, or pick from the list"
              />
            </div>
          )}
          {needsVpc && (
            <label className="ipam-field">
              <span>VPC</span>
              <select className="ipam-select" value={vpcId} onChange={(e) => setVpcId(e.target.value)} disabled={!accountId}>
                <option value="">{accountId ? "Pick a VPC" : "Pick an account first"}</option>
                {vpcs.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} ({v.cidrs.map(cidrText).join(", ")})
                  </option>
                ))}
              </select>
            </label>
          )}
          {purpose === "subnet" && (
            <div className="ipam-field">
              <span>Type</span>
              <div className="ipam-seg" role="radiogroup" aria-label="Subnet type">
                <button type="button" role="radio" aria-checked={!subnetPublic} className={!subnetPublic ? "is-on" : undefined} onClick={() => setSubnetPublic(false)}>
                  Private
                </button>
                <button type="button" role="radio" aria-checked={subnetPublic} className={subnetPublic ? "is-on" : undefined} onClick={() => setSubnetPublic(true)}>
                  Public
                </button>
              </div>
            </div>
          )}
          <label className="ipam-field">
            <span>Size</span>
            <select className="ipam-select" value={len} onChange={(e) => setLen(Number(e.target.value))}>
              {lens.map((l) => (
                <option key={l} value={l}>
                  /{l} ({sizeText(cidrSize(l))} addresses)
                </option>
              ))}
            </select>
          </label>
          <label className="ipam-field">
            <span>Note</span>
            <input className="ipam-input" value={note} maxLength={200} placeholder="Optional, kept with a reservation" onChange={(e) => setNote(e.target.value)} />
          </label>
        </div>
      </section>

      <section className="ipam-list ipam-suggest-out" aria-label="Suggested ranges">
        <header className="ipam-head">
          <div className="ipam-head-title">
            <h2>Suggestion</h2>
            <span className="ipam-dim">for a {PURPOSE_NAME[purpose]}</span>
          </div>
        </header>
        <div className="ipam-suggest-body">
          {message && <div className={`ipam-message${message.ok ? "" : " is-error"}`}>{message.text}</div>}
          {!ready ? (
            <p className="ipam-note">{needsVpc ? "Pick the account and the VPC." : needsAccount ? "Pick the account." : "Pick a pool."}</p>
          ) : !result?.best ? (
            <p className="ipam-note">No free /{len} block there.</p>
          ) : (
            <>
              <div className="ipam-suggested">
                <span className="ipam-dim">Suggested</span>
                <strong className="ipam-cidr">{cidrText(result.best)}</strong>
                <span className="ipam-dim">{result.reason}</span>
                <span className="ipam-suggested-actions">{action(result.best)}</span>
              </div>
              <h3 className="ipam-sub-head">
                Other free /{len} blocks <span className="ipam-dim">{result.alternatives.length >= 64 ? "first 64" : result.alternatives.length}</span>
              </h3>
              <div className="ipam-alts">
                {result.alternatives.length === 0 ? (
                  <span className="ipam-dim">None.</span>
                ) : (
                  result.alternatives.map((c) => (
                    <span key={cidrText(c)} className="ipam-pick">
                      <span className="ipam-cidr">{cidrText(c)}</span>
                      {action(c)}
                    </span>
                  ))
                )}
              </div>
            </>
          )}
          <h3 className="ipam-sub-head">
            Reserved <span className="ipam-dim">{model.reservations.length}</span>
          </h3>
          {model.reservations.length === 0 ? (
            <span className="ipam-dim">Nothing reserved. A reservation is removed by itself once a collect finds any of its addresses in use.</span>
          ) : (
            <div className="ipam-res-list">
              {model.reservations.map((r) => (
                <div key={r.def.id} className="ipam-res">
                  <span className="ipam-reserved-pill">{cidrText(r.cidr)}</span>
                  <span>{PURPOSE_NAME[r.def.purpose]}</span>
                  <span className="ipam-dim ipam-ellipsis">{[r.def.note, r.def.vpcId, r.def.accountId].filter(Boolean).join(" · ")}</span>
                  <span className="ipam-res-actions">
                    <CopyButton text={cidrText(r.cidr)} />
                    <button type="button" className="ipam-reserve is-delete" onClick={() => void onDelete(r.def.id).catch(() => undefined)}>
                      release
                    </button>
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
