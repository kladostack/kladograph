// Cloud providers the map can show. The map scope is always a single provider.
// AWS is the only one collected today; Azure/GCP are placeholders so the UI and
// contracts are ready for them. Mark a provider `available` once its collector
// and view profile (icons, backbone picker, container hierarchy) exist.
export type ProviderId = "aws" | "azure" | "gcp";

export interface ProviderInfo {
  id: ProviderId;
  name: string;
  available: boolean;
}

export const PROVIDERS: ProviderInfo[] = [
  { id: "aws", name: "AWS", available: true },
  { id: "azure", name: "Azure", available: false },
  { id: "gcp", name: "GCP", available: false },
];

export const DEFAULT_PROVIDER: ProviderId = "aws";
