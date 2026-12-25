import type { ProviderId } from "./providers";

// Views a provider can offer (the left menu's "Layout" field).
//  - "dynamic": the expandable, auto-laid-out graph (default).
//  - "static": the account tree, one account's regions down to subnets.
//  - "ipam": address pools, VPC ranges and free space.
// Mark a mode `available` once its view is implemented.
export type TopologyMode = "dynamic" | "static" | "ipam";

export interface TopologyModeInfo {
  id: TopologyMode;
  name: string;
  available: boolean;
  // The key that opens it.
  key: string;
}

const AWS_MODES: TopologyModeInfo[] = [
  { id: "dynamic", name: "Dynamic map", available: true, key: "1" },
  { id: "static", name: "Account tree", available: true, key: "2" },
  { id: "ipam", name: "IPAM", available: true, key: "3" },
];

export const DEFAULT_TOPOLOGY_MODE: TopologyMode = "dynamic";

export function topologyModesFor(_provider: ProviderId): TopologyModeInfo[] {
  // Only AWS is collected today; other providers reuse the same list until they
  // ship their own views.
  return AWS_MODES;
}
