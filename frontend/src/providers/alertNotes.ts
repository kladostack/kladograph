import { AWS_ALERT_NOTES } from "./aws/alertNotes";

// Per provider, the note that replaces an alert's shared one, by alert kind.
export const PROVIDER_ALERT_NOTES: Record<string, Record<string, string>> = {
  aws: AWS_ALERT_NOTES,
};
