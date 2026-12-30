export interface GraphNode {
  id: string;
  label: string;
  properties: Record<string, unknown>;
}

export interface GraphEdge {
  id: string;
  type: string;
  source: string;
  target: string;
  properties: Record<string, unknown>;
}

export interface Graph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

// Only the organic (fcose) layout is supported; other layouts were removed
// because they broke the compound container view.
export type LayoutName = "fcose";

// A user-defined account filter (see /filters). Values in one category are
// OR-ed; categories are AND-ed.
// Palette keys; each maps to theme tokens (--tag-<key>-bg / -text / -line).
export type TagColor = "slate" | "red" | "orange" | "amber" | "green" | "teal" | "blue" | "violet" | "pink";

// A tag (the API calls it a value): one named set of accounts in a category.
export interface FilterValue {
  id: string;
  name: string;
  color?: TagColor | null;
  accountIds: string[];
}

export interface FilterCategory {
  id: string;
  name: string;
  values: FilterValue[];
  // The Environment category every provider has: cannot be deleted or renamed.
  isDefault?: boolean;
  // The accounts the category already knows; null until it has a baseline.
  // An account outside it with no tag here is a new account to remind about.
  knownAccountIds?: string[] | null;
}

// GET /collector/status: what the last collection cycle could not do.
export interface CollectorAccountStatus {
  accountId: string;
  state: "ok" | "needs_login" | "denied" | "no_profile" | "no_samples" | "failed";
  hint: string;
  // A profile name or a role ARN.
  source: string;
  // False for a quiet state, such as a local account with no profile.
  warn: boolean;
  // The profile's SSO session: one login covers every account in it.
  ssoSession?: string;
  // IAM actions the scan was refused. The account itself was collected.
  missingActions?: string[];
}

export interface CollectorMissingOwner {
  tgwId: string;
  ownerAccountId: string;
  sharedInto: string[];
}

// A sign-in the collector started and is waiting for (local mode, SSO).
export interface CollectorPendingLogin {
  ssoSession: string;
  // The identity provider's page, with the code filled in.
  url: string;
  userCode: string;
  // Epoch ms; the collector stops waiting at this time at the latest.
  expiresAt: number;
}

// Something critically broken, missing, or one informational note. A kind and a
// level, and the permissions it is about if any: the wording is the UI's (ALERT_TEXT in collectorStatus.ts).
export interface CollectorAlert {
  kind: string;
  level: "critical" | "warning" | "info";
  actions?: string[];
}

export interface CollectorStatus {
  provider: string;
  updatedAt: number | null;
  deployMode?: string;
  runMode?: string;
  finishedAt?: number;
  intervalSeconds?: number;
  alerts?: CollectorAlert[];
  accounts: CollectorAccountStatus[];
  missingOwners: CollectorMissingOwner[];
  pendingLogins?: CollectorPendingLogin[];
  // Present only while a cycle runs. `longRun`: a first fill or a reset.
  cycle?: CollectorCycle;
  // The schedule in force, and the last Collect now (epoch ms). Absent when
  // the database could not be read.
  schedule?: { mode: "auto" | "manual"; intervalSeconds: number | null };
  requestedAt?: number | null;
}

export interface CollectorCycle {
  startedAt: number;
  accounts: number;
  // Listed accounts finished so far, published every few seconds.
  done?: number;
  longRun: boolean;
}
