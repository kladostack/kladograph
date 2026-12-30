import type { CollectorStatus } from "../types";
import { AWS_ALERT_NOTES } from "./aws/alertNotes";

// A note, or one that names what the status says.
export type ProviderNote = string | ((status: CollectorStatus | null) => string);

// Per provider, the note that replaces an alert's shared one, by alert kind.
export const PROVIDER_ALERT_NOTES: Record<string, Record<string, ProviderNote>> = {
  aws: AWS_ALERT_NOTES,
};
