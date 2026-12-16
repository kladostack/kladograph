import { useState } from "react";

import { cidrSize, cidrText, isIpv4Cidr, overlaps, parseCidr, RFC1918, sizeText } from "../ipam/cidr";
import { newId } from "../filters";
import type { PoolDef } from "../providers/aws/ipamModel";

interface Props {
  providerName: string;
  // null until loaded.
  pools: readonly PoolDef[] | null;
  canWrite: boolean;
  onSave: (pool: PoolDef) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

type State = { kind: "idle" } | { kind: "saving" } | { kind: "error"; message: string };

// Settings > IP pools: the root ranges the IPAM view sorts address space into.
export default function PoolSettings({ providerName, pools, canWrite, onSave, onDelete }: Props) {
  const [name, setName] = useState("");
  const [cidr, setCidr] = useState("");
  const [description, setDescription] = useState("");
  const [state, setState] = useState<State>({ kind: "idle" });

  const run = async (job: () => Promise<void>) => {
    setState({ kind: "saving" });
    try {
      await job();
      setState({ kind: "idle" });
      return true;
    } catch (err) {
      setState({ kind: "error", message: (err as Error).message });
      return false;
    }
  };

  const parsed = parseCidr(cidr);
  const valid = name.trim().length > 0 && isIpv4Cidr(cidr);
  const overlapWith = parsed ? (pools ?? []).find((p) => {
    const c = parseCidr(p.cidr);
    return c !== null && overlaps(c, parsed);
  }) : undefined;

  const add = async () => {
    if (!valid || !parsed) return;
    const ok = await run(() => onSave({ id: newId(), name: name.trim(), cidr: cidrText(parsed), description: description.trim() }));
    if (ok) {
      setName("");
      setCidr("");
      setDescription("");
    }
  };

  const addDefaults = () =>
    run(async () => {
      const have = new Set((pools ?? []).map((p) => p.cidr));
      for (const c of RFC1918) if (!have.has(c)) await onSave({ id: newId(), name: `RFC 1918 ${c}`, cidr: c, description: "Private address space" });
    });

  return (
    <>
      <div className="sd-head">
        <div>
          <h3 className="sd-h">IP pools</h3>
          <p className="sd-lead">
            A pool is a root address range, such as your organisation's 10.0.0.0/8 plan. The IPAM view sorts every{" "}
            {providerName} VPC range into the pool that holds it and shows what is used and what is free. With no pools
            here it uses the three RFC 1918 private ranges.
          </p>
        </div>
        {state.kind !== "idle" && (
          <span className={`sd-status is-${state.kind === "saving" ? "saving" : "error"}`} role={state.kind === "error" ? "alert" : "status"}>
            {state.kind === "saving" ? "Saving..." : state.message}
          </span>
        )}
      </div>

      {canWrite && (
        <form
          className="sd-card ipam-pool-form"
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          <label className="sd-field">
            <span className="sd-label">Name</span>
            <input className="ipam-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Corporate" maxLength={64} />
          </label>
          <label className="sd-field">
            <span className="sd-label">CIDR</span>
            <input
              className="ipam-input ipam-input-mono"
              value={cidr}
              onChange={(e) => setCidr(e.target.value)}
              placeholder="10.0.0.0/8"
              aria-invalid={cidr.length > 0 && !isIpv4Cidr(cidr)}
            />
          </label>
          <label className="sd-field ipam-field-wide">
            <span className="sd-label">Description</span>
            <input className="ipam-input" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Optional" maxLength={200} />
          </label>
          <button type="submit" className="sd-btn sd-btn-primary" disabled={!valid}>
            Add pool
          </button>
          <span className="sd-hint ipam-field-wide">
            {cidr && !isIpv4Cidr(cidr)
              ? "An IPv4 network such as 10.0.0.0/8."
              : parsed
                ? `${sizeText(cidrSize(parsed.len))} addresses${overlapWith ? `, overlaps ${overlapWith.name}` : ""}.`
                : "Pools may overlap; a range goes to the first pool that holds it."}
          </span>
        </form>
      )}

      {pools === null ? (
        <p className="sd-muted">Loading pools...</p>
      ) : pools.length === 0 ? (
        <div className="sd-empty">
          <p className="sd-empty-title">No pools yet</p>
          <p className="sd-muted">The IPAM view uses 10.0.0.0/8, 172.16.0.0/12 and 192.168.0.0/16 until you add one.</p>
          {canWrite && (
            <button type="button" className="sd-btn" onClick={() => void addDefaults()}>
              Add the RFC 1918 ranges
            </button>
          )}
        </div>
      ) : (
        <ul className="sd-card ipam-pool-list">
          {pools.map((p) => {
            const c = parseCidr(p.cidr);
            return (
              <li key={p.id}>
                <span className="ipam-pool-name">{p.name}</span>
                <span className="ipam-cidr">{p.cidr}</span>
                <span className="sd-muted">{c ? `${sizeText(cidrSize(c.len))} addresses` : ""}</span>
                <span className="sd-muted ipam-pool-desc">{p.description}</span>
                {canWrite && (
                  <button type="button" className="sd-btn sd-btn-danger" onClick={() => void run(() => onDelete(p.id))}>
                    Delete
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
