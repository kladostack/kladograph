import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import {
  TAG_COLORS,
  UNTAGGED_COLOR,
  UNTAGGED_ID,
  UNTAGGED_NAME,
  cleanName,
  nameKey,
  categoryInUse,
  newId,
  nextTagColor,
  tagColor,
  untaggedIds,
} from "../filters";
import { goSettings } from "../router";
import type { FilterCategory, FilterValue, TagColor } from "../types";
import type { AccountListItem } from "../providers/aws/graphModel";

// Settings, Custom filters. Two sections: "Categories and tags" defines the
// categories and the tags in each; "Tag accounts" puts accounts in a tag.
// Every change saves at once, one category per request.

type Save = (category: FilterCategory) => Promise<void>;

function clone(c: FilterCategory): FilterCategory {
  return { ...c, values: c.values.map((v) => ({ ...v, accountIds: [...v.accountIds] })) };
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

function assigned(c: FilterCategory): Set<string> {
  const ids = new Set<string>();
  c.values.forEach((v) => v.accountIds.forEach((id) => ids.add(id)));
  return ids;
}

// The same problems the API refuses, said before the request.
function validate(c: FilterCategory, all: readonly FilterCategory[]): string | null {
  const name = cleanName(c.name);
  if (!name) return "A category needs a name.";
  if (all.some((o) => o.id !== c.id && nameKey(o.name) === nameKey(name))) {
    return `There is already a category named "${name}".`;
  }
  const seen = new Set<string>();
  for (const v of c.values) {
    const n = nameKey(v.name);
    if (!n) return "A tag needs a name.";
    if (n === nameKey(UNTAGGED_NAME)) return `"${UNTAGGED_NAME}" is reserved: every category in use shows it.`;
    if (seen.has(n)) return `"${c.name}" already has a tag named "${cleanName(v.name)}".`;
    seen.add(n);
  }
  if (c.values.length > 50) return "A category holds at most 50 tags.";
  return null;
}

type SaveState = { kind: "idle" } | { kind: "saving" } | { kind: "saved" } | { kind: "error"; message: string };

// One save at a time, with its state for the section's status line.
export function useSaver(onSave: Save, categories: readonly FilterCategory[] | null) {
  const [state, setState] = useState<SaveState>({ kind: "idle" });
  useEffect(() => {
    if (state.kind !== "saved") return;
    const t = window.setTimeout(() => setState({ kind: "idle" }), 1800);
    return () => window.clearTimeout(t);
  }, [state]);
  const save = async (category: FilterCategory): Promise<boolean> => {
    const clean = {
      ...category,
      name: cleanName(category.name),
      values: category.values.map((v) => ({ ...v, name: cleanName(v.name) })),
    };
    const problem = validate(clean, categories ?? []);
    if (problem) {
      setState({ kind: "error", message: problem });
      return false;
    }
    setState({ kind: "saving" });
    try {
      await onSave(clean);
      setState({ kind: "saved" });
      return true;
    } catch (err) {
      setState({ kind: "error", message: (err as Error).message });
      return false;
    }
  };
  return { state, save, fail: (message: string) => setState({ kind: "error", message }) };
}

export function SaveStatus({ state }: { state: SaveState }) {
  if (state.kind === "idle") return null;
  return (
    <span className={`sd-status is-${state.kind}`} role={state.kind === "error" ? "alert" : "status"}>
      {state.kind === "saving" ? "Saving..." : state.kind === "saved" ? "Saved" : state.message}
    </span>
  );
}

export function Tag({
  color,
  children,
  size = "md",
}: {
  color: TagColor;
  children: ReactNode;
  size?: "sm" | "md" | "lg";
}) {
  return (
    <span className={`tag tag-${size}`} data-color={color}>
      <span className="tag-dot" aria-hidden="true" />
      {children}
    </span>
  );
}

// Text that edits in place: Enter or leaving the field saves, Escape reverts.
function InlineEdit({
  value,
  label,
  className,
  disabled,
  autoFocus,
  placeholder,
  onCommit,
  onCancel,
}: {
  value: string;
  label: string;
  className?: string;
  disabled?: boolean;
  autoFocus?: boolean;
  placeholder?: string;
  onCommit: (next: string) => void;
  onCancel?: () => void;
}) {
  const [text, setText] = useState(value);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => setText(value), [value]);
  useEffect(() => {
    if (autoFocus) ref.current?.select();
  }, [autoFocus]);
  const commit = () => {
    if (text.trim() && text.trim() !== value) onCommit(text.trim());
    else {
      setText(value);
      onCancel?.();
    }
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      ref.current?.blur();
    } else if (e.key === "Escape") {
      e.preventDefault();
      setText(value);
      onCancel?.();
      // Blur after the revert has rendered, so commit sees no change.
      window.setTimeout(() => ref.current?.blur());
    }
  };
  return (
    <input
      ref={ref}
      className={`sd-inline ${className ?? ""}`}
      value={text}
      maxLength={64}
      aria-label={label}
      placeholder={placeholder}
      disabled={disabled}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={onKey}
    />
  );
}

// ---- Categories and tags ----

export function CategoriesSettings({
  providerName,
  categories,
  accounts,
  canWrite,
  onSave,
  onDelete,
}: {
  providerName: string;
  categories: readonly FilterCategory[] | null;
  accounts: readonly AccountListItem[];
  canWrite: boolean;
  onSave: Save;
  onDelete: (id: string) => Promise<void>;
}) {
  const { state, save, fail } = useSaver(onSave, categories);
  const [creating, setCreating] = useState(false);
  // "<category id>/<tag id>" of the tag whose editor is open.
  const [openTag, setOpenTag] = useState<string | null>(null);
  const shared = useMemo(() => new Set(accounts.filter((a) => a.shared).map((a) => a.id)), [accounts]);

  const create = async (name: string) => {
    const category: FilterCategory = { id: newId(), name, values: [] };
    if (await save(category)) setCreating(false);
  };

  const remove = async (c: FilterCategory) => {
    if (!window.confirm(`Delete the category "${c.name}" and its ${plural(c.values.length, "tag")}? Every viewer loses it from the Filter pane.`)) return;
    try {
      await onDelete(c.id);
    } catch (err) {
      fail((err as Error).message);
    }
  };

  return (
    <>
      <div className="sd-head">
        <div>
          <h3 className="sd-h">Categories and tags</h3>
          <p className="sd-lead">
            A category is one way your organisation splits {providerName} accounts, such as Environment. Its tags
            are the choices inside it, such as prod or dev. Each tag is a checkbox in the map's Filter pane.
          </p>
        </div>
        <SaveStatus state={state} />
      </div>

      {canWrite &&
        (creating ? (
          <div className="sd-card sd-new">
            <InlineEdit
              value=""
              label="New category name"
              className="sd-cat-name"
              placeholder="Category name, for example Environment"
              autoFocus
              onCommit={create}
              onCancel={() => setCreating(false)}
            />
            <span className="sd-hint">Enter to create, Escape to cancel</span>
          </div>
        ) : (
          <button type="button" className="sd-btn sd-btn-primary sd-new-btn" onClick={() => setCreating(true)}>
            <PlusGlyph /> New category
          </button>
        ))}

      {categories === null ? (
        <p className="sd-muted">Loading categories...</p>
      ) : categories.length === 0 && !creating ? (
        <div className="sd-empty">
          <p className="sd-empty-title">No categories yet</p>
          <p className="sd-muted">Start with Environment and the tags prod, staging and dev.</p>
        </div>
      ) : (
        <div className="sd-cats">
          {categories.map((c) => {
            const ids = assigned(c);
            const inShared = [...ids].filter((id) => shared.has(id)).length;
            return (
              <section key={c.id} className="sd-card sd-cat" aria-label={c.name}>
                <header className="sd-cat-head">
                  {c.isDefault ? (
                    <span className="sd-cat-name is-fixed">
                      {c.name}
                      <span className="sd-badge" title="Every map has this category. Its tags are yours to change.">
                        Default
                      </span>
                    </span>
                  ) : (
                    <InlineEdit
                      value={c.name}
                      label={`Rename category ${c.name}`}
                      className="sd-cat-name"
                      disabled={!canWrite}
                      onCommit={(name) => save({ ...clone(c), name })}
                    />
                  )}
                  <span className="sd-cat-meta">
                    {plural(c.values.length, "tag")}, {plural(ids.size, "account")}, {inShared} in the filtered tier
                  </span>
                  {canWrite && !c.isDefault && (
                    <button type="button" className="sd-icon-btn is-danger" aria-label={`Delete category ${c.name}`} title="Delete category" onClick={() => remove(c)}>
                      <TrashGlyph />
                    </button>
                  )}
                </header>
                <TagRow
                  category={c}
                  untagged={untaggedIds(c, accounts.map((a) => a.id)).length}
                  canWrite={canWrite}
                  openTag={openTag?.startsWith(`${c.id}/`) ? openTag.slice(c.id.length + 1) : null}
                  onOpenTag={(tagId) => setOpenTag(tagId ? `${c.id}/${tagId}` : null)}
                  save={save}
                />
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}

function TagRow({
  category,
  untagged,
  canWrite,
  openTag,
  onOpenTag,
  save,
}: {
  category: FilterCategory;
  // Accounts in the derived Untagged tag.
  untagged: number;
  canWrite: boolean;
  openTag: string | null;
  onOpenTag: (tagId: string | null) => void;
  save: (c: FilterCategory) => Promise<boolean>;
}) {
  const [adding, setAdding] = useState(false);
  const index = category.values.findIndex((v) => v.id === openTag);
  const open = index >= 0 ? category.values[index] : null;

  const addTag = async (name: string) => {
    const next = clone(category);
    next.values.push({ id: newId(), name, color: nextTagColor(category.values), accountIds: [] });
    await save(next);
    // Stay in the field for the next tag.
    setAdding(false);
    window.setTimeout(() => setAdding(true));
  };

  const update = (fn: (v: FilterValue) => void) => {
    const next = clone(category);
    fn(next.values[index]);
    return save(next);
  };

  const removeTag = async () => {
    if (!open) return;
    const n = open.accountIds.length;
    if (n && !window.confirm(`Delete the tag "${open.name}"? Its ${plural(n, "account")} lose the tag; the accounts are not changed.`)) return;
    const next = clone(category);
    next.values.splice(index, 1);
    if (await save(next)) onOpenTag(null);
  };

  return (
    <>
      <div className="sd-tags">
        {category.values.map((v, i) => (
          <button
            key={v.id}
            type="button"
            className={`sd-tag-btn${v.id === openTag ? " is-open" : ""}`}
            aria-expanded={v.id === openTag}
            onClick={() => onOpenTag(v.id === openTag ? null : v.id)}
          >
            <Tag color={tagColor(v, i)}>
              {v.name}
              <span className="tag-count">{v.accountIds.length}</span>
            </Tag>
          </button>
        ))}
        {categoryInUse(category) && (
          <button
            type="button"
            className="sd-tag-btn is-untagged"
            title={`Accounts on the map with no tag in ${category.name}. It cannot be edited: an account leaves it once it has a tag.`}
            onClick={() =>
              goSettings(`settings/accounts/${encodeURIComponent(category.id)}/${UNTAGGED_ID}`)
            }
          >
            <Tag color={UNTAGGED_COLOR}>
              {UNTAGGED_NAME}
              <span className="tag-count">{untagged}</span>
            </Tag>
          </button>
        )}
        {canWrite &&
          (adding ? (
            <span className="sd-tag-add is-editing">
              <InlineEdit value="" label="New tag name" placeholder="Tag name" autoFocus onCommit={addTag} onCancel={() => setAdding(false)} />
            </span>
          ) : (
            <button type="button" className="sd-tag-add" onClick={() => setAdding(true)}>
              <PlusGlyph /> Add tag
            </button>
          ))}
        {!category.values.length && !canWrite && <span className="sd-muted">No tags yet.</span>}
      </div>
      {open && (
        <div className="sd-tag-editor">
          <div className="sd-field">
            <span className="sd-label">Name</span>
            <InlineEdit
              key={open.id}
              value={open.name}
              label="Tag name"
              className="sd-tag-name"
              disabled={!canWrite}
              onCommit={(name) => update((v) => (v.name = name))}
            />
          </div>
          <div className="sd-field">
            <span className="sd-label" id={`sd-color-${open.id}`}>
              Colour
            </span>
            <div className="sd-swatches" role="radiogroup" aria-labelledby={`sd-color-${open.id}`}>
              {TAG_COLORS.map((color) => (
                <button
                  key={color}
                  type="button"
                  role="radio"
                  aria-checked={tagColor(open, index) === color}
                  aria-label={color}
                  className="sd-swatch"
                  data-color={color}
                  disabled={!canWrite}
                  onClick={() => update((v) => (v.color = color))}
                />
              ))}
            </div>
          </div>
          <div className="sd-tag-editor-actions">
            <button
              type="button"
              className="sd-btn"
              onClick={() => goSettings(`settings/accounts/${encodeURIComponent(category.id)}/${encodeURIComponent(open.id)}`)}
            >
              {open.accountIds.length ? `Edit ${plural(open.accountIds.length, "account")}` : "Add accounts"}
            </button>
            {canWrite && (
              <button type="button" className="sd-btn sd-btn-danger" onClick={removeTag}>
                Delete tag
              </button>
            )}
            <button type="button" className="sd-btn sd-btn-quiet" onClick={() => onOpenTag(null)}>
              Done
            </button>
          </div>
        </div>
      )}
    </>
  );
}

// ---- Tag accounts ----

interface AccountRow extends AccountListItem {
  // In the tag but not in the map: not scanned yet, or removed.
  missing: boolean;
}

export function TagAccountsSettings({
  categoryId,
  tagId,
  categories,
  accounts,
  canWrite,
  onSave,
}: {
  categoryId: string | null;
  tagId: string | null;
  categories: readonly FilterCategory[] | null;
  accounts: readonly AccountListItem[];
  canWrite: boolean;
  onSave: Save;
}) {
  const { state, save } = useSaver(onSave, categories);
  const category = categories?.find((c) => c.id === categoryId) ?? null;
  const index = category ? category.values.findIndex((v) => v.id === tagId) : -1;
  const tag = category && index >= 0 ? category.values[index] : null;
  const showUntagged = !!category && tagId === UNTAGGED_ID && categoryInUse(category);
  const at = (c: string, t?: string) =>
    `settings/accounts/${encodeURIComponent(c)}${t ? `/${encodeURIComponent(t)}` : ""}`;

  // Fill in what the address leaves out: the first category, its first tag.
  useEffect(() => {
    if (!categories?.length) return;
    if (!category) goSettings(at(categories[0].id, categories[0].values[0]?.id));
    else if (!tag && !showUntagged && category.values.length) goSettings(at(category.id, category.values[0].id));
  }, [categories, category, tag, showUntagged]);

  if (categories === null) return <p className="sd-muted">Loading tags...</p>;

  return (
    <>
      <div className="sd-head">
        <div>
          <h3 className="sd-h">Tag accounts</h3>
          <p className="sd-lead">Pick a category and one of its tags, then add the accounts that belong to it.</p>
        </div>
        <SaveStatus state={state} />
      </div>
      {categories.length > 0 && (
        <div className="sd-tabs" role="tablist" aria-label="Categories">
          {categories.map((c) => (
            <button
              key={c.id}
              type="button"
              role="tab"
              aria-selected={c.id === category?.id}
              className="sd-tab"
              onClick={() => goSettings(at(c.id, c.values[0]?.id))}
            >
              {c.name}
              <span className="sd-tab-count">{assigned(c).size}</span>
            </button>
          ))}
        </div>
      )}
      {category && (
        <div role="tabpanel" aria-label={category.name} className="sd-tabpanel">
          {category.values.length === 0 ? (
            <div className="sd-empty">
              <p className="sd-empty-title">{category.name} has no tags yet</p>
              <p className="sd-muted">Accounts go into tags. Add tags to {category.name} first.</p>
              <button type="button" className="sd-btn" onClick={() => goSettings("settings/categories")}>
                Go to Categories and tags
              </button>
            </div>
          ) : (
            <>
              <div className="sd-tag-picker" role="radiogroup" aria-label={`Tags in ${category.name}`}>
                {category.values.map((v, i) => (
                  <button
                    key={v.id}
                    type="button"
                    role="radio"
                    aria-checked={v.id === tag?.id}
                    className={`sd-tag-btn${v.id === tag?.id ? " is-open" : ""}`}
                    onClick={() => goSettings(at(category.id, v.id))}
                  >
                    <Tag color={tagColor(v, i)}>
                      {v.name}
                      <span className="tag-count">{v.accountIds.length}</span>
                    </Tag>
                  </button>
                ))}
                {categoryInUse(category) && (
                  <button
                    type="button"
                    role="radio"
                    aria-checked={showUntagged}
                    className={`sd-tag-btn is-untagged${showUntagged ? " is-open" : ""}`}
                    onClick={() => goSettings(at(category.id, UNTAGGED_ID))}
                  >
                    <Tag color={UNTAGGED_COLOR}>
                      {UNTAGGED_NAME}
                      <span className="tag-count">{untaggedIds(category, accounts.map((a) => a.id)).length}</span>
                    </Tag>
                  </button>
                )}
              </div>
              {showUntagged && <UntaggedMembers category={category} accounts={accounts} />}
              {tag && (
                <TagMembers
                  key={`${category.id}/${tag.id}`}
                  category={category}
                  tag={tag}
                  color={tagColor(tag, index)}
                  accounts={accounts}
                  canWrite={canWrite}
                  save={save}
                />
              )}
            </>
          )}
        </div>
      )}
    </>
  );
}

function TagMembers({
  category,
  tag,
  color,
  accounts,
  canWrite,
  save,
}: {
  category: FilterCategory;
  tag: FilterValue;
  color: TagColor;
  accounts: readonly AccountListItem[];
  canWrite: boolean;
  save: (c: FilterCategory) => Promise<boolean>;
}) {
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState("");
  const byId = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const members: AccountRow[] = useMemo(
    () =>
      tag.accountIds
        .map((id) => {
          const a = byId.get(id);
          // Until the map has loaded, no account is known to be missing.
          return a ? { ...a, missing: false } : { id, name: id, shared: false, missing: byId.size > 0 };
        })
        .sort((x, y) => x.name.localeCompare(y.name)),
    [tag, byId],
  );
  const sharedCount = members.filter((m) => m.shared).length;
  const otherTags = useMemo(() => otherTagsOf(category, tag.id), [category, tag]);
  const q = query.trim().toLowerCase();
  const shown = members.filter((m) => !q || m.name.toLowerCase().includes(q) || m.id.includes(q));

  const setMembers = (ids: string[], on: boolean) => {
    const next = clone(category);
    const v = next.values.find((x) => x.id === tag.id);
    if (!v) return Promise.resolve(false);
    const set = new Set(v.accountIds);
    ids.forEach((id) => (on ? set.add(id) : set.delete(id)));
    v.accountIds = [...set].sort();
    return save(next);
  };

  if (adding) {
    return (
      <AccountPicker
        category={category}
        tag={tag}
        color={color}
        accounts={accounts}
        onCancel={() => setAdding(false)}
        onAdd={async (ids) => {
          if (await setMembers(ids, true)) setAdding(false);
        }}
      />
    );
  }

  return (
    <div className="sd-members">
      <div className="sd-members-head">
        <div className="sd-members-title">
          <Tag color={color} size="lg">
            {tag.name}
          </Tag>
          <span className="sd-muted">
            {plural(tag.accountIds.length, "account")}, {sharedCount} in the filtered tier
          </span>
        </div>
        {canWrite && (
          <button type="button" className="sd-btn sd-btn-primary" onClick={() => setAdding(true)}>
            <PlusGlyph /> Add accounts
          </button>
        )}
      </div>
      {members.length > 0 ? (
        <>
          {members.length > 8 && (
            <SearchField value={query} onChange={setQuery} placeholder={`Search the accounts in ${tag.name}`} />
          )}
          <ul className="sd-card sd-acct-list">
            {shown.map((m) => (
              <li key={m.id} className="sd-acct-row">
                <AccountLabel account={m} />
                <OtherTags tags={otherTags.get(m.id)} />
                {canWrite && (
                  <button
                    type="button"
                    className="sd-icon-btn"
                    aria-label={`Remove ${m.name} from ${tag.name}`}
                    title={`Remove from ${tag.name}`}
                    onClick={() => setMembers([m.id], false)}
                  >
                    <CrossGlyph />
                  </button>
                )}
              </li>
            ))}
            {shown.length === 0 && <li className="sd-acct-empty">No account in {tag.name} matches.</li>}
          </ul>
        </>
      ) : (
        <div className="sd-empty">
          <p className="sd-empty-title">No accounts in {tag.name} yet</p>
          <p className="sd-muted">Ticking {tag.name} in the Filter pane shows nothing until it holds accounts.</p>
        </div>
      )}
    </div>
  );
}

function AccountPicker({
  category,
  tag,
  color,
  accounts,
  onCancel,
  onAdd,
}: {
  category: FilterCategory;
  tag: FilterValue;
  color: TagColor;
  accounts: readonly AccountListItem[];
  onCancel: () => void;
  onAdd: (ids: string[]) => Promise<void>;
}) {
  const [query, setQuery] = useState("");
  // The filter changes only the filtered tiers (shared and VPCs-only), so those accounts come first.
  const [sharedOnly, setSharedOnly] = useState(true);
  const [untaggedOnly, setUntaggedOnly] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const members = useMemo(() => new Set(tag.accountIds), [tag]);
  const inCategory = useMemo(() => assigned(category), [category]);
  const otherTags = useMemo(() => otherTagsOf(category, tag.id), [category, tag]);

  const q = query.trim().toLowerCase();
  const candidates = accounts.filter(
    (a) =>
      !members.has(a.id) &&
      (!sharedOnly || a.shared) &&
      (!untaggedOnly || !inCategory.has(a.id)) &&
      (!q || a.name.toLowerCase().includes(q) || a.id.includes(q)),
  );
  const allPicked = candidates.length > 0 && candidates.every((a) => picked.has(a.id));

  const toggle = (id: string) => {
    const next = new Set(picked);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setPicked(next);
  };

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onCancel();
    }
  };

  return (
    <div className="sd-members sd-picker" onKeyDown={onKey}>
      <div className="sd-members-head">
        <div className="sd-members-title">
          <span className="sd-picker-title">Add accounts to</span>
          <Tag color={color} size="lg">
            {tag.name}
          </Tag>
        </div>
      </div>
      <SearchField value={query} onChange={setQuery} placeholder="Search by account name or id" autoFocus />
      <div className="sd-picker-tools">
        <label className="sd-check">
          <input type="checkbox" checked={sharedOnly} onChange={(e) => setSharedOnly(e.target.checked)} />
          Filtered tier only
        </label>
        <label className="sd-check">
          <input type="checkbox" checked={untaggedOnly} onChange={(e) => setUntaggedOnly(e.target.checked)} />
          No tag in {category.name} yet
        </label>
        <button
          type="button"
          className="sd-link"
          disabled={!candidates.length}
          onClick={() => {
            const next = new Set(picked);
            candidates.forEach((a) => (allPicked ? next.delete(a.id) : next.add(a.id)));
            setPicked(next);
          }}
        >
          {allPicked ? "Clear the shown" : `Select all ${candidates.length} shown`}
        </button>
      </div>
      <ul className="sd-card sd-acct-list sd-picker-list">
        {candidates.map((a) => (
          <li key={a.id}>
            <label className={`sd-acct-row is-pickable${picked.has(a.id) ? " is-picked" : ""}`}>
              <input type="checkbox" checked={picked.has(a.id)} onChange={() => toggle(a.id)} />
              <AccountLabel account={{ ...a, missing: false }} />
              <OtherTags tags={otherTags.get(a.id)} />
            </label>
          </li>
        ))}
        {candidates.length === 0 && (
          <li className="sd-acct-empty">
            {accounts.length === 0 ? "No accounts in the map yet. Run a scan first." : "No account to add matches."}
          </li>
        )}
      </ul>
      <div className="sd-picker-foot">
        <span className="sd-muted">{picked.size ? `${plural(picked.size, "account")} selected` : "Nothing selected"}</span>
        <button type="button" className="sd-btn" onClick={onCancel}>
          Cancel
        </button>
        <button
          type="button"
          className="sd-btn sd-btn-primary"
          disabled={!picked.size || busy}
          onClick={async () => {
            setBusy(true);
            await onAdd([...picked]);
            setBusy(false);
          }}
        >
          {picked.size ? `Add ${plural(picked.size, "account")}` : "Add accounts"}
        </button>
      </div>
    </div>
  );
}

type TagRef = { name: string; color: TagColor };

// The tags of the category, other than `tagId`, each account already has.
// An account may hold several; they are shown wherever it is listed.
function otherTagsOf(category: FilterCategory, tagId: string): Map<string, TagRef[]> {
  const map = new Map<string, TagRef[]>();
  category.values.forEach((v, i) => {
    if (v.id === tagId) return;
    v.accountIds.forEach((id) => {
      const list = map.get(id) ?? [];
      list.push({ name: v.name, color: tagColor(v, i) });
      map.set(id, list);
    });
  });
  return map;
}

function OtherTags({ tags }: { tags: TagRef[] | undefined }) {
  if (!tags?.length) return null;
  return (
    <span className="sd-acct-tags" title="Other tags this account has in the category">
      {tags.map((t) => (
        <Tag key={t.name} color={t.color} size="sm">
          {t.name}
        </Tag>
      ))}
    </span>
  );
}

// The derived Untagged tag: read only, it empties as accounts get tags.
function UntaggedMembers({ category, accounts }: { category: FilterCategory; accounts: readonly AccountListItem[] }) {
  const [query, setQuery] = useState("");
  const ids = useMemo(() => new Set(untaggedIds(category, accounts.map((a) => a.id))), [category, accounts]);
  const members = accounts.filter((a) => ids.has(a.id));
  const q = query.trim().toLowerCase();
  const shown = members.filter((m) => !q || m.name.toLowerCase().includes(q) || m.id.includes(q));
  return (
    <div className="sd-members">
      <div className="sd-members-head">
        <div className="sd-members-title">
          <span className="sd-tag-btn is-untagged">
            <Tag color={UNTAGGED_COLOR} size="lg">
              {UNTAGGED_NAME}
            </Tag>
          </span>
          <span className="sd-muted">
            {plural(members.length, "account")} on the map with no tag in {category.name}. An account leaves it once it
            has a tag.
          </span>
        </div>
      </div>
      {members.length > 0 ? (
        <>
          {members.length > 8 && (
            <SearchField value={query} onChange={setQuery} placeholder={`Search the accounts in ${UNTAGGED_NAME}`} />
          )}
          <ul className="sd-card sd-acct-list">
            {shown.map((m) => (
              <li key={m.id} className="sd-acct-row">
                <AccountLabel account={{ ...m, missing: false }} />
              </li>
            ))}
            {shown.length === 0 && <li className="sd-acct-empty">No untagged account matches.</li>}
          </ul>
        </>
      ) : (
        <div className="sd-empty">
          <p className="sd-empty-title">Every account has a tag in {category.name}</p>
        </div>
      )}
    </div>
  );
}

function AccountLabel({ account }: { account: AccountRow }) {
  const named = account.name !== account.id;
  return (
    <span className="sd-acct">
      <span className={named ? "sd-acct-name" : "sd-acct-name is-id"}>{account.name}</span>
      {named && <span className="sd-acct-id">{account.id}</span>}
      {account.shared && <span className="sd-badge">Filtered tier</span>}
      {account.missing && <span className="sd-badge is-muted">Not in the map</span>}
    </span>
  );
}

function SearchField({
  value,
  onChange,
  placeholder,
  autoFocus,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  autoFocus?: boolean;
}) {
  return (
    <div className="sd-search">
      <SearchGlyph />
      <input
        type="search"
        value={value}
        placeholder={placeholder}
        aria-label={placeholder}
        autoFocus={autoFocus}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          // Escape first clears the search, then reaches the window.
          if (e.key === "Escape" && value) {
            e.preventDefault();
            onChange("");
          }
        }}
      />
    </div>
  );
}

function PlusGlyph() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true" className="sd-glyph">
      <path d="M10 4.5v11M4.5 10h11" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function CrossGlyph() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <path d="m6 6 8 8M14 6l-8 8" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}

function TrashGlyph() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <path
        d="M4 6h12M8 6V4.5h4V6M6 6l.7 9.5h6.6L14 6M8.5 9v4M11.5 9v4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SearchGlyph() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <circle cx="9" cy="9" r="5.25" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <path d="m13 13 3.5 3.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}
