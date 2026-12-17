# AWS access

The collector only reads from AWS, with describe, list, and get calls. It
never changes anything in your accounts. This page sets up the access it
needs, for the deploy mode you chose in
[Install](README.md#deploy-modes).

## Which accounts are collected

The collector collects the accounts in your account list, and only those.
There is one exception. When a listed account uses a Transit Gateway shared
from an account that is not listed, the collector also collects that owner
if it can open it. Without the owner, the shared account's routes through
that Transit Gateway are missing. The order of the list does not matter,
because owners are always collected first.

The list format is the same everywhere. It is a YAML list of quoted
12-digit ids:

```yaml
- "111111111111"
- "222222222222"
# add one line per account
```

Where the list lives depends on the install method. Each install page says
where.

## Local mode

The collector reads your AWS config folder the same way the AWS CLI does. The
folder is mounted **read only**, so the collector never changes `~/.aws`.

### How each account finds its profile

For each listed account, the collector picks a profile from `~/.aws/config`.
It tries these in order and stops at the first match:

1. A profile whose `sso_account_id` is the account.
2. A profile whose `role_arn` is a role in the account, such as
   `arn:aws:iam::111111111111:role/ReadOnly`.
3. A profile that does not name an account. Profiles with access keys or
   `credential_process` are examples, because the config file does not say
   which account they open. The collector finds out by signing in with each
   of them once and asking AWS which account it is in. This check only
   matches profiles to accounts, and nothing is collected during it. It runs
   at most once per cycle, and only when an account has no match from the
   first two steps.

When several profiles match one account, the first one by name is used.

Nothing else is needed in the account list. A listed account that no profile
opens is skipped, and the toolbar lists it under **Info** as
**Accounts skipped**. When another account needs it as the owner of a shared
Transit Gateway, the toolbar also shows the warning
**Shared Transit Gateway without its owner**.

With no account list, the collector uses the first of these that applies:

1. The profile you choose with `AWS_PROFILE`, which is `aws.profile` in Helm.
   Only its account is collected.
2. Your default profile, if it has credentials. Only its account is collected.
3. Every account your AWS config names in an `sso_account_id` or a `role_arn`.

To collect only some of those accounts, list them.

### Sign-in methods

Every sign-in method the AWS CLI supports works:

| Method | Action required before or while the collector starts |
|---|---|
| IAM Identity Center with `[sso-session]` blocks | Nothing. The collector asks for a sign-in in the map. You can also run `aws sso login --sso-session <name>` on your machine |
| IAM Identity Center with `sso_start_url` in the profile, the older format | `aws sso login --profile <profile>` on your machine |
| A SAML tool, such as saml2aws or gimme-aws-creds | Run your tool so it writes fresh credentials for each profile |
| Access keys | Nothing |
| `role_arn` with `source_profile`, or `credential_process` | Sign in to the source profile |

### Sign-in from the map

For IAM Identity Center profiles that use an `[sso-session]` block, you do not
need a terminal. When a session's sign-in has expired, the collector starts a
sign-in for it and waits. It is the same browser approval that
`aws sso login` uses.

- The browser tab's title starts with **Sign-in needed** and its icon turns
  orange, so you notice it from another tab.
- The **Notices** button pulses, and the map opens its status window on the warnings, with a **Sign in** link and a code for each session.
  Open the link, check that the page shows the same code, and approve.
- The collector continues as soon as you approve. One sign-in covers every
  account of that session.

The collector waits up to `AWS_SSO_LOGIN_WAIT_SECONDS`, 600 by default. In
Helm, that setting is `aws.ssoLoginWaitSeconds`. After the wait, it collects
the other accounts and asks again on the next cycle. Set it to `0` to turn
the sign-in from the map off.

**Where the sign-in is kept.** Your `~/.aws` is never written. The collector
keeps SSO tokens in its own cache, set by `AWS_SSO_CACHE_DIR`. At the start
of every cycle, it reads the tokens in `~/.aws/sso/cache`. For each SSO
session, it uses whichever token is newer. That is either yours from
`aws sso login`, or its own from a sign-in in the map or a refresh. So a login
on your machine is picked up on the next cycle. A sign-in in the map does not
log in your terminal, so the AWS CLI on your machine signs in on its own.

The collector does not sign in profiles without an `[sso-session]`, such as
SAML tools, keys, and the older SSO format. When their credentials expire,
the account is skipped and the map shows the command to run. Refresh them on
your machine, and the next cycle picks them up. Nothing needs a restart.

An account you cannot or do not want to reach is best removed from the
account list.

## Server mode

The collector runs with one IAM role, the **collector role**. It assumes a
**read-only role** with the same name in every listed account, including the
collector's own account. No credentials are stored anywhere, because the
assumed sessions refresh themselves.

```text
collector pod on EKS
  └─ collector role ── sts:AssumeRole ──> NetworkMapReadOnly in account 111111111111
                                     ──> NetworkMapReadOnly in account 222222222222
                                     ──> ...
```

The read-only role's name is a setting. It is `aws.roleName` in Helm and
`AWS_ROLE_NAME` elsewhere, with `NetworkMapReadOnly` as the default.

### IAM policies

Ready-to-use policies are in [`deploy/iam/`](../../deploy/iam/):

| Role | Create it in | Permissions policy | Trust policy |
|---|---|---|---|
| Collector role | The account that runs the collector | [`collector-role-permissions.json`](../../deploy/iam/collector-role-permissions.json) | [`collector-role-trust-eks-irsa.json`](../../deploy/iam/collector-role-trust-eks-irsa.json) for EKS with IRSA<br>[`collector-role-trust-eks-pod-identity.json`](../../deploy/iam/collector-role-trust-eks-pod-identity.json) for EKS Pod Identity |
| `NetworkMapReadOnly` | Every listed account | [`read-only-role-permissions.json`](../../deploy/iam/read-only-role-permissions.json) | [`read-only-role-trust.json`](../../deploy/iam/read-only-role-trust.json) |

### Set up the roles

1. **Create the collector role** in the account that runs the collector.
   - Attach `collector-role-permissions.json`. Its only permission is
     `sts:AssumeRole` on `arn:aws:iam::*:role/NetworkMapReadOnly`. To limit
     it to your organization, add an `aws:ResourceOrgID` condition, or list
     the role ARNs one by one.
   - Use the trust policy for where the collector runs.
     - **EKS with IRSA.** Use `collector-role-trust-eks-irsa.json`. Replace
       the OIDC provider id, the region, the account, and the service
       account. The service account is
       `system:serviceaccount:<namespace>:kladograph` for a release named
       `kladograph`.
       Then set the role ARN as the service account annotation, as shown in
       [Helm](helm/README.md#server-mode-on-amazon-eks).
     - **EKS Pod Identity.** Use `collector-role-trust-eks-pod-identity.json`
       as it is. Then associate the role with the chart's service account:

       ```bash
       aws eks create-pod-identity-association --cluster-name my-cluster \
         --namespace kladograph \
         --service-account kladograph \
         --role-arn arn:aws:iam::111111111111:role/kladograph-collector
       ```

2. **Create `NetworkMapReadOnly` in every listed account.**
   - Attach `read-only-role-permissions.json`. It has describe, list, and
     get calls on EC2 networking, Transit Gateways, Elastic Load Balancing,
     API Gateway, CloudFront, WAF, Shield, and `iam:ListAccountAliases`.
   - Use `read-only-role-trust.json` as the trust policy, with the collector
     role's ARN.

With AWS Organizations, a CloudFormation StackSet creates the read-only role
in every account at once.

## Next

Install with [Helm](helm/README.md) or [Docker Compose](docker-compose.md).
