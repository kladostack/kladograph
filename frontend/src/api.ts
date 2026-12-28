import type { ProviderId } from "./providers";
import type { CollectorStatus, FilterCategory, Graph } from "./types";
import type { SecurityGroupsAnswer } from "./providers/aws/securityGroups";
import type { PoolDef, ReservationDef } from "./providers/aws/ipamModel";

const BASE = "/api";

export async function fetchGraph(provider: ProviderId, signal?: AbortSignal): Promise<Graph> {
  const params = new URLSearchParams({ provider });
  const res = await fetch(`${BASE}/graph?${params}`, { signal });
  if (!res.ok) {
    throw new Error(`Failed to load graph: ${res.status} ${res.statusText}`);
  }
  return res.json();
}

// One VPC's security groups. They are not in the graph: there can be thousands.
export async function fetchSecurityGroups(vpcId: string, signal?: AbortSignal): Promise<SecurityGroupsAnswer> {
  const res = await fetch(`${BASE}/aws/security-groups?${new URLSearchParams({ vpc: vpcId })}`, { signal });
  if (!res.ok) throw new Error(`Failed to load security groups: ${res.status} ${res.statusText}`);
  return res.json();
}

export async function fetchFilters(provider: ProviderId, signal?: AbortSignal): Promise<FilterCategory[]> {
  const params = new URLSearchParams({ provider });
  const res = await fetch(`${BASE}/filters?${params}`, { signal });
  if (!res.ok) throw new Error(`Failed to load filters: ${res.status} ${res.statusText}`);
  return res.json();
}

// The API's own message (409 duplicate name, 422 validation) when it has one.
async function errorText(res: Response): Promise<string> {
  if (res.status === 401 || res.status === 403) return "You do not have access to change settings.";
  try {
    const body = await res.json();
    if (typeof body?.detail === "string") return body.detail;
    if (Array.isArray(body?.detail) && body.detail[0]?.msg) return String(body.detail[0].msg);
  } catch {
    // Not JSON; fall back to the status.
  }
  return `${res.status} ${res.statusText}`;
}

export async function saveFilter(provider: ProviderId, category: FilterCategory): Promise<FilterCategory> {
  const params = new URLSearchParams({ provider });
  const res = await fetch(`${BASE}/settings/filters/${encodeURIComponent(category.id)}?${params}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: category.name,
      values: category.values,
      knownAccountIds: category.knownAccountIds ?? null,
    }),
  });
  if (!res.ok) throw new Error(await errorText(res));
  return res.json();
}

export async function deleteFilter(provider: ProviderId, id: string): Promise<void> {
  const params = new URLSearchParams({ provider });
  const res = await fetch(`${BASE}/settings/filters/${encodeURIComponent(id)}?${params}`, { method: "DELETE" });
  if (!res.ok && res.status !== 404) throw new Error(await errorText(res));
}

export async function fetchIpamPools(provider: ProviderId, signal?: AbortSignal): Promise<PoolDef[]> {
  const params = new URLSearchParams({ provider });
  const res = await fetch(`${BASE}/ipam/pools?${params}`, { signal });
  if (!res.ok) throw new Error(`Failed to load IP pools: ${res.status} ${res.statusText}`);
  return res.json();
}

export async function saveIpamPool(provider: ProviderId, pool: PoolDef): Promise<PoolDef> {
  const params = new URLSearchParams({ provider });
  const res = await fetch(`${BASE}/settings/ipam/pools/${encodeURIComponent(pool.id)}?${params}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: pool.name, cidr: pool.cidr, description: pool.description ?? "" }),
  });
  if (!res.ok) throw new Error(await errorText(res));
  return res.json();
}

export async function deleteIpamPool(provider: ProviderId, id: string): Promise<void> {
  const params = new URLSearchParams({ provider });
  const res = await fetch(`${BASE}/settings/ipam/pools/${encodeURIComponent(id)}?${params}`, { method: "DELETE" });
  if (!res.ok && res.status !== 404) throw new Error(await errorText(res));
}

export async function fetchIpamReservations(provider: ProviderId, signal?: AbortSignal): Promise<ReservationDef[]> {
  const params = new URLSearchParams({ provider });
  const res = await fetch(`${BASE}/ipam/reservations?${params}`, { signal });
  if (!res.ok) throw new Error(`Failed to load IP reservations: ${res.status} ${res.statusText}`);
  return res.json();
}

export async function saveIpamReservation(provider: ProviderId, r: ReservationDef): Promise<ReservationDef> {
  const params = new URLSearchParams({ provider });
  const res = await fetch(`${BASE}/settings/ipam/reservations/${encodeURIComponent(r.id)}?${params}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ cidr: r.cidr, purpose: r.purpose, accountId: r.accountId ?? "", vpcId: r.vpcId ?? "", note: r.note ?? "" }),
  });
  if (!res.ok) throw new Error(await errorText(res));
  return res.json();
}

export async function deleteIpamReservation(provider: ProviderId, id: string): Promise<void> {
  const params = new URLSearchParams({ provider });
  const res = await fetch(`${BASE}/settings/ipam/reservations/${encodeURIComponent(id)}?${params}`, { method: "DELETE" });
  if (!res.ok && res.status !== 404) throw new Error(await errorText(res));
}

// The map service did not answer: no network route, or a proxy in front of it
// (nginx, an ingress) found nothing behind it.
export class ApiUnreachableError extends Error {
  name = "ApiUnreachableError";
}

const GATEWAY_STATUSES = new Set([502, 503, 504]);

export async function fetchCollectorStatus(provider: ProviderId, signal?: AbortSignal): Promise<CollectorStatus> {
  const params = new URLSearchParams({ provider });
  let res: Response;
  try {
    res = await fetch(`${BASE}/collector/status?${params}`, { signal });
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    throw new ApiUnreachableError("The map service is not responding");
  }
  if (GATEWAY_STATUSES.has(res.status)) throw new ApiUnreachableError("The map service is not responding");
  if (!res.ok) throw new Error(`Failed to load collector status: ${res.status} ${res.statusText}`);
  return res.json();
}

export async function putCollectorSchedule(provider: ProviderId, mode: "auto" | "manual"): Promise<void> {
  const params = new URLSearchParams({ provider });
  const res = await fetch(`${BASE}/settings/collector/schedule?${params}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode }),
  });
  if (!res.ok) throw new Error(await errorText(res));
}

export async function requestCollection(provider: ProviderId): Promise<number> {
  const params = new URLSearchParams({ provider });
  const res = await fetch(`${BASE}/settings/collector/run?${params}`, { method: "POST" });
  if (!res.ok) throw new Error(await errorText(res));
  return (await res.json()).requestedAt;
}

// Writes live under /settings. An access layer that turns this viewer away
// answers the probe with 401 or 403, and the settings page opens read-only.
export async function fetchSettingsAccess(signal?: AbortSignal): Promise<"write" | "read"> {
  const res = await fetch(`${BASE}/settings/access`, { signal });
  if (res.status === 401 || res.status === 403) return "read";
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  const body = await res.json();
  return body?.write ? "write" : "read";
}

/**
 * Subscribe to server-sent update events. The callback fires whenever the
 * collector rewrites the graph. Returns a cleanup function.
 *
 * The stream sends the current version as soon as it connects. That first
 * event only records the version: the page has just fetched the graph, and
 * reloading it again would rebuild the board (and close every open card) a
 * few seconds after load. Later events reload only when the version changed,
 * which also covers a reconnect.
 */
// A stream that the proxy answered with an error is closed for good by the
// browser; it is opened again after this long.
const STREAM_RETRY_MS = 5000;

export function subscribeToUpdates(
  onUpdate: () => void,
  onFilters?: () => void,
  onIpam?: () => void,
  onCollector?: () => void,
  // True when the stream is open, false when it dropped.
  onConnection?: (open: boolean) => void,
): () => void {
  // `filters` follows the same rule, on its own version: a filter edit
  // reloads the filter list only, never the graph. Versions outlive a
  // reconnect, so a change made while the stream was down still fires.
  const seen = new Map<string, string>();
  const handlers: [string, (() => void) | undefined][] = [
    ["update", onUpdate],
    ["filters", onFilters],
    ["ipam", onIpam],
    ["collector", onCollector],
  ];
  let source: EventSource | null = null;
  let retry: ReturnType<typeof setTimeout> | null = null;
  let closed = false;

  const connect = () => {
    retry = null;
    const s = new EventSource(`${BASE}/stream`);
    source = s;
    for (const [name, fire] of handlers) {
      if (!fire) continue;
      s.addEventListener(name, (event) => {
        const version = (event as MessageEvent<string>).data;
        const last = seen.get(name);
        seen.set(name, version);
        if (last === undefined || last === version) return;
        fire();
      });
    }
    s.onopen = () => onConnection?.(true);
    s.onerror = () => {
      onConnection?.(false);
      // A dropped connection is retried by the browser; a refused one is not.
      if (s.readyState === EventSource.CLOSED && !closed && retry === null) {
        retry = setTimeout(connect, STREAM_RETRY_MS);
      }
    };
  };
  connect();
  return () => {
    closed = true;
    if (retry !== null) clearTimeout(retry);
    source?.close();
  };
}
