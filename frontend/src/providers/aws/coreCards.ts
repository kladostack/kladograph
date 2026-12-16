// Core-table account cards: which are open, and what is lit.
//
// One card is open at a time: the primary. Its walk decides which other cards
// open with it:
//   shared transit-gateway or VPCs-only primary: its upstream cards open;
//   any other primary: upstream and downstream cards open, except cards on the
//   shared transit-gateway and VPCs-only tiers, which stay collapsed.
// Opening another card replaces the primary and everything it opened. Opening
// lights nothing; hover and clicks inside the open cards do.

import {
  overviewTier,
  overviewWalk,
  revealedTierWalk,
  type OverviewLink,
  type OverviewNode,
} from "./overviewWalk";

const SHARED_TIER = 6;
const MASTER_TIER = 5;
// The VPCs-only tier opens and walks like the shared tier.
const VPC_ONLY_TIER = 7;
const sharedLike = (tier: number) => tier === SHARED_TIER || tier === VPC_ONLY_TIER;

export interface CoreGroup {
  root: string;
  ids: Set<string>;
  open: Set<string>;
}

export interface CoreCards {
  primary: CoreGroup | null;
}

export const NO_CORE_CARDS: CoreCards = { primary: null };

type Walk = (root: string) => { ids: Set<string>; open: Set<string> };

// Objects lit by a card, and the cards that open with it. `nodes` carry the
// core card they sit in (`card`).
export function coreCardWalk(
  root: string,
  nodes: readonly OverviewNode[],
  links: readonly OverviewLink[],
): { ids: Set<string>; open: Set<string> } {
  const members = nodes.filter((n) => n.card === root);
  const open = new Set<string>([root]);
  const ids = new Set<string>();
  if (members.length === 0) return { ids, open };
  const tier = overviewTier(members[0].label, members[0].tgwMode);
  const accountId = members[0].accountId ?? "";
  const regions = new Set(members.map((n) => n.region ?? "").filter((r) => r));
  if (sharedLike(tier)) {
    for (const id of revealedTierWalk(nodes, links, accountId, regions, "shared")) ids.add(id);
  } else {
    for (const m of members) for (const id of overviewWalk(m.id, nodes, links)) ids.add(id);
    if (tier === MASTER_TIER) {
      for (const id of revealedTierWalk(nodes, links, accountId, regions, "master")) ids.add(id);
    }
  }
  for (const m of members) ids.add(m.id);
  for (const n of nodes) {
    if (!n.card || !ids.has(n.id)) continue;
    if (sharedLike(overviewTier(n.label, n.tgwMode))) continue;
    open.add(n.card);
  }
  return { ids, open };
}

export function openCard(_state: CoreCards, key: string, walk: Walk): CoreCards {
  return { primary: { root: key, ...walk(key) } };
}

// A click on an open card's title closes the primary and everything it opened.
export function closeCard(state: CoreCards, key: string): CoreCards {
  if (!state.primary || !state.primary.open.has(key)) return state;
  return NO_CORE_CARDS;
}

export function openCards(state: CoreCards): Set<string> {
  return new Set<string>(state.primary?.open ?? []);
}

// Isolate: the cards kept on the board with the open card. Every card it
// opens, plus the card of every row on its walk, so an open master keeps the
// shared copies' cards, which stay collapsed and are not in `open`.
export function isolateCards(state: CoreCards, rowCard: ReadonlyMap<string, string>): Set<string> {
  const keep = new Set<string>(state.primary?.open ?? []);
  for (const id of state.primary?.ids ?? []) {
    const card = rowCard.get(id);
    if (card) keep.add(card);
  }
  return keep;
}

// Board rows of the kept cards: every row of a kept card stays, walked or not.
export function isolateRows(keep: ReadonlySet<string>, rowCard: ReadonlyMap<string, string>): Set<string> {
  const rows = new Set<string>();
  for (const [row, card] of rowCard) if (keep.has(card)) rows.add(row);
  return rows;
}
