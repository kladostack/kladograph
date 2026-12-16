import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";

import { fetchSettingsAccess } from "../api";
import { tagColor } from "../filters";
import type { AccountListItem } from "../providers/aws/graphModel";
import type { FilterCategory } from "../types";
import { SaveStatus, Tag, useSaver } from "./FilterSettings";
import { useEscapeLayer } from "./useEscapeLayer";

interface Props {
  // The accounts to tag, fixed when the window opens, so a row stays put
  // after it gets its first tag.
  accountIds: readonly string[];
  categories: readonly FilterCategory[] | null;
  accounts: readonly AccountListItem[];
  // Hidden, state kept, while the settings window is open over it.
  parked: boolean;
  onSave: (category: FilterCategory) => Promise<void>;
  onManage: () => void;
  // Done: the listed accounts are known now, the reminder goes.
  onDone: (accountIds: string[]) => void;
  onClose: () => void;
}

// Tags the new accounts from the reminder: a table with one row per account
// and one checkbox column per tag, grouped under its category. An account
// may hold several tags of one category. Untagged is not a column: an
// account with no tag there is Untagged anyway.
export default function TagAccountsModal({
  accountIds,
  categories,
  accounts,
  parked,
  onSave,
  onManage,
  onDone,
  onClose,
}: Props) {
  useEscapeLayer(!parked, onClose, { fromInputs: true });
  const { state, save } = useSaver(onSave, categories);
  // The same probe the settings window makes: a viewer turned away there
  // sees the tags but cannot change them.
  const [canWrite, setCanWrite] = useState(true);
  useEffect(() => {
    const abort = new AbortController();
    fetchSettingsAccess(abort.signal)
      .then((a) => setCanWrite(a === "write"))
      .catch(() => undefined);
    return () => abort.abort();
  }, []);
  const byId = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const rows = accountIds.map((id) => byId.get(id) ?? { id, name: id, shared: false });
  const cats = categories ?? [];

  const toggle = (cat: FilterCategory, tagId: string, accountId: string) => {
    const next: FilterCategory = {
      ...cat,
      values: cat.values.map((v) => {
        if (v.id !== tagId) return v;
        const set = new Set(v.accountIds);
        if (set.has(accountId)) set.delete(accountId);
        else set.add(accountId);
        return { ...v, accountIds: [...set].sort() };
      }),
    };
    void save(next);
  };

  return createPortal(
    <div className="ipam-modal-scrim" hidden={parked} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="ipam-modal tam-modal" role="dialog" aria-modal="true" aria-label="Tag new accounts">
        <header className="ipam-modal-head">
          <div>
            <h2>Tag new accounts</h2>
            <span className="ipam-dim">
              Check a tag to put it on the account. An account may hold more than one tag of a category. Every change
              saves at once.
            </span>
          </div>
          <SaveStatus state={state} />
          <button type="button" className="ipam-modal-close" aria-label="Close" onClick={onClose}>
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="M5 5l10 10M15 5 5 15" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
          </button>
        </header>
        <div className="ipam-modal-body tam-body">
          {!canWrite && (
            <div className="sd-banner" role="status">
              You can view tags but not change them. Ask an administrator for settings access.
            </div>
          )}
          {categories === null ? (
            <p className="tam-empty ipam-dim">Loading tags...</p>
          ) : (
            <div className="tam-scroll">
              <table className="tam-table">
                <thead>
                  <tr>
                    <th rowSpan={2} className="tam-sticky tam-id">
                      Account ID
                    </th>
                    <th rowSpan={2} className="tam-sticky tam-name">
                      Name
                    </th>
                    {cats.map((cat) => (
                      <th key={cat.id} colSpan={Math.max(1, cat.values.length)} className="tam-cat-head" scope="colgroup">
                        {cat.name}
                      </th>
                    ))}
                  </tr>
                  <tr>
                    {cats.map((cat) =>
                      cat.values.length === 0 ? (
                        <th key={cat.id} className="tam-tag-head tam-cat-start ipam-dim">
                          No tags yet
                        </th>
                      ) : (
                        cat.values.map((v, i) => (
                          <th key={v.id} className={`tam-tag-head${i === 0 ? " tam-cat-start" : ""}`} scope="col">
                            <Tag color={tagColor(v, i)} size="sm">
                              {v.name}
                            </Tag>
                          </th>
                        ))
                      ),
                    )}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((a) => (
                    <tr key={a.id}>
                      <th scope="row" className="tam-sticky tam-id">
                        {a.id}
                      </th>
                      <td className="tam-sticky tam-name">{a.name !== a.id ? a.name : ""}</td>
                      {cats.map((cat) =>
                        cat.values.length === 0 ? (
                          <td key={cat.id} className="tam-cat-start" />
                        ) : (
                          cat.values.map((v, i) => (
                            <td key={v.id} className={`tam-check${i === 0 ? " tam-cat-start" : ""}`}>
                              <input
                                type="checkbox"
                                checked={v.accountIds.includes(a.id)}
                                disabled={!canWrite}
                                aria-label={`${cat.name}: ${v.name} on ${a.id}`}
                                onChange={() => toggle(cat, v.id, a.id)}
                              />
                            </td>
                          ))
                        ),
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <footer className="tam-foot">
          <button type="button" className="sd-btn" onClick={onManage}>
            Manage tags and categories
          </button>
          <span className="nt-tabs-gap" />
          <button type="button" className="sd-btn" onClick={onClose}>
            Close
          </button>
          <button type="button" className="sd-btn sd-btn-primary" onClick={() => onDone([...accountIds])}>
            Done
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
