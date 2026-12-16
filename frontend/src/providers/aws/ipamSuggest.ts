import { alignedBlocks, cidrSize, cidrText, contains, coveringCidr, type Cidr } from "../../ipam/cidr";
import type { IpamModel, IpamPool, IpamVpcRange, ReservationPurpose } from "./ipamModel";

// Suggestion mode: one block that follows how the space is already laid
// out, plus every other free block of that size. Deliberately shallow: look
// at the siblings of the same kind, take the block they share, and continue
// after the last of them. Free space never includes a reservation.

export interface SuggestRequest {
  purpose: ReservationPurpose;
  poolId?: string;
  accountId?: string;
  // The VPC's graph node id (extend a VPC, new subnet).
  vpcId?: string;
  subnetPublic?: boolean;
  len: number;
}

export interface SuggestResult {
  best: Cidr | null;
  reason: string;
  alternatives: Cidr[];
}

export const ALTERNATIVE_LIMIT = 64;

const endOf = (c: Cidr) => c.base + cidrSize(c.len);
const NONE: SuggestResult = { best: null, reason: "", alternatives: [] };

interface Try {
  within?: Cidr | null;
  from?: number;
  reason: string;
}

// Tries in order; the first hit is the suggestion, the free space gives the rest.
function pick(free: readonly Cidr[], len: number, tries: Try[], fallback: string): SuggestResult {
  const all = alignedBlocks(free, len, { limit: ALTERNATIVE_LIMIT + 1 });
  let best: Cidr | null = null;
  let reason = "";
  for (const t of tries) {
    const hit = alignedBlocks(free, len, { within: t.within, from: t.from, limit: 1 })[0];
    if (hit) {
      best = hit;
      reason = t.reason;
      break;
    }
  }
  if (!best && all[0]) {
    best = all[0];
    reason = fallback;
  }
  const key = best ? cidrText(best) : "";
  return { best, reason, alternatives: all.filter((c) => cidrText(c) !== key).slice(0, ALTERNATIVE_LIMIT) };
}

// "after the public subnets (10.1.0.0/20)": continue the run, inside the
// block the run lives in first, then anywhere after it.
function followRun(run: readonly Cidr[], what: string): Try[] {
  const cover = coveringCidr(run);
  if (!cover) return [];
  const last = Math.max(...run.map(endOf));
  return [
    { within: cover, from: last, reason: `continues the ${what} in ${cidrText(cover)}` },
    { within: cover, reason: `inside ${cidrText(cover)}, the block the ${what} use` },
    { from: last, reason: `next after the ${what}` },
  ];
}

function poolOf(model: IpamModel, req: SuggestRequest, range?: IpamVpcRange): IpamPool | undefined {
  if (range) return model.pools.find((p) => p.ranges.some((r) => r.id === range.id));
  return model.pools.find((p) => p.id === req.poolId);
}

export function suggest(model: IpamModel, req: SuggestRequest): SuggestResult {
  const vpcRanges = req.vpcId ? model.ranges.filter((r) => r.vpcId === req.vpcId) : [];
  switch (req.purpose) {
    case "subnet": {
      if (vpcRanges.length === 0) return NONE;
      const fits = vpcRanges.filter((r) => r.cidr.len < req.len);
      const kind = req.subnetPublic ? "public subnets" : "private subnets";
      // The VPC block holding most subnets of the same kind leads.
      const scored = fits
        .map((r) => ({ r, run: r.subnets.filter((s) => s.public === !!req.subnetPublic).map((s) => s.cidr) }))
        .sort((a, b) => b.run.length - a.run.length || Number(b.r.primary) - Number(a.r.primary));
      const free = scored.flatMap((x) => x.r.free);
      const lead = scored[0];
      const tries = lead && lead.run.length > 0 ? followRun(lead.run, kind).map((t) => ({ ...t, within: t.within ?? lead.r.cidr })) : [];
      return pick(free, req.len, tries, tries.length > 0 ? "first free block in the VPC" : `first free block in the VPC (no ${kind} to follow)`);
    }
    case "vpc-extend": {
      if (vpcRanges.length === 0) return NONE;
      const pool = poolOf(model, req, vpcRanges.find((r) => r.primary) ?? vpcRanges[0]);
      if (!pool) return NONE;
      const size = cidrSize(req.len);
      const last = Math.max(...vpcRanges.map((r) => endOf(r.cidr)));
      const first = Math.min(...vpcRanges.map((r) => r.cidr.base));
      const after: Cidr = { base: Math.ceil(last / size) * size, len: req.len };
      const before: Cidr = { base: Math.floor((first - size) / size) * size, len: req.len };
      const isFree = (c: Cidr) => c.base >= 0 && pool.free.some((f) => contains(f, c));
      const tries = [
        ...(isFree(after) ? [{ within: after, reason: "right after the VPC's range" }] : []),
        ...(isFree(before) ? [{ within: before, reason: "right before the VPC's range" }] : []),
      ];
      const own = pool.ranges.filter((r) => r.accountId === vpcRanges[0].accountId).map((r) => r.cidr);
      return pick(pool.free, req.len, [...tries, ...followRun(own, "account's VPC ranges")], "first free block in the pool");
    }
    case "vpc": {
      const pool = poolOf(model, req);
      if (!pool?.cidr) return NONE;
      const own = pool.ranges.filter((r) => r.accountId === req.accountId).map((r) => r.cidr);
      return pick(pool.free, req.len, followRun(own, "account's VPC ranges"), own.length > 0 ? "first free block in the pool" : "first free block in the pool (the account has no VPC here)");
    }
    case "account": {
      const pool = poolOf(model, req);
      if (!pool?.cidr) return NONE;
      if (pool.ranges.length === 0) return pick(pool.free, req.len, [], "first free block in the pool");
      const last = Math.max(...pool.ranges.map((r) => endOf(r.cidr)));
      return pick(pool.free, req.len, [{ from: last, reason: "next after the last allocated range" }], "first free block in the pool");
    }
  }
}
