// IPv4 CIDR arithmetic shared by every provider's explorer and IPAM views.
// Addresses are plain numbers (0 .. 2^32), never bitwise: JS bit operators are
// signed 32-bit. A range is [start, end) with `end` exclusive.

export interface Cidr {
  base: number;
  len: number;
}

export interface Range {
  start: number;
  end: number;
}

const SPACE = 2 ** 32;

export function parseIp(text: string): number | null {
  const parts = text.trim().split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const n = Number(p);
    if (n > 255) return null;
    value = value * 256 + n;
  }
  return value;
}

// "10.0.0.0/16" -> {base, len}. The base is masked, so "10.0.1.5/16" reads as
// 10.0.0.0/16. A bare address reads as a /32.
export function parseCidr(text: string): Cidr | null {
  const [ip, lenText, extra] = text.trim().split("/");
  if (extra !== undefined) return null;
  const addr = parseIp(ip);
  if (addr === null) return null;
  let len = 32;
  if (lenText !== undefined) {
    if (!/^\d{1,2}$/.test(lenText)) return null;
    len = Number(lenText);
    if (len > 32) return null;
  }
  const size = cidrSize(len);
  return { base: addr - (addr % size), len };
}

export function cidrSize(len: number): number {
  return 2 ** (32 - len);
}

export function ipText(addr: number): string {
  const out: number[] = [];
  let v = addr;
  for (let i = 0; i < 4; i++) {
    out.unshift(v % 256);
    v = Math.floor(v / 256);
  }
  return out.join(".");
}

export function cidrText(c: Cidr): string {
  return `${ipText(c.base)}/${c.len}`;
}

export function toRange(c: Cidr): Range {
  return { start: c.base, end: c.base + cidrSize(c.len) };
}

export function contains(outer: Cidr, inner: Cidr): boolean {
  return inner.len >= outer.len && inner.base >= outer.base && inner.base + cidrSize(inner.len) <= outer.base + cidrSize(outer.len);
}

export function containsIp(c: Cidr, addr: number): boolean {
  return addr >= c.base && addr < c.base + cidrSize(c.len);
}

export function overlaps(a: Cidr, b: Cidr): boolean {
  const ra = toRange(a);
  const rb = toRange(b);
  return ra.start < rb.end && rb.start < ra.end;
}

// Sorted, non-overlapping union of the ranges.
export function mergeRanges(ranges: readonly Range[]): Range[] {
  const sorted = [...ranges].filter((r) => r.end > r.start).sort((a, b) => a.start - b.start || a.end - b.end);
  const out: Range[] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r.start <= last.end) last.end = Math.max(last.end, r.end);
    else out.push({ ...r });
  }
  return out;
}

export function rangeSize(ranges: readonly Range[]): number {
  return ranges.reduce((n, r) => n + (r.end - r.start), 0);
}

// The fewest aligned CIDR blocks that cover [start, end) exactly.
export function rangeToCidrs(start: number, end: number): Cidr[] {
  const out: Cidr[] = [];
  let at = start;
  while (at < end) {
    let len = 32;
    // Grow the block while it stays aligned and inside the range.
    while (len > 0) {
      const bigger = cidrSize(len - 1);
      if (at % bigger !== 0 || at + bigger > end) break;
      len--;
    }
    out.push({ base: at, len });
    at += cidrSize(len);
  }
  return out;
}

// The parts of `parent` no range in `used` covers, as minimal CIDR blocks.
export function freeBlocks(parent: Cidr, used: readonly Range[]): Cidr[] {
  const p = toRange(parent);
  const clipped = used
    .map((r) => ({ start: Math.max(r.start, p.start), end: Math.min(r.end, p.end) }))
    .filter((r) => r.end > r.start);
  const merged = mergeRanges(clipped);
  const out: Cidr[] = [];
  let at = p.start;
  for (const r of merged) {
    if (r.start > at) out.push(...rangeToCidrs(at, r.start));
    at = Math.max(at, r.end);
  }
  if (at < p.end) out.push(...rangeToCidrs(at, p.end));
  return out;
}

// Covered addresses of [start, end) by merged (sorted) ranges.
export function coveredIn(merged: readonly Range[], start: number, end: number): number {
  let n = 0;
  for (const r of merged) {
    if (r.end <= start) continue;
    if (r.start >= end) break;
    n += Math.min(r.end, end) - Math.max(r.start, start);
  }
  return n;
}

// The first `limit` aligned blocks of prefix `len` inside the free blocks.
export function findFree(free: readonly Cidr[], len: number, limit = 8): Cidr[] {
  const out: Cidr[] = [];
  const size = cidrSize(len);
  for (const f of free) {
    if (f.len > len) continue;
    const end = f.base + cidrSize(f.len);
    for (let at = f.base; at + size <= end && out.length < limit; at += size) out.push({ base: at, len });
    if (out.length >= limit) break;
  }
  return out;
}

// Readable address count: 65,536 / 16.8M.
export function sizeText(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(n >= 1e10 ? 0 : 1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M`;
  if (n >= 1e5) return `${Math.round(n / 1e3)}K`;
  return n.toLocaleString("en-US");
}

export const RFC1918: readonly string[] = ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"];

export function isIpv4Cidr(text: string): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}\/\d{1,2}$/.test(text.trim()) && parseCidr(text) !== null;
}

export { SPACE };

// The smallest CIDR holding every block given (null for none).
export function coveringCidr(blocks: readonly Cidr[]): Cidr | null {
  if (blocks.length === 0) return null;
  const start = Math.min(...blocks.map((b) => b.base));
  const end = Math.max(...blocks.map((b) => b.base + cidrSize(b.len)));
  for (let len = 32; len >= 0; len--) {
    const size = cidrSize(len);
    const base = Math.floor(start / size) * size;
    if (base + size >= end) return { base, len };
  }
  return { base: 0, len: 0 };
}

// Aligned /len blocks inside the free blocks, in address order, optionally
// only inside `within` and starting at or after `from`.
export function alignedBlocks(
  free: readonly Cidr[],
  len: number,
  opts: { within?: Cidr | null; from?: number; limit?: number } = {},
): Cidr[] {
  const size = cidrSize(len);
  const limit = opts.limit ?? Infinity;
  const w = opts.within ? toRange(opts.within) : null;
  const out: Cidr[] = [];
  for (const f of [...free].sort((a, b) => a.base - b.base)) {
    if (f.len > len) continue;
    const r = toRange(f);
    const lo = Math.max(r.start, w?.start ?? 0, opts.from ?? 0);
    const hi = Math.min(r.end, w?.end ?? Infinity);
    for (let at = Math.ceil(lo / size) * size; at + size <= hi; at += size) {
      out.push({ base: at, len });
      if (out.length >= limit) return out;
    }
  }
  return out;
}

// A partial address read as the block it names: "10.35" is 10.35.0.0/16,
// "10.35.100", "10.35.100.x" and "10.35.100.*" are 10.35.100.0/24. Two or
// three octets; a lone number stays plain text.
export function parsePartialIp(text: string): Cidr | null {
  const parts = text.trim().replace(/\.$/, "").split(".");
  const nums: number[] = [];
  let wild = false;
  for (const p of parts) {
    if (p === "x" || p === "X" || p === "*") {
      wild = true;
      continue;
    }
    if (wild || !/^\d{1,3}$/.test(p) || Number(p) > 255) return null;
    nums.push(Number(p));
  }
  if (parts.length > 4 || nums.length < 2 || nums.length > 3) return null;
  let base = 0;
  for (let i = 0; i < 4; i++) base = base * 256 + (nums[i] ?? 0);
  return { base, len: nums.length * 8 };
}
