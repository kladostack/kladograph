// AWS wording for collector alerts whose fix is an AWS setting. The kinds and
// titles are shared (ALERT_TEXT in collectorStatus.ts).
export const AWS_ALERT_NOTES: Record<string, string> = {
  "one-account-chosen-profile":
    "AWS_PROFILE is set and no accounts are listed, so only the account of that profile is collected. " +
    "To collect more, list the accounts, or clear AWS_PROFILE. In Helm, the setting is aws.profile.",
  "one-account-default-profile":
    "Your default AWS profile has credentials and no accounts are listed, so only its account is collected. " +
    "To collect more, list the accounts.",
};
