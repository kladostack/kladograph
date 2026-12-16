// Custom account filters: which values are ticked, and the accounts they leave
// on the board. The definitions come from /filters and are shared; the ticked
// values are this viewer's own, kept in localStorage per provider.
import type { ProviderId } from "./providers";
import type { FilterCategory, FilterValue, TagColor } from "./types";

// Category id -> ticked value ids.
export type FilterSelection = Record<string, string[]>;

const STORAGE_PREFIX = "kladograph-filter-selection:";

export function loadSelection(provider: ProviderId): FilterSelection {
  try {
    const raw = window.localStorage.getItem(STORAGE_PREFIX + provider);
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const out: FilterSelection = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (Array.isArray(v)) out[k] = v.filter((x): x is string => typeof x === "string");
      }
      return out;
    }
  } catch {
    // Blocked or corrupt storage: start with no filter.
  }
  return {};
}

export function saveSelection(provider: ProviderId, selection: FilterSelection): void {
  try {
    window.localStorage.setItem(STORAGE_PREFIX + provider, JSON.stringify(selection));
  } catch {
    // Not saved this time; the filter still applies for this visit.
  }
}

// The derived tag every category in use shows: the accounts on the map with
// no tag in it. Never stored; the API reserves its name.
// What makes two category or tag names the same, as the API decides it:
// case and spacing do not count.
export function cleanName(name: string): string {
  return name.trim().replace(/\s+/g, " ");
}

export function nameKey(name: string): string {
  return cleanName(name).toLowerCase();
}

export const UNTAGGED_ID = "untagged";
export const UNTAGGED_NAME = "Untagged";
export const UNTAGGED_COLOR: TagColor = "slate";

// In use once any of its tags holds an account.
export function categoryInUse(cat: FilterCategory): boolean {
  return cat.values.some((v) => v.accountIds.length > 0);
}

export function taggedIds(cat: FilterCategory): Set<string> {
  const ids = new Set<string>();
  cat.values.forEach((v) => v.accountIds.forEach((id) => ids.add(id)));
  return ids;
}

// Accounts on the map with no tag in the category; none while it is not in use.
export function untaggedIds(cat: FilterCategory, accountIds: readonly string[]): string[] {
  if (!categoryInUse(cat)) return [];
  const tagged = taggedIds(cat);
  return accountIds.filter((id) => !tagged.has(id));
}

// The category with `ids` added to its baseline.
export function withBaseline(cat: FilterCategory, ids: Iterable<string>): FilterCategory {
  return { ...cat, knownAccountIds: [...new Set([...(cat.knownAccountIds ?? []), ...ids])].sort() };
}

// A save that puts a category in use, or saves one in use that has no
// baseline yet, also records every account on the map as known: those are
// its Untagged, not new accounts.
export function baselineOnSave(
  before: FilterCategory | undefined,
  next: FilterCategory,
  accountIds: readonly string[],
): FilterCategory {
  if (!categoryInUse(next)) return next;
  if (before && categoryInUse(before) && next.knownAccountIds != null) return next;
  return withBaseline(next, accountIds);
}

export interface NewUntagged {
  accountId: string;
  // The categories in use where the account has no tag and is not known.
  categoryIds: string[];
}

// Accounts on the map that a category in use does not know yet and that have
// no tag in it. A category without a baseline reminds about nobody.
export function newUntagged(categories: readonly FilterCategory[], accountIds: readonly string[]): NewUntagged[] {
  const byAccount = new Map<string, string[]>();
  for (const cat of categories) {
    if (cat.knownAccountIds == null) continue;
    const known = new Set(cat.knownAccountIds);
    for (const id of untaggedIds(cat, accountIds)) {
      if (known.has(id)) continue;
      const list = byAccount.get(id) ?? [];
      list.push(cat.id);
      byAccount.set(id, list);
    }
  }
  return [...byAccount.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([accountId, categoryIds]) => ({ accountId, categoryIds }));
}

// Drops ticks for categories or values that no longer exist.
export function pruneSelection(selection: FilterSelection, categories: readonly FilterCategory[]): FilterSelection {
  const out: FilterSelection = {};
  for (const cat of categories) {
    const known = new Set(cat.values.map((v) => v.id));
    if (categoryInUse(cat)) known.add(UNTAGGED_ID);
    const kept = (selection[cat.id] ?? []).filter((id) => known.has(id));
    if (kept.length) out[cat.id] = kept;
  }
  return out;
}

export function sameSelection(a: FilterSelection, b: FilterSelection): boolean {
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((k) => {
    const x = a[k];
    const y = b[k];
    return !!y && x.length === y.length && x.every((id, i) => id === y[i]);
  });
}

// Values in one category are OR-ed; categories are AND-ed. A category with
// nothing ticked does not constrain. null when nothing is ticked at all.
// `accountIds` (the accounts on the map) is what a ticked Untagged draws from.
export function allowedAccounts(
  selection: FilterSelection,
  categories: readonly FilterCategory[],
  accountIds: readonly string[] = [],
): Set<string> | null {
  const sets: Set<string>[] = [];
  for (const cat of categories) {
    const ticked = new Set(selection[cat.id] ?? []);
    if (!ticked.size) continue;
    const union = new Set<string>();
    for (const v of cat.values) if (ticked.has(v.id)) v.accountIds.forEach((id) => union.add(id));
    if (ticked.has(UNTAGGED_ID)) untaggedIds(cat, accountIds).forEach((id) => union.add(id));
    sets.push(union);
  }
  if (!sets.length) return null;
  const [first, ...rest] = sets;
  return new Set([...first].filter((id) => rest.every((set) => set.has(id))));
}

export function newId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export const TAG_COLORS: readonly TagColor[] = ["blue", "green", "violet", "orange", "teal", "pink", "amber", "red", "slate"];

// A tag saved without a colour still gets a stable one from its position.
export function tagColor(value: FilterValue, index: number): TagColor {
  return value.color ?? TAG_COLORS[index % TAG_COLORS.length];
}

// The first palette colour no tag of the category uses yet.
export function nextTagColor(values: readonly FilterValue[]): TagColor {
  const used = new Set(values.map((v, i) => tagColor(v, i)));
  return TAG_COLORS.find((c) => !used.has(c)) ?? TAG_COLORS[values.length % TAG_COLORS.length];
}
