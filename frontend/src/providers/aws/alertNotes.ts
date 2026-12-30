import { lacking } from "../../alertActions";
import type { ProviderNote } from "../alertNotes";

// AWS wording for collector alerts whose fix is an AWS setting. The kinds and
// titles are shared (ALERT_TEXT in collectorStatus.ts).
export const AWS_ALERT_NOTES: Record<string, ProviderNote> = {
  "one-account-chosen-profile":
    "AWS_PROFILE is set and no accounts are listed, so only the account of that profile is collected. " +
    "To collect more, list the accounts, or clear AWS_PROFILE. In Helm, the setting is aws.profile.",
  "one-account-default-profile":
    "Your default AWS profile has credentials and no accounts are listed, so only its account is collected. " +
    "To collect more, list the accounts.",
  "dedicated-connections-not-allowed": (status) =>
    "The collector's role may not read all of Direct Connect, so what it cannot read is not on the map. " +
    "If you do not use Direct Connect, acknowledge this note. To see it, update the role's policy." +
    lacking(status, "dedicated-connections-not-allowed"),
  "dedicated-gateway-unread": (status) =>
    "A Transit Gateway is attached to a Direct Connect Gateway, but the collector's role may not read its details. " +
    "To see them, update the role's policy." +
    lacking(status, "dedicated-gateway-unread"),
};
